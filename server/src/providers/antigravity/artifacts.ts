// The CLI owns its session files. Arco binds outputs to a workflow at turn
// completion, independently of writable project metadata. An explicit refresh
// can rescan a session already identified by that private record.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { arcoHome } from '../../arcoHome.js';
import { atomicWriteFile, withFileLock } from '../../atomicFile.js';
import { openCheckedFile } from '../../checkedFile.js';
import { assertSpellingSafe, FileAccessError } from '../../fileAccessPolicy.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_NAMES = 2000;
const MAX_SCAN_ENTRIES = 16384;
const skipped = new Set(['scratch', 'logs', 'worktrees', 'raw-tools']);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function validName(key: string): boolean {
  const [session, ...parts] = key.split('/');
  // Apply ordinary browser filename rules below the one authorized provider
  // directory. Its parent is deliberately outside the general browser roots.
  try { assertSpellingSafe('/' + key, path.posix); } catch { return false; }
  return UUID.test(session) && parts.length >= 1 && parts.length <= 4 && parts.every(validPart)
    && parts.slice(0, -1).every(part => !skipped.has(part.toLowerCase()));
}

function validPart(part: string): boolean {
  return part.length > 0 && !part.startsWith('.') && !/[\\:\x00-\x1f]/.test(part)
    && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
    && !/\.metadata\.json$|\.resolved(?:\.\d+)?$/i.test(part);
}

// The CLI directs agents to keep intermediate files in the scratch folder of
// a session. That folder never reaches Outputs. An explicit conversation link
// can name one ordinary file in it; the key is `<session>/scratch/<subpath>`.
const MAX_SCRATCH_DEPTH = 16;
export function geminiScratchKey(file: string): string | undefined {
  const match = /[\\/]\.gemini[\\/]antigravity-cli[\\/]brain[\\/]([^\\/]+)[\\/]scratch[\\/](.+)$/.exec(file);
  if (!match) return undefined;
  const session = match[1].toLowerCase();
  const parts = match[2].split(/[\\/]/);
  const key = [session, 'scratch', ...parts].join('/');
  try { assertSpellingSafe('/' + key, path.posix); } catch { return undefined; }
  return UUID.test(session) && parts.length <= MAX_SCRATCH_DEPTH && parts.every(part =>
    validPart(part) && !['logs', 'worktrees', 'raw-tools'].includes(part.toLowerCase())) ? key : undefined;
}

export function geminiSessionKey(file: string): string | null | undefined {
  const match = /[\\/]\.gemini[\\/]antigravity-cli[\\/]brain[\\/](.*)$/i.exec(file);
  if (!match) return undefined;
  const [session, ...parts] = match[1].split(/[\\/]/);
  const key = [session.toLowerCase(), ...parts].join('/');
  return validName(key) ? key : null;
}

async function manifest(cwd: string, workflowId: string) {
  return path.join(arcoHome(), 'gemini-artifacts-' + digest(JSON.stringify([await realpath(cwd), workflowId])) + '.json');
}

// Keep the flat name array readable by older Arco builds after a rollback.
async function names(file: string): Promise<string[]> {
  const handle = await openCheckedFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!handle) return [];
  try {
    if ((await handle.stat()).size > 8 * 1024 * 1024) throw new FileAccessError();
    const rows: unknown = JSON.parse(await handle.readFile('utf8'));
    if (!Array.isArray(rows) || rows.length > MAX_NAMES
      || !rows.every(row => typeof row === 'string' && validName(row))) throw new FileAccessError();
    return rows;
  } finally { await handle.close(); }
}

async function brainRoot() {
  return path.join(await realpath(homedir()), '.gemini', 'antigravity-cli', 'brain');
}

// Recheck the spelling, link count and size for each listing and each read.
// Callers serve bytes from this same handle, up to the checked size.
async function openArtifact(root: string, key: string) {
  const file = path.join(root, ...key.split('/'));
  const handle = await openCheckedFile(file);
  try {
    const info = await handle.stat();
    if (info.nlink !== 1 || info.size > MAX_BYTES) throw new FileAccessError();
    return { handle, info, file };
  } catch (error) { await handle.close(); throw error; }
}

// Scratch files are not registered, so every read proves the whole chain
// again: the three provider folders are real directories, no component below
// them is a link, and the opened file has a single name. There is no size cap
// here because media is streamed from the checked handle.
export async function openGeminiScratch(file: string) {
  const key = geminiScratchKey(file);
  if (!key || !path.isAbsolute(file)) throw new FileAccessError();
  const root = await brainRoot();
  const parts = key.split('/');
  const target = path.join(root, ...parts);
  const written = path.join(homedir(), '.gemini', 'antigravity-cli', 'brain', ...parts);
  if (path.relative(target, file) !== '' && path.relative(written, file) !== '') throw new FileAccessError();
  const scratch = path.join(root, parts[0], 'scratch');
  for (const dir of [root, path.dirname(scratch), scratch]) {
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(dir) !== dir) throw new FileAccessError();
  }
  if (await realpath(target) !== target) throw new FileAccessError();
  const handle = await openCheckedFile(target);
  try {
    const info = await handle.stat();
    if (info.nlink !== 1) throw new FileAccessError();
    return { handle, info, file: target, tree: scratch };
  } catch (error) { await handle.close(); throw error; }
}

