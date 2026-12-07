import { remindBusyMember } from './clusterBusyReminder.js';
import { buildClusterAutoPickup, isAutoPickupAcknowledgement, sanitizeRulePickupLimits } from '@arco/shared';
import { RulePickupGuard } from './rulePickupGuard.js';
import { readFileSync } from 'node:fs';
import { atomicWriteFileSync } from './atomicFile.js';
import { join } from 'node:path';
// docs/PROTOCOL_CLUSTER.md - operator-armed auto-turn-on-mailbox detector.
//
// The four-question test (plan §2) is the gate:
//   1. Operator-initiated — per-cluster toggle, default OFF (absent in
//      meta.json ≡ disarmed; pre-5b clusters load disarmed).
//   2. Bounded by deterministic rules — fires only when:
//        • cluster has autoTurnOnMailboxEnabled === true
//        • recipient is idle (wf.busy === false)
//        • recipient has had no auto-turn fired in the last 20s (cooldown)
//        • cluster has fired < 10 auto-turns in the last 60s (rate cap)
//        • triggering peer message's chainDepth is below the configured cap
//      All caps are env-overridable for smoke (ARCO_CLUSTER_AUTO_TURN_*).
//   3. events.jsonl visible — cluster_auto_turn_fired { fired: true |
//      false, reason } rides through broadcastWorkflow on every fire AND on
//      every guard refusal. Skip events are rate-limited (1/min/cluster) so
//      a tight loop can't spam the log.
//   4. Reversible — operator toggles OFF; in-flight auto-turn finishes
//      normally; no more fire.
//
// Unlike clusterIdleNudger (which never sends a prompt to the worker — it
// only nudges the operator), THIS detector DOES dispatch a synthetic primary
// turn on the recipient. That's the whole point: it closes the UX gap where
// the operator has to manually wake every recipient. The deterministic guards are
// the price of safety; without them, peer→peer cascades would loop forever.
//
// ChainDepth propagation. peerOps.peerSend doesn't know about auto-turns —
// per the strict editing lane we don't modify clusterPeerOps.ts. Instead:
//   • Before firing an auto-turn for recipient R, the detector calls
//     `markAutoTurnDepth(R, parentDepth + 1)`. This stores the new depth
//     against R's workflowId.
//   • broadcastWorkflow intercepts every `peer_message_sent` event and
//     stamps `msg.chainDepth = currentAutoTurnDepth(senderWfid) ?? 0`
//     BEFORE persistAndStampSeq runs. So the next peer_send from R during
//     that auto-turn carries chainDepth = parentDepth + 1.
//   • On primary_turn_ended the depth is cleared.
// Operator-initiated turns never set the marker → chainDepth = 0 on the
// outbound peer_message_sent.

import * as clusterStore from './clusterStore.js';
import * as clusterMailbox from './clusterMailbox.js';
import type { ServerMessage } from '@arco/shared';
import { geminiPickupAllowed, isGeminiMember } from './geminiMembers.js';

export const GEMINI_AUTO_PICKUP_SKIP = 'Skipped a Gemini member: its mail waits for your NUDGE.';
export const GEMINI_MAIL_SKIP = 'Mail from a Gemini member waits for your NUDGE.';

// Per-recipient cooldown — once an auto-turn fires for R, the next auto-turn
// for R is suppressed until this many ms have passed. Prevents tight A↔B
// ping-pong even if the rate cap hasn't been reached.
export const AUTO_TURN_COOLDOWN_MS = (() => {
  const raw = process.env.ARCO_CLUSTER_AUTO_TURN_COOLDOWN_MS;
  if (!raw) return 20000;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 20000;
  return parsed;
})();

// Per-cluster rate cap — at most this many auto-turns fire in any rolling
// 60-second window across the entire cluster. A runaway loop hits this
// before it hits the depth cap when the loop is wide (many members).
export const AUTO_TURN_RATE_CAP_PER_MINUTE = (() => {
  const raw = process.env.ARCO_CLUSTER_AUTO_TURN_RATE_CAP_PER_MINUTE;
  if (!raw) return 10;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 10;
  return parsed;
})();

