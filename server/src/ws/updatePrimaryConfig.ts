import { allowedWorkflowEfforts, normalizedWorkflowEffort } from '../effortValidation.js';
import { sanitizeNativeSubagents } from '@arco/shared';
// `update_primary_config` handler — live per-tab edits to the primary worker's
// model / effort / account + the per-workflow toggles (transports, efficiency
// knobs, output style, remote opt-in). Split out of workflowHandlers.ts to keep
// that file under the size budget.
//
// Source-of-truth rule: each field is mirrored into BOTH the in-memory
// WorkflowState (wf.config / wf.primary, read by the next turn) AND meta.json
// (read on rehydrate). Keep the two blocks below in sync when adding a field.

import { WebSocket } from 'ws';
import { sanitizeOpenRouterParams, isAutoCompactionPolicy, normalizeAutoHandoff, normalizeOutputStyle, storedOutputStyle, type UpdatePrimaryConfigMessage } from '@arco/shared';
import { send, broadcastWorkflow, broadcastTransient } from '../server/broadcast.js';
import { workflows } from '../server/state.js';
import { capGoal } from '../providers/goalBlock.js';
import { normalizeGoalRunArm } from '../goalRun.js';
import { claimBusy, deriveAutoFold, deriveAutoHandoff, drainQueueIfIdle, releaseBusy, startSessionWatcher } from './turnEngine.js';
import { requireClaudeNativeAccount } from '../providerAccounts.js';
import { effectiveClaudeTransport } from '../claudeTransport.js';
import { readSettings } from '../settings.js';
import { updateMeta } from '../workflowMeta.js';
import { withFileLock } from '../atomicFile.js';
import { disposeProviderResources } from '../providers/index.js';
import { refreshHubReporting } from '../management/initHubLink.js';
import { buildPinnedSkillsBlock, resolvePinnedSkills, isValidSlug } from '../skills.js';
import { withClusterSkillLock } from '../clusterStore.js';
import { assertWorkflowSkillPins, uniqueSkillRefs } from '../clusterSkills.js';
import type { Session, WorkflowState } from '../workflows/types.js';

// STOP must not release an in-flight account save and let a new turn race it.
const updatingNativeAccount = new WeakSet<WorkflowState>();

export function isUpdatingNativeAccount(wf: WorkflowState): boolean {
  return updatingNativeAccount.has(wf);
}

export async function handleUpdatePrimaryConfig(
  ws: WebSocket,
  _session: Session,
  msg: UpdatePrimaryConfigMessage,
): Promise<void> {
  await withFileLock(`primary-config:${msg.workflowId}`, async () => {
    const wf = workflows.get(msg.workflowId);
    if (!wf) {
      send(ws, { type: 'error', message: `Unknown workflow ${msg.workflowId.slice(0, 8)}` });
      return;
    }

    const update = (account?: string) => {
      const apply = () => applyPrimaryConfig(ws, wf, msg, account);
      // Keep pin validation and publication under the cluster's pin lock.
      return msg.pinnedSkills !== undefined ? withClusterSkillLock(msg.workflowId, apply) : apply();
    };
    if (msg.providerAccountRef === undefined || wf.primary.provider !== 'claude') {
      await update();
      return;
    }

    let token: number | undefined;
    try {
      if (typeof msg.providerAccountRef !== 'string' || !msg.providerAccountRef) throw new Error('Choose a Claude Native account.');
      if (wf.busy) throw new Error('Wait for the current turn to finish before changing its account.');
      token = claimBusy(wf, false);
      updatingNativeAccount.add(wf);
      const account = await requireClaudeNativeAccount(msg.providerAccountRef);
      const settings = await readSettings(wf.config.workingDirectory);
      if (effectiveClaudeTransport({ ...wf.config, claudeTransport: msg.claudeTransport ?? wf.config.claudeTransport, ultracode: msg.ultracode ?? wf.config.ultracode }, settings) !== 'native') {
        throw new Error('Choose Claude Native before changing its account.');
      }
      if (workflows.get(msg.workflowId) !== wf) return;
      await update(account);
    } catch (err) {
      send(ws, { type: 'error', workflowId: msg.workflowId, message: err instanceof Error ? err.message : 'Could not select the Claude Native account.' });
      if (!wf.bootMaterialized) broadcastTransient(msg.workflowId, { type: 'workflow_config_synced', workflowId: msg.workflowId, config: wf.config });
    } finally {
      if (token !== undefined) {
        updatingNativeAccount.delete(wf);
        if (releaseBusy(wf, token, 'finished', false) && workflows.get(msg.workflowId) === wf) {
          void drainQueueIfIdle(msg.workflowId);
        }
      }
    }
  });
}

