// docs/ARCHITECTURE.md - Compare primitive WS handlers.
//
// Extracted from workflowHandlers.ts to keep that file under the 2000-line cap.
// Owns the request → fan-out, the operator vote, the operator-chosen synthesize
// follow-up, and cancel. The bounded-job fan-out itself lives in
// server/src/primitives/runCompare.ts (modeled on runReviewer/runResearch).

import { WebSocket } from 'ws';
import { COMPARE_MIN_LEGS, COMPARE_MAX_LEGS, DEFAULT_CLAUDE_NATIVE_ACCOUNT, isClaudeNativeProfileId, TERMINAL_CODEX_ACCOUNT, type CompareLegConfig } from '@arco/shared';
import { send } from '../server/broadcast.js';
import { workflows } from '../server/state.js';
import { requireClaudeNativeAccount, resolveProviderAccount } from '../providerAccounts.js';
import { buildReplyDraftTask, runCompare, spawnCompareLeg, type CompareRecord } from '../primitives/runCompare.js';
import { resolveClaudeTransport } from '../claudeTransport.js';
import type { Session } from '../workflows/types.js';

// Active races, keyed by compareId. Kept alive after the race settles so the
// operator vote can resolve the winning leg's identity and the optional
// synthesize follow-up can seed one more bounded leg with every answer. The
// durable audit trail is events.jsonl (the compare_* broadcasts); this map is
// just the in-memory join. A server restart mid-race drops it (vote/synthesize
// then fail loud — same posture as cancel_research's "no live worker" path).
// Upper bound on the excerpt and recent turns a second opinion carries.
const SECOND_OPINION_CONTEXT_MAX = 24 * 1024;

const activeCompares = new Map<string, CompareRecord>();

export async function resolveCompareLegs<T extends { provider: string; providerAccountRef?: string }>(
  legs: T[], resolve: (ref?: string) => Promise<{ profile: { id: string }; codexHome?: string } | null>, fallbackRef?: string,
): Promise<{ resolvedLegs: T[]; codexHomes: Array<string | undefined> }> {
  const resolutions = await Promise.all(legs.map(async (leg) => {
    if (leg.provider !== 'codex') return { leg, codexHome: undefined };
    const effectiveRef = leg.providerAccountRef ?? fallbackRef;
    const acct = await resolve(effectiveRef);
    if (effectiveRef && effectiveRef !== TERMINAL_CODEX_ACCOUNT && acct?.profile.id !== effectiveRef) {
      throw new Error('The selected Codex account is unavailable.');
    }
    return { leg: acct ? { ...leg, providerAccountRef: acct.profile.id } : effectiveRef === TERMINAL_CODEX_ACCOUNT ? { ...leg, providerAccountRef: effectiveRef } : leg, codexHome: acct?.codexHome };
  }));
  return { resolvedLegs: resolutions.map(result => result.leg), codexHomes: resolutions.map(result => result.codexHome) };
}

async function resolveCompareClaudeLeg(
  leg: CompareLegConfig,
  parentClaudeRef?: string,
  parentNativeRef?: string,
): Promise<CompareLegConfig> {
  if (leg.provider !== 'claude') return leg;
  const ref = leg.providerAccountRef ?? parentNativeRef;
  // An old CLI label or the tab's parked Native choice on CLI is not an
  // account selection for a Native request. An unavailable Native binding
  // must instead be refused, including a legacy label on a Native tab.
  const parked = !parentNativeRef && ref === parentClaudeRef;
  const native = ref !== undefined && !parked
    && (ref === parentNativeRef || ref === DEFAULT_CLAUDE_NATIVE_ACCOUNT || isClaudeNativeProfileId(ref));
  return { ...leg, providerAccountRef: native ? await requireClaudeNativeAccount(ref) : undefined };
}

