import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';

const root = mkdtempSync(join(tmpdir(), 'arco-static-cluster-prompt-'));
process.once('exit', () => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
installIsolatedTestHome(root);
process.env.PATH = root;
const { releaseClusterPlansWatcher } = await import('../server/broadcast.js');
const engine = await import('./turnEngine.js');
const { workflows, workflowCwds, plansWatchers, clusterPlanWatcherCwds } = await import('../server/state.js');
const store = await import('../clusterStore.js');
const mailbox = await import('../clusterMailbox.js');
const { createPlan, updatePlan } = await import('../planStore.js');
const { initWorkflowStore } = await import('../workflowStore.js');
const { settleProjectWrites } = await import('../testSupport/projectWrites.js');
const { trackRecallFixture } = await import('../testSupport/recallFixture.test-support.js');
const closeRecall = trackRecallFixture();
after(async () => {
  await settleProjectWrites(); await closeRecall(); await settleProjectWrites();
  for (const [clusterId, cwd] of clusterPlanWatcherCwds) {
    const watcher = plansWatchers.get(cwd)?.watcher;
    const closed = watcher ? once(watcher, 'close') : undefined;
    releaseClusterPlansWatcher(clusterId);
    await closed;
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
engine.initTurnEngine({ previewAutoDetect: { noteAgentText() {}, notePotentialDevServerStart() {} } as any, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {}, captureCheckpoint: async () => null });

interface Turn { system: string; append: string; prompt: string }
// A Director with one peer. `run` sends one message; `mailPeer` leaves the
// peer one more unread message, which changes the Director's open-work list.
async function director(config: Record<string, unknown>) {
  const id = randomUUID(), peer = randomUUID(), cwd = join(root, id);
  mkdirSync(cwd, { recursive: true });
  const turns: Turn[] = [];
  const ws = { readyState: 1, bufferedAmount: 0, send() {} } as any;
  const session = { id: 'fixture', workflowIds: new Set([id]), clusterIds: new Set(), clusterObserved: new Map() } as any;
  const manager = { spawn: async (spec: any, emit: any, options: any) => {
    turns.push({ system: spec.systemPrompt ?? '', append: spec.appendSystemPrompt ?? '', prompt: spec.task ?? '' });
    emit({ type: 'worker_text', text: `REPLY_${turns.length}` }); emit({ type: 'worker_complete', costUsd: 0, durationMs: 1 });
    return { id: spec.id, text: `REPLY_${turns.length}`, costUsd: 0, durationMs: 1, sessionId: options?.resumeSessionId };
  }, getWorkerPid: () => undefined };
  const provider = config.primaryProvider as string;
  const wf = { config: { name: 'Lead', workingDirectory: cwd, primaryModel: 'vendor/model', primaryEffort: 'low', autoCompaction: { enabled: false }, autoHandoff: { enabled: false, afterCompactions: 5 }, ...config },
    primary: { provider, model: 'vendor/model', effort: 'low', skipPermissions: false }, manager, busy: false, observers: new Set([ws]), queue: { steering: [], followUp: [] }, autoHandoff: { enabled: false, afterCompactions: 5, compactions: 0, fired: false }, lastContextPercent: 0 } as any;
  workflows.set(id, wf); workflowCwds.set(id, cwd); await initWorkflowStore(cwd, id);
  const cluster = await store.createCluster({ cwd, memberWorkflowIds: [id, peer], progressTracking: 'both' });
  const plan = await createPlan(cwd, { title: 'Fixture cluster plan', body: '- [ ] PLAN_ONE' });
  await store.setPlanId(cluster.clusterId, plan.id);
  await store.setMemberRole(cluster.clusterId, id, 'Director');
  let input = 0;
  return {
    turns, cwd, planId: plan.id,
    run: (text: string) => engine.handleUserMessage(ws, session, id, text, `input-${++input}`, undefined, false, undefined, undefined),
    mailPeer: () => mailbox.enqueue(peer, { msgId: mailbox.mintMsgId(), fromWorkflowId: id, fromDisplayName: 'Lead', toWorkflowId: peer, content: 'note', createdAt: new Date().toISOString(), delivered: false }),
    close: async () => { releaseClusterPlansWatcher(cluster.clusterId); await store.deleteCluster(cluster.clusterId); workflows.delete(id); workflowCwds.delete(id); await settleProjectWrites(); },
  };
}

test('an OpenRouter Director keeps one system prompt while the plan and the open work change', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
  const lead = await director({ primaryProvider: 'openrouter' });
  try {
    await lead.run('first');
    await lead.mailPeer();
    await lead.run('second');
    await updatePlan(lead.cwd, lead.planId, { body: '- [x] PLAN_ONE\n- [ ] PLAN_TWO' });
    await lead.mailPeer();
    await lead.run('third');
    await lead.run('fourth');
    const [one, two, three, four] = lead.turns;
    assert.equal(lead.turns.length, 4);
    assert.doesNotMatch(one.system, /PLAN_ONE|Unread peer mail/);
    assert.match(one.system, /Cluster tool contract/);
    for (const turn of [two, three, four]) assert.equal(turn.system, one.system);
    // The plan rides the message when new or changed, the open work when there is any.
    assert.match(one.prompt, /^first\n\n\[No project plan is attached[^\n]*\n\n--- Shared cluster plan \(current copy[^\n]*\n- \[ \] PLAN_ONE$/);
    assert.doesNotMatch(two.prompt, /PLAN_ONE|No project plan/);
    assert.match(two.prompt, /^second\n\n/);
    assert.match(two.prompt, /1 unread/);
    assert.match(three.prompt, /PLAN_TWO/);
    assert.match(three.prompt, /2 unread/);
    assert.doesNotMatch(four.prompt, /PLAN_TWO/);
    // Each later request replays the earlier turns exactly as they were sent.
    const sent = [one, two, three].map((turn, index) => `USER: ${JSON.stringify(turn.prompt)}\nAGENT: "REPLY_${index + 1}"`).join('\n');
    assert.ok(four.append.endsWith(sent), four.append);
    assert.ok(three.append.endsWith(sent.slice(0, sent.indexOf('\nUSER: "third'))), three.append);
  } finally { await lead.close(); }
});

test('a Claude CLI Director keeps one appended system prompt while the open work changes', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const lead = await director({ primaryProvider: 'claude', claudeTransport: 'cli' });
  try {
    await lead.run('first');
    await lead.mailPeer();
    await lead.run('second');
    assert.equal(lead.turns.length, 2);
    const [one, two] = lead.turns;
    assert.match(one.append, /PLAN_ONE/);
    assert.doesNotMatch(two.append, /Unread peer mail/);
    assert.equal(two.append, one.append);
    assert.match(two.prompt, /Unread peer mail[\s\S]*1 unread/);
  } finally { await lead.close(); }
});
