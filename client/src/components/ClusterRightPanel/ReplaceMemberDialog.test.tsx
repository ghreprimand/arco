import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import React, { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

// The window exists before react-dom loads, so typed input reaches onChange.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, React, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const { createRoot } = await import('react-dom/client');
const { ReplaceMemberDialog } = await import('./ReplaceMemberDialog.js');
const { useAppStore } = await import('../../stores/appStore.js');
const before = useAppStore.getState();
after(() => {
  useAppStore.setState(before, true);
  useAppStore.persist.clearStorage();
  for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
  clearInterval((dom.window as any).__ARCO_TRIM_MEMORY_TIMER__);
  dom.window.close();
});

test('REPLACE lists OpenRouter, starts from the saved request options and sends a value typed just before the click', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ models: [], pinned: [], exists: false }));
  const sent: any[] = [];
  const doc = dom.window.document;
  const root = createRoot(doc.body);
  const field = (label: string) => doc.querySelector(`input[aria-label="OpenRouter ${label}"]`) as HTMLInputElement;
  try {
    // The member's settings arrive after the dialog is open.
    useAppStore.setState({ jobs: {}, wsSendRaw: (msg: unknown) => { sent.push(msg); }, authStatus: {} as never, isProviderEnabled: () => true } as never);
    const member = { workflowId: 'old', role: 'Writer', accessMode: 'standard' };
    const cluster = { clusterId: 'cluster', members: [member], autoCompaction: null };
    await act(async () => root.render(createElement(ReplaceMemberDialog, { cluster: cluster as never, member: member as never, onClose() {} })));
    await act(async () => useAppStore.setState({ jobs: { old: { id: 'old', messages: [], reviews: [], handoffs: [], config: { name: 'aion', primaryProvider: 'openrouter', primaryModel: 'vendor/writer', primaryEffort: 'medium',
      openrouterParams: { temperature: 0.8, min_p: 0.1, repetition_penalty: 1.1, frequency_penalty: 0.2 } } } } } as never));

    const provider = doc.querySelector('select[data-help="cluster.replace.provider"]') as HTMLSelectElement;
    assert.equal(provider.value, 'openrouter');
    assert.ok([...provider.options].some((option) => option.value === 'openrouter'));
    assert.deepEqual(['Temperature', 'Min P', 'Repetition penalty', 'Frequency penalty'].map((label) => field(label).value), ['0.8', '0.1', '1.1', '0.2']);
    // Turning Text-only on turns Lean context on; after that each changes alone.
    const box = (label: string) => doc.querySelector(`input[aria-label="OpenRouter ${label}"]`) as HTMLInputElement;
    assert.deepEqual([box('Text-only').checked, box('Lean context').checked], [false, false]);
    await act(async () => box('Text-only').click());
    assert.deepEqual([box('Text-only').checked, box('Lean context').checked], [true, true]);
    await act(async () => box('Lean context').click());
    assert.deepEqual([box('Text-only').checked, box('Lean context').checked], [true, false]);
    await act(async () => box('Text-only').click());
    await act(async () => box('Lean context').click());
    assert.deepEqual([box('Text-only').checked, box('Lean context').checked], [false, true]);
    await act(async () => box('Text-only').click());

    // Typed, not blurred, then submitted. A half-typed number stays as typed.
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
    for (const value of ['1', '1.', '1.2']) {
      await act(async () => { const input = field('Temperature'); setValue.call(input, value); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
      assert.equal(field('Temperature').value, value);
    }
    const submit = [...doc.querySelectorAll('button')].find((button) => /^REPLACE/.test(button.textContent ?? ''))!;
    // The scratch check finds nothing to keep and continues by itself.
    await act(async () => { submit.click(); await new Promise((resolve) => setTimeout(resolve, 50)); });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, 'cluster_member_replace');
    assert.deepEqual(sent[0].openrouterParams, { temperature: 1.2, min_p: 0.1, repetition_penalty: 1.1, frequency_penalty: 0.2, disableTools: true, leanContext: true });
  } finally {
    await act(async () => root.unmount());
  }
});

test('REPLACE lists ALLMODELS, takes a model name with no author part and sends the member options', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ models: [], pinned: [], exists: false }));
  const sent: any[] = [];
  const doc = dom.window.document;
  const root = createRoot(doc.body);
  const field = (label: string) => doc.querySelector(`input[aria-label="ALLMODELS ${label}"]`) as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
  const type = (input: HTMLInputElement, value: string) => act(async () => { setValue.call(input, value); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
  try {
    useAppStore.setState({ wsSendRaw: (msg: unknown) => { sent.push(msg); }, authStatus: {} as never, isProviderEnabled: () => true, jobs: { old: { id: 'old', messages: [], reviews: [], handoffs: [], config: {
      name: 'writer', primaryProvider: 'allmodels', primaryModel: 'plain-model', primaryEffort: 'medium', openrouterParams: { temperature: 0.8, disableTools: true, leanContext: true } } } } } as never);
    const member = { workflowId: 'old', role: 'Writer', accessMode: 'standard' };
    const cluster = { clusterId: 'cluster', members: [member], autoCompaction: null };
    await act(async () => root.render(createElement(ReplaceMemberDialog, { cluster: cluster as never, member: member as never, onClose() {} })));

    const provider = doc.querySelector('select[data-help="cluster.replace.provider"]') as HTMLSelectElement;
    assert.equal(provider.value, 'allmodels');
    assert.equal(doc.querySelector('input[aria-label="OpenRouter Temperature"]'), null, 'the fields are named for the provider');
    assert.deepEqual(['Temperature', 'Min P'].map((label) => field(label).value), ['0.8', '']);
    assert.deepEqual(['Text-only', 'Lean context'].map((label) => field(label).checked), [true, true]);
    // Any name without spaces is a model; nothing checks it against a list.
    const model = field('model');
    assert.equal(model.value, 'plain-model');
    assert.equal(model.getAttribute('aria-invalid'), 'false');
    await type(model, 'other-model.v2');
    await act(async () => model.dispatchEvent(new dom.window.Event('focusout', { bubbles: true })));
    await type(field('Min P'), '0.05');
    const submit = [...doc.querySelectorAll('button')].find((button) => /^REPLACE/.test(button.textContent ?? ''))!;
    await act(async () => { submit.click(); await new Promise((resolve) => setTimeout(resolve, 50)); });
    assert.equal(sent.length, 1);
    // The provider is unchanged, so only the new model is sent.
    assert.deepEqual([sent[0].type, 'provider' in sent[0], sent[0].model], ['cluster_member_replace', false, 'other-model.v2']);
    assert.deepEqual(sent[0].openrouterParams, { temperature: 0.8, min_p: 0.05, disableTools: true, leanContext: true });
  } finally {
    await act(async () => root.unmount());
  }
});