// Fan ONE prompt out to N read-only legs. Resolves each leg's config like the
// reviewer/research paths (Codex legs get their account routed), clamps the leg
// count, and hands off to runCompare. Returns immediately; per-leg streaming +
// completion arrive via compare_* events.
export async function handleCompareRequest(
  ws: WebSocket,
  session: Session,
  msg: import('@arco/shared').CompareRequestMessage,
): Promise<void> {
  void session;
  const wf = workflows.get(msg.workflowId);
  if (!wf) {
    send(ws, { type: 'error', message: `Unknown workflow ${msg.workflowId.slice(0, 8)}` });
    return;
  }
  const cwd = wf.config.workingDirectory;
  if (!cwd) {
    send(ws, { type: 'error', message: 'Workflow has no working directory configured.' });
    return;
  }
  const replyDraft = msg.purpose === 'reply-draft';
  const contextText = replyDraft && typeof msg.context === 'string' ? msg.context.slice(-SECOND_OPINION_CONTEXT_MAX) : '';
  if (!msg.prompt?.trim() && !(replyDraft && contextText.trim())) {
    send(ws, { type: 'error', message: replyDraft ? 'Second opinion needs a question or a selected excerpt.' : 'Compare prompt is empty.' });
    return;
  }
  // Clamp the leg count to [MIN, MAX]. Fewer than MIN is not a race; more than
  // MAX bloats the fan-out and the grid.
  const legs = (msg.legs ?? []).slice(0, COMPARE_MAX_LEGS);
  if (legs.length < COMPARE_MIN_LEGS) {
    send(ws, { type: 'error', message: `Compare needs at least ${COMPARE_MIN_LEGS} legs.` });
    return;
  }

  // Resolve all bindings before dispatch. Only a matching provider may
  // inherit the parent tab's account.
  let selectedLegs: CompareLegConfig[];
  try {
    const parentClaudeRef = wf.primary.provider === 'claude' && legs.some(leg => leg.provider === 'claude')
      ? wf.config.providerAccountRef : undefined;
    const parentNativeRef = parentClaudeRef && await resolveClaudeTransport(wf, cwd) === 'native'
      ? parentClaudeRef : undefined;
    selectedLegs = await Promise.all(legs.map(leg => resolveCompareClaudeLeg(leg, parentClaudeRef, parentNativeRef)));
  } catch (err) {
    send(ws, { type: 'error', workflowId: msg.workflowId,
      message: err instanceof Error ? err.message : 'The selected Claude Native account is unavailable.' });
    return;
  }
  if (replyDraft && msg.fileAccess && selectedLegs.some(leg => leg.provider === 'claude' && leg.providerAccountRef)) {
    send(ws, { type: 'error', workflowId: msg.workflowId,
      message: 'Second Opinion with a Claude Native account uses text only. Turn off Let the models read project files and try again.' });
    return;
  }

  let resolved: Awaited<ReturnType<typeof resolveCompareLegs<CompareLegConfig>>>;
  try {
    const codexFallback = wf.primary.provider === 'codex' ? wf.config.providerAccountRef : undefined;
    resolved = await resolveCompareLegs(selectedLegs, ref => resolveProviderAccount('codex', ref, cwd), codexFallback);
  } catch {
    send(ws, { type: 'error', workflowId: msg.workflowId,
      message: 'A selected Codex account is unavailable. Check the account and try again.' });
    return;
  }
  const { resolvedLegs, codexHomes } = resolved;

  const record: CompareRecord = {
    compareId: '',
    prompt: msg.prompt,
    legs: resolvedLegs,
    blind: Boolean(msg.blind),
    answers: resolvedLegs.map(() => ''),
    ...(replyDraft ? { task: buildReplyDraftTask(msg.prompt ?? '', contextText, Boolean(msg.fileAccess)) } : {}),
  };

  const handle = runCompare(
    { workflowId: msg.workflowId, cwd, manager: wf.manager, broadcast: (m) => send(ws, m) },
    { prompt: msg.prompt, legs: resolvedLegs, blind: Boolean(msg.blind), codexHomes, record, ...(replyDraft ? { task: record.task, fileAccess: Boolean(msg.fileAccess), purpose: 'reply-draft' as const } : {}) },
  );
  record.compareId = handle.compareId;
  activeCompares.set(handle.compareId, record);

  console.log(`[arco] [${msg.workflowId.slice(0, 8)}] compare ${handle.compareId} started (${resolvedLegs.length} legs${msg.blind ? ', blind' : ''})`);
  handle.settled.then((r) => {
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] compare ${handle.compareId} settled (${r.succeededLegs}/${resolvedLegs.length} legs succeeded)`);
  }).catch((err) => {
    console.error(`[arco] compare ${handle.compareId} settle error:`, err);
  });
}

// Record the operator's winner pick. Operator action only — nothing auto-votes,
// no LLM judges. The broadcast lands in events.jsonl (the audit + replay trail)
// and carries the winner's identity so a blind-mode client can reveal it.
export function handleCompareVote(
  ws: WebSocket,
  msg: import('@arco/shared').CompareVoteMessage,
): void {
  const rec = activeCompares.get(msg.compareId);
  if (!rec) {
    send(ws, { type: 'error', message: `Unknown compare ${msg.compareId.slice(0, 12)} (likely server restart).` });
    return;
  }
  if (msg.winnerLegIndex < 0 || msg.winnerLegIndex >= rec.legs.length) {
    send(ws, { type: 'error', message: 'Vote references an out-of-range leg.' });
    return;
  }
  send(ws, {
    type: 'compare_vote_recorded',
    workflowId: msg.workflowId,
    compareId: msg.compareId,
    winnerLegIndex: msg.winnerLegIndex,
    winner: rec.legs[msg.winnerLegIndex],
    votedAt: Date.now(),
  });
  console.log(`[arco] [${msg.workflowId.slice(0, 8)}] compare ${msg.compareId} vote: leg ${msg.winnerLegIndex} (${rec.legs[msg.winnerLegIndex].provider}:${rec.legs[msg.winnerLegIndex].model})`);
}

// Operator-chosen synthesize follow-up: ONE more bounded read-only leg, run by
// the operator-named synthesizer agent, seeded with every leg's answer and
// asked to graft the best of the others onto a combined response. Streams into
// a fresh "synthesis" pane (legIndex == legs.length). NOT an automatic verdict —
// only fires when the operator clicks SYNTHESIZE.
export async function handleCompareSynthesize(
  ws: WebSocket,
  msg: import('@arco/shared').CompareSynthesizeMessage,
): Promise<void> {
  const wf = workflows.get(msg.workflowId);
  const rec = activeCompares.get(msg.compareId);
  if (!wf || !rec) {
    send(ws, { type: 'error', message: `Unknown compare ${msg.compareId.slice(0, 12)} (likely server restart).` });
    return;
  }
  const cwd = wf.config.workingDirectory;
  if (!cwd) {
    send(ws, { type: 'error', message: 'Workflow has no working directory configured.' });
    return;
  }
  const idx = msg.synthesizerLegIndex;
  if (idx < 0 || idx >= rec.legs.length) {
    send(ws, { type: 'error', message: 'Synthesize references an out-of-range leg.' });
    return;
  }
  let synthLeg = rec.legs[idx];
  // Seed the synthesizer with the prompt + every (non-empty) answer, labeled by
  // their position. No cross-leg session — this is a fresh bounded leg whose
  // ENTIRE input is this assembled brief.
  const answersBlock = rec.answers
    .map((a, i) => a.trim() ? `### Answer ${String.fromCharCode(65 + i)}\n\n${a.trim()}` : null)
    .filter(Boolean)
    .join('\n\n');
  const synthPrompt = `You are synthesizing the single best ${rec.task ? 'reply (written to the worker, ready to paste)' : 'response'} to a prompt from several independent answers below. Read them all, keep what each got right, drop what's wrong or redundant, and write ONE improved, self-contained answer. Do not mention that you are merging answers — just produce the best response.\n\n--- ORIGINAL PROMPT ---\n\n${rec.task ?? rec.prompt}\n\n--- CANDIDATE ANSWERS ---\n\n${answersBlock}`;

  let codexHome: string | undefined;
  if (synthLeg.provider === 'codex') {
    try {
      const resolved = await resolveCompareLegs([synthLeg], ref => resolveProviderAccount('codex', ref, cwd));
      synthLeg = resolved.resolvedLegs[0];
      codexHome = resolved.codexHomes[0];
    } catch {
      send(ws, { type: 'error', workflowId: msg.workflowId,
        message: 'The selected Codex account is unavailable. Check the account and try again.' });
      return;
    }
  }

  // Spawn directly (not via runCompare) so we can stamp the synthesis pane index
  // and reuse the SAME compareId for the events. Mirrors runCompare's leg spawn:
  // read-only, no tools, no shared session.
  const synthLegIndex = rec.legs.length; // panes 0..n-1 are originals; n is synthesis
  const legId = `${msg.compareId}-synth`;
  let collected = '';
  const legStartedAt = Date.now();
  send(ws, {
    type: 'compare_leg_delta', workflowId: msg.workflowId, compareId: msg.compareId,
    legIndex: synthLegIndex, text: '',
  });
  spawnCompareLeg(
    { cwd, workflowId: msg.workflowId, manager: wf.manager },
    synthLeg, { id: legId, task: synthPrompt, codexHome },
    (ev) => {
      if (ev.type === 'worker_text') {
        collected += ev.text;
        send(ws, { type: 'compare_leg_delta', workflowId: msg.workflowId, compareId: msg.compareId, legIndex: synthLegIndex, text: ev.text });
      } else if (ev.type === 'worker_system_notice') {
        send(ws, { type: 'system_notice', workflowId: msg.workflowId, content: ev.notice, authRecovery: ev.authRecovery });
      }
    },
  ).then((r) => {
    send(ws, {
      type: 'compare_leg_complete', workflowId: msg.workflowId, compareId: msg.compareId,
      legIndex: synthLegIndex, text: (collected.trim() || r.text || '').trim(),
      durationMs: Date.now() - legStartedAt, ...(r.error ? { error: r.error } : {}), completedAt: Date.now(),
    });
  }).catch((err) => {
    send(ws, {
      type: 'compare_leg_complete', workflowId: msg.workflowId, compareId: msg.compareId,
      legIndex: synthLegIndex, text: collected.trim(), durationMs: Date.now() - legStartedAt,
      error: err instanceof Error ? err.message : String(err), completedAt: Date.now(),
    });
  });
  console.log(`[arco] [${msg.workflowId.slice(0, 8)}] compare ${msg.compareId} synthesize via leg ${idx} (${synthLeg.provider}:${synthLeg.model})`);
}

// Cancel an in-flight race — kill every leg worker for this compare. Mirrors
// handleCancelResearch's kill path; the leg .then() emits compare_leg_complete
// with the kill's error so panes don't hang.
export function handleCancelCompare(ws: WebSocket, workflowId: string, compareId: string): void {
  const wf = workflows.get(workflowId);
  const rec = activeCompares.get(compareId);
  if (!wf || !rec) return;
  for (let i = 0; i < rec.legs.length; i++) wf.manager.kill(`${compareId}-leg${i}`);
  wf.manager.kill(`${compareId}-synth`);
  console.log(`[arco] [${workflowId.slice(0, 8)}] compare ${compareId} cancel requested`);
}