// Chain depth cap — peer_send messages produced during an auto-turn carry
// `chainDepth = parentDepth + 1`. The detector refuses to auto-turn on an
// incoming message whose chainDepth ≥ this cap. Operator-initiated peer_sends
// have chainDepth 0, so the first auto-turn lands at depth 1; if the
// recipient peer_sends as a result, depth=2; the next auto-turn lands at
// depth 2; the configured depth cap ends the chain.
export const AUTO_TURN_MAX_CHAIN_DEPTH = (() => {
  const raw = process.env.ARCO_CLUSTER_AUTO_TURN_MAX_CHAIN_DEPTH;
  if (!raw) return 8;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 8;
  return parsed;
})();

// Skip-event spam guard — at most this many cluster_auto_turn_fired events
// with fired=false fire from any single cluster per 60s. The operator gets
// the signal "the detector is rejecting auto-turns" without 100 entries
// landing in events.jsonl per minute when an enthusiastic peer loop is
// hammering against the depth cap.
const SKIP_EVENT_RATE_LIMIT_MS = 60000;

interface ClusterRateState {
  // Rolling 60s window of fire timestamps. Trimmed at the head on every
  // check.
  fireTimestamps: number[];
  // Last-skip-event emission per reason. Keeps the spam-guard per-reason so
  // a fresh class of refusal still produces one event even if another reason
  // recently fired.
  lastSkipAt: Map<string, number>;
}

const clusterState = new Map<string, ClusterRateState>();
const ruleGuard = new RulePickupGuard(
  (cluster) => { try { return readFileSync(join(clusterStore.clusterDir(cluster), 'rule-pickup-ledger.json'), 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; } },
  (cluster, content) => { atomicWriteFileSync(join(clusterStore.clusterDir(cluster), 'rule-pickup-ledger.json'), content, { mode: 0o600 }); },
);
const pendingChecks = new Set<string>();
// Members whose last turn ended in a terminal request_too_large. Automatic
// pickup stops waking them (their mail stays unread) until a turn succeeds or
// the member is dropped; a wake only adds to a history that is already too big.
const tooLargeMembers = new Set<string>();
export const MEMBER_BLOCKED_NOTICE = 'Its conversation is too large for the provider. Hand off or replace this member, then NUDGE it; its mail is kept.';
// Provider rejections that repeat for as long as the stored conversation stays
// the same size: Anthropic's request_too_large (413), its total-text-bytes
// limit (400 invalid_request_error), and context-window overflows.
const OVERSIZE_ERROR = /request_too_large|too many total text bytes|prompt is too long|context[ _]length|exceeds? the (?:maximum )?context/i;
export function isOversizeError(error: string): boolean { return OVERSIZE_ERROR.test(error); }
export function noteTurnOutcome(workflowId: string, error?: string | null): void {
  if (error && isOversizeError(error)) tooLargeMembers.add(workflowId);
  else if (!error) tooLargeMembers.delete(workflowId);
}
export function isMemberBlocked(workflowId: string): boolean { return tooLargeMembers.has(workflowId); }
export function resumeRulePickup(clusterId: string): void { ruleGuard.resume(clusterId); }
export function resetRulePickup(clusterId: string): void { ruleGuard.reset(clusterId); }
export function interruptRulePickup(clusterId: string, member?: string): void { if (clusterStore.isAutoTurnOnMailboxEnabled(clusterId)) { try { ruleGuard.interrupt(clusterId, member); } catch (error) { console.error('[arco] Rule-based pickup ledger unavailable:', error); } } }
export function rulePickupWorkChanged(clusterId: string): void { if (clusterStore.isAutoTurnOnMailboxEnabled(clusterId)) { try { ruleGuard.changed(clusterId); } catch (error) { console.error('[arco] Rule-based pickup ledger unavailable:', error); } } }
export function rulePickupStatus(clusterId: string) { try { return ruleGuard.snapshot(clusterId); } catch { return { wakes: 0, budgetPaused: true, ledgerUnavailable: true }; } }


interface MemberState {
  // ms-epoch of the last auto-turn fired for this member, used for the
  // cooldown gate. Undefined ≡ never auto-turned.
  lastFiredAt?: number;
  // ChainDepth currently in flight for this member's auto-turn. Set by
  // `markAutoTurnDepth` immediately before dispatch and cleared by
  // `clearAutoTurnDepth` on primary_turn_ended. broadcastWorkflow reads
  // this when stamping peer_message_sent.chainDepth.
  currentAutoTurnDepth?: number;
}

const memberState = new Map<string, MemberState>();
// Highest chain depth among mail a member has not yet acted on, as Smart
// pickup keeps it (smartPickupObserver.ts depthSeen). The resume sweeps
// re-enter the detector with this depth, so mail held by the chain-depth cap
// stays held instead of waking the member at depth 0 a few seconds later.
// Cleared when the member's next turn starts (that turn reads its mail) and
// when an auto-turn fires for it.
const pendingDepth = new Map<string, number>();

let broadcastWorkflowFn: ((workflowId: string, msg: ServerMessage) => void) | undefined;
let dispatchAutoTurnFn: ((workflowId: string, content: string) => void) | undefined;
let hasClusterToolsFn: ((workflowId: string, clusterId: string) => boolean) | undefined;
let dispatchBusyReminderFn: ((workflowId: string, content: string, allow?: () => boolean) => Promise<boolean>) | undefined;
let isBusyFn: ((workflowId: string) => boolean) | undefined;
let resolveMembersFn: (() => Map<string, { workflowId: string; busy: boolean }[]> | undefined) | undefined;
let sweepTimer: NodeJS.Timeout | undefined;

// Resume-sweep cadence. The cooldown is 20s by default, so a 5s sweep gives
// up to 4 retry chances per cooldown window — enough to catch members that
// idled with stale mail without spamming the rate cap.
const SWEEP_INTERVAL_MS = (() => {
  const raw = process.env.ARCO_CLUSTER_AUTO_TURN_SWEEP_INTERVAL_MS;
  if (!raw) return 5000;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 500) return 5000;
  return parsed;
})();

