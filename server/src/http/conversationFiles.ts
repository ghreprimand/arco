import path from 'node:path';
import { opendir } from 'node:fs/promises';
import { isIsolatedAccessMode } from '@arco/shared';
import * as clusters from '../clusterStore.js';
import { createReadAccessContext, FileAccessError, isPathWithin, safeDirectory, workflowFileRoot, type ReadAccessContext, type WorkflowFileTree } from '../fileAccessPolicy.js';
import { runGit } from '../git.js';
import { outputContext } from '../outputs.js';
import { readOutputIndex } from '../outputStore.js';
import { geminiScratchKey, geminiSessionKey, listGeminiArtifacts } from '../providers/antigravity/artifacts.js';
import { workflows } from '../server/state.js';
import { artifactsDir } from '../workers/limits.js';
import { resolveBoundCwd } from './writeConfinement.js';
import { resolveBrowserRead } from './readConfinement.js';

const WORKFLOW_ID = /^[a-z0-9_-]{1,64}$/i;
const SEARCH_LIMITS = [
  { entries: 8192, depth: 12 },
  { entries: 32768, depth: 20 },
  { entries: 65536, depth: 32 },
] as const;

export function conversationSearchPass(value: string | null): number {
  const pass = Number(value);
  if (!Number.isInteger(pass) || pass < 0 || pass >= SEARCH_LIMITS.length) throw new FileAccessError();
  return pass;
}
const MAX_CHOICES = 32;
const MAX_PEERS = 256;

interface Member {
  workflowId: string;
  name: string;
  cwd: string;
  canonicalCwd: string;
  live: boolean;
}
interface SearchRoot {
  dir: string;
  member: Member;
  artifacts: boolean;
}

export interface FileMatch {
  path: string;
  workflowId?: string;
  name?: string;
  artifact?: boolean;
  gemini?: boolean;
  external?: boolean;
  workflowTree?: string;
  geminiScratch?: string;
}

const missing = (err: unknown) => ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '');
const missingFile = () => Object.assign(new Error('File not found.'), { code: 'ENOENT' });
export function workflowFileLocation(file: string): { owner: string; tree: WorkflowFileTree } | undefined {
  const match = /(?:^|[\\/])\.arco[\\/]workflows[\\/]([^\\/]+)[\\/](artifacts|scratch)(?:[\\/]|$)/i.exec(file);
  return match ? { owner: match[1], tree: match[2].toLowerCase() as WorkflowFileTree } : undefined;
}

const artifactOwner = (file: string) => {
  const location = workflowFileLocation(file);
  return location?.tree === 'artifacts' ? location.owner : undefined;
};
export const workflowProjectError = () => new FileAccessError('Workflow file links must stay in a project bound to this conversation.');
export const workflowScopeError = () => new FileAccessError('Workflow file links require a non-isolated Agent tab or standard cluster conversation.');
export const geminiScratchScopeError = () => new FileAccessError('Gemini scratch links require a non-isolated Agent tab or standard cluster conversation.');

function assertOrdinaryConversationPath(file: string) {
  if (workflowFileLocation(file)) throw workflowProjectError();
  if (geminiSessionKey(file) !== undefined) throw new FileAccessError();
}

export async function externalConversationFile(file: string, access: ReadAccessContext): Promise<FileMatch> {
  assertOrdinaryConversationPath(file);
  const { real } = await access.inspect(file, undefined, 'file');
  assertOrdinaryConversationPath(real);
  return { path: real, external: true };
}

export async function externalConversationAsset(file: string, directory: string): Promise<string> {
  assertOrdinaryConversationPath(file);
  const access = await createReadAccessContext();
  if (await access.rootDirectory(directory) !== directory) throw new FileAccessError();
  const real = await access.confinedPath(file, [directory]);
  assertOrdinaryConversationPath(real);
  return real;
}

