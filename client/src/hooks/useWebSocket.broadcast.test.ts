import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { transform } from 'esbuild';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

test('disconnected broadcasts report failure and focus preserves an in-progress reconnect', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost' });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    static OPEN = 1; static CONNECTING = 0; static CLOSED = 3;
    readyState = FakeSocket.CLOSED;
    sent: string[] = [];
    closes = 0;
    constructor() { sockets.push(this); }
    send(value: string) { this.sent.push(value); }
    close() { this.closes += 1; this.readyState = FakeSocket.CLOSED; }
  }
  const globals = { window: dom.window, document: dom.window.document, WebSocket: FakeSocket, IS_REACT_ACT_ENVIRONMENT: true };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const noop = () => {};
  const stubs = new Proxy({}, { get: () => noop });
  const require = createRequire(import.meta.url);
  const mockedRequire = (name: string) => {
    if (name === 'react') return require(name);
    if (name.endsWith('/appStore')) return { useAppStore: { getState: () => stubs } };
    if (name.endsWith('/wsSession')) return { ensureWsSession: async () => {} };
    return stubs;
  };
  const source = await readFile(new URL('./useWebSocket.ts', import.meta.url), 'utf8');
  const result = await transform(source, { loader: 'ts', format: 'cjs', target: 'es2022' });
  const module = { exports: {} as { useWebSocket: () => { broadcastToCluster: (...args: any[]) => unknown; createClusterFromScratch: (...args: any[]) => unknown; addClusterFreshWorkers: (...args: any[]) => unknown } } };
  new Function('require', 'module', 'exports', result.code)(mockedRequire, module, module.exports);
  let api!: ReturnType<typeof module.exports.useWebSocket>;
  function Harness() { api = module.exports.useWebSocket(); return null; }
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(React.createElement(Harness)));
    assert.equal(sockets.length, 1);
    sockets[0].readyState = FakeSocket.CONNECTING;
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.Event('focus'));
      dom.window.dispatchEvent(new dom.window.Event('online'));
    });
    assert.equal(sockets[0].closes, 0);
    assert.equal(sockets.length, 1);
    sockets[0].readyState = FakeSocket.CLOSED;
    assert.equal(api.broadcastToCluster('cluster', 'draft', ['attachment'], 'message', ['member']), false);
    assert.deepEqual(sockets[0].sent, []);
    assert.equal(api.createClusterFromScratch({ cwd: '/fixture', members: [] }), false);
    sockets[0].readyState = FakeSocket.OPEN;
    assert.equal(api.broadcastToCluster('cluster', 'draft', ['attachment'], 'message', ['member']), true);
    assert.deepEqual(JSON.parse(sockets[0].sent[0]), { type: 'cluster_broadcast', clusterId: 'cluster', content: 'draft', attachments: ['attachment'], clientMessageId: 'message', recipientWorkflowIds: ['member'] });
    // ADD WORKER sends the member's OpenRouter options; a dropped Text-only
    // switch offered tools to a model that has none.
    api.addClusterFreshWorkers('cluster', 1, { provider: 'openrouter', model: 'vendor/writer', openrouterParams: { disableTools: true, temperature: 0.8 } });
    assert.deepEqual(JSON.parse(sockets[0].sent[1]), { type: 'cluster_add_fresh_workers', clusterId: 'cluster', count: 1, openrouterParams: { disableTools: true, temperature: 0.8 }, provider: 'openrouter', model: 'vendor/writer' });
    sockets[0].send = () => { throw new Error('closed during send'); };
    assert.equal(api.createClusterFromScratch({ cwd: '/fixture', members: [] }), false);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else delete (globalThis as any)[key];
    }
  }
});
