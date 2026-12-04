import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUpdateManager, updateMode } from './updateManager.js';

const linuxSourceService = { platform: 'linux' as const, env: {}, mode: () => 'service' as const };

function packagedEntry(root: string) {
  const entry = join(root, 'scripts', 'packaging', 'arco.mjs');
  mkdirSync(join(root, 'scripts', 'packaging'), { recursive: true });
  writeFileSync(entry, '');
  return entry;
}

test('run mode distinguishes Linux user service and other deployments', () => {
  assert.equal(updateMode('linux', { INVOCATION_ID: 'fixture' }), 'service');
  assert.equal(updateMode('linux', {}), 'foreground');
  assert.equal(updateMode('darwin', { INVOCATION_ID: 'fixture' }), 'foreground');
  assert.equal(updateMode('win32', {}), 'foreground');
  assert.equal(updateMode('linux', { INVOCATION_ID: 'fixture', ARCO_DEPLOYMENT: 'docker' }), 'docker');
});

test('service update accepts no target, checks latest and uses a separate transient unit', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'arco-update-manager-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  const calls: Array<[string, string[]]> = [];
  const manager = createUpdateManager({ ...linuxSourceService, home: () => home, root: home,
    check: async () => ({ latest: 'v1.2.3', updateAvailable: true }), launch: (cmd, args) => { calls.push([cmd, args]); return { status: 0 }; } });
  assert.equal((await manager.start({ ref: 'main' })).status, 400);
  assert.deepEqual(await manager.start({ expectedLatest: 'v1.0.0' }),
    { ok: false, status: 409, error: 'The latest release changed. Review the new release before updating.' });
  const result = await manager.start({ expectedLatest: 'v1.2.3' }); assert.equal(result.status, 202);
  assert.equal(calls.length, 1); assert.equal(calls[0][0], 'systemd-run');
  assert.ok(calls[0][1].includes('--user')); assert.ok(calls[0][1].includes('--service-type=exec'));
  assert.ok(!calls[0][1].includes('--wait'));
  assert.ok(calls[0][1].includes('--yes')); assert.ok(calls[0][1].includes('--require-service')); assert.ok(!calls[0][1].includes('--ref'));
  const attempt = JSON.parse(readFileSync(join(home, 'update-result.json'), 'utf8'));
  assert.equal(attempt.outcome, 'running'); assert.match(attempt.attemptId, /^[a-f0-9-]{36}$/);
  assert.equal(result.attemptId, attempt.attemptId);
  assert.ok(attempt.startedAt > 0); assert.ok(attempt.fromVersion); assert.equal(attempt.target, 'v1.2.3');
  assert.ok(calls[0][1].includes(attempt.attemptId));
  assert.deepEqual(await manager.start({ expectedLatest: 'v1.2.3' }),
    { ok: false, status: 409, error: 'An update is already running.' });
});

test('an unsupported launch or missing release is refused and launch failures are reported', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'arco-update-manager-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  const manager = createUpdateManager({ ...linuxSourceService, home: () => home, mode: () => 'foreground' });
  assert.deepEqual(await manager.start({}),
    { ok: false, status: 409, error: 'Arco cannot update this launch from the browser.' });
  const absent = createUpdateManager({ ...linuxSourceService, home: () => home,
    check: async () => ({ latest: null, updateAvailable: false }),
    launch: () => assert.fail('no release is available to update to') });
  assert.deepEqual(await absent.start({ expectedLatest: 'v1.1.0' }),
    { ok: false, status: 409, error: 'No newer stable release is available.' });
  const broken = createUpdateManager({ ...linuxSourceService, home: () => home,
    check: async () => ({ latest: 'v1.1.0', updateAvailable: true }), launch: () => ({ status: 1 }) });
  assert.equal((await broken.start({ expectedLatest: 'v1.1.0' })).status, 503);
  assert.equal(broken.status().result!.message, 'Could not start a separate updater. Try again.');
});