export async function conversationScope(viewerId: string, sourceId: string, staleSourcePath?: string) {
  if (!WORKFLOW_ID.test(viewerId) || (sourceId && !WORKFLOW_ID.test(sourceId))) throw new FileAccessError();
  const id = clusters.getClusterIdForWorkflow(viewerId);
  const stored = id ? await clusters.readCluster(id) : null;
  const cluster = stored?.members.includes(viewerId) ? stored : null;
  const members = new Map<string, Promise<Member>>();
  const member = (workflowId: string): Promise<Member> => {
    if (workflowId !== viewerId && !cluster?.members.includes(workflowId)) throw new FileAccessError();
    let value = members.get(workflowId);
    if (!value) {
      value = (async () => {
        const bound = await resolveBoundCwd(undefined, workflowId);
        // Saved members may have a recorded working directory before the tab
        // rehydrates. Only the current cluster record provides that binding.
        const cwd = bound.ok ? bound.cwd : cluster ? clusters.memberCwdFor(cluster, workflowId) : null;
        if (!cwd) throw new FileAccessError();
        return { workflowId, cwd, canonicalCwd: safeDirectory(cwd), name: clusters.displayNameFor(workflowId), live: bound.ok };
      })();
      members.set(workflowId, value);
    }
    return value;
  };
  const viewer = await member(viewerId);
  const memberIds = cluster?.members ?? [viewerId];
  const formerMember = (id: string): string | undefined => {
    const former = cluster?.formerMembers;
    const replacement = former && Object.hasOwn(former, id) ? former[id] : undefined;
    return replacement && memberIds.includes(replacement) ? replacement : undefined;
  };
  const isolatedMember = (id: string) => isIsolatedAccessMode(cluster?.memberAccessModes?.[id]);
  const viewerIsolated = Boolean(cluster?.research) || isolatedMember(viewerId);
  const sourceMember = memberIds.includes(sourceId) ? sourceId : formerMember(sourceId);
  const viewerOnly = Boolean(sourceId && !sourceMember);
  const permitsWorkflowFiles = (id: string) => {
    const config = workflows.get(id)?.config;
    return config?.kind !== 'chat' && !config?.incognito && !isolatedMember(id);
  };
  if (sourceMember && sourceId !== sourceMember && (viewerIsolated || isolatedMember(sourceMember))) {
    if (staleSourcePath && workflowFileLocation(staleSourcePath)) throw workflowScopeError();
    throw new FileAccessError();
  }
  if (viewerOnly && (!cluster || viewerIsolated || !permitsWorkflowFiles(viewerId) || !staleSourcePath
    || !(isPathWithin(viewer.cwd, staleSourcePath) || isPathWithin(viewer.canonicalCwd, staleSourcePath)
      || geminiScratchKey(staleSourcePath) !== undefined))) {
    if (staleSourcePath && workflowFileLocation(staleSourcePath)) {
      throw viewerIsolated || !permitsWorkflowFiles(viewerId) ? workflowScopeError() : workflowProjectError();
    }
    throw new FileAccessError();
  }
  if (viewerOnly) {
    const sourceClusterId = clusters.getClusterIdForWorkflow(sourceId);
    const sourceCluster = sourceClusterId ? await clusters.readCluster(sourceClusterId) : null;
    if (sourceCluster?.research || isIsolatedAccessMode(sourceCluster?.memberAccessModes?.[sourceId])) throw workflowScopeError();
  }
  const source = sourceMember ? await member(sourceMember) : viewer;
  const isolated = viewerIsolated || isolatedMember(source.workflowId);
  const canReadWorkflowFiles = (owner: string) => {
    const knownOwner = memberIds.find(id => id.toLowerCase() === owner.toLowerCase()) ?? formerMember(owner);
    return !isolated && permitsWorkflowFiles(viewerId) && permitsWorkflowFiles(source.workflowId)
      && permitsWorkflowFiles(knownOwner ?? owner);
  };
  return { viewer, source, member, memberIds, clustered: !!cluster, isolated, viewerOnly, permitsWorkflowFiles, canReadWorkflowFiles };
}

export type ConversationScope = Awaited<ReturnType<typeof conversationScope>>;

// Validate the output store against the member's cluster/workflow binding.
export async function conversationOutputContext(member: Member) {
  const ctx = await outputContext(member.cwd, member.workflowId);
  if (path.relative(member.canonicalCwd, safeDirectory(ctx.cwd)) !== '') throw new FileAccessError();
  return ctx;
}

export function conversationPeerIds(scope: ConversationScope): string[] {
  return scope.memberIds.filter(id => id !== scope.source.workflowId).slice(0, MAX_PEERS);
}

const nameKey = (name: string) => process.platform === 'win32' ? name.toLowerCase() : name;

function projectRoot(member: Member): SearchRoot { return { dir: member.canonicalCwd, member, artifacts: false }; }
function artifactRoot(member: Member): SearchRoot {
  return { dir: artifactsDir(member.canonicalCwd, member.workflowId), member, artifacts: true };
}

function matchIn(root: SearchRoot, file: string): FileMatch {
  return { path: file, workflowId: root.member.workflowId, name: root.artifacts ? root.member.name : 'Project', artifact: root.artifacts };
}

