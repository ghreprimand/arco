import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join } from 'path';
import { installIsolatedTestHome } from './testSupport/isolatedHome.js';

// A fake `claude` on PATH whose `auth status --json` behavior is picked by the
// FAKE_CLAUDE_MODE env var at call time (execFile inherits process.env). The
// fixture is a Node script: on POSIX it runs through its shebang; on Windows it
// sits behind an npm-style `claude.cmd` shim, which Arco resolves to the
// script (server/src/windowsCommand.ts), as for a real npm-installed CLI.
const binDir = mkdtempSync(join(tmpdir(), 'arco-auth-test-'));
installIsolatedTestHome(binDir);
const { getClaudeAuthStatus, triggerAuthLogin, githubStatusFromProbe } = await import('./auth.js');
const { saveTokens, clearTokens } = await import('./providers/claude-native/auth.js');
const fixture = `#!/usr/bin/env node
switch (process.env.FAKE_CLAUDE_MODE) {
  case 'in': console.log(JSON.stringify({ loggedIn: true, email: 'a@b.c' })); break;
  case 'out': console.log(JSON.stringify({ loggedIn: false })); process.exitCode = 1; break;
  case 'garbage': console.log('not json'); break;
  case 'unknown': console.log(JSON.stringify({ error: 'fixture probe unavailable' })); break;
  case 'crash': process.exitCode = 2; break;
}
`;
if (process.platform === 'win32') {
  writeFileSync(join(binDir, 'claude-fixture.js'), fixture);
  writeFileSync(join(binDir, 'claude.cmd'), '@"%dp0%\\claude-fixture.js" %*\r\n');
} else {
  writeFileSync(join(binDir, 'claude'), fixture);
  chmodSync(join(binDir, 'claude'), 0o755);
}
const origPath = process.env.PATH;
process.env.PATH = `${binDir}${delimiter}${origPath}`;

test.after(() => {
  process.env.PATH = origPath;
  delete process.env.FAKE_CLAUDE_MODE;
  rmSync(binDir, { recursive: true, force: true });
});

test('GitHub status distinguishes a missing CLI, signed-out credentials and an unknown probe', () => {
  assert.equal(githubStatusFromProbe('', '', { code: 'ENOENT' }).githubState, 'missing');
  assert.equal(githubStatusFromProbe('', 'You are not logged into any GitHub hosts. To log in, run: gh auth login', { code: 1 }).githubState, 'signed-out');
  const failed = githubStatusFromProbe('', 'network timed out', { code: 1 });
  assert.equal(failed.githubState, 'probe-failed');
  assert.equal(failed.probeFailed, true);
});

test('GitHub status accepts supported successful output on either stream', () => {
  const output = "github.com\n  ✓ Logged in to github.com account fixture (keyring)\n  - Token scopes: 'repo'\n";
  for (const [stdout, stderr] of [[output, ''], ['', output]]) {
    const status = githubStatusFromProbe(stdout, stderr);
    assert.equal(status.loggedIn, true);
    assert.equal(status.email, 'fixture');
  }
  assert.equal(githubStatusFromProbe('', 'Logged in to github.com as fixture (GH_TOKEN)').loggedIn, true);
});

// Order matters: the probe keeps a last-known answer across calls.
test('a failed probe before any good answer reads logged-out but flagged probeFailed', async () => {
  process.env.FAKE_CLAUDE_MODE = 'crash';
  const s = await getClaudeAuthStatus();
  assert.equal(s.loggedIn, false);
  assert.equal(s.probeFailed, true);
});

test('a parsed loggedIn:true is a fresh answer', async () => {
  process.env.FAKE_CLAUDE_MODE = 'in';
  const s = await getClaudeAuthStatus();
  assert.equal(s.loggedIn, true);
  assert.equal(s.probeFailed, undefined);
  assert.equal(s.email, 'a@b.c');
});

test('a flaky probe after a good answer keeps loggedIn (the false-chip regression)', async () => {
  for (const mode of ['garbage', 'crash']) {
    process.env.FAKE_CLAUDE_MODE = mode;
    const s = await getClaudeAuthStatus();
    assert.equal(s.loggedIn, true, mode);
    assert.equal(s.probeFailed, true, mode);
  }
});

test('a non-zero exit carrying loggedIn:false JSON is a real logged-out verdict', async () => {
  process.env.FAKE_CLAUDE_MODE = 'out';
  const s = await getClaudeAuthStatus();
  assert.equal(s.loggedIn, false);
  assert.equal(s.probeFailed, undefined);
});

test('Native credentials remain available when the independent CLI is signed out', async () => {
  process.env.FAKE_CLAUDE_MODE = 'out';
  await saveTokens({ accessToken: 'fixture-access', refreshToken: 'fixture-refresh', expiresAt: Date.now() + 3_600_000, obtainedAt: Date.now(), tokenType: 'Bearer', scope: 'fixture' });
  try {
    const status = await getClaudeAuthStatus();
    assert.equal(status.loggedIn, true, 'CLI sign-out must not hide Native credentials');
    assert.equal(status.cli?.loggedIn, false);
    assert.equal(status.native?.state, 'present');
    assert.equal(status.native?.execution, 'unverified');
  } finally { await clearTokens(); }
});

