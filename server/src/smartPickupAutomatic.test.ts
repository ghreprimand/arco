import type { WorkflowState } from './workflows/types.js';
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { EvaluatorAdapter, EvaluatorRequest } from './smartPickupAdapters.js';
import type { ObservedDecision } from './smartPickupObserver.js';
import { sanitizeSmartPickupLimits } from '@arco/shared';

// Race and budget scenarios for Smart: Automatic (Tester's
// smart-pickup-race-scenarios). Synthetic members and mail; the evaluator and
// the turn dispatcher are fakes. Every scenario checks that no wake happens
// without admission, mail is never removed by Smart, and caps hold.
const sandbox = await fs.mkdtemp(join(tmpdir(), 'arco-smart-auto-'));
process.env.ARCO_HOME = join(sandbox, 'home');
const store = await import('./clusterStore.js');
const mailbox = await import('./clusterMailbox.js');
const ledger = await import('./smartPickupLedger.js');
const smart = await import('./smartPickup.js');
const observer = await import('./smartPickupObserver.js');
const adapters = await import('./smartPickupAdapters.js');
after(async () => { await fs.rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

let clock = 1_800_000_000_000;
let busy = new Set<string>();
const calls: EvaluatorRequest[] = [];
const woke: { wfid: string; content: string }[] = [];
const asks: ObservedDecision[] = [];
let answer: (req: EvaluatorRequest) => Promise<string> = async () => '{"action":"wake","reason":"assignment"}';
const fake: EvaluatorAdapter = { provider: 'cursor', capability: async () => ({ provider: 'cursor', available: true }), evaluate: async (req) => { calls.push(req); return answer(req); } };
after(adapters.setEvaluatorAdaptersForTest({ cursor: fake }));
observer.configureSmartPickupObserver({
  isBusy: (id) => busy.has(id),
  now: () => clock,
  debounceMs: 0,
  deferMs: 60_000,
  onDecision: () => {},
  readSnapshot: observer.readSnapshotInput,
  notifyAsk: (d) => asks.push(d),
  // Mirrors handleUserMessage's conditional admission: the turn starts only
  // if the guard's claim succeeds, and the claim fails while busy.
  dispatchGuarded: async (wfid, content, guard) => guard(() => {
    if (busy.has(wfid)) return false;
    woke.push({ wfid, content });
    return true;
  }),
});
beforeEach(() => { observer.resetSmartPickupObserverForTest(); calls.length = 0; woke.length = 0; asks.length = 0; busy = new Set(); clock += 3_600_000; answer = async () => '{"action":"wake","reason":"assignment"}'; });

async function automatic(limits = {}) {
  const c = await store.createCluster({ cwd: await fs.mkdtemp(join(sandbox, 'project-')), memberWorkflowIds: [randomUUID(), randomUUID(), randomUUID()] });
  const r = await smart.applyAutoPickup(c.clusterId, { mode: 'smart-auto', evaluator: { provider: 'cursor', model: 'auto' }, limits: { callsPerClusterHour: 120, callsPerMemberHour: 60, wakesPerMemberHour: 60, wakesPerSession: 200, ...limits } }, () => true, clock);
  assert.equal(r.ok, true);
  return c;
}
async function send(to: string, from: string, content: string) {
  await mailbox.enqueue(to, { msgId: mailbox.mintMsgId(), fromWorkflowId: from, fromDisplayName: 'Sender', toWorkflowId: to, content, createdAt: new Date(clock++).toISOString(), delivered: false });
}
const sessionOf = async (id: string) => (await store.readCluster(id))!.smartPickup!.session!.id;
const counters = async (id: string) => (await ledger.smartPickupSnapshot(id, await sessionOf(id), clock)).counters;

test('a Smart answer arriving while its recipient is disabled leaves the mail waiting', async () => {
  const c = await automatic();
  const [sender, recipient] = c.members;
  await send(recipient, sender, 'Please check the fixture.');
  answer = async () => {
    await store.setMemberPeerEnabled(c.clusterId, recipient, false);
    return '{"action":"wake","reason":"assignment"}';
  };
  const late = await observer.evaluateOnce(c.clusterId, recipient);
  assert.equal(late?.reason, 'recipient_disabled');
  assert.equal(woke.length, 0);
  assert.equal(await mailbox.depthFor(recipient), 1);

  answer = async () => '{"action":"wake","reason":"assignment"}';
  await store.setMemberPeerEnabled(c.clusterId, recipient, true);
  const resumed = await observer.evaluateOnce(c.clusterId, recipient);
  assert.equal(resumed?.outcome, 'woke');
  assert.deepEqual(woke.map(item => item.wfid), [recipient]);
});

test('operator pause makes no evaluator requests and resume wakes waiting members once in the same session', { timeout: 5000 }, async (t) => {
  let phase: string | undefined = 'arming and recording the first wake';
  t.signal.addEventListener('abort', () => {
    if (phase) t.diagnostic(`Pause/resume stopped while ${phase}: ${calls.length} evaluator requests, ${woke.length} admitted wakes`);
  }, { once: true });

  const c = await automatic();
  const [director, first, second] = c.members;
  await send(first, director, 'Implement the first task.');
  await observer.evaluateOnce(c.clusterId, first);
  await mailbox.drain(first);
  clock += 30_000;
  const session = (await store.readCluster(c.clusterId))!.smartPickup!.session!;
  const sessionCounters = async () => (await ledger.smartPickupSnapshot(c.clusterId, session.id, clock)).counters;
  const before = await sessionCounters();
  const pausedAt = clock;
  phase = 'pausing and checking waiting mail';
  assert.equal(before.wakesThisSession, 1);
  assert.deepEqual(await smart.applyAutoPickup(c.clusterId, { mode: 'smart-auto', paused: true }, () => false, clock), { ok: true, mode: 'smart-auto' }, 'pausing does not need to probe the evaluator again');
  await send(first, director, 'Review the new change.');
  await send(second, director, 'Check the second task.');
  await observer.onSmartPickupMail(c.clusterId, first);
  await observer.sweepSmartPickupMail();
  assert.equal(calls.length, 1);
  assert.equal(woke.length, 1);
  assert.deepEqual(await sessionCounters(), before);
  assert.equal(await mailbox.depthFor(first), 1);
  assert.equal(await mailbox.depthFor(second), 1);
  let finishResume!: (completed: ObservedDecision[]) => void;
  let abortResume!: () => void;
  const resumed = new Promise<ObservedDecision[]>((resolve, reject) => {
    finishResume = resolve;
    abortResume = () => reject(t.signal.reason);
  });
  const decisions = new Map<string, ObservedDecision>();
  observer.configureSmartPickupObserver({ onDecision: (decision) => {
    if (decision.clusterId !== c.clusterId) return;
    decisions.set(decision.recipientWorkflowId, decision);
    if (decisions.has(first) && decisions.has(second)) finishResume([...decisions.values()]);
  } });
  t.signal.addEventListener('abort', abortResume, { once: true });
  try {
    phase = 'resuming and waiting for both member decisions';
    t.signal.throwIfAborted();
    const resumeControl = smart.applyAutoPickup(c.clusterId, { mode: 'smart-auto', paused: false }, () => false, clock)
      .then((result) => assert.deepEqual(result, { ok: true, mode: 'smart-auto' }));
    const [completed] = await Promise.all([resumed, resumeControl]);
    assert.deepEqual(completed.map((d) => d.outcome), ['woke', 'woke']);
    phase = 'checking resumed wakes, session and ledger';
    assert.deepEqual(woke.slice(1).map((w) => w.wfid).sort(), [first, second].sort());
    assert.equal(calls.length, 3);
    assert.equal((await sessionCounters()).wakesThisSession, 3, 'resume adds wakes without resetting the prior count');
    assert.deepEqual((await store.readCluster(c.clusterId))!.smartPickup!.session, { ...session, expiresAt: session.expiresAt + clock - pausedAt });

    phase = 'checking a repeated resume';
    t.signal.throwIfAborted();
    assert.deepEqual(await smart.applyAutoPickup(c.clusterId, { mode: 'smart-auto', paused: false }, () => false, clock), { ok: true, mode: 'smart-auto' });
    await new Promise(setImmediate);
    assert.equal(calls.length, 3, 'repeated resume makes no extra evaluator request');
    assert.equal(woke.length, 3, 'repeated resume admits no extra wake');
    phase = undefined;
  } finally {
    t.signal.removeEventListener('abort', abortResume);
    observer.configureSmartPickupObserver({ onDecision: () => {} });
  }
});

test('an evaluator answer cannot wake a member after the operator pauses', { timeout: 5000 }, async () => {
  const c = await automatic();
  const [director, member] = c.members;
  await send(member, director, 'Check the result that arrives during a pause.');
  let pauseResult: Awaited<ReturnType<typeof smart.applyAutoPickup>> | undefined;
  answer = async () => {
    pauseResult = await smart.applyAutoPickup(c.clusterId, { mode: 'smart-auto', paused: true }, () => false, clock);
    return '{"action":"wake","reason":"assignment"}';
  };

  const late = await observer.evaluateOnce(c.clusterId, member);
  assert.deepEqual(pauseResult, { ok: true, mode: 'smart-auto' });
  assert.equal(late?.outcome, 'discarded');
  assert.equal(calls.length, 1);
  assert.equal(woke.length, 0);
});

test('a wake proposal starts one admitted turn with the auto-pickup prompt and leaves the mail for that turn', async () => {
  const c = await automatic();
  const [d, m] = c.members;
  await send(m, d, 'Implement step 2.');
  const decision = await observer.evaluateOnce(c.clusterId, m);
  assert.deepEqual([decision?.action, decision?.outcome], ['wake', 'woke']);
  assert.equal(woke.length, 1);
  assert.equal(woke[0].wfid, m);
  assert.match(woke[0].content, /auto-pickup/i);
  assert.equal(await mailbox.depthFor(m), 1, 'Smart never drains mail');
  assert.equal((await counters(c.clusterId)).wakesThisSession, 1);
  assert.equal((await counters(c.clusterId)).inFlight, 0);
});

test('Smart Automatic admits a wake for an ordinary Gemini member', async () => {
  const { workflows } = await import('./server/state.js');
  const cluster = await automatic();
  const [director, gemini] = cluster.members;
  workflows.set(gemini, { config: { primaryProvider: 'antigravity-cli' } } as WorkflowState);
  try {
    await send(gemini, director, 'Check the pending assignment.');
    const decision = await observer.evaluateOnce(cluster.clusterId, gemini);
    assert.equal(decision?.outcome, 'woke');
    assert.equal(woke.length, 1);
    assert.equal(woke[0].wfid, gemini);
    assert.equal(await mailbox.depthFor(gemini), 1);
  } finally {
    workflows.delete(gemini);
  }
});

test('a thinking-only capped evaluator reply falls back once without re-evaluating unchanged mail', async () => {
  assert.equal(sanitizeSmartPickupLimits({ sessionMinutes: 300 }).sessionMinutes, 240, 'an older saved duration is clamped, not reset to thirty minutes');
  const c = await automatic();
  const [director, member] = c.members;
  const bodies: Record<string, unknown>[] = [];
  const claude = adapters.claudeAdapter({
    tokens: async () => ({ accessToken: 'fixture-access' }),
    fetchImpl: (async (_url: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ id: 'fixture', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
        content: [{ type: 'thinking', thinking: 'Fixture reasoning without a visible answer.' }],
        stop_reason: 'max_tokens', usage: { input_tokens: 10, output_tokens: 8256 } });
    }) as typeof fetch,
  });
  answer = (req) => claude.evaluate({ ...req, model: 'claude-haiku-5-5' });
  await send(member, director, 'Review the completed change.');
  const decision = await observer.evaluateOnce(c.clusterId, member);
  assert.deepEqual([decision?.action, decision?.reason, decision?.outcome], [null, 'evaluator_error:output_too_long', 'fallback_woke']);
  assert.equal(bodies[0].max_tokens, 8288, 'reasoning has headroom above the visible 96-token answer limit');
  assert.equal(bodies[0].thinking, undefined, 'no model-specific thinking switch is required');
  assert.equal(woke.length, 1);
  assert.equal(woke[0].wfid, member);
  assert.match(woke[0].content, /auto-pickup/i);
  assert.equal(await mailbox.depthFor(member), 1, 'the admitted member turn still owns delivery');
  assert.equal(await observer.evaluateOnce(c.clusterId, member), null);
  assert.equal(await observer.evaluateOnce(c.clusterId, member), null);
  assert.equal(calls.length, 1, 'the failed evaluator is not retried');
  assert.equal(bodies.length, 1);
  assert.equal(woke.length, 1, 'the unchanged fingerprint cannot wake twice');
  const snap = await ledger.smartPickupSnapshot(c.clusterId, await sessionOf(c.clusterId), clock);
  assert.equal(snap.counters.callsThisSession, 1);
  assert.equal(snap.counters.wakesThisSession, 1);
  assert.equal(snap.counters.inFlight, 0);
  assert.equal(snap.lastDecision?.outcome, 'fallback_woke');
});

