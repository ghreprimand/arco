import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';

const root = mkdtempSync(join(tmpdir(), 'arco-text-only-mail-'));
process.once('exit', () => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
installIsolatedTestHome(root);
process.env.PATH = root;
const { releaseClusterPlansWatcher } = await import('../server/broadcast.js');
const engine = await import('./turnEngine.js');
const { workflows, workflowCwds, plansWatchers, clusterPlanWatcherCwds } = await import('../server/state.js');
const store = await import('../clusterStore.js');
const mailbox = await import('../clusterMailbox.js');
const { createPlan } = await import('../planStore.js');
const { initWorkflowStore } = await import('../workflowStore.js');
const { settleProjectWrites } = await import('../testSupport/projectWrites.js');
const { trackRecallFixture } = await import('../testSupport/recallFixture.test-support.js');
const { fitPeerReply } = await import('./textOnlyPeerMail.js');
const { readFileSync } = await import('node:fs');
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

const LONG_REPLY = 'LONG_DRAFT '.repeat(2000);

for (const provider of ['openrouter', 'allmodels'] as const) test(`a text-only ${provider} member gets its mail in the prompt and its reply goes back to the sender`, async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
  const id = randomUUID(), peer = randomUUID(), cwd = join(root, id);
  mkdirSync(cwd, { recursive: true });
  const messages: any[] = [];
  const turns: Array<{ system: string; prompt: string; replay: string }> = [];
  const ws = { readyState: 1, bufferedAmount: 0, send: (raw: string) => messages.push(JSON.parse(raw)) } as any;
  const session = { id: 'fixture', workflowIds: new Set([id]), clusterIds: new Set(), clusterObserved: new Map() } as any;
  const manager = { spawn: async (spec: any, emit: any, options: any) => {
    turns.push({ system: spec.systemPrompt ?? '', prompt: spec.task ?? '', replay: options?.appendSystemPrompt ?? spec.appendSystemPrompt ?? '' });
    const reply = turns.length === 3 ? LONG_REPLY : `REPLY_${turns.length}`;
    emit({ type: 'worker_text', text: reply }); emit({ type: 'worker_complete', costUsd: 0, durationMs: 1 });
    return { id: spec.id, text: reply, costUsd: 0, durationMs: 1 };
  }, getWorkerPid: () => undefined };
  const wf = { config: { name: 'Writer', workingDirectory: cwd, primaryProvider: provider, primaryModel: 'vendor/writer', primaryEffort: 'low', openrouterParams: { disableTools: true }, autoCompaction: { enabled: false }, autoHandoff: { enabled: false, afterCompactions: 5 } },
    primary: { provider, model: 'vendor/writer', effort: 'low', skipPermissions: false }, manager, busy: false, observers: new Set([ws]), queue: { steering: [], followUp: [] }, autoHandoff: { enabled: false, afterCompactions: 5, compactions: 0, fired: false }, lastContextPercent: 0 } as any;
  workflows.set(id, wf); workflowCwds.set(id, cwd); await initWorkflowStore(cwd, id);
  const cluster = await store.createCluster({ cwd, memberWorkflowIds: [id, peer], progressTracking: 'both' });
  const plan = await createPlan(cwd, { title: 'Fixture cluster plan', body: '- [ ] PLAN_MARKER' });
  await store.setPlanId(cluster.clusterId, plan.id);
  await store.setMemberRole(cluster.clusterId, id, 'ROLE_MARKER');
  await mailbox.enqueue(id, { msgId: mailbox.mintMsgId(), fromWorkflowId: peer, fromDisplayName: 'Director', toWorkflowId: id, content: 'MAIL_BODY', createdAt: new Date().toISOString(), delivered: false });
  try {
    await engine.handleUserMessage(ws, session, id, '(nudge) fixture', 'input-1', undefined, false, undefined, undefined);
    assert.equal(turns.length, 1, JSON.stringify(messages.filter((m) => m.type === 'error' || m.type === 'system_notice')));
    // (a) no tool contract, no shared plan, role kept.
    assert.doesNotMatch(turns[0].system, /peer_read|peer_send|Cluster tool contract|PLAN_MARKER|Shared cluster plan/);
    assert.equal((turns[0].system.match(/ROLE_MARKER/g) ?? []).length, 1);
    assert.match(turns[0].system, /text-only member of an Arco cluster/);
    assert.match(turns[0].system, /<arco-skills>/, 'without Lean context the skills list is sent');
    // (b) the mail is in the prompt, is marked read, and the reply went back.
    assert.equal(turns[0].prompt, '(nudge) fixture\n\n--- Incoming peer mail ---\nFrom Director:\nMAIL_BODY');
    assert.equal(await mailbox.depthFor(id), 0);
    assert.equal(messages.filter((m) => m.type === 'peer_message_received' && m.inlined === true && m.content === 'MAIL_BODY').length, 1);
    const sent = messages.filter((m) => m.type === 'peer_message_sent');
    assert.deepEqual(sent.map((m) => [m.to, m.content]), [[peer, 'REPLY_1']]);
    assert.equal(await mailbox.depthFor(peer), 1);

    // (c) a direct turn with no mail sends nothing, and replays turn 1 as it was sent.
    await engine.handleUserMessage(ws, session, id, 'direct question', 'input-2', undefined, false, undefined, undefined);
    assert.equal(turns.length, 2);
    assert.equal(turns[1].prompt.includes('Incoming peer mail'), false);
    assert.ok(turns[1].replay.includes(`USER: ${JSON.stringify(turns[0].prompt)}\nAGENT: "REPLY_1"`), turns[1].replay);
    assert.equal(messages.filter((m) => m.type === 'peer_message_sent').length, 1);
    assert.equal(await mailbox.depthFor(peer), 1);

    // Lean context leaves the skills list out; a reply over the mail limit is
    // saved in full and the mail names the file.
    wf.config.openrouterParams = { disableTools: true, leanContext: true };
    await mailbox.enqueue(id, { msgId: mailbox.mintMsgId(), fromWorkflowId: peer, fromDisplayName: 'Director', toWorkflowId: id, content: 'WRITE_LONG', createdAt: new Date().toISOString(), delivered: false });
    await engine.handleUserMessage(ws, session, id, '(nudge) fixture', 'input-3', undefined, false, undefined, undefined);
    assert.equal(turns.length, 3);
    assert.doesNotMatch(turns[2].system, /<arco-skills>|peer_read|PLAN_MARKER|No project plan/);
    assert.equal((turns[2].system.match(/ROLE_MARKER/g) ?? []).length, 1);
    assert.ok(turns[2].prompt.endsWith('--- Incoming peer mail ---\nFrom Director:\nWRITE_LONG'));
    const long = messages.filter((m) => m.type === 'peer_message_sent').at(-1);
    assert.ok(Buffer.byteLength(long.content, 'utf8') <= mailbox.MAX_CONTENT_BYTES);
    const saved = /and in (\S+peer-reply-\S+\.md)\.\]$/.exec(long.content)?.[1];
    assert.ok(saved?.startsWith(join(cwd, '.arco', 'workflows', id, 'artifacts')), long.content.slice(-300));
    assert.equal(readFileSync(saved!, 'utf8'), `${LONG_REPLY.trim()}\n`);
  } finally {
    releaseClusterPlansWatcher(cluster.clusterId); await store.deleteCluster(cluster.clusterId);
    workflows.delete(id); workflowCwds.delete(id); await settleProjectWrites();
  }
});

test('a reply longer than one peer message is cut on a character boundary and says so', () => {
  const cut = fitPeerReply('\u00e9'.repeat(20_000), 'Writer');
  assert.ok(Buffer.byteLength(cut, 'utf8') <= mailbox.MAX_CONTENT_BYTES);
  assert.equal(cut.includes('\ufffd'), false);
  assert.match(cut, /^\u00e9+\n\n\[Arco: this reply was cut to fit one peer message\. The full text is in Writer's tab\.\]$/);
  assert.equal(fitPeerReply(' short ', 'Writer'), 'short');
});
