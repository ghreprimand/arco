import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { buttonNamed, storagePage } from '../explorer/storageTestDom';

test('the workbench shows the over-budget notice with OPEN STORAGE, and DISMISS hides it', async () => {
  const page = storagePage();
  let budget: Record<string, unknown> = { enabled: true, limitBytes: 100 * 1024 ** 3, totalBytes: null, measuredAt: null, over: false };
  const requested: string[] = [];
  globalThis.fetch = async (input) => { requested.push(String(input)); return Response.json(budget); };
  const { createRoot } = await import('react-dom/client');
  const { StorageBudgetNotice } = await import('./StorageBudgetNotice');
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(<StorageBudgetNotice />));
    assert.equal(document.body.textContent, '', 'nothing is shown before a measurement or under the budget');
    budget = { enabled: true, limitBytes: 100 * 1024 ** 3, totalBytes: 150 * 1024 ** 3, measuredAt: 1, over: true };
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    await act(async () => {});
    assert.match(document.body.textContent!, /Arco's storage \(150\.0 GiB\) is over the disk budget of 100\.0 GiB\./);
    assert.deepEqual([...new Set(requested)], ['/api/storage/budget'], 'only the stored measurement is read');
    await act(async () => buttonNamed('OPEN STORAGE').click());
    assert.deepEqual(page.opened, ['/?app=explorer&lens=storage']);
    await act(async () => buttonNamed('Dismiss the disk budget notice for 24 hours').click());
    assert.equal(document.body.textContent, '');
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    await act(async () => {});
    assert.equal(document.body.textContent, '', 'the notice stays hidden after it is dismissed');
  } finally { await act(async () => root.unmount()); page.restore(); }
});