test('Observe-only never wakes, even on a wake proposal', async () => {
  const c = await automatic();
  await smart.applyAutoPickup(c.clusterId, { mode: 'smart-observe', evaluator: { provider: 'cursor', model: 'auto' } }, () => true, clock);
  const [d, m] = c.members;
  await send(m, d, 'Implement step 2.');
  const decision = await observer.evaluateOnce(c.clusterId, m);
  assert.deepEqual([decision?.action, decision?.outcome], ['wake', 'logged']);
  assert.equal(woke.length, 0);
});

test('duplicate events and unchanged polls produce one evaluation and one wake', async () => {
  const c = await automatic();
  const [d, m] = c.members;
  await send(m, d, 'Review the diff.');
  await Promise.all([1, 2, 3, 4].map(() => observer.onSmartPickupMail(c.clusterId, m)));
  for (let i = 0; i < 3; i++) await observer.evaluateOnce(c.clusterId, m);
  assert.equal(calls.length, 1);
  assert.equal(woke.length, 1);
});

test('new mail during evaluation discards the stale result; the new mailbox is evaluated next', async () => {
  const c = await automatic();
  const [d, m] = c.members;
  await send(m, d, 'First.');
  answer = async () => { await send(m, d, 'Second, arrived during evaluation.'); return '{"action":"wake","reason":"assignment"}'; };
  const stale = await observer.evaluateOnce(c.clusterId, m);
  assert.deepEqual([stale?.outcome, stale?.reason], ['skipped', 'assignment:mail_changed']);
  assert.equal(woke.length, 0);
  answer = async () => '{"action":"wake","reason":"assignment"}';
  const fresh = await observer.evaluateOnce(c.clusterId, m);
  assert.equal(fresh?.outcome, 'woke');
  assert.equal(calls.length, 2);
  assert.equal(await mailbox.depthFor(m), 2);
});