async function applyPrimaryConfig(
  ws: WebSocket,
  wf: WorkflowState,
  msg: UpdatePrimaryConfigMessage,
  nativeAccount?: string,
): Promise<void> {
  // A Native account switch publishes the account and all accompanying edits
  // only after validation and the single metadata write have succeeded.
  const config: WorkflowState['config'] = nativeAccount === undefined
    ? wf.config
    : { ...wf.config, providerAccountRef: nativeAccount, claudeTransport: 'native' };
  const primary = nativeAccount === undefined ? wf.primary : { ...wf.primary };
  const proposedModel = msg.model ?? primary.model;
  const allowedEfforts = allowedWorkflowEfforts(primary.provider, proposedModel, config.providerAccountRef);
  if (msg.effort !== undefined && !allowedEfforts.includes(msg.effort)) {
    const label = primary.provider === 'claude' ? 'Claude' : 'Provider';
    const message = `${label} effort must be ${allowedEfforts.join(', ')}; no settings were changed.`;
    if (nativeAccount !== undefined) throw new Error(message);
    send(ws, { type: 'error', workflowId: msg.workflowId, message });
    return;
  }
  if ((msg.model !== undefined || nativeAccount !== undefined) && msg.effort === undefined) {
    const next = normalizedWorkflowEffort(primary.provider, proposedModel, primary.effort, config.providerAccountRef);
    if (next !== primary.effort) msg = { ...msg, effort: next };
  }

  const proposedGoal = msg.goal === undefined ? config.goal : capGoal(msg.goal);
  const proposedGoalRun = msg.goalRun === undefined ? undefined : normalizeGoalRunArm(msg.goalRun, !!proposedGoal?.trim());
  if (typeof proposedGoalRun === 'string') {
    if (nativeAccount !== undefined) throw new Error(proposedGoalRun);
    send(ws, { type: 'error', workflowId: msg.workflowId, message: proposedGoalRun });
    return;
  }

  if (msg.autoCompaction !== undefined && msg.autoCompaction !== null && !isAutoCompactionPolicy(msg.autoCompaction)) {
    const message = 'Auto-compaction requires a boolean and an integer threshold from 30 to 95.';
    if (nativeAccount !== undefined) throw new Error(message);
    send(ws, { type: 'error', message });
    if (!wf.bootMaterialized) broadcastTransient(msg.workflowId, { type: 'workflow_config_synced', workflowId: msg.workflowId, config });
    return;
  }

  const previousCompaction = config.autoCompaction;
  if (msg.autoCompaction !== undefined && nativeAccount !== undefined) {
    config.autoCompaction = msg.autoCompaction === null ? undefined : { ...msg.autoCompaction };
  } else if (msg.autoCompaction !== undefined) {
    const saved = await withFileLock(`auto-compaction:${msg.workflowId}`, async () => {
      const next = msg.autoCompaction === null ? undefined : { ...msg.autoCompaction! };
      const previous = config.autoCompaction;
      const changed = next?.enabled !== previous?.enabled || next?.thresholdPercent !== previous?.thresholdPercent;
      if (!changed) return true;
      if (config.workingDirectory && !config.incognito) {
        try {
          const updated = await updateMeta(config.workingDirectory, msg.workflowId, (meta) => { meta.autoCompaction = next; });
          if (!updated) throw new Error('workflow metadata unavailable');
        } catch {
          send(ws, { type: 'error', workflowId: msg.workflowId, message: 'Could not save auto-compaction policy; the previous policy remains active.' });
          if (!wf.bootMaterialized) broadcastTransient(msg.workflowId, { type: 'workflow_config_synced', workflowId: msg.workflowId, config });
          return false;
        }
      }
      config.autoCompaction = next;
      announceAutoCompaction(msg.workflowId, next);
      return true;
    });
    if (!saved) return;
  }

  // Standing skill pins are a whole-set replacement. Resolve before persisting
  // so malformed / missing references never become durable config, and report
  // current prompt bytes for cost visibility. Bodies remain on disk and are
  // re-read at every turn; this snapshot is only the pin acknowledgement.
  let pinnedSkillsBroadcast: {
    skills: Array<{ scope: 'project' | 'global'; slug: string; name: string }>;
    bytes: number;
    missing: string[];
  } | undefined;
  if (msg.pinnedSkills !== undefined) {
    const requested = uniqueSkillRefs((Array.isArray(msg.pinnedSkills) ? msg.pinnedSkills : []).filter(ref => ref && (ref.scope === 'project' || ref.scope === 'global') && isValidSlug(ref.slug)));
    let resolved;
    try {
      await assertWorkflowSkillPins(msg.workflowId, config.workingDirectory, requested);
      resolved = await resolvePinnedSkills(requested, config.workingDirectory);
      const refs = resolved.skills.map(s => ({ scope: s.scope, slug: s.slug }));
      if (refs.length) config.pinnedSkills = refs;
      else delete config.pinnedSkills;
    } catch (err) {
      if (nativeAccount !== undefined) throw err;
      send(ws, { type: 'error', workflowId: msg.workflowId, message: err instanceof Error ? err.message : String(err) });
      return;
    }
    const block = buildPinnedSkillsBlock(resolved.skills);
    pinnedSkillsBroadcast = {
      skills: resolved.skills.map((s) => ({ scope: s.scope, slug: s.slug, name: s.name })),
      bytes: block.bytes,
      missing: [...resolved.missing, ...resolved.truncated],
    };
  }

  if (msg.model !== undefined) primary.model = msg.model;
  if (msg.effort !== undefined) primary.effort = msg.effort;
  if (msg.providerAccountRef !== undefined && nativeAccount === undefined) {
    if (wf.busy) {
      send(ws, { type: 'error', message: 'Cannot change account profile while a turn is running.' });
      return;
    }
    config.providerAccountRef = msg.providerAccountRef || undefined;
    disposeProviderResources(msg.workflowId);
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] provider.account updated → ${msg.providerAccountRef || 'default'}`);
  }

  // Update the auto-handoff config. Mirrors into config so the client
  // receives the updated config on next rehydrate. The compaction count of
  // the current conversation is kept: lowering N to or below it hands off at
  // the next turn boundary. A malformed value is ignored. The 0.1.4
  // percentages the tab already has are kept when the update leaves them out.
  const previous = config.autoHandoff;
  const raw: unknown = msg.autoHandoff;
  const autoHandoff = raw === undefined ? undefined
    : normalizeAutoHandoff(raw && typeof raw === 'object' ? { warnAt: previous?.warnAt, autoAt: previous?.autoAt, ...raw } : raw);
  const applyAutoHandoff = () => {
    const live = deriveAutoHandoff(config);
    wf.autoHandoff = { ...live, compactions: wf.autoHandoff?.compactions ?? 0, session: wf.autoHandoff?.session, fired: wf.autoHandoff?.fired ?? false };
  };
  if (autoHandoff) {
    config.autoHandoff = autoHandoff;
    if (nativeAccount === undefined) applyAutoHandoff();
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] auto-handoff updated → enabled=${autoHandoff.enabled} after=${autoHandoff.afterCompactions} compactions`);
  }

  // §2.1 — auto-fold config. Mirror into the live state (deriveAutoFold carries
  // the runtime fired/anti-thrash counters) so the next post-turn check honors
  // it without a reload.
  if (msg.autoFold !== undefined) {
    config.autoFold = { ...msg.autoFold };
    if (nativeAccount === undefined) wf.autoFold = deriveAutoFold(config);
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] auto-fold updated → enabled=${msg.autoFold.enabled} foldAt=${msg.autoFold.foldAt}%`);
  }

  // docs/GOTCHAS.md - arm / re-arm / disarm the north-star auto-continue.
  // Deliberately NOT mirrored into meta.json (see GoalRunStateMessage): the
  // run is in-memory, so a restart ends it. Validation uses the proposed goal
  // before any live setting changes, including a combined goal-and-arm request.
  let goalRunBroadcast: { enabled: boolean; total: number; remaining: number; tokensUsed: number; tokenBudget?: number } | undefined;
  if (msg.goalRun !== undefined) {
    const next = proposedGoalRun!;
    if (next.enabled) {
      config.goalRun = next;
    } else {
      delete config.goalRun;
    }
    goalRunBroadcast = next;
    console.log(
      `[arco] [${msg.workflowId.slice(0, 8)}] goal run ${next.enabled ? `armed → ${next.total} iteration(s)` : 'disarmed'}`,
    );
  }

  // Chat-only web access. Written unconditionally (cheap, and only chat turns
  // read it) so the toggle survives a provider swap on the same tab. Takes
  // effect on the next message — each turn recomputes chatWebArmed().
  if (msg.chatWebAccess !== undefined) {
    config.chatWebAccess = msg.chatWebAccess;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] chat.web updated → ${msg.chatWebAccess ? 'armed' : 'off'}`);
  }

  // Phase 6e — per-tab Codex transport. handleUserMessage prefers this over
  // the cascade so the toggle takes effect on the next operator turn without
  // touching settings.json. Honored only on Codex tabs; written for any
  // provider so a Handoff that swaps from claude→codex on the same tab still
  // sees the operator's pinned choice.
  if (msg.codexTransport !== undefined) {
    config.codexTransport = msg.codexTransport;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] codex.transport updated → ${msg.codexTransport}`);
  }
  if (msg.codexContextPolicy !== undefined) {
    config.codexContextPolicy = msg.codexContextPolicy;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] codex.context updated → ${msg.codexContextPolicy}`);
  }
  // Phase 7a — same shape for Claude. Honored only on Claude tabs but written
  // unconditionally so a Handoff that swaps from codex→claude on the same
  // tab still sees the operator's pinned choice.
  if (msg.claudeTransport !== undefined && nativeAccount === undefined) {
    config.claudeTransport = msg.claudeTransport;
    applyClaudeTransportWatcher(ws, msg.workflowId, wf);
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] claude.transport updated → ${msg.claudeTransport}`);
  }
  // docs/PROVIDERS.md - sticky ultracode toggle. We deliberately do NOT mutate
  // config.claudeTransport here: turnEngine forces 'cli' at turn time while
  // this is on, so the stored base transport stays intact and restores itself
  // when ultracode flips off. Takes effect on the next turn; reversible.
  if (msg.ultracode !== undefined) {
    config.ultracode = msg.ultracode;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] ultracode → ${msg.ultracode ? 'ON (CLI + Workflow + xhigh forced next turn)' : 'OFF'}`);
  }
  // Per-tab Claude Native web budget (server-tool max_uses). Clamp to a sane
  // range; 0/negative would disable web tools entirely, which is what the
  // posture picker is for — keep at least 1. Takes effect next turn.
  if (msg.webSearchMaxUses !== undefined) {
    const clamped = Math.max(1, Math.min(50, Math.round(msg.webSearchMaxUses)));
    config.webSearchMaxUses = clamped;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] web search budget → ${clamped}/turn`);
  }

  // Phase 7c-followup — Claude Native server-side compaction. Honored on
  // Native tabs only, but stored unconditionally so a transport flip
  // back to Native picks up the operator's last pinned value.
  if (msg.claudeNativeCompact !== undefined) {
    config.claudeNativeCompact = msg.claudeNativeCompact;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] claude.native.compact updated → ${msg.claudeNativeCompact}`);
  }
  if (msg.claudeNativeForceInterleavedThinkingBeta !== undefined) {
    config.claudeNativeForceInterleavedThinkingBeta = msg.claudeNativeForceInterleavedThinkingBeta;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] claude.native.force-interleaved-beta updated → ${msg.claudeNativeForceInterleavedThinkingBeta}`);
  }
  // Native Task defaults are captured at the next parent turn.
  if (msg.nativeSubagents !== undefined) {
    if (msg.nativeSubagents === null) delete config.nativeSubagents;
    else config.nativeSubagents = sanitizeNativeSubagents(msg.nativeSubagents);
  }
  // Adaptive-thinking display. Stored unconditionally so a CLI→Native
  // transport flip picks up the operator's last pinned value; only the
  // Native worker's buildThinkingParams reads it. Takes effect next turn.
  if (msg.claudeNativeThinkingDisplay !== undefined) {
    config.claudeNativeThinkingDisplay = msg.claudeNativeThinkingDisplay;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] claude.native.thinking-display updated → ${msg.claudeNativeThinkingDisplay}`);
  }
  // NATIVE_COMPACTION_PLAN Phase 3 — opt-in auto-continue after compaction.
  // Stored unconditionally so a transport flip back to Native picks up the
  // operator's last pinned value; only the Native compaction paths read it.
  if (msg.nativeCompactAutoContinue !== undefined) {
    config.nativeCompactAutoContinue = msg.nativeCompactAutoContinue;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] native.compact.auto-continue updated → ${msg.nativeCompactAutoContinue}`);
  }
  // docs/PROVIDERS.md - Native tool-result filter mode. Stored
  // unconditionally so a CLI→Native transport flip picks up the operator's
  // last pinned value; only honored on Native turns at handleUserMessage.
  if (msg.efficiencyToolFilter !== undefined) {
    config.efficiencyToolFilter = msg.efficiencyToolFilter;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] efficiency.tool-filter updated → ${msg.efficiencyToolFilter}`);
  }
  // docs/PROVIDERS.md - fact-force first-edit gate. Stored
  // unconditionally so a CLI→Native transport flip picks up the operator's
  // last pinned value; only honored on Native turns at handleUserMessage.
  if (msg.efficiencyFactForce !== undefined) {
    config.efficiencyFactForce = msg.efficiencyFactForce;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] efficiency.fact-force updated → ${msg.efficiencyFactForce}`);
  }
  // Config-protection write-gate. Stored unconditionally so a CLI→Native
  // transport flip picks up the operator's last pinned value; only honored
  // on Native turns (the gate lives in the Native worker's dispatchTool).
  if (msg.efficiencyConfigProtection !== undefined) {
    config.efficiencyConfigProtection = msg.efficiencyConfigProtection;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] efficiency.config-protection updated → ${msg.efficiencyConfigProtection}`);
  }
  // docs/PROVIDERS.md - opt-in sandbox tools. Stored
  // unconditionally so a CLI→Native flip picks up the last pinned
  // value; honored only on Native turns at handleUserMessage.
  if (msg.efficiencySandbox !== undefined) {
    config.efficiencySandbox = msg.efficiencySandbox;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] efficiency.sandbox updated → ${msg.efficiencySandbox}`);
  }
  // docs/PROVIDERS.md - operator-armed durable review gate. Stored unconditionally
  // so a transport flip picks up the last pinned value; honored only on Native
  // turns (the gate lives in the Native worker's dispatchTool).
  if (msg.reviewSafeMode !== undefined) {
    config.reviewSafeMode = msg.reviewSafeMode;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] review-safe-mode updated → ${msg.reviewSafeMode}`);
  }
  // docs/PROVIDERS.md - operator-armed terseness picker. Stored
  // unconditionally so a transport/provider flip picks up the last pinned
  // A stale client's 'lite' means 'plain' and 'caveman' means 'terse'; an
  // unknown value is ignored. meta.json stores the default (plain) as unset,
  // so 0.1.4 never reads a value it does not know.
  const outputStyle = msg.outputStyle !== undefined ? normalizeOutputStyle(msg.outputStyle) : undefined;
  if (outputStyle) {
    config.outputStyle = outputStyle;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] output-style updated → ${outputStyle}`);
  }
  // docs/GOTCHAS.md - operator-set persistent north-star. Trim + byte-cap;
  // empty / whitespace-only ⇒ clear (delete the field so pre-feature meta.json
  // stays byte-clean). We mutate config now (the next turn reads it) but DEFER
  // the goal_set broadcast until AFTER the meta.json write below — persist-then-
  // announce, so "goal_set observed ⇒ value already durable" holds and a client
  // (or the smoke) that reads meta.json on the event never races the disk write.
  // It's the ONLY event this handler emits, since the value carries a
  // definition-of-done worth logging (unlike the cosmetic toggles).
  let goalBroadcast: { goal: string | null; byteLen: number } | undefined;
  if (msg.goal !== undefined) {
    const capped = capGoal(msg.goal);
    if (capped) config.goal = capped;
    else delete config.goal;
    goalBroadcast = { goal: capped || null, byteLen: capped ? Buffer.byteLength(capped, 'utf8') : 0 };
  }
  // REMOTE_MANAGEMENT.md §1.4 — per-workflow hub opt-in (`REMOTE CONTINUATION`).
  // Default OFF. Flipping it re-pushes the hub snapshot + re-broadcasts
  // hub_link_status below so the VPS console and the header monitored-count
  // update immediately.
  let remoteEnabledChanged = false;
  if (msg.remoteEnabled !== undefined && msg.remoteEnabled !== config.remoteEnabled) {
    config.remoteEnabled = msg.remoteEnabled;
    remoteEnabledChanged = true;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] remote-enabled updated → ${msg.remoteEnabled}`);
  }
  // R1 §9.2 — remote-gates arming shares remoteEnabled's re-push semantics so
  // the console's gate buttons track the flip without waiting for the 4s tick.
  if (msg.remoteGatesEnabled !== undefined && msg.remoteGatesEnabled !== config.remoteGatesEnabled) {
    config.remoteGatesEnabled = msg.remoteGatesEnabled;
    remoteEnabledChanged = true;
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] remote-gates updated → ${msg.remoteGatesEnabled}`);
  }

  // docs/PROVIDERS.md - Ollama per-tab param preset blob. Stored
  // unconditionally (cheap; only Ollama turns read it) so a Handoff that swaps
  // to ollama on the same tab still sees the operator's pinned preset. The
  // blob is whole-replace, not a patch: the client sends the full edited
  // record so clearing a field is just dropping its key. PREFIX-CACHE note:
  // Ollama keys its prefix cache on request byte-stability, so the merged
  // `options` envelope must stay byte-stable across a workflow's turns. This
  // handler is the ONLY place the preset changes between turns — i.e. the
  // explicit operator-driven cache-invalidation event — so we log it the same
  // way the effort switch is logged. The next Ollama turn re-prefills its
  // prompt (one-time cost the operator opted into).
  if (msg.ollamaParams !== undefined) {
    config.ollamaParams = msg.ollamaParams;
    const keys = Object.keys(msg.ollamaParams).join(', ') || '(cleared)';
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] ollama.params updated → ${keys} (prefix cache invalidates next turn)`);
  }
  // OpenRouter options replace the whole blob too. Out-of-range numbers are
  // clamped and unknown keys dropped here, so the saved value is the sent one.
  if (msg.openrouterParams !== undefined) {
    const next = sanitizeOpenRouterParams(msg.openrouterParams);
    if (next) config.openrouterParams = next; else delete config.openrouterParams;
  }

  // Mirror into the wire-facing config too so rehydrate / snapshot reflects the
  // change; fields on WorkflowConfig and PrimaryConfig are the source of
  // truth together (derivePrimaryConfig reads from config).
  if (msg.model !== undefined) config.primaryModel = msg.model;
  if (msg.effort !== undefined) config.primaryEffort = msg.effort;

  const cwd = config.workingDirectory;
  const hasOtherConfig = Object.keys(msg).some((key) => key !== 'type' && key !== 'workflowId' && key !== 'autoCompaction');
  if (nativeAccount !== undefined && workflows.get(msg.workflowId) !== wf) return;
  if (cwd && hasOtherConfig && !config.incognito) {
    try {
      const saved = await updateMeta(cwd, msg.workflowId, (meta) => {
        if (msg.model !== undefined) meta.primaryModel = msg.model;
        if (msg.effort !== undefined) meta.primaryEffort = msg.effort;
        if (msg.providerAccountRef !== undefined) meta.providerAccountRef = config.providerAccountRef;
        if (autoHandoff) meta.autoHandoff = { ...autoHandoff };
        if (msg.autoFold !== undefined) meta.autoFold = { ...msg.autoFold };
        if (msg.codexTransport !== undefined) meta.codexTransport = msg.codexTransport;
        if (msg.codexContextPolicy !== undefined) meta.codexContextPolicy = msg.codexContextPolicy;
        if (nativeAccount !== undefined || msg.claudeTransport !== undefined) meta.claudeTransport = config.claudeTransport;
        if (nativeAccount !== undefined && msg.autoCompaction !== undefined) meta.autoCompaction = config.autoCompaction;
        if (msg.ultracode !== undefined) meta.ultracode = msg.ultracode;
        if (msg.webSearchMaxUses !== undefined) meta.webSearchMaxUses = config.webSearchMaxUses;
        if (msg.chatWebAccess !== undefined) meta.chatWebAccess = msg.chatWebAccess;

        if (msg.claudeNativeCompact !== undefined) {
          meta.claudeNativeCompact = msg.claudeNativeCompact;
          if (msg.claudeNativeCompact === true) {
            meta.claudeNativeCompactUserSetAt = Date.now();
          } else {
            delete meta.claudeNativeCompactUserSetAt;
          }
        }
        if (msg.claudeNativeForceInterleavedThinkingBeta !== undefined) meta.claudeNativeForceInterleavedThinkingBeta = msg.claudeNativeForceInterleavedThinkingBeta;
        if (msg.nativeSubagents !== undefined) {
          if (msg.nativeSubagents === null) delete meta.nativeSubagents;
          else meta.nativeSubagents = config.nativeSubagents;
        }
        if (msg.claudeNativeThinkingDisplay !== undefined) meta.claudeNativeThinkingDisplay = msg.claudeNativeThinkingDisplay;
        if (msg.nativeCompactAutoContinue !== undefined) meta.nativeCompactAutoContinue = msg.nativeCompactAutoContinue;
        if (msg.efficiencyToolFilter !== undefined) meta.efficiencyToolFilter = msg.efficiencyToolFilter;
        if (msg.efficiencyFactForce !== undefined) meta.efficiencyFactForce = msg.efficiencyFactForce;
        if (msg.efficiencyConfigProtection !== undefined) meta.efficiencyConfigProtection = msg.efficiencyConfigProtection;
        if (msg.efficiencySandbox !== undefined) meta.efficiencySandbox = msg.efficiencySandbox;
        if (msg.reviewSafeMode !== undefined) meta.reviewSafeMode = msg.reviewSafeMode;
        if (outputStyle) meta.outputStyle = storedOutputStyle(outputStyle);
        if (msg.goal !== undefined) {
          // Mirror the config decision above: capped text persists, blank clears.
          const capped = capGoal(msg.goal);
          if (capped) meta.goal = capped;
          else delete meta.goal;
        }
        if (msg.pinnedSkills !== undefined) {
          if (config.pinnedSkills?.length) {
            meta.pinnedSkills = config.pinnedSkills.map((s) => ({ ...s }));
          } else {
            delete meta.pinnedSkills;
          }
        }
        if (msg.remoteEnabled !== undefined) meta.remoteEnabled = msg.remoteEnabled;
        if (msg.remoteGatesEnabled !== undefined) meta.remoteGatesEnabled = msg.remoteGatesEnabled;
        if (msg.ollamaParams !== undefined) meta.ollamaParams = msg.ollamaParams;
        if (msg.openrouterParams !== undefined) {
          if (config.openrouterParams) meta.openrouterParams = config.openrouterParams; else delete meta.openrouterParams;
        }
        meta.lastActiveAt = Date.now();
      });
      if (!saved) throw new Error('workflow metadata unavailable');
    } catch (err) {
      console.error(`[arco] [${msg.workflowId.slice(0, 8)}] update_primary_config meta write failed:`, err);
      if (nativeAccount !== undefined) {
        throw new Error('Workflow settings could not be saved. The previous account and settings are still active.');
      }
      const message = 'Workflow settings could not be saved. Changes are temporary for this running tab and may be lost after restart. Retry the save when storage is available.';
      send(ws, { type: 'error', workflowId: msg.workflowId, message });
      broadcastWorkflow(msg.workflowId, { type: 'system_notice', workflowId: msg.workflowId, content: message });
      if (!wf.bootMaterialized) broadcastTransient(msg.workflowId, { type: 'workflow_config_synced', workflowId: msg.workflowId, config });
      if (remoteEnabledChanged) refreshHubReporting();
      return;
    }
  }

  if (nativeAccount !== undefined) {
    if (workflows.get(msg.workflowId) !== wf) return;
    wf.config = config;
    wf.primary = primary;
    if (autoHandoff) applyAutoHandoff();
    if (msg.autoFold !== undefined) wf.autoFold = deriveAutoFold(config);
    applyClaudeTransportWatcher(ws, msg.workflowId, wf);
    await disposeProviderResources(msg.workflowId).catch((err) => {
      console.error('Could not dispose previous provider resources:', err);
    });
    if (msg.autoCompaction !== undefined && (config.autoCompaction?.enabled !== previousCompaction?.enabled
      || config.autoCompaction?.thresholdPercent !== previousCompaction?.thresholdPercent)) {
      announceAutoCompaction(msg.workflowId, config.autoCompaction);
    }
  }

  // Persist-then-announce (see the north-star note above): the meta.json write
  // is durable now, so emit the goal_set event. Storage failures return above with an explicit temporary-setting notice.
  if (goalBroadcast) {
    broadcastWorkflow(msg.workflowId, {
      type: 'goal_set',
      workflowId: msg.workflowId,
      goal: goalBroadcast.goal,
      byteLen: goalBroadcast.byteLen,
    });
    console.log(`[arco] [${msg.workflowId.slice(0, 8)}] north-star ${goalBroadcast.goal ? `set → ${goalBroadcast.byteLen}B` : 'cleared'}`);
  }
  if (goalRunBroadcast) {
    broadcastWorkflow(msg.workflowId, {
      type: 'goal_run_state',
      workflowId: msg.workflowId,
      ...goalRunBroadcast,
    });
    broadcastWorkflow(msg.workflowId, {
      type: 'system_notice',
      workflowId: msg.workflowId,
      content: goalRunBroadcast.enabled
        ? `[GOAL RUN] Armed for ${goalRunBroadcast.total} iteration${goalRunBroadcast.total === 1 ? '' : 's'} toward the north star. ` +
          `A continuation turn fires after each settled turn; \`/goal run stop\` (or the chip) stops it.`
        : '[GOAL RUN] Disarmed. No further automatic turns.',
    });
  }
  if (pinnedSkillsBroadcast) {
    broadcastWorkflow(msg.workflowId, {
      type: 'pinned_skills_set',
      workflowId: msg.workflowId,
      ...pinnedSkillsBroadcast,
    });
    console.log(
      `[arco] [${msg.workflowId.slice(0, 8)}] pinned skills → ${pinnedSkillsBroadcast.skills.length} active (${pinnedSkillsBroadcast.bytes}B)` +
      (pinnedSkillsBroadcast.missing.length ? `; skipped ${pinnedSkillsBroadcast.missing.join(', ')}` : ''),
    );
  }

  // A remote-opt-in flip changes both the hub snapshot (this workflow now
  // appears/disappears in the VPS console) and the header monitored-count.
  // Re-push + re-broadcast at once. No-op when no hub is configured.
  if (remoteEnabledChanged) refreshHubReporting();

  // Mirrored browsers (server/src/workspace.ts) applied nothing locally — the
  // originating browser updated its job optimistically. Ship the resolved
  // config so every observer's CONFIG tab converges. Skipped for a
  // boot-materialized placeholder (missing client-only fields) until a
  // browser's rehydrate upgrades it. Transient (not in events.jsonl): a stale
  // config replayed after later non-config edits would regress the job; a
  // reconnecting browser takes the live config from workspace_snapshot instead.
  if (!wf.bootMaterialized) {
    broadcastTransient(msg.workflowId, { type: 'workflow_config_synced', workflowId: msg.workflowId, config });
  }

  console.log(`[arco] [${msg.workflowId.slice(0, 8)}] primary updated → ${primary.provider}:${primary.model}@${primary.effort}`);
}

