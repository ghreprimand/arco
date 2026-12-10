import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ArcoSettings, AuthStatus, AuthStatusByProvider, CodexUsageInfo, CursorUsageInfo } from '@arco/shared';
import { useAppStore } from '../stores/appStore';
import { UsageBar } from './UsageBar';
import { useStartupStore } from '../stores/startupStore';
import { handleServerMessage } from '../ws/handleServerMessage';

test('Codex and Cursor dropdowns show a provider title and their usage only', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const globals = Object.getOwnPropertyDescriptors(globalThis), before = useAppStore.getState();
  const storage = useAppStore.persist.getOptions().storage;
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document }, localStorage: { configurable: true, value: dom.window.localStorage },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
  });
  useAppStore.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const auth = Object.fromEntries(['claude', 'codex', 'cursor', 'ollama', 'github', 'llamacpp', 'lmstudio', 'strata', 'deepseek'].map(id => [id, { loggedIn: id === 'codex' || id === 'cursor' }])) as unknown as AuthStatusByProvider;
  const codex = { available: true, source: 'appserver', fetchedAt: Date.now(), rows: [{ label: '5h limit', value: '40% used Resets 3pm' }] } as unknown as CodexUsageInfo;
  const cursor = { available: true, totalTokens: 1200, eventCount: 3, chargedCents: 0, hardCapped: true } as unknown as CursorUsageInfo;
  useAppStore.setState({ authStatus: auth, jobs: {}, activeJobId: null, codexUsage: codex, cursorUsage: cursor,
    settings: { enabledProviders: { claude: false, codex: true, cursor: true, ollama: false } } as ArcoSettings });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const text = () => dom.window.document.body.textContent!;
  try {
    await act(async () => root.render(createElement(UsageBar, { usage: null })));
    await act(async () => dom.window.document.querySelector<HTMLAnchorElement>('a[aria-label="Codex usage page"]')!.focus());
    assert.match(text(), /Codex/); assert.match(text(), /5h limit/); assert.match(text(), /40%/);
    assert.doesNotMatch(text(), /checked|OPEN CODEX ANALYTICS|CHECK NOW|Account|Allowance/);
    assert.equal(dom.window.document.querySelectorAll('[role="tooltip"] button').length, 1);
    await act(async () => dom.window.document.querySelector<HTMLAnchorElement>('a[aria-label="Cursor usage page"]')!.focus());
    assert.match(text(), /Cursor/); assert.match(text(), /1\.2k tokens/);
    assert.doesNotMatch(text(), /OPEN CURSOR DASHBOARD|polled|MONTH TO DATE/);
  } finally {
    await act(async () => root.unmount()); useAppStore.setState(before, true); useAppStore.persist.setOptions({ storage });
    for (const name of ['window', 'document', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT']) { if (globals[name]) Object.defineProperty(globalThis, name, globals[name]); else Reflect.deleteProperty(globalThis, name); }
    dom.window.close();
  }
});

test('LOCAL status details include Ollama on keyboard focus', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const globals = Object.getOwnPropertyDescriptors(globalThis), before = useAppStore.getState();
  const storage = useAppStore.persist.getOptions().storage;
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document }, localStorage: { configurable: true, value: dom.window.localStorage },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
  });
  useAppStore.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const auth = Object.fromEntries(['claude', 'codex', 'cursor', 'ollama', 'github', 'llamacpp', 'lmstudio', 'strata', 'deepseek'].map(id => [id, { loggedIn: id === 'ollama' }])) as unknown as AuthStatusByProvider;
  useAppStore.setState({
    authStatus: auth, jobs: {}, activeJobId: null, localRuntimeStatus: { fetchedAt: Date.now(), rows: [{ provider: 'ollama', state: 'loaded', models: ['fixture-model'] }] },
    settings: { enabledProviders: { claude: false, codex: false, cursor: false, ollama: true } } as ArcoSettings,
  });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const text = () => dom.window.document.body.textContent!;
  try {
    await act(async () => root.render(createElement(UsageBar, { usage: null })));
    const focusable = dom.window.document.querySelector<HTMLElement>('[aria-label="Local runtime status"]');
    assert.ok(focusable);
    assert.equal(focusable!.tabIndex, 0);
    await act(async () => { focusable!.focus(); });
    assert.equal(focusable.textContent, 'LOCAL');
    const details = dom.window.document.querySelector('[role="tooltip"][aria-label="Local runtime details"]');
    assert.ok(details);
    assert.match(details.textContent!, /Ollama.*loaded.*fixture-model/);
  } finally {
    await act(async () => root.unmount()); useAppStore.setState(before, true); useAppStore.persist.setOptions({ storage });
    for (const name of ['window', 'document', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT']) { if (globals[name]) Object.defineProperty(globalThis, name, globals[name]); else Reflect.deleteProperty(globalThis, name); }
    dom.window.close();
  }
});


