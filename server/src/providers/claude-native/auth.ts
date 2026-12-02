
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import * as lockfile from 'proper-lockfile';
import { atomicWriteFile } from '../../atomicFile.js';
import { arcoHome, assertTestHomeSafe } from '../../arcoHome.js';
import { createHash } from 'node:crypto';
import { DEFAULT_CLAUDE_NATIVE_ACCOUNT, isClaudeNativeProfileId, type ClaudeCredentialBinding } from '@arco/shared';

// Store Native OAuth credentials in the `claude.native` namespace so other
// authentication modes can coexist without overwriting them. Restrictive file
// permissions, atomic replacement and a lock around refresh protect the token
// update; the lock is released before model requests are sent.

export interface ClaudeNativeTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  tokenType: string;
  scope: string;
  obtainedAt: number;
}

// The stamp changes with the actual credential material, including rotations.
// It exposes no token bytes and is not proof of account identity or execution.
export function nativeCredentialBinding(tokens?: ClaudeNativeTokens | null, accountRef = DEFAULT_CLAUDE_NATIVE_ACCOUNT): ClaudeCredentialBinding {
  return {
    source: 'claude-native', storeId: accountRef === DEFAULT_CLAUDE_NATIVE_ACCOUNT ? 'claude.native' : `claude.native:${accountRef}`,
    ...(tokens ? { revision: createHash('sha256').update(JSON.stringify([
      tokens.accessToken, tokens.refreshToken, tokens.expiresAt, tokens.obtainedAt, tokens.tokenType, tokens.scope,
    ])).digest('hex') } : {}),
  };
}

interface AuthFileShape {
  claude?: {
    native?: ClaudeNativeTokens;
  };
}

const ARCO_DIR = arcoHome();
function authPath(accountRef = DEFAULT_CLAUDE_NATIVE_ACCOUNT): string {
  if (accountRef === DEFAULT_CLAUDE_NATIVE_ACCOUNT) return join(ARCO_DIR, 'auth.json');
  if (!isClaudeNativeProfileId(accountRef)) throw new Error('Invalid Claude Native account ID.');
  return join(ARCO_DIR, 'provider-accounts', `claude-${accountRef}`, 'auth.json');
}

async function readRaw(path: string): Promise<AuthFileShape> {
  try {
    const buf = await fs.readFile(path, 'utf8');
    const parsed = JSON.parse(buf) as AuthFileShape;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
}

async function writeRaw(path: string, data: AuthFileShape): Promise<void> {
  await atomicWriteFile(path, JSON.stringify(data, null, 2), { mode: 0o600 });
}

// proper-lockfile requires an existing target. Exclusive creation prevents a
// concurrent first login from being overwritten by the initial empty file.
async function ensureFile(path: string): Promise<void> {
  assertTestHomeSafe(path);
  await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    await fs.writeFile(path, '{}\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}

export async function withAuthLock<T>(fn: () => Promise<T>, accountRef?: string): Promise<T> {
  const path = authPath(accountRef);
  await ensureFile(path);
  const release = await lockfile.lock(path, {
    retries: { retries: 10, minTimeout: 50, maxTimeout: 500 },
    stale: 30_000,
  });
  try {
    return await fn();
  } finally {
    await release();
  }
}

export async function loadTokens(accountRef?: string): Promise<ClaudeNativeTokens | null> {
  const data = await readRaw(authPath(accountRef));
  return data.claude?.native ?? null;
}

export async function saveTokens(next: ClaudeNativeTokens, accountRef?: string): Promise<void> {
  await withAuthLock(() => writeTokensUnlocked(next, accountRef), accountRef);
}

export async function clearTokens(accountRef?: string): Promise<void> {
  await withAuthLock(() => clearTokensUnlocked(accountRef), accountRef);
}

export async function clearTokensUnlocked(accountRef?: string): Promise<void> {
  const path = authPath(accountRef);
  const data = await readRaw(path);
  if (!data.claude?.native) return;
  delete data.claude.native;
  if (Object.keys(data.claude).length === 0) delete data.claude;
  await writeRaw(path, data);
}

// OAuth holds the profile lock while reading a refresh grant and writing its
// replacement. Reads outside the lock observe one complete file version.
export const readTokensUnlocked = loadTokens;

export async function writeTokensUnlocked(next: ClaudeNativeTokens, accountRef?: string): Promise<void> {
  const path = authPath(accountRef);
  const data = await readRaw(path);
  await writeRaw(path, { ...data, claude: { ...(data.claude ?? {}), native: next } });
}
