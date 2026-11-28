import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCheckpoint, revertToCheckpoint } from './gitSnapshots.js';

// Git-backed checkpoints must not grow the project's object store when a
// capture fails part-way, and must not hash large inputs at all. Before this,
// an interrupted `add -A` left its objects (or temporary packs, for files over
// Git's big-file threshold) in the project on every turn.

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function listTree(dir: string, root = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await listTree(full, root));
    else out.push(relative(root, full));
  }
  return out.sort();
}

async function fixture<T>(fn: (cwd: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'arco-checkpoint-objects-'));
  const prior = { home: process.env.ARCO_HOME, cap: process.env.ARCO_CHECKPOINT_FILE_CAP_BYTES, total: process.env.ARCO_CHECKPOINT_TOTAL_CAP_BYTES };
  process.env.ARCO_HOME = join(root, 'state');
  process.env.ARCO_CHECKPOINT_FILE_CAP_BYTES = '1024';
  const cwd = join(root, 'project');
  await mkdir(cwd);
  git(cwd, 'init', '--quiet');
  await writeFile(join(cwd, 'tracked.bin'), 'T'.repeat(4096));
  await writeFile(join(cwd, 'notes.txt'), 'committed\n');
  git(cwd, 'add', '-A');
  git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'base');
  try { return await fn(cwd); }
  finally {
    for (const [key, value] of [['ARCO_HOME', prior.home], ['ARCO_CHECKPOINT_FILE_CAP_BYTES', prior.cap], ['ARCO_CHECKPOINT_TOTAL_CAP_BYTES', prior.total]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
}

test('an interrupted Git-backed capture leaves the object store exactly as it was', () => fixture(async (cwd) => {
  // A required clean filter that fails stops `add -A` after it has already
  // hashed a.txt, which is the partial write an interruption leaves behind.
  git(cwd, 'config', 'filter.boom.clean', 'false');
  git(cwd, 'config', 'filter.boom.required', 'true');
  await writeFile(join(cwd, '.gitattributes'), 'fail.txt filter=boom\n');
  await writeFile(join(cwd, 'a.txt'), 'written before the failure\n');
  await writeFile(join(cwd, 'fail.txt'), 'the filter refuses this file\n');
  const objects = join(cwd, '.git', 'objects');
  const before = await listTree(objects);

  assert.equal(await createCheckpoint({ cwd, workflowId: 'fixture', seq: 1 }), null);

  assert.deepEqual(await listTree(objects), before);
  assert.equal(git(cwd, 'for-each-ref', 'refs/arco/'), '');
}));

test('large inputs are left out unhashed, recorded, and preserved by undo', () => fixture(async (cwd) => {
  const userIndex = git(cwd, 'ls-files', '--stage');
  await writeFile(join(cwd, 'big.bin'), 'B'.repeat(4096));
  await writeFile(join(cwd, 'notes.txt'), 'before the turn\n');

  const cp = await createCheckpoint({ cwd, workflowId: 'fixture', seq: 1 });
  assert.ok(cp);
  // Only the new large file is out of scope; the unchanged committed one stays.
  assert.equal(cp.skippedLargeFiles, 1);
  assert.deepEqual(git(cwd, 'ls-tree', '-r', '--name-only', cp.ref).split('\n'), ['notes.txt', 'tracked.bin']);
  assert.throws(() => git(cwd, 'cat-file', '-e', git(cwd, 'hash-object', 'big.bin')));
  // The ref's objects reached the real store and no quarantine remains.
  assert.equal(git(cwd, 'cat-file', '-t', `${cp.ref}:notes.txt`), 'blob');
  assert.deepEqual((await readdir(join(cwd, '.git', 'objects'))).filter((name) => name.startsWith('arco-incoming-')), []);
  assert.equal(git(cwd, 'ls-files', '--stage'), userIndex);

  await writeFile(join(cwd, 'notes.txt'), 'after the turn\n');
  await writeFile(join(cwd, 'big.bin'), 'C'.repeat(2048));
  assert.ok(await revertToCheckpoint({ cwd, workflowId: 'fixture', seq: 1 }));
  assert.equal(await readFile(join(cwd, 'notes.txt'), 'utf8'), 'before the turn\n');
  assert.equal(await readFile(join(cwd, 'big.bin'), 'utf8'), 'C'.repeat(2048));
  assert.equal(await readFile(join(cwd, 'tracked.bin'), 'utf8'), 'T'.repeat(4096));
}));

test('a cancelled capture stops, keeps the store unchanged and publishes no ref', () => fixture(async (cwd) => {
  // A slow clean filter holds `add -A` well past the cancellation.
  git(cwd, 'config', 'filter.slow.clean', 'sleep 5; cat');
  await writeFile(join(cwd, '.gitattributes'), 'slow.txt filter=slow\n');
  await writeFile(join(cwd, 'a.txt'), 'written before the cancellation\n');
  await writeFile(join(cwd, 'slow.txt'), 'held by the filter\n');
  const objects = join(cwd, '.git', 'objects');
  const before = await listTree(objects);
  const cancel = new AbortController();
  setTimeout(() => cancel.abort(), 300);
  const started = Date.now();

  assert.equal(await createCheckpoint({ cwd, workflowId: 'fixture', seq: 1, signal: cancel.signal }), null);

  assert.ok(Date.now() - started < 4000);
  assert.deepEqual(await listTree(objects), before);
  assert.equal(git(cwd, 'for-each-ref', 'refs/arco/'), '');
}));

test('new and changed bytes count against the total cap, unchanged committed data does not', () => fixture(async (cwd) => {
  process.env.ARCO_CHECKPOINT_TOTAL_CAP_BYTES = '1500';
  // tracked.bin (4096 bytes) is unchanged and stays covered without counting.
  const ok = await createCheckpoint({ cwd, workflowId: 'fixture', seq: 1 });
  assert.ok(ok);
  assert.deepEqual(git(cwd, 'ls-tree', '-r', '--name-only', ok.ref).split('\n'), ['notes.txt', 'tracked.bin']);
  await writeFile(join(cwd, 'notes.txt'), 'n'.repeat(900));
  await writeFile(join(cwd, 'added.txt'), 'a'.repeat(900));
  const notices: string[] = [];
  assert.equal(await createCheckpoint({ cwd, workflowId: 'fixture', seq: 2, onSkipped: (m) => notices.push(m) }), null);
  assert.equal(notices.length, 1);
}));

test('a workflow folder below a configured work tree captures and restores', async () => {
  // With core.worktree above the workflow folder, Git adds the folder as an
  // invocation prefix; seeding the restore must still succeed.
  const root = await mkdtemp(join(tmpdir(), 'arco-checkpoint-subdir-'));
  const prior = process.env.ARCO_HOME;
  process.env.ARCO_HOME = join(root, 'state');
  try {
    const repo = join(root, 'repo');
    const cwd = join(repo, 'sub');
    await mkdir(cwd, { recursive: true });
    git(root, 'init', '--quiet', repo);
    await writeFile(join(cwd, 'a.txt'), 'committed\n');
    git(repo, 'add', '-A');
    git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'base');
    git(repo, 'config', 'core.worktree', repo);
    await writeFile(join(cwd, 'a.txt'), 'before the turn\n');
    assert.ok(await createCheckpoint({ cwd, workflowId: 'fixture', seq: 1 }));
    await writeFile(join(cwd, 'a.txt'), 'after the turn\n');
    assert.ok(await revertToCheckpoint({ cwd, workflowId: 'fixture', seq: 1 }));
    assert.equal(await readFile(join(cwd, 'a.txt'), 'utf8'), 'before the turn\n');
  } finally {
    if (prior === undefined) delete process.env.ARCO_HOME; else process.env.ARCO_HOME = prior;
    await rm(root, { recursive: true, force: true });
  }
});

test('a tracked file replaced by a folder publishes only measured content', () => fixture(async (cwd) => {
  // notes.txt is tracked; it becomes a folder holding one small and one
  // oversized file. Only the small file may reach the object store.
  await rm(join(cwd, 'notes.txt'));
  await mkdir(join(cwd, 'notes.txt'));
  await writeFile(join(cwd, 'notes.txt', 'small.txt'), 'small\n');
  await writeFile(join(cwd, 'notes.txt', 'big.bin'), 'G'.repeat(4096));
  const big = git(cwd, 'hash-object', 'notes.txt/big.bin');
  const objects = join(cwd, '.git', 'objects');
  const before = new Set(await listTree(objects));

  const cp = await createCheckpoint({ cwd, workflowId: 'fixture', seq: 1 });
  assert.ok(cp);
  assert.equal(cp.skippedLargeFiles, 1);
  assert.deepEqual(git(cwd, 'ls-tree', '-r', '--name-only', cp.ref).split('\n'), ['notes.txt/small.txt', 'tracked.bin']);
  assert.throws(() => git(cwd, 'cat-file', '-e', big));
  // Every object the capture added is reachable from its checkpoint.
  const reachable = new Set(git(cwd, 'rev-list', '--objects', cp.ref).split('\n').map((line) => line.split(' ')[0]));
  const added = (await listTree(objects)).filter((file) => !before.has(file));
  assert.ok(added.length > 0);
  for (const file of added) assert.ok(reachable.has(file.replace(/[\\/]/, '')), file);
}));
