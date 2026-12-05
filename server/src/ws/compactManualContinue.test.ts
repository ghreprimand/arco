// The manual COMPACT button never sends a continue message; the auto-continue
// switch applies only to automatic compactions.
import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { WorkflowState, Session } from '../workflows/types.js';
import type { WebSocket } from 'ws';
const temp = mkdtempSync(join(tmpdir(), 'arco-manual-compact-'));
installIsolatedTestHome(temp); process.env.ARCO_TEST = '1';
const native = await import('../providers/claude-native/index.js');
const engine = await import('./turnEngine.js');
const compact = await import('./compactHandlers.js');
const { settleProjectWrites } = await import('../testSupport/projectWrites.js');
const { workflows, workflowCwds } = await import('../server/state.js');
const { broadcastWorkflow } = await import('../server/broadcast.js');
const { initWorkflowStore, replayEvents } = await import('../workflowStore.js');

test('manual COMPACT with auto-continue on sends no continue message', async () => {
  const cwd = join(temp, 'project'), id = randomUUID();
  const ws = { readyState: 1, send: () => {} } as unknown as WebSocket;
  const config = { name: 'fixture', workingDirectory: cwd, primaryProvider: 'claude' as const, primaryModel: 'claude-opus-4-8', primaryEffort: 'low' as const, claudeTransport: 'native' as const, nativeCompactAutoContinue: true };
  const wf = { busy: false, config, primary: { provider: 'claude', model: 'claude-opus-4-8', effort: 'low', skipPermissions: false }, observers: new Set([ws]), queue: { steering: [], followUp: [] }, autoHandoff: { enabled: false, afterCompactions: 5, compactions: 0, fired: false } } as unknown as WorkflowState;
  workflows.set(id, wf); workflowCwds.set(id, cwd); await initWorkflowStore(cwd, id);
  native.setClaudeNativeWorkflowEventBroadcast((workflowId, event) => broadcastWorkflow(workflowId, event));
  let continues = 0;
  engine.initTurnEngine({ previewAutoDetect: {} as never, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {}, handleCompactWorkflow: compact.handleCompactWorkflow });
  try {
    assert.equal(native.debugSeedNativeCompactProbe(id, { provider: 'claude', model: 'claude-opus-4-8', effort: 'low', cwd, workflowId: id }, [{ role: 'user', content: 'task' }, { role: 'assistant', content: 'reply' }]), true);
    await compact.handleCompactWorkflow(ws, { id: 's', workflowIds: new Set([id]), clusterIds: new Set(), clusterObserved: new Map() } as unknown as Session, { type: 'compact_workflow', workflowId: id });
    const events = await replayEvents(cwd, id, 0);
    assert.ok(events.some((e) => e.type === 'native_compacted'), 'the manual compaction ran');
    continues = events.filter((e) => e.type === 'system_notice' && String(e.content).startsWith('[AUTO-CONTINUE]')).length
      + events.filter((e) => e.type === 'user_message_echo').length;
    assert.equal(continues, 0, 'no continue message after a manual COMPACT');
  } finally { native.disposeClaudeNativeWorker(id); workflows.delete(id); workflowCwds.delete(id); await settleProjectWrites(); rmSync(temp, { recursive: true, force: true }); }
});