test('an owned npm foreground launch queues an update without selecting a service', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'arco-foreground-update-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const entry = packagedEntry(home);
  const queued: string[][] = [];
  const options = { home: () => home, root: home, platform: 'linux' as const,
    env: { ARCO_PACKAGED: '1', ARCO_PORT: '45678', INVOCATION_ID: 'inherited', SYSTEMD_EXEC_PID: '4321' },
    packageInstallation: () => true,
    check: async () => ({ latest: 'v1.2.3', updateAvailable: true }),
    launch: () => assert.fail('foreground update must not select a service'),
    launchForeground: async (args: string[]) => { queued.push(args); } };
  const unknown = createUpdateManager({ ...options, argv: ['node', entry, 'unknown'] });
  assert.equal(unknown.status().mode, 'service');
  assert.equal(unknown.status().canUpdate, false);
  assert.equal((await unknown.start({ expectedLatest: 'v1.2.3' })).status, 409);
  const manager = createUpdateManager({ ...options, argv: ['node', entry, 'start'] });
  assert.equal(manager.status().mode, 'foreground');
  assert.equal(manager.status().canUpdate, true);
  const result = await manager.start({ expectedLatest: 'v1.2.3' });
  assert.equal(result.status, 202);
  assert.deepEqual(queued[0].slice(0, 7), [entry, 'package-update', 'v1.2.3', join(home, 'update-result.json'),
    '', result.attemptId, String(process.pid)]);
  assert.equal(queued[0][8], '45678');
});

test('a failed npm lookup at confirmation reports the failure and cannot launch an update', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'arco-package-lookup-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const manager = createUpdateManager({ root: home, env: { ARCO_PACKAGED: '1' },
    argv: ['node', packagedEntry(home), 'service-run'], packageInstallation: () => true,
    check: async () => ({ latest: 'v1.1.0', updateAvailable: false, checkFailure: 'npm' }),
    launch: () => assert.fail('a stale release cannot launch the updater'),
  });
  assert.deepEqual(await manager.start({ expectedLatest: 'v1.1.0' }),
    { ok: false, status: 503, error: 'Could not check npm for updates.' });
});

test('concurrent requests cannot launch two updaters', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'arco-update-manager-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  let unblock!: () => void;
  const wait = new Promise<void>((resolve) => { unblock = resolve; }); let launches = 0;
  const manager = createUpdateManager({ ...linuxSourceService, home: () => home,
    check: async () => { await wait; return { latest: 'v1.2.3', updateAvailable: true }; },
    launch: () => { launches++; return { status: 0 }; } });
  const first = manager.start({ expectedLatest: 'v1.2.3' });
  assert.deepEqual(await manager.start({ expectedLatest: 'v1.2.3' }),
    { ok: false, status: 409, error: 'An update is already starting.' });
  unblock(); assert.equal((await first).status, 202); assert.equal(launches, 1);
});

test('UPDATE AND RESTART from 0.1.5-rc.1 accepts stable v0.1.5 and refuses an older stable tag', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'arco-update-rc-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  const calls: Array<[string, string[]]> = [];
  const manager = createUpdateManager({
    ...linuxSourceService, home: () => home, root: home, version: '0.1.5-rc.1',
    check: async () => ({ latest: 'v0.1.5', updateAvailable: true }),
    launch: (cmd, args) => { calls.push([cmd, args]); return { status: 0 }; },
  });
  const started = await manager.start({ expectedLatest: 'v0.1.5' });
  assert.equal(started.status, 202);
  assert.ok(calls[0][1].includes('--expected-release'));
  assert.ok(calls[0][1].includes('v0.1.5'));
  assert.equal(JSON.parse(readFileSync(join(home, 'update-result.json'), 'utf8')).fromVersion, '0.1.5-rc.1');
  const olderHome = mkdtempSync(join(tmpdir(), 'arco-update-rc-older-')); t.after(() => rmSync(olderHome, { recursive: true, force: true }));
  const older = createUpdateManager({
    ...linuxSourceService, home: () => olderHome, root: olderHome, version: '0.1.5-rc.1',
    check: async () => ({ latest: 'v0.1.4', updateAvailable: false }),
    launch: () => assert.fail('an older release must not launch the updater'),
  });
  assert.deepEqual(await older.start({ expectedLatest: 'v0.1.4' }),
    { ok: false, status: 409, error: 'No newer stable release is available.' });
});
test('a service name cannot be interpreted as a systemctl option', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'arco-update-manager-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  const manager = createUpdateManager({ ...linuxSourceService, home: () => home, env: { ARCO_SYSTEMD_UNIT: '--bad.service' },
    check: async () => ({ latest: 'v1.2.3', updateAvailable: true }),
    launch: () => assert.fail('an invalid service name must not launch the updater') });
  assert.deepEqual(await manager.start({ expectedLatest: 'v1.2.3' }),
    { ok: false, status: 409, error: 'The service unit name is invalid.' });
});

