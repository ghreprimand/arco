// Aggregate fixture-based source unit tests and the standalone onboarding UI unit suite.
// Credentials and runtime settings from the invoking shell are not inherited.
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshotTempFolders, remainingTempFolders } from './temp-folder-gate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function testsIn(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return testsIn(path);
    return entry.isFile() && /\.test\.(?:[cm]?js|tsx?)$/.test(entry.name) ? [path] : [];
  });
}
const discovered = ['shared/src', 'server/src', 'client/src', 'scripts/release', 'scripts/updater', 'scripts/packaging', 'scripts/agent', 'scripts/backup', 'scripts/management'].flatMap(path => testsIn(join(root, path))).concat(join(root, 'scripts/public-audit.test.mjs'), join(root, 'scripts/smoke/onboarding-ui.test.tsx')).sort();
if (!discovered.length) throw new Error('No unit tests discovered.');
const windows = process.platform === 'win32';
const shard = process.env.ARCO_TEST_WINDOWS_SHARD || undefined;
if (shard !== undefined && (!windows || (shard !== '1' && shard !== '2'))) {
  throw new Error('ARCO_TEST_WINDOWS_SHARD must be 1 or 2 and can only be set on Windows.');
}

function balanceWindowsTests(files) {
  const timings = JSON.parse(readFileSync(new URL('./unit-test-windows-times.json', import.meta.url), 'utf8'));
  const entries = files.map(file => ({
    file,
    weight: timings[relative(root, file).split(sep).join('/')] ?? 750,
  }));
  // Input is sorted by path. Stable sort keeps ties deterministic on both runners.
  entries.sort((a, b) => b.weight - a.weight);
  const shards = [[], []];
  const durations = [0, 0];
  for (const { file, weight } of entries) {
    const choice = durations[0] <= durations[1] ? 0 : 1;
    shards[choice].push(file);
    durations[choice] += weight;
  }
  return shards.map(group => group.sort());
}