interface GeminiArtifactSession { sessionId: string; storeCwd: string; workflowId: string }

export function collectGeminiArtifacts(opts: GeminiArtifactSession) {
  return scanGeminiArtifacts(opts, false);
}

export function refreshGeminiArtifacts(opts: GeminiArtifactSession) {
  return scanGeminiArtifacts(opts, true);
}

async function scanGeminiArtifacts(opts: GeminiArtifactSession, knownOnly: boolean) {
  const session = opts.sessionId.toLowerCase();
  if (!UUID.test(session)) return true;
  const root = await brainRoot();
  const file = await manifest(opts.storeCwd, opts.workflowId);
  return withFileLock(file, async () => {
    const previous = await names(file);
    const prefix = session + '/';
    const oldSessionKeys = previous.filter(key => key.startsWith(prefix));
    if (knownOnly && oldSessionKeys.length === 0) throw new FileAccessError();
    const otherKeys = previous.filter(key => !key.startsWith(prefix));
    // Refreshing an older session does not evict another session's names.
    const budget = knownOnly ? MAX_NAMES - otherKeys.length : MAX_NAMES;
    const found = new Set<string>();
    let visited = 0;
    let complete = true;

    async function walk(prefix: string, depth: number) {
      const dir = path.join(root, ...prefix.split('/'));
      if (await realpath(dir).catch(() => '') !== dir) return;
      for await (const entry of await opendir(dir)) {
        if (++visited > MAX_SCAN_ENTRIES || found.size >= budget) {
          complete = false;
          return;
        }
        const key = prefix + '/' + entry.name;
        if (!validName(key)) continue;
        if (entry.isDirectory() && depth < 3 && !skipped.has(entry.name.toLowerCase())) {
          await walk(key, depth + 1);
          if (!complete) return;
        } else if (entry.isFile()) {
          const opened = await openArtifact(root, key).catch(() => null);
          if (opened) { await opened.handle.close(); found.add(key); }
        }
      }
    }

    await walk(session, 0);
    const sessionKeys = complete ? [...found] : [...new Set([...oldSessionKeys, ...found])].slice(0, budget);
    const keys = otherKeys.concat(sessionKeys).slice(-MAX_NAMES);
    if (JSON.stringify(keys) !== JSON.stringify(previous)) {
      await atomicWriteFile(file, JSON.stringify(keys), { mode: 0o600, skipMkdir: true });
    }
    return complete;
  });
}

const idFor = (key: string) => 'gemini-' + digest(key);
export async function listGeminiArtifacts(cwd: string, workflowId: string, byName?: { name: string; limit: number }) {
  const keys = await names(await manifest(cwd, workflowId));
  const rows = [];
  if (keys.length) {
    const root = await brainRoot();
    const basenameKey = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
    for (const key of keys) {
      if (byName && basenameKey(path.posix.basename(key)) !== basenameKey(byName.name)) continue;
      const opened = await openArtifact(root, key).catch(() => null);
      if (!opened) continue;
      await opened.handle.close();
      rows.push({ id: idFor(key), path: opened.file, name: path.basename(opened.file), size: opened.info.size, mtime: opened.info.mtimeMs });
      if (byName && rows.length >= byName.limit) break;
    }
  }
  return rows;
}

// A requested path can pick a previously registered session. Ownership comes
// only from the private workflow record, even for archived provider sessions.
export async function recordedGeminiSession(cwd: string, workflowId: string, key: string, file: string) {
  if (!validName(key) || !path.isAbsolute(file)) return undefined;
  const root = await brainRoot();
  if (path.relative(path.join(root, ...key.split('/')), file) !== '') return undefined;
  const session = key.slice(0, 36);
  const keys = await names(await manifest(cwd, workflowId));
  return keys.some(name => name.startsWith(session + '/'))
    ? { sessionId: session, recorded: keys.includes(key) } : undefined;
}

export async function openGeminiArtifact(cwd: string, workflowId: string, selector: { key: string; path?: string } | { id: string }) {
  const keys = await names(await manifest(cwd, workflowId));
  const key = keys.find(item => 'key' in selector ? item === selector.key : idFor(item) === selector.id);
  if (!key) throw new FileAccessError();
  const root = await brainRoot();
  if ('path' in selector && selector.path && path.relative(path.join(root, ...key.split('/')), selector.path) !== '') {
    throw new FileAccessError();
  }
  return { ...await openArtifact(root, key), id: idFor(key) };
}