function announceAutoCompaction(workflowId: string, next: WorkflowState['config']['autoCompaction']): void {
  broadcastWorkflow(workflowId, { type: 'system_notice', workflowId,
    content: next ? `[AUTO-COMPACT] Worker policy ${next.enabled ? `enabled at ${next.thresholdPercent}%` : 'disabled'}.` : '[AUTO-COMPACT] Worker policy cleared; cluster or legacy behavior applies.' });
}

function applyClaudeTransportWatcher(ws: WebSocket, workflowId: string, wf: WorkflowState): void {
  // The CLI-session JSONL watcher is CLI-transport-only (a Native tab's
  // transcript truth is events.jsonl; watching a stale CLI file painted
  // calibration-probe entries over real answers). A live
  // swap must move the watcher NOW, not at the next restart: stop it on the
  // native direction, (re)start it on the cli direction — nothing on the
  // normal turn path starts it (only create/rehydrate and handoff rotation
  // do), so without this a cli→native→cli round trip leaves it dead.
  if (wf.config.claudeTransport === 'native') {
    if (wf.sessionWatcher) {
      try { wf.sessionWatcher(); } catch { /* already disposed */ }
      wf.sessionWatcher = null;
    }
  } else if (wf.config.workingDirectory) {
    startSessionWatcher(workflowId, wf, wf.config.workingDirectory, ws);
  }
}
