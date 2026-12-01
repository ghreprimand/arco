import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { CLUSTER_MEMBER_PROVIDERS } from '@arco/shared';
import { useAppStore } from '../stores/appStore.js';
import { CLUSTER_PROVIDER_REFUSAL, CURSOR_TAB_REFUSAL, LMSTUDIO_TAB_REFUSAL, TabContextMenu } from './TabContextMenu.js';

async function render(jobs: Record<string, { provider: string }>, anchor: string, fresh?: (opts: unknown) => void, pick?: string, steps?: (dom: JSDOM) => Promise<void>): Promise<string> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const previous = new Map(['window', 'document', 'localStorage', 'navigator', 'React', 'IS_REACT_ACT_ENVIRONMENT'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of ['window', 'document', 'localStorage', 'navigator'] as const) Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? dom.window : dom.window[name] });
  Object.defineProperty(globalThis, 'React', { configurable: true, value: React });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const before = useAppStore.getState();
  const storage = useAppStore.persist.getOptions().storage;
  useAppStore.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } });
  try {
    useAppStore.setState({ clusters: {}, jobs: {}, authStatus: { claude: { loggedIn: true }, codex: { loggedIn: true }, ollama: { loggedIn: true, installedModels: ['local-model'] }, llamacpp: { loggedIn: true, installedModels: ['local-model'] }, cursor: { loggedIn: true }, 'antigravity-cli': { loggedIn: true, installedModels: ['gemini-fixture'] } } as never });
    for (const [id, { provider }] of Object.entries(jobs)) {
      useAppStore.getState().createJob(id, { name: `tab ${id}`, workingDirectory: '/fixture/project', skipPermissions: false, primaryProvider: provider as never, primaryModel: 'fixture-model', primaryEffort: 'low' });
    }
    await act(async () => root.render(createElement(TabContextMenu, { anchorJobId: anchor, onClose() {}, onCreateCluster() {}, onAddClusterMember() {}, onCreateClusterWithFreshWorkers(_id, _count, opts) { fresh?.(opts); } })));
    if (steps) await steps(dom);
    else if (fresh) {
      const click = async (label: string) => { const button = [...dom.window.document.querySelectorAll('button')].find(b => b.textContent?.trim() === label); assert.ok(button, label); await act(async () => button.click()); };
      await click('CREATE WITH FRESH'); if (pick) await click(pick); await click('CREATE + 1 FRESH');
    }
    return dom.window.document.body.textContent ?? '';
  } finally {
    await act(async () => root.unmount());
    useAppStore.setState({ jobs: before.jobs, clusters: before.clusters, authStatus: before.authStatus });
    useAppStore.persist.setOptions({ storage });
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    dom.window.close();
  }
}

async function clickIn(dom: JSDOM, scope: Element, label: string): Promise<void> {
  const button = [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
  assert.ok(button, label);
  await act(async () => button.click());
}

test('the menu opens on CREATE WITH FRESH with one worker and sends each worker its own choices', async () => {
  let options: any;
  const text = await render({ a: { provider: 'claude' }, b: { provider: 'claude' } }, 'a', opts => { options = opts; }, undefined, async (dom) => {
    const doc = dom.window.document;
    assert.equal(doc.querySelectorAll('[data-testid^="create-fresh-worker-"]').length, 1);
    assert.match(doc.body.textContent ?? '', /2 members total \(1 anchor \+ 1 fresh\)/);
    assert.ok([...doc.querySelectorAll('button')].some(b => b.textContent?.trim() === 'CREATE WITH EXISTING' && !b.disabled), 'CREATE WITH EXISTING stays selectable');
    await clickIn(dom, doc.body, '2');
    const second = doc.querySelector('[data-testid="create-fresh-worker-2"]')!;
    await clickIn(dom, second, 'GEMINI');
    await clickIn(dom, second, 'HEAVY');
    await clickIn(dom, doc.querySelector('[data-testid="create-fresh-worker-1"]')!, 'DIRECTOR');
    const directorInSecond = [...second.querySelectorAll('button')].find(b => b.textContent?.trim() === 'DIRECTOR');
    assert.equal(directorInSecond?.disabled, true, 'only one worker can be the Director');
    await clickIn(dom, doc.body, 'CREATE + 2 FRESH');
  });
  assert.ok(text.includes('FRESH WORKER 2'));
  assert.equal(options.members.length, 2);
  assert.equal(options.members[0].provider, undefined, 'worker 1 keeps the anchor provider');
  assert.match(options.members[0].role, /Director/i);
  assert.equal(options.members[1].provider, 'antigravity-cli');
  assert.equal(options.members[1].tier, 'heavy');
  assert.equal(options.members[1].role, undefined);
});

test('a choice made just before CREATE is sent, without waiting for a later render', async () => {
  let options: any;
  await render({ a: { provider: 'claude' } }, 'a', opts => { options = opts; }, undefined, async (dom) => {
    const doc = dom.window.document;
    const button = (label: string) => [...doc.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
    // Outside act(), as in a browser: React finishes the first click's render
    // (a microtask), and the next click comes before any later scheduled task.
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: false });
    button('HEAVY').click();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    button('CREATE + 1 FRESH').click();
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  });
  assert.equal(options?.members?.[0]?.tier, 'heavy');
});

