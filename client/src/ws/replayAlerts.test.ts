import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerMessage, WorkflowConfig } from '@arco/shared';
import { handleServerMessage, type WsDeps } from './handleServerMessage.js';
import { useAppStore } from '../stores/appStore.js';

// Restored history must not raise toasts; a live event during catch-up must.

const persisted = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return persisted.size; },
    clear: () => persisted.clear(),
    getItem: (key: string) => persisted.get(key) ?? null,
    key: (index: number) => [...persisted.keys()][index] ?? null,
    removeItem: (key: string) => persisted.delete(key),
    setItem: (key: string, value: string) => persisted.set(key, value),
  } satisfies Storage,
});

const deps: WsDeps = { wsRef: { current: null }, scheduleReconnect: () => {} };
const config = { name: 'replay', primaryModel: 'gpt-5.6-sol', primaryEffort: 'high', primaryProvider: 'codex' } as unknown as WorkflowConfig;
const send = (msg: Record<string, unknown>) => handleServerMessage(msg as unknown as ServerMessage, deps);
const toasts = () => useAppStore.getState().notifications.map((n) => n.message);
function reset(): void {
  useAppStore.setState({ jobs: {}, notifications: [], activeJobId: null, activeClusterId: null });
  useAppStore.getState().createJob('w1', config);
}

test('replayed events keep their chat rows but raise no toast', () => {
  reset();
  send({ type: 'error', workflowId: 'w1', message: 'old failure', replayed: true, seq: 1 });
  send({ type: 'cluster_member_nudged', workflowId: 'w1', idleSeconds: 90, pendingCount: 2, replayed: true, seq: 2 });
  assert.deepEqual(toasts(), []);
  assert.ok(useAppStore.getState().jobs.w1.messages.some((m) => m.content === '[ERROR] old failure'));
});

test('a replay batch raises no toast, and a live event right after it raises one', () => {
  reset();
  send({ type: 'replay_batch', workflowId: 'w1', events: [{ type: 'error', workflowId: 'w1', message: 'old failure', seq: 1 }] });
  assert.deepEqual(toasts(), []);
  send({ type: 'error', workflowId: 'w1', message: 'new failure', seq: 2 });
  assert.deepEqual(toasts(), ['new failure']);
});

test('a restored pending question raises no toast; a live one does, even with an old timestamp', () => {
  reset();
  const question = (requestId: string, extra: Record<string, unknown>) => ({ type: 'operator_question', workflowId: 'w1', ...extra, question: { requestId, provider: 'codex', status: 'pending', createdAt: 1, questions: [{ id: 'q', question: 'Choose' }] } });
  send(question('restored', { replayed: true }));
  assert.deepEqual(toasts(), []);
  send(question('live', {}));
  assert.equal(toasts().length, 1);
});
