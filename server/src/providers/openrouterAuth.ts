import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import * as lockfile from 'proper-lockfile';
import { atomicWriteFile } from '../atomicFile.js';
import { arcoHome, assertTestHomeSafe } from '../arcoHome.js';
import { HOSTED_API, type HostedApiProvider } from '@arco/shared';

// The OpenRouter API key lives in ~/.arco/auth.json under `openrouter`, and the
// ALLMODELS key under `allmodels`, beside the Claude Native credentials. Each
// function takes the provider and touches only that provider's entry. The
// same rules apply: owner-only file mode,
// atomic replacement, and a lock on the file around every read-modify-write so
// a concurrent token refresh and a key save cannot overwrite each other.
//
// The key is never written to settings.json, never returned to the browser,
// and never logged. Callers outside this module get either the key for an
// outgoing request (resolveOpenRouterKey) or its status (openRouterKeyStatus).

export interface OpenRouterStoredKey {
  apiKey: string;
  updatedAt: number;
}

export type OpenRouterKeySource = 'stored' | 'env' | 'none';

const MAX_KEY_LENGTH = 512;

function authPath(): string {
  return join(arcoHome(), 'auth.json');
}

async function readRaw(path: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(path, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
}

// proper-lockfile needs an existing target; exclusive creation keeps a
// concurrent first write from being replaced by the empty file.
async function ensureFile(path: string): Promise<void> {
  assertTestHomeSafe(path);
  await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    await fs.writeFile(path, '{}\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}

async function withLock<T>(fn: (path: string) => Promise<T>): Promise<T> {
  const path = authPath();
  await ensureFile(path);
  const release = await lockfile.lock(path, { retries: { retries: 10, minTimeout: 50, maxTimeout: 500 }, stale: 30_000 });
  try { return await fn(path); } finally { await release(); }
}

// A key is one line of printable ASCII with no spaces. Anything else is a
// paste error (a header line, a quoted value, a whole file).
export function normalizeOpenRouterKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim();
  if (!key || key.length > MAX_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) return null;
  return key;
}

function storedKey(raw: Record<string, unknown>, provider: HostedApiProvider): OpenRouterStoredKey | null {
  const entry = raw[provider] as { apiKey?: unknown; updatedAt?: unknown } | undefined;
  const apiKey = normalizeOpenRouterKey(entry?.apiKey);
  if (!apiKey) return null;
  return { apiKey, updatedAt: typeof entry?.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0 };
}

export async function loadOpenRouterKey(provider: HostedApiProvider = 'openrouter'): Promise<OpenRouterStoredKey | null> {
  try { return storedKey(await readRaw(authPath()), provider); } catch { return null; }
}

export async function saveOpenRouterKey(value: unknown, now = Date.now(), provider: HostedApiProvider = 'openrouter'): Promise<boolean> {
  const apiKey = normalizeOpenRouterKey(value);
  if (!apiKey) return false;
  await withLock(async (path) => {
    const data = await readRaw(path);
    await atomicWriteFile(path, JSON.stringify({ ...data, [provider]: { apiKey, updatedAt: now } }, null, 2), { mode: 0o600 });
  });
  return true;
}

export async function clearOpenRouterKey(provider: HostedApiProvider = 'openrouter'): Promise<void> {
  await withLock(async (path) => {
    const data = await readRaw(path);
    if (!(provider in data)) return;
    delete data[provider];
    await atomicWriteFile(path, JSON.stringify(data, null, 2), { mode: 0o600 });
  });
}

// A saved key wins over the environment, so the key the operator sees as
// "stored" in Settings is always the one a turn uses.
export async function resolveOpenRouterKey(provider: HostedApiProvider = 'openrouter'): Promise<{ key: string | null; source: OpenRouterKeySource; updatedAt?: number }> {
  const stored = await loadOpenRouterKey(provider);
  if (stored) return { key: stored.apiKey, source: 'stored', updatedAt: stored.updatedAt };
  const env = normalizeOpenRouterKey(process.env[HOSTED_API[provider].keyEnv]);
  if (env) return { key: env, source: 'env' };
  return { key: null, source: 'none' };
}

export async function openRouterKeyStatus(provider: HostedApiProvider = 'openrouter'): Promise<{ configured: boolean; source: OpenRouterKeySource; updatedAt?: number }> {
  const { key, source, updatedAt } = await resolveOpenRouterKey(provider);
  return { configured: !!key, source, ...(updatedAt ? { updatedAt } : {}) };
}

// Replaces every occurrence of the current key in text bound for a log, a
// notice or a diagnostic file. Upstream error bodies are not expected to echo
// the key; this is the last line of defence if one does.
export function redactOpenRouterKey(text: string, key: string | null | undefined): string {
  return key && key.length >= 8 ? text.split(key).join('[redacted]') : text;
}