test('a JSON object without a Boolean CLI verdict remains unknown', async () => {
  process.env.FAKE_CLAUDE_MODE = 'in';
  const known = await getClaudeAuthStatus();
  process.env.FAKE_CLAUDE_MODE = 'unknown';
  const status = await getClaudeAuthStatus();
  assert.equal(status.loggedIn, true);
  assert.equal(status.cli?.loggedIn, true);
  assert.equal(status.cli?.probeFailed, true);
  assert.equal(status.cli?.stale, true);
  assert.equal(status.cli?.checkedAt, known.cli?.checkedAt);
});

test('CLI probe failure does not make present Native credentials unavailable', async () => {
  await saveTokens({ accessToken: 'fixture-access', refreshToken: 'fixture-refresh', expiresAt: Date.now() + 3_600_000, obtainedAt: Date.now(), tokenType: 'Bearer', scope: 'fixture' });
  process.env.FAKE_CLAUDE_MODE = 'out'; await getClaudeAuthStatus();
  process.env.FAKE_CLAUDE_MODE = 'crash';
  try {
    const status = await getClaudeAuthStatus();
    assert.equal(status.loggedIn, true);
    assert.equal(status.probeFailed, undefined);
    assert.equal(status.cli?.probeFailed, true);
    assert.equal(status.native?.probeFailed, undefined);
    assert.equal(status.native?.execution, 'unverified');
  } finally { await clearTokens(); }
});

test('CLI logins return a headless terminal command and never spawn', async () => {
  const cases: Array<[Parameters<typeof triggerAuthLogin>[0], RegExp]> = [
    ['claude', /^claude auth login --claudeai$/],
    ['codex', /^codex login --device-auth$/],
    ['cursor', process.platform === 'linux' ? /^env -u DISPLAY -u WAYLAND_DISPLAY NO_OPEN_BROWSER=1 cursor-agent login$/ : /^env NO_OPEN_BROWSER=1 cursor-agent login$/],
    ['github', /^gh auth login .*--web$/],
  ];
  for (const [provider, re] of cases) {
    const r = await triggerAuthLogin(provider);
    assert.equal(r.started, false, provider);
    assert.match(r.command ?? '', re, provider);
    assert.ok(r.manual?.includes(r.command!), provider);
  }
});

test('auth-less providers get a hint, not a command', async () => {
  for (const provider of [ 'ollama', 'lmstudio'] as const) {
    const r = await triggerAuthLogin(provider);
    assert.equal(r.command, undefined, provider);
    assert.ok(r.manual, provider);
  }
});

test('Codex reports the default account separately from configured profiles', async () => {
  const script = `#!/usr/bin/env node\nconsole.log((process.env.CODEX_HOME || '').endsWith('codex-work') ? (process.env.FAKE_CODEX_UNKNOWN ? 'Status unavailable' : 'Logged in using ChatGPT') : 'Not logged in');\n`;
  if (process.platform === 'win32') {
    writeFileSync(join(binDir, 'codex-fixture.js'), script);
    writeFileSync(join(binDir, 'codex.cmd'), '@"%dp0%\\codex-fixture.js" %*\r\n');
  } else {
    writeFileSync(join(binDir, 'codex'), script);
    chmodSync(join(binDir, 'codex'), 0o755);
  }
  const { patchSettings } = await import('./settings.js');
  const { getConnectionStatus } = await import('./auth.js');
  await patchSettings({ providerAccounts: { codex: [{ id: 'work', label: 'Work' }] } });
  const { resolveProviderAccount } = await import('./providerAccounts.js');
  assert.equal((await resolveProviderAccount('codex', 'work'))?.codexHome, join(process.env.ARCO_HOME!, 'provider-accounts', 'codex-work'));
  const status = await getConnectionStatus('codex');
  assert.equal(status.loggedIn, true);
  assert.equal(status.accountStatuses?.[0]?.loggedIn, true);
  assert.equal(status.defaultAccount?.loggedIn, false);
  process.env.FAKE_CODEX_UNKNOWN = '1';
  try {
    const inconclusive = await getConnectionStatus('codex');
    assert.equal(inconclusive.probeFailed, true);
    assert.equal(inconclusive.accountStatuses?.[0]?.probeFailed, true);
    assert.equal(inconclusive.accountStatuses?.[0]?.loggedIn, false);
    assert.equal(inconclusive.defaultAccount?.probeFailed, undefined);
    assert.equal(inconclusive.defaultAccount?.loggedIn, false);
  } finally {
    delete process.env.FAKE_CODEX_UNKNOWN;
  }
});
