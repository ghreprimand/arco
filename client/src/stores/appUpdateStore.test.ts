import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { isUpdateStatus, releaseCheckError, useAppUpdateStore } from './appUpdateStore.js';
import { JSDOM } from 'jsdom';
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { UpdateAction } from '../components/UpdateAction.js';
import { UpdateResultNotice } from '../components/UpdateResultNotice.js';
const notice = { type: 'app_update_available' as const, current: '0.1.0', latest: 'v0.2.0', url: 'https://github.com/ghreprimand/arco/releases/tag/v0.2.0', publishedAt: '2026-10-27T12:00:00Z' };
afterEach(() => useAppUpdateStore.setState({ status: null, notice: null }));
test('invalid status and unsafe release links cannot create an update notice', () => {
  assert.equal(isUpdateStatus({}), false);
  assert.equal(isUpdateStatus({ current: '0.1.0', enabled: true, updateAvailable: true, latest: {} }), false);
  useAppUpdateStore.getState().receive({ ...notice, url: 'javascript:alert(1)' });
  assert.equal(useAppUpdateStore.getState().notice, null);
});
test('a version is deduplicated and a newer message replaces it', () => {
  useAppUpdateStore.getState().receive(notice);
  const first = useAppUpdateStore.getState().notice;
  useAppUpdateStore.getState().receive({ ...notice });
  assert.equal(useAppUpdateStore.getState().notice, first);
  useAppUpdateStore.getState().receive({ ...notice, latest: 'v0.3.0' });
  assert.equal(useAppUpdateStore.getState().notice?.latest, 'v0.3.0');
});
test('cached GET and explicit POST use only the local API; opt-out clears a notice', async (t) => {
  let enabled = true;
  const methods: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, '/api/update-check'); methods.push(options.method!);
    return Response.json({ ...notice, checkedAt: null, updateAvailable: true, enabled });
  });
  await useAppUpdateStore.getState().refresh();
  assert.equal(useAppUpdateStore.getState().notice?.latest, 'v0.2.0');
  enabled = false; await useAppUpdateStore.getState().refresh(true);
  assert.deepEqual(methods, ['GET', 'POST']); assert.equal(useAppUpdateStore.getState().notice, null);
});
test('a failed npm check keeps the old tag as stale and withdraws its update notice', async (t) => {
  const known = { ...notice, publishedAt: null, checkedAt: null, enabled: true, updateAvailable: true };
  t.mock.method(globalThis, 'fetch', async () => Response.json(known));
  await useAppUpdateStore.getState().refresh();
  assert.equal(useAppUpdateStore.getState().notice?.latest, known.latest);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...known, updateAvailable: false, checkFailure: 'npm' }));
  await useAppUpdateStore.getState().refresh(true);
  const { status, notice: updateNotice } = useAppUpdateStore.getState();
  assert.equal(status?.latest, known.latest);
  assert.equal(releaseCheckError(status), 'Could not check npm for updates.');
  assert.equal(updateNotice, null);
});

test('failed refresh preserves known release information', async (t) => {
  useAppUpdateStore.getState().receive(notice);
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await assert.rejects(useAppUpdateStore.getState().refresh());
  assert.equal(useAppUpdateStore.getState().notice?.latest, 'v0.2.0');
});

test('an update failure appears once beside its button, falling back to a notice when closed', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const before = useAppUpdateStore.getState();
  let result: { outcome: string; message?: string; finishedAt?: number; attemptId: string } | null = null;
  const failure = 'Cannot locate npm-cli.js. Fixture update failed.';
  const values = { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (_url: string, options?: RequestInit) => {
      if (options?.method === 'POST') {
        result = { outcome: 'running', attemptId: 'fixture-attempt' };
        return Response.json({ attemptId: 'fixture-attempt' });
      }
      return Response.json({ mode: 'service', packaged: true, result });
    },
  };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  t.mock.timers.enable({ apis: ['setInterval'] });
  useAppUpdateStore.setState({ resultSurfaces: [], updating: false });
  const root = createRoot(document.getElementById('root')!);
  const render = async (count: number) => act(async () => root.render(createElement(Fragment, null,
    createElement(UpdateResultNotice),
    ...Array.from({ length: count }, (_, i) => createElement('section', { id: `action-${i}`, key: i }, createElement(UpdateAction, { latest: 'v0.2.0', url: null }))))));
  const occurrences = () => document.body.textContent!.split(failure).length - 1;
  try {
    await render(2);
    const second = document.querySelector('#action-1')!;
    await act(async () => second.querySelector('button')!.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) => button.textContent === 'UPDATE AND RESTART')!.click());
    result = { outcome: 'failed', message: failure, finishedAt: 1, attemptId: 'fixture-attempt' };
    await act(async () => t.mock.timers.tick(30_000));
    assert.equal(occurrences(), 1);
    assert.ok(second.textContent?.includes(failure), 'the pressed button owns the result');
    assert.equal(document.querySelector('[data-help="settings.update-result"]'), null);
    await render(1);
    assert.equal(occurrences(), 1, 'another open control takes over when the initiating control closes');
    await render(0);
    assert.equal(occurrences(), 1, 'the fallback notice keeps the result available');
    assert.ok(document.querySelector('[data-help="settings.update-result"]'));
  } finally {
    await act(async () => root.unmount());
    useAppUpdateStore.setState(before, true);
    for (const key of Object.keys(values)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]); else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});