test('every provider whose open tab gets the peer tools can seed a cluster from the tab menu', async () => {
  for (const provider of CLUSTER_MEMBER_PROVIDERS.filter((p) => p !== 'cursor')) {
    const text = await render({ a: { provider }, b: { provider } }, 'a', undefined, undefined, (dom) => clickIn(dom, dom.window.document.body, 'CREATE WITH EXISTING'));
    assert.ok(!text.includes(CLUSTER_PROVIDER_REFUSAL) && !text.includes(CURSOR_TAB_REFUSAL), `${provider} anchor is not refused`);
    assert.ok(text.includes('TAB B'), `${provider} same-folder tab is offered as a candidate`);
  }
});

test('an open Cursor tab is neither an anchor nor a candidate: its session has no peer tools', async () => {
  const anchor = await render({ a: { provider: 'cursor' }, b: { provider: 'claude' } }, 'a');
  assert.ok(anchor.includes(CURSOR_TAB_REFUSAL));
  assert.match(CURSOR_TAB_REFUSAL, /\+ ADD FRESH/);
  const candidate = await render({ a: { provider: 'claude' }, b: { provider: 'cursor' } }, 'a', undefined, undefined, (dom) => clickIn(dom, dom.window.document.body, 'CREATE WITH EXISTING'));
  assert.ok(!candidate.includes('TAB B'), 'the Cursor tab is not offered');
});

test('LM Studio is refused with its supported cluster provider list', async () => {
  const text = await render({ a: { provider: 'lmstudio' }, b: { provider: 'claude' } }, 'a');
  assert.ok(text.includes(LMSTUDIO_TAB_REFUSAL));
  for (const name of ['Claude', 'Codex', 'Ollama', 'llama.cpp', 'new Cursor workers']) assert.ok(LMSTUDIO_TAB_REFUSAL.includes(name), name);
  assert.match(text, /LM Studio tabs cannot join clusters/);
  assert.doesNotMatch(text, /only Claude or Codex|no MCP wiring/);
});

test('the fresh picker creates Cursor and Gemini workers using their shared member settings', async () => {
  for (const [label, provider, model] of [['CURSOR', 'cursor', 'auto'], ['GEMINI', 'antigravity-cli', 'gemini-fixture']]) {
    let options: any;
    await render({ a: { provider: 'claude' } }, 'a', opts => { options = opts; }, label);
    assert.equal(options?.members?.[0]?.provider, provider);
    assert.equal(options?.members?.[0]?.model, model);
  }
});

test('B177: fresh workers from local anchors retain the displayed provider', async () => {
  for (const provider of ['ollama', 'llamacpp']) {
    let options: any;
    await render({ a: { provider } }, 'a', opts => { options = opts; });
    assert.equal(options?.members?.[0]?.provider, undefined, provider);
  }
});