export function configure(opts: {
  broadcastWorkflow: (workflowId: string, msg: ServerMessage) => void;
  dispatchAutoTurn: (workflowId: string, content: string) => void;
  isBusy: (workflowId: string) => boolean;
  hasClusterTools?: (workflowId: string, clusterId: string) => boolean;
  dispatchBusyReminder?: (workflowId: string, content: string, allow?: () => boolean) => Promise<boolean>;
  resolveMembers?: () => Map<string, { workflowId: string; busy: boolean }[]> | undefined;
}): void {
  broadcastWorkflowFn = opts.broadcastWorkflow;
  dispatchAutoTurnFn = opts.dispatchAutoTurn;
  isBusyFn = opts.isBusy;
  dispatchBusyReminderFn = opts.dispatchBusyReminder;
  hasClusterToolsFn = opts.hasClusterTools;
  if (opts.resolveMembers) resolveMembersFn = opts.resolveMembers;
}

// Resume-sweep poller. Covers gaps the event path can't:
//   • messages landed while recipient was busy AND `primary_turn_ended` already
//     fired before our event-driven re-entry was wired
//   • server restart with pending mail + idle recipient (no turn_ended ever
//     fires)
//   • operator just flipped auto-pickup ON with stale messages already sitting
// Walks every auto-pickup-enabled cluster, finds idle members with mailbox
// depth ≥ 1, and re-enters the detector with the highest chain depth of that
// member's pending mail (0 for mail sent by operator turns). The depth cap,
// cooldown and rate-cap guards still apply: mail held by the depth cap stays
// held, and a member auto-turned in the last 20s gets a `cooldown` skip.
export function start(): void {
  if (sweepTimer) return;
  sweepTimer = setInterval(() => {
    void sweep();
  }, SWEEP_INTERVAL_MS);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();
}

export function stop(): void {
  if (!sweepTimer) return;
  clearInterval(sweepTimer);
  sweepTimer = undefined;
}

async function sweep(): Promise<void> {
  if (!resolveMembersFn || !isBusyFn) return;
  const membersByCluster = resolveMembersFn();
  if (!membersByCluster) return;
  for (const clusterId of clusterStore.listKnownClusterIds()) {
    await pickupWaitingMail(clusterId, membersByCluster.get(clusterId));
  }
}

// Resume uses the same scan as the periodic sweep, including every normal
// guard and budget. Never reset the Rule-based ledger to resume an operator pause.
export async function pickupWaitingMail(clusterId: string, liveMembers = resolveMembersFn?.()?.get(clusterId)): Promise<void> {
  if (!isBusyFn || !clusterStore.isAutoPickupWaking(clusterId) || clusterStore.isAutoPickupPaused(clusterId) || !liveMembers) return;
  for (const m of liveMembers) {
    if (!clusterStore.isMemberPeerEnabled(clusterId, m.workflowId)) continue;
    if (m.busy) {
      if (!isGeminiMember(m.workflowId) && dispatchBusyReminderFn) await remindBusyMember(clusterId,m.workflowId,{isBusy:isBusyFn,hasClusterTools:hasClusterToolsFn,dispatch:dispatchBusyReminderFn});
      continue;
    }
    if (!clusterStore.isAutoTurnOnMailboxEnabled(clusterId)) continue;
    const pending = (await clusterMailbox.peek(m.workflowId).catch(() => [])).filter((p) => p.fromGemini !== true);
    if (pending.length === 0) continue;
    onPeerMessageSent({
      clusterId,
      senderWfid: pending[0].fromWorkflowId,
      recipientWfid: m.workflowId,
      incomingChainDepth: heldMailDepth(m.workflowId, pending),
    });
  }
}