test('member removal and disarm during evaluation never wake', async () => {
  const c = await automatic();
  const [d, m, other] = c.members;
  await send(m, d, 'Do the thing.');
  answer = async () => { await store.removeMember(c.clusterId, m); return '{"action":"wake","reason":"assignment"}'; };
  const removed = await observer.evaluateOnce(c.clusterId, m);
  assert.equal(removed?.outcome, 'skipped');
  assert.match(removed!.reason, /member_changed|unverifiable/);
  await send(other, d, 'Your turn.');
  answer = async () => { await smart.applyAutoPickup(c.clusterId, { mode: 'off' }, () => true, clock); return '{"action":"wake","reason":"assignment"}'; };
  const off = await observer.evaluateOnce(c.clusterId, other);
  assert.equal(off?.outcome, 'discarded');
  assert.equal(woke.length, 0);
});

test('STOP holds the mail a member had; new mail releases it; STOP during evaluation blocks the wake', async () => {
  const c = await automatic();
  const [d, m, other] = c.members;
  await send(m, d, 'Mail before STOP.');
  await observer.noteSmartPickupStop(m);
  const held = await observer.evaluateOnce(c.clusterId, m);
  assert.deepEqual([held?.reason, held?.outcome], ['stop_hold', 'skipped']);
  assert.equal(calls.length, 0, 'no evaluation while held');
  await send(m, d, 'New mail after STOP.');
  const released = await observer.evaluateOnce(c.clusterId, m);
  assert.equal(released?.outcome, 'woke');
  await send(other, d, 'Mail for the other member.');
  answer = async () => { await observer.noteSmartPickupStop(other); return '{"action":"wake","reason":"assignment"}'; };
  const during = await observer.evaluateOnce(c.clusterId, other);
  assert.deepEqual([during?.outcome, during?.reason], ['skipped', 'assignment:stop_hold']);
  assert.equal(woke.length, 1);
});