const files = shard === undefined ? discovered : balanceWindowsTests(discovered)[Number(shard) - 1];
// The canonical temporary folder: a macOS /var link or a Windows short name would make the program's
// canonical paths differ from the home the tests are given.
const sandbox = mkdtempSync(join(realpathSync.native(tmpdir()), 'arco-unit-'));
const temporary = join(sandbox, 'tmp');
let before;
try {
  const home = join(sandbox, 'home'), binaries = join(sandbox, 'bin');
  for (const directory of [home, temporary, binaries]) mkdirSync(directory);
  before = snapshotTempFolders(temporary);
  // A test may prepend its own fake executable. Otherwise an accidental real
  // provider subprocess fails before it can make a paid call or use host auth.
  for (const command of ['claude', 'codex', 'gemini', 'cursor-agent', 'agent', 'ollama', 'llama-server', 'llama-cli', 'lms', 'xolotl', 'docker', 'podman', 'gh', 'systemctl', 'journalctl', 'ssh', 'curl', 'wget']) {
    writeFileSync(join(binaries, command), '#!/bin/sh\necho "Real provider commands are disabled in unit tests; install a fixture on PATH." >&2\nexit 97\n', { mode: 0o755 });
    // Windows resolves commands through PATHEXT, so an extensionless script
    // would not shadow an npm-installed `codex.cmd`; add a `.cmd` stub too.
    if (windows) writeFileSync(join(binaries, `${command}.cmd`), '@echo Real provider commands are disabled in unit tests; install a fixture on PATH. 1>&2\r\n@exit /b 97\r\n');
  }
  const gitConfig = join(sandbox, 'gitconfig');
  writeFileSync(gitConfig, '');
  const env = {
    PATH: [binaries, dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
    HOME: home, ARCO_HOME: join(sandbox, 'state'), TMPDIR: temporary, TMP: temporary, TEMP: temporary,
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'),
    XDG_CACHE_HOME: join(home, '.cache'), CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: gitConfig,
    ARCO_UPDATE_CHECK: '0', CI: '1', LANG: 'C.UTF-8', TSX_TSCONFIG_PATH: join(root, 'client/tsconfig.json'),
  };
  if (windows) {
    // os.homedir() reads USERPROFILE on Windows, and Node, Git and child
    // processes need the system variables; without them sockets, crypto and
    // process creation can fail or hang.
    Object.assign(env, {
      USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    });
    for (const name of ['SystemRoot', 'SYSTEMROOT', 'windir', 'WINDIR', 'ComSpec', 'COMSPEC', 'PATHEXT', 'SystemDrive', 'ProgramData', 'ProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE']) {
      if (process.env[name] !== undefined) env[name] = process.env[name];
    }
    mkdirSync(env.APPDATA, { recursive: true }); mkdirSync(env.LOCALAPPDATA, { recursive: true });
  }
  if (shard) console.log(`Windows unit shard ${shard}/2: assigned ${files.length} of ${discovered.length} discovered files.`);
  console.log(`Running ${files.length} source unit-test files with isolated HOME, temporary storage and provider fixtures.`);
  // A per-test timeout turns a hang into a named failure instead of a stalled job.
  const testArgs = ['--conditions', 'development', '--import', 'tsx', '--test', '--test-concurrency=1', '--test-timeout=120000', ...files];
  // Run the whole suite, including every server process the tests start, inside an empty network
  // namespace (loopback only) so no test can reach a host service on a default port. Hosted runners
  // that forbid unprivileged namespaces fall back to the environment fixtures above; set
  // ARCO_TEST_REQUIRE_NETNS=1 to make that fatal and ARCO_TEST_NETNS=0 to opt out explicitly.
  // The inner user namespace maps the invoking uid back (not root), so permission-based tests keep
  // their meaning; plain `-rn` (uid 0) is the fallback.
  const uid = process.getuid?.() ?? 1000, gid = process.getgid?.() ?? 1000;
  const wrappers = [
    ['sh', '-c', `ip link set lo up && exec unshare -U --map-user=${uid} --map-group=${gid} "$@"`, 'sh'],
    ['sh', '-c', 'ip link set lo up && exec "$@"', 'sh'],
  ];
  const wrapper = process.env.ARCO_TEST_NETNS === '0' || process.platform !== 'linux' ? undefined
    : wrappers.find((w) => spawnSync('unshare', ['-rn', ...w, 'true'], { stdio: 'ignore' }).status === 0);
  const namespaced = !!wrapper;
  if (!namespaced && process.env.ARCO_TEST_REQUIRE_NETNS === '1') throw new Error('An isolated network namespace is required but unavailable.');
  console.log(namespaced ? 'Network: isolated namespace (loopback only).' : 'Network: host namespace (no unprivileged network namespace; environment fixtures only).');
  if (windows || process.env.ARCO_TEST_PER_FILE === '1') {
    // One process per file with a wall-clock limit: a file that never exits
    // (an open handle, a child waiting on a POSIX-only tool) is named and
    // killed, and the remaining files still run.
    const baseArgs = testArgs.slice(0, testArgs.length - files.length);
    const failed = [], timedOut = [];
    // Windows: researchRounds.test.ts finishes every assertion then leaves two
    // inherited PipeWrap handles, so the process never exits and the per-file
    // wall clock kills it. --test-force-exit keeps the assertions and ends the
    // process after the tests; other files keep the hang detector.
    const windowsForceExit = new Set(['server/src/research/researchRounds.test.ts']);
    for (const file of files) {
      const rel = relative(root, file).split(sep).join('/');
      // The input-delivery cases and cleanup finish on Windows, but the
      // nested Node test process stalls with only its output pipes active.
      // The outer runner already owns a process per file, so keep that
      // isolation and wall-clock check while avoiding the nested pipes.
      const fileOutput = windows && rel === 'server/src/ws/inputDeliveryIntegration.test.ts';
      const fileArgs = fileOutput ? [...baseArgs, '--test-isolation=none']
        : windows && windowsForceExit.has(rel) ? [...baseArgs, '--test-force-exit'] : baseArgs;
      const command = namespaced ? 'unshare' : process.execPath;
      const args = namespaced ? ['-rn', ...wrapper, process.execPath, ...fileArgs, file] : [...fileArgs, file];
      // Pipe stdout/stderr so a hung file still yields what it printed before
      // the wall-clock kill. stdin stays inherited so Windows keeps the same
      // stdio shape that produced the researchRounds hang on the hosted runner.
      const logPath = join(sandbox, 'input-delivery.log');
      const log = fileOutput ? openSync(logPath, 'w') : undefined;
      let r;
      try {
        r = spawnSync(command, args, {
          cwd: root, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
          stdio: log === undefined ? ['inherit', 'pipe', 'pipe'] : ['ignore', log, log],
          timeout: 120_000, killSignal: 'SIGKILL',
        });
      } finally {
        if (log !== undefined) closeSync(log);
      }
      const name = file.slice(root.length + 1);
      const out = log === undefined ? r.stdout ?? '' : readFileSync(logPath, 'utf8');
      const err = r.stderr ?? '';
      if (out) process.stdout.write(out);
      if (err) process.stderr.write(err);
      const hung = r.error?.code === 'ETIMEDOUT' || (r.status === null && !!r.signal);
      if (hung) {
        timedOut.push(name);
        console.log(`\n--- TIMEOUT capture for ${name} ---`);
        console.log(`${fileOutput ? 'combined output' : 'stdout'} (${out.length} bytes):\n${out || '(empty)'}`);
        if (!fileOutput) console.log(`stderr (${err.length} bytes):\n${err || '(empty)'}`);
        console.log(`--- end TIMEOUT capture ---`);
      } else if (r.status !== 0) failed.push(name);
    }
    if (shard) console.log(`\nWindows unit shard ${shard}/2: ran ${files.length} of ${discovered.length} discovered files.`);
    console.log(`\nFiles: ${files.length}, failed: ${failed.length}, timed out: ${timedOut.length}`);
    for (const name of failed) console.log(`FAILED   ${name}`);
    for (const name of timedOut) console.log(`TIMEOUT  ${name}`);
    process.exitCode = failed.length || timedOut.length ? 1 : 0;
  } else {
    const result = namespaced
      ? spawnSync('unshare', ['-rn', ...wrapper, process.execPath, ...testArgs], { cwd: root, env, stdio: 'inherit' })
      : spawnSync(process.execPath, testArgs, { cwd: root, env, stdio: 'inherit' });
    process.exitCode = result.status ?? 1;
  }
} finally {
  const leftovers = before ? remainingTempFolders(temporary, before) : [];
  if (leftovers.length) {
    console.warn(`WARNING: Temporary folders left by unit tests (${leftovers.length}): ${leftovers.join(', ')}`);
  }
  rmSync(sandbox, { recursive: true, force: true });
}