function getClusterState(clusterId: string): ClusterRateState {
  let s = clusterState.get(clusterId);
  if (!s) {
    s = { fireTimestamps: [], lastSkipAt: new Map() };
    clusterState.set(clusterId, s);
  }
  return s;
}

function getMemberState(workflowId: string): MemberState {
  let s = memberState.get(workflowId);
  if (!s) {
    s = {};
    memberState.set(workflowId, s);
  }
  return s;
}

// Trim fire timestamps older than 60s. Called at the head of every guard
// check so the rate-cap check is O(window-size).
function trimWindow(state: ClusterRateState, now: number): void {
  const cutoff = now - 60000;
  while (state.fireTimestamps.length > 0 && state.fireTimestamps[0] < cutoff) {
    state.fireTimestamps.shift();
  }
}

// broadcastWorkflow reads this when stamping peer_message_sent.chainDepth.
// Returns the in-flight auto-turn depth for the SENDER workflow (i.e., the
// recipient of a prior auto-turn who is now itself sending). 0 for
// operator-initiated turns (no marker set).
export function currentAutoTurnDepth(workflowId: string): number {
  return memberState.get(workflowId)?.currentAutoTurnDepth ?? 0;
}

// Clear the auto-turn marker for a member. Called from broadcastWorkflow
// when primary_turn_ended fires for this member. The next operator turn
// starts at depth 0, the next auto-turn dispatch re-sets the marker.
export function clearAutoTurnDepth(workflowId: string): void {
  const s = memberState.get(workflowId);
  if (s) s.currentAutoTurnDepth = undefined;
}

// Drop a workflow from the per-member state when it leaves all clusters or
// the cluster is deleted. Mirrors clusterIdleNudger.dropMember.
export function dropMember(workflowId: string): void {
  memberState.delete(workflowId);
  pendingDepth.delete(workflowId);
  tooLargeMembers.delete(workflowId);
}

// Chain depth the resume sweeps use for a member's pending mail.
export function pendingChainDepth(workflowId: string): number {
  return pendingDepth.get(workflowId) ?? 0;
}

// Chain depth of held mail for the resume sweeps (turn end and periodic). A
// peer_send writes the mail file first and broadcasts peer_message_sent
// after, and only the broadcast records the depth (pendingDepth). Mail found
// in between still comes from a sender whose turn is running, so the depth
// that turn stamps on its peer_message_sent counts too. Without it the resume
// treated such mail as depth 0, and a loop held at the depth cap started over
// at depth 1. A sender's marker can only be higher than its older mail's
// depth, which holds that mail until the sender's turn ends.
export function heldMailDepth(workflowId: string, pending: ReadonlyArray<{ fromWorkflowId: string }>): number {
  let depth = pendingChainDepth(workflowId);
  for (const m of pending) depth = Math.max(depth, currentAutoTurnDepth(m.fromWorkflowId));
  return depth;
}

// The member's turn started: it reads its mailbox, so held mail no longer
// carries a chain depth.
export function onMemberTurnStarted(workflowId: string): void {
  pendingDepth.delete(workflowId);
}

// Drop a cluster's transient rate state. Called on cluster deletion.
export function dropCluster(clusterId: string): void {
  clusterState.delete(clusterId);
  ruleGuard.drop(clusterId);
}

