import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

// A folder opened in a tab without being a saved project, beside one saved
// project and one folder Arco has no conversation in.
const sandbox = realpathSync(mkdtempSync(path.join(tmpdir(), 'arco-storage-http-')));
const home = path.join(sandbox, 'home'), saved = path.join(sandbox, 'saved'), adhoc = path.join(sandbox, 'adhoc'), stranger = path.join(sandbox, 'stranger');
const live = '11111111-2222-4333-8444-555555555555', closed = '22222222-3333-4444-8555-666666666666';
for (const folder of [path.join(home, 'test-state'), saved, adhoc, stranger]) mkdirSync(folder, { recursive: true });
process.env.HOME = home; process.env.USERPROFILE = home; process.env.ARCO_HOME = path.join(home, 'test-state');
writeFileSync(path.join(home, 'test-state', 'settings.json'), JSON.stringify({ projects: [saved] }));
const scratchOf = (project: string, id: string) => path.join(project, '.arco', 'workflows', id, 'scratch');
function fill(project: string, id: string, files: Record<string, number>): void {
  for (const [rel, size] of Object.entries(files)) {
    const file = path.join(scratchOf(project, id), rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'x'.repeat(size));
  }
}
const { tryHandleStorageRoutes } = await import('./storageRoutes.js');
const { workflows, workflowCwds } = await import('../server/state.js');
const { workspaceOpenWorkflow } = await import('../workspace.js');
const server = createServer((req, res) => {
  void (async () => { if (!await tryHandleStorageRoutes(req, res)) { res.writeHead(404); res.end(); } })();
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); rmSync(sandbox, { recursive: true, force: true }); });
const post = (action: string, body: unknown) => fetch(`${base}/api/storage/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const idle = { busy: false, manager: { snapshotWorkers: () => ({}) }, queue: { steering: [], followUp: [] }, observers: new Set() };
function open(id: string, cwd: string): void {
  workflows.set(id, { ...idle, config: { workingDirectory: cwd } } as never);
  workflowCwds.set(id, cwd);
  workspaceOpenWorkflow(id, { workingDirectory: cwd } as never);
}

test('an open tab in a folder outside the saved projects measures, reports and empties its scratch', async () => {
  fill(adhoc, live, { 'build/out.bin': 40, 'note.txt': 2 });
  open(live, adhoc);
  const measured = await fetch(`${base}/api/storage/scratch?workflowId=${live}`);
  assert.equal(measured.status, 200);
  assert.deepEqual(await measured.json().then((d: { bytes: number; errors: number; exists: boolean }) => [d.bytes, d.errors, d.exists]), [42, 0, true]);
  const report = await fetch(`${base}/api/storage-report?path=${encodeURIComponent(adhoc)}`);
  assert.equal(report.status, 200);
  const row = (await report.json() as { workflows: Array<{ id: string; scratchBytes: number; scratchEntries: Array<{ name: string }> }> }).workflows[0];
  assert.deepEqual([row.id, row.scratchBytes, row.scratchEntries.map((e) => e.name)], [live, 42, ['build', 'note.txt']]);
  // Every project total, and so the budget check, includes the open folder.
  const all = await (await fetch(`${base}/api/storage-report?scope=all&refresh=1`)).json() as { projects: Array<{ path: string; buckets: { scratch?: number } }> };
  assert.equal(all.projects.find((p) => p.path === adhoc)?.buckets.scratch, 42);
  // A folder with no open conversation stays out of reach, as does another tab's folder.
  assert.equal((await fetch(`${base}/api/storage-report?path=${encodeURIComponent(stranger)}`)).status, 403);
  assert.equal((await post('empty-scratch', { path: stranger, workflowId: live, confirm: true })).status, 403);
  assert.equal((await post('empty-scratch', { workflowId: closed, confirm: true })).status, 403);
  assert.equal((await post('empty-scratch', { workflowId: live })).status, 400);
  const emptied = await post('empty-scratch', { workflowId: live, confirm: true });
  assert.equal(emptied.status, 200);
  assert.equal((await emptied.json() as { removedBytes: number }).removedBytes, 42);
  assert.equal(existsSync(path.join(scratchOf(adhoc, live), 'note.txt')), false);
  workflows.set(live, { ...idle, busy: true, config: { workingDirectory: adhoc } } as never);
  fill(adhoc, live, { 'again.txt': 3 });
  assert.equal((await post('empty-scratch', { workflowId: live, confirm: true })).status, 409);
  assert.equal(existsSync(path.join(scratchOf(adhoc, live), 'again.txt')), true);
});

test('scratch with an unreadable folder reports the size it could read and the error count', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'needs POSIX permissions and a non-root user' : false }, async () => {
  fill(saved, closed, { 'readable.bin': 10, 'locked/hidden.bin': 99 });
  open(closed, saved);
  const locked = path.join(scratchOf(saved, closed), 'locked');
  chmodSync(locked, 0o000);
  try {
    const res = await fetch(`${base}/api/storage/scratch?workflowId=${closed}`);
    assert.equal(res.status, 200);
    const data = await res.json() as { bytes: number; errors: number };
    assert.equal(data.bytes, 10);
    assert.equal(data.errors, 1);
  } finally { chmodSync(locked, 0o755); }
});
