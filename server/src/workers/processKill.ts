
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const DEFAULT_GRACE_MS = 5000;

// On Unix, a detached child PID is also its process-group ID; signaling the
// group reaches shells and their descendants. Windows has no
// process groups or POSIX signals: `process.kill` ends only one process, while
// `taskkill /T /F` ends it and its descendants.
export function windowsTreeKillArgs(pid: number): string[] {
  return ['/pid', String(pid), '/T', '/F'];
}

export function killProcessTree(pid: number, options?: { graceMs?: number; label?: string }): void {
  const grace = options?.graceMs ?? DEFAULT_GRACE_MS;
  const label = options?.label ? ` (${options.label})` : '';
  if (process.platform === 'win32') {
    console.log(`[arco] killProcessTree pid=${pid}${label} — taskkill /T /F`);
    const killer = spawn('taskkill', windowsTreeKillArgs(pid), { stdio: 'ignore', windowsHide: true });
    killer.on('error', () => signalGroup(pid, 'SIGKILL'));
    killer.on('exit', (code) => { if (code !== 0) signalGroup(pid, 'SIGKILL'); });
    return;
  }
  console.log(`[arco] killProcessTree pid=${pid}${label} — SIGTERM; SIGKILL in ${grace}ms if still alive`);
  // Negative pid = signal to the process group.
  signalGroup(pid, 'SIGTERM');
  setTimeout(() => signalGroup(pid, 'SIGKILL'), grace);
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
    return;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return; // group already gone — nothing to do
    if (code === 'EPERM') {
      console.log(`[arco] killProcessTree pid=${pid} EPERM on group; falling back to direct pid kill`);
    }
    // Fall through to direct PID kill below.
  }
  try {
    process.kill(pid, signal);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ESRCH') {
      console.log(`[arco] killProcessTree pid=${pid} direct kill ${signal} failed: ${(err as Error).message}`);
    }
  }
}

// Signal a shell child spawned by a tool or hook together with everything it
// started. Unix: the child was spawned `detached`, so it leads its own process
// group and a negative pid reaches the whole tree; the direct child is the
// fallback. Windows has no process groups or POSIX signals (`process.kill(-pid)`
// does not exist there), so `taskkill /T /F` ends the tree at once whatever the
// signal; the direct child is the fallback when taskkill cannot run.
//
// Windows with Git Bash: `taskkill /T` follows Windows parent links, and an
// MSYS background job (`cmd &`) or a forked-then-exec'd program loses its
// Windows parent when the forked copy exits, so it survives /T and keeps the
// output pipe open. A child started by spawnShellChild carries a tag in its
// environment that every MSYS process of its tree inherits; the tree kill
// first lists those processes through Git Bash's /proc (msysTreeSweep) and
// ends them by their Windows process ids together with the child.
//
// The returned promise settles once the signal has been delivered: at once on
// Unix, and on Windows when taskkill has finished (or failed and the fallback
// ran). It never rejects.
export function signalChildTree(child: ChildProcess, signal: NodeJS.Signals, platform: NodeJS.Platform = process.platform): Promise<void> {
  const pid = child.pid;
  if (platform === 'win32') {
    if (!pid) return Promise.resolve();
    const fallback = (): void => { try { child.kill(signal); } catch { /* gone */ } };
    const tree = msysTrees.get(child);
    if (!tree) return runTaskkill([pid], fallback);
    return listMsysTree(tree).then((found) => runTaskkill([pid, ...found], fallback), () => runTaskkill([pid], fallback));
  }
  try {
    if (pid) process.kill(-pid, signal);
    else child.kill(signal);
  } catch {
    try { child.kill(signal); } catch { /* gone */ }
  }
  return Promise.resolve();
}

/** taskkill arguments that end each process id with its descendants. */
export function windowsTreeKillArgsFor(pids: number[]): string[] {
  return ['/F', '/T', ...[...new Set(pids)].flatMap((p) => ['/PID', String(p)])];
}

// Settles when taskkill has exited, or after the fallback when it could not run.
function runTaskkill(pids: number[], fallback: () => void): Promise<void> {
  return new Promise((resolve) => {
    try {
      const started = Date.now();
      const killer = spawn('taskkill', windowsTreeKillArgsFor(pids), { stdio: 'ignore', windowsHide: true });
      killer.on('error', () => { fallback(); resolve(); });
      killer.on('exit', (code) => {
        if (code !== 0 || Date.now() - started > 5_000) console.log(`[arco] taskkill of ${pids.length} process(es) exited ${code} after ${Date.now() - started}ms`);
        resolve();
      });
    } catch {
      fallback();
      resolve();
    }
  });
}

