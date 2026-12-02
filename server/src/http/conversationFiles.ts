import path from 'node:path';
import { opendir } from 'node:fs/promises';
import * as clusters from '../clusterStore.js';
import { createReadAccessContext, FileAccessError, isPathWithin, safeDirectory, type ReadAccessContext } from '../fileAccessPolicy.js';
import { artifactsDir } from '../workers/limits.js';
import { resolveBoundCwd } from './writeConfinement.js';
import { resolveBrowserRead } from './readConfinement.js';

const WORKFLOW_ID = /^[a-z0-9_-]{1,64}$/i;
const MAX_ENTRIES = 8192;
const MAX_DEPTH = 12;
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
}

const missing = (err: unknown) => ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '');
const missingFile = () => Object.assign(new Error('File not found.'), { code: 'ENOENT' });
const artifactOwner = (file: string) => /(?:^|[\\/])\.arco[\\/]workflows[\\/]([^\\/]+)[\\/]artifacts(?:[\\/]|$)/i.exec(file)?.[1];

export async function conversationScope(viewerId: string, sourceId: string) {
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
  const source = sourceId ? await member(sourceId) : viewer;
  return { source, member, memberIds: cluster?.members ?? [viewerId], clustered: !!cluster };
}

type ConversationScope = Awaited<ReturnType<typeof conversationScope>>;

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

interface SearchResult { matches: FileMatch[]; searched: SearchRoot[]; truncated: boolean }
interface SearchBudget { entries: number; truncated: boolean }

// Directory enumeration is bounded across the whole request. Listings don't
// follow links or descend into hidden/runtime trees. A matching regular file
// and every directory are checked under the same root before use.
async function searchName(root: SearchRoot, name: string, access: ReadAccessContext,
  matches: Map<string, FileMatch>, budget: SearchBudget): Promise<void> {
  async function walk(dir: string, depth: number): Promise<void> {
    if (budget.entries >= MAX_ENTRIES || matches.size >= MAX_CHOICES || depth > MAX_DEPTH) {
      budget.truncated = true;
      return;
    }
    try {
      if (await access.confinedPath(dir, [root.dir], 'directory') !== dir) return;
      for await (const entry of await opendir(dir)) {
        if (budget.entries++ >= MAX_ENTRIES || matches.size >= MAX_CHOICES) {
          budget.truncated = true;
          break;
        }
        if (entry.name.startsWith('.') || ['node_modules', 'raw-tools'].includes(entry.name.toLowerCase())) continue;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(file, depth + 1);
        else if (entry.isFile() && (process.platform === 'win32' ? entry.name.toLowerCase() === name.toLowerCase() : entry.name === name)) {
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
}

export async function resolveConversationFile(asked: string, scope: ConversationScope,
  options: { exact: boolean; sourceKnown: boolean; legacyOwner: string }): Promise<SearchResult> {
  const { source } = scope;
  const access = await createReadAccessContext();
  if (!asked || asked.includes('\0')) throw new FileAccessError();
  if (options.exact && !path.isAbsolute(asked)) throw new FileAccessError();
  const absolute = path.resolve(source.cwd, asked);
  access.assertSafePath(absolute);
  const bare = !/[\\/]/.test(asked) && !asked.startsWith('.');
  if (options.legacyOwner && (!bare || !scope.clustered || !scope.memberIds.includes(options.legacyOwner))) throw new FileAccessError();

  const result: SearchResult = { matches: [], searched: [], truncated: false };
  const matches = new Map<string, FileMatch>();
  const budget: SearchBudget = { entries: 0, truncated: false };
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
  const finish = () => ({ ...result, matches: [...matches.values()], truncated: budget.truncated });

  const qualified = path.isAbsolute(asked) || /^(?:\.\.?)[\\/]/.test(asked);
  if (!path.isAbsolute(asked) && path.win32.isAbsolute(asked)) return finish();
  if (!options.legacyOwner) {
    result.searched.push(project);
    await probe(() => exactFile(absolute, source, scope, access));
    if (options.exact || qualified || (!bare && matches.size)) {
      if (options.exact && matches.size && !matches.has(asked)) throw missingFile();
      return finish();
    }
  }

  const peerRoots = async (): Promise<SearchRoot[]> => {
    const ids = options.legacyOwner ? [options.legacyOwner] : scope.memberIds.filter(id => id !== source.workflowId);
    if (ids.length > MAX_PEERS) budget.truncated = true;
    const roots: SearchRoot[] = [];
    for (const id of ids.slice(0, MAX_PEERS)) {
      const member = await scope.member(id).catch(err => {
        if (err instanceof FileAccessError || missing(err)) return null;
        throw err;
      });
      if (member) roots.push(artifactRoot(member));
    }
    return roots;
  };

  const search = async (roots: SearchRoot[], projectFallback?: SearchRoot) => {
    for (const root of roots) {
      const target = path.resolve(root.dir, asked);
      if (!isPathWithin(root.dir, target)) continue;
      result.searched.push(root);
      await probe(() => checkArtifact(target, root.member.workflowId, scope, access), true);
      if (matches.size >= MAX_CHOICES) {
        budget.truncated = true;
        return;
      }
    }
    if (!bare) return;
    for (const root of projectFallback ? [...roots, projectFallback] : roots) {
      await searchName(root, asked, access, matches, budget);
      if (budget.entries >= MAX_ENTRIES || matches.size >= MAX_CHOICES) {
        budget.truncated = true;
        break;
      }
    }
  };

  if (options.legacyOwner) {
    await search(await peerRoots());
    if (!matches.size) throw new FileAccessError();
  } else if (options.sourceKnown) {
    await search([artifacts], project);
    if (!matches.size) await search(await peerRoots());
  } else {
    await search([artifacts, ...await peerRoots()], project);
  }
  return finish();
}