// Emit a skip event (cluster_auto_turn_fired { fired: false }) if the
// rate-limit for skip events permits. The fired-true path bypasses this guard.
function emitSkip(
  clusterId: string,
  recipientWfid: string,
  senderWfid: string,
  chainDepth: number,
  reason: 'rate_capped' | 'depth_capped' | 'cooldown' | 'recipient_busy' | 'disabled' | 'ack_only' | 'budget_paused' | 'member_capped' | 'pair_paused' | 'operator_send_only' | 'gemini_mail' | 'member_blocked',
  now: number,
  notice?: string,
): void {
  if (!broadcastWorkflowFn) return;
  const cs = getClusterState(clusterId);
  const lastSkip = cs.lastSkipAt.get(reason) ?? 0;
  if (now - lastSkip < SKIP_EVENT_RATE_LIMIT_MS) return;
  cs.lastSkipAt.set(reason, now);
  const msg: ServerMessage = {
    type: 'cluster_auto_turn_fired',
    clusterId,
    workflowId: recipientWfid,
    sender: senderWfid,
    chainDepth,
    reason,
    ...(notice ? { notice } : {}),
    fired: false,
  };
  broadcastWorkflowFn(recipientWfid, msg);
}

// Public entry point — called from broadcastWorkflow's `peer_message_sent`
// branch (server/src/index.ts). The detector runs synchronously against the
// in-memory cluster + member state, dispatches via the configured callback
// when all guards pass, and emits the audit event either way.
//
// `incomingChainDepth` is the chainDepth carried on the just-broadcast
// peer_message_sent (stamped by broadcastWorkflow from
// `currentAutoTurnDepth(senderWfid)`). The detector treats undefined as 0
// per the operator-initiated default.
export function onPeerMessageSent(opts: {
  clusterId: string;
  senderWfid: string;
  recipientWfid: string;
  incomingChainDepth: number;
}): void {
  const geminiRecipient = isGeminiMember(opts.recipientWfid);
  const recipientHeld = geminiRecipient && !geminiPickupAllowed(opts.recipientWfid);
  if (recipientHeld || isGeminiMember(opts.senderWfid)) {
    if (clusterStore.isAutoTurnOnMailboxEnabled(opts.clusterId) && !clusterStore.isAutoPickupPaused(opts.clusterId)) {
      emitSkip(opts.clusterId, opts.recipientWfid, opts.senderWfid, opts.incomingChainDepth, recipientHeld ? 'operator_send_only' : 'gemini_mail', Date.now(), recipientHeld ? GEMINI_AUTO_PICKUP_SKIP : GEMINI_MAIL_SKIP);
    }
    return;
  }
  if (!geminiRecipient && isBusyFn && dispatchBusyReminderFn) void remindBusyMember(opts.clusterId,opts.recipientWfid,{isBusy:isBusyFn,hasClusterTools:hasClusterToolsFn,dispatch:dispatchBusyReminderFn});
  if (!clusterStore.isAutoTurnOnMailboxEnabled(opts.clusterId)) return;
  if (opts.incomingChainDepth > pendingChainDepth(opts.recipientWfid)) pendingDepth.set(opts.recipientWfid, opts.incomingChainDepth);
  if (!clusterStore.isMemberPeerEnabled(opts.clusterId, opts.recipientWfid)) return;
  if (clusterStore.isAutoPickupPaused(opts.clusterId)) return;
  try { ruleGuard.mail(opts.clusterId, opts.senderWfid, opts.recipientWfid); } catch (error) { console.error('[arco] Rule-based pickup ledger unavailable:', error); return; }
  const key = `${opts.clusterId}:${opts.recipientWfid}`;
  if (pendingChecks.has(key)) return;
  pendingChecks.add(key);
  void clusterMailbox.peek(opts.recipientWfid).then((all) => {
    const pending = all.filter((m) => m.fromGemini !== true);
    if (pending.length === 0) return;
    if (pending.every((m) => !m.artifacts?.length && isAutoPickupAcknowledgement(m.content))) {
      emitSkip(opts.clusterId, opts.recipientWfid, opts.senderWfid, opts.incomingChainDepth, 'ack_only', Date.now());
      return;
    }
    fireRulePickup(opts);
  }).catch(() => { /* Unreadable mail never triggers a turn. */ }).finally(() => { pendingChecks.delete(key); });
}

export function debugRulePickup(opts: { clusterId: string; senderWfid: string; recipientWfid: string; incomingChainDepth: number }): void { fireRulePickup(opts); }