test('Antigravity usage reads again on each open and keeps the previous reading while updating', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const globals = Object.getOwnPropertyDescriptors(globalThis), before = useAppStore.getState();
  const storage = useAppStore.persist.getOptions().storage; let calls = 0;
  let finishSecond: (() => void) | undefined;
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document }, localStorage: { configurable: true, value: dom.window.localStorage },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
    fetch: { configurable: true, value: async () => { calls++; if (calls === 2) await new Promise<void>(resolve => { finishSecond = resolve; }); return { ok: true, json: async () => ({ pools: [{ name: 'Gemini Models · Weekly Limit Remaining', percentLeft: 42, reset: '2030-01-01T00:00:00Z' }] }) }; } },
  });
  useAppStore.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } });
  useAppStore.setState({ authStatus: { 'antigravity-cli': { loggedIn: true } } as never, capabilities: { antigravityVersion: '1.0' } as never, jobs: {}, activeJobId: null, settings: { enabledProviders: { claude: false, codex: false, cursor: false, 'antigravity-cli': true } } as ArcoSettings });
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(UsageBar, { usage: null })));
    const dot = dom.window.document.querySelector<HTMLElement>('[aria-label="Antigravity CLI status details"]')!;
    assert.equal(calls, 0);
    await act(async () => dot.focus());
    assert.equal(calls, 1);
    assert.match(dom.window.document.body.textContent!, /Gemini/);
    assert.match(dom.window.document.body.textContent!, /Weekly/);
    assert.match(dom.window.document.body.textContent!, /58%/);
    assert.doesNotMatch(dom.window.document.body.textContent!, /Limit Remaining/);
    await act(async () => dot.blur());
    await act(async () => dot.focus()); assert.equal(calls, 2);
    assert.match(dom.window.document.body.textContent!, /Updating usage/);
    assert.match(dom.window.document.body.textContent!, /58%/);
    await act(async () => finishSecond!());
    const refresh = dom.window.document.querySelector<HTMLButtonElement>('[aria-label="Refresh Antigravity CLI usage limits"]')!;
    await act(async () => refresh.click()); assert.equal(calls, 3);

  } finally {
    await act(async () => root.unmount()); useAppStore.setState(before, true); useAppStore.persist.setOptions({ storage });
    for (const name of ['window', 'document', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT', 'fetch']) { if (globals[name]) Object.defineProperty(globalThis, name, globals[name]); else Reflect.deleteProperty(globalThis, name); }
    dom.window.close();
  }
});


test('unconfirmed Antigravity opens usage, offers Connections on failure, and updates when the server confirms sign-in', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const globals = Object.getOwnPropertyDescriptors(globalThis), before = useAppStore.getState();
  const startup = useStartupStore.getState();
  const storage = useAppStore.persist.getOptions().storage;
  const unknown = { loggedIn: false, probeFailed: true, error: 'Sign-in status is unknown.' };
  const ready = { loggedIn: true, installedModels: ['gemini-fixture'] };
  const rejected = { loggedIn: false, signInRejected: true };
  let providerAuth: AuthStatus = unknown;
  let pools: unknown = null;
  let authReads = 0;
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document }, localStorage: { configurable: true, value: dom.window.localStorage },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
    fetch: { configurable: true, value: async (url: string, init?: RequestInit) => {
      if (url === '/api/auth-status') {
        assert.equal(init?.cache, 'no-store');
        authReads++;
        return Response.json({ 'antigravity-cli': providerAuth });
      }
      assert.equal(url, '/api/antigravity-usage');
      return Response.json({ pools });
    } },
  });
  useAppStore.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } });
  useAppStore.setState({
    authStatus: { 'antigravity-cli': unknown } as AuthStatusByProvider,
    capabilities: { antigravityVersion: '1.5.27' } as never,
    connected: true, jobs: {}, activeJobId: 'unrelated-tab',
    settings: { enabledProviders: { claude: false, codex: false, cursor: false, 'antigravity-cli': true } } as ArcoSettings,
  });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const refreshFromServer = () => handleServerMessage({ type: 'auth_status_changed' }, { wsRef: { current: null }, scheduleReconnect() {} });
  const query = <T extends Element>(selector: string) => dom.window.document.querySelector<T>(selector)!;
  try {
    await act(async () => root.render(createElement(UsageBar, { usage: null })));
    const dot = query<HTMLButtonElement>('button[aria-label="Antigravity CLI status details"]');
    assert.match(dot.getAttribute('aria-description')!, /sign-in status unknown/);
    await act(async () => dot.focus());
    assert.equal(dot.getAttribute('aria-expanded'), 'true');
    const panel = query<HTMLElement>('[role="group"][aria-label="Antigravity CLI usage"]');
    assert.match(panel.textContent!, /Usage unavailable. Sign-in status is unknown./);
    const connections = [...panel.querySelectorAll('button')].find(button => button.textContent === 'Open Connections')!;
    await act(async () => { connections.focus(); connections.click(); });
    assert.equal(useStartupStore.getState().setupProvider, 'antigravity-cli');

    pools = [{ name: 'Gemini Models · Weekly', percentLeft: 100, reset: null }];
    providerAuth = ready;
    await act(async () => { dot.focus(); refreshFromServer(); });
    assert.equal(authReads, 1);
    assert.match(dot.getAttribute('aria-description')!, /LIVE/);
    assert.match(query('[role="group"]').textContent!, /Gemini Models.*Weekly.*0%/);
    assert.equal(useAppStore.getState().authStatus?.['antigravity-cli']?.loggedIn, true);

    providerAuth = rejected;
    await act(async () => refreshFromServer());
    assert.equal(authReads, 2);
    assert.match(query('[data-provider="antigravity-cli"]').getAttribute('aria-label')!, /rejected the saved sign-in/);
  } finally {
    await act(async () => root.unmount());
    useStartupStore.setState(startup, true);
    useAppStore.setState(before, true);
    useAppStore.persist.setOptions({ storage });
    for (const name of ['window', 'document', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT', 'fetch']) {
      if (globals[name]) Object.defineProperty(globalThis, name, globals[name]);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  }
});
