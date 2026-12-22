import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { buttonNamed, storagePage } from './storageTestDom';

test('STORAGE opens the project it was launched from, shows what scratch holds and warns about a Git repository', async () => {
  const page = storagePage('http://localhost/?app=explorer&lens=storage&cwd=%2Fprojects%2Falpha');
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  const conversation = {
    id: 'aaaaaaaa-1111', name: 'Builder', open: false, busy: false, lastActive: 0, eventBytes: 1024, artifactBytes: 0, handoffBytes: 0, checkpointBytes: 0,
    scratchBytes: 3 * 1024 ** 3, scratchEntries: [{ name: 'clone', bytes: 2 * 1024 ** 3, dir: true }, { name: 'dump.bin', bytes: 1024 ** 3, dir: false }], scratchEntryCount: 5, scratchHasGit: true,
    keep: { readable: true, whole: false, items: 0 },
  };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === 'POST') { posts.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({ ok: true, removedBytes: 3 * 1024 ** 3, removedFiles: 9, keptItems: 0 }); }
    if (url.includes('/api/storage/policy')) return Response.json({ autoArchiveClosedDays: null, budgetGiB: 100, budgetNotice: true, scratchWarningGiB: 1 });
    if (url.includes('scope=all')) return Response.json({
      measuredAt: Date.now(), totalBytes: 10, home: { stateBytes: 1, buckets: {}, biggest: null }, budget: { enabled: true, limitBytes: 100, over: false },
      projects: ['/projects/alpha', '/projects/beta'].map((p) => ({ path: p, kind: 'project', stateBytes: 5, buckets: { scratch: 4 }, biggest: null, conversations: 1, openConversations: 0, archives: [], errors: 0 })),
    });
    assert.match(url, /path=%2Fprojects%2Falpha/, 'only the launching project is opened');
    return Response.json({ measuredAt: Date.now(), workflows: [conversation, { ...conversation, id: 'bbbbbbbb-2222', name: 'Reviewer', open: true, scratchBytes: 0, scratchEntries: undefined, scratchHasGit: false }], archives: [] });
  };
  const { createRoot } = await import('react-dom/client');
  const { StorageLens } = await import('./StorageLens');
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(<StorageLens focusTick={0} initialProject="/projects/alpha/" />));
    await act(async () => {});
    const text = document.body.textContent!;
    assert.match(text, /Builder.*3\.0 GiB total, 3\.0 GiB scratch - Closed \(idle\)/);
    assert.match(text, /Reviewer.*1\.0 KiB total - Open/);
    assert.match(text, /Inspect scratch \(5 items\)/);
    assert.match(text, /clone\/: 2\.0 GiB/);
    assert.match(text, /dump\.bin: 1\.0 GiB/);
    assert.match(text, /and 3 smaller items/);
    assert.match(text, /Scratch holds a Git repository or worktree/);
    assert.match(text, /removes only the files in that conversation's scratch folder/);
    await act(async () => buttonNamed('EMPTY SCRATCH of Builder').click());
    assert.match(page.confirms[0], /Git repository or worktree/);
    assert.match(page.confirms[0], /Project files, artifacts, plans, conversation history and KEEP items stay/);
    assert.deepEqual(posts, [{ url: '/api/storage/empty-scratch', body: { path: '/projects/alpha', workflowId: 'aaaaaaaa-1111', confirm: true } }]);
  } finally { await act(async () => root.unmount()); page.restore(); }
});

test('EMPTY CLOSED SCRATCH sits on a project with closed scratch to empty and refreshes its conversations', async () => {
  const page = storagePage('http://localhost/?app=explorer&lens=storage&cwd=%2Fprojects%2Falpha');
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  const reports: string[] = [];
  const summary = (eligible: number) => ({ eligible, eligibleBytes: eligible * 1024 ** 2, skippedOpen: 1, skippedKept: 0, skippedGit: 2, skippedGitBytes: 5 * 1024 ** 2 });
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === 'POST') { posts.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({ ok: true, emptiedWorkflows: 3, removed: 12, kept: 1, freedBytes: 3 * 1024 ** 2, skippedOpen: 1, skippedKept: 0, skippedGit: 2, skippedGitBytes: 5 * 1024 ** 2, failed: 0, failures: [] }); }
    if (url.includes('/api/storage/policy')) return Response.json({ autoArchiveClosedDays: null, budgetGiB: 100, budgetNotice: true, scratchWarningGiB: 1 });
    if (url.includes('scope=all')) return Response.json({
      measuredAt: Date.now(), totalBytes: 10, home: { stateBytes: 1, buckets: {}, biggest: null }, budget: { enabled: true, limitBytes: 100, over: false },
      projects: [['/projects/alpha', 3], ['/projects/beta', 0]].map(([p, n]) => ({ path: p, kind: 'project', stateBytes: 5, buckets: { scratch: 4 }, biggest: null, conversations: 1, openConversations: 0, archives: [], errors: 0, closedScratch: summary(n as number) })),
    });
    reports.push(url);
    return Response.json({ measuredAt: Date.now(), workflows: [], archives: [] });
  };
  const { createRoot } = await import('react-dom/client');
  const { StorageLens } = await import('./StorageLens');
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(<StorageLens focusTick={0} initialProject="/projects/alpha" />));
    await act(async () => {});
    assert.equal(document.querySelector('[aria-label="EMPTY CLOSED SCRATCH in beta"]'), null);
    await act(async () => buttonNamed('EMPTY CLOSED SCRATCH in alpha').click());
    await act(async () => {});
    assert.match(page.confirms[0], /3 closed conversations in alpha \(3\.0 MiB\)/);
    assert.match(page.confirms[0], /2 conversations with a Git repository or worktree in scratch \(5\.0 MiB\) are skipped; inspect them and use EMPTY SCRATCH on each/);
    assert.deepEqual(posts, [{ url: '/api/storage/empty-closed-scratch', body: { path: '/projects/alpha', confirm: true } }]);
    assert.match(document.body.textContent!, /Emptied scratch of 3 closed conversations in alpha: 3\.0 MiB freed, 1 kept item stays\. Skipped: 1 open or working, 2 holding Git \(5\.0 MiB\)\./);
    assert.equal(document.querySelector('[aria-label="EMPTY CLOSED SCRATCH in alpha"]'), null);
    assert.match(reports.at(-1)!, /path=%2Fprojects%2Falpha&refresh=1/);
  } finally { await act(async () => root.unmount()); page.restore(); }
});