function fireRulePickup(opts: { clusterId: string; senderWfid: string; recipientWfid: string; incomingChainDepth: number }): void {
  if (!broadcastWorkflowFn || !dispatchAutoTurnFn || !isBusyFn) return;
  const { clusterId, senderWfid, recipientWfid, incomingChainDepth } = opts;
  if (!clusterStore.isMemberPeerEnabled(clusterId, recipientWfid)) return;
  const now = Date.now();

  if (isGeminiMember(recipientWfid) && !geminiPickupAllowed(recipientWfid)) {
    emitSkip(clusterId, recipientWfid, senderWfid, incomingChainDepth, 'operator_send_only', now, GEMINI_AUTO_PICKUP_SKIP);
    return;
  }

  if (isMemberBlocked(recipientWfid)) {
    emitSkip(clusterId, recipientWfid, senderWfid, incomingChainDepth, 'member_blocked', now, MEMBER_BLOCKED_NOTICE);
    return;
  }

  // Guard 0: cluster toggle armed. Most clusters won't have this on; the
  // gate is the first check so the hot path is one map lookup when off.
  if (!clusterStore.isAutoTurnOnMailboxEnabled(clusterId) || clusterStore.isAutoPickupPaused(clusterId)) return;

  // Guard 1: depth cap. An incoming chainDepth of (cap - 1) is the last one
  // we'll auto-turn on; the auto-turn it produces will land at cap, so the
  // recipient's outbound peer_sends would carry chainDepth = cap (skipped).
  const limits = sanitizeRulePickupLimits(clusterStore.getClusterCached(clusterId)?.rulePickupLimits);
  const depthLimit = process.env.ARCO_CLUSTER_AUTO_TURN_MAX_CHAIN_DEPTH ? AUTO_TURN_MAX_CHAIN_DEPTH : limits.maxChainDepth;
  if (incomingChainDepth >= depthLimit) {
    emitSkip(clusterId, recipientWfid, senderWfid, incomingChainDepth, 'depth_capped', now);
    return;
  }

  // Guard 2: recipient idle. We never auto-turn over an in-flight turn —
  // the operator's existing follow-up queue path covers mid-turn delivery.
  if (isBusyFn(recipientWfid)) {
    emitSkip(clusterId, recipientWfid, senderWfid, incomingChainDepth, 'recipient_busy', now);
    return;
  }

  // Guard 3: per-recipient cooldown.
  const ms = getMemberState(recipientWfid);
  if (ms.lastFiredAt !== undefined && now - ms.lastFiredAt < AUTO_TURN_COOLDOWN_MS) {
    emitSkip(clusterId, recipientWfid, senderWfid, incomingChainDepth, 'cooldown', now);
    return;
  }

  // Guard 4: per-cluster rate cap (rolling 60s).
  const cs = getClusterState(clusterId);
  trimWindow(cs, now);
  if (cs.fireTimestamps.length >= AUTO_TURN_RATE_CAP_PER_MINUTE) {
    emitSkip(clusterId, recipientWfid, senderWfid, incomingChainDepth, 'rate_capped', now);
    return;
  }

  const wasBudgetPaused = ruleGuard.snapshot(clusterId).budgetPaused;
  const problem = ruleGuard.admit(clusterId, senderWfid, recipientWfid, limits, now);
  if (problem) {
    const notice = problem === 'budget_paused' && !wasBudgetPaused ? 'Wake budget reached. Select RESET BUDGET beside AUTO-PICKUP.' : undefined;
    emitSkip(clusterId, recipientWfid, senderWfid, incomingChainDepth, problem, now, notice); return;
  }
  const pauses = ruleGuard.stamp(clusterId, senderWfid, recipientWfid, limits, now);
  const notices = [
    ...(pauses.budgetPaused ? ['Wake budget reached. Select RESET BUDGET beside AUTO-PICKUP.'] : []),
    ...(pauses.pairPaused ? [`Alternating wakes paused between ${clusterStore.displayNameFor(senderWfid)} and ${clusterStore.displayNameFor(recipientWfid)}.`] : []),
  ];

  // All guards pass — fire. Mark the new depth BEFORE dispatch so the
  // peer_send broadcast hook in broadcastWorkflow can read it during the
  // recipient's turn. Stamp the cooldown timestamp + rate-cap entry.
  const newDepth = incomingChainDepth + 1;
  ms.lastFiredAt = now;
  ms.currentAutoTurnDepth = newDepth;
  cs.fireTimestamps.push(now);
  pendingDepth.delete(recipientWfid);

  const fireMsg: ServerMessage = {
    type: 'cluster_auto_turn_fired',
    clusterId,
    workflowId: recipientWfid,
    sender: senderWfid,
    chainDepth: newDepth,
    reason: 'mailbox_arrival',
    ...(notices.length ? { notice: notices.join(' ') } : {}),
    fired: true,
  };
  // The event lands on the recipient's workflow channel — that's the side
  // of interest (the audit row sits with the rest of the recipient's turn).
  broadcastWorkflowFn(recipientWfid, fireMsg);

  // Dispatch the synthetic primary turn. The prompt is the operator-
  // equivalent body documented in docs/PROTOCOL_CLUSTER.md; the recipient's
  // worker.ts treats it like any other user_message (pre-turn mailbox drain
  // fires first, then this prompt runs).
  //
  // Defer via setImmediate so the dispatch path can't re-enter the broadcast
  // chain that triggered us. The current call stack is mid-broadcast for
  // the original peer_message_sent — handleUserMessage may emit its own
  // broadcasts (user_message_echo, primary_turn_started) which would then
  // run through broadcastWorkflow synchronously. Pushing to the next tick
  // lets the outer broadcast unwind cleanly first.
  const prompt = buildClusterAutoPickup(clusterStore.getEfficiencyLevel(clusterId), clusterStore.getMemberRole(clusterId, recipientWfid));
  const dispatch = dispatchAutoTurnFn;
  setImmediate(() => {
    try {
      if (!clusterStore.isMemberPeerEnabled(clusterId, recipientWfid) || !clusterStore.isAutoTurnOnMailboxEnabled(clusterId) || clusterStore.isAutoPickupPaused(clusterId) || isBusyFn?.(recipientWfid)) return;
      dispatch(recipientWfid, prompt);
      } catch (err) {
      // Dispatch failure leaves the cooldown + rate-cap entries in place
      // (intentional — we still consumed the budget; the operator can see
      // the dropped fire via the absence of a corresponding primary_turn_started
      // following the cluster_auto_turn_fired event).
      console.error(`[arco] auto-turn dispatch failed for ${recipientWfid.slice(0, 8)}:`, err);
    }
  });
}

