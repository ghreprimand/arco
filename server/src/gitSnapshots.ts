import { restoreLegacyTar } from './legacyTarRestore.js';
// Workbench Expansion A2 — Shadow-git checkpoint store.
//
// Snapshots the working tree BEFORE a file-mutating operator turn so the
// operator can undo-the-agent independent of their real git history. This is
// pure operator infrastructure: the model never sees a checkpoint, there is
// no tool, and nothing here is ever folded into a system prompt.
//
// `git.ts` stays the read-only status module. All snapshot/write logic lives
// here so the two never tangle.
//
// Mechanism (repo-backed): we never touch the user's index, HEAD, or staging.
// A unique scratch index under the OS temp dir is fed to a `git add -A`
// via the `GIT_INDEX_FILE` env var, then `write-tree` materialises the tree
// and `commit-tree` wraps it in a parentless commit stored at
// `refs/arco/<wfid>/<seq>`. The user's `git status` is byte-identical
// before and after — see scripts/smoke/checkpoints.ts for the assertion.
//
// Non-git workspaces fall back to a SHADOW git repo (bare, at
// `~/.arco/checkpoints/<cwd-hash>/git`) driven with --git-dir/--work-tree so
// the feature works everywhere without ever leaving a .git in the user's
// directory. See the fallback section below for the size-cap scope rules.
//
// GOTCHAS invariant: the snapshot path must NEVER run a bare `git add` (which
// would mutate the user's real index). Always pass GIT_INDEX_FILE, and always
// use execFile with an argv array (no shell string interpolation).

import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setImmediate } from 'node:timers/promises';
import { promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { atomicWriteFile } from './atomicFile.js';
import { arcoHome } from './arcoHome.js';
import { acquireCheckoutWriter } from './checkoutOwnership.js';
import { CHECKPOINT_CHANGE_PATHS_MAX, type CheckpointRestoreChanges, type CheckpointRevertPreview } from '@arco/shared';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 16 * 1024 * 1024;
// Retained checkpoints per workflow. Oldest beyond this are pruned after each
// snapshot so a long session can't grow refs/arco unbounded.
const MAX_CHECKPOINTS_PER_WORKFLOW = 50;

// Provider state and Arco state are not project work. Only the actual home
// locations are protected; similarly named project folders stay in scope.
async function realpathWithMissingLeaf(target: string): Promise<string> {
  try { return await fs.realpath(target); } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    const parent = path.dirname(target);
    if (parent === target) return target;
    return path.join(await realpathWithMissingLeaf(parent), path.basename(target));
  }
}
async function providerHomePaths(cwd: string): Promise<string[]> {
  const root = await fs.realpath(cwd);
  const home = await fs.realpath(homedir());
  const result: string[] = [];
  const targets = [...['.claude', '.claude.json', '.codex', '.cursor', '.gemini'].map(name => path.join(home, name)), await realpathWithMissingLeaf(arcoHome())];
  for (const target of targets) {
    const rel = path.relative(root, target);
    if (!rel || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))) result.push(rel.split(path.sep).join('/') || '.');
    else {
      const within = path.relative(target, root);
      if (!within || (!within.startsWith(`..${path.sep}`) && within !== '..' && !path.isAbsolute(within))) result.push('.');
    }
  }
  return result;
}

async function protectedTree(cwd: string, gitDir: string, tree: string, root: string): Promise<boolean> {
  const protectedPaths = await providerHomePaths(root);
  if (!protectedPaths.length) return false;
  const paths = await listTreePaths(cwd, gitDir, tree);
  return !paths || protectedPaths.includes('.') || paths.some(file => protectedPaths.some(folder => pathsOverlap(file, folder)));
}

export interface CreateCheckpointArgs {
  cwd: string;
  workflowId: string;
  // The workflow event seq this checkpoint guards. Used verbatim as the ref
  // suffix, so one turn maps to exactly one checkpoint.
  seq: number;
  // Optional operator-facing label. Defaults to `before turn <seq>`.
  label?: string;
  // Internal admission token for the restore's own safety snapshot.
  restoreOwner?: symbol;
  onSkipped?: (message: string) => void;
  // Cancels the capture: running Git commands are stopped, the operation's
  // objects are discarded and no ref is published.
  signal?: AbortSignal;
}

export interface CheckpointResult {
  // Git ref (`refs/arco/<wfid>/<seq>`) — same format on both backends (the
  // shadow store keeps its refs in the per-cwd shadow repo).
  ref: string;
  // Tracked + untracked files captured in the snapshot.
  fileCount: number;
  // Epoch ms the snapshot was taken.
  ts: number;
  // Which store backed this checkpoint. 'shadow-git' = the non-git-cwd
  // fallback repo under ~/.arco/checkpoints/<cwd-hash>/git.
  backend: 'git' | 'shadow-git';
  label: string;
  limitation?: string;
  // Shadow backend only: regular files excluded from the snapshot for
  // exceeding the per-file size cap (models/videos — out of checkpoint scope).
  skippedLargeFiles?: number;
}

async function runGit(
  cwd: string,
  args: string[],
  extraEnv?: NodeJS.ProcessEnv,
  timeout = GIT_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string; code: number }> {
  if (signal?.aborted) return { stdout: '', stderr: 'aborted', code: 1 };
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      timeout,
      ...(signal ? { signal } : {}),
      maxBuffer: GIT_MAX_BUFFER,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    });
    return { stdout, stderr, code: 0 };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: number | string };
    const code = typeof e.code === 'number' ? e.code : 1;
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? e.message ?? '', code };
  }
}

async function isGitRepo(cwd: string): Promise<{ isRepo: boolean; gitDir: string | null }> {
  const inside = await runGit(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
    return { isRepo: false, gitDir: null };
  }
  // Resolve the absolute git dir so worktrees / submodules / `.git` files all
  // work; we pass it explicitly to every subsequent call.
  const dir = await runGit(cwd, ['rev-parse', '--absolute-git-dir']);
  if (dir.code !== 0) return { isRepo: false, gitDir: null };
  return { isRepo: true, gitDir: dir.stdout.trim() };
}

function validateWfid(wfid: string): void {
  // Refs are filesystem paths under .git/refs — reject anything that could
  // escape the namespace. Workflow ids are UUIDs in practice.
  if (!/^[A-Za-z0-9._-]+$/.test(wfid)) {
    throw new Error(`gitSnapshots: invalid workflowId "${wfid}"`);
  }
}

function refFor(workflowId: string, seq: number): string {
  return `refs/arco/${workflowId}/${seq}`;
}

// Count files in a tree object (recursive). Used for the fileCount surfaced to
// the operator. `-r` recurses, one line per blob.
async function countTreeFiles(cwd: string, gitDir: string, treeish: string, env?: NodeJS.ProcessEnv): Promise<number> {
  const out = await runGit(cwd, ['--git-dir', gitDir, 'ls-tree', '-r', '--name-only', treeish], env);
  if (out.code !== 0) return 0;
  return out.stdout.split('\n').filter((l) => l.trim().length > 0).length;
}

// Prune oldest refs beyond the cap. Refs sort lexically by their numeric seq
// suffix; we delete the lowest seqs first. Best-effort — pruning failure never
// fails a snapshot.
async function pruneOldCheckpoints(
  cwd: string,
  gitDir: string,
  workflowId: string,
  metadataRoot?: string,
): Promise<void> {
  const prefix = `refs/arco/${workflowId}/`;
  const listed = await runGit(cwd, [
    '--git-dir', gitDir,
    'for-each-ref', '--format=%(refname)', prefix,
  ]);
  if (listed.code !== 0) return;
  const refs = listed.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  if (refs.length <= MAX_CHECKPOINTS_PER_WORKFLOW) return;
  // Sort by numeric seq suffix ascending; oldest first.
  refs.sort((a, b) => {
    const an = Number(a.slice(prefix.length));
    const bn = Number(b.slice(prefix.length));
    return (Number.isFinite(an) ? an : 0) - (Number.isFinite(bn) ? bn : 0);
  });
  const toDelete = refs.slice(0, refs.length - MAX_CHECKPOINTS_PER_WORKFLOW);
  for (const ref of toDelete) {
    const deleted = await runGit(cwd, ['--git-dir', gitDir, 'update-ref', '-d', ref]);
    if (deleted.code === 0 && metadataRoot) {
      const seq = ref.slice(prefix.length);
      await fs.rm(path.join(metadataRoot, `${workflowId}.${seq}.skipped.json`), { force: true }).catch(() => {});
    }
  }
}

// Write the checkpoint ref unless the capture was cancelled. A cancellation
// that lands while update-ref runs is undone again, conditionally on the ref
// still pointing at this capture, so a late capture never leaves an undo point.
async function publishRef(cwd: string, gitDir: string, ref: string, sha: string, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  const update = await runGit(cwd, ['--git-dir', gitDir, 'update-ref', ref, sha]);
  if (update.code !== 0) {
    console.error(`[arco] gitSnapshots update-ref failed: ${update.stderr.trim()}`);
    return false;
  }
  if (signal?.aborted) {
    await withdrawRef(cwd, gitDir, ref, sha);
    return false;
  }
  return true;
}

// Delete a checkpoint ref only while it still points at this capture.
async function withdrawRef(cwd: string, gitDir: string, ref: string, sha: string): Promise<void> {
  await runGit(cwd, ['--git-dir', gitDir, 'update-ref', '-d', ref, sha]);
}