test('Gemini cluster member COMPACT sends its command in the member folder', async t => {
  const { EventEmitter } = await import('node:events');
  const { AntigravityProvider } = await import('../providers/antigravity/index.js');
  const store = await import('../clusterStore.js');
  const cwd = join(temp, 'gemini-member'), id = randomUUID(), messages: any[] = [];
  const ws = { readyState: 1, send: (data: string) => messages.push(JSON.parse(data)) } as unknown as WebSocket;
  const config = { name: 'member', workingDirectory: cwd, primaryProvider: 'antigravity-cli', primaryModel: 'gemini-fixture', primaryEffort: 'low' };
  const wf = { busy: false, config, primary: { provider: 'antigravity-cli', model: 'gemini-fixture', effort: 'low' }, primarySessionId: 'session', observers: new Set([ws]), queue: { steering: [], followUp: [] } } as unknown as WorkflowState;
  workflows.set(id, wf); workflowCwds.set(id, cwd); await initWorkflowStore(cwd, id);
  const cluster = await store.createCluster({ cwd, memberWorkflowIds: [id, randomUUID()] });
  let prompt = '';
  let launch: Parameters<typeof AntigravityProvider.create>[1] | undefined;
  t.mock.method(AntigravityProvider, 'create', (_id: string, options: Parameters<typeof AntigravityProvider.create>[1]) => {
    launch = options;
    const process = new EventEmitter() as any;
    process.spawn = (value: string) => { prompt = value; queueMicrotask(() => process.emit('result', { text: 'Gemini checkpoint saved.', costUsd: 0, durationMs: 1, lastPromptTokens: 80, modelContextWindow: 1000 })); };
    process.kill = () => process.emit('error', 'cancelled');
    return process;
  });
  try {
    await compact.handleCompactWorkflow(ws, { id: 's', workflowIds: new Set([id]), clusterIds: new Set(), clusterObserved: new Map() } as unknown as Session, { type: 'compact_workflow', workflowId: id });
    assert.equal(prompt, '/compact', JSON.stringify(messages));
    assert.equal(launch?.cwd, cwd);
    assert.equal(launch?.clusterId, cluster.clusterId);
    assert.equal(launch?.resumeSessionId, 'session');
    assert.ok(messages.some(m => m.type === 'system_notice' && m.content ===
      '[gemini] Gemini checkpoint saved. Context during COMPACT: 8%. Check the context meter after the next ordinary Gemini turn for retained usage.'), JSON.stringify(messages));
    assert.ok(messages.some(m => m.type === 'context_usage' && m.percentOfWindow === 8));
    assert.equal(wf.lastContextPercent, 8);
  } finally { workflows.delete(id); workflowCwds.delete(id); }
});

test('Gemini manual compact sends its command and reports missing context honestly', async t => {
  const { EventEmitter } = await import('node:events');
  const { AntigravityProvider } = await import('../providers/antigravity/index.js');
  const cwd = join(temp, 'gemini-project'), id = randomUUID(), messages: any[] = [];
  const ws = { readyState: 1, send: (data: string) => messages.push(JSON.parse(data)) } as unknown as WebSocket;
  const config = { name: 'fixture', workingDirectory: cwd, primaryProvider: 'antigravity-cli', primaryModel: 'gemini-fixture', primaryEffort: 'low' };
  const wf = { busy: false, config, primary: { provider: 'antigravity-cli', model: 'gemini-fixture', effort: 'low' }, primarySessionId: 'session', observers: new Set([ws]), queue: { steering: [], followUp: [] }, lastContextPercent: 40 } as unknown as WorkflowState;
  workflows.set(id, wf); workflowCwds.set(id, cwd); await initWorkflowStore(cwd, id);
  let prompt = '';
  t.mock.method(AntigravityProvider, 'create', () => {
    const process = new EventEmitter() as any;
    process.spawn = (value: string) => { prompt = value; queueMicrotask(() => process.emit('result', { text: '', costUsd: 0, durationMs: 1 })); };
    process.kill = () => process.emit('error', 'cancelled');
    return process;
  });
  try {
    await compact.handleCompactWorkflow(ws, { id: 's', workflowIds: new Set([id]), clusterIds: new Set(), clusterObserved: new Map() } as unknown as Session, { type: 'compact_workflow', workflowId: id });
    assert.equal(prompt, '/compact');
    assert.ok(messages.some(m => m.type === 'system_notice' && /Compaction sent to Gemini.*Gemini did not report a context reading during COMPACT.*after the next ordinary Gemini turn/.test(m.content)), JSON.stringify(messages));
    assert.ok(!messages.some(m => m.type === 'system_notice' && /Conversation compacted/.test(m.content)));
  } finally { workflows.delete(id); workflowCwds.delete(id); await settleProjectWrites(); rmSync(temp, { recursive: true, force: true }); }
});
