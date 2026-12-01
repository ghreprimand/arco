import { readListingSettings } from '../settings.js';
import path from 'node:path';
import { explorerRoot } from './explorerRoot.js';
import { readdir } from 'node:fs/promises';
import { FileAccessError, assertSafePath, confinedPath, createReadAccessContext, isPathWithin, type ReadAccessContext } from '../fileAccessPolicy.js';
import { knownRoots, resolveBoundCwd } from './writeConfinement.js';
import { UPLOADS_DIR } from '../server/constants.js';
import { SCRATCH_ROOT } from '../media/scratch.js';
import { artifactsDir } from '../workers/limits.js';
import { resolveWorktreeFile } from './browserWorktrees.js';
import * as clusterStore from '../clusterStore.js';
import { geminiSessionKey } from '../providers/antigravity/artifacts.js';

export async function readRoots(cwd?: string | null, workflowId?: string | null): Promise<string[]> {
  const bound = await resolveBoundCwd(cwd, workflowId);
  if (!bound.ok && bound.reason !== 'none') throw new FileAccessError();
  return [...(bound.ok ? [bound.cwd] : [...await knownRoots(), await explorerRoot()]), UPLOADS_DIR, SCRATCH_ROOT];
}

export async function resolveBrowserRead(p: string, cwd?: string | null, workflowId?: string | null, kind: 'file' | 'directory' = 'file'): Promise<string> {
  if (!p || p.includes('\0')) throw new FileAccessError();
  // Session files are served only by the workflow-bound handle reader.
  if (geminiSessionKey(p) !== undefined) throw new FileAccessError();
  if (workflowId && cwd && kind === 'file') {
    assertSafePath(path.resolve(cwd, p));
    const tracked = await import('../outputs.js').then(m => m.resolveTrackedOutput(cwd, workflowId, p)).catch(() => null);
    if (tracked) return tracked;
  }
  const roots = await readRoots(cwd, workflowId);
  const bound = await resolveBoundCwd(cwd, workflowId);
  if (!path.isAbsolute(p) && !bound.ok) throw new FileAccessError();
  const target = path.isAbsolute(p) ? path.resolve(p) : path.resolve(bound.ok ? bound.cwd : '', p);
  assertSafePath(target);
  if (workflowId && bound.ok && kind === 'file') {
    const tracked = await import('../outputs.js').then(m => m.resolveTrackedOutput(bound.cwd, workflowId, target)).catch(() => null);
    if (tracked) return tracked;
  }
  try { return confinedPath(target, roots, kind); } catch (err) {
    if (kind === 'file' && bound.ok && !roots.some(root => isPathWithin(root, target))) {
      return resolveWorktreeFile(target, bound.cwd, await createReadAccessContext());
    }
    // Only a missing bare filename can fall back to this bound workflow's
    // artifacts. Traversal, denied paths and unknown bindings never fall back.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || kind !== 'file' || !bound.ok || !workflowId
      || path.basename(p) !== p || p.includes('\\') || p.startsWith('.')) throw err;
    return confinedPath(path.join(artifactsDir(bound.cwd, workflowId), p), [bound.cwd]);
  }
}

// Search only a bound conversation's cluster members after ordinary resolution
// has failed. Every candidate goes through the existing workflow-document guard.
export async function clusterArtifactMatches(cwd: string, workflowId: string, name: string): Promise<{
  searched: Array<{ workflowId: string; name: string }>;
  matches: Array<{ workflowId: string; name: string; path: string }>;
} | null> {
  if (!name || path.basename(name) !== name || name.includes('\\') || name.startsWith('.')) return null;
  const bound = await resolveBoundCwd(cwd, workflowId);
  const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  const cluster = clusterId ? await clusterStore.readCluster(clusterId) : null;
  if (!bound.ok || !cluster || !cluster.members.includes(workflowId)) return null;
  const searched = cluster.members.map((id) => ({ workflowId: id, name: clusterStore.displayNameFor(id) }));
  const matches: Array<{ workflowId: string; name: string; path: string }> = [];
  for (const member of searched) {
    try {
      const memberBound = await resolveBoundCwd(cluster.cwd, member.workflowId);
      const memberCwd = memberBound.ok ? memberBound.cwd : cluster.cwd;
      const resolved = await resolveWorkflowDocument(memberCwd, member.workflowId, 'artifacts', name);
      const root = artifactsDir(memberCwd, member.workflowId);
      // Tracked outputs can resolve outside artifacts; this fallback cannot.
      const checked = confinedPath(resolved, [root]);
      matches.push({ ...member, path: checked });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT' && !(err instanceof FileAccessError)) throw err;
    }
  }
  return { searched, matches };
}

// The project picker grants directory names only, not file content. Ordinary
// absolute locations may be navigated without pre-registering every ancestor
// (mounts, network shares, Windows drives); protected roots are never listed.
export async function listBrowserDirectory(dir: string, directoriesOnly: boolean, access?: ReadAccessContext) {
  if (!dir || !path.isAbsolute(dir)) throw new FileAccessError();
  access ??= await createReadAccessContext();
  const settings = directoriesOnly ? null : await readListingSettings(access).catch(() => null);
  // No binding is supplied for directory listings. Build the unbound roots
  // once instead of resolving the directory through a second root snapshot.
  const roots = directoriesOnly ? [] : await access.prepareRoots([
    ...await knownRoots(access, settings), await explorerRoot(access, settings), UPLOADS_DIR, SCRATCH_ROOT,
  ]);
  const root = directoriesOnly ? await access.safeDirectory(dir) : (await access.inspect(dir, roots, 'directory')).real;
  const entries = await readdir(root, { withFileTypes: true });
  const out: Array<{ name: string; path: string; isDirectory: boolean }> = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const target = path.join(root, e.name);
    try {
      // Entry resolution and type checks stay live, including inward links.
      const { isDirectory } = await access.inspect(target, directoriesOnly ? undefined : roots, directoriesOnly ? 'directory' : 'either');
      if (!directoriesOnly || isDirectory) out.push({ name: e.name, path: target, isDirectory });
    } catch { /* protected, non-regular, dangling or escaping entry */ }
  }
  return { root, entries: out };
}

// Saved workflow artifacts remain readable after restart, even when no live
// workflow object exists. A live binding wins; otherwise the stored document
// must be beneath an already-known project and a validated workflow segment.
export async function resolveWorkflowDocument(cwd: string, workflowId: string, kind: 'artifacts' | 'handoffs', name: string): Promise<string> {
  if (!/^[a-z0-9_-]{1,64}$/i.test(workflowId) || path.basename(name) !== name || name.includes('\\') || name.startsWith('.')) throw new FileAccessError();
  let bound = await resolveBoundCwd(cwd, workflowId);
  if (!bound.ok) bound = await resolveBoundCwd(cwd, undefined);
  if (!bound.ok) throw new FileAccessError();
  const root = path.join(bound.cwd, '.arco', 'workflows', workflowId, kind);
  const target = path.join(root, name);
  const tracked = kind === 'artifacts' ? await import('../outputs.js').then(m => m.resolveTrackedOutput(bound.cwd, workflowId, target)).catch(() => null) : null;
  if (tracked) return tracked;
  confinedPath(target, [bound.cwd]);
  return confinedPath(target, [root]);
}