// ── Shell children that can be ended as a whole tree on Windows ──────────────

export const PROCESS_TREE_ENV = 'ARCO_PROCESS_TREE';
const msysTrees = new WeakMap<ChildProcess, { tag: string; bash: string }>();

// How an MSYS program (Git Bash) reads its Windows command line when started
// by a non-MSYS parent: inside double quotes, \\ is one backslash and \" one
// quote; everything else is literal. Node's own quoting
// leaves a run of backslashes alone unless a quote follows, so a command
// holding "C:\\Users" arrived as "C:\Users" and JSON in a hook command
// stopped parsing. Each argument is therefore quoted this way and passed
// verbatim.
export function msysQuote(arg: string): string {
  return `"${arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export interface ShellChildRun {
  file: string;
  args: string[];
  /** The program is Git Bash (MSYS): quote for MSYS and tag the tree on Windows. */
  msys?: boolean;
}

/** What spawnShellChild passes to spawn; separate so it can be checked on any OS. */
export function shellSpawnPlan(run: ShellChildRun, options: SpawnOptions, platform: NodeJS.Platform = process.platform): { file: string; args: string[]; options: SpawnOptions; tag?: string } {
  const msys = run.msys === true && platform === 'win32';
  const base: SpawnOptions = { ...options, ...shellChildSpawnOptions(platform) };
  if (!msys) return { file: run.file, args: run.args, options: base };
  const tag = randomUUID();
  const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env), [PROCESS_TREE_ENV]: tag };
  // MSYS=noglob turns that unquoting off, so the shell itself runs without it.
  if (typeof env.MSYS === 'string' && /\bnoglob\b/.test(env.MSYS)) env.MSYS = env.MSYS.replace(/\bnoglob\b/g, '').replace(/\s+/g, ' ').trim();
  return {
    file: run.file,
    args: run.args.map(msysQuote),
    options: {
      ...base,
      windowsVerbatimArguments: true,
      argv0: `"${run.file}"`,
      env,
    },
    tag,
  };
}

/** Spawn a tool or hook shell so signalChildTree can end everything it starts. */
export function spawnShellChild(run: ShellChildRun, options: SpawnOptions): ChildProcess {
  const plan = shellSpawnPlan(run, options);
  const child = spawn(plan.file, plan.args, plan.options);
  if (plan.tag) msysTrees.set(child, { tag: plan.tag, bash: run.file });
  return child;
}

/** Tests: the tag spawnShellChild gave a child, if any. */
export function _shellTreeTagForTest(child: ChildProcess): string | undefined {
  return msysTrees.get(child)?.tag;
}

// Print only the process IDs of matching entries. A readable MSYS /proc
// entry can still fail when opened. Put both virtual-file reads in a
// subshell so a failed probe cannot discard the rest of the scan.
// Diagnostic output contains only process IDs, stages and exit status.
export const MSYS_TREE_SWEEP = [
  'tag=$1',
  'observe=$2',
  'platform=$3',
  'proc=${4:-/proc}',
  'if [ -n "$observe" ]; then exec 3>&2; fi',
  'for d in "$proc"/[0-9]*; do',
  '  entry=${d##*/}',
  '  [[ "$entry" =~ ^[1-9][0-9]*$ ]] || continue',
  '  if (',
  '    [ -r "$d/environ" ] || exit 0',
  `    if [ -n "$observe" ]; then printf 'probe %s stage=environ\\n' "$entry" >&3; fi`,
  '    hit=',
  `    while IFS= read -r -d '' e || [ -n "$e" ]; do`,
  '      if [ "$e" = "' + PROCESS_TREE_ENV + '=$tag" ]; then hit=1; break; fi',
  '    done < "$d/environ" || exit "$?"',
  '    [ -n "$hit" ] || exit 0',
  '    pid=$entry',
  '    if [ "$platform" = win32 ]; then',
  `      if [ -n "$observe" ]; then printf 'probe %s stage=winpid\\n' "$entry" >&3; fi`,
  '      pid=',
  '      IFS= read -r pid < "$d/winpid" || [ -n "$pid" ] || exit 1',
  '      [[ "$pid" =~ ^[1-9][0-9]*$ ]] || exit 1',
  '    fi',
  `    printf '%s\\n' "$pid"`,
  '  ); then',
  '    :',
  '  else',
  '    status=$?',
  `    if [ -n "$observe" ]; then printf 'probe-failed %s status=%s\\n' "$entry" "$status" >&3; fi`,
  '  fi',
  'done 2>/dev/null',
  '',
].join('\n');

const SWEEP_TIMEOUT_MS = 5_000;

// Runs MSYS_TREE_SWEEP in the tree's own bash; the ids found, or none after
// SWEEP_TIMEOUT_MS or on any failure (the plain tree kill still runs).
function listMsysTree(tree: { tag: string; bash: string }): Promise<number[]> {
  return msysTreeSweepRetrying(tree.bash, tree.tag, process.platform, msysTreeSweep);
}

type MsysSweepFn = typeof msysTreeSweep;

// A sweep that dies at once (the Git Bash that runs it was seen ending with
// exit code 256 part-way down /proc on a hosted Windows runner, listing none of
// the tree) leaves the background jobs of a timed-out hook or command alive
// and holding its output pipe, so the caller waited for them to finish. A
// failure that is not a timeout is tried once more; a timeout is not, because
// it has already cost SWEEP_TIMEOUT_MS. Each failed or empty sweep is logged
// with what it saw, so a hosted log shows why a tree was not found.
export async function msysTreeSweepRetrying(
  bash: string,
  tag: string,
  platform: NodeJS.Platform,
  sweep: MsysSweepFn,
): Promise<number[]> {
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    let seen: MsysSweepObservation | undefined;
    const found = await sweep(bash, tag, platform, (r) => { seen = r; });
    const failed = !seen || seen.error !== undefined || seen.code !== 0;
    const diagnostics = (seen?.stderr ?? '').trim().split(/\r?\n/);
    const failedProbes = diagnostics.filter(line => line.startsWith('probe-failed '));
    if (failed || found.length === 0 || failedProbes.length) {
      const last = (failed || found.length === 0 ? diagnostics : failedProbes).slice(-3).join(' | ');
      console.log(`[arco] msys tree sweep attempt ${attempt}: code=${seen?.code} signal=${seen?.signal} error=${seen?.error ?? 'none'} found=${found.length} ${Date.now() - started}ms${last ? ` stderr: ${last}` : ''}`);
    }
    if (!failed || seen?.error === 'sweep timed out' || attempt >= 2) return found;
  }
}

interface MsysSweepObservation {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: string;
  stdout: string;
  stderr: string;
}

export function msysTreeSweep(
  bash: string,
  tag: string,
  platform: NodeJS.Platform = process.platform,
  observe?: (result: MsysSweepObservation) => void,
): Promise<number[]> {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env[PROCESS_TREE_ENV];
    let out = '';
    let stderr = '';
    let done = false;
    const finish = (code: number | null, signal: NodeJS.Signals | null, error?: string): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      observe?.({ code, signal, error, stdout: out, stderr });
      resolve(out.split(/\r?\n/).filter((l) => /^\d+$/.test(l.trim())).map((l) => Number(l.trim())));
    };
    const timer = setTimeout(() => {
      try { sweeper?.kill(); } catch { /* gone */ }
      finish(null, null, 'sweep timed out');
    }, SWEEP_TIMEOUT_MS);
    let sweeper: ChildProcess | undefined;
    try {
      const args = ['-c', MSYS_TREE_SWEEP, 'arco-sweep', tag, observe ? 'observe' : '', platform];
      const plan = shellSpawnPlan({ file: bash, args, msys: true }, { env, stdio: ['ignore', 'pipe', observe ? 'pipe' : 'ignore'] }, platform);
      // The sweep itself must not carry a tag, or it would list itself.
      if (plan.options.env) delete (plan.options.env as NodeJS.ProcessEnv)[PROCESS_TREE_ENV];
      sweeper = spawn(plan.file, plan.args, plan.options);
      sweeper.stdout?.on('data', (b: Buffer) => { out += b.toString('utf8'); });
      sweeper.stderr?.on('data', (b: Buffer) => { stderr += b.toString('utf8'); });
      sweeper.on('error', (error: NodeJS.ErrnoException) => finish(null, null, error.code ?? error.name));
      sweeper.on('close', finish);
    } catch (error) {
      finish(null, null, (error as NodeJS.ErrnoException).code ?? 'sweep spawn failed');
    }
  });
}

/** Spawn options for such a child: its own process group on Unix, no console window on Windows. */
export function shellChildSpawnOptions(platform: NodeJS.Platform = process.platform): { detached: boolean; windowsHide: true } {
  return { detached: platform !== 'win32', windowsHide: true };
}