// Smart AUTO-PICKUP wakes share the Rule-based guards: chain depth,
// per-recipient cooldown and the per-cluster per-minute ceiling. Check first,
// stamp only when the wake is actually admitted.
export function smartChainDepthLimit(configured: number): number {
  return process.env.ARCO_CLUSTER_AUTO_TURN_MAX_CHAIN_DEPTH ? AUTO_TURN_MAX_CHAIN_DEPTH : configured;
}

export function sharedGuardProblem(clusterId: string, recipientWfid: string, incomingChainDepth: number, now = Date.now(), depthLimit = AUTO_TURN_MAX_CHAIN_DEPTH): 'depth_capped' | 'cooldown' | 'rate_capped' | 'member_blocked' | null {
  if (isMemberBlocked(recipientWfid)) return 'member_blocked';
  if (incomingChainDepth >= depthLimit) return 'depth_capped';
  const ms = getMemberState(recipientWfid);
  if (ms.lastFiredAt !== undefined && now - ms.lastFiredAt < AUTO_TURN_COOLDOWN_MS) return 'cooldown';
  const cs = getClusterState(clusterId);
  trimWindow(cs, now);
  if (cs.fireTimestamps.length >= AUTO_TURN_RATE_CAP_PER_MINUTE) return 'rate_capped';
  return null;
}

export function stampSharedGuards(clusterId: string, recipientWfid: string, incomingChainDepth: number, now = Date.now()): void {
  const ms = getMemberState(recipientWfid);
  ms.lastFiredAt = now;
  ms.currentAutoTurnDepth = incomingChainDepth + 1;
  getClusterState(clusterId).fireTimestamps.push(now);
}

// Test/debug surface — dump in-memory state for the smoke harness.
export function _peekState(): {
  clusters: Array<{ clusterId: string; firesInWindow: number }>;
  members: Array<{ workflowId: string; lastFiredAt?: number; currentAutoTurnDepth?: number }>;
} {
  const now = Date.now();
  return {
    clusters: Array.from(clusterState.entries()).map(([clusterId, s]) => {
      const cutoff = now - 60000;
      return {
        clusterId,
        firesInWindow: s.fireTimestamps.filter((t) => t >= cutoff).length,
      };
    }),
    members: Array.from(memberState.entries()).map(([workflowId, s]) => ({
      workflowId,
      lastFiredAt: s.lastFiredAt,
      currentAutoTurnDepth: s.currentAutoTurnDepth,
    })),
  };
}