// Artifact paths must stay in their owner's artifact tree, including when an
// alias in the project resolved to that tree or the owner lives in a worktree.
async function checkArtifact(file: string, owner: string, scope: ConversationScope, access: ReadAccessContext): Promise<FileMatch> {
  const root = artifactRoot(await scope.member(owner));
  const writtenRoot = artifactsDir(root.member.cwd, owner);
  if (!isPathWithin(root.dir, file) && !isPathWithin(writtenRoot, file)) throw new FileAccessError();
  // A linked artifact root would make another directory the owner's tree.
  if (await access.safeDirectory(root.dir) !== root.dir) throw new FileAccessError();
  return matchIn(root, await access.confinedPath(file, [root.dir, writtenRoot]));
}

async function exactFile(file: string, member: Member, scope: ConversationScope, access: ReadAccessContext): Promise<FileMatch> {
  const owner = artifactOwner(file);
  if (owner) {
    try { return await checkArtifact(file, owner, scope, access); }
    catch (err) {
      if (!missing(err)) throw err;
      // Keep the link to an output moved through Arco's output index.
      const producer = await scope.member(owner);
      const tracked = await import('../outputs.js').then(m => m.resolveTrackedOutput(producer.cwd, owner, file)).catch(() => null);
      if (!tracked) throw err;
      const trackedOwner = artifactOwner(tracked);
      return trackedOwner ? checkArtifact(tracked, trackedOwner, scope, access)
        : { path: tracked, workflowId: owner, name: producer.name, artifact: true };
    }
  }
  const real = member.live
    ? await resolveBrowserRead(file, member.cwd, member.workflowId)
    : await access.confinedPath(file, [member.cwd]);
  const realOwner = artifactOwner(real);
  return realOwner ? checkArtifact(real, realOwner, scope, access) : { path: real, workflowId: member.workflowId };
}

interface SearchResult { matches: FileMatch[]; searched: SearchRoot[]; recordedMembers: string[]; truncated: boolean; nextPass?: number }

// Directory enumeration is bounded across the whole request. Listings don't
// follow links or descend into hidden/runtime trees. A matching regular file
// and every directory are checked under the same root before use. Each root
// receives a share of the budget left after earlier roots.
async function searchName(root: SearchRoot, name: string, access: ReadAccessContext,
  matches: Map<string, FileMatch>, maxEntries: number, maxDepth: number) {
  let entries = 0;
  let incomplete = false;
  async function walk(dir: string, depth: number): Promise<void> {
    if (entries >= maxEntries || matches.size >= MAX_CHOICES || depth > maxDepth) {
      incomplete = true;
      return;
    }
    try {
      if (await access.confinedPath(dir, [root.dir], 'directory') !== dir) return;
      for await (const entry of await opendir(dir)) {
        if (entries >= maxEntries || matches.size >= MAX_CHOICES) {
          incomplete = true;
          break;
        }
        entries++;
        if (entry.name.startsWith('.') || ['node_modules', 'raw-tools'].includes(entry.name.toLowerCase())) continue;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(file, depth + 1);
        else if (entry.isFile() && nameKey(entry.name) === nameKey(name)) {
          const resolved = await access.confinedPath(file, [root.dir]).catch(err => {
            if (missing(err) || err instanceof FileAccessError) return undefined;
            throw err;
          });
          if (resolved === file) matches.set(file, matchIn(root, file));
        }
      }
    } catch (err) {
      if (!missing(err) && (err as NodeJS.ErrnoException).code !== 'EACCES' && (err as NodeJS.ErrnoException).code !== 'EPERM') throw err;
    }
  }
  await walk(root.dir, 0);
  return { entries, incomplete };
}

