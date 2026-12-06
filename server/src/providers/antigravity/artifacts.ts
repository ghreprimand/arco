// The CLI owns its session files. Only names observed at turn completion are
// recorded, independently of writable project metadata. No Gemini directory
// becomes a general file, media, editor or download root.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { opendir, realpath } from 'node:fs/promises';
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
  return UUID.test(session) && parts.length >= 1 && parts.length <= 4 && parts.every(part =>
    part.length > 0 && !part.startsWith('.') && !/[\\:\x00-\x1f]/.test(part)
    && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
    && !/\.metadata\.json$|\.resolved(?:\.\d+)?$/i.test(part))
    && parts.slice(0, -1).every(part => !skipped.has(part.toLowerCase()));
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

export async function collectGeminiArtifacts(opts: { sessionId: string; storeCwd: string; workflowId: string }) {
  const session = opts.sessionId.toLowerCase();
  if (!UUID.test(session)) return true;
  const root = await brainRoot();
  const file = await manifest(opts.storeCwd, opts.workflowId);
  return withFileLock(file, async () => {
    const previous = await names(file);
    const found = new Set<string>();
    let visited = 0;
    let complete = true;

    async function walk(prefix: string, depth: number) {
      const dir = path.join(root, ...prefix.split('/'));
      if (await realpath(dir).catch(() => '') !== dir) return;
      for await (const entry of await opendir(dir)) {
        if (++visited > MAX_SCAN_ENTRIES || found.size >= MAX_NAMES) {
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
    const prefix = session + '/';
    const oldSessionKeys = previous.filter(key => key.startsWith(prefix));
    const sessionKeys = complete ? [...found] : [...new Set([...oldSessionKeys, ...found])].slice(0, MAX_NAMES);
    const keys = previous.filter(key => !key.startsWith(prefix)).concat(sessionKeys).slice(-MAX_NAMES);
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