test('packaged service updates use a separate platform manager and only the confirmed release', async (t) => {
  for (const platform of ['linux', 'darwin', 'win32'] as const) {
    const home = mkdtempSync(join(tmpdir(), 'arco-package-update-manager-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const calls: Array<[string, string[]]> = [];
    const manager = createUpdateManager({ home: () => home, root: home, platform, mode: () => 'service', env: { ARCO_PACKAGED: '1', USERNAME: 'fixture', USERDOMAIN: 'EXAMPLE' },
      argv: ['node', packagedEntry(home), 'service-run'], packageInstallation: () => true,
      check: async () => ({ latest: 'v1.2.3', updateAvailable: true }),
      launch: (command, args) => { calls.push([command, args]); return { status: 0 }; } });
    assert.equal(manager.status().packaged, true);
    assert.equal((await manager.start({ expectedLatest: 'v1.2.3' })).status, 202);
    assert.equal(calls[0][0], platform === 'linux' ? 'systemd-run' : platform === 'darwin' ? 'launchctl' : 'schtasks.exe');
    if (platform === 'win32') {
      assert.equal(calls[1][1][0], '/Run');
      const taskPath = calls[0][1].at(-1)!;
      const content = readFileSync(taskPath).subarray(2).toString('utf16le');
      assert.match(content, /package-update/); assert.match(content, /v1\.2\.3/); assert.doesNotMatch(content, /--ref/);
    } else {
      assert.ok(calls[0][1].includes('package-update'));
      assert.ok(calls[0][1].includes('v1.2.3'));
      assert.ok(!calls[0][1].includes('--ref'));
    }
  }
});

test('packaged macOS and Windows restarts are queued outside the service', (t) => {
  for (const platform of ['darwin', 'win32'] as const) {
    const home = mkdtempSync(join(tmpdir(), 'arco-package-restart-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const calls: Array<[string, string[]]> = [];
    const manager = createUpdateManager({ home: () => home, root: home, platform, mode: () => 'service', env: { ARCO_PACKAGED: '1', USERNAME: 'fixture', USERDOMAIN: 'EXAMPLE' },
      launch: (command, args) => { calls.push([command, args]); return { status: 0 }; } });
    assert.equal(manager.restart().ok, true);
    assert.equal(calls[0][0], platform === 'darwin' ? 'launchctl' : 'schtasks.exe');
    if (platform === 'win32') {
      const content = readFileSync(calls[0][1].at(-1)!).subarray(2).toString('utf16le');
      assert.match(content, /package-restart/); assert.equal(calls[1][1][0], '/Run');
    } else assert.ok(calls[0][1].includes('package-restart'));
  }
});


test('update results reject stale and unrelated attempts and retain a recent failure or successful target', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'arco-result-test-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  const now = 2_000_000; const path = join(home, 'update-result.json');
  const manager = createUpdateManager({ home: () => home, mode: () => 'service', now: () => now, version: '1.0.0' });
  const write = (x: object) => writeFileSync(path, JSON.stringify(x));
  write({ outcome: 'failed', message: 'old', finishedAt: now - 16 * 60_000 });
  assert.equal(manager.status().result, null);
  const attempt = { attemptId: 'fixture', startedAt: now - 2000, fromVersion: '1.0.0', target: 'v1.1.0' };
  write({ ...attempt, outcome: 'failed', message: 'fresh', finishedAt: now - 1000 });
  assert.equal(manager.status().result?.message, 'fresh');
  write({ ...attempt, fromVersion: '0.9.0', outcome: 'failed', message: 'other', finishedAt: now - 1000 });
  assert.equal(manager.status().result, null);
  const updated = createUpdateManager({ home: () => home, mode: () => 'service', now: () => now, version: '1.1.0' });
  write({ ...attempt, outcome: 'updated', message: 'updated', finishedAt: now - 1000 });
  assert.equal(updated.status().result?.message, 'updated');
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).reportedAt, now);
  const later = createUpdateManager({ home: () => home, mode: () => 'service', now: () => now + 16 * 60_000, version: '1.1.0' });
  assert.equal(later.status().result, null);
  write({ ...attempt, outcome: 'updated', message: 'reconnected', finishedAt: now - 16 * 60_000, startedAt: now - 17 * 60_000 });
  assert.equal(updated.status().result?.message, 'reconnected');
  assert.equal(later.status().result, null);
});
