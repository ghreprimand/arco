import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { registerHooks } from 'node:module';
import { buttonNamed, storagePage } from '../../explorer/storageTestDom';

// The tab reaches a stylesheet through the file viewer; a test needs none of it.
const styles = registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: 'export default {};', shortCircuit: true } : next(url, context); } });
const { ProjectUsageTab } = await import('./UsageTab');
const { useAppStore } = await import('../../stores/appStore');
styles.deregister();

const usage = (cursorConversations: number) => ({ days: [], perProvider: {}, grandTotals: { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, turns: 0, promptTokens: 0, cacheHitRatio: 0 }, from: null, to: null, workflowsScanned: 2, turnsAggregated: 0, cursorConversations });

test('the account-wide Cursor card appears only in a project where Cursor ran', async () => {
  const page = storagePage();
  let cursorConversations = 0;
  globalThis.fetch = async () => Response.json(usage(cursorConversations));
  const { createRoot } = await import('react-dom/client');
  const before = useAppStore.getState();
  const storage = useAppStore.persist.getOptions().storage;
  useAppStore.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } });
  useAppStore.setState({ authStatus: { cursor: { loggedIn: true } } as never, cursorUsage: { available: true, totalTokens: 5, eventCount: 1 } as never });
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(<ProjectUsageTab cwd="/projects/claude-only" />));
    await act(async () => {});
    assert.doesNotMatch(document.body.textContent!, /CURSOR/);
    assert.match(document.body.textContent!, /No token-usage turns recorded under this project yet/);
    cursorConversations = 1;
    await act(async () => root.render(<ProjectUsageTab cwd="/projects/with-cursor" />));
    await act(async () => {});
    assert.match(document.body.textContent!, /CURSOR.*polled.*not live/);
  } finally { await act(async () => root.unmount()); useAppStore.setState(before, true); useAppStore.persist.setOptions({ storage }); page.restore(); }
});

test('SCRATCH shows the server error, a partial read, EMPTY SCRATCH and OPEN STORAGE', async () => {
  const page = storagePage();
  const posts: Array<Record<string, unknown>> = [];
  let scratch: () => Response = () => Response.json({ error: 'The conversation storage is unavailable.' }, { status: 404 });
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === 'POST') { posts.push({ url, ...JSON.parse(String(init.body)) }); scratch = () => Response.json({ exists: false, bytes: 0, measuredAt: 2, keptItems: 1, busy: false, errors: 0 }); return Response.json({ ok: true, removedBytes: 2048, removedFiles: 3, keptItems: 1 }); }
    if (url.includes('/api/storage/scratch')) return scratch();
    if (url.includes('/api/storage/policy')) return Response.json({ scratchWarningGiB: 1 });
    return Response.json(usage(0));
  };
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(<ProjectUsageTab cwd="/projects/alpha" workflowId="wf-1" />));
    await act(async () => buttonNamed('MEASURE SCRATCH').click());
    await act(async () => {});
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /The conversation storage is unavailable\./);
    scratch = () => Response.json({ exists: true, bytes: 2048, measuredAt: 1, keptItems: 1, busy: false, errors: 2, hasGit: true });
    await act(async () => buttonNamed('MEASURE SCRATCH').click());
    await act(async () => {});
    assert.match(document.body.textContent!, /2\.0 KiB; measured .*2 read errors; total may be incomplete\./);
    assert.equal(document.querySelector('[role="alert"]'), null);
    await act(async () => buttonNamed('EMPTY SCRATCH').click());
    await act(async () => {});
    assert.match(page.confirms[0], /Git repository or worktree/);
    assert.deepEqual(posts, [{ url: '/api/storage/empty-scratch', workflowId: 'wf-1', confirm: true }]);
    assert.match(document.body.textContent!, /Emptied scratch of "this conversation" \(2\.0 KiB\); 1 kept item stays\./);
    assert.match(document.body.textContent!, /0 B; measured/);
    await act(async () => buttonNamed('OPEN STORAGE').click());
    assert.deepEqual(page.opened, ['/?app=explorer&lens=storage&cwd=%2Fprojects%2Falpha']);
  } finally { await act(async () => root.unmount()); page.restore(); }
});