test('an open update confirmation closes when its offered version disappears or changes', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const before = useAppUpdateStore.getState();
  const values = { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true, fetch: async () => Response.json({ mode: 'service', packaged: true, result: null }) };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const root = createRoot(document.getElementById('root')!);
  const render = async (latest: string | null) => act(async () => root.render(createElement(UpdateAction, { latest, url: null })));
  const open = async () => act(async () => document.querySelector<HTMLButtonElement>('[data-help="settings.update-action"] button')!.click());
  try {
    await render('v0.2.0');
    await open();
    assert.ok(document.querySelector('[role="dialog"]')?.textContent?.includes('v0.2.0'));
    await render(null);
    assert.equal(document.querySelector('[role="dialog"]'), null);
    await render('v0.2.0');
    assert.equal(document.querySelector('[role="dialog"]'), null, 'the old confirmation does not reopen');
    await open();
    await render('v0.3.0');
    assert.equal(document.querySelector('[role="dialog"]'), null, 'a different version needs a new confirmation');
    await open();
    assert.ok(document.querySelector('[role="dialog"]')?.textContent?.includes('v0.3.0'));
  } finally {
    await act(async () => root.unmount());
    useAppUpdateStore.setState(before, true);
    for (const key of Object.keys(values)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]); else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});

test('an unavailable install-mode lookup offers guidance and recovers on retry', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const before = useAppUpdateStore.getState();
  let calls = 0;
  const values = { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (_url: string, options?: RequestInit) => {
      calls++;
      if (calls === 1) return new Promise<Response>((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('timeout'))));
      return Response.json({ mode: 'foreground', platform: 'linux', packaged: true, result: null });
    },
  };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(UpdateAction, { latest: 'v0.2.0', url: null })));
    assert.match(document.body.textContent!, /Checking how Arco is installed/);
    assert.ok(document.querySelector('a[href$="OPERATIONS.md#updating-arco"]'));
    assert.match(document.body.textContent!, /If installed with npm, finish active turns/);
    assert.match(document.body.textContent!, /arco update/);
    assert.doesNotMatch(document.body.textContent!, /UPDATE AND RESTART/);
    await act(async () => t.mock.timers.tick(8000));
    assert.match(document.body.textContent!, /Could not check how Arco is installed/);
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'RETRY')!.click());
    assert.match(document.body.textContent!, /arco update/);
    assert.match(document.body.textContent!, /COPY COMMAND/);
    assert.doesNotMatch(document.body.textContent!, /UPDATE AND RESTART/);
    assert.equal(calls, 2);
  } finally {
    await act(async () => root.unmount());
    useAppUpdateStore.setState(before, true);
    for (const key of Object.keys(values)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]); else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});

test('an active update survives a dropped status and a slow completion across open controls', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const before = useAppUpdateStore.getState();
  let phase = 'initial';
  const slowResolvers: ((response: Response) => void)[] = [];
  const slowSignals: (AbortSignal | null | undefined)[] = [];
  let slowCalls = 0;
  const values = { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (_url: string, options?: RequestInit) => {
      if (options?.method === 'POST') { phase = 'drop'; return Response.json({ attemptId: 'active' }); }
      if (phase === 'drop') { phase = 'slow'; throw new Error('connection dropped'); }
      if (phase === 'slow') {
        slowCalls++; slowSignals.push(options?.signal);
        return new Promise<Response>(resolve => { slowResolvers.push(resolve); });
      }
      return Response.json({ mode: 'service', packaged: true, result: phase === 'done' ? { outcome: 'failed', attemptId: 'active', message: 'Update failed safely.' } : null });
    },
  };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  useAppUpdateStore.setState({ resultSurfaces: [], updating: false });
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(Fragment, null, createElement(UpdateAction, { key: 'first', latest: 'v0.2.0', url: null }))));
    await act(async () => document.querySelector<HTMLButtonElement>('[data-help="settings.update-action"] button')!.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === 'UPDATE AND RESTART')!.click());
    await act(async () => root.render(createElement(Fragment, null, createElement(UpdateAction, { key: 'first', latest: 'v0.2.0', url: null }), createElement(UpdateAction, { key: 'second', latest: 'v0.2.0', url: null }))));
    assert.equal(document.querySelectorAll('[data-help="settings.update-action"]').length, 2);
    assert.doesNotMatch(document.body.textContent!, /arco update|UPDATE AND RESTART/);
    assert.match(document.body.textContent!, /reconnect after restart/);
    await act(async () => t.mock.timers.tick(2000));
    const existingCalls = slowCalls;
    assert.ok(existingCalls > 0);
    await act(async () => t.mock.timers.tick(2000));
    assert.equal(slowCalls, existingCalls, 'the next poll does not replace an in-flight request');
    assert.ok(slowSignals.every(signal => !signal?.aborted));
    await act(async () => root.render(createElement(Fragment, null, createElement(UpdateAction, { key: 'second', latest: 'v0.2.0', url: null }))));
    phase = 'done';
    await act(async () => { for (const resolve of slowResolvers) resolve(Response.json({ mode: 'service', packaged: true, result: { outcome: 'failed', attemptId: 'active', message: 'Update failed safely.' } })); });
    assert.match(document.body.textContent!, /Update failed safely/);
    assert.equal(useAppUpdateStore.getState().updating, false);
  } finally {
    await act(async () => root.unmount());
    useAppUpdateStore.setState(before, true);
    for (const key of Object.keys(values)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]); else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});
