// Package updates snapshot the installed tree before replacing files.
import { spawnSync } from 'node:child_process';
import { closeSync, cpSync, existsSync, lstatSync, mkdtempSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { npmCliPath } from './native-repair.mjs';
import { linuxServiceState, readWindowsServicePid, runWindowsProbe, serviceAction, servicePaths } from './services.mjs';

export function compareVersions(a, b) {
  const pattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
  const x = pattern.exec(a), y = pattern.exec(b); if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) { const diff = BigInt(x[i]) - BigInt(y[i]); if (diff) return diff > 0n ? 1 : -1; }
  if (!x[4] || !y[4]) return x[4] === y[4] ? 0 : x[4] ? -1 : 1;
  const left = x[4].split('.'), right = y[4].split('.');
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (left[i] === undefined || right[i] === undefined) return left[i] === undefined ? -1 : 1;
    if (left[i] === right[i]) continue;
    const ln = /^\d+$/.test(left[i]), rn = /^\d+$/.test(right[i]);
    if (ln && rn) return BigInt(left[i]) > BigInt(right[i]) ? 1 : -1;
    if (ln !== rn) return ln ? -1 : 1;
    return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}
export function globalPrefix(root, platform = process.platform) {
  const parent = dirname(resolve(root));
  const modules = basename(parent) === 'node_modules'
    ? parent
    : basename(parent).startsWith('@') && basename(dirname(parent)) === 'node_modules'
      ? dirname(parent)
      : null;
  if (!modules) throw new Error('This is not a global npm installation.');
  if (platform !== 'win32' && basename(dirname(modules)) !== 'lib') throw new Error('This is not a global npm installation.');
  return platform === 'win32' ? dirname(modules) : dirname(dirname(modules));
}

// A global-looking folder alone also matches linked checkouts and some
// project-owned npm layouts. Resolve the launcher belonging to this prefix.
export function verifiedPackagePrefix(root, platform = process.platform) {
  const prefix = globalPrefix(root, platform);
  const path = realpathSync.native(root);
  const norm = (value) => platform === 'win32' ? value.toLowerCase() : value;
  const modules = platform === 'win32' ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules');
  const expected = join(realpathSync.native(modules), 'arco-workbench');
  if (norm(path) !== norm(expected) || lstatSync(root).isSymbolicLink()) throw new Error('The running package is not an owned global npm installation.');
  const entry = join(path, 'scripts', 'packaging', 'arco.mjs');
  const launcher = platform === 'win32' ? join(prefix, 'arco.cmd') : join(prefix, 'bin', 'arco');
  const valid = platform === 'win32'
    ? lstatSync(launcher).isFile() && readFileSync(launcher, 'utf8').includes('%dp0%\\node_modules\\arco-workbench\\scripts\\packaging\\arco.mjs')
    : realpathSync.native(launcher) === entry;
  if (!valid) throw new Error('The global launcher does not match the running package.');
  return prefix;
}
export function writeUpdateResult(resultFile, attemptId, result, now = Date.now) {
  const attempt = JSON.parse(readFileSync(resultFile, 'utf8'));
  if (attempt.attemptId !== attemptId || attempt.outcome !== 'running') return false;
  writeFileSync(resultFile, JSON.stringify({ ...attempt, outcome: result.outcome, ...(typeof result.message === 'string' ? { message: result.message } : {}), finishedAt: now() }), { mode: 0o600 });
  return true;
}
// npm diagnostics can contain registry credentials, URLs and local paths.
const safeErrorCodes = new Set([
  'E401', 'E403', 'E404', 'E405', 'E429', 'E500', 'E502', 'E503', 'E504',
  'EACCES', 'EAUTH', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'EEXIST',
  'EINTEGRITY', 'EINVAL', 'EIO', 'ENOENT', 'ENOMSG', 'ENOSPC', 'ENOTCACHED',
  'ENOTEMPTY', 'ENOTFOUND', 'EOVERFLOW', 'EPERM', 'ERESOLVE', 'ETARGET',
  'ETIMEDOUT', 'ERR_TLS_CERT_ALTNAME_INVALID', 'SELF_SIGNED_CERT_IN_CHAIN',
]);

function npmFailure(result) {
  const diagnostic = /^npm (?:error|ERR!) code ([A-Z0-9_]+)\r?$/mi;
  const code = result.error?.code ?? diagnostic.exec(result.stderr ?? '')?.[1] ?? diagnostic.exec(result.stdout ?? '')?.[1];
  if (safeErrorCodes.has(code)) return ' (' + code + ')';
  return Number.isInteger(result.status) ? ' (npm exit ' + result.status + ')' : '';
}