test('exhausted caps deny before dispatch; passing conditions keep the wake owed without a new evaluation', async () => {
  const c = await automatic({ wakesPerSession: 1 });
  const [d, a, b] = c.members;
  await send(a, d, 'Task for A.');
  assert.equal((await observer.evaluateOnce(c.clusterId, a))?.outcome, 'woke');
  await send(b, d, 'Task for B.');
  const capped = await observer.evaluateOnce(c.clusterId, b);
  assert.deepEqual([capped?.outcome, capped?.reason], ['skipped', 'assignment:limit_wakes_session']);
  assert.equal(woke.length, 1);
  assert.equal((await counters(c.clusterId)).wakesThisSession, 1, 'the session cap is never exceeded');

  const c2 = await automatic();
  const [d2, x] = c2.members;
  busy.add(x);
  await send(x, d2, 'Fix it.');
  observer.configureSmartPickupObserver({ isBusy: () => false });
  const blocked = await observer.evaluateOnce(c2.clusterId, x);
  observer.configureSmartPickupObserver({ isBusy: (id) => busy.has(id) });
  assert.deepEqual([blocked?.outcome, blocked?.reason], ['skipped', 'assignment:busy'], 'claim refused while the turn path sees the member busy');
  assert.equal((await counters(c2.clusterId)).wakesThisSession, 1, 'a refused claim still counts');
  busy.delete(x);
  const retried = await observer.evaluateOnce(c2.clusterId, x);
  assert.equal(retried?.outcome, 'woke', 'the owed wake is retried');
  assert.equal(calls.length, 3, 'without asking the evaluator again');

  await send(x, d2, 'Again soon after.');
  const cooled = await observer.evaluateOnce(c2.clusterId, x);
  assert.deepEqual([cooled?.outcome, cooled?.reason], ['skipped', 'assignment:cooldown'], 'the Rule-based cooldown also applies');
  clock += 60_000;
  assert.equal((await observer.evaluateOnce(c2.clusterId, x))?.outcome, 'woke');
  assert.equal(woke.length, 3);

  const c3 = await automatic({ maxChainDepth: 2 });
  const [d3, y] = c3.members;
  await send(y, d3, 'Deep chain.');
  await observer.onSmartPickupMail(c3.clusterId, y, 2);
  assert.equal(woke.filter((w) => w.wfid === y).length, 0, 'the chain-depth guard also applies');
});

