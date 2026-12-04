import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { browserHost, homeFingerprint } from './ports.mjs';
import { updatePackage, verifiedPackagePrefix, waitForRecordedPid } from './update.mjs';
import { readWindowsServicePid, servicePaths } from './services.mjs';

const timeout = 45_000;

// A supervisor may acknowledge stop before the process releases package files.
// Zero means the supervisor reports no running process. An unknown owner or a
// different process leaves the snapshot in place for recovery.
export async function stopManagedReplacement(originalPid, observedPid, { servicePid, stop, waitForPid }) {
  const currentPid = servicePid();
  if (!Number.isSafeInteger(currentPid) || currentPid < 0 || currentPid === originalPid
      || (observedPid && currentPid > 0 && currentPid !== observedPid)) return false;
  if (currentPid > 0) await stop();
  const stoppingPid = currentPid || observedPid;
  if (stoppingPid && await waitForPid(stoppingPid)) return false;
  return servicePid() === 0;
}

export async function updateRunningPackage({ root, manifest, expected, pid, runningVersion, managed, checkNative, service }) {
  const home = process.env.ARCO_HOME;
  const port = Number(process.env.ARCO_PORT);
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Could not identify the running Arco installation.');
  }
  const prefix = verifiedPackagePrefix(root);
  const base = `http://${browserHost(process.env.ARCO_HOST || '127.0.0.1')}:${port}`;
  const env = { ...process.env };
  const fingerprint = homeFingerprint(home);
  const rootFingerprint = homeFingerprint(root);
  const cli = join(root, 'scripts', 'packaging', 'arco.mjs');
  if (!managed && !process.connected) throw new Error('The updater is not connected to the running Arco process.');

  function servicePid() {
    if (process.platform === 'win32') {
      const recorded = readWindowsServicePid(home);
      if (recorded) {
        try { process.kill(recorded, 0); return recorded; }
        catch (error) { if (error.code !== 'ESRCH') return null; }
      }
      const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference='Stop'; (Get-ScheduledTask -TaskName 'arco-workbench').State.ToString()"],
      { encoding: 'utf8', env, timeout: 5000, windowsHide: true });
      return result.status === 0 && /^(Ready|Disabled)$/i.test((result.stdout || '').trim()) ? 0 : null;
    }
    if (process.platform === 'linux') {
      const { unit } = servicePaths('linux', env);
      const result = spawnSync('systemctl', ['--user', 'show', '-p', 'MainPID', '-p', 'FragmentPath', '-p', 'ActiveState', 'arco.service'], { encoding: 'utf8', env, timeout: 5000 });
      const fields = (result.stdout || '').split('\n');
      if (result.status !== 0 || !fields.includes(`FragmentPath=${unit}`)) return null;
      const mainPid = Number(fields.find((field) => field.startsWith('MainPID='))?.slice('MainPID='.length));
      if (mainPid > 0) return mainPid;
      return mainPid === 0 && (fields.includes('ActiveState=inactive') || fields.includes('ActiveState=failed')) ? 0 : null;
    }
    const result = spawnSync('launchctl', ['print', `gui/${process.getuid()}/arco-workbench`], { encoding: 'utf8', env, timeout: 5000 });
    const path = /^\s*path = (.+)$/m.exec(result.stdout || '')?.[1];
    if (result.status !== 0 || path !== servicePaths('darwin', env).unit) return null;
    const { unit } = servicePaths('darwin', env);
    if (/^\s*path = (.+)$/m.exec(result.stdout)?.[1] !== unit) return null;
    const serviceProcess = /^\s*pid = (\d+)\s*$/m.exec(result.stdout)?.[1];
    if (serviceProcess) return Number(serviceProcess);
    return /^\s*state = not running\s*$/m.test(result.stdout) ? 0 : null;
  }

  async function request(path) {
    try {
      return await fetch(base + path, { signal: AbortSignal.timeout(1000), redirect: 'error' });
    } catch { return null; }
  }
  async function live() {
    try {
      const response = await request('/healthz');
      const status = response?.ok ? await response.json() : null;
      return status?.homeFingerprint === fingerprint && status.checkoutFingerprint === rootFingerprint ? status : null;
    } catch { return null; }
  }
  async function waitFor(version, readPid, exited = () => false) {
    const deadline = Date.now() + timeout;
    while (!exited() && Date.now() < deadline) {
      const status = await live();
      const ownerPid = readPid();
      if (status && status.pid !== pid && status.version === version && status.pid === ownerPid) {
        if ((await request('/readyz'))?.ok) return;
      }
      await delay(250);
    }
    throw new Error('Arco did not become ready on the original address with the expected version.');
  }
  let replacementStillRunning = false;
  const lifecycle = {
    ownsProcess: true,
    canRestore: () => !replacementStillRunning,
    async stop() {
      const status = await live();
      if (status?.pid !== pid || status.version !== runningVersion) throw new Error('The running Arco installation changed.');
      if (managed) {
        if (servicePid() !== pid) throw new Error('The service manager does not own the running Arco process.');
        await service('stop');
      } else {
        await new Promise((resolve, reject) => process.send('stop-for-update', (error) => error ? reject(error) : resolve()));
      }
      if (await waitForRecordedPid(pid)) throw new Error('The old Arco process is still running.');
    },
    async start(version) {
      if (managed) {
        let observedPid = null;
        try {
          await service('start');
          await waitFor(version, () => {
            const ownerPid = servicePid();
            if (ownerPid > 0 && ownerPid !== pid) observedPid = ownerPid;
            return ownerPid;
          });
        } catch (error) {
          try {
            replacementStillRunning = !await stopManagedReplacement(pid, observedPid, {
              servicePid, stop: () => service('stop'), waitForPid: waitForRecordedPid,
            });
          } catch { replacementStillRunning = true; }
          throw error;
        }
        return;
      }
      const child = spawn(process.execPath, [cli, 'start'], { env, cwd: home, detached: true, stdio: 'ignore', windowsHide: true });
      let exited = false;
      child.once('error', () => { exited = true; });
      child.once('exit', () => { exited = true; });
      child.unref();
      try {
        if (!child.pid) throw new Error('Could not start Arco on the installed release.');
        await waitFor(version, () => child.pid, () => exited);
      } catch (error) {
        if (!exited) {
          child.kill();
          if (await waitForRecordedPid(child.pid)) replacementStillRunning = true;
        }
        throw error;
      }
    },
  };
  const status = await live();
  if (status?.pid !== pid || status.version !== runningVersion) throw new Error('Could not identify the running Arco installation.');
  if (expected === `v${manifest.version}` && manifest.version !== runningVersion) {
    await checkNative(cli);
    await lifecycle.stop();
    await lifecycle.start(manifest.version);
    return { outcome: 'updated', message: `Arco restarted on the installed release ${expected}.` };
  }
  if (manifest.version !== runningVersion) throw new Error('The package on disk has changed since Arco started.');
  const prepare = async (archive, scratch, npm) => {
    const stagingPrefix = join(scratch, 'staging-prefix');
    npm('Could not stage the new release', ['install', '--global', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', stagingPrefix, archive], { timeout: 120_000 });
    const entry = process.platform === 'win32' ? join(stagingPrefix, 'node_modules') : join(stagingPrefix, 'lib', 'node_modules');
    await checkNative(join(entry, 'arco-workbench', 'scripts', 'packaging', 'arco.mjs'));
  };
  return updatePackage(manifest, root, { expected, home, prefix, env, managed, lifecycle, prepare });
}