const publicRegistry = '--registry=https://registry.npmjs.org/';

function stagePackage(call, name, version, scratch) {
  const expectedName = `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
  const archive = join(scratch, expectedName);
  const result = call('Package download failed', [
    'pack', `${name}@${version}`, '--json', '--ignore-scripts', '--pack-destination', scratch,
    publicRegistry, '--prefer-online', '--fetch-retries=0', '--fetch-timeout=30000',
  ], { timeout: 90_000 });
  let packed, stat;
  try {
    stat = lstatSync(archive, { throwIfNoEntry: false });
    packed = JSON.parse(result.stdout);
  } catch { /* invalid npm output or archive */ }
  if (!Array.isArray(packed) || packed.length !== 1 || packed[0]?.name !== name
    || packed[0]?.version !== version || packed[0]?.filename !== expectedName || !stat?.isFile() || stat.size === 0) {
    throw new Error('Package download failed: npm did not stage the requested archive');
  }
  return archive;
}

export async function updatePackage(manifest, packageRoot, deps = {}) {
  const root = resolve(packageRoot);
  const env = deps.env ?? process.env, platform = deps.platform ?? process.platform;
  const home = deps.home ?? servicePaths(platform, env).home;
  const prefix = deps.prefix ?? globalPrefix(root, platform);
  let npm = deps.npm;
  if (!npm) {
    try { npm = npmCliPath(env, process.execPath, { packageRoot: root }); }
    catch (error) { throw new Error(`${error.message} To update manually, stop Arco, run npm install -g arco-workbench, then start Arco again.`); }
  }
  const run = deps.run ?? ((command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', env: { ...env, npm_config_cache: env.npm_config_cache || join(home, 'cache', 'npm') }, ...options }));
  const service = deps.service ?? ((action) => serviceAction(action));
  const rootStat = lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('Package updates require a regular global installation, not a linked checkout.');
  const windowsRunning = deps.windowsRunning ?? (() => windowsArcoRunning());
  if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(manifest.name)) throw new Error('Invalid package name.');
  if (deps.expected && !/^v\d+\.\d+\.\d+$/.test(deps.expected)) throw new Error('Invalid expected release.');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const lock = join(home, 'package-update.lock'); let lockFd;
  try { lockFd = openSync(lock, 'wx', 0o600); } catch { throw new Error('Another update may be running. Verify that no update is active before removing package-update.lock from the Arco home.'); }
  let scratch, backup, preserve = false;
  let stopped = false, installAttempted = false;
  const call = (stage, args, options = {}) => {
    const result = run(process.execPath, [npm, ...args], options);
    if (result.error || result.status !== 0) throw new Error(stage + npmFailure(result));
    return result;
  };
  try {
    scratch = mkdtempSync(join(home, '.update-'));
    backup = join(scratch, 'previous-package');
    let version;
    if (!deps.target) {
      const result = call('Could not check npm for updates', [
        'view', `${manifest.name}@latest`, 'version', '--json', publicRegistry,
        '--prefer-online', '--fetch-retries=0', '--fetch-timeout=5000',
      ], { timeout: 10_000 });
      let parsed;
      try { parsed = JSON.parse(result.stdout); } catch { /* invalid npm output */ }
      version = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed;
      if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
        throw new Error('npm did not return a stable release version');
      }
      if (deps.expected && deps.expected !== `v${version}`) {
        throw new Error('The latest npm version changed. Use CHECK NOW to review it before updating');
      }
      const order = compareVersions(version, manifest.version);
      if (order === null) throw new Error('The installed or target package version is invalid.');
      if (order < 0) throw new Error('The latest package is older than this installation. A downgrade is not performed.');
      if (order === 0) return { outcome: 'unchanged', message: 'Already on the newest release.' };
    }
    const archive = deps.target ?? stagePackage(call, manifest.name, version, scratch);
    if (deps.prepare) await deps.prepare(archive, scratch, call, version);
    // Dependencies are not all bundled in the tarball. A full local snapshot
    // permits rollback even when the registry or the network is unavailable.
    cpSync(root, backup, { recursive: true, dereference: false, verbatimSymlinks: true, errorOnExist: true, force: false });
    if (!existsSync(join(backup, 'package.json'))) throw new Error('The rollback snapshot was not created.');
    const config = deps.config ?? servicePaths(platform, env).config;
    const managed = deps.managed ?? existsSync(config);
    const servicePid = platform === 'win32' && managed ? readWindowsServicePid(home) : null;
    // On Linux, record whether the service ran before the stop. A stop can be
    // canceled by another start or restart of the service while it waits.
    const linuxState = platform === 'linux' && managed ? deps.serviceState ?? (deps.service ? null : () => linuxServiceState()) : null;
    const before = linuxState ? await linuxState() : null;
    if (deps.lifecycle) {
      await deps.lifecycle.stop();
      stopped = true;
    } else if (managed) {
      try { await service('stop'); }
      catch (error) { if (linuxState) throw await afterFailedStop(error, before, linuxState, service, deps); throw error; }
      stopped = true;
    }
    if (platform === 'win32' && !deps.lifecycle?.ownsProcess) {
      const running = servicePid ? await waitForRecordedPid(servicePid, deps) : await windowsRunning();
      if (running) throw new Error(servicePid ? `The Arco service process ${servicePid} is still running. Stop it before updating on Windows.` : 'Stop all Arco processes before updating on Windows.');
    }
    installAttempted = true;
    call('Package installation failed', ['install', '--global', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', prefix, archive],
      deps.lifecycle ? { timeout: 120_000 } : {});
    // The new package may define the service differently. A fresh process loads
    // the new code to
    // rewrite an unmodified Arco-owned definition; a failure keeps the old one.
    let refreshNote = '';
    if (managed && (platform === 'win32' || platform === 'linux')) {
      const refresh = deps.refresh ?? (() => run(process.execPath, [join(root, 'scripts/packaging/arco.mjs'), 'service', 'refresh'], { windowsHide: true }));
      const refreshFailure = deps.lifecycle ? ' The service definition could not be refreshed.' : ' The service definition was not refreshed; run arco service refresh.';
      try { const r = await refresh(); if (r?.error || (r?.status ?? 0) !== 0) refreshNote = refreshFailure; }
      catch { refreshNote = refreshFailure; }
    }
    if (stopped) {
      if (deps.lifecycle) await deps.lifecycle.start(version);
      else await service('start');
      stopped = false;
    }
    const restartNote = deps.lifecycle ? 'Arco restarted' : managed ? 'service restarted' : 'restart Arco to use the update';
    return { outcome: 'updated', message: `Updated${version ? ` to v${version}` : ` ${manifest.name}`}; ${restartNote}.${refreshNote}` };
  } catch (error) {
    const detail = String(error.message).replace(/[.\s]+$/, '');
    let damaged;
    if (installAttempted) {
      if (deps.lifecycle?.canRestore?.() === false) {
        preserve = true;
        throw new Error(`Update failed: ${detail}. Arco could not confirm that the replacement stopped. Previous package snapshot: ${backup}`);
      }
      // Keep both copies until a complete restoration is available. If the
      // copy fails, retain the snapshot and report its location for recovery.
      damaged = `${root}.arco-update-failed-${process.pid}`;
      try {
        if (lstatSync(damaged, { throwIfNoEntry: false })) throw new Error('A previous failed update needs manual recovery.');
        if (lstatSync(root, { throwIfNoEntry: false })) renameSync(root, damaged);
        try { cpSync(backup, root, { recursive: true, dereference: false, verbatimSymlinks: true, errorOnExist: true, force: false }); }
        catch (copyError) { rmSync(root, { recursive: true, force: true }); if (lstatSync(damaged, { throwIfNoEntry: false })) renameSync(damaged, root); throw copyError; }
      } catch (rollback) {
        preserve = true;
        const code = safeErrorCodes.has(rollback.code) ? ' (' + rollback.code + ')' : '';
        throw new Error(`Update failed: ${detail}. Could not restore the previous package${code}. Keep Arco stopped and copy the snapshot back to the original package folder. Previous package snapshot: ${backup}`);
      }
    }
    if (stopped) {
      try {
        if (deps.lifecycle) await deps.lifecycle.start(manifest.version);
        else await service('start');
      }
      catch {
        preserve = true;
        const recovery = installAttempted
          ? `The previous package was restored. Previous package snapshot: ${backup}`
          : 'The installed package was left unchanged.';
        throw new Error(deps.lifecycle
          ? `Update failed: ${detail}. Arco could not restart even on the previous release. ${recovery}`
          : `Update failed: ${detail}. The service could not restart. Check the service and run arco service start after resolving the error. ${recovery}`);
      }
    }
    const recovery = installAttempted ? ' The previous package was restored.' + (stopped ? (deps.lifecycle ? ' Arco restarted on the previous release.' : ' The service was restarted.') : '') : '';
    let cleanupNote = '';
    if (damaged) {
      try { rmSync(damaged, { recursive: true, force: true }); }
      catch { cleanupNote = ' The failed package remains in quarantine beside the installation.'; }
    }
    throw new Error(`Update failed: ${detail}.${recovery}${cleanupNote}`);
  } finally {
    try { if (scratch && !preserve) rmSync(scratch, { recursive: true, force: true }); }
    finally { closeSync(lockFd); try { unlinkSync(lock); } catch { /* stale lock fails closed */ } }
  }
}

const settlingStates = new Set(['activating', 'deactivating', 'reloading', 'refreshing']);
// A failed stop leaves the package untouched. Wait a bounded time for queued
// service jobs to finish, then report the settled state. Start the service only
// when it was confirmed active before the update, is now stopped and no job is
// pending. An unread or transitional earlier state is reported, not acted on.
export async function afterFailedStop(error, before, readState, service, deps = {}) {
  const now = deps.now ?? (() => performance.now());
  const sleep = deps.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  const deadline = now() + (deps.settleMs ?? 120_000);
  let state = await readState();
  while (state && (state.job || settlingStates.has(state.active)) && now() < deadline) {
    await sleep(Math.max(0, Math.min(1000, deadline - now())));
    state = await readState();
  }
  const cause = `${String(error.message).replace(/[.\s]+$/, '')}. The installed package was left unchanged`;
  if (!state) return new Error(`${cause}. The service state could not be read. Run arco service status, and arco service start if Arco is stopped`);
  if (state.active === 'active' && !state.job) return new Error(`${cause} and Arco is still running. The stop was canceled or did not finish, which happens when Arco is started or restarted during an update. Try the update again and do not start or restart Arco until it finishes`);
  if ((state.active === 'inactive' || state.active === 'failed') && !state.job) {
    if (before?.active === 'inactive' || before?.active === 'failed') return new Error(`${cause}. Arco was not running before the update and was left stopped`);
    if (before?.active !== 'active') return new Error(`${cause}. Arco is stopped, and whether it ran before the update could not be confirmed, so it was not started. Run arco service status, and arco service start if Arco should be running`);
    try { await service('start'); }
    catch { return new Error(`${cause}. Arco is stopped and could not be started. Run arco service start`); }
    return new Error(`${cause}. Arco was started again on the installed version. Try the update again`);
  }
  return new Error(`${cause}. The service is still ${state.active}${state.job ? ` with a pending ${state.job} job` : ''}, so it was not started or stopped again. Run arco service status, and arco service start if Arco stays stopped`);
}

export async function waitForRecordedPid(pid, deps = {}) {
  const now = deps.now ?? (() => performance.now());
  const sleep = deps.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  const kill = deps.kill ?? process.kill.bind(process);
  const deadline = now() + 20_000;
  while (true) {
    try { kill(pid, 0); }
    catch (error) {
      if (error.code === 'ESRCH') return false;
      if (error.code !== 'EPERM') throw new Error('Cannot verify that the Arco service stopped on Windows.');
    }
    if (now() >= deadline) return true;
    await sleep(Math.min(500, deadline - now()));
  }
}

export async function windowsArcoRunning(run = runWindowsProbe) {
  const expression = String.raw`$ErrorActionPreference='Stop'; $nodes=@(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'"); if (@($nodes | Where-Object { [String]::IsNullOrWhiteSpace([string]$_.CommandLine) }).Count -gt 0) { throw 'Cannot inspect process command lines.' }; @($nodes | Where-Object { $_.CommandLine -match '(?i)(arco\.mjs.{0,3}\s+"?(start|service-run)(?:\s|"|$)|scripts[/\\]start\.mjs|server[/\\]dist[/\\]index\.js)' }).Count`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', expression], { timeout: 30_000 });
    if (!result.error && result.status === 0 && /^\d+$/.test((result.stdout || '').trim())) return Number(result.stdout.trim()) > 0;
  }
  throw new Error('Cannot verify that Arco is stopped on Windows after two process checks. Stop Arco and try again.');
}