test('ask raises one alert per mailbox; defer stands until it lapses or mail changes', async () => {
  const c = await automatic();
  const [d, m] = c.members;
  answer = async () => '{"action":"ask","reason":"ambiguous"}';
  await send(m, d, 'Who owns this?');
  await observer.evaluateOnce(c.clusterId, m);
  await observer.evaluateOnce(c.clusterId, m);
  assert.equal(asks.length, 1);
  await send(m, d, 'Also this.');
  await observer.evaluateOnce(c.clusterId, m);
  assert.equal(asks.length, 2, 'changed mail can alert again');
  assert.equal(woke.length, 0);

  const [, , n] = c.members;
  answer = async () => '{"action":"defer","reason":"ack_or_status"}';
  await send(n, d, 'Thanks.');
  await observer.evaluateOnce(c.clusterId, n);
  assert.equal(await observer.evaluateOnce(c.clusterId, n), null, 'defer stands');
  clock += 60_001;
  answer = async () => '{"action":"wake","reason":"question"}';
  assert.equal((await observer.evaluateOnce(c.clusterId, n))?.outcome, 'woke', 'a lapsed defer is evaluated again');
});

test('the sweep visits every idle member with mail in a stable order', async () => {
  const c = await automatic();
  const [d, a, b] = c.members;
  await send(a, d, 'For A.');
  await send(b, d, 'For B.');
  await observer.sweepSmartPickupMail();
  for (let i = 0; i < 50 && woke.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(woke.map((w) => w.wfid).sort(), [a, b].sort());
});


test('the configured chain limit also holds evaluator fallback', async () => {
  const c = await automatic({ maxChainDepth: 2 });
  const [director, member] = c.members;
  answer = async () => { throw new Error('offline'); };
  await send(member, director, 'Please handle this task.');
  await observer.onSmartPickupMail(c.clusterId, member, 2);
  const last = (await ledger.smartPickupSnapshot(c.clusterId, await sessionOf(c.clusterId), clock)).lastDecision;
  assert.equal(woke.length, 0);
  assert.equal(last?.outcome, 'fallback_skipped:depth_capped');
  assert.equal(last?.recipientWorkflowId, member);
});


test('a legacy default-armed session uses its original depth cap for dispatch', async () => {
  const c = await automatic();
  const [director, member] = c.members;
  const state = store.getClusterCached(c.clusterId)!;
  delete state.smartPickup!.limits;
  await send(member, director, 'Please review the assignment.');
  await observer.onSmartPickupMail(c.clusterId, member, 8);
  assert.equal(woke.length, 0);
  assert.equal((await ledger.smartPickupSnapshot(c.clusterId, await sessionOf(c.clusterId), clock)).lastDecision?.reason, 'assignment:depth_capped');
});