// Sizes of the blobs just staged for `paths`, checked against the per-file
// and included-total caps. Fails closed when the sizes cannot be read.
async function stagedWithinCaps(cwd: string, gitDir: string, env: NodeJS.ProcessEnv, staged: Map<string, { mode: string; sha: string }>, paths: string[], signal?: AbortSignal): Promise<boolean> {
  const shas = paths.map(p => staged.get(p)).filter((e): e is { mode: string; sha: string } => !!e && e.mode !== '160000').map(e => e.sha);
  if (!shas.length) return true;
  const sizes = await gitWithInput(cwd, ['--git-dir', gitDir, 'cat-file', '--batch-check=%(objectsize)'], shas.join('\n') + '\n', env, signal);
  if (sizes === null) return false;
  const values = sizes.split('\n').filter(Boolean).map(Number);
  if (values.length !== shas.length || values.some(v => !Number.isFinite(v))) return false;
  const fileCap = fileCapBytes(), totalCap = totalCapBytes();
  if (fileCap > 0 && values.some(v => v > fileCap)) return false;
  return !(totalCap > 0 && values.reduce((a, b) => a + b, 0) > totalCap);
}

function gitWithInput(cwd: string, args: string[], input: string, extraEnv: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd, env: { ...process.env, ...extraEnv }, stdio: ['pipe', 'pipe', 'ignore'], ...(signal ? { signal } : {}) });
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => child.kill(), GIT_TIMEOUT_MS);
    child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size <= GIT_MAX_BUFFER) chunks.push(chunk); else child.kill(); });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 && size <= GIT_MAX_BUFFER ? Buffer.concat(chunks).toString('utf8') : null); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function createGitCheckpoint(
  args: CreateCheckpointArgs,
  gitDir: string,
): Promise<CheckpointResult | null> {
  const { cwd, workflowId, seq } = args;
  const label = args.label ?? `before turn ${seq}`;
  const ts = Date.now();

  // Separate, per-operation index so the user's staging area is never touched
  // and simultaneous workflows in one cwd cannot contend on one .lock file.
  // Keep it OUTSIDE the worktree: otherwise a concurrent snapshot can stage
  // another operation's scratch file when .arco is not globally ignored.
  const snapIndex = path.join(
    tmpdir(),
    `arco-snapshot-${cwdHash(cwd)}-${process.pid}-${randomUUID()}.index`,
  );
  // Start the separate index from the current HEAD tree when HEAD exists, so
  // `add -A` only has to record the working-tree delta (cheaper, and matches
  // what the operator would see). On an unborn HEAD (fresh repo, no commits)
  // skip the read-tree and let add -A build the index from scratch.
  const snapEnv: NodeJS.ProcessEnv = { GIT_INDEX_FILE: snapIndex };
  const root = await gitCheckpointWorkTree(cwd, gitDir);
  const protectedPaths = await providerHomePaths(root);
  if (protectedPaths.includes('.')) return null;
  const signal = args.signal;
  const headExists = (await runGit(cwd, ['--git-dir', gitDir, 'rev-parse', '--verify', 'HEAD'], undefined, GIT_TIMEOUT_MS, signal)).code === 0;
  let quarantine: ObjectQuarantine | null = null;
  let cleaned = false;
  const cleanup = async () => {
    cleaned = true;
    await fs.rm(snapIndex, { force: true }).catch(() => {});
    if (quarantine) await discardQuarantine(quarantine.dir);
  };

  try {
    if (headExists && !(await seedFromHead(cwd, gitDir, snapEnv, signal))) {
      console.error('[arco] gitSnapshots read-tree failed');
      return null;
    }
    // Scope before staging: nothing is hashed until large inputs are known.
    const scope = await scanGitScope(cwd, gitDir, root, snapEnv, protectedPaths, signal);
    if (!scope) return null;
    if (exceedsTotalCap(scope)) {
      args.onSkipped?.(CHECKPOINT_SKIP_NOTICE);
      console.error(`[arco] [${workflowId.slice(0, 8)}] gitSnapshots: snapshot skipped — new or changed files exceed the included-total cap (ARCO_CHECKPOINT_TOTAL_CAP_BYTES)`);
      return null;
    }
    const skipped = scope.largePaths;
    quarantine = await openQuarantine(cwd, gitDir, signal);
    if (!quarantine) return null;
    const workEnv: NodeJS.ProcessEnv = { ...snapEnv, ...quarantine.env };
    // Stage the measured paths into the SEPARATE index (never the user's).
    const staged = await stageGitScope(cwd, gitDir, root, workEnv, {
      staged: scope.stagePaths,
      removed: scope.removedPaths,
      dropped: [...protectedPaths, ...skipped],
      pinned: [],
    }, signal);
    if (!staged) return null;
    // A measured file can still grow between the scan and staging; the
    // staged blobs are checked against the same caps before anything is kept.
    if (!(await stagedWithinCaps(cwd, gitDir, workEnv, staged, scope.stagePaths, signal))) {
      console.error(`[arco] [${workflowId.slice(0, 8)}] gitSnapshots: files grew past the checkpoint caps while being captured`);
      return null;
    }
    const writeTree = await runGit(cwd, ['--git-dir', gitDir, 'write-tree'], workEnv, GIT_TIMEOUT_MS, signal);
    if (writeTree.code !== 0) {
      console.error(`[arco] gitSnapshots write-tree failed: ${writeTree.stderr.trim()}`);
      return null;
    }
    const tree = writeTree.stdout.trim();
    if (!tree) return null;

    // Parentless commit — checkpoints form a flat per-workflow series, not a
    // chain off the user's history. Identity is fixed so we don't depend on
    // (or pollute) the user's git config. Message carries the label + seq.
    const commitEnv: NodeJS.ProcessEnv = {
      ...workEnv,
      GIT_AUTHOR_NAME: 'arco-checkpoint',
      GIT_AUTHOR_EMAIL: 'checkpoint@arco.local',
      GIT_COMMITTER_NAME: 'arco-checkpoint',
      GIT_COMMITTER_EMAIL: 'checkpoint@arco.local',
    };
    const commit = await runGit(
      cwd,
      ['--git-dir', gitDir, 'commit-tree', tree, '-m', `arco checkpoint: ${label} (seq ${seq})`],
      commitEnv,
      GIT_TIMEOUT_MS,
      signal,
    );
    if (commit.code !== 0) {
      console.error(`[arco] gitSnapshots commit-tree failed: ${commit.stderr.trim()}`);
      return null;
    }
    const sha = commit.stdout.trim();
    if (!sha) return null;
    const fileCount = await countTreeFiles(cwd, gitDir, tree, workEnv);
    // Objects reach the real store only once the whole capture succeeded,
    // and a cancelled capture publishes nothing.
    if (signal?.aborted) return null;
    if (!(await migrateQuarantine(quarantine, signal))) {
      console.error('[arco] gitSnapshots: could not move checkpoint objects into the object store');
      return null;
    }

    const ref = refFor(workflowId, seq);
    const metadataRoot = checkpointStoreRoot(cwd);
    if (skipped.length) await writeSkippedManifest(cwd, workflowId, seq, skipped);
    else await fs.rm(skippedManifestPath(cwd, workflowId, seq), { force: true }).catch(() => {});
    if (!(await publishRef(cwd, gitDir, ref, sha, signal))) {
      await fs.rm(skippedManifestPath(cwd, workflowId, seq), { force: true }).catch(() => {});
      return null;
    }
    // Finish every await before the last cancellation check. If the deadline
    // passed meanwhile, withdraw the ref so a turn that missed its cutoff has
    // no undo point. After the check nothing awaits until the result reaches
    // the caller, and pruning starts only for a kept checkpoint, so a
    // discarded attempt never removes an older usable one.
    await cleanup();
    if (signal?.aborted) {
      await withdrawRef(cwd, gitDir, ref, sha);
      await fs.rm(skippedManifestPath(cwd, workflowId, seq), { force: true }).catch(() => {});
      return null;
    }
    void pruneOldCheckpoints(cwd, gitDir, workflowId, metadataRoot).catch(() => {});

    return { ref, fileCount, ts, backend: 'git', label, ...(skipped.length ? { skippedLargeFiles: skipped.length } : {}) };
  } finally {
    // Clean up the separate index and quarantine unless already done. A kept
    // checkpoint has cleaned up before its last check, so no await runs here.
    if (!cleaned) await cleanup();
  }
}