export async function resolveConversationFile(asked: string, scope: ConversationScope,
  options: { exact: boolean; sourceKnown: boolean; legacyOwner: string; pass?: number; destination?: boolean; allowExternal?: boolean; allowWorkflowFiles?: boolean }): Promise<SearchResult> {
  const { source } = scope;
  const access = await createReadAccessContext();
  if (!asked || asked.includes('\0')) throw new FileAccessError();
  if (options.exact && !path.isAbsolute(asked)) throw new FileAccessError();
  const absolute = path.resolve(source.cwd, asked);
  const location = workflowFileLocation(absolute);
  if (location && path.isAbsolute(asked) && options.allowWorkflowFiles && !options.legacyOwner) {
    const { owner, tree } = location;
    if (!WORKFLOW_ID.test(owner)) throw new FileAccessError();
    if (!scope.canReadWorkflowFiles(owner)) throw workflowScopeError();
    const currentOwner = scope.memberIds.find(id => nameKey(id) === nameKey(owner));
    const ids = scope.viewerOnly ? [scope.viewer.workflowId]
      : [...new Set([currentOwner ?? scope.viewer.workflowId, scope.viewer.workflowId, ...scope.memberIds])];
    for (const id of ids) {
      if (!scope.permitsWorkflowFiles(id)) continue;
      const member = await scope.member(id).catch(err => {
        if (err instanceof FileAccessError || missing(err)) return undefined;
        throw err;
      });
      if (!member || ![member.cwd, member.canonicalCwd].some(cwd => isPathWithin(workflowFileRoot(cwd, owner, tree), absolute))) continue;
      try {
        const real = await access.workflowFile(absolute, member.cwd, member.canonicalCwd, owner, tree);
        if (options.exact && real !== asked) throw missingFile();
        const match: FileMatch = {
          path: real, workflowId: currentOwner ?? member.workflowId,
          workflowTree: workflowFileRoot(member.canonicalCwd, owner, tree),
          ...(tree === 'artifacts' ? { artifact: true, name: currentOwner === id ? member.name : owner } : {}),
        };
        return { matches: [match], searched: [], recordedMembers: [], truncated: false };
      } catch (err) {
        if (!missing(err)) throw err;
        // Preserve tracked moves for current member artifacts.
        const match = tree === 'artifacts' && currentOwner === id && !scope.viewerOnly && !options.exact
          ? await exactFile(absolute, source, scope, access).catch(error => {
            if (missing(error)) return undefined;
            throw error;
          })
          : undefined;
        return { matches: match ? [match] : [], searched: [], recordedMembers: [], truncated: false };
      }
    }
    throw workflowProjectError();
  }
  if (scope.viewerOnly) {
    if (location) throw workflowProjectError();
    const real = await access.confinedPath(absolute, [scope.viewer.cwd]);
    assertOrdinaryConversationPath(real);
    return { matches: [{ path: real, workflowId: scope.viewer.workflowId }], searched: [], recordedMembers: [], truncated: false };
  }
  access.assertSafePath(absolute);
  const bare = !/[\\/]/.test(asked) && !asked.startsWith('.');
  if (options.legacyOwner && (!bare || !scope.clustered || !scope.memberIds.includes(options.legacyOwner))) throw new FileAccessError();

  const result: SearchResult = { matches: [], searched: [], recordedMembers: [], truncated: false };
  const matches = new Map<string, FileMatch>();
  const pass = options.pass ?? 0;
  const project = projectRoot(source);
  const artifacts = artifactRoot(source);

  const probe = async (read: () => Promise<FileMatch>, bestEffort = false) => {
    try {
      const match = await read();
      matches.set(match.path, match);
    } catch (err) {
      if (!missing(err) && !(bestEffort && err instanceof FileAccessError)) throw err;
    }
  };
  const finish = () => ({ ...result, matches: [...matches.values()] });

  const qualified = path.isAbsolute(asked) || /^(?:\.\.?)[\\/]/.test(asked);
  if (!path.isAbsolute(asked) && path.win32.isAbsolute(asked)) return finish();
  if (!options.legacyOwner) {
    result.searched.push(project);
    await probe(async () => {
      const match = await exactFile(absolute, source, scope, access).catch(async err => {
        if (!(err instanceof FileAccessError) || !options.allowExternal || scope.isolated || !path.isAbsolute(asked)) throw err;
        const external = await externalConversationFile(absolute, access);
        return { ...external, workflowId: source.workflowId };
      });
      const resolved = workflowFileLocation(match.path);
      if (options.allowWorkflowFiles && path.isAbsolute(asked) && resolved) {
        if (!scope.canReadWorkflowFiles(resolved.owner)) throw workflowScopeError();
        const owner = await scope.member(resolved.owner);
        await access.workflowFile(match.path, owner.cwd, owner.canonicalCwd, resolved.owner, resolved.tree);
      }
      return match;
    });
    if (options.exact || options.destination || qualified || (!bare && matches.size)) {
      if (options.exact && matches.size && !matches.has(asked)) throw missingFile();
      return finish();
    }
  }

  // Direct path evidence survives an incomplete tree walk. Git returns only
  // matching tracked paths; bounded output indexes also supply untracked
  // files produced by authorized members. Both are still ordinary checked reads.
  // An output record is a path hint. The selected read checks its owner and
  // confinement again.
  const probeProjectName = async () => {
    const pattern = asked.replace(/[?*\[]/g, char => `[${char}]`);
    const magic = process.platform === 'win32' ? 'glob,icase' : 'glob';
    const tracked = await runGit(project.dir, ['ls-files', '-z', '--', `:(${magic})**/${pattern}`]);
    await probeRecordedPaths(source, tracked.stdout.split('\0').filter(Boolean).map(file => path.resolve(project.dir, file)));
  };

  const probeRecordedPaths = async (member: Member, candidates: string[]) => {
    let checked = 0;
    const roots = options.legacyOwner ? [artifactRoot(member)] : [artifactRoot(member), project];
    for (const file of new Set(candidates)) {
      const root = roots.find(candidate => isPathWithin(candidate.dir, file));
      if (!root || nameKey(path.basename(file)) !== nameKey(asked)) continue;
      const relative = path.relative(root.dir, file);
      if (!relative || relative.split(path.sep).some(part => part.startsWith('.') || ['node_modules', 'raw-tools'].includes(part.toLowerCase()))) continue;
      if (matches.size >= MAX_CHOICES || checked++ >= MAX_CHOICES * 4) { result.truncated = true; break; }
      await probe(async () => {
        if (root.artifacts) return checkArtifact(file, member.workflowId, scope, access);
        const resolved = await access.confinedPath(file, [project.dir]);
        return exactFile(resolved, source, scope, access);
      }, true);
    }
  };

  const probeOutputRecords = async (roots: SearchRoot[]) => {
    for (const { member } of roots) {
      if (matches.size >= MAX_CHOICES) { result.truncated = true; break; }
      const ctx = await conversationOutputContext(member).catch(() => null);
      if (!ctx) continue;
      const index = await readOutputIndex(ctx.cwd, ctx.workflowId).catch(() => null);
      if (index) await probeRecordedPaths(member, index.entries.flatMap(entry => entry.path ? [entry.path] : []));
    }
  };

  const probeGeminiName = async (roots: SearchRoot[]) => {
    for (const { member } of roots) {
      if (matches.size >= MAX_CHOICES) { result.truncated = true; break; }
      const ctx = await conversationOutputContext(member).catch(() => null);
      if (!ctx) continue;
      result.recordedMembers.push(member.name);
      const rows = await listGeminiArtifacts(ctx.cwd, ctx.workflowId, { name: asked, limit: MAX_CHOICES + 1 }).catch(() => []);
      for (const row of rows) {
        if (matches.size >= MAX_CHOICES) { result.truncated = true; break; }
        matches.set(row.path, { path: row.path, workflowId: member.workflowId, name: member.name, artifact: true, gemini: true });
      }
    }
  };

  const peerRoots = async (): Promise<SearchRoot[]> => {
    const ids = options.legacyOwner ? [options.legacyOwner] : scope.memberIds.filter(id => id !== source.workflowId);
    if (ids.length > MAX_PEERS) result.truncated = true;
    const roots: SearchRoot[] = [];
    for (const id of options.legacyOwner ? ids : conversationPeerIds(scope)) {
      const member = await scope.member(id).catch(err => {
        if (err instanceof FileAccessError || missing(err)) return null;
        throw err;
      });
      if (member) roots.push(artifactRoot(member));
    }
    return roots;
  };

  const probeRoots = async (roots: SearchRoot[]) => {
    for (const root of roots) {
      const target = path.resolve(root.dir, asked);
      if (!isPathWithin(root.dir, target)) continue;
      result.searched.push(root);
      await probe(() => checkArtifact(target, root.member.workflowId, scope, access), true);
      if (matches.size >= MAX_CHOICES) {
        result.truncated = true;
        return;
      }
    }
  };
  const walkRoots = async (roots: SearchRoot[]) => {
    const { entries, depth } = SEARCH_LIMITS[pass];
    let left = entries;
    let incomplete = false;
    for (const [index, root] of roots.entries()) {
      if (matches.size >= MAX_CHOICES) { result.truncated = true; break; }
      const share = Math.floor(left / (roots.length - index));
      const walked = await searchName(root, asked, access, matches, share, depth);
      left -= walked.entries;
      if (walked.incomplete) incomplete = true;
    }
    if (incomplete) {
      result.truncated = true;
      if (matches.size < MAX_CHOICES && pass + 1 < SEARCH_LIMITS.length) result.nextPass = pass + 1;
    }
  };

  const peers = await peerRoots();
  const roots = options.legacyOwner ? peers : [artifacts, ...peers];
  if (!bare && options.sourceKnown && !options.legacyOwner) {
    await probeRoots([artifacts]);
    if (!matches.size) await probeRoots(peers);
    return finish();
  }
  await probeRoots(roots);
  if (bare) {
    if (!options.legacyOwner) await probeProjectName();
    await probeOutputRecords(roots);
    await probeGeminiName(roots);
    await walkRoots(options.legacyOwner ? roots : [...roots, project]);
  }
  if (options.legacyOwner && !matches.size && !result.truncated) throw new FileAccessError();
  return finish();
}