// ── Non-git fallback: shadow git store ──
//
// A bare repo per non-git cwd at `~/.arco/checkpoints/<cwd-hash>/git`,
// driven with `--git-dir`/`--work-tree` (the dotfiles pattern) so nothing ever
// lands in the user's directory — it stays non-git from their point of view.
//
// Replaces the original tar-per-turn fallback (2026-08-19): a tar copied the
// ENTIRE cwd every operator turn with zero sharing between snapshots — a
// 318 GB ComfyUI cwd accrued 302 GB of timeout-truncated partial tars in an
// afternoon, twice — and a plain tar could never delete files-created-after
// on revert. The shadow repo is content-addressed (an unchanged file costs
// nothing after its first snapshot) and reverts with real git tree semantics.
// Legacy `<wfid>.<seq>.tar` files in the same store stay readable by revert.
//
// Scope rule (load-bearing): regular files over the per-file cap are SKIPPED.
// Agents mutate configs/scripts/text; multi-GB models and videos are inert
// ballast no per-turn snapshot scheme can afford to copy. Each ref gets a
// skipped-path manifest: target-skipped paths stay out of the revert seed even
// if they later shrink, while a currently capped path overlapping the target
// aborts the revert before any write. Capped files are never collateral. A
// total cap on the included
// bytes backstops pathological many-small-file trees; over it the snapshot is
// skipped entirely (null = "no checkpoint this turn"). Overrides:
// ARCO_CHECKPOINT_FILE_CAP_BYTES / ARCO_CHECKPOINT_TOTAL_CAP_BYTES
// (0 disables either). Git-backed checkpoints apply the same caps before
// staging; see the Git-backed scope section below.
const DEFAULT_FILE_CAP_BYTES = 32 * 1024 * 1024; // 32 MiB per file
const DEFAULT_TOTAL_CAP_BYTES = 1024 * 1024 * 1024; // 1 GiB included total
// `git add` re-hashes every listed file (the object store dedupes writes, not
// hashing), so give staging more room than GIT_TIMEOUT_MS; the caps bound it.
const STAGE_TIMEOUT_MS = 60_000;

function envCap(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
const fileCapBytes = (): number => envCap('ARCO_CHECKPOINT_FILE_CAP_BYTES', DEFAULT_FILE_CAP_BYTES);
const totalCapBytes = (): number => envCap('ARCO_CHECKPOINT_TOTAL_CAP_BYTES', DEFAULT_TOTAL_CAP_BYTES);
export const CHECKPOINT_SKIP_NOTICE = 'Checkpoint skipped because this folder is too large. Limits: ARCO_CHECKPOINT_TOTAL_CAP_BYTES, ARCO_CHECKPOINT_SCAN_ENTRIES and ARCO_CHECKPOINT_SCAN_MS.';
function scanLimit(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function cwdHash(cwd: string): string {
  return createHash('sha256').update(path.resolve(cwd)).digest('hex').slice(0, 16);
}

// Per-cwd checkpoint store root: holds the shadow repo (`git/`) and any legacy
// tar checkpoints from the pre-shadow fallback.
export function checkpointStoreRoot(cwd: string): string {
  return path.join(arcoHome(), 'checkpoints', cwdHash(cwd));
}

function shadowGitDir(cwd: string): string {
  return path.join(checkpointStoreRoot(cwd), 'git');
}

// ── Operation-owned object quarantine ──
//
// Every checkpoint operation writes its new Git objects into its own
// directory under the store's objects folder (`arco-incoming-*`), with the
// real object store as an alternate so existing objects still dedupe. A
// successful capture moves its finished objects into the real store before
// its ref is published; a failed, timed-out or cancelled capture removes only
// its own directory. Restore comparisons always discard theirs. Interrupted
// staging therefore cannot leave temporary packs or loose objects in the
// project, and nothing pre-existing in the store is ever deleted. Git refuses
// ref updates while GIT_QUARANTINE_PATH is set, so a ref can never point at
// objects that are about to be discarded. A directory left behind by a
// crashed server is never swept automatically: its age and name alone do not
// prove that no other process still owns it.
const QUARANTINE_PREFIX = 'arco-incoming-';

interface ObjectQuarantine {
  dir: string;
  objects: string;
  env: NodeJS.ProcessEnv;
}

async function openQuarantine(cwd: string, gitDir: string, signal?: AbortSignal): Promise<ObjectQuarantine | null> {
  const located = await runGit(cwd, ['--git-dir', gitDir, 'rev-parse', '--git-path', 'objects'], undefined, GIT_TIMEOUT_MS, signal);
  if (located.code !== 0 || !located.stdout.trim()) return null;
  const objects = path.resolve(cwd, located.stdout.trim());
  const dir = await fs.mkdtemp(path.join(objects, QUARANTINE_PREFIX)).catch(() => null);
  if (!dir) return null;
  return { dir, objects, env: { GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects, GIT_QUARANTINE_PATH: dir } };
}

async function discardQuarantine(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}

// Make one finished object file visible in the real store under its final
// name in a single step. A hard link does that directly. Where links are not
// available the bytes are first copied to a temporary name that Git itself
// treats as garbage (`tmp_obj_*`), then renamed, so no reader can see a
// partly written object. An object that already exists is identical by
// content address and is left alone.
async function placeObject(src: string, dst: string): Promise<'placed' | 'existed' | 'failed'> {
  try {
    await fs.link(src, dst);
    return 'placed';
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return 'existed';
  }
  const staged = path.join(path.dirname(dst), `tmp_obj_arco_${process.pid}_${randomUUID()}`);
  try {
    await fs.copyFile(src, staged, fs.constants.COPYFILE_EXCL);
    try {
      await fs.link(staged, dst);
      return 'placed';
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return 'existed';
      await fs.rename(staged, dst);
      return 'placed';
    }
  } catch {
    return 'failed';
  } finally {
    await fs.rm(staged, { force: true }).catch(() => {});
  }
}

// Move completed objects into the real store, never Git's own incomplete
// temporary files. Nothing placed under a final name is ever removed again,
// even when a later step fails: another operation may already have found the
// object or pack and published a ref that needs it. Pack data goes before its
// index, so a pack only becomes usable once complete. A failure can therefore
// leave unreferenced loose objects, or pack data without its index, which
// ordinary `git gc` handles or which stay as bounded garbage. Cancellation is
// checked between objects, so a cancelled capture stops moving promptly.
async function migrateQuarantine(q: ObjectQuarantine, signal?: AbortSignal): Promise<boolean> {
  try {
    for (const name of await fs.readdir(q.dir)) {
      if (!/^[0-9a-f]{2}$/.test(name)) continue;
      const files = (await fs.readdir(path.join(q.dir, name))).filter(file => /^[0-9a-f]{38,62}$/.test(file));
      if (!files.length) continue;
      await fs.mkdir(path.join(q.objects, name), { recursive: true });
      for (const file of files) {
        if (signal?.aborted) return false;
        if (await placeObject(path.join(q.dir, name, file), path.join(q.objects, name, file)) === 'failed') return false;
      }
    }
    const packDir = path.join(q.dir, 'pack');
    const indexes = (await fs.readdir(packDir).catch(() => [] as string[])).filter(name => /^pack-[0-9a-f]+\.idx$/.test(name));
    if (indexes.length) await fs.mkdir(path.join(q.objects, 'pack'), { recursive: true });
    for (const index of indexes) {
      const base = index.slice(0, -'.idx'.length);
      for (const name of [`${base}.pack`, `${base}.rev`, `${base}.bitmap`, index]) {
        if (signal?.aborted) return false;
        const src = path.join(packDir, name);
        if (!name.endsWith('.idx') && !(await fs.access(src).then(() => true, () => false))) continue;
        if (await placeObject(src, path.join(q.objects, 'pack', name)) === 'failed') return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

// ── Git-backed scope ──
//
// The scratch index starts from the HEAD tree but borrows the stat data of
// the user's own index for entries that match HEAD (`read-tree -m`), so Git
// can tell unchanged files apart without reading them. Only paths that may
// differ from HEAD and untracked, non-ignored files are then measured. Large
// changed or untracked files are left out of the checkpoint, recorded in the
// skipped-path manifest, and preserved by undo; an unchanged committed large
// file keeps its committed entry without being read. The remaining new or
// modified bytes are bounded by the included-total cap: over it, the
// checkpoint is skipped instead of copying them. Unchanged committed data is
// never charged against that cap.
interface GitScope {
  largePaths: string[];
  // The measured in-scope paths that may differ from the seed. Only these are
  // staged, so a file appearing after the scan is never admitted unmeasured.
  stagePaths: string[];
  // Tracked paths that no longer hold a file or link; recorded as deletions.
  removedPaths: string[];
  eligibleBytes: number;
}

async function seedFromHead(cwd: string, gitDir: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<boolean> {
  const index = env.GIT_INDEX_FILE!;
  const userIndex = path.join(gitDir, 'index');
  // Read-only use of the user's index: copy it, keep its timestamp so Git's
  // racy-clean detection still applies, and merge HEAD into the copy.
  const st = await fs.stat(userIndex).catch(() => null);
  if (st) {
    const copied = await fs.copyFile(userIndex, index).then(() => fs.utimes(index, st.atime, st.mtime)).then(() => true, () => false);
    if (copied && (await runGit(cwd, ['--git-dir', gitDir, 'read-tree', '-m', 'HEAD'], env, GIT_TIMEOUT_MS, signal)).code === 0) return true;
    await fs.rm(index, { force: true }).catch(() => {});
  }
  return (await runGit(cwd, ['--git-dir', gitDir, 'read-tree', 'HEAD'], env, GIT_TIMEOUT_MS, signal)).code === 0;
}

function gitPathList(stdout: string, protectedPaths: string[]): string[] {
  return stdout.split('\0').filter(item => item && !item.endsWith('/') && !protectedPaths.some(folder => pathsOverlap(item, folder)));
}

async function scanGitScope(cwd: string, gitDir: string, root: string, env: NodeJS.ProcessEnv, protectedPaths: string[], signal?: AbortSignal): Promise<GitScope | null> {
  const fileCap = fileCapBytes();
  // Paths whose working file may differ from the seeded entry. Entries without
  // borrowed stat data are listed too, so this errs toward measuring more.
  const changed = await runGit(cwd, ['--git-dir', gitDir, 'diff-files', '--name-only', '-z', '--no-renames', '--', ':/'], env, GIT_TIMEOUT_MS, signal);
  const untracked = await runGit(cwd, ['--git-dir', gitDir, 'ls-files', '-z', '--full-name', '--others', '--exclude-standard', '--', ':/'], env, GIT_TIMEOUT_MS, signal);
  const seeded = await indexEntries(cwd, gitDir, env, signal);
  if (changed.code !== 0 || untracked.code !== 0 || !seeded) return null;
  const largePaths: string[] = [];
  const stagePaths: string[] = [];
  const removedPaths: string[] = [];
  let eligibleBytes = 0;
  const candidates = [...new Set([...gitPathList(changed.stdout, protectedPaths), ...gitPathList(untracked.stdout, protectedPaths)])];
  for (let i = 0; i < candidates.length; i += 128) {
    if (signal?.aborted) return null;
    await Promise.all(candidates.slice(i, i + 128).map(async (rel) => {
      const st = await fs.lstat(path.join(root, rel)).catch(() => null);
      const entry = seeded.get(rel);
      if (st?.isFile()) {
        if (fileCap > 0 && st.size > fileCap) largePaths.push(rel);
        else { eligibleBytes += st.size; stagePaths.push(rel); }
      } else if (st?.isSymbolicLink() || (st?.isDirectory() && entry?.mode === '160000')) {
        // Links and submodule commits are recorded without reading contents.
        stagePaths.push(rel);
      } else if (entry) {
        // A tracked path that is gone, or is now a folder or special file, is
        // recorded as a deletion without staging anything below it. Files in
        // a folder that replaced it are listed and measured on their own.
        removedPaths.push(rel);
      }
    }));
  }
  return { largePaths: largePaths.sort(), stagePaths: stagePaths.sort(), removedPaths: removedPaths.sort(), eligibleBytes };
}

// Stage-0 entries of a scratch index: path -> mode and blob id.
async function indexEntries(cwd: string, gitDir: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<Map<string, { mode: string; sha: string }> | null> {
  const listed = await runGit(cwd, ['--git-dir', gitDir, 'ls-files', '-s', '-z', '--full-name', '--', ':/'], env, GIT_TIMEOUT_MS, signal);
  if (listed.code !== 0) return null;
  const entries = new Map<string, { mode: string; sha: string }>();
  for (const line of listed.stdout.split('\0')) {
    const match = /^(\d+) ([0-9a-f]+) (\d)\t(.+)$/s.exec(line);
    if (match) entries.set(match[4], { mode: match[1], sha: match[2] });
  }
  return entries;
}

function exceedsTotalCap(scope: GitScope): boolean {
  const cap = totalCapBytes();
  return cap > 0 && scope.eligibleBytes > cap;
}

// Blob id and mode for each path of a tree, so a large file can be compared
// with what the tree records without hashing it into the store.
async function treeBlobs(cwd: string, gitDir: string, treeish: string): Promise<Map<string, { mode: string; sha: string }> | null> {
  const out = await runGit(cwd, ['--git-dir', gitDir, 'ls-tree', '-r', '-z', '--full-tree', treeish]);
  if (out.code !== 0) return null;
  const blobs = new Map<string, { mode: string; sha: string }>();
  for (const line of out.stdout.split('\0')) {
    const match = /^(\d+) blob ([0-9a-f]+)\t(.+)$/s.exec(line);
    if (match) blobs.set(match[3], { mode: match[1], sha: match[2] });
  }
  return blobs;
}

// Git resolves index and pathname arguments against the invocation prefix.
function fromCwd(cwd: string, root: string, rel: string): string {
  return path.relative(cwd, path.join(root, rel)).split(path.sep).join('/') || '.';
}

// Hash without -w: reads the file through the path's filters, writes nothing.
async function matchesBlob(cwd: string, gitDir: string, root: string, rel: string, sha: string): Promise<boolean> {
  const local = fromCwd(cwd, root, rel);
  const out = await runGit(cwd, ['--git-dir', gitDir, 'hash-object', `--path=${local}`, '--', local], undefined, STAGE_TIMEOUT_MS);
  return out.code === 0 && out.stdout.trim() === sha;
}

async function withPathspecFile<T>(specs: string[], fn: (file: string) => Promise<T>): Promise<T> {
  const file = path.join(tmpdir(), `arco-pathspec-${process.pid}-${randomUUID()}.txt`);
  await fs.writeFile(file, specs.join('\0') + '\0');
  try { return await fn(file); }
  finally { await fs.rm(file, { force: true }).catch(() => {}); }
}

interface GitStagePlan {
  // The measured paths to stage; every other seeded entry stays as it is.
  staged: string[];
  // Seeded entries recorded as deletions before anything is staged.
  removed: string[];
  // Removed from the scratch index after staging.
  dropped: string[];
  // Recorded with an existing blob id instead of hashing the file again.
  pinned: { path: string; mode: string; sha: string }[];
}

// Stage the working tree into a scratch index without hashing out-of-scope
// large files.
async function stageGitScope(cwd: string, gitDir: string, root: string, env: NodeJS.ProcessEnv, plan: GitStagePlan, signal?: AbortSignal): Promise<Map<string, { mode: string; sha: string }> | null> {
  // Plain arguments in small batches: `git rm --pathspec-from-file` is
  // refused when Git adds the invocation prefix of a subdirectory work tree.
  const unstage = async (paths: string[], recursive: boolean): Promise<boolean> => {
    for (let i = 0; i < paths.length; i += 200) {
      const drop = await runGit(cwd, ['--git-dir', gitDir, 'rm', '--cached', ...(recursive ? ['-r'] : []), '-q', '--ignore-unmatch', '--',
        ...paths.slice(i, i + 200).map(p => `:(top,literal)${p}`)], env, GIT_TIMEOUT_MS, signal);
      if (drop.code !== 0) { console.error(`[arco] gitSnapshots rm --cached failed: ${drop.stderr.trim()}`); return false; }
    }
    return true;
  };
  if (!(await unstage(plan.removed, false))) return null;
  const before = await indexEntries(cwd, gitDir, env, signal);
  if (!before) return null;
  // A measured path that disappears before staging fails the capture; the
  // next turn captures again.
  const add = plan.staged.length ? await withPathspecFile(plan.staged.map(p => `:(top,literal)${p}`), file =>
    runGit(cwd, ['--git-dir', gitDir, 'add', '-A', '--pathspec-from-file', file, '--pathspec-file-nul'], env, GIT_TIMEOUT_MS, signal)) : { code: 0, stderr: '' };
  if (add.code !== 0) {
    console.error(`[arco] gitSnapshots add -A failed: ${add.stderr.trim()}`);
    return null;
  }
  if (!(await unstage(plan.dropped, true))) return null;
  for (const pin of plan.pinned) {
    const set = await runGit(cwd, ['--git-dir', gitDir, 'update-index', '--add', '--cacheinfo', `${pin.mode},${pin.sha},${fromCwd(cwd, root, pin.path)}`], env);
    if (set.code !== 0) return null;
  }
  // A measured file replaced by a folder before staging would make `add`
  // record the folder's contents unmeasured. Any entry that was neither
  // seeded nor measured fails the whole operation, and its objects are
  // discarded with the quarantine.
  const after = await indexEntries(cwd, gitDir, env, signal);
  if (!after) return null;
  const expected = new Set([...plan.staged, ...plan.pinned.map(pin => pin.path)]);
  for (const file of after.keys()) {
    if (!before.has(file) && !expected.has(file)) {
      console.error('[arco] gitSnapshots: an unmeasured path appeared during staging');
      return null;
    }
  }
  return after;
}

interface SnapshotWalk {
  // cwd-relative POSIX paths a snapshot covers, sorted for determinism.
  files: string[];
  // Regular files excluded for exceeding the per-file cap. Paths are retained
  // so a later revert can keep the checkpoint's out-of-scope files untouched
  // even if their sizes have changed since capture.
  skippedLargePaths: string[];
  // True when the included total crossed the total cap (walk early-exits;
  // `files` is partial and must not be snapshotted).
  exceededTotal: boolean;
  exceededScan?: boolean;
  skippedNestedPaths?: string[];
}

// Shadow snapshots exclude nested Git repositories as whole directories. The
// scope manifest preserves those folders even if their Git marker later moves.
async function collectSnapshotFiles(
  root: string,
  fileCap: number,
  totalCap: number,
  signal?: AbortSignal,
): Promise<SnapshotWalk> {
  const files: string[] = [];
  const protectedPaths = await providerHomePaths(root);
  if (protectedPaths.includes('.')) return { files, skippedLargePaths: [], exceededTotal: false, exceededScan: true };
  const skippedLargePaths: string[] = [];
  const skippedNestedPaths: string[] = [];
  let total = 0;
  const stack = [''];
  let remaining = Math.max(1, Math.floor(scanLimit('ARCO_CHECKPOINT_SCAN_ENTRIES', 20_000)));
  const deadline = performance.now() + scanLimit('ARCO_CHECKPOINT_SCAN_MS', 5000);
  while (stack.length > 0) {
    if (remaining <= 0 || performance.now() >= deadline || signal?.aborted) return { files, skippedLargePaths, exceededTotal: false, exceededScan: true };
    await setImmediate();
    const rel = stack.pop()!;
    const abs = rel ? path.join(root, rel) : root;
    if (rel && await fs.lstat(path.join(abs, '.git')).then(() => true, () => false)) { skippedNestedPaths.push(rel); continue; }
    const directory = await fs.opendir(abs).catch(() => null);
    if (!directory) continue;
    for await (const ent of directory) {
      if (remaining-- <= 0 || performance.now() >= deadline) return { files, skippedLargePaths, exceededTotal: false, exceededScan: true };
      if (ent.name === '.git') continue;
      if (rel === '' && ent.name === '.arco') continue;
      const relPath = rel ? `${rel}/${ent.name}` : ent.name;
      if (protectedPaths.includes(relPath)) continue;
      if (ent.isDirectory()) {
        stack.push(relPath);
      } else if (ent.isSymbolicLink()) {
        files.push(relPath);
      } else if (ent.isFile()) {
        const st = await fs.lstat(path.join(root, relPath)).catch(() => null);
        if (!st) continue;
        if (fileCap > 0 && st.size > fileCap) {
          skippedLargePaths.push(relPath);
          continue;
        }
        total += st.size;
        if (totalCap > 0 && total > totalCap) {
          return { files, skippedLargePaths, exceededTotal: true };
        }
        files.push(relPath);
      }
    }
  }
  files.sort();
  skippedLargePaths.sort();
  return { files, skippedLargePaths, skippedNestedPaths: skippedNestedPaths.sort(), exceededTotal: false };
}

// Init the shadow repo on first use. Bare — it must never have its own
// checkout; every worktree op passes --work-tree=<cwd> explicitly.
// Share only the in-flight initialization: concurrent turns must not run
// git init against the same empty directory, and failed initialization can
// be retried by a later checkpoint.
const shadowInitializations = new Map<string, Promise<string | null>>();
async function ensureShadowRepo(cwd: string): Promise<string | null> {
  const gitDir = shadowGitDir(cwd);
  const existing = shadowInitializations.get(gitDir);
  if (existing) return existing;
  const initializing = initializeShadowRepo(cwd, gitDir);
  shadowInitializations.set(gitDir, initializing);
  try { return await initializing; }
  finally { if (shadowInitializations.get(gitDir) === initializing) shadowInitializations.delete(gitDir); }
}

async function initializeShadowRepo(cwd: string, gitDir: string): Promise<string | null> {
  const exists = await fs.access(path.join(gitDir, 'HEAD')).then(() => true, () => false);
  if (exists) return gitDir;
  await fs.mkdir(gitDir, { recursive: true });
  const init = await runGit(cwd, ['init', '-q', '--bare', gitDir]);
  if (init.code !== 0) {
    // Another workflow may have won the first-use race after our access check.
    const initialized = await fs.access(path.join(gitDir, 'HEAD')).then(() => true, () => false);
    if (initialized) return gitDir;
    console.error(`[arco] gitSnapshots shadow init failed: ${init.stderr.trim()}`);
    return null;
  }
  return gitDir;
}

// Stage an explicit file list into GIT_INDEX_FILE via --pathspec-from-file
// (NUL-separated temp file — immune to argv length limits on big trees).
// `-f` is load-bearing: a non-git cwd may contain .gitignore files (nested
// projects), and without force `git add` REFUSES ignored paths and fails the
// whole staging — ignore rules are the project's business, not the snapshot's.
// A file deleted between walk and add fails the staging (unmatched pathspec);
// that's an acceptable best-effort miss — the next turn snapshots again.
async function stagePathspecs(
  cwd: string,
  gitDir: string,
  indexFile: string,
  files: string[],
  extraEnv: NodeJS.ProcessEnv = {},
  signal?: AbortSignal,
): Promise<boolean> {
  if (files.length === 0) return true; // empty tree is a valid snapshot
  const pathspecFile = path.join(gitDir, `pathspec-${process.pid}-${randomUUID()}.tmp`);
  await fs.writeFile(pathspecFile, files.join('\0') + '\0');
  try {
    await execFileAsync(
      'git',
      [
        '--git-dir', gitDir, '--work-tree', cwd,
        'add', '-f', '--pathspec-from-file', pathspecFile, '--pathspec-file-nul',
      ],
      {
        cwd,
        timeout: STAGE_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        env: { ...process.env, ...extraEnv, GIT_INDEX_FILE: indexFile },
        ...(signal ? { signal } : {}),
      },
    );
    // A listed file replaced by a folder before staging would bring the
    // folder's contents in unwalked; such a staging fails as a whole.
    const listed = await runGit(cwd, ['--git-dir', gitDir, '--work-tree', cwd, 'ls-files', '-z', '--full-name'], { ...extraEnv, GIT_INDEX_FILE: indexFile }, GIT_TIMEOUT_MS, signal);
    const walked = new Set(files);
    if (listed.code !== 0 || listed.stdout.split('\0').some(file => file && !walked.has(file))) {
      console.error('[arco] gitSnapshots shadow staging failed: an unwalked path appeared during staging');
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[arco] gitSnapshots shadow staging failed: ${(err as Error).message}`);
    return false;
  } finally {
    await fs.rm(pathspecFile, { force: true }).catch(() => {});
  }
}

function namedScope(paths: string[]): string {
  const names = [...new Set(paths)].sort();
  return names.slice(0, 3).map(name => JSON.stringify(name.slice(0, 120))).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
}
function nestedScopeNotice(paths: string[]): string {
  return paths.length ? `Nested repositories not included: ${namedScope(paths)}.` : '';
}
function capturedDirectory(paths: string[], prefix: string): boolean {
  let lo = 0, hi = paths.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (paths[mid] < prefix) lo = mid + 1; else hi = mid; }
  return lo < paths.length && paths[lo].startsWith(prefix);
}

interface SkippedManifest {
  version: 1;
  paths: string[];
  // Presence, including an empty array, marks explicit nested-repository scope.
  nestedRepositories?: string[];
}

function skippedManifestPath(cwd: string, workflowId: string, seq: number): string {
  return path.join(checkpointStoreRoot(cwd), `${workflowId}.${seq}.skipped.json`);
}

// Persist the exact out-of-scope paths alongside each shadow ref. Size alone
// is not stable across time: a skipped model can later shrink, or an included
// config can later grow. The manifest keeps rewind semantics tied to capture.
async function writeSkippedManifest(
  cwd: string,
  workflowId: string,
  seq: number,
  paths: string[],
  nestedRepositories: string[] = [],
): Promise<void> {
  const manifest: SkippedManifest = { version: 1, paths, nestedRepositories };
  await atomicWriteFile(skippedManifestPath(cwd, workflowId, seq), JSON.stringify(manifest));
}

async function readSkippedManifest(cwd: string, workflowId: string, seq: number): Promise<SkippedManifest | null> {
  let raw: string;
  try {
    raw = await fs.readFile(skippedManifestPath(cwd, workflowId, seq), 'utf8');
  } catch (err) {
    // Legacy shadow refs predate manifests. Other read failures are unsafe to
    // guess through because the file defines what rewind must preserve.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, paths: [] };
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SkippedManifest>;
    if (parsed.version !== 1 || !Array.isArray(parsed.paths)) return null;
    if (parsed.nestedRepositories !== undefined && !Array.isArray(parsed.nestedRepositories)) return null;
    return { version: 1, paths: parsed.paths.filter((item): item is string => typeof item === 'string'),
      ...(parsed.nestedRepositories ? { nestedRepositories: parsed.nestedRepositories.filter((item): item is string => typeof item === 'string') } : {}),
    };
  } catch {
    return null;
  }
}

async function listTreePaths(cwd: string, gitDir: string, tree: string): Promise<string[] | null> {
  const out = await runGit(cwd, ['--git-dir', gitDir, 'ls-tree', '-r', '-z', '--name-only', tree]);
  if (out.code !== 0) return null;
  return out.stdout.split('\0').filter(Boolean);
}

// File-vs-directory type changes matter too, so overlap includes descendants
// in either direction rather than only exact pathname equality.
// Snapshot walks and Git trees use slash-separated repository paths on every OS.
function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

async function createShadowGitCheckpoint(args: CreateCheckpointArgs): Promise<CheckpointResult | null> {
  const { cwd, workflowId, seq } = args;
  const label = args.label ?? `before turn ${seq}`;
  const ts = Date.now();

  const signal = args.signal;
  const walk = await collectSnapshotFiles(cwd, fileCapBytes(), totalCapBytes(), signal);
  if (signal?.aborted) return null;
  if (walk.exceededTotal || walk.exceededScan) {
    args.onSkipped?.(CHECKPOINT_SKIP_NOTICE);
    console.error(
      `[arco] [${workflowId.slice(0, 8)}] gitSnapshots: shadow snapshot skipped — ` +
        (walk.exceededScan ? 'entry or time scan budget exceeded' : `${cwd} exceeds the included-total cap (ARCO_CHECKPOINT_TOTAL_CAP_BYTES)`),
    );
    return null;
  }

  const gitDir = await ensureShadowRepo(cwd);
  if (!gitDir) return null;

  // Index lives inside the shadow gitdir — outside the user's tree, and safe
  // here (unlike the revert path) because snapshotting never runs `-u`.
  // Per-operation naming prevents same-cwd workflows from sharing a lock.
  const snapIndex = path.join(gitDir, `snap-${process.pid}-${randomUUID()}.index`);
  const quarantine = await openQuarantine(cwd, gitDir, signal);
  if (!quarantine) return null;
  const env: NodeJS.ProcessEnv = { GIT_INDEX_FILE: snapIndex, ...quarantine.env };
  let cleaned = false;
  const cleanup = async () => {
    cleaned = true;
    await fs.rm(snapIndex, { force: true }).catch(() => {});
    await discardQuarantine(quarantine.dir);
  };
  try {
    if (!(await stagePathspecs(cwd, gitDir, snapIndex, walk.files, quarantine.env, signal))) return null;

    const writeTree = await runGit(cwd, ['--git-dir', gitDir, 'write-tree'], env, GIT_TIMEOUT_MS, signal);
    if (writeTree.code !== 0) {
      console.error(`[arco] gitSnapshots shadow write-tree failed: ${writeTree.stderr.trim()}`);
      return null;
    }
    const tree = writeTree.stdout.trim();
    if (!tree) return null;

    const commitEnv: NodeJS.ProcessEnv = {
      ...env,
      GIT_AUTHOR_NAME: 'arco-checkpoint',
      GIT_AUTHOR_EMAIL: 'checkpoint@arco.local',
      GIT_COMMITTER_NAME: 'arco-checkpoint',
      GIT_COMMITTER_EMAIL: 'checkpoint@arco.local',
    };
    const commit = await runGit(
      cwd,
      ['--git-dir', gitDir, 'commit-tree', tree, '-m', `arco checkpoint: ${label} (seq ${seq})`],
      commitEnv,
      GIT_TIMEOUT_MS,
      signal,
    );
    if (commit.code !== 0) {
      console.error(`[arco] gitSnapshots shadow commit-tree failed: ${commit.stderr.trim()}`);
      return null;
    }
    const sha = commit.stdout.trim();
    if (!sha) return null;
    const fileCount = await countTreeFiles(cwd, gitDir, tree, env);
    if (signal?.aborted) return null;
    if (!(await migrateQuarantine(quarantine, signal))) {
      console.error('[arco] gitSnapshots: could not move shadow checkpoint objects into its object store');
      return null;
    }

    const ref = refFor(workflowId, seq);
    await writeSkippedManifest(cwd, workflowId, seq, [...walk.skippedLargePaths, ...(walk.skippedNestedPaths ?? [])], walk.skippedNestedPaths ?? []);
    if (!(await publishRef(cwd, gitDir, ref, sha, signal))) {
      await fs.rm(skippedManifestPath(cwd, workflowId, seq), { force: true }).catch(() => {});
      return null;
    }

    // Same contract as the Git-backed capture: every await finishes before
    // the last cancellation check, and pruning starts only once kept.
    await cleanup();
    if (signal?.aborted) {
      await withdrawRef(cwd, gitDir, ref, sha);
      await fs.rm(skippedManifestPath(cwd, workflowId, seq), { force: true }).catch(() => {});
      return null;
    }
    // Best-effort repack afterwards so pruned checkpoints' objects don't pile up loose.
    void pruneOldCheckpoints(cwd, gitDir, workflowId, checkpointStoreRoot(cwd))
      .then(() => runGit(cwd, ['--git-dir', gitDir, 'gc', '--auto', '-q']))
      .catch(() => {});

    return {
      ref,
      fileCount,
      ts,
      backend: 'shadow-git',
      label,
      ...(walk.skippedNestedPaths?.length ? { limitation: nestedScopeNotice(walk.skippedNestedPaths) } : {}),
      ...(walk.skippedLargePaths.length > 0 ? { skippedLargeFiles: walk.skippedLargePaths.length } : {}),
    };
  } finally {
    if (!cleaned) await cleanup();
  }
}

// Snapshot the working tree before a turn that may write. Returns null when
// the snapshot was skipped (no cwd) or failed — callers treat null as
// "no checkpoint this turn" and carry on; a failed snapshot must never block
// an operator turn.
export async function createCheckpoint(args: CreateCheckpointArgs): Promise<CheckpointResult | null> {
  const { cwd, workflowId } = args;
  if (!cwd) return null;
  validateWfid(workflowId);

  let release: (() => void) | undefined;
  let releaseGitScope: (() => void) | undefined;
  try {
    release = acquireCheckoutWriter([cwd], args.restoreOwner, undefined, true);
    const { isRepo, gitDir } = await isGitRepo(cwd);
    if (isRepo && gitDir) {
      releaseGitScope = acquireCheckoutWriter([await gitCheckpointWorkTree(cwd, gitDir)], args.restoreOwner, undefined, true);
      return await createGitCheckpoint(args, gitDir);
    }
    return await createShadowGitCheckpoint(args);
  } catch (err) {
    console.error(`[arco] [${workflowId.slice(0, 8)}] createCheckpoint failed:`, err);
    return null;
  } finally {
    releaseGitScope?.();
    release?.();
  }
}

// Mirror the explicit --git-dir invocation used by the snapshot/restore
// primitives. Git can select a different work-tree root through core.worktree
// or its environment; an ordinary rev-parse without --git-dir is insufficient.
export async function checkpointRestoreScopes(cwd: string): Promise<string[]> {
  const scopes = [await fs.realpath(cwd)];
  const { isRepo, gitDir } = await isGitRepo(cwd);
  if (isRepo && gitDir) {
    scopes.push(await gitCheckpointWorkTree(cwd, gitDir));
  }
  return scopes;
}

async function gitCheckpointWorkTree(cwd: string, gitDir: string): Promise<string> {
  const scope = await runGit(cwd, ['--git-dir', gitDir, 'rev-parse', '--show-toplevel']);
  if (scope.code !== 0 || !scope.stdout.trim()) throw new Error('Cannot determine checkpoint restore scope.');
  return fs.realpath(scope.stdout.trim());
}

// ── Revert (Workbench Expansion A4) ──
//
// Restore the working tree to a previously-captured checkpoint. The cardinal
// rule mirrors createCheckpoint: never move the user's HEAD or current branch,
// and never mutate their real staging index in a surprising way.
//
// Safety model: the operator-facing handler ALWAYS takes a fresh "pre-revert"
// checkpoint of the live working tree first (so the revert is itself undoable),
// then calls this. We re-assert that contract here defensively but the handler
// owns the snapshot+abort-on-failure flow.
//
// Faithfulness: a real revert must make the working tree MATCH the checkpoint
// tree exactly — including DELETING files that were created after the
// checkpoint. A restore that only overwrites/adds isn't a revert. We achieve
// this with a SEPARATE index file (never the user's): `read-tree -u --reset`
// the checkpoint tree into that scratch index, which both writes every tree
// entry into the working tree AND removes working-tree files that the scratch
// index was tracking but the tree no longer has. To make "removes files added
// after" work for files git wasn't already tracking in the scratch index, we
// first seed the scratch index from the LIVE working tree (HEAD + `add -A`),
// so every currently-present file is tracked there; the subsequent
// `read-tree -u --reset <tree>` then deletes the ones absent from the target
// tree. This is the documented index semantics: the user's REAL index/HEAD are
// untouched; the working tree ends matching the checkpoint tree; the scratch
// index is discarded. The user's `git status` afterward reflects the restored
// tree vs their unchanged HEAD (i.e. it shows the revert as uncommitted
// working-tree changes, which is exactly what an operator wants to review).

export interface RevertCheckpointArgs {
  cwd: string;
  workflowId: string;
  // The checkpoint identifier. For git backends this is the seq (we build the
  // ref ourselves so a caller can't inject an arbitrary ref); for the tar
  // fallback it's also the seq.
  seq: number;
}

export interface RevertResult {
  // How many files the restored tree contains (git) / the tar held (tar).
  fileCount: number;
  backend: 'git' | 'tar';
  // The ref/tarName actually restored from.
  restoredFrom: string;
  // Set on the tar path: full faithfulness (delete files-added-after) was not
  // achievable; see the tar branch comment.
  limitation?: string;
  // What the restore changed, counted just before it ran (git backends).
  changes?: CheckpointRestoreChanges;
}

// Resolve a checkpoint ref's tree, rejecting refs that don't exist (e.g.
// pruned by GC). Returns the tree sha or null.
async function resolveCheckpointTree(cwd: string, gitDir: string, ref: string): Promise<string | null> {
  const out = await runGit(cwd, ['--git-dir', gitDir, 'rev-parse', '--verify', '--quiet', `${ref}^{tree}`]);
  if (out.code !== 0) return null;
  const tree = out.stdout.trim();
  return tree || null;
}

// A scratch index seeded with exactly the live files a restore covers, plus
// the target tree. Preview, diff-to-now and the restore itself all start from
// this, so the counts shown before a revert are the ones the revert applies.
interface PreparedRestore {
  gitDir: string;
  // Extra argv before the git subcommand (`--work-tree <cwd>` for the shadow store).
  workTree: string[];
  ref: string;
  tree: string;
  env: NodeJS.ProcessEnv;
  index: string;
  // Objects written while comparing or seeding are never kept.
  quarantine: string;
  limitation?: string;
}

async function releasePrepared(p: { index: string; quarantine?: string }): Promise<void> {
  await fs.rm(p.index, { force: true }).catch(() => {});
  if (p.quarantine) await discardQuarantine(p.quarantine);
}

type PrepareOutcome = PreparedRestore | { problem: 'missing' | 'legacy' | 'failed' | 'too-large' | 'capped-overlap' | 'nested-overlap' | 'legacy-overlap' | 'provider-overlap'; limitation?: string };

function scratchIndex(cwd: string, workflowId: string, seq: number): string {
  // CRUCIAL: OUTSIDE the working tree. `read-tree -u --reset` sweeps
  // working-tree files (and now-empty dirs) absent from the target tree; an
  // index under cwd/.arco would get deleted mid-operation ("unable to write
  // new index file").
  return path.join(tmpdir(), `arco-revert-${cwdHash(cwd)}-${workflowId}-${seq}-${randomUUID()}.index`);
}

async function prepareGitRestore(cwd: string, gitDir: string, workflowId: string, seq: number): Promise<PrepareOutcome> {
  const ref = refFor(workflowId, seq);
  const tree = await resolveCheckpointTree(cwd, gitDir, ref);
  if (!tree) {
    console.error(`[arco] gitSnapshots revert: checkpoint ${ref} not found (pruned?)`);
    return { problem: 'missing' };
  }
  const root = await gitCheckpointWorkTree(cwd, gitDir);
  if (await protectedTree(cwd, gitDir, tree, root)) return { problem: 'provider-overlap' };
  const protectedPaths = await providerHomePaths(root);
  // Paths left out when the target was captured stay out of the seed, so the
  // restore neither deletes nor rewrites them. Checkpoints without a manifest
  // recorded everything.
  const targetSkipped = await readSkippedManifest(cwd, workflowId, seq);
  if (!targetSkipped) {
    console.error('[arco] gitSnapshots revert aborted: skipped-path manifest is unreadable');
    return { problem: 'failed' };
  }
  const index = scratchIndex(cwd, workflowId, seq);
  const seedEnv: NodeJS.ProcessEnv = { GIT_INDEX_FILE: index };
  await fs.rm(index, { force: true }).catch(() => {});
  // Seed the scratch index from the LIVE working tree so every currently
  // present file (tracked + untracked) is registered there. `read-tree -u
  // --reset <target>` will then delete the ones absent from the target tree
  // — that's what makes "files created after the checkpoint are removed"
  // work. HEAD seeds tracked files; `add -A` folds in untracked + deletions.
  //
  // Exclude .arco (live workflow state — our own dir) and .git from the
  // seed so a revert never sweeps them even if a project failed to gitignore
  // .arco. Checkpoint trees normally don't contain .arco anyway (it's
  // gitignored in a project cwd), so the target tree won't re-create it.
  const headExists = (await runGit(cwd, ['--git-dir', gitDir, 'rev-parse', '--verify', 'HEAD'], seedEnv)).code === 0;
  if (headExists && !(await seedFromHead(cwd, gitDir, seedEnv))) {
    console.error('[arco] gitSnapshots revert seed read-tree failed');
    await releasePrepared({ index });
    return { problem: 'failed' };
  }
  const scope = await scanGitScope(cwd, gitDir, root, seedEnv, protectedPaths);
  if (!scope) { await releasePrepared({ index }); return { problem: 'failed' }; }
  if (exceedsTotalCap(scope)) { await releasePrepared({ index }); return { problem: 'too-large' }; }
  // A changed or untracked file over the per-file cap is never hashed into the
  // store. If the target would write that path, its current bytes must already
  // match the target, because neither the target nor the safety snapshot can
  // hold them. An unchanged committed large file is held by HEAD and by the
  // safety snapshot, so the restore may replace it.
  const target = scope.largePaths.length ? await treeBlobs(cwd, gitDir, tree) : null;
  if (scope.largePaths.length && !target) { await releasePrepared({ index }); return { problem: 'failed' }; }
  const pinned: GitStagePlan['pinned'] = [];
  for (const rel of scope.largePaths) {
    const blob = target?.get(rel);
    const overlapping = !blob && target && [...target.keys()].some(file => pathsOverlap(file, rel));
    if (overlapping || (blob && !(await matchesBlob(cwd, gitDir, root, rel, blob.sha)))) {
      console.error('[arco] gitSnapshots revert aborted: a file over the per-file cap overlaps the target tree');
      await releasePrepared({ index });
      return { problem: 'capped-overlap' };
    }
    if (blob) pinned.push({ path: rel, ...blob });
  }
  const quarantine = await openQuarantine(cwd, gitDir);
  if (!quarantine) { await releasePrepared({ index }); return { problem: 'failed' }; }
  const env: NodeJS.ProcessEnv = { ...seedEnv, ...quarantine.env };
  // NOTE: this used to be `add -A -- ':!.arco' ':!.git'`, but an
  // exclude-only pathspec makes git treat matched-but-IGNORED dirs as
  // explicitly requested — with a global `**/.arco/` ignore rule (the operator's
  // ~/.config/git/ignore) the add REFUSED (.arco "ignored by one of your
  // .gitignore files") and every revert in a repo containing .arco failed
  // (found 2026-08-19). Plain `add -A` with a positive `:/` skips ignored files
  // silently; the dropped `.arco` then leaves the seed where a project does
  // NOT ignore it. Both must succeed — a seeded .arco would be swept from the
  // working tree by `read-tree -u --reset` (it's absent from every checkpoint
  // tree).
  const outOfScope = [...protectedPaths, ...scope.largePaths, ...targetSkipped.paths];
  const stateDir = path.relative(root, path.join(await fs.realpath(cwd), '.arco')).split(path.sep).join('/');
  // Only measured paths enter the seed. A file that appears after the scan is
  // absent from the seed, so the restore leaves it in place.
  const inScope = (file: string) => ![stateDir, ...targetSkipped.paths].some(out => pathsOverlap(file, out));
  const staged = scope.stagePaths.filter(inScope);
  if (!(await stageGitScope(cwd, gitDir, root, env, { staged, removed: scope.removedPaths.filter(inScope), dropped: [stateDir, ...outOfScope], pinned }))) {
    console.error('[arco] gitSnapshots revert seed failed');
    await releasePrepared({ index, quarantine: quarantine.dir });
    return { problem: 'failed' };
  }
  return { gitDir, workTree: [], ref, tree, env, index, quarantine: quarantine.dir };
}

// Shadow store: the scratch index is seeded from the current capped walk plus
// the target ref's skipped-path manifest. This is load-bearing: seeding an
// out-of-scope path would make `read-tree -u --reset` DELETE it, while
// restoring over a currently capped path would destroy bytes the safety
// snapshot cannot hold.
async function prepareShadowRestore(cwd: string, workflowId: string, seq: number): Promise<PrepareOutcome> {
  const gitDir = shadowGitDir(cwd);
  const hasShadow = await fs.access(path.join(gitDir, 'HEAD')).then(() => true, () => false);
  const ref = refFor(workflowId, seq);
  const tree = hasShadow ? await resolveCheckpointTree(cwd, gitDir, ref) : null;
  if (!tree) {
    // Not in the shadow store: a legacy tar checkpoint, or pruned.
    const tar = await fs.access(path.join(checkpointStoreRoot(cwd), `${workflowId}.${seq}.tar`)).then(() => true, () => false);
    return { problem: tar && (await providerHomePaths(cwd)).length ? 'provider-overlap' : tar ? 'legacy' : 'missing' };
  }
  const walk = await collectSnapshotFiles(cwd, fileCapBytes(), totalCapBytes());
  if (walk.exceededTotal || walk.exceededScan) {
    console.error(walk.exceededScan ? '[arco] gitSnapshots shadow revert aborted: scan budget exceeded' : '[arco] gitSnapshots shadow revert aborted: working tree exceeds the included-total cap');
    return { problem: 'too-large' };
  }
  const targetPaths = await listTreePaths(cwd, gitDir, tree);
  if (!targetPaths) return { problem: 'failed' };
  if ((await providerHomePaths(cwd)).some(folder => folder === '.' || targetPaths.some(file => pathsOverlap(file, folder)))) return { problem: 'provider-overlap' };
  const nestedOverlap = (walk.skippedNestedPaths ?? []).filter(folder => targetPaths.some(file => pathsOverlap(folder, file)));
  if (nestedOverlap.length) return { problem: 'nested-overlap', limitation: nestedScopeNotice(nestedOverlap) };
  // Never overwrite a file that is currently over cap. If the target tree
  // contains that path, the safe action is to abort: neither the target nor
  // the handler's safety snapshot can recover the current large bytes.
  const unsafeCurrent = walk.skippedLargePaths.filter((skipped) =>
    targetPaths.some((targetPath) => pathsOverlap(skipped, targetPath)));
  if (unsafeCurrent.length > 0) {
    console.error(
      `[arco] gitSnapshots shadow revert aborted: ${unsafeCurrent.length} currently capped path(s) overlap the target tree`,
    );
    return { problem: 'capped-overlap' };
  }
  // Paths skipped when the target was captured remain out of scope even if
  // they are small now; omitting them from the seed prevents read-tree from
  // deleting them merely because they are absent from the checkpoint tree.
  const targetSkipped = await readSkippedManifest(cwd, workflowId, seq);
  if (!targetSkipped) {
    console.error('[arco] gitSnapshots shadow revert aborted: skipped-path manifest is unreadable');
    return { problem: 'failed' };
  }
  const sortedTargetPaths = [...targetPaths].sort();
  const legacyFolders = new Set<string>();
  const seedFiles = walk.files.filter(file => {
    if (targetSkipped.paths.some(skipped => pathsOverlap(file, skipped))) return false;
    if (targetSkipped.nestedRepositories === undefined && file.includes('/')) {
      const prefix = file.slice(0, file.lastIndexOf('/') + 1);
      if (!capturedDirectory(sortedTargetPaths, prefix)) { legacyFolders.add(prefix.slice(0, -1)); return false; }
    }
    return true;
  });
  if ([...legacyFolders].some(folder => targetPaths.some(file => pathsOverlap(folder, file)))) {
    return { problem: 'legacy-overlap', limitation: `Unrecorded folders overlap this checkpoint: ${namedScope([...legacyFolders])}.` };
  }
  const limitation = [nestedScopeNotice([...(targetSkipped.nestedRepositories ?? []), ...(walk.skippedNestedPaths ?? [])]),
    legacyFolders.size ? `Older checkpoint left unrecorded folders unchanged: ${namedScope([...legacyFolders])}.` : ''].filter(Boolean).join(' ');
  const index = scratchIndex(cwd, workflowId, seq);
  await fs.rm(index, { force: true }).catch(() => {});
  const quarantine = await openQuarantine(cwd, gitDir);
  if (!quarantine) return { problem: 'failed' };
  if (!(await stagePathspecs(cwd, gitDir, index, seedFiles, quarantine.env))) {
    await releasePrepared({ index, quarantine: quarantine.dir });
    return { problem: 'failed' };
  }
  return { gitDir, workTree: ['--work-tree', cwd], ref, tree, env: { GIT_INDEX_FILE: index, ...quarantine.env }, index, quarantine: quarantine.dir, ...(limitation ? { limitation } : {}) };
}

async function prepareRestore(cwd: string, workflowId: string, seq: number): Promise<PrepareOutcome> {
  const { isRepo, gitDir } = await isGitRepo(cwd);
  return isRepo && gitDir ? prepareGitRestore(cwd, gitDir, workflowId, seq) : prepareShadowRestore(cwd, workflowId, seq);
}

// The live tree a restore would replace, as a tree object (written into the
// operation's quarantine and discarded with it).
async function liveTree(cwd: string, p: PreparedRestore): Promise<string | null> {
  const out = await runGit(cwd, ['--git-dir', p.gitDir, 'write-tree'], p.env);
  return out.code === 0 && out.stdout.trim() ? out.stdout.trim() : null;
}

async function countRestoreChanges(cwd: string, p: PreparedRestore): Promise<CheckpointRestoreChanges | null> {
  const live = await liveTree(cwd, p);
  if (!live) return null;
  const diff = await runGit(cwd, ['--git-dir', p.gitDir, 'diff-tree', '-r', '-z', '--no-renames', '--name-status', live, p.tree], p.env);
  if (diff.code !== 0) return null;
  const parts = diff.stdout.split('\0');
  const changes: CheckpointRestoreChanges = { changed: 0, removed: 0, restored: 0, unchanged: 0, paths: [], pathsTruncated: false };
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const status = parts[i], file = parts[i + 1];
    if (!status || !file) continue;
    // live -> target: D = only live has it (created later, removed by the
    // restore); A = only the checkpoint has it (written back); else changed.
    const change = status === 'D' ? 'removed' : status === 'A' ? 'restored' : 'changed';
    changes[change] += 1;
    if (changes.paths.length < CHECKPOINT_CHANGE_PATHS_MAX) changes.paths.push({ path: file, change });
    else changes.pathsTruncated = true;
  }
  const targetFiles = await countTreeFiles(cwd, p.gitDir, p.tree);
  changes.unchanged = Math.max(0, targetFiles - changes.changed - changes.restored);
  return changes;
}

const PREVIEW_PROBLEMS: Record<Exclude<PrepareOutcome, PreparedRestore>['problem'], string> = {
  missing: 'This checkpoint is no longer stored (older checkpoints are pruned).',
  legacy: 'This older checkpoint cannot be previewed. REVERT still restores its files but does not remove files created after it.',
  failed: 'The working tree could not be read for a comparison.',
  'too-large': `${CHECKPOINT_SKIP_NOTICE} No files were changed.`,
  'nested-overlap': 'A nested repository overlaps this checkpoint. Those files are not included, so nothing was changed.',
  'legacy-overlap': 'An unrecorded folder overlaps this older checkpoint. Nothing was changed.',
  'capped-overlap': 'A file now over the per-file checkpoint size limit is part of this checkpoint, so a revert would be refused.',
  'provider-overlap': 'This checkpoint contains Arco state or provider account or conversation state, so a revert would be refused.',
};

/** What REVERT TO HERE would change, without changing anything. */
export async function previewCheckpointRevert(args: RevertCheckpointArgs): Promise<CheckpointRevertPreview> {
  const { cwd, workflowId, seq } = args;
  validateWfid(workflowId);
  if (!cwd || !Number.isSafeInteger(seq) || seq < 0) return { ok: false, error: 'Unknown checkpoint.' };
  const p = await prepareRestore(cwd, workflowId, seq);
  if ('problem' in p) return { ok: false, error: [PREVIEW_PROBLEMS[p.problem], p.limitation].filter(Boolean).join(' ') };
  try {
    const changes = await countRestoreChanges(cwd, p);
    return changes ? { ok: true, changes, ...(p.limitation ? { limitation: p.limitation } : {}) } : { ok: false, error: PREVIEW_PROBLEMS.failed };
  } finally {
    await releasePrepared(p);
  }
}

/**
 * Unified diff from a checkpoint to the files a restore of it covers now
 * (VIEW DIFF VS NOW). Works the same in Git and non-Git folders: untracked
 * files count as present and ignored files and .arco are left out, exactly as
 * in the restore.
 */
export async function diffCheckpointToNow(cwd: string, workflowId: string, seq: number): Promise<{ patch: string } | { problem: string }> {
  validateWfid(workflowId);
  const p = await prepareRestore(cwd, workflowId, seq);
  if ('problem' in p) return { problem: p.problem };
  try {
    const live = await liveTree(cwd, p);
    if (!live) return { problem: 'failed' };
    const diff = await runGit(cwd, ['--git-dir', p.gitDir, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', p.tree, live], p.env);
    return diff.code === 0 ? { patch: diff.stdout } : { problem: 'failed' };
  } finally {
    await releasePrepared(p);
  }
}

async function revertPrepared(cwd: string, p: PreparedRestore): Promise<RevertResult | null> {
  try {
    const changes = await countRestoreChanges(cwd, p);
    // The load-bearing call: update the working tree to match the checkpoint
    // tree, removing tracked-in-scratch-index files that the target tree lacks.
    // `-u` writes files out; `--reset` permits overwriting/removing local
    // changes (this IS a destructive revert — the handler already took the
    // safety snapshot). Operates against the scratch index only.
    const restore = await runGit(cwd, ['--git-dir', p.gitDir, ...p.workTree, 'read-tree', '-u', '--reset', p.tree], p.env);
    if (restore.code !== 0) {
      console.error(`[arco] gitSnapshots revert read-tree -u --reset failed: ${restore.stderr.trim()}`);
      return null;
    }
    const fileCount = await countTreeFiles(cwd, p.gitDir, p.tree);
    return { fileCount, backend: 'git', restoredFrom: p.ref, ...(changes ? { changes } : {}), ...(p.limitation ? { limitation: p.limitation } : {}) };
  } finally {
    await releasePrepared(p);
  }
}

// Legacy reader: pre-2026-08-19 non-git checkpoints are tar archives in the
// same store. Kept so old checkpoint markers on the HISTORY timeline stay
// revertible; nothing creates new tars.
async function revertTarCheckpoint(
  cwd: string,
  workflowId: string,
  seq: number,
): Promise<RevertResult | null> {
  if ((await providerHomePaths(cwd)).length) return null;
  const root = checkpointStoreRoot(cwd);
  const tarName = `${workflowId}.${seq}.tar`;
  const tarPath = path.join(root, tarName);
  try {
    await fs.access(tarPath);
  } catch {
    console.error(`[arco] gitSnapshots revert: tar checkpoint ${tarName} not found (pruned?)`);
    return null;
  }

  // Faithfulness on the tar path: we can OVERWRITE the working tree with the
  // archived contents, but reliably DELETING files created after the snapshot
  // is not feasible from a plain tar without a tracked manifest of "what
  // existed then" vs "what exists now" — and the non-git cwd has no index to
  // diff against. A checked staging tree restores files additively and surfaces the
  // limitation to the operator. The safety snapshot (taken by the handler
  // before this runs) still makes the action reversible, so the operator can
  // undo if the residual files matter.
  const fileCount = await restoreLegacyTar(tarPath, cwd);

  return {
    fileCount,
    backend: 'tar',
    restoredFrom: tarName,
    limitation: 'tar fallback overwrites/restores archived files but does not delete files created after the checkpoint',
  };
}

// Restore the working tree to a checkpoint. Returns null if the checkpoint
// could not be found (pruned) or the restore failed — the caller treats null
// as "revert failed, do not emit success". The caller MUST take a safety
// snapshot first (see RevertResult doc).
export async function revertToCheckpoint(args: RevertCheckpointArgs): Promise<RevertResult | null> {
  const { cwd, workflowId, seq } = args;
  if (!cwd) return null;
  validateWfid(workflowId);
  if (!Number.isFinite(seq) || seq < 0) {
    throw new Error(`gitSnapshots: invalid revert seq "${seq}"`);
  }

  try {
    const p = await prepareRestore(cwd, workflowId, seq);
    if ('problem' in p) return p.problem === 'legacy' ? await revertTarCheckpoint(cwd, workflowId, seq) : null;
    return await revertPrepared(cwd, p);
  } catch (err) {
    console.error(`[arco] [${workflowId.slice(0, 8)}] revertToCheckpoint failed:`, err);
    return null;
  }
}
