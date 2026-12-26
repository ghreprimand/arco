import { HOSTED_API, isHostedApiProvider } from '@arco/shared';
import { normalizedWorkflowEffort } from '../effortValidation.js';
import { resolveWorkflowSkillPins } from '../clusterSkills.js';
import { ensureWorkflowMetadata, providerConversationState, saveProviderSession, announceReplacementConversation, markConversationReading, reportHistoryLoadFailure } from '../providerConversation.js';
import { mintHandoffHistoryCapability } from '../http/handoffHistoryRoutes.js';
import { deliverAfterTurnRevoked, restartStoppedBackgroundTasks, restartStoppedNotice } from './taskLifecycle.js';
import { resolveClaudeTransport } from '../claudeTransport.js';
import { projectLocalFileReferences } from '../primitives/localFileContext.js';
import { getEffectivePublicProjectChoice } from '../publicProjectChoice.js';
import { buildMessageGuardPolicy, isIsolatedAccessMode, type ClusterMemberAccessMode } from '@arco/shared';
import * as attention from '../attention.js';
import { acquireCheckoutWriter, assertCheckoutAvailable, workflowWritePaths, observeCheckoutWriters } from '../checkoutOwnership.js';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { projectOllamaHistory, stampOllamaExecution } from '../providers/ollamaExecutionHistory.js';
import { publishActivity, computerProjectionChanged } from '../voice/activityBus.js';
import { setComputerBackgroundClaim, clearComputerBackgroundClaim, isComputerBackgroundClaim } from '../voice/operatorTools.js';
import { watchClaimed, watchSettled } from '../voice/watches.js';
import { renderComputerHistory } from '../voice/history.js';
import { computerReplayEvents, announceComputerSettled } from '../voice/computerContext.js';
import { VOICE_OPERATOR_PROMPT } from '../voice/operatorPrompt.js';
import { COMPUTER_TIMEOUT } from '../voice/turnWatchdog.js';
import type {
ServerMessage,
SteerItem,
WorkflowConfig,
ClusterEfficiencyLevel
} from '@arco/shared';
import { AUTO_HANDOFF_DEFAULT_COMPACTIONS, autoHandoffAvailability, clampAutoHandoffCompactions, normalizeAutoHandoff, resolveProviderAutoCompaction, type AutoHandoffAvailability, type AutoHandoffConfig, type AutoHandoffMode } from '@arco/shared';
import { compactionsThisConversation } from '../compactionCounter.js';
import { WebSocket } from 'ws';
import { discoverClaudeMdFiles } from '../claudeMdDiscovery.js';
import { buildKnowledgeBlock } from '../knowledge/store.js';
import { expandContextRefs, type ContextExpansion } from '../contextRefs.js';
import { refsDoctrine } from '../planRefContext.js';
import { createCheckpoint } from '../gitSnapshots.js';
import { summarizeTurnChanges, timelyCheckpoint, shouldCaptureTurn } from '../turnChanges.js';
import { isManagedBakeoffWorktree } from '../gitBakeoff.js';
import * as clusterMailbox from '../clusterMailbox.js';
import * as clusterAutoTurn from '../clusterAutoTurn.js';
import { consumeGeminiSend, geminiClusterInstructions, geminiPickupAllowed, geminiSendValid, GEMINI_OPERATOR_ONLY_REFUSAL, isGeminiMember } from '../geminiMembers.js';
import { setTurnOrigin } from '../clusterTurnOrigin.js';
import * as clusterPlanBridge from '../clusterPlanBridge.js';
import { clusterToolsPending, CLUSTER_TOOLS_PENDING_NOTICE, CLUSTER_TOOLS_PENDING_AGENT } from '../clusterTurnTools.js';
import * as clusterStore from '../clusterStore.js';
import * as clusterEfficiency from '../clusterEfficiency.js';
import { BLIND_CLUSTER_DOCTRINE } from '../clusterAccessDoctrine.js';
import { RESEARCHER_DOCTRINE, researchDirectorDoctrine } from '../research/researchDoctrine.js';
import { cliResearcherDoctrine, cursorResearcherDoctrine } from '../workers/cliResearcherDoctrine.js';
import { loadResearch, researcherFor } from '../research/researchState.js';
import * as researchRounds from '../research/researchRounds.js';
import { RESEARCH_SYNTHETIC_SESSION } from '../research/researchState.js';
import { buildProgressDoctrine } from '../clusterProgress.js';
import { buildClusterDirectorDoctrine, isClusterDirectorRole, joinClusterDoctrines } from '../clusterDirector.js';
import { buildDirectorOpenWork } from '../clusterOpenWork.js';
import { takeTally } from '../clusterMailTally.js';
import { loadClusterBoardTasks } from '../clusterPeerOps.js';
import * as projectTrust from '../projectTrust.js';
import { parsePromptInvocation, expandPromptCommand, projectPromptExists } from '../prompts.js';
import {
highestUncalibratedZoneCrossed,
runCalibration,
type CalibrationState,
} from '../contextCalibrator.js';
import { BYTES_PER_TOKEN_DEFAULT,estimateContextFill,nativeContextEstimate,OVERHEAD_TOKENS_DEFAULT,promptContextEstimate } from '../contextEstimator.js';
import { computeContextBudget, crossedThresholds } from '../providers/claude-native/contextBudget.js';
import { chooseMaxTokens, lookupCtx } from '../providers/claude-native/modelParams.js';
import * as mcpConfigWriter from '../mcp/mcpConfigWriter.js';
import { codexModelUsesCodeMode, codexCodeModeClusterAddendum } from '../providers/codexCodeMode.js';
import { composeClusterAppend, APPEND_CLUSTER_MAX, CODEX_APP_SERVER_CLUSTER_MAX } from '../clusterStringFold.js';
import { planOutline } from '../clusterPlanOutline.js';
import { resolveRegistryWiring } from '../mcp/registryWiring.js';
import {
listPlanRefs,
readPlan
} from '../planStore.js';
import { PreviewAutoDetect } from '../previewAutoDetect.js';
import { PrimaryBackgroundTracker } from '../primaryBackgroundTracker.js';
import { renderTranscript,summarizePriorTurns } from '../primitives/exportContext.js';
import { projectOpenRouterHistory, readOpenRouterBoundary } from '../providers/openrouterHistory.js';
import { renderOpenRouterTranscript } from '../providers/openrouterCompaction.js';
import { hostedApiClient } from '../providers/hostedApi.js';
import { drainTextOnlyPeerMail, routeTextOnlyReply } from './textOnlyPeerMail.js';
import { runPrimaryTurn,type PrimaryConfig } from '../primitives/seedWorker.js';
import { newSkillActivityEmitter, emitDeliveredSkills, type ActivitySkill, type KnownSkill } from '../skillActivity.js';
import { ollamaContextUsage } from '../providers/ollamaTokens.js';
import { evaluateGoalRun, goalRunContinuePrompt, GOAL_RUN_STOP_TEXT, type GoalRunState } from '../goalRun.js';
import { isAvailable } from '../quota.js';
import { resolveProviderAccount } from '../providerAccounts.js';
import {
broadcastTransient,
broadcastWorkflow,
notifyClusterStateForWorkflow,
send
} from '../server/broadcast.js';
import {
FOREIGN_WARN_DEBOUNCE_MS,
FOREIGN_WRITE_BLOCK_MS,
PORT,
SESSION_HISTORY_PAGE_SIZE
} from '../server/constants.js';
import {
buildLocalClusterSystemPrompt,
withLocalTurnWaitInstructions,
LLAMACPP_PRIMARY_SYSTEM_PROMPT,
OPENROUTER_PRIMARY_SYSTEM_PROMPT,
OPENROUTER_TEXT_ONLY_SYSTEM_PROMPT,
buildTextOnlyClusterSystemPrompt,
OLLAMA_PRIMARY_SYSTEM_PROMPT,
withPreviewNudge
} from '../server/prompts.js';
import { buildGenesisSystemBlock } from '../genesis/prompts.js';
import { CHAT_PROVIDERS, chatSystemPrompt, chatWebArmed, isChatWorkflow, antigravityChatWorkspace } from '../chatMode.js';
import { resolveNativeInTurnCompactPercent, resolveTurnSettings } from './turnSettings.js';
import { composeBasePrompts } from './turnPrompt.js';
import { runAfterTurn } from './afterTurn.js';
import {
sessions,
workflows
} from '../server/state.js';
import { loadSessionJsonl,resolveSessionJsonlPath,watchSessionJsonl,type SessionJsonlEntry } from '../sessionJsonl.js';
import { startUltracodeFleetWatcher, type FleetWatcher } from '../ultracodeFleetWatcher.js';
import {
readSettings
} from '../settings.js';
import {
buildPickedSkillsBlock,
buildPinnedSkillsBlock,
buildSkillsManifest,
listSkills,
readSkillBody,
  readBuiltinSkill,
} from '../skills.js';
import { ARCHITECTURE_REVIEW_SLUG, architectureReviewFacts } from '../architectureReview.js';
import { artifactsDir } from '../workers/limits.js';
import {
persistInitialMeta,readMeta,updateMeta,workflowDir
} from '../workflowMeta.js';
import {
currentSeq as currentWorkflowSeq,
replayEvents as replayWorkflowEvents,
scanEventsOfTypes
} from '../workflowStore.js';
import {
latestCodexTokenSnapshot
} from '../workflows/transcripts.js';
import { foldClaudeNativeWorker, isClaudeNativeTaskActive } from '../providers/claude-native/index.js';
import { maybeFreshComputerContext } from '../voice/computerContext.js';
import type {
QueueItem,
Session,
SessionEntryPayload,
WorkflowState
} from '../workflows/types.js';
import { takeQueuedTurn } from './messageQueue.js';
import { awaitModelImages } from '../providers/attachments.js';
import { adoptPhoneDrafts } from '../http/phoneUploadDrafts.js';

const PUBLIC_REPO_SAFETY_SYSTEM_BLOCK = [
  'Genesis public repository safety:',
  'This workflow is attached to a Genesis project configured for a public GitHub repository.',
  'Before committing or pushing, inspect staged changes for secrets, credentials, API keys, tokens, private URLs, private hostnames, personal data, local-only config, and Arco workflow metadata.',
  'Never publish sensitive material. If a file or value is ambiguous, stop and ask the operator before committing or pushing.',
].join('\n');

// Turn engine — the core user-message handler plus the session watcher, queue
// drain/requeue, calibration/auto-handoff lifecycle, plan-prefix builder, and
// config-derivation helpers. Extracted from index.ts in Phase 4 Milestone D
// step 2. Three back-edges index.ts keeps (the PreviewAutoDetect instance and
// the create-workflow / handoff handlers it dispatches into) are injected once
// via initTurnEngine. See docs/ARCHITECTURE.md.
export interface TurnEngineDeps {
  captureCheckpoint?: typeof createCheckpoint;
  previewAutoDetect: PreviewAutoDetect;
  handleCreateWorkflow: (ws: WebSocket, session: Session, config: WorkflowConfig) => Promise<void>;
  handleHandoffRequest: (ws: WebSocket, session: Session, msg: import('@arco/shared').HandoffRequestMessage) => Promise<{ artifactName: string } | void>;
  handleCompactWorkflow?: (ws: WebSocket, session: Session, msg: import('@arco/shared').CompactWorkflowMessage, guard?: (claim: () => number) => Promise<number | false>, autoDetail?: string, onSuccess?: () => void) => Promise<void>;
}
let deps: TurnEngineDeps;
export function initTurnEngine(d: TurnEngineDeps): void {
  deps = d;
  clusterStore.setMemberJoinedListener((clusterId, workflowId) => {
    if (clusterToolsPending(workflows.get(workflowId), clusterId)) {
      broadcastWorkflow(workflowId, { type: 'system_notice', workflowId, content: CLUSTER_TOOLS_PENDING_NOTICE });
    }
  });
}


// Extract renderable entries from a raw Claude session JSONL line. A single
// line can produce 0..N entries: assistant messages often contain a text
// block plus one or more tool_use blocks, and we want each to show up
// in chat as its own row (text as a bubble, tool_use as a compact pill).
// Returns [] for tool_result / summary / other entries that don't render.

// For Write/Edit/Read/NotebookEdit the tool input carries a `file_path` that
// we want to expose on the pill so clicking opens the file in FileViewerModal.
// Other tools (Bash, WebFetch, Grep, ...) surface their own summary from input
// and are non-clickable.
export function extractFilePath(tool: string, input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const rec = input as Record<string, unknown>;
  if (tool === 'Read' || tool === 'Write' || tool === 'Edit' || tool === 'NotebookEdit') {
    const p = rec.file_path;
    return typeof p === 'string' ? p : undefined;
  }
  return undefined;
}

export function stripSafetyReminder(text: string): string {
  const marker = '[Arco safety reminders';
  const markerIdx = text.indexOf(marker);
  if (markerIdx === -1) return text;
  const before = text.slice(0, markerIdx).trimEnd();
  return before.endsWith('---') ? before.slice(0, -3).trimEnd() : before;
}

// Drop the per-turn plan prefix that buildPlanPrefix() prepends to user
// prompts. Claude's session JSONL records the full prompt verbatim, so the
// prefix would otherwise re-render as a duplicate user bubble in chat (the
// clean copy comes from user_message_echo). The pattern is distinctive
// (`[Active project plan…]` opening line + optional `<plan>…</plan>`
// block + blank separator); anchoring at the start of the message means
// we don't touch user-typed content that happens to mention plans later.
// Both prefix forms are stripped: the attached-plan one-liner and the
// no-plan-attached authoring note (`planAuthoringNote`). The greedy `[^\n]*\]`
// runs to the last bracket on the line, which is each form's own closer — that
// matters for the note, whose text contains a literal `- [ ]` example.
export const PLAN_PREFIX_RE = /^\[(?:Active project plan|No project plan is attached)[^\n]*\]\n(?:<plan>\n[\s\S]*?\n<\/plan>\n)?\n/;
export function stripPlanPrefix(text: string): string {
  return text.replace(PLAN_PREFIX_RE, '');
}

export function toSessionEntries(raw: SessionJsonlEntry): SessionEntryPayload[] {
  if (raw.type !== 'user' && raw.type !== 'assistant') return [];
  // CLI-fabricated assistant rows (model:"<synthetic>", zero usage) are
  // bookkeeping, not model output — e.g. the "No response requested." reply
  // Claude writes for a resumed `--print "/context"` probe. Rendering them as
  // agent replies would create phantom bubbles over real answers.
  if (raw.type === 'assistant' && raw.message?.model === '<synthetic>') return [];
  // Skip slash-command echoes. When a resumed `claude --print "/<cmd>"` runs
  // (e.g. Arco's /context calibration), Claude writes three rows into the
  // session JSONL: a `<local-command-caveat>` user turn with isMeta:true, a
  // `<command-name>` user turn (no isMeta flag), and a `system` row holding
  // the command's stdout. The system row is already dropped by the type check
  // above; the two user rows would otherwise render in chat as if the
  // operator had typed them. Filter on the meta flag plus a content-prefix
  // sniff so we also catch the command-name row.
  if (raw.type === 'user') {
    if (raw.isMeta) return [];
    const c = raw.message?.content;
    const head = typeof c === 'string'
      ? c
      : Array.isArray(c)
        ? (c as Array<{ type?: string; text?: string }>).find((p) => p?.type === 'text')?.text ?? ''
        : '';
    if (/^\s*<(command-name|local-command-caveat)>/.test(head)) return [];
  }
  const role = raw.type as 'user' | 'assistant';
  const msg = raw.message;
  if (!msg) return [];
  const ts = raw.timestamp ? Date.parse(raw.timestamp) || Date.now() : Date.now();
  const out: SessionEntryPayload[] = [];

  // String content — a plain text message with no tool blocks. Claude's SDK
  // stores user turns this way when --append-system-prompt was used, so the
  // safety-reminder footer has to be stripped here too (not just in the
  // array-content path).
  if (typeof msg.content === 'string') {
    let text = msg.content;
    if (role === 'user') text = stripPlanPrefix(stripSafetyReminder(text));
    if (text.trim()) out.push({ kind: 'message', role, content: text, timestamp: ts, uuid: raw.uuid });
    return out;
  }

  if (!Array.isArray(msg.content)) return [];

  // Block-structured message. Concatenate all text blocks into one message
  // entry (matches old behavior), emit each tool_use block as its own pill.
  let text = (msg.content as Array<{ type?: string; text?: string }>)
    .filter((p) => p?.type === 'text')
    .map((p) => p.text ?? '')
    .join('');
  if (role === 'user') text = stripPlanPrefix(stripSafetyReminder(text));
  if (text.trim()) {
    out.push({ kind: 'message', role, content: text, timestamp: ts, uuid: raw.uuid });
  }

  // Tool uses render only for assistant messages. User messages contain
  // tool_result blocks we deliberately skip (they'd blow out the chat;
  // the Read on a PNG is 26KB base64, for example).
  if (role === 'assistant') {
    for (const block of msg.content as Array<Record<string, unknown>>) {
      if (!block || block.type !== 'tool_use') continue;
      const tool = typeof block.name === 'string' ? block.name : 'unknown';
      const toolUseId = typeof block.id === 'string' ? block.id : '';
      if (!toolUseId) continue; // no dedup key → drop
      out.push({
        kind: 'tool_use',
        tool,
        input: block.input ?? {},
        filePath: extractFilePath(tool, block.input),
        toolUseId,
        timestamp: ts,
      });
    }
  }

  return out;
}

export { resolveClaudeTransport } from '../claudeTransport.js';

// Start watching Claude's session JSONL for a workflow.
// `initialWs` receives the historical entries; new entries go to all observers.
// No-op for non-Claude providers, when primarySessionId is absent, or on the
// Native transport — a Native tab's transcript truth is events.jsonl; its turns
// never write the CLI session JSONL. Watching a (stale, e.g. handoff-era) file
// here let out-of-band appends — notably the /context calibration probe's
// synthetic "No response requested." rows — render as agent replies while
// ChatPanel's sessionChat-canonical mode hid every real finalized answer
// otherwise stale session entries could hide finalized answers.
const sessionWatcherEpochs = new WeakMap<WorkflowState, number>();

export function startSessionWatcher(workflowId: string, wf: WorkflowState, cwd: string, initialWs?: WebSocket): void {
  const epoch = (sessionWatcherEpochs.get(wf) ?? 0) + 1;
  sessionWatcherEpochs.set(wf, epoch);
  const sessionId = wf.primarySessionId;
  if (wf.sessionWatcher) {
    wf.sessionWatcher();
    wf.sessionWatcher = null;
  }
  if (wf.primary.provider !== 'claude' || !sessionId) return;
  const current = () => workflows.get(workflowId) === wf && wf.primarySessionId === sessionId
    && sessionWatcherEpochs.get(wf) === epoch && wf.primary.provider === 'claude';
  const path = resolveSessionJsonlPath(cwd, sessionId);
  resolveClaudeTransport(wf, cwd).then(async (transport) => {
    if (!current() || transport === 'native') return null;
    try { return await loadSessionJsonl(path); }
    catch (err) {
      console.error(`[arco] [${workflowId.slice(0, 8)}] session history load failed:`, err);
      if (!current()) return null;
      reportHistoryLoadFailure(workflowId, wf, 'cli');
      return { entries: [] as SessionJsonlEntry[], byteLength: null };
    }
  }).then((loaded) => {
    if (!loaded || !current()) return;
    const { entries, byteLength } = loaded;
    // Tail-first: only the last N raw entries go out immediately. Anything
    // older sits on wf.pendingEarlierEntries until the operator pages back
    // via `load_earlier_messages`. Keeps first-paint fast on huge sessions
    // (the old behavior emitted thousands of session_entry messages at once
    // and the client's O(n) upsert-dedup made it N² expensive to render).
    const splitIdx = Math.max(0, entries.length - SESSION_HISTORY_PAGE_SIZE);
    const earlier = entries.slice(0, splitIdx);
    const tail = entries.slice(splitIdx);
    const wfAtLoad = workflows.get(workflowId);
    if (wfAtLoad) {
      wfAtLoad.pendingEarlierEntries = earlier;
    }
    for (const raw of tail) {
      for (const entry of toSessionEntries(raw)) {
        const msg: ServerMessage = { type: 'session_entry', workflowId, entry };
        if (initialWs && initialWs.readyState === WebSocket.OPEN) {
          initialWs.send(JSON.stringify(msg));
        }
      }
    }
    if (initialWs && initialWs.readyState === WebSocket.OPEN) {
      initialWs.send(JSON.stringify({
        type: 'session_history_status',
        workflowId,
        hasEarlier: earlier.length > 0,
        earlierRemaining: earlier.length,
      } satisfies ServerMessage));
    }
    if (!workflows.has(workflowId)) return; // workflow removed while loading
    const dispose = watchSessionJsonl(path, byteLength, (raw) => {
      if (!current()) return;
      // Concurrent-session detection. Live writes with an entrypoint other
      // than 'sdk-cli' mean a native `claude --resume` terminal is writing
      // to this same JSONL. Flag the workflow, and emit a debounced chat
      // warning so the operator knows the next turn will be refused.
      if (raw.entrypoint && raw.entrypoint !== 'sdk-cli') {
        const wfNow = workflows.get(workflowId);
        if (wfNow) {
          const now = Date.now();
          wfNow.lastForeignWriteAt = now;
          const lastWarn = wfNow.lastForeignWarnAt ?? 0;
          if (now - lastWarn > FOREIGN_WARN_DEBOUNCE_MS) {
            wfNow.lastForeignWarnAt = now;
            const obs = anyObserver(workflowId);
            if (obs) {
              send(obs, {
                type: 'system_notice',
                workflowId,
                content:
                  '[CONCURRENT NATIVE SESSION] A native `claude --resume` terminal is writing to this session. Two processes writing one JSONL corrupts conversation state — Arco will refuse new turns until it stops. Close the native terminal, or rotate via Handoff.',
              });
            }
          }
        }
      }
      for (const entry of toSessionEntries(raw)) {
        broadcastTransient(workflowId, { type: 'session_entry', workflowId, entry });
      }
    });
    const wfNow = workflows.get(workflowId);
    if (wfNow && current()) {
      wfNow.sessionWatcher = dispose;
    } else {
      dispose(); // workflow gone — clean up immediately
    }
    console.log(`[arco] [${workflowId.slice(0, 8)}] session watcher started (${tail.length} emitted / ${earlier.length} deferred / ${entries.length} total, ${byteLength === null ? 'offset pending' : `${byteLength}B`})`);
  }).catch((err) => {
    console.error(`[arco] [${workflowId.slice(0, 8)}] session watcher init failed:`, err);
  });
}

export function derivePrimaryConfig(config: WorkflowConfig): PrimaryConfig {
  config.primaryEffort = normalizedWorkflowEffort(config.primaryProvider, config.primaryModel, config.primaryEffort, config.providerAccountRef);
  return {
    provider: config.primaryProvider ?? 'claude',
    model: config.primaryModel,
    effort: config.primaryEffort,
    skipPermissions: config.skipPermissions,
    additionalDirectories: config.advanced?.additionalDirectories,
    fallbackModel: config.advanced?.fallbackModel,
  };
}

export function deriveAutoHandoff(config: WorkflowConfig): WorkflowState['autoHandoff'] {
  const saved = normalizeAutoHandoff(config.autoHandoff);
  return {
    enabled: saved?.enabled ?? false,
    afterCompactions: saved?.afterCompactions ?? AUTO_HANDOFF_DEFAULT_COMPACTIONS,
    compactions: 0,
    fired: false,
    // WP5 — carry through verbatim (no defaulting); resolution happens at
    // fire time so a later change to the global default still affects tabs
    // that never set a per-tab override.
    mode: saved?.mode,
    summarizer: saved?.summarizer,
  };
}

// §2.1 — mirror WorkflowConfig.autoFold into the live state shape (carrying the
// runtime-only foldFired + anti-thrash counter). Returns undefined when the tab
// has no autoFold config (auto-fold off).
export function deriveAutoFold(config: WorkflowConfig): WorkflowState['autoFold'] {
  if (!config.autoFold) return undefined;
  return {
    enabled: config.autoFold.enabled ?? false,
    foldAt: config.autoFold.foldAt ?? 60,
    tailBudget: config.autoFold.tailBudget,
    foldFired: false,
    foldIneffectiveCount: 0,
  };
}

export function applyAutoHandoffDefault(
  config: WorkflowConfig,
  defaults?: { enabled?: boolean; afterCompactions?: number; mode?: AutoHandoffMode; summarizer?: AutoHandoffConfig['summarizer'] } | null,
): boolean {
  // A config from an older client or saved file may carry percent fields.
  if (config.autoHandoff !== undefined) {
    const saved = normalizeAutoHandoff(config.autoHandoff);
    if (saved) config.autoHandoff = saved; else delete config.autoHandoff;
  }
  if (config.autoHandoff) return false;
  if (!defaults) return false;
  if (
    defaults.enabled === undefined
    && defaults.afterCompactions === undefined
    && defaults.mode === undefined
    && defaults.summarizer === undefined
  ) return false;
  // Through normalizeAutoHandoff so the saved form carries the 0.1.4 fields too.
  config.autoHandoff = normalizeAutoHandoff({
    enabled: defaults.enabled ?? false,
    afterCompactions: clampAutoHandoffCompactions(defaults.afterCompactions),
    ...(defaults.mode !== undefined ? { mode: defaults.mode } : {}),
    ...(defaults.summarizer !== undefined ? { summarizer: defaults.summarizer } : {}),
  });
  return true;
}



export async function refreshCodexTokenSnapshot(
  workflowId: string,
  wf: WorkflowState,
  codexHome?: string,
  opts?: { updateAutoHandoffSignal?: boolean },
): Promise<Awaited<ReturnType<typeof latestCodexTokenSnapshot>>> {
  if (!wf.primarySessionId) return null;
  const snapshot = await latestCodexTokenSnapshot(wf.primarySessionId, codexHome).catch(() => null);
  if (!snapshot) return null;
  const modelContextWindow = snapshot.modelContextWindow;
  broadcastTransient(workflowId, {
    type: 'codex_token_snapshot',
    workflowId,
    tokens: snapshot.tokens,
    ...(typeof modelContextWindow === 'number'
      ? { modelContextWindow }
      : {}),
  } as ServerMessage);
  if (opts?.updateAutoHandoffSignal !== false) {
    const lastInput = snapshot.tokens.input;
    const win = modelContextWindow;
    if (typeof lastInput === 'number' && typeof win === 'number' && win > 0) {
      wf.lastContextPercent = Math.max(0, Math.min(100, Math.round((lastInput / win) * 100)));
    }
  }
  return snapshot;
}

export function resetCodexContextAfterCompact(
  workflowId: string,
  wf: WorkflowState,
  modelContextWindow?: number,
): void {
  wf.lastContextPercent = 0;
  broadcastTransient(workflowId, {
    type: 'codex_token_snapshot',
    workflowId,
    tokens: { input: 0, output: 0 },
    ...(typeof modelContextWindow === 'number' && modelContextWindow > 0
      ? { modelContextWindow }
      : {}),
  } as ServerMessage);
}

// New tabs start with Claude API compaction off; saved tab choices win.
export function applyClaudeNativeCompactDefault(config: WorkflowConfig): void {
  config.claudeNativeCompact ??= false;
}



// Return any open WebSocket observing workflowId — used as the `ws` argument
// for `send()` when broadcasting from server-internal triggers (auto-handoff).
// `send()` already fans out to all observers; the ws here is just the fallback.
export function anyObserver(workflowId: string): WebSocket | null {
  const wf = workflows.get(workflowId);
  if (!wf) return null;
  for (const obs of wf.observers) {
    if (obs.readyState === WebSocket.OPEN) return obs;
  }
  return null;
}

// Per-claim busy ownership. `wf.busy` alone can't tell WHICH holder is
// releasing it: STOP (handleCancel) drops busy immediately, the operator's
// quick resend claims it for turn 2, and turn 1's loop — still unwinding its
// post-settle awaits — then hit its `finally` and cleared turn 2's busy flag
// (and drained/cleared turn 2's queue). Every holder that claims through here
// gets a token; only the current token may release, and revokeBusy() (STOP /
// tab close) orphans whatever claim is in flight so its late release is a
// no-op. Keyed on the WorkflowState object so a removed tab's entry is GC'd.
let busyClaimSeq = 0;
const busyCheckoutLeases = new WeakMap<WorkflowState, () => void>();
const busyOwners = new WeakMap<WorkflowState, number>();
const storageMigrations = new WeakSet<WorkflowState>();
const incomingMessages = new WeakMap<WorkflowState, number>();
const lastBusyClaim = new WeakMap<WorkflowState, number>();
const busyRevocations = new WeakMap<WorkflowState, number>();
const requeuedSteerDrains = new WeakMap<WorkflowState, { epoch: number; active: boolean }>();

function hasRequeuedSteerDrain(wf: WorkflowState): boolean {
  return requeuedSteerDrains.get(wf)?.epoch === (busyRevocations.get(wf) ?? 0);
}

function resumeRequeuedSteer(workflowId: string, wf: WorkflowState): void {
  const pending = requeuedSteerDrains.get(wf);
  if (!pending) return;
  if (workflows.get(workflowId) !== wf || pending.epoch !== (busyRevocations.get(wf) ?? 0)
    || (wf.queue.steering.length === 0 && wf.queue.followUp.length === 0)) {
    requeuedSteerDrains.delete(wf);
    return;
  }
  // Existing or incoming turns own the next admission. Their finalizer will
  // try again; a later operator send stays queued during this preparation.
  if (pending.active || wf.busy || wf.primaryTurn || wf.computerResetting || incomingMessages.get(wf)) return;
  pending.active = true;
  void drainQueueIfIdle(workflowId).catch((err) => {
    console.error(`[arco] [${workflowId.slice(0, 8)}] re-queued steer drain failed:`, err);
  }).finally(() => {
    pending.active = false;
    if (requeuedSteerDrains.get(wf) === pending && (pending.epoch !== (busyRevocations.get(wf) ?? 0)
      || (wf.queue.steering.length === 0 && wf.queue.followUp.length === 0))) requeuedSteerDrains.delete(wf);
  });
}

export function publishWorkerActivity(wf: WorkflowState, kind: 'worker_started' | 'worker_finished' | 'worker_failed' | 'worker_interrupted' | 'worker_removed' | 'queue_changed') {
  if (wf.config?.incognito || wf.config?.kind === 'chat' || wf.config?.voiceOperator) return;
  for (const [id, current] of workflows) if (current === wf) {
    publishActivity({ kind, workflowId: id, clusterId: clusterStore.getClusterIdForWorkflow(id), name: wf.config.name ?? id }); break;
  }
}

export function claimBusy(wf: WorkflowState, workerActivity = true): number {
  if (storageMigrations.has(wf)) throw new Error('Workflow storage is moving. Wait for the scaffold to finish.');
  // Keep the existing conservative restore reservation, but observe isolated
  // members at their actual scratch cwd for turn-overlap reporting.
  const wfid = [...workflows].find(([, current]) => current === wf)?.[0];
  const clusterId = wfid ? clusterStore.getClusterIdForWorkflow(wfid) : undefined;
  const observedPaths = clusterId && wfid && isIsolatedAccessMode(clusterStore.getMemberAccessMode(clusterId, wfid))
    ? [clusterStore.isolatedWorkspaceFor(clusterId, wfid)] : undefined;
  const release = acquireCheckoutWriter(workflowWritePaths(wf), undefined, wf.manager, false, undefined, observedPaths);
  busyCheckoutLeases.get(wf)?.();
  busyCheckoutLeases.set(wf, release);
  const token = ++busyClaimSeq;
  busyOwners.set(wf, token);
  lastBusyClaim.set(wf, token);
  watchClaimed(wf, token);
  wf.busy = true;
  wf.turnStartedAt = undefined;
  if (wfid && workerActivity) void notifyClusterStateForWorkflow(wfid);
  if(wf.config?.voiceOperator)wf.computerSettled=false;
  if (workerActivity) publishWorkerActivity(wf, 'worker_started');
  return token;
}

export function isWorkflowStorageMoving(wf: WorkflowState): boolean { return storageMigrations.has(wf); }

export function reserveWorkflowMigration(wf: WorkflowState): () => void {
  if (wf.busy || storageMigrations.has(wf) || incomingMessages.get(wf)) throw new Error('Workflow is busy.');
  const token = claimBusy(wf, false);
  storageMigrations.add(wf);
  return () => { storageMigrations.delete(wf); if (!releaseBusy(wf, token, 'finished', false)) wf.busy = false; };
}

export function ownsBusy(wf: WorkflowState, token: number): boolean {
  return busyOwners.get(wf) === token;
}

// A released claim remains current until another claim or STOP supersedes it.
// Background completion metadata can use this without retaining busy.
export function isCurrentBusyClaim(wf: WorkflowState, token: number): boolean {
  return lastBusyClaim.get(wf) === token;
}

// Returns false (and leaves wf.busy alone) when the claim was revoked or
// superseded — the caller is a stale holder and must not touch busy/queue.
const runningOllamaCompactions = new WeakMap<WorkflowState, AbortController>();

export function trackOllamaCompaction(wf: WorkflowState, abort: AbortController): void {
  runningOllamaCompactions.set(wf, abort);
}

export function isOllamaCompacting(wf: WorkflowState): boolean {
  return runningOllamaCompactions.has(wf);
}

export function finishOllamaCompaction(wf: WorkflowState, abort: AbortController): void {
  if (runningOllamaCompactions.get(wf) === abort) runningOllamaCompactions.delete(wf);
}

const pendingOllamaCompactions = new WeakMap<WorkflowState, () => void>();

export function queueOllamaCompaction(wf: WorkflowState, run: () => void): boolean {
  if (pendingOllamaCompactions.has(wf)) return false;
  pendingOllamaCompactions.set(wf, run);
  return true;
}

export function releaseBusy(wf: WorkflowState, token: number, outcome: 'finished' | 'interrupted' | 'failed' = 'interrupted', workerActivity = true): boolean {
  if (busyOwners.get(wf) !== token) return false;
  watchSettled(wf, busyOwners.get(wf), outcome);
  busyOwners.delete(wf);
  busyCheckoutLeases.get(wf)?.(); busyCheckoutLeases.delete(wf);
  wf.busy = false;
  wf.turnStartedAt = undefined;
  clearComputerBackgroundClaim([...workflows].find(([, current]) => current === wf)?.[0] ?? '', token);
  if (wf.config?.voiceOperator) computerProjectionChanged();
  // Compaction publishes its own operation outcome after refresh/queue drain;
  // releasing that claim must not fabricate a worker STOP in the live ledger.
  // Failed turns end here whatever the provider path was (worker_error, a
  // thrown dispatch, a provider-side failure); attention de-duplicates per
  // workflow so a worker_error already seen does not alert twice.
  if (outcome === 'failed' && workerActivity && !wf.config?.voiceOperator) {
    const failedId = [...workflows].find(([, current]) => current === wf)?.[0];
    if (failedId) attention.raise('failed', failedId, { name: wf.config?.name ?? '', incognito: !!wf.config?.incognito });
  }
  if (workerActivity) publishWorkerActivity(wf, outcome === 'finished' ? 'worker_finished' : outcome === 'failed' ? 'worker_failed' : 'worker_interrupted');
  if (workerActivity && outcome !== 'interrupted') notifyResearchSettled(wf, outcome);
  const compact = pendingOllamaCompactions.get(wf);
  pendingOllamaCompactions.delete(wf);
  compact?.();
  return true;
}

// Research rounds learn when a researcher's or the Director's turn ends.
function notifyResearchSettled(wf: WorkflowState, outcome: 'finished' | 'failed' | 'stopped'): void {
  const id = [...workflows].find(([, current]) => current === wf)?.[0];
  if (!id || !clusterStore.getClusterIdForWorkflow(id)) return;
  void researchRounds.onMemberSettled(id, outcome).catch((error) => console.error('[arco] research round update failed:', error));
}

// Capture before WebSocket admission awaits so STOP also fences messages
// that have not entered the turn engine yet.
export function captureWorkflowMessageGuard(workflowId: string): () => boolean {
  const workflow = workflows.get(workflowId);
  const revocation = workflow && busyRevocations.get(workflow);
  return () => workflows.get(workflowId) === workflow
    && (!workflow || busyRevocations.get(workflow) === revocation);
}

export function revokeBusy(wf: WorkflowState): void {
  const wasQueued = pendingOllamaCompactions.delete(wf);
  const compact = runningOllamaCompactions.get(wf);
  runningOllamaCompactions.delete(wf);
  compact?.abort();
  if (wasQueued || compact) {
    const workflowId = [...workflows].find(([, current]) => current === wf)?.[0];
    if (workflowId) broadcastWorkflow(workflowId, { type: 'system_notice', workflowId,
      content: `${isHostedApiProvider(wf.primary.provider) ? HOSTED_API[wf.primary.provider].label : 'Ollama manual'} compaction cancelled. Click COMPACT again to retry.` });
  }
  lastBusyClaim.set(wf, ++busyClaimSeq);
  busyRevocations.set(wf, (busyRevocations.get(wf) ?? 0) + 1);
  const token = busyOwners.get(wf);
  watchSettled(wf, busyOwners.get(wf), 'interrupted');
  busyOwners.delete(wf);
  busyCheckoutLeases.get(wf)?.(); busyCheckoutLeases.delete(wf);
  wf.busy = storageMigrations.has(wf);
  wf.turnStartedAt = undefined;
  if (token !== undefined) clearComputerBackgroundClaim([...workflows].find(([, current]) => current === wf)?.[0] ?? '', token);
  if (wf.config?.voiceOperator) computerProjectionChanged();
  if(token !== undefined)publishWorkerActivity(wf, 'worker_interrupted');
  if (token !== undefined) notifyResearchSettled(wf, 'stopped');
}

// Start a turn from queued operator messages when nothing else holds the tab.
// The handleUserMessage loop drains its own queue, but every OTHER busy holder
// (compact / fold / auto-fold / handoff / spawn) used to release busy and walk
// away — messages typed during them sat QUEUED until the operator sent another
// one, and an armed goal run skipped forever (evaluateGoalRun: queued ⇒ skip).
// Resolves true when a drain turn was dispatched (awaited to completion — that
// turn runs its own post-settle actions, goal run included). Queue items were
// echoed + context-expanded at enqueue, so the drain path skips both.
export async function drainQueueIfIdle(workflowId: string): Promise<boolean> {
  const wf = workflows.get(workflowId);
  if (!wf || wf.busy || wf.computerResetting) return false;
  if (wf.queue.steering.length === 0 && wf.queue.followUp.length === 0) return false;
  const obs = anyObserver(workflowId);
  // No socket to dispatch through: leave them queued (still visible); the next
  // operator send drains them after its turn.
  if (!obs) return false;
  const session: Session = sessions.get(obs) ?? { id: 'drain', workflowIds: new Set([workflowId]), clusterIds: new Set(), clusterObserved: new Map() };
  try {
    await handleUserMessage(obs, session, workflowId, '', undefined, undefined, false, undefined, undefined, undefined, { fromQueue: true });
  } catch (err) {
    console.error(`[arco] [${workflowId.slice(0, 8)}] queue drain dispatch failed:`, err);
  }
  return true;
}

// docs/GOTCHAS.md - explicit operator-side disarm (STOP / tab close). Before
// this, STOP only ended a run because every provider's kill() emits a
// synthetic error that tripped `turn_error` on the next settle — an accident
// of plumbing, and the cancel-race fix (stale loops skip post-settle) removed
// even that. Announced like every other stop; counters are not mirrored to
// meta.json by design, so the persisted record is the notice itself.
export function disarmGoalRun(workflowId: string, wf: WorkflowState, why: string): void {
  const state = wf.config.goalRun;
  if (!state?.enabled) return;
  state.enabled = false;
  const spent = state.total - state.remaining;
  broadcastWorkflow(workflowId, {
    type: 'system_notice',
    workflowId,
    content:
      `[GOAL RUN] Stopped after ${spent}/${state.total} iteration${spent === 1 ? '' : 's'} — ` +
      `${why}. ${formatGoalRunTokens(state.tokensUsed)} spent. Re-arm with \`/goal run <n>\`.`,
  });
  broadcastWorkflow(workflowId, { type: 'goal_run_state', workflowId, ...snapshotGoalRun(state) });
  delete wf.config.goalRun;
  if (!wf.config.incognito) console.log(`[arco] [${workflowId.slice(0, 8)}] goal run disarmed (${why}) after ${spent}/${state.total}`);
}

// §2.1 — minimum bytes a fold must reclaim to count as "productive". Below this
// the anti-thrash counter increments; a productive fold resets it (delta 2).
const MIN_EFFECTIVE_FOLD_BYTES = 8 * 1024;
// Stop auto-folding after this many consecutive ineffective folds (history is
// already near-minimal — folding again just churns). Operator can still manual
// Fold or Handoff. Resets on a productive fold.
const MAX_INEFFECTIVE_FOLDS = 2;

// Check the §2.3 budget meter and fire a deterministic in-place Fold before the
// handoff thresholds (foldAt sits below warnAt). Claude-Native only; operator
// must have armed wf.config.autoFold. Returns true when a fold actually fired,
// so the caller can skip the (now-stale) handoff check this round. Called
// post-turn with wf.busy already false.
export async function maybeAutoFold(workflowId: string, wf: WorkflowState, cwd: string | undefined, onAttempt?: (token: number) => void, canAttempt?: () => boolean): Promise<boolean> {
  // Chat tabs never reshape history behind the operator's back.
  if (isChatWorkflow(wf.config)) return false;
  if (wf.primary.provider !== 'claude') return false;
  const cfg = wf.config.autoFold;
  if (!cfg?.enabled) return false;
  // Lazily mirror config → live state so the fired/anti-thrash counters persist
  // across post-turn checks even if the state field wasn't derived at creation.
  if (!wf.autoFold) wf.autoFold = deriveAutoFold(wf.config);
  const st = wf.autoFold;
  if (!st) return false;

  const pct = wf.lastContextBudgetPct;
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct <= 0) return false;
  // Re-arm once the budget drops back below the threshold (post-fold the seed +
  // tail starts well under foldAt) — mirrors autoHandoff.warnFired reset.
  if (pct < Math.max(0, st.foldAt - 5)) st.foldFired = false;
  if (pct < st.foldAt || st.foldFired || wf.busy) return false;
  if ((st.foldIneffectiveCount ?? 0) >= MAX_INEFFECTIVE_FOLDS) return false;

  // Native transport required (CLI Claude has no in-process history to fold).
  const transport = await resolveClaudeTransport(wf, cwd);
  if (transport !== 'native') return false;
  // Re-check after the settings await: an operator message can have claimed
  // the tab meanwhile, and folding under a live turn corrupts its history.
  if (wf.busy || (canAttempt && !canAttempt())) return false;

  const startedAt = Date.now();
  const busyToken = claimBusy(wf);
  st.foldFired = true;
  onAttempt?.(busyToken);
  broadcastTransient(workflowId, { type: 'primary_turn_started', workflowId, startedAt });
  let res: { ok: boolean; error?: string; foldedTurns?: number; byteDelta?: number };
  try {
    res = await foldClaudeNativeWorker(workflowId, undefined, { trigger: 'auto', tailTokenBudget: cfg.tailBudget });
  } catch (err) {
    res = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  // STOP during the fold revoked the claim; a newer turn may own busy now.
  if (!releaseBusy(wf, busyToken)) return false;
  broadcastTransient(workflowId, { type: 'primary_turn_ended', workflowId, endedAt: Date.now() });

  if (!res.ok) {
    console.warn(`[arco] [${workflowId.slice(0, 8)}] auto-fold failed: ${res.error}`);
    return false;
  }
  // Anti-thrash (delta 2): productive fold resets the counter; an ineffective
  // one increments it toward the cap.
  if ((res.byteDelta ?? 0) < MIN_EFFECTIVE_FOLD_BYTES) {
    st.foldIneffectiveCount = (st.foldIneffectiveCount ?? 0) + 1;
  } else {
    st.foldIneffectiveCount = 0;
  }
  const kb = typeof res.byteDelta === 'number' ? ` (~${Math.round(res.byteDelta / 1024)} KB)` : '';
  const obs = anyObserver(workflowId);
  if (obs) {
    send(obs, {
      type: 'system_notice',
      workflowId,
      content: `[AUTO-FOLD] Context budget at ${pct}% — folded older history into a deterministic digest${kb}. Same session continues.`,
    });
  }
  console.log(`[arco] [${workflowId.slice(0, 8)}] auto-fold fired at ${pct}% budget, byteDelta=${res.byteDelta ?? 0}`);
  return true;
}

// Auto-handoff after N compactions (operator decision for 0.1.5). Runs at a
// turn boundary only: called after the turn loop exits (wf.busy reset), before
// any automatic fold or compaction of that boundary. Nothing is said before
// the handoff; once it has run, one chat line names the count and links the
// handoff document. Returns true when a handoff was started.
export async function maybeAutoHandoff(workflowId: string, wf: WorkflowState, cwd: string): Promise<boolean> {
  // Chat tabs are projectless: a handoff re-seeds as an Agent worker (tools,
  // project context) and, for incognito, installed a cwdHandoffChain slot for
  // the temp root + broadcast lock snapshots. Never automatically.
  if (isChatWorkflow(wf.config)) return false;
  const ah = wf.autoHandoff;
  if (!ah?.enabled || ah.fired || wf.busy) return false;
  const count = compactionsThisConversation(wf);
  if (count < ah.afterCompactions) return false;
  const cascade = await readSettings(cwd).catch(() => null);
  if (!(await autoHandoffAvailableFor(workflowId, wf, cwd, cascade)).available) return false;
  if (wf.busy || ah.fired) return false;
  const obs = anyObserver(workflowId);
  if (!obs) {
    console.warn(`[arco] [${workflowId.slice(0, 8)}] auto-handoff: no observer to broadcast on`);
    return false;
  }
  ah.fired = true;
  console.log(`[arco] [${workflowId.slice(0, 8)}] auto-handoff: ${count} compactions this conversation, firing`);

  // Re-use the same handoff logic as the manual button by constructing
  // a synthetic message and calling the handler.
  //
  // Per-tab override wins over the global default; quick is the fallback.
  const mode: AutoHandoffMode =
    wf.autoHandoff.mode
    ?? cascade?.autoHandoffDefaults?.mode
    ?? 'quick';
  // Keep mode resolution in sync with manual handoff: provider-specific
  // resume capability is handled by handoffHandlers, which translates the
  // original-worker choice where a live session cannot be reopened.
  const synthMsg: import('@arco/shared').HandoffRequestMessage = {
    type: 'handoff_request',
    workflowId,
    mode,
  };
  // SUMMARIZER resolution: only matters for fresh-summarizer. Put the
  // per-tab summarizer (if set) onto the synthesized message; the handler's
  // chain is `msg.summarizer ?? settings.handoffSummarizer ?? primary`, so
  // per-tab wins, global is the middle, primary is last. For original-worker
  // we leave summarizer unset.
  if (mode === 'fresh-summarizer' && wf.autoHandoff.summarizer) {
    const s = wf.autoHandoff.summarizer;
    synthMsg.summarizer = {
      provider: s.provider,
      model: s.model ?? wf.primary.model,
      effort: s.effort ?? 'medium',
    };
  }
  try {
    const dummySession: Session = sessions.get(obs) ?? { id: 'auto', workflowIds: new Set([workflowId]), clusterIds: new Set(), clusterObserved: new Map() };
    const done = await deps.handleHandoffRequest(obs, dummySession, synthMsg);
    if (done && typeof done === 'object' && done.artifactName) {
      const doc = path.join(workflowDir(cwd, workflowId), 'handoffs', done.artifactName);
      broadcastWorkflow(workflowId, {
        type: 'system_notice',
        workflowId,
        content: `Handed off after ${count} compaction${count === 1 ? '' : 's'}: [handoff document](${doc.split(path.sep).join('/')})`,
      });
    }
    // Not completed (cancelled, refused, or failed with its own notice): no
    // retry in this conversation; HANDOFF stays available.
  } catch (err) {
    console.error(`[arco] [${workflowId.slice(0, 8)}] auto-handoff failed:`, err);
    const obs2 = anyObserver(workflowId);
    if (obs2) {
      send(obs2, {
        type: 'system_notice',
        workflowId,
        content: `[AUTO-HANDOFF FAILED] ${err instanceof Error ? err.message : String(err)}. Click HANDOFF manually.`,
      });
    }
  }
  return true;
}

// Whether auto-handoff can count compactions for this tab now (provider,
// transport and the resolved auto-compaction policy, worker over cluster).
export async function autoHandoffAvailableFor(workflowId: string, wf: WorkflowState, cwd: string, cascade?: Awaited<ReturnType<typeof readSettings>> | null): Promise<AutoHandoffAvailability> {
  const settings = cascade === undefined ? await readSettings(cwd).catch(() => null) : cascade;
  const provider = wf.primary.provider;
  const claudeTransport = provider === 'claude' ? await resolveClaudeTransport(wf, cwd) : undefined;
  const codexTransport = wf.config.codexTransport ?? (settings?.codex?.transport === 'appserver' ? 'appserver' : 'exec');
  const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  const ollamaSaved = settings?.ollama?.compaction?.enabled !== undefined || settings?.ollama?.compaction?.threshold !== undefined;
  const compaction = resolveProviderAutoCompaction(wf.config.autoCompaction, clusterId ? clusterStore.getAutoCompaction(clusterId) : undefined, provider, claudeTransport ?? '', wf.config.claudeNativeCompact === true, ollamaSaved);
  return autoHandoffAvailability({
    provider,
    claudeTransport,
    codexTransport,
    chat: isChatWorkflow(wf.config),
    compaction,
    ollamaSavedEnabled: ollamaSaved ? settings?.ollama?.compaction?.enabled !== false : undefined,
  });
}

export function freshAutoCompactionPercent(provider: string, transport: string, outcome: { error?: string; lastPromptTokens?: number; modelContextWindow?: number; freshContextWindow?: number }): number | undefined {
  if (outcome.error || !(provider === 'antigravity-cli' || isHostedApiProvider(provider) || (provider === 'claude' && transport === 'native') || (provider === 'codex' && transport === 'appserver'))) return undefined;
  const numerator = outcome.lastPromptTokens;
  const denominator = provider === 'codex' ? outcome.freshContextWindow : outcome.modelContextWindow;
  if (typeof numerator !== 'number' || !Number.isFinite(numerator) || numerator <= 0 || typeof denominator !== 'number' || !Number.isFinite(denominator) || denominator <= 0) return undefined;
  const ratio = numerator / denominator;
  return Number.isFinite(ratio) ? Math.min(100, Math.round(ratio * 100)) : undefined;
}

type PolicyReading = { percent: number; sessionId: string | undefined; provider: string; transport?: string };
const policyAttempts = new WeakMap<WorkflowState, { sessionId: string | undefined; provider: string; fired: boolean; awaitingReading: boolean; highAfterSuccess: number }>();
export function resetAutoCompactionCycle(wf: WorkflowState): void { policyAttempts.delete(wf); }

export async function maybeAutoCompactPolicy(
  workflowId: string, wf: WorkflowState, cwd: string, policy: import('@arco/shared').AutoCompactionPolicy,
  reading: PolicyReading | undefined, expectedClaim: number, ws?: WebSocket, session?: Session,
): Promise<boolean> {
  if (lastBusyClaim.get(wf) !== expectedClaim) return true;
  if (!policy.enabled || !reading || !Number.isFinite(reading.percent) || reading.percent < 0 || wf.busy || isChatWorkflow(wf.config)) return false;
  if (reading.provider !== wf.primary.provider || reading.sessionId !== wf.primarySessionId) return false;
  const gemini = reading.provider === 'antigravity-cli';
  // OpenRouter has no provider session: its conversation is the saved events.
  if (reading.provider !== 'claude' && reading.provider !== 'codex' && !isHostedApiProvider(reading.provider) && !gemini) return false;
  if ((reading.provider === 'codex' || gemini) && !reading.sessionId) return false;
  const isFencedGemini = () => {
    const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
    return gemini && !!clusterId && isIsolatedAccessMode(clusterStore.getMemberAccessMode(clusterId, workflowId));
  };
  if (isFencedGemini()) return false;
  let state = policyAttempts.get(wf);
  if (!state || state.sessionId !== reading.sessionId || state.provider !== reading.provider) {
    state = { sessionId: reading.sessionId, provider: reading.provider, fired: false, awaitingReading: false, highAfterSuccess: 0 };
    policyAttempts.set(wf, state);
  }
  if (reading.percent < policy.thresholdPercent) {
    state.awaitingReading = false;
    if (reading.percent < policy.thresholdPercent - 5) state.fired = false;
    state.highAfterSuccess = 0;
    return false;
  }
  if (state.awaitingReading) {
    state.awaitingReading = false;
    state.highAfterSuccess++;
    if (state.highAfterSuccess === 3) {
      broadcastWorkflow(workflowId, { type: 'system_notice', workflowId, content: `Automatic compaction has run after each of the last 3 turns and the context is still at or above the ${policy.thresholdPercent}% threshold at turn end. It keeps running. If the turns are simply large this is expected; otherwise raise the threshold or use HANDOFF.` });
    }
  }
  if (state.fired) return false;
  // Prevent retries of an unsuccessful compact until a later valid reading
  // confirms a drop. Mark before awaiting any external work.
  state.fired = true;
  const observedClaim = expectedClaim;
  const obs = ws ?? anyObserver(workflowId);
  if (!obs || !deps.handleCompactWorkflow) return true;
  const activeSession = session ?? sessions.get(obs) ?? { id: 'auto', workflowIds: new Set([workflowId]), clusterIds: new Set(), clusterObserved: new Map() };
  await deps.handleCompactWorkflow(obs, activeSession, { type: 'compact_workflow', workflowId }, async (claim) => {
    const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
    if (reading.provider === 'claude' && reading.transport && await resolveClaudeTransport(wf, cwd) !== reading.transport) return false;
    const current = resolveProviderAutoCompaction(wf.config.autoCompaction, clusterId ? clusterStore.getAutoCompaction(clusterId) : undefined, wf.primary.provider, reading.transport ?? (wf.primary.provider === 'claude' ? 'native' : ''), wf.config.claudeNativeCompact === true);
    if (isFencedGemini() || wf.busy || lastBusyClaim.get(wf) !== observedClaim || wf.primarySessionId !== reading.sessionId || wf.primary.provider !== reading.provider || !current?.enabled || current.thresholdPercent !== policy.thresholdPercent) return false;
    return claim();
  }, `context ${reading.percent}% >= ${policy.thresholdPercent}%`, () => {
    // The CLI may accept /compact without confirming a smaller retained
    // context. Require a fresh drop before another Gemini attempt.
    if (!gemini && policyAttempts.get(wf) === state) { state.fired = false; state.awaitingReading = true; }
  });
  return true;
}

export async function runExplicitContextActions(
  workflowId: string, wf: WorkflowState, cwd: string,
  policy: import('@arco/shared').AutoCompactionPolicy, reading: PolicyReading | undefined,
  busyToken: number, ws?: WebSocket, session?: Session,
): Promise<'stale' | 'compact-attempted' | 'done'> {
  if (lastBusyClaim.get(wf) !== busyToken) return 'stale';
  // A due auto-handoff starts a fresh session, so this boundary needs no
  // fold or compaction.
  if (await maybeAutoHandoff(workflowId, wf, cwd)) return 'done';
  if (lastBusyClaim.get(wf) !== busyToken) return 'stale';
  // Ollama compacts at the next pre-dispatch boundary.
  if (wf.primary.provider === 'ollama' && policy.enabled) return 'done';
  let foldClaim: number | undefined;
  const folded = await maybeAutoFold(workflowId, wf, cwd, (token) => { foldClaim = token; }, () => lastBusyClaim.get(wf) === busyToken);
  if (lastBusyClaim.get(wf) !== (foldClaim ?? busyToken)) return 'stale';
  // Failed or cancelled folds also consume this measurement.
  if (folded) { wf.lastContextPercent = 0; wf.lastContextBudgetPct = undefined; }
  if (foldClaim !== undefined) return 'done';
  if (await maybeAutoCompactPolicy(workflowId, wf, cwd, policy, reading, busyToken, ws, session)) return 'compact-attempted';
  return 'done';
}

// NATIVE_COMPACTION_PLAN Phase 3 — the continuance prompt the opt-in auto-continue
// sends to resume work from the compacted seed. Mirrors the client-side
// COMPACT_CONTINUE_PROMPT (TerminalInput) so manual-Continue and auto-continue
// feel identical. Kept here (server) so the auto path doesn't depend on a client.
export const COMPACT_CONTINUE_PROMPT =
  'Context was just compacted into a summary. Re-orient from that summary and continue the work in progress — pick up exactly where we left off.';

// NATIVE_COMPACTION_PLAN Phase 3 — dispatch the opt-in continuance turn after a
// successful compaction. Shared by the automatic policy path and the
// manual COMPACT button (compactHandlers, which calls this directly). Goes through
// the normal operator-message path so the continuance turn is a real, visible
// turn in events.jsonl (operator-readable per the four-question test), echoes a
// short system_notice, and queues correctly if the operator raced a message in.
// `interjection=false` because wf.busy is false at the call site (compaction
// released the lock) — this starts a fresh turn, not a steer.
export async function maybeAutoContinueAfterCompact(
  workflowId: string,
  ws: WebSocket,
  session: Session,
): Promise<void> {
  broadcastWorkflow(workflowId, {
    type: 'system_notice',
    workflowId,
    content: '[AUTO-CONTINUE] Resuming from the compacted summary (auto-continue is ON for this tab).',
  });
  try {
    await handleUserMessage(ws, session, workflowId, COMPACT_CONTINUE_PROMPT, undefined, undefined, false, undefined, undefined);
  } catch (err) {
    console.error(`[arco] [${workflowId.slice(0, 8)}] auto-continue dispatch failed:`, err);
  }
}

// After the turn loop settles, check if a calibration pty should run for this
// session. Fires once per zone (A/B/C) per session, idle-only. If a primary
// turn starts while calibration is running, the pty is cancelled via
// wf.cancelCalibration (set by the primary turn handler in handleUserMessage).
export async function maybeCalibrate(workflowId: string, wf: WorkflowState, cwd: string): Promise<void> {
  const sessionId = wf.primarySessionId;
  const model = wf.primary.model;
  const claim = lastBusyClaim.get(wf);
  const revocation = busyRevocations.get(wf);
  const stillIdle = () => workflows.get(workflowId) === wf && !wf.busy
    && wf.primary.provider === 'claude' && wf.primarySessionId === sessionId
    && wf.primary.model === model && lastBusyClaim.get(wf) === claim
    && busyRevocations.get(wf) === revocation;
  if (!sessionId || !stillIdle() || wf.cancelCalibration) return;
  // CLI transport only. Native gets exact token counts from the API
  // (lastPromptTokens) — the byte-ratio estimator this tunes never runs for
  // it. Worse than useless: the `--print "/context"` probe APPENDS synthetic
  // turns ("Continue from where you left off." / "No response requested.") to
  // whatever session id it resumes — against a Native tab's stale handoff-era
  // CLI session that polluted a file the session watcher was treating as
  // transcript truth.
  if (await resolveClaudeTransport(wf, cwd) === 'native') return;
  if (!stillIdle()) return;

  const cal: CalibrationState = wf.calibration ?? {
    ratio: BYTES_PER_TOKEN_DEFAULT,
    overhead: OVERHEAD_TOKENS_DEFAULT,
    zonesCalibrated: new Set(),
  };

  // Get current estimate to detect zone crossing
  const est = await estimateContextFill(cwd, sessionId, wf.primary.model, cal).catch(() => null);
  if (!est || !stillIdle()) return;

  const currentPercent = est.percentOfWindow;
  const prevPercent = wf.lastContextPercent;
  wf.lastContextPercent = currentPercent;

  // Don't calibrate near a full window: not worth the latency when the CLI's
  // own compaction is imminent.
  if (currentPercent >= 90) return;

  // Skip when the estimator already has ground truth from the JSONL usage
  // blocks — calibration only exists to tune the byte-count ratio, and the
  // ground-truth path doesn't use that ratio at all. Running /context here
  // would just spawn an extra `claude --print` for no gain.
  if (est.method === 'ground-truth') return;

  // First observation (prev undefined, e.g. fresh workflow, resumed native
  // session, or just-restarted server): treat `from` as 0 so the overlap test
  // catches every uncalibrated zone the session has already passed through.
  // Previously this used `current`, which produced a zero-width range
  // [current, current] — if `current` happened to sit between zone ranges
  // (e.g. 34%, in the gap between A 20–30 and B 45–55), no zone matched and
  // calibration never fired. Resumed sessions mid-range stayed on the raw
  // byte-count estimate (○ glyph) forever. Using 0 means we'll calibrate the
  // highest uncalibrated zone we've crossed, which is what we want.
  const fromPercent = Number.isFinite(prevPercent) ? (prevPercent as number) : 0;
  const zone = highestUncalibratedZoneCrossed(fromPercent, currentPercent, cal.zonesCalibrated);
  if (!zone) return;

  console.log(`[arco] [${workflowId.slice(0, 8)}] calibrating zone ${zone} at ${currentPercent}%`);

  if (!stillIdle() || wf.cancelCalibration) return;
  let cancelProbe: (() => void) | undefined;
  let cancelled = false;
  const cancel = () => { cancelled = true; cancelProbe?.(); };
  wf.cancelCalibration = cancel;
  let result: import('../contextCalibrator.js').CalibrationResult | null = null;
  try {
    result = await runCalibration(sessionId, wf.primary.model, cwd, est.jsonlBytes, (cancelFn) => {
      cancelProbe = cancelFn;
      if (cancelled || !stillIdle()) cancelFn();
    });
  } catch (err) {
    console.error(`[arco] [${workflowId.slice(0, 8)}] calibration error:`, err);
  }
  if (wf.cancelCalibration === cancel) wf.cancelCalibration = undefined;
  if (cancelled || !stillIdle()) return;

  if (!result) {
    console.warn(`[arco] [${workflowId.slice(0, 8)}] calibration zone ${zone} failed or was cancelled`);
    return;
  }

  cal.zonesCalibrated.add(zone);
  cal.ratio = result.ratio;
  cal.overhead = result.overhead;
  cal.lastGroundTruth = Date.now();
  wf.calibration = cal;

  // Persist so server restarts don't drop back to the byte-count heuristic.
  // Best-effort — a failed write just means the next restart recalibrates.
  writeCalibrationToMeta(cwd, workflowId, cal.ratio, cal.overhead, cal.lastGroundTruth).catch((err) => {
    console.error(`[arco] [${workflowId.slice(0, 8)}] calibration meta write failed:`, err);
  });

  console.log(
    `[arco] [${workflowId.slice(0, 8)}] calibration zone ${zone} complete:` +
    ` ratio=${result.ratio.toFixed(2)} B/T, overhead=${result.overhead},` +
    ` ground-truth total=${result.groundTruthTotalTokens}, messages=${result.groundTruthMessagesTokens}`,
  );

  // Re-estimate with the new calibration values and broadcast to all observers.
  const calEst = await estimateContextFill(cwd, sessionId, wf.primary.model, cal).catch(() => null);
  if (calEst) {
    broadcastTransient(workflowId, {
      type: 'context_usage',
      workflowId,
      ...calEst,
      claudeSessionId: sessionId,
    });
    wf.lastContextPercent = calEst.percentOfWindow;
  }
}

// Plan-less workflows receive a single-line note describing plan creation and
// attachment. It preserves the parseable phase and checkbox structure and can
// be stripped from session replay without duplicating the user message.
function planAuthoringNote(cwd: string, workflowId: string, publicProject = false): string {
  return (
    `[No project plan is attached to this Arco workflow. If asked to create/attach one, do NOT just write a ` +
    `markdown file — a loose file is invisible to Arco. Prefer the \`plan_create\` tool (MCP server \`arco\`) ` +
    `if you have it — one call, title + body, creates and attaches. Otherwise write the body to a scratch file, then POST it (this ` +
    `two-step avoids hand-escaping markdown into JSON): ` +
    `jq -n --rawfile body /tmp/plan.md --arg t 'Plan title' '{title:$t,body:$body,workflowId:"${workflowId}",attach:true}' ` +
    `| curl -sS --fail-with-body -X POST 'http://127.0.0.1:${PORT}/api/plans?path=${encodeURIComponent(cwd)}' ` +
    `-H 'Content-Type: application/json' -d @- ` +
    `— a success response echoes the created plan's id. To attach one that already exists: ` +
    `POST /api/plans/attach?path=<cwd>&planId=<id>&workflowId=${workflowId}. ` +
    `The body's structure is parsed, not decorative: one \`### Phase name\` heading per phase, and every task a ` +
    `top-level \`- [ ] task\` checkbox line (indent subtasks under it). A plan without checkboxes parses to zero ` +
    `reviewable items. An Arco plan has two parts: a lean checklist (one or two lines per task) and its reference ` +
    `docs, which hold the specs/research/design detail. After creating the plan, write each doc with \`plan_ref_write\` ` +
    `(or as files at .arco/plans/<planId>.refs/<slug>.md — not loose design files elsewhere in the repo) and link it ` +
    `from every task that depends on it as \`[label](ref:slug)\`; whoever works that task reads the linked ref first. ` +
    (publicProject ? `This project is public. Include a Privacy and public safety section in any new plan, fitted to this project and its risks. ` : '') +
    `Don't create a plan unless asked.]\n\n`
  );
}

export interface SeenPlanSnapshot { id: string; title: string; updatedAt: number; wasEdited: boolean }

export async function buildPlanPrefix(
  cwd: string,
  wf: WorkflowState,
  workflowId: string,
  onPlan?: (snapshot: SeenPlanSnapshot) => void,
): Promise<string> {
  if (!cwd) return '';
  if (!wf.planId) {
    const isPublic = await getEffectivePublicProjectChoice(cwd).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    return planAuthoringNote(cwd, workflowId, isPublic === true);
  }
  const plan = await readPlan(cwd, wf.planId).catch(() => null);
  if (!plan) {
    // Plan was deleted out from under us. Detach quietly so future turns
    // don't keep failing the read.
    wf.planId = undefined;
    try {
      await updateMeta(cwd, workflowId, (meta) => {
        if (!meta.planId) return false;
        delete meta.planId;
        delete meta.planLastSeenUpdatedAt;
      });
    } catch { /* best-effort */ }
    broadcastWorkflow(workflowId, { type: 'plan_detached', workflowId });
    return '';
  }
  let lastSeen = 0;
  try {
    const meta = await readMeta(cwd, workflowId);
    lastSeen = meta?.planLastSeenUpdatedAt ?? 0;
  } catch { /* best-effort */ }
  const isFirstAttach = lastSeen === 0;
  const wasEdited = !isFirstAttach && plan.updatedAt > lastSeen;
  onPlan?.({ id: plan.id, title: plan.title, updatedAt: plan.updatedAt, wasEdited });
  // Refs ride the same one line — slugs only (charset [a-z0-9-], so they
  // can't break the single-line PLAN_PREFIX_RE), capped so a ref-heavy plan
  // doesn't bloat every turn.
  const refs = await listPlanRefs(cwd, plan.id).catch(() => []);
  const refsNote = ` ${refsDoctrine(plan.id, refs.map((r) => r.slug))}`;
  const livingDocNote = `The plan is a working contract — read it freely, and tick off completed checklist items (\`- [ ]\` → \`- [x]\`) when you finish them this turn. Do NOT add new sections, headings, or substantive content on your own initiative — even if you have findings, research results, or scope expansions you think belong there. Surface those in your reply and ask whether to add them. Tick-offs and resolving inline open questions are fine; structural additions and new content require an explicit operator cue.`;
  // Always one-liner — never inject the full body. The agent reads the file
  // on demand if it cares about the current state. Earlier behavior injected
  // the full body on first attach AND on every edit (which the agent itself
  // could trigger via tick-off, creating a feedback loop where every working
  // turn re-injected ~1.5–5KB of prose). The one-liner saves that bandwidth
  // unconditionally and avoids the duplicate-in-chat artifact when Claude's
  // session JSONL captures the prefix verbatim. Three variants flag whether
  // the agent should re-read for fresh content.
  let header: string;
  if (isFirstAttach) {
    header = `[Active project plan: "${plan.title}" — newly attached. Read the brief at .arco/plans/${plan.id}.md to orient.${refsNote} ${livingDocNote}]\n\n`;
  } else if (wasEdited) {
    header = `[Active project plan: "${plan.title}" — edited since last turn. Re-read .arco/plans/${plan.id}.md if you need the current state.${refsNote} ${livingDocNote}]\n\n`;
  } else {
    header = `[Active project plan: "${plan.title}" — file: .arco/plans/${plan.id}.md.${refsNote} ${livingDocNote}]\n\n`;
  }
  return header;
}

export async function recordPlanSeen(cwd: string, workflowId: string, wf: WorkflowState, snapshot: SeenPlanSnapshot | undefined, successful: boolean): Promise<void> {
  if (!successful || !snapshot || wf.planId !== snapshot.id) return;
  try {
    await updateMeta(cwd, workflowId, (meta) => {
      if (meta.planId !== snapshot.id) return false;
      meta.planLastSeenUpdatedAt = snapshot.updatedAt;
    });
  } catch { /* A later turn can repeat the reminder. */ }
}

export function geminiPlanLine(plan: SeenPlanSnapshot, cwd: string, chatMode: boolean): string {
  const file = chatMode ? path.join(cwd, '.arco', 'plans', `${plan.id}.md`) : `.arco/plans/${plan.id}.md`;
  return `Plan: ${JSON.stringify(plan.title)}, file ${file}${plan.wasEdited ? ' (edited since your last turn)' : ''}. Re-read it before acting on plan items.`;
}

export function projectQueue(items: QueueItem[]): Array<{ content: string; clientMessageId?: string; interrupt?: boolean; automaticKind?: import('@arco/shared').AutomaticMessageKind }> {
  return items.map((q) => ({
    content: q.content,
    ...(q.automaticKind ? { automaticKind: q.automaticKind } : {}),
    ...(q.interrupt ? { interrupt: true } : {}),
    ...(q.clientMessageId ? { clientMessageId: q.clientMessageId } : {}),
  }));
}
export function broadcastQueueUpdate(workflowId: string): void {
  const wf = workflows.get(workflowId);
  if (!wf) return;
  publishWorkerActivity(wf, 'queue_changed');
  broadcastWorkflow(workflowId, {
    type: 'queue_update',
    workflowId,
    steering: projectQueue(wf.queue.steering),
    followUp: projectQueue(wf.queue.followUp),
  });
}

// Phase 5 — synchronous drain of the steering bucket for the local-loop
// providers (Ollama / llama.cpp). Called between tool-result append and the
// next API round-trip. Drains the *whole* steering bucket (FIFO) on each
// hit — operators stack mid-turn steers as a cumulative thought ("and also
// …", "wait actually …") the same way they stack follow-ups; one-at-a-time
// delivery would force them to wait many tool iterations to land all
// pending corrections, which defeats the point of mid-turn steering. The
// follow-up bucket is left untouched so it still drains as the merged
// post-turn turn — the steer/follow-up split stays meaningful.
//
// Side effects: broadcasts `queue_update` (queue strip clears) and a
// `queued_messages_drained` to the originating socket so the optimistic
// QUEUED pill on the originator's chat row clears in lockstep — same wire
// shape the post-turn drain uses. The `user_message_echo` was already
// emitted at enqueue time (handleUserMessage) so we don't re-echo here;
// the persisted echo at the original timestamp is the authoritative
// audit record. Delivery attempt metadata places the input at its confirmed
// boundary for provider replay and review, while the live chat keeps the echo.
//
// Retry safety: the drain is destructive (splice) so a same-iteration
// re-call would return []. Provider-side retry loops that call drainSteer
// only at one point per loop iteration (the canonical spot, between tool
// results and the next streamOneTurn) cannot double-deliver. Recovery
// paths in llamacpp.ts inject their own synthetic user messages and skip
// past the hook — by design.
const originalSteerItems = new WeakMap<SteerItem, QueueItem>();

export function emitDeliveredSteerSkills(items: SteerItem[], emit: (kind: 'applied' | 'loaded', skill: ActivitySkill) => void): void {
  for (const item of items) emitDeliveredSkills(originalSteerItems.get(item)?.activitySkills ?? [], emit);
}

export function drainSteerForWorker(workflowId: string, ws: WebSocket, deliveryProvider?: WorkflowConfig['primaryProvider']): SteerItem[] {
  const wf = workflows.get(workflowId);
  if (!wf || wf.queue.steering.length === 0 || wf.primaryTurn?.holdSteer || wf.queue.steering.some((q) => q.interrupt)) return [];
  const drained = wf.queue.steering.splice(0);
  const deliveryId = randomUUID();
  broadcastQueueUpdate(workflowId);
  const drainedClientIds = drained
    .map((d) => d.clientMessageId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (drainedClientIds.length > 0 && (deliveryProvider ?? wf.primary.provider) !== 'codex') {
    broadcastWorkflow(workflowId, { type: 'turn_messages_delivered', workflowId, clientMessageIds: drainedClientIds, deliveryId });
  }
  if (drainedClientIds.length > 0) {
    send(ws, {
      type: 'queued_messages_drained',
      workflowId,
      deliveryId,
      clientMessageIds: drainedClientIds,
      drainedAt: Date.now(),
    });
  }
  console.log(`[arco] [${workflowId.slice(0, 8)}] mid-turn steer drained (${drained.length} item${drained.length === 1 ? '' : 's'}; follow-up bucket untouched)`);
  return drained.map((d) => {
    const pending = clusterToolsPending(wf, clusterStore.getClusterIdForWorkflow(workflowId));
    const raw = d.expandedContext ? d.content + d.expandedContext : d.content;
    const item: SteerItem = {
      deliveryId,
      // §D1 — mid-turn steer is delivered as a single `content` string through
      // the provider steer APIs (SteerItem has no separate context block), so a
      // steer message's expanded `@`-refs ride appended to its content. The echo
      // already went out compact at enqueue; this only affects what the model
      // sees mid-turn. Post-turn drain (the loop in handleUserMessage) uses the
      // separate-block path instead.
      content: pending ? (d.clusterBusyReminder ? CLUSTER_TOOLS_PENDING_AGENT : `${CLUSTER_TOOLS_PENDING_AGENT}\n\n${raw}`) : raw,
      ...(d.clientMessageId ? { clientMessageId: d.clientMessageId } : {}),
      ...(d.attachments && d.attachments.length > 0 ? { attachments: d.attachments } : {}),
    };
    originalSteerItems.set(item, d);
    return item;
  });
}

// Phase 6b — re-enqueue support for the Codex app-server worker. The worker
// drains via `drainSteerForWorker` (destructive splice) and dispatches
// `turn/steer` against the live turn; on failure (turnNotSteerable, late
// expectedTurnId mismatch, transport blip) the items have to land back in
// a queue. `bucket: 'steer'` re-fills the steering bucket so the next
// operator turn picks them up as steer; `bucket: 'follow-up'` routes them
// through the post-turn merge path, mirroring the behavior they would have
// had if the operator had pressed Alt+Enter instead of Enter at enqueue.
//
// We re-broadcast `queue_update` because `drainSteerForWorker` already
// emitted a snapshot showing the bucket empty; without the re-broadcast,
// the queue strip would stay clear visually while the items are actually
// re-queued.
export function requeueSteerForWorker(
  workflowId: string,
  ws: WebSocket,
  items: SteerItem[],
  bucket: 'steer' | 'follow-up',
): void {
  const wf = workflows.get(workflowId);
  if (!wf || items.length === 0) return;
  const arr = bucket === 'steer' ? wf.queue.steering : wf.queue.followUp;
  for (const item of items) {
    arr.push(originalSteerItems.get(item) ?? {
      content: item.content,
      ...(item.clientMessageId ? { clientMessageId: item.clientMessageId } : {}),
      ...(item.attachments && item.attachments.length > 0 ? { attachments: item.attachments } : {}),
    });
  }
  broadcastQueueUpdate(workflowId);
  // No `queued_messages_drained` undo — the originator's optimistic chat row
  // (and its QUEUED pill) was already cleared at drain time; the next drain
  // will re-clear once the steer succeeds. Leaving the optimistic row gone
  // is preferable to flicker-restoring it; the queue strip is the source of
  // truth for "items waiting" and the re-broadcast above repopulates it.
  console.log(
    `[arco] [${workflowId.slice(0, 8)}] mid-turn steer re-queued (bucket=${bucket}, items=${items.length})`,
  );
  if (!wf.busy) {
    const epoch = busyRevocations.get(wf) ?? 0;
    if (!hasRequeuedSteerDrain(wf)) requeuedSteerDrains.set(wf, { epoch, active: false });
    resumeRequeuedSteer(workflowId, wf);
  }
  // ws is unused today (no per-originator notification); keep the parameter
  // for parity with drainSteerForWorker so future per-tab signaling can wire
  // through here without re-threading the call sites.
  void ws;
}

export { persistInitialMeta } from '../workflowMeta.js';

export async function writeCalibrationToMeta(
  cwd: string,
  workflowId: string,
  ratio: number,
  overhead: number,
  lastGroundTruth: number,
): Promise<void> {
  // Locked RMW — calibration lands post-turn, concurrently with plan-prefix /
  // chat-preview / handler meta writes; an unlocked read→write drops theirs.
  await updateMeta(cwd, workflowId, (meta) => {
    meta.calibration = { ratio, overhead, lastGroundTruth };
  });
}

// Automatic busy reminders use the same steering queue as a manual nudge.
// Losing the busy turn during async preparation drops the reminder instead
// of creating a new turn or steering a newer generation.
export async function enqueueBusyReminder(workflowId: string, content: string, allow?: () => boolean): Promise<boolean> {
  let accepted = false;
  const ws = { readyState: WebSocket.CLOSED, send: () => undefined } as unknown as WebSocket;
  const session = { id: 'busy-reminder', workflowIds: new Set([workflowId]), clusterIds: new Set<string>(), clusterObserved: new Map() } as Session;
  await handleUserMessage(ws,session,workflowId,content,undefined,undefined,true,'steer',undefined,undefined,
    { automaticKind: 'auto-pickup', clusterBusyReminder: true, busyOnly: true, busyOnlyGuard: allow, onBusyQueued: () => { accepted = true; } });
  return accepted;
}

/** Whether an ISOLATED or RESEARCHER member can run on this provider and transport. */
export function fencedMemberProviderAllowed(accessMode: ClusterMemberAccessMode, provider: string, claudeTransport?: string, codexTransport?: string): boolean {
  if (!isIsolatedAccessMode(accessMode)) return true;
  if (provider === 'claude') return claudeTransport === 'native' || claudeTransport === 'cli';
  if (provider === 'codex') return codexTransport === 'appserver';
  if (provider === 'cursor') return true;
  // Local models use fenced tools; Gemini (docs/RESEARCH.md "Gemini researchers") starts its own fence.
  return accessMode === 'researcher' && (provider === 'ollama' || provider === 'llamacpp' || provider === 'antigravity-cli');
}

export async function handleUserMessage(
  ws: WebSocket,
  session: Session,
  workflowId: string,
  content: string,
  clientMessageId: string | undefined,
  attachments: string[] | undefined,
  interjection: boolean,
  kind: 'steer' | 'follow-up' | 'interrupt' | undefined,
  primitive: 'docs' | 'git' | 'plan-review' | undefined,
  pickedSkills?: Array<{ scope: 'project' | 'global' | 'builtin'; slug: string }>,
  // drainQueueIfIdle only: take the prompt from wf.queue at claim time
  // instead of `content` (items were echoed + expanded at enqueue).
  opts?: { operatorInitiated?: boolean; operatorAction?: boolean; geminiSend?: string; clusterBusyReminder?: boolean; automaticKind?: import('@arco/shared').AutomaticMessageKind; fromQueue?: boolean; busyOnly?: boolean; busyOnlyGuard?: () => boolean; onBusyQueued?: () => void; backgroundEvent?: boolean; onBackgroundSettled?: (error?: string) => void; claimGuard?: (claim: () => boolean) => Promise<boolean> },
): Promise<void> {
  const fromQueue = opts?.fromQueue === true;
  const wf = workflows.get(workflowId);
  if (!wf) {
    send(ws, { type: 'error', message: `Unknown workflow ${workflowId.slice(0, 8)}` });
    return;
  }
  // docs/PROTOCOL_CLUSTER.md "Gemini members": a Gemini member turn needs the
  // single-use ticket for this member and this exact text, checked here and
  // again when queued input is taken. Other Antigravity turns accept only
  // operator messages.
  const geminiMember = wf.primary.provider === 'antigravity-cli' && isGeminiMember(workflowId);
  const antigravityInputOk = (item: { operatorInitiated?: boolean; automaticKind?: string; geminiSend?: string; content: string }, check: typeof geminiSendValid): boolean =>
    geminiMember
      ? ((item.operatorInitiated === true && (!item.automaticKind || item.automaticKind === 'nudge'))
        || (item.automaticKind === 'auto-pickup' && geminiPickupAllowed(workflowId)))
        && check(item.geminiSend, workflowId, item.content)
      : item.operatorInitiated === true && !item.automaticKind;
  const queuedOperatorInput = fromQueue && [...wf.queue.steering, ...wf.queue.followUp].length > 0
    && [...wf.queue.steering, ...wf.queue.followUp].every(item => antigravityInputOk(item, geminiSendValid));
  const directOperatorInput = !fromQueue && antigravityInputOk({ operatorInitiated: opts?.operatorInitiated, automaticKind: opts?.automaticKind, geminiSend: opts?.geminiSend, content }, geminiSendValid);
  if (wf.primary.provider === 'antigravity-cli' && (!(directOperatorInput || queuedOperatorInput) || opts?.backgroundEvent || primitive || (isChatWorkflow(wf.config) && wf.config.incognito))) {
    send(ws, { type: 'error', workflowId, message: geminiMember ? GEMINI_OPERATOR_ONLY_REFUSAL : 'Antigravity accepts only operator messages in an Agent tab or saved Chat.' });
    return;
  }
  if (wf.primary.provider === 'antigravity-cli' && /^\s*\/schedule(?:\s|$)/i.test(content)) {
    send(ws, { type: 'error', workflowId, message: 'Antigravity scheduling is unavailable in Arco because it runs unattended.' });
    return;
  }
  // The turn this call was made against is fixed before any await, so a
  // turn revoked and replaced meanwhile is recognised as stale.
  const busyOnlyClaim = lastBusyClaim.get(wf);
  const interruptEpoch = busyRevocations.get(wf) ?? 0;
  const promotion = await import('../research/quickPromotion.js');
  if (storageMigrations.has(wf) || promotion.hasQuickPromotion(workflowId)) {
    const yielded = await promotion.yieldQuickPromotionToMessage(workflowId);
    if (!yielded || storageMigrations.has(wf)) {
      send(ws, { type: 'error', message: 'Message not sent: workflow storage is moving. Wait for the scaffold to finish, then resend.' });
      return;
    }
  }
  incomingMessages.set(wf, (incomingMessages.get(wf) ?? 0) + 1);
  try {
  if (opts?.busyOnly && !wf.busy) return;
  const cwd = wf.config.workingDirectory;
  if (!cwd) {
    send(ws, { type: 'error', message: 'Workflow has no working directory configured.' });
    return;
  }
  const memberClusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  const chatMode = isChatWorkflow(wf.config);
  const incognito = chatMode && wf.config.incognito === true;
  const trackOllama = wf.primary.provider === 'ollama' && !chatMode;
  const ollamaEchoFields = trackOllama ? {
    ollamaReplayInput: true,
    ollamaOperatorInput: opts?.operatorInitiated === true && !opts.automaticKind && !opts.backgroundEvent,
  } : {};
  if (!clientMessageId) clientMessageId = randomUUID();
  // Chat tabs expose no project tools; web_search/web_fetch is the one
  // exception the operator can arm (default on for a saved Chat). Computed per
  // turn so the header toggle takes effect on the next message, and passed
  // down so each provider arms its own web surface.
  const chatWeb = chatMode && chatWebArmed(wf.config, wf.primary.provider);
  const clusterAccessMode = memberClusterId
    ? clusterStore.getMemberAccessMode(memberClusterId, workflowId)
    : 'standard';
  const isolatedMember = isIsolatedAccessMode(clusterAccessMode);
  const clusterWebAccess = !isolatedMember || !memberClusterId || clusterStore.getMemberWebAccess(memberClusterId, workflowId);
  const projectContextEnabled = !chatMode && !isolatedMember;
  if (chatMode && !CHAT_PROVIDERS.has(wf.primary.provider)) {
    send(ws, { type: 'error', workflowId, message: `${wf.primary.provider} is not available in Chat mode.` });
    return;
  }
  const configuredTrustSource = wf.config.managedWorktreeSourceCwd;
  const managedTrustSource = configuredTrustSource
    && await isManagedBakeoffWorktree(configuredTrustSource, cwd).catch(() => false)
      ? configuredTrustSource
      : undefined;
  const researcherClaudeCli = isolatedMember && wf.primary.provider === 'claude' && wf.config.claudeTransport === 'cli';
  const researcherCodex = isolatedMember && wf.primary.provider === 'codex' && wf.config.codexTransport === 'appserver';
  const researcherCursor = isolatedMember && wf.primary.provider === 'cursor';
  if (clusterAccessMode === 'isolated' && (researcherClaudeCli || researcherCodex || researcherCursor)) clusterStore.setMemberFenceState(workflowId, 'checking');
  if (clusterAccessMode === 'researcher') {
    const research = await loadResearch(memberClusterId).catch(() => null);
    const researcher = research && researcherFor(research, workflowId);
    const transport = wf.config.ultracode ? 'cli' : wf.config.claudeTransport;
    if (!researcher || researcher.provider !== wf.primary.provider
      || (wf.primary.provider === 'claude' && transport !== (researcher.claudeTransport ?? 'native'))) {
      send(ws, { type: 'error', workflowId, message: 'The researcher provider or transport differs from its research project.' });
      return;
    }
  }
  if (!fencedMemberProviderAllowed(clusterAccessMode, wf.primary.provider, wf.config.claudeTransport, wf.config.codexTransport)) {
    send(ws, {
      type: 'error',
      message: clusterAccessMode === 'researcher'
        ? 'researchers run on Claude Native, sandboxed Claude CLI, sandboxed Codex, sandboxed Cursor, sandboxed Gemini or a local model'
        : 'isolated cluster members require Claude Native, sandboxed Claude CLI, sandboxed Codex or sandboxed Cursor',
    });
    return;
  }
  // The operator typing to a researcher is recorded in the round record.
  if (clusterAccessMode === 'researcher' && memberClusterId && !fromQueue && !opts?.automaticKind
    && session.id !== RESEARCH_SYNTHETIC_SESSION && content.trim()) {
    void researchRounds.recordTargeted(memberClusterId, workflowId, 'operator', content)
      .catch((error) => console.error('[arco] research targeted message not recorded:', error));
  }

  // Explicit built-in slash commands are resolved before queueing, so queued
  // turns retain the same pick. A trusted project or global copy takes priority.
  if (projectContextEnabled && wf.primary.provider !== 'antigravity-cli' && !fromQueue) {
    const invocation = /^\/(grill-me|grill-with-docs|wait-what|retro|improve-codebase-architecture)(?:\s|$)/i.exec(content);
    if (invocation) {
      const requested = invocation[1].toLowerCase();
      const slug = requested === 'improve-codebase-architecture' ? 'architecture-review' : requested;
      const include = await projectTrust.resolveTrustStatus(managedTrustSource ?? cwd).catch(() => 'ask' as const) === 'always';
      const catalog = await listSkills(cwd, { includeProject: include });
      const own = [...catalog.project, ...catalog.global].find((s) => s.slug.toLowerCase() === requested || s.name.toLowerCase() === requested);
      const builtin = catalog.builtin.find((s) => s.slug === slug);
      if (own?.off || (!own && builtin?.off)) {
        send(ws, { type: 'error', workflowId, message: `/${requested} is turned off.` });
        return;
      }
      if (own) pickedSkills = [...(pickedSkills ?? []), { scope: own.scope, slug: own.slug }];
      else if (builtin && !builtin.replaced) pickedSkills = [...(pickedSkills ?? []), { scope: 'builtin', slug }];
    }
  }

  // DD10 — parameterized `/prompt` command expansion. Runs FIRST (before
  // context-refs + before any echo/record) so events.jsonl carries the expanded
  // turn, and so `@`-refs inside an expanded template still expand below. A
  // project-scope template is gated behind DD7 trust (key on the raw decision —
  // a cloned repo's `.arco/prompts/*.md` is an injection vector). No matching
  // template ⇒ the text passes through untouched as a normal turn.
  if (projectContextEnabled && wf.primary.provider !== 'antigravity-cli' && !fromQueue) {
    const invocation = parsePromptInvocation(content);
    if (invocation) {
      const trustStatus = await projectTrust.resolveTrustStatus(
        managedTrustSource ?? cwd,
      ).catch(() => 'ask' as const);
      const includeProject = trustStatus === 'always';
      const expanded = await expandPromptCommand(invocation.name, invocation.argsRaw, cwd, { includeProject }).catch((err) => {
        console.error(`[arco] [${workflowId.slice(0, 8)}] prompt-command expansion failed:`, err);
        return null;
      });
      if (expanded) {
        content = expanded.expanded;
        broadcastWorkflow(workflowId, {
          type: 'system_notice',
          workflowId,
          content: `[PROMPT] Expanded /${invocation.name} (${expanded.scope}) into this turn.`,
        });
      } else if (!includeProject && await projectPromptExists(invocation.name, cwd).catch(() => false)) {
        // A project template EXISTS but the repo isn't trusted — explain the
        // suppression rather than silently sending the literal `/name`.
        broadcastWorkflow(workflowId, {
          type: 'system_notice',
          workflowId,
          content: `[PROMPT] /${invocation.name} is a project template but this repo isn't trusted (${trustStatus}) — it was NOT expanded. Trust the repo to enable it.`,
        });
      }
    }
  }

  // docs/ARCHITECTURE.md - context-refs expansion. Expand `@`-refs
  // (`@file:`, `@diff`, `@staged`, `@git:N`; `@url:` deferred) ONCE here, before
  // the busy/queue split, so queued AND immediate sends both carry the result.
  // The operator's chat echo stays compact (raw `content`); the expanded block
  // is appended to the MODEL prompt only (below for immediate; on the QueueItem
  // for queued). A system_notice summarizes the expansion so it's visible +
  // reviewable in events.jsonl (the four-question test). Never throws — the
  // expander converts every failure to a notice.
  const contextExpansion: ContextExpansion = !projectContextEnabled || wf.primary.provider === 'antigravity-cli' || fromQueue
    ? { block: '', notices: [], expandedCount: 0 }
    : await expandContextRefs(cwd, content, { windowSize: lookupCtx(wf.primary.model) }).catch((err) => {
    console.error(`[arco] [${workflowId.slice(0, 8)}] context-ref expansion failed:`, err);
    return { block: '', notices: [], expandedCount: 0 };
  });
  if (contextExpansion.notices.length > 0) {
    send(ws, {
      type: 'system_notice',
      workflowId,
      content:
        `[CONTEXT REFS] expanded ${contextExpansion.expandedCount} ref` +
        `${contextExpansion.expandedCount === 1 ? '' : 's'} into this turn's context:\n` +
        contextExpansion.notices.map((n) => `  • ${n}`).join('\n'),
    });
  }
  let expandedContext = contextExpansion.block || undefined;
  const contextAttachments = contextExpansion.attachments ?? [];

  const editPickedSkills = Array.isArray(pickedSkills)
    ? pickedSkills.filter(p => p && ['project', 'global', 'builtin'].includes(p.scope) && typeof p.slug === 'string' && p.slug.length > 0)
      .filter((p, index, all) => all.findIndex(other => other.scope === p.scope && other.slug === p.slug) === index)
      .map(({ scope, slug }) => ({ scope, slug })) : undefined;
  pickedSkills = editPickedSkills;

  let resolvedPickNames: ActivitySkill[] = [];
  let queuedSkillNames: ActivitySkill[] = [];

  // A synchronous provider drain cannot load one-shot skills. Resolve them
  // before admitting a busy send; both drain paths then carry the same block.
  if (wf.busy && pickedSkills?.length) {
    const selectedBlock = await resolvePickedSkillsBlock(pickedSkills, true);
    queuedSkillNames = resolvedPickNames;
    if (selectedBlock) expandedContext = `${expandedContext ?? ''}\n\n${selectedBlock}`;
    pickedSkills = undefined;
  }

  // STOP/removal during async ref/trust preparation revokes every pending
  // send, before it can claim a fresh busy token or enter either queue.
  if (workflows.get(workflowId) !== wf || (busyRevocations.get(wf) ?? 0) !== interruptEpoch) {
    if (clientMessageId) send(ws, { type: 'queued_message_cancelled', workflowId, clientMessageId });
    return;
  }

  // Busy sends are echoed once and queued. Interrupt is a priority turn after
  // provider teardown; it must keep this loop's busy claim and older queue.
  //
  // Phase 4 — `kind` selects steering vs follow-up bucket. Default 'follow-up'
  // for back-compat with pre-Phase-4 clients (they sent `interjection: true`
  // with no kind, which matched today's silent post-turn flush; follow-up is
  // the closest fit). Phase 4 ships visible/rebindable; both kinds still
  // drain post-turn — Phases 5–7 turn on real mid-turn delivery for steer
  // per provider.
  if (opts?.busyOnly && (!wf.busy || wf.computerResetting || lastBusyClaim.get(wf) !== busyOnlyClaim || (opts.busyOnlyGuard && !opts.busyOnlyGuard()))) return;
  if (opts?.claimGuard && (wf.busy || wf.computerResetting || hasRequeuedSteerDrain(wf))) return;
  if (wf.busy || wf.computerResetting || (!fromQueue && hasRequeuedSteerDrain(wf))) {
    if (primitive === 'plan-review') {
      send(ws, { type: 'system_notice', workflowId, content: '[PLAN DRAFT NOT STARTED] Wait for the current turn to finish, then try again.' });
      return;
    }
    // A drain lost the race to another holder; that holder's loop (or its own
    // drainQueueIfIdle) flushes the queue — nothing to enqueue here.
    if (fromQueue) return;
    if (!interjection) {
      // Non-interjection arriving while busy is a client bug (didn't tag it),
      // but we still queue rather than error — drops fewer operator messages.
      console.warn(`[arco] [${workflowId.slice(0, 8)}] user_message while busy without interjection flag — queuing anyway`);
    }
    const toolsPending = clusterToolsPending(wf, clusterStore.getClusterIdForWorkflow(workflowId));
    if (opts?.clusterBusyReminder && toolsPending) return;
    if (toolsPending && !opts?.clusterBusyReminder && opts?.automaticKind !== 'auto-pickup' && !opts?.backgroundEvent) broadcastWorkflow(workflowId, {
      type: 'system_notice', workflowId, content: CLUSTER_TOOLS_PENDING_NOTICE,
    });
    const interrupt = kind === 'interrupt' && !wf.config.voiceOperator
      && (wf.primary.provider === 'claude' || wf.primary.provider === 'codex')
      && wf.primaryTurn !== undefined && ownsBusy(wf, wf.primaryTurn.token);
    const bucket: 'steer' | 'follow-up' = interrupt ? 'steer'
      : isComputerBackgroundClaim(workflowId) || kind === 'interrupt' ? 'follow-up' : kind ?? 'follow-up';
    if (kind === 'interrupt' && !interrupt) broadcastWorkflow(workflowId, {
      type: 'system_notice', workflowId,
      content: '[INTERRUPT & SEND] No interruptible Claude or Codex primary turn is running. Your message is queued as a follow-up.',
    });
    if (!isolatedMember && !adoptPhoneDrafts(workflowId, attachments)) {
      send(ws, { type: 'error', workflowId, message: 'A phone attachment expired or belongs to another conversation.' });
      return;
    }
    const arr = bucket === 'steer' ? wf.queue.steering : wf.queue.followUp;
    const queuedAttachments = [...new Set([...(attachments ?? []), ...contextAttachments])];
    const queuedItem = { ...(wf.primary.provider === 'antigravity-cli' && opts?.operatorInitiated === true ? { operatorInitiated: true } : {}), ...(geminiMember && opts?.geminiSend ? { geminiSend: opts.geminiSend } : {}), ...(opts?.operatorAction === true ? { operatorAction: true } : {}), clusterBusyReminder: opts?.clusterBusyReminder, automaticKind: opts?.automaticKind, content, attachments: isolatedMember || !queuedAttachments.length ? undefined : queuedAttachments, clientMessageId, expandedContext, pickedSkills, editPickedSkills, activitySkills: queuedSkillNames, ollamaInputSeq: undefined as number | undefined, ...(interrupt ? { interrupt: true } : {}) };
    arr.push(queuedItem);
    opts?.onBusyQueued?.();
    send(ws, {
      type: 'user_message_echo',
      workflowId,
      ...(opts?.automaticKind ? { automaticKind: opts.automaticKind } : {}),
      content,
      attachments,
      clientMessageId,
      timestamp: Date.now(),
      kind: interrupt ? 'interrupt' : bucket,
      deliveryTracked: true,
      ...ollamaEchoFields,
    });
    if (trackOllama) queuedItem.ollamaInputSeq = currentWorkflowSeq(cwd, workflowId);
    broadcastQueueUpdate(workflowId);
    if (interrupt) {
      disarmGoalRun(workflowId, wf, 'the operator interrupted with a new instruction');
      broadcastWorkflow(workflowId, { type: 'system_notice', workflowId,
        content: '[INTERRUPT & SEND] Interrupting the current turn. This message runs next; existing queued messages are preserved. Completed changes remain in place.' });
      const active = wf.primaryTurn;
      if (active?.workerId && !active.interruption) {
        active.interruption = wf.manager.interrupt(active.workerId);
        // Observe immediately: settlement below awaits the same promise.
        void active.interruption.catch(() => {});
      }
    }
    console.log(
      `[arco] [${workflowId.slice(0, 8)}] queued as ${bucket} (depth: steer=${wf.queue.steering.length}, follow-up=${wf.queue.followUp.length})`,
    );
    return;
  }

  // Refuse the turn if a native `claude --resume` terminal has written to
  // this session JSONL recently. Two concurrent writers corrupt session
  // state — the JSONL interleaves sdk-cli and cli entries, the model sees
  // synthetic "Continue from where you left off" turns, and Arco's chat
  // drifts from the CLI's internal state. The block clears itself
  // FOREIGN_WRITE_BLOCK_MS after the last foreign write (i.e. ~60s after
  // the operator closes the native terminal), without needing explicit
  // state reset. A handoff remains the clean escape.
  if (wf.lastForeignWriteAt && (Date.now() - wf.lastForeignWriteAt) < FOREIGN_WRITE_BLOCK_MS) {
    // Queued items stay queued (already echoed); the operator resends later.
    if (fromQueue) return;
    const secs = Math.ceil((FOREIGN_WRITE_BLOCK_MS - (Date.now() - wf.lastForeignWriteAt)) / 1000);
    send(ws, {
      type: 'system_notice',
      workflowId,
      content:
        `[TURN BLOCKED] A native \`claude --resume\` terminal is writing to this session. Close it (Arco will auto-clear the block ~${secs}s after its last write), or rotate via Handoff to continue in a clean session.`,
    });
    // Echo the operator's message so it isn't silently dropped; they can
    // resend once the block clears.
    send(ws, {
      type: 'user_message_echo',
      workflowId,
      ...(opts?.automaticKind ? { automaticKind: opts.automaticKind } : {}),
      content,
      attachments,
      clientMessageId,
      timestamp: Date.now(),
    });
    return;
  }

  // Cancel any in-flight calibration pty before starting the primary turn.
  // Calibration is idle-only; the primary turn takes priority.
  if (wf.cancelCalibration) {
    wf.cancelCalibration();
    wf.cancelCalibration = undefined;
  }

  // Drain path: splice the queue in the same synchronous span as the busy
  // claim below, so nothing can slip in between the idle check and the take.
  let initialInterrupt = false;
  // Refuse before taking queued input: a restore admitted during preflight
  // must leave the queue available for an explicit later attempt.
  assertCheckoutAvailable(workflowWritePaths(wf));
  if (!fromQueue && !isolatedMember && !adoptPhoneDrafts(workflowId, attachments)) {
    send(ws, { type: 'error', workflowId, message: 'A phone attachment expired or belongs to another conversation.' });
    return;
  }
  let activeAntigravityOperatorInput = !fromQueue && antigravityInputOk({ operatorInitiated: opts?.operatorInitiated, automaticKind: opts?.automaticKind, geminiSend: opts?.geminiSend, content }, consumeGeminiSend);
  // The turn's origin decides what its peer_read may take (clusterTurnOrigin.ts).
  if (!fromQueue) setTurnOrigin(workflowId, opts?.operatorAction === true);
  let activeOllamaInputSeqs: number[] = [];
  let activeInputClientIds: string[] = [];
  let promptQueuedSkills: ActivitySkill[] = [];
  if (fromQueue) {
    const drained = takeQueuedTurn(wf.queue);
    if (drained.length === 0) return;
    activeAntigravityOperatorInput = drained.every(item => antigravityInputOk(item, consumeGeminiSend));
    setTurnOrigin(workflowId, drained.some(item => item.operatorAction === true));
    if (!incognito) console.log(`[arco] [${workflowId.slice(0, 8)}] idle drain: flushing ${drained.length} queued message(s) as a fresh turn`);
    broadcastQueueUpdate(workflowId);
    const drainedClientIds = drained
      .map((d) => d.clientMessageId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (drainedClientIds.length > 0) {
      send(ws, { type: 'queued_messages_drained', workflowId, clientMessageIds: drainedClientIds, drainedAt: Date.now() });
    }
    activeInputClientIds = drained.flatMap(item => item.clientMessageId ? [item.clientMessageId] : []);
    activeOllamaInputSeqs = drained.every(d => d.ollamaInputSeq) ? drained.map(d => d.ollamaInputSeq!) : [];
    content = drained.map((d) => d.content).join('\n\n');
    const mergedAttachments = drained.flatMap((d) => d.attachments ?? []);
    attachments = mergedAttachments.length > 0 ? mergedAttachments : undefined;
    const mergedRefs = drained.map((d) => d.expandedContext ?? '').filter(Boolean).join('');
    expandedContext = mergedRefs.length > 0 ? mergedRefs : undefined;
    clientMessageId = undefined;
    pickedSkills = drained.flatMap((d) => d.pickedSkills ?? []);
    promptQueuedSkills = drained.flatMap((d) => d.activitySkills ?? []);
    initialInterrupt = drained.some((d) => d.interrupt);
  }

  let busyToken: number;
  if (primitive === 'plan-review') disarmGoalRun(workflowId, wf, 'a plan review was requested');
  if (opts?.claimGuard) {
    let guardedToken: number | undefined;
    await opts.claimGuard(() => {
      // Async preflight may have lost to STOP, a real operator turn or removal.
      // Conditional nudges must never fall into the ordinary follow-up queue.
      if (workflows.get(workflowId) !== wf || (busyRevocations.get(wf) ?? 0) !== interruptEpoch || wf.busy || wf.computerResetting || wf.queue.steering.length || wf.queue.followUp.length
        || (wf.lastForeignWriteAt && Date.now() - wf.lastForeignWriteAt < FOREIGN_WRITE_BLOCK_MS)) return false;
      guardedToken = claimBusy(wf); return true;
    });
    if (guardedToken === undefined) return;
    busyToken = guardedToken;
  } else busyToken = claimBusy(wf);

  const primaryTurn: NonNullable<WorkflowState['primaryTurn']> = { token: busyToken, holdSteer: initialInterrupt };
  wf.primaryTurn = primaryTurn;

  // Drive the turn loop. On first iteration `prompt` is the incoming content;
  // on subsequent iterations it's the drained interjection queue (joined so
  // multiple queued messages land in a single follow-up turn). This keeps
  // the CLI session alive and matches Claude Code terminal's flush-on-idle.
  if (opts?.backgroundEvent) setComputerBackgroundClaim(workflowId, busyToken);
  let prompt: string = content;
  let promptPickedSkills = pickedSkills;
  const initialAttachments = [...new Set([...(attachments ?? []), ...contextAttachments])];
  let promptAttachments: string[] | undefined = isolatedMember || !initialAttachments.length ? undefined : initialAttachments;
  let promptClientMessageId: string | undefined = clientMessageId;
  // §D1 — expanded `@`-context-refs for the current iteration's prompt. First
  // iteration uses the immediate-send expansion; drain iterations rebuild it
  // from the drained QueueItems' stored blocks. Appended to the model prompt
  // (after the plan prefix) but never to the echo.
  let promptExpandedContext: string | undefined = expandedContext;
  // First iteration echoes the original message via the standard path; later
  // iterations generate their own clientMessageId so the dedup on the
  // originating tab doesn't accidentally swallow an auto-flushed prompt
  // whose UUID was already rendered client-side.
  let firstIteration = true;
  // docs/GOTCHAS.md - outcome of the LAST settled turn in this drain loop.
  // An armed goal run stops on an errored turn rather than looping on the same
  // failure; the flag has to outlive the loop body to reach `maybeGoalRun`.
  let lastTurnErrored = false;
  let policyReading: PolicyReading | undefined;
  let staleLoop = false;
  let watchLoopFinished = false;
  let watchHadError = false;
  let preserveQueue = false;

  const loadQueuedPrompt = (append = false): void => {
    const drained = takeQueuedTurn(wf.queue);
    activeAntigravityOperatorInput = drained.length > 0 && drained.every(item => antigravityInputOk(item, consumeGeminiSend));
    if (drained.some(item => item.operatorAction === true)) setTurnOrigin(workflowId, true);
    broadcastQueueUpdate(workflowId);
    const ids = drained.flatMap((d) => d.clientMessageId ? [d.clientMessageId] : []);
    if (ids.length) send(ws, { type: 'queued_messages_drained', workflowId,
      clientMessageIds: ids, drainedAt: Date.now() });
    activeInputClientIds = [...(append ? activeInputClientIds : []), ...drained.flatMap(item => item.clientMessageId ? [item.clientMessageId] : [])];
    activeOllamaInputSeqs = drained.every(d => d.ollamaInputSeq) ? [...(append ? activeOllamaInputSeqs : []), ...drained.map(d => d.ollamaInputSeq!)] : [];
    prompt = [...(append ? [prompt] : []), ...drained.map((d) => d.content)].join('\n\n');
    const files = [...(append ? promptAttachments ?? [] : []), ...drained.flatMap((d) => d.attachments ?? [])];
    promptAttachments = files.length ? files : undefined;
    const refs = (append ? promptExpandedContext ?? '' : '') + drained.map((d) => d.expandedContext ?? '').join('');
    promptExpandedContext = refs || undefined;
    promptClientMessageId = undefined;
    promptPickedSkills = [...(append ? promptPickedSkills ?? [] : []), ...drained.flatMap((d) => d.pickedSkills ?? [])];
    promptQueuedSkills = [...(append ? promptQueuedSkills : []), ...drained.flatMap((d) => d.activitySkills ?? [])];
    primaryTurn.holdSteer = drained.some((d) => d.interrupt);
  };

  // DD7 — project-trust gate. Resolve ONCE per turn (stable across drain
  // iterations) from USER/GLOBAL scope only — trust.json + the global
  // settings.json's defaultProjectTrust — BEFORE any project-local surface is
  // read below. When the repo is untrusted, `includeProject` suppresses its
  // CLAUDE.md, project skills, and project settings.json from the model turn
  // (the cloned-repo prompt-injection vector). The turn STILL PROCEEDS; an
  // 'ask' repo additionally raises a one-time operator prompt (deduped per cwd,
  // so cluster peers sharing the cwd prompt once). Decision + suppressed list
  // land in events.jsonl for the four-question test's visibility leg.
  const trustGate = !projectContextEnabled
    ? { includeProject: false, needsPrompt: false, status: 'never' as const, resources: [] as string[] }
    : await (
      managedTrustSource
        ? projectTrust.gateManagedWorktreeResources(cwd, managedTrustSource)
        : projectTrust.gateProjectResources(cwd)
    ).catch((err) => {
    // Fail SAFE: on any gate error, suppress project resources rather than
    // leaking an unvetted repo's instructions into the turn.
    console.error(`[arco] [${workflowId.slice(0, 8)}] project-trust gate failed; suppressing project resources:`, err);
    return { includeProject: false, needsPrompt: false, status: 'ask' as const, resources: [] };
  });
  const includeProject = trustGate.includeProject;
  const trustDecisionCwd = managedTrustSource ?? cwd;
  // Log the suppression for the four-question test's visibility leg — but stay
  // quiet for an explicit 'never' (the operator deliberately chose to suppress;
  // a per-turn notice would just nag). 'ask' / fail-safe always log.
  if (!includeProject && trustGate.resources.length > 0 && trustGate.status !== 'never') {
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content:
        `[PROJECT TRUST] This repo is not trusted (${trustGate.status}); suppressed from this turn: ` +
        `${trustGate.resources.join(', ')}. Trust it to fold these in (next turn).`,
    });
  }
  if (trustGate.needsPrompt && projectTrust.markPromptPending(trustDecisionCwd)) {
    broadcastWorkflow(workflowId, {
      type: 'project_trust_prompt',
      workflowId,
      cwd: trustDecisionCwd,
      resources: trustGate.resources,
    });
  }

  // DD8 — resolve picks for the prompt that owns them, including queued
  // interrupt instructions. Picking is an explicit operator action, so it
  // applies regardless
  // of the DD7 trust gate above — picking IS the operator's vouch. A missing /
  // unreadable skill is skipped with a notice rather than failing the turn.
  async function resolvePickedSkillsBlock(picks: typeof pickedSkills, queued = false): Promise<string> {
    if (!projectContextEnabled || !picks?.length) return '';
    const resolved: Array<{ name: string; scope: 'project' | 'global' | 'builtin'; body: string }> = [];
    const missing: string[] = [];
    for (const pick of picks) {
      try {
        if (pick.scope === 'builtin') {
          // Built-in skills ship with Arco. The Architecture review also gets
          // the facts Arco gathers now and the project's recorded decisions.
          const builtin = readBuiltinSkill(pick.slug);
          if (!builtin) { missing.push(`builtin:${pick.slug}`); continue; }
          const trust = await projectTrust.resolveTrustStatus(managedTrustSource ?? cwd).catch(() => 'ask' as const);
          const catalog = await listSkills(cwd, { includeProject: trust === 'always' });
          const summary = catalog.builtin.find((s) => s.slug === builtin.slug);
          if (!summary || summary.off || summary.replaced) { missing.push(`builtin:${pick.slug}`); continue; }
          const extra = builtin.slug === ARCHITECTURE_REVIEW_SLUG
            ? `\n\nArtifacts folder for this conversation: ${artifactsDir(cwd, workflowId)}\n\n${await architectureReviewFacts(cwd, wf?.planId ?? clusterStore.getPlanId(clusterStore.getClusterIdForWorkflow(workflowId) ?? ''))}`
            : `\n\nThe available skill files are listed in the skill manifest.`;
          resolved.push({ name: builtin.name, scope: 'builtin', body: builtin.body + extra });
          continue;
        }
        const full = await readSkillBody(pick.scope, pick.slug, cwd);
        if (full) resolved.push({ name: full.name, scope: full.scope, body: full.body });
        else missing.push(`${pick.scope}:${pick.slug}`);
      } catch {
        missing.push(`${pick.scope}:${pick.slug}`);
      }
    }
    resolvedPickNames = resolved.map(({ name, scope }) => ({ name, scope }));
    const built = buildPickedSkillsBlock(resolved);
    const names = resolved.map((s) => s.name).join(', ');
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content:
        `[SKILLS] ${queued ? 'Prepared' : 'Inlined'} ${resolved.length} operator-picked skill${resolved.length === 1 ? '' : 's'} ` +
        `(${built.bytes} bytes) ${queued ? 'for the queued message' : 'into this turn'}${names ? `: ${names}` : ''}.` +
        (missing.length > 0 ? ` Skipped (not found): ${missing.join(', ')}.` : ''),
    });
    return built.text;
  }

  // Standing SKILLS pins are re-resolved once per primary-turn invocation.
  // This keeps edits live, survives Native compaction / Handoff / restart, and
  // avoids silently snapshotting stale bodies into meta.json. Like a one-shot
  // pick, a project pin is an explicit operator vouch and bypasses discovery's
  // project-trust suppression. Missing files fail safe and stay visible.
  let pinnedSkillsBlock = '';
  const effectivePins = projectContextEnabled ? await resolveWorkflowSkillPins(workflowId, cwd, wf.config.pinnedSkills ?? []) : undefined;
  if (effectivePins?.refs.length) {
    const { resolved } = effectivePins;
    const built = buildPinnedSkillsBlock(resolved.skills);
    pinnedSkillsBlock = built.text;
    const skipped = [...resolved.missing, ...resolved.truncated];
    if (skipped.length > 0) {
      broadcastWorkflow(workflowId, {
        type: 'system_notice',
        workflowId,
        content: `[PINNED SKILLS] ${resolved.skills.length} active (${built.bytes} bytes); skipped: ${skipped.join(', ')}.`,
      });
    }
  }

  // Phase 6 — resolve the Codex transport once per primary-turn invocation.
  // Reading the cascade up here means the value is stable across the
  // drain-loop iterations below; an HMR-driven settings.json change between
  // turns won't re-toggle the transport mid-loop, which would otherwise
  // leak a long-lived `codex app-server` worker after switching back to
  // exec mode. The dispatcher's exec-default fall-through covers other
  // providers; reviewers/handoffs leave codexTransport unset.
  // Phase 6e — per-tab override (`wf.config.codexTransport`) takes precedence
  // over the cascade. The CONFIG-tab toggle writes to that field via
  // update_primary_config so the operator's choice doesn't depend on a
  // hand-edited settings.json.
  const cascade = await readSettings(cwd, { includeProject }).catch(() => null);
  // turnSettings.ts — which value wins for each per-turn setting (tab
  // choice, settings files, default; Native-only switches off elsewhere).
  const {
    codexTransport, ultracode, claudeTransport, claudeNativeCompact, claudeNativeForceInterleavedThinkingBeta,
    claudeNativeThinkingDisplay, nativeSubagents, efficiencyToolFilter, efficiencyFactForce, efficiencyConfigProtection,
    efficiencySandbox, reviewSafeMode, outputStyle, goal, ollamaParams, openrouterParams,
  } = resolveTurnSettings({ provider: wf.primary.provider, config: wf.config, cascade, isolatedMember, primitive });
  // A text-only OpenRouter member is sent no tools. Resolved once, so the
  // system prompt, the peer mail and the reply routing below agree.
  const openrouterTextOnly = isHostedApiProvider(wf.primary.provider) && !chatMode
    && (openrouterParams?.disableTools === true || await hostedApiClient(wf.primary.provider).modelLacksTools(String(wf.primary.model)));
  // Lean context (OpenRouter): the knowledge base, the skills list, the plan
  // note, the shared cluster plan and the open-work list are not sent.
  const leanContext = isHostedApiProvider(wf.primary.provider) && !chatMode && openrouterParams?.leanContext === true;
  // In-turn compaction follows the tab's or cluster's auto-compaction policy
  // (the plan-review step, a Chat-style request, leaves it off below).
  const inTurnClusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  const claudeNativeInTurnCompactPercent = wf.primary.provider === 'claude'
    ? resolveNativeInTurnCompactPercent({
      native: claudeTransport === 'native',
      chat: isChatWorkflow(wf.config),
      claudeNativeCompact,
      worker: wf.config.autoCompaction ?? undefined,
      cluster: inTurnClusterId ? clusterStore.getAutoCompaction(inTurnClusterId) : undefined,
    })
    : undefined;
  const providerAccount = wf.primary.provider === 'codex'
    ? await resolveProviderAccount('codex', wf.config.providerAccountRef, cwd).catch(() => null)
    : null;
  if (providerAccount?.profile.id && wf.config.providerAccountRef !== providerAccount.profile.id) {
    wf.config.providerAccountRef = providerAccount.profile.id;
  }

  if (!incognito) {
    await ensureWorkflowMetadata(cwd, workflowId, wf);
    wf.providerConversation = await providerConversationState(cwd, workflowId, wf);
    if (wf.providerConversation) broadcastTransient(workflowId, { type: 'provider_conversation_state', workflowId, state: wf.providerConversation });
  }
  let sessionSave: Promise<void> = Promise.resolve();
  let hasFreshContextReading = false;
  let activeTurnObservation: ReturnType<typeof observeCheckoutWriters> | undefined;
  try {
    while (true) {
      primaryTurn.clusterDispatch = undefined;
      hasFreshContextReading = false;
      const antigravity = wf.primary.provider === 'antigravity-cli';
      const geminiCommand = antigravity && /^\s*\/[a-z][\w-]*(?:\s|$)/i.test(prompt);
      resolvedPickNames = [];
      const pickedSkillsBlock = geminiCommand ? '' : await resolvePickedSkillsBlock(promptPickedSkills);
      const turnAppliedSkills = geminiCommand ? [] : [
        ...resolvedPickNames, ...promptQueuedSkills,
        ...(effectivePins?.resolved.skills ?? []).map(({ name, scope }) => ({ name, scope })),
      ];
      console.log(`[arco] [${workflowId.slice(0, 8)}] user_message received; starting primary turn (${wf.primary.provider}:${wf.primary.model}, resume=${wf.primarySessionId?.slice(0, 8) || 'none'})`);

      // Peer mailbox: don't auto-drain pre-turn. Just count what's pending and
      // surface a short notice so the worker knows it has peer mail and reads
      // it via peer_read. Keeps peer messages as a normal tool-flow primitive
      // instead of getting silently shoved into the system prompt where the
      // model conflates "system context" with "current peer mail."
      // peer_message_received events now fire on peer_read call (where they
      // belong) rather than pre-turn.
      //
      // Phrase the notice as an instruction to read peer mail so the model
      // invokes the tool rather than echoing a tool-call example.
      // the notice text now varies by the cluster's efficiency
      // level (clusterEfficiency.buildPeerMailboxNotice). At balanced/lean the
      // doctrine tells members not to re-review unless signalled, so the notice
      // must NOT also shout "re-engage on every inbound" — that contradiction
      // is exactly the over-review loop this feature targets. The level lookup
      // is a synchronous in-memory read, so resolving the clusterId here
      // (ahead of the turn-start resolution below) is cheap. 'thorough' yields
      // the byte-identical historical notice.
      let peerMessagesPrologue: string | undefined;
      // A text-only member cannot call peer_read or peer_send: its waiting
      // mail goes into the prompt and its reply goes back to the senders.
      let inlinedPeerMail = '';
      let replyToPeers: string[] = [];
      let replyText = '';
      const replyChainDepth = clusterAutoTurn.currentAutoTurnDepth(workflowId);
      const textOnlyClusterId = openrouterTextOnly ? clusterStore.getClusterIdForWorkflow(workflowId) : undefined;
      if (firstIteration && textOnlyClusterId) {
        const mail = await drainTextOnlyPeerMail({ workflowId, clusterId: textOnlyClusterId, broadcast: broadcastWorkflow })
          .catch((err) => { console.error(`[arco] [${workflowId.slice(0, 8)}] peer mail could not be placed in the prompt:`, err); return { block: '', senders: [] }; });
        inlinedPeerMail = mail.block;
        replyToPeers = mail.senders;
      } else if (firstIteration) {
        const pendingDepth = await clusterMailbox.depthFor(workflowId).catch(() => 0);
        if (pendingDepth > 0) {
          const noticeClusterId = clusterStore.getClusterIdForWorkflow(workflowId);
          const noticeLevel = noticeClusterId
            ? clusterStore.getEfficiencyLevel(noticeClusterId)
            : 'thorough';
          const noticeAccess = noticeClusterId
            ? clusterStore.getMemberAccessMode(noticeClusterId, workflowId)
            : 'standard';
          peerMessagesPrologue = noticeAccess === 'standard'
            ? clusterEfficiency.buildPeerMailboxNotice(noticeLevel, pendingDepth, noticeClusterId ? clusterStore.getMemberRole(noticeClusterId, workflowId) : undefined)
            : `You have ${pendingDepth} pending peer message${pendingDepth === 1 ? '' : 's'}. Read them with peer_read; no other cluster context is available.`;
        }
      }

      // First turn echoes the operator's fresh prompt into events.jsonl.
      // Drain turns don't re-echo — each queued interjection was already
      // echoed at enqueue-time, so the transcript renders the individual
      // interjections rather than the joined follow-up prompt.
      if (firstIteration) {
        // An idle drain's items were echoed individually at enqueue time.
        if (!fromQueue) send(ws, {
          type: 'user_message_echo',
          workflowId,
          ...(opts?.automaticKind ? { automaticKind: opts.automaticKind } : {}),
          content: prompt,
          attachments: promptAttachments,
          clientMessageId: promptClientMessageId,
          deliveryTracked: true,
          timestamp: Date.now(),
          ...ollamaEchoFields,
        });
        if (!fromQueue) activeInputClientIds = promptClientMessageId ? [promptClientMessageId] : [];
        if (!fromQueue && trackOllama) activeOllamaInputSeqs = [currentWorkflowSeq(cwd, workflowId)];
        if (chatMode && !incognito) {
          // Keep the global Past Chats list useful without rescanning a growing
          // events.jsonl for every creator render.
          const preview = prompt.replace(/\s+/g, ' ').trim().slice(0, 80);
          await updateMeta(cwd, workflowId, (meta) => {
            meta.lastActiveAt = Date.now();
            meta.lastUserPreview = preview;
          }).catch((err) => {
            console.warn(`[arco] [${workflowId.slice(0, 8)}] Chat activity meta write failed:`, err);
          });
        }
      }

      // Lazy-create the bg-jobs tracker on first turn — most tabs never
      // spawn long-running children, so the /proc poller only starts when
      // a Bash(run_in_background) hint or a fresh descendant actually
      // appears. Tracker is persistent across turns (and across handoffs)
      // so a download started in turn N stays visible in turn N+3.
      if (!chatMode && !wf.bgTracker) {
        wf.bgTracker = new PrimaryBackgroundTracker({
          workflowId,
          broadcast: (msg) => broadcastTransient(workflowId, msg),
        });
      }

      // Plan header injection. When a plan is attached, prepare a brief
      // "active plan" reminder to send with the provider prompt. The plan
      // body stays in its file and the header identifies edits since the
      // last successful turn. Gemini receives a shorter visible line instead
      // of the ordinary prefix. Capture the revision now, and record it only
      // after the dispatched turn succeeds while this workflow still owns it.
      let planSnapshot: SeenPlanSnapshot | undefined;
      const geminiPlan = wf.primary.provider === 'antigravity-cli' && !!wf.planId;
      // The plan note names tools and commands a text-only model cannot use,
      // and text in front of the message would differ from its replay.
      const planPrefix = openrouterTextOnly || leanContext ? '' : projectContextEnabled || geminiPlan ? await buildPlanPrefix(cwd, wf, workflowId, snapshot => { planSnapshot = snapshot; }) : '';
      const visibleGeminiPlan = geminiPlan && planSnapshot ? geminiPlanLine(planSnapshot, cwd, chatMode) : '';
      const promptWithRefs = promptExpandedContext ? prompt + promptExpandedContext : prompt;
      // DD8 — inline the picks owned by this prompt, after explicit refs.
      // Model-facing only; each queued prompt carries its own picks.
      const promptWithSkills = pickedSkillsBlock
        ? `${promptWithRefs}\n\n${pickedSkillsBlock}`
        : promptWithRefs;
      // OpenRouter gets the plan note after the message, once (see the turn
      // context below): in front of it, the next request's replay of this
      // turn would not match what was sent.
      let promptWithPlan = planPrefix && !isHostedApiProvider(wf.primary.provider) ? planPrefix + promptWithSkills : promptWithSkills;
      if (inlinedPeerMail) promptWithPlan = `${promptWithPlan}\n\n${inlinedPeerMail}`;
      if (firstIteration && primitive === 'plan-review' && wf.primary.provider === 'cursor') {
        const prior = renderTranscript(await replayWorkflowEvents(cwd, workflowId, 0)).slice(-48_000);
        if (prior.trim()) promptWithPlan = `Recent conversation (may be truncated):\n${prior}\n\n${promptWithPlan}`;
      }

      // Ollama has no native session resume — every spawn is a fresh HTTP
      // request. To give the model memory across turns we replay the
      // workflow's events.jsonl into the same USER:/AGENT: transcript shape
      // the fresh-summarizer Handoff produces, then hand it to the provider
      // as appendSystemPrompt. The provider parses it back into structured
      // /api/chat messages so the prefix bytes stay stable across turns
      // and Ollama's prefix cache hits.
      //
      // The system prompt counters two observed Qwen-MoE behaviors against
      // a code chat: (1) verbose tabular formatting on every reply, (2)
      // hallucinating about files when no tools are wired (§5.4 still
      // pending). Static text — no timestamps or random ids — so the prefix
      // cache hits cleanly across turns.
      let ollamaReplay: import('@arco/shared').WorkerConfig['ollamaReplay'];
      const retainLocalFiles = ['ollama', 'llamacpp', 'lmstudio', 'strata', 'deepseek', 'openrouter', 'allmodels'].includes(wf.primary.provider);
      let openrouterCompactSummary: string | undefined;
      // The history this OpenRouter request replays, for finding the plan
      // copy it already holds.
      let openrouterReplayed: ServerMessage[] | undefined;
      let openrouterMailNotice: string | undefined;
      let priorFiles: import('@arco/shared').WorkerConfig['priorFiles'] = retainLocalFiles || chatMode ? [] : undefined;
      let primaryAppendSystemPrompt: string | undefined;
      let primarySystemPrompt: string | undefined;
      // The current user echo was just recorded above. Stateless providers
      // receive only the completed turns before it; the current prompt rides
      // the normal provider input exactly once.
      const priorIncognitoEvents = incognito
        ? (() => {
            const events = wf.incognitoEvents ?? [];
            return events[events.length - 1]?.type === 'user_message_echo'
              ? events.slice(0, -1)
              : [...events];
          })()
        : null;
      // Phase 1 — Arco-managed skills. Scan project + global skill
      // directories on every turn (cheap — small dir count, single SKILL.md
      // read each), build the XML manifest, and route it to wherever the
      // provider's system prompt actually lives. Manifest holds only name +
      // description; the agent reads the full SKILL.md via its Read tool.
      // Re-scanning per turn means edits / deletes via the UI take effect on
      // the next turn without restarting anything.
      let primarySkillsManifest = '';
      let knownSkills: KnownSkill[] = [];
      let geminiManifestDigest: string | undefined;
      if (!geminiCommand && !leanContext && (projectContextEnabled || (antigravity && !wf.primarySessionId))) try {
        const catalog = await listSkills(cwd, { includeProject });
        knownSkills = [...catalog.project, ...catalog.global, ...catalog.builtin.filter((skill): skill is typeof skill & {path: string} => !!skill.path)].map(({name, scope, path}) => ({name, scope, path}));
        // A pinned body is already present in full; omit its progressive-
        // disclosure metadata to avoid duplicate/conflicting instructions.
        const pinnedKeys = new Set((effectivePins?.refs ?? []).map((s) => `${s.scope}:${s.slug}`));
        primarySkillsManifest = buildSkillsManifest({
          project: catalog.project.filter((s) => !pinnedKeys.has(`project:${s.slug}`)),
          global: catalog.global.filter((s) => !pinnedKeys.has(`global:${s.slug}`)),
          builtin: catalog.builtin,
        });
        if (antigravity) geminiManifestDigest = createHash('sha256').update(primarySkillsManifest).digest('hex');
      } catch (err) {
        console.error(`[arco] [${workflowId.slice(0, 8)}] skills scan failed:`, err);
      }
      if (wf.primary.provider === 'ollama') {
        primarySystemPrompt = chatMode ? chatSystemPrompt(chatWeb) : OLLAMA_PRIMARY_SYSTEM_PROMPT;
        try {
          const events = priorIncognitoEvents ?? (wf.config.voiceOperator
            ? await computerReplayEvents(cwd, workflowId, wf.config.computerContext?.lastResetAt, wf.config.computerContext?.lastResetSeq)
            : await replayWorkflowEvents(cwd, workflowId, 0));
          // preserveThinking: Qwen-family models (3.6, 3-VL) implement
          // Thinking Preservation — prior turn reasoning fed back as
          // context improves multi-turn coherence. Cheap (just routes
          // primary_thinking events into a <think> block on each AGENT
          // entry); UI/handoff paths still call renderTranscript without
          // the flag and stay reasoning-clean.
          // Hidden reasoning is useful continuity for project Agent work, but
          // Chat capabilities can change between turns via the WEB toggle. A
          // saved offline turn can contain the old system restriction verbatim;
          // replaying that reasoning after web is armed makes local models obey
          // the stale state instead of the current system block + tools[].
          const clusterForReplay = clusterStore.getClusterIdForWorkflow(workflowId);
          const savedOllamaPolicy = cascade?.ollama?.compaction?.enabled !== undefined || cascade?.ollama?.compaction?.threshold !== undefined;
          const policy = trackOllama ? resolveProviderAutoCompaction(wf.config.autoCompaction, clusterForReplay ? clusterStore.getAutoCompaction(clusterForReplay) : undefined, 'ollama', '', false, savedOllamaPolicy) : undefined;
          let replayEvents = events;
          if (trackOllama) {
            const policyKey = JSON.stringify(policy);
            ollamaReplay = { events, activeInputSeqs: [...activeOllamaInputSeqs], policy, stillOwner: () => {
              const cluster = clusterStore.getClusterIdForWorkflow(workflowId);
              const current = resolveProviderAutoCompaction(wf.config.autoCompaction, cluster ? clusterStore.getAutoCompaction(cluster) : undefined, 'ollama', '', false, savedOllamaPolicy);
              return workflows.get(workflowId) === wf && ownsBusy(wf, busyToken) && wf.primary.provider === 'ollama' && JSON.stringify(current) === policyKey;
            } };
            replayEvents = projectOllamaHistory(events, workflowId, activeOllamaInputSeqs, true).events;
          }
          priorFiles = projectLocalFileReferences(events, cwd, chatMode);
          const rendered = (wf.config.voiceOperator ? renderComputerHistory(replayEvents) : renderTranscript(replayEvents, { preserveThinking: !chatMode, separateFileContext: !chatMode, attachmentOnly: chatMode })).trim();
          if (rendered) primaryAppendSystemPrompt = rendered;
        } catch (err) {
          console.error(`[arco] [${workflowId.slice(0, 8)}] ollama transcript build failed:`, err);
        }
      } else if (isHostedApiProvider(wf.primary.provider)) {
        // OpenRouter bills cached input at a fraction of fresh input, and a
        // cache only matches an unchanged prefix. So the replay is the saved
        // turns in order and nothing else: no recomputed prior-turn digest in
        // front (it would change the first message every turn), no rotating
        // file records. After a compaction it is the saved summary followed by
        // the turns since, which is append-only again.
        primarySystemPrompt = chatMode ? chatSystemPrompt(chatWeb)
          : openrouterTextOnly ? OPENROUTER_TEXT_ONLY_SYSTEM_PROMPT : OPENROUTER_PRIMARY_SYSTEM_PROMPT;
        try {
          const events = priorIncognitoEvents ?? await replayWorkflowEvents(cwd, workflowId, 0);
          priorFiles = projectLocalFileReferences(events, cwd, chatMode);
          const history = projectOpenRouterHistory(events, incognito ? null : readOpenRouterBoundary(cwd, workflowId), chatMode);
          openrouterCompactSummary = history.boundary?.summary;
          openrouterReplayed = history.events;
          const rendered = renderOpenRouterTranscript(history.events, chatMode);
          if (rendered) primaryAppendSystemPrompt = rendered;
        } catch (err) {
          console.error(`[arco] [${workflowId.slice(0, 8)}] openrouter transcript build failed:`, err);
        }
      } else if (wf.primary.provider === 'llamacpp' || wf.primary.provider === 'lmstudio' || (wf.primary.provider === 'strata' || wf.primary.provider === 'deepseek') || (chatMode && wf.primary.provider === 'cursor')) {
        // M13 — LM Studio reuses llama.cpp's transcript-rebuild path verbatim:
        // both are OpenAI-compat local runtimes with no native session, so the
        // deterministic prior-turn summary + reasoning-clean rendered
        // transcript apply identically. (LM Studio is remote, but the
        // context-loss-across-turns problem is the same.)
        primarySystemPrompt = chatMode ? chatSystemPrompt(chatWeb) : LLAMACPP_PRIMARY_SYSTEM_PROMPT;
        // llama.cpp: same prefix-cache benefits as ollama but with an
        // additional structured prior-turn summary prepended. Local thinking
        // models lose track across turns because renderTranscript drops all
        // tool history (only USER:/AGENT: text survives) — the model on
        // turn N has no idea which files it read or wrote on turn N-1.
        // summarizePriorTurns walks events.jsonl and produces a deterministic
        // per-turn breakdown (tools used, files touched, bash run, final
        // reply text). It's stuffed into a faux AGENT block at the head of
        // the transcript so the parser routes it into one assistant message.
        //
        // We deliberately do NOT preserveThinking here: re-feeding Qwen3.6
        // its own reasoning across turns has the opposite of the ollama
        // benefit because llama-server already exposes reasoning_content
        // separately and the extra <think> blocks just inflate the prompt
        // and trigger more verbose monologue on the next turn.
        try {
          const events = priorIncognitoEvents ?? (wf.config.voiceOperator
            ? await computerReplayEvents(cwd, workflowId, wf.config.computerContext?.lastResetAt, wf.config.computerContext?.lastResetSeq)
            : await replayWorkflowEvents(cwd, workflowId, 0));
          if (retainLocalFiles || chatMode) priorFiles = projectLocalFileReferences(events, cwd, chatMode);
          const summary = chatMode ? '' : summarizePriorTurns(events);
          const rendered = (wf.config.voiceOperator ? renderComputerHistory(events) : renderTranscript(events, { preserveThinking: false, separateFileContext: !chatMode && (wf.primary.provider === 'llamacpp' || wf.primary.provider === 'lmstudio'), attachmentOnly: chatMode })).trim();
          const parts: string[] = [];
          if (summary) {
            parts.push(`USER: [Workflow context]`);
            parts.push(`AGENT: ${summary}`);
          }
          if (rendered) parts.push(rendered);
          const combined = parts.join('\n\n').trim();
          if (combined) primaryAppendSystemPrompt = combined;
        } catch (err) {
          console.error(`[arco] [${workflowId.slice(0, 8)}] ${wf.primary.provider} transcript build failed:`, err);
        }
      } else if (incognito
          && ((wf.primary.provider === 'claude' && claudeTransport !== 'native')
            || (wf.primary.provider === 'codex' && codexTransport !== 'appserver'))) {
        // Incognito CLI turns deliberately have no resumable provider session.
        // Replay the memory-only completed transcript into each one-shot call.
        const rendered = renderTranscript(priorIncognitoEvents ?? []).trim();
        if (rendered) primaryAppendSystemPrompt = `Conversation so far:\n\n${rendered}`;
      }

      if (chatMode && (incognito || !wf.primarySessionId) && (wf.primary.provider === 'codex' || (wf.primary.provider === 'claude' && claudeTransport !== 'native'))) {
        try {
          const events = priorIncognitoEvents ?? await replayWorkflowEvents(cwd, workflowId, 0);
          priorFiles = projectLocalFileReferences(events, cwd, true);
        } catch (err) {
          console.error(`[arco] [${workflowId.slice(0, 8)}] chat attachment replay failed:`, err);
        }
      }

      // Local HTTP transports receive stable tool instructions through the
      // provider system-prompt field; Claude and Codex transports fold them
      // into their string-form prompt or native request blocks.
      let claudeMd: string | null = null;
      if (projectContextEnabled && (wf.primary.provider === 'claude') && cwd) {
        try {
          claudeMd = (await discoverClaudeMdFiles(cwd, { includeProject })) || null;
        } catch (err) {
          console.warn(`[arco] [${workflowId.slice(0, 8)}] CLAUDE.md discovery failed:`, err);
        }
      }
      // docs/ARCHITECTURE.md - the operator-curated knowledge base, as a
      // BOUNDED block. Provider-agnostic, only the always-include articles.
      // buildKnowledgeBlock hard-caps the combined body at
      // KNOWLEDGE_INJECT_BUDGET and appends a truncation notice when the set
      // overflows — the KB can NEVER silently bloat the turn. Emitted byte
      // counts land in events.jsonl (system_notice) for the four-question
      // test's context visibility. FENCE: this READS operator-curated
      // articles; nothing here writes the KB.
      let knowledge: string | null = null;
      if (projectContextEnabled && cwd && !leanContext) {
        try {
          const kb = await buildKnowledgeBlock(cwd);
          if (kb.text) {
            knowledge = kb.text;
            if (firstIteration) {
              const truncNote = kb.truncated ? ` (truncated — exceeds injection budget)` : '';
              send(ws, {
                type: 'system_notice',
                workflowId,
                content: `Knowledge base: ${kb.included}/${kb.total} always-include article${kb.total === 1 ? '' : 's'} folded into context (${kb.bytes} bytes)${truncNote}.`,
              });
            }
          }
        } catch (err) {
          console.warn(`[arco] [${workflowId.slice(0, 8)}] knowledge-base injection failed:`, err);
        }
      }
      // turnPrompt.ts — skills, the Chat or Computer preamble, CLAUDE.md and
      // the knowledge base, in the order the model sees them.
      let { systemPrompt: finalSystemPrompt, appendSystemPrompt: finalAppend } = composeBasePrompts({
        provider: wf.primary.provider,
        chatMode,
        computerChat: wf.config.voiceOperator === true,
        chatWeb,
        systemPrompt: primarySystemPrompt,
        appendSystemPrompt: primaryAppendSystemPrompt,
        pinnedSkills: pinnedSkillsBlock,
        skillsManifest: primarySkillsManifest,
        claudeMd,
        knowledge,
      });

      // Operator-initiated plan-mode entry. Resolved per turn from the
      // pending flag the `enter_plan_mode_request` handler set. Only Claude
      // Native honours arming; on any other resolved transport the flag is
      // silently cleared so a stale arm doesn't survive a provider switch.
      // docs/PROVIDERS.md - per-turn text for Claude Native
      // rides WorkerConfig.turnNotice (appended to the user message, kept
      // forever) instead of appendSystemPrompt, which the Native worker now
      // freezes; a firstIteration-gated fold there flipped the system prompt
      // between consecutive requests of an auto-continued turn.
      const nativeClaudeTurn = wf.primary.provider === 'claude' && claudeTransport === 'native';
      const turnNoticeParts: string[] = [];
      const scratchNotice = firstIteration && !incognito ? (await readMeta(cwd, workflowId))?.scratchEmptiedPending : undefined;
      if (scratchNotice) {
        const notice = `Scratch was emptied ${scratchNotice.whileOpen ? 'by the operator' : 'when this tab closed'}. Intermediate files may need to be recreated; ${scratchNotice.keptItems ? 'kept files remain' : 'no files were kept'}.`;
        if (nativeClaudeTurn) turnNoticeParts.push(notice);
        else promptWithPlan = `${notice}\n\n${promptWithPlan}`;
      }
      // docs/PROVIDERS.md "Background sub-agents": the first Native turn after
      // a restart records the stopped background children once and tells the
      // agent with this turn; it never starts a turn by itself.
      if (nativeClaudeTurn && firstIteration && !incognito && cwd && !wf.backgroundRestartChecked) {
        wf.backgroundRestartChecked = true;
        const taskEvents = await scanEventsOfTypes(cwd, workflowId, ['task_started', 'task_status']).catch(() => []);
        const stopped = restartStoppedBackgroundTasks(taskEvents, (taskId) => isClaudeNativeTaskActive(workflowId, taskId));
        if (stopped.length > 0) {
          for (const task of stopped) broadcastWorkflow(workflowId, { type: 'task_status', workflowId, taskId: task.taskId, toolUseId: task.toolUseId, phase: 'cancelled', elapsedMs: 0, summary: 'Stopped by restart.' });
          const notice = restartStoppedNotice(stopped);
          broadcastWorkflow(workflowId, { type: 'user_message_echo', workflowId, content: notice, timestamp: Date.now(), automaticKind: 'subagent' });
          turnNoticeParts.push(notice);
        }
      }
      let armPlanMode = false;
      if (wf.pendingPlanModeEntry) {
        if (nativeClaudeTurn && firstIteration) {
          armPlanMode = true;
          turnNoticeParts.push('Operator has armed plan mode for this turn. Write/Edit tools are disabled until you call ExitPlanMode. Begin by calling EnterPlanMode with a plan body for what the operator just asked.');
        }
        wf.pendingPlanModeEntry = false;
      }

      // docs/PROTOCOL_CLUSTER.md - fold the drained mailbox prologue
      // into the front of appendSystemPrompt so a CLI / Codex worker renders
      // it as system-level context before any operator-supplied
      // appendSystemPrompt content. Only first-iteration (drain ran above only
      // on firstIteration); follow-up drains skip. Native takes it as a
      // turnNotice instead (see above).
      if (peerMessagesPrologue) {
        if (nativeClaudeTurn) turnNoticeParts.push(peerMessagesPrologue);
        // OpenRouter's appended prompt is its replayed history; text in front
        // of it would be dropped by the parser. The notice rides the new
        // message with the rest of the turn context (below), which keeps the
        // cached prefix unchanged and is replayed as sent.
        else if (isHostedApiProvider(wf.primary.provider)) openrouterMailNotice = peerMessagesPrologue;
        else finalAppend = finalAppend ? `${peerMessagesPrologue}\n\n${finalAppend}` : peerMessagesPrologue;
      }

      // docs/PROTOCOL_CLUSTER.md - resolve the workflow's clusterId
      // (if any) at turn start. Threaded into the worker's WorkerConfig so
      // peer tools register and dispatch only when the membership is live.
      // Per plan §6.2 reversibility: once the cluster is deleted via REST,
      // the next turn's lookup returns undefined and the tools disappear
      // from the worker's tool list.
      const turnClusterId = clusterStore.getClusterIdForWorkflow(workflowId);
      primaryTurn.clusterDispatch = { clusterId: turnClusterId };

      // Phase 2.6 — resolve the cluster's shared plan body + this member's
      // role hint at turn start. Both ride into WorkerConfig so the Native
      // worker's buildSystemBlocks() can inject them as forced system blocks
      // (after FORCED_FIRST_BLOCK, before operator prompts). Editing the
      // plan mid-turn never tears the running turn down — only the NEXT
      // turn's resolution picks up the new body.
      let turnClusterPlan: string | undefined;
      let turnClusterRole: string | undefined;
      // The Research Director of a research project (docs/RESEARCH.md).
      const turnResearchDirector = !!turnClusterId && clusterAccessMode === 'standard'
        && (await loadResearch(turnClusterId).catch(() => null))?.directorWorkflowId === workflowId;
      // per-cluster efficiency doctrine + level. The doctrine
      // (canned restraint text for the level + optional operator addendum)
      // injects alongside plan/role; the level itself also drives the
      // peer-mailbox notice variant below. Resolved at turn start so an
      // operator level-change lands on the NEXT turn (in-flight turns are
      // untouched). Legacy omitted styles remain Thorough; guards resolve
      // independently and are included even for mailbox-only members.
      let turnClusterEfficiencyDoctrine: string | undefined = turnClusterId && !turnResearchDirector ? buildMessageGuardPolicy(clusterStore.getMessageGuard(turnClusterId)) : undefined;
      let turnClusterEfficiencyLevel: ClusterEfficiencyLevel = 'thorough';
      let turnClusterTaskBoardAttached = false;
      // per-cluster progress-tracking doctrine. Built from the
      // cluster's mode (plan/board/both, default both) gated on whether a plan
      // body and/or a task board actually exist for this turn. Injected
      // alongside the efficiency doctrine. Resolved at turn start so an operator
      // mode-change lands on the NEXT turn (in-flight turns untouched). Undefined
      // when there is nothing to keep current (e.g. mode 'plan' but no plan).
      let turnClusterProgressDoctrine: string | undefined;
      let turnOpenWork: string | undefined;
      // Where the system text is a cached prefix (OpenRouter, the local HTTP
      // providers, Claude CLI's --append-system-prompt), the open-work list
      // changes too often to sit in it: it rides the turn's message instead.
      // Native, Codex, Cursor and Gemini keep it where it was.
      const localHttpProvider = wf.primary.provider === 'ollama' || wf.primary.provider === 'llamacpp' || wf.primary.provider === 'lmstudio' || wf.primary.provider === 'strata' || wf.primary.provider === 'deepseek' || isHostedApiProvider(wf.primary.provider);
      const openWorkInUserTurn = localHttpProvider || (wf.primary.provider === 'claude' && claudeTransport === 'cli');
      if (turnClusterId && turnResearchDirector) {
        const plan = await clusterPlanBridge.readClusterPlan(turnClusterId).catch(() => null);
        turnClusterPlan = plan?.body;
      }
      if (turnClusterId && clusterAccessMode === 'standard' && !turnResearchDirector) {
        const planRec = await clusterPlanBridge.readClusterPlan(turnClusterId).catch(() => null);
        turnClusterPlan = planRec?.body;
        // Plan reference docs ride as one trailing heading line — a heading so
        // the outline fallback (clusterPlanOutline keeps every heading) can't
        // drop it, and slugs only so it stays small. Members read a ref with
        // plan_ref_read or plain file tools.
        const refsCwd = wf.config.workingDirectory;
        if (planRec && turnClusterPlan && refsCwd) {
          const refs = await listPlanRefs(refsCwd, planRec.planId).catch(() => []);
          if (refs.length > 0) {
            turnClusterPlan = `${turnClusterPlan.trimEnd()}\n\n#### Plan reference docs (planId ${planRec.planId}) — ${refsDoctrine(planRec.planId, refs.map((r) => r.slug), 24)}\n`;
          }
        }
        turnClusterRole = clusterStore.getMemberRole(turnClusterId, workflowId);
        turnClusterTaskBoardAttached = clusterStore.isTaskBoardAttached(turnClusterId);
        turnClusterEfficiencyLevel = clusterStore.getEfficiencyLevel(turnClusterId);
        turnClusterEfficiencyDoctrine = clusterEfficiency.buildDoctrine(
          turnClusterEfficiencyLevel,
          clusterStore.getEfficiencyAddendum(turnClusterId),
          turnClusterRole,
          clusterStore.getMessageGuard(turnClusterId),
        );
        // The Director sees its own cluster's open board work and unread
        // member mail every turn, as ids, states and counts only (no
        // member-written text; see clusterOpenWork.ts). An unreadable board
        // leaves the block out.
        const openWorkTasks = turnClusterTaskBoardAttached && isClusterDirectorRole(turnClusterRole) && !leanContext
          ? await loadClusterBoardTasks(turnClusterId).catch(() => null)
          : null;
        const openWorkMail = openWorkTasks
          ? {
            members: await Promise.all((clusterStore.getClusterCached(turnClusterId)?.members ?? [])
              .filter((id) => id !== workflowId)
              .map(async (id) => ({
                workflowId: id,
                unread: await clusterMailbox.depthFor(id).catch(() => 0),
                busy: workflows.get(id)?.busy,
                peerEnabled: clusterStore.isMemberPeerEnabled(turnClusterId, id),
              }))),
            autoPickupWakes: clusterStore.isAutoPickupWaking(turnClusterId) && !clusterStore.isAutoPickupPaused(turnClusterId),
            // Member mail since the Director's previous turn; reading it
            // starts the next count (see clusterMailTally.ts).
            exchanged: takeTally(turnClusterId, workflowId).map((p) => ({ ...p, to: p.to === workflowId ? 'you' : p.to })),
          }
          : undefined;
        turnOpenWork = openWorkTasks ? buildDirectorOpenWork(openWorkTasks, openWorkMail) : undefined;
        turnClusterProgressDoctrine = joinClusterDoctrines(
          buildClusterDirectorDoctrine(turnClusterRole),
          openWorkInUserTurn ? undefined : turnOpenWork,
          buildProgressDoctrine(
            clusterStore.getProgressTracking(turnClusterId),
            !!turnClusterPlan && turnClusterPlan.trim().length > 0,
            turnClusterTaskBoardAttached,
          ),
        );
      }

      const textOnlyMember = openrouterTextOnly && !!turnClusterId;
      if (textOnlyMember) {
        finalSystemPrompt = buildTextOnlyClusterSystemPrompt(finalSystemPrompt, turnClusterRole);
      } else if (!chatMode && (wf.primary.provider === 'ollama' || wf.primary.provider === 'llamacpp' || wf.primary.provider === 'lmstudio' || wf.primary.provider === 'strata' || wf.primary.provider === 'deepseek' || isHostedApiProvider(wf.primary.provider))) {
        finalSystemPrompt = withLocalTurnWaitInstructions(finalSystemPrompt, turnClusterRole);
      }

      if (turnClusterId && !textOnlyMember && (wf.primary.provider === 'ollama' || wf.primary.provider === 'llamacpp' || wf.primary.provider === 'lmstudio' || wf.primary.provider === 'strata' || wf.primary.provider === 'deepseek' || isHostedApiProvider(wf.primary.provider))) {
        if (clusterAccessMode === 'standard') {
          finalSystemPrompt = buildLocalClusterSystemPrompt({
            base: finalSystemPrompt,
            // OpenRouter is sent the plan with the turn's message (below).
            clusterPlan: isHostedApiProvider(wf.primary.provider) ? undefined : turnClusterPlan,
            clusterRole: turnResearchDirector ? `${turnClusterRole ?? ''}\n\n${researchDirectorDoctrine()}`.trim() : turnClusterRole,
            clusterEfficiencyDoctrine: turnClusterEfficiencyDoctrine,
            clusterProgressDoctrine: turnClusterProgressDoctrine,
          });
        } else {
          const doctrine = clusterAccessMode === 'researcher' ? RESEARCHER_DOCTRINE : BLIND_CLUSTER_DOCTRINE;
          finalSystemPrompt = finalSystemPrompt
            ? `${doctrine}\n\n${turnClusterEfficiencyDoctrine}\n\n${finalSystemPrompt}`
            : `${doctrine}\n\n${turnClusterEfficiencyDoctrine}`;
        }
      }

      // Context that rides the turn's message. OpenRouter gets the plan note
      // and the shared plan here when the history it replays holds no copy of
      // this revision (first turn, a change, after a compaction), and records
      // what it added so the next request replays this turn as it was sent.
      {
        const turnContext: string[] = [];
        let planDigest: string | undefined;
        let noteDigest: string | undefined;
        const digestOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
        const planNote = isHostedApiProvider(wf.primary.provider) ? planPrefix.trim() : '';
        if (planNote) {
          const digest = digestOf(planNote);
          const held = openrouterReplayed?.findLast((event): event is import('@arco/shared').TurnContextMessage => event.type === 'turn_context' && typeof event.noteDigest === 'string');
          if (held?.noteDigest !== digest) { turnContext.push(planNote); noteDigest = digest; }
        }
        if (isHostedApiProvider(wf.primary.provider) && turnClusterId && !textOnlyMember && !leanContext && clusterAccessMode === 'standard' && turnClusterPlan && turnClusterPlan.trim().length > 0) {
          const digest = digestOf(turnClusterPlan);
          const held = openrouterReplayed?.findLast((event): event is import('@arco/shared').TurnContextMessage => event.type === 'turn_context' && typeof event.planDigest === 'string');
          if (held?.planDigest !== digest) {
            turnContext.push(`--- Shared cluster plan (current copy; it replaces any earlier copy in this conversation) ---\n${turnClusterPlan.trimEnd()}`);
            planDigest = digest;
          }
        }
        if (openWorkInUserTurn && turnOpenWork) turnContext.push(turnOpenWork);
        if (openrouterMailNotice) turnContext.push(openrouterMailNotice);
        if (turnContext.length > 0) {
          const content = turnContext.join('\n\n');
          promptWithPlan = `${promptWithPlan}\n\n${content}`;
          if (isHostedApiProvider(wf.primary.provider)) broadcastWorkflow(workflowId, { type: 'turn_context', workflowId, content, ...(planDigest ? { planDigest } : {}), ...(noteDigest ? { noteDigest } : {}) });
        }
      }

      // docs/PROTOCOL_CLUSTER.md - non-Native cluster member
      // wiring. Native dispatches peer_* in-process via peerTools (clusterId
      // on WorkerConfig is sufficient, and buildSystemBlocks injects plan +
      // role as forced system blocks). CLI Claude / Codex `exec` / Codex
      // `appserver` all reach the model via a string-form prompt, so the
      // plan + role have to fold into `finalAppend` (which becomes
      // `--append-system-prompt` for Claude CLI and the byte-stable prefix
      // for both Codex transports). Order (peer prologue → plan → role)
      // matches Native's buildSystemBlocks ordering.
      //
      // For Claude CLI: also write the per-workflow mcp-config.json so the
      // claude CLI's `--mcp-config <path>` spawns the per-turn MCP stdio
      // child. For Codex: nothing to write — the codex provider builds
      // `-c mcp_servers.arco-cluster.*` TOML overrides at spawn time
      // from `WorkerConfig.clusterId` (Phase 4 §13 decision: Codex CLI has
      // no `--mcp-config <path>` flag, but `-c` overrides leave the
      // operator's `~/.codex/config.toml` untouched and avoid TOML merge).
      //
      // CLI transports retain the 16 KB cap: argv paths E2BIG above roughly
      // 128 KB and the tmpfile fallback handles arbitrary sizes, while the
      // explicit bound surfaces unreasonable growth early. Codex app-server
      // uses 48 KB because it rides JSON-RPC stdin and needs room for the
      // maximum 32 KB plan plus small blocks. The PLAN is the only block that
      // shrinks to fit
      // (composeClusterAppend) — the small blocks are load-bearing and
      // survive verbatim.
      let turnClusterMcpConfigPath: string | undefined;
      const needsStringFormCluster =
        turnClusterId !== undefined &&
        ((wf.primary.provider === 'claude' && claudeTransport === 'cli') ||
          wf.primary.provider === 'codex' || wf.primary.provider === 'cursor');
      if (needsStringFormCluster) {
        // Small load-bearing blocks first — composeClusterAppend reserves
        // their bytes (plus whatever already folded into finalAppend, i.e.
        // the peer-mailbox notice) and truncates the PLAN to the remaining
        // budget. This prevents a large plan from evicting the notice, role
        // and code-mode guidance. See clusterStringFold.ts.
        const tailBlocks: string[] = [];
        if (clusterAccessMode !== 'standard') {
          tailBlocks.push(
            clusterAccessMode === 'researcher'
              ? (researcherCursor ? cursorResearcherDoctrine(RESEARCHER_DOCTRINE) : (researcherClaudeCli && claudeTransport === 'cli') || researcherCodex ? cliResearcherDoctrine(RESEARCHER_DOCTRINE) : RESEARCHER_DOCTRINE)
              : clusterAccessMode === 'isolated'
              ? 'ISOLATED cluster member: the project and cluster coordination state are intentionally hidden. Use only peer_send and peer_read for cluster communication.'
              : BLIND_CLUSTER_DOCTRINE,
          );
        }
        if (turnResearchDirector) {
          tailBlocks.push(researchDirectorDoctrine());
        }
        if (turnClusterRole && turnClusterRole.length > 0) {
          tailBlocks.push(`Your role in this cluster: ${turnClusterRole}`);
        }
        // docs/CODEX_GPT56_CLUSTER_INCOMPAT.md — code-mode models run
        // OpenAI's own multi-agent "code mode" harness, which renames the
        // arco-cluster MCP tools into the exec code cell's `tools`
        // namespace (`tools.mcp__arco_cluster__peer_send`) and gives the
        // harness's native send_message top billing. Without this addendum
        // a code-mode member cannot find the peer substrate. Detection is
        // catalog-driven (codex's own models_cache.json `tool_mode` /
        // `multi_agent_version` — the exact fields that gate the harness);
        // fail-open on unknown because the addendum is phrased
        // conditionally and reads as inapplicable to plain
        if (wf.primary.provider === 'codex'
          && codexModelUsesCodeMode(wf.primary.model, providerAccount?.codexHome) !== false) {
          tailBlocks.push(codexCodeModeClusterAddendum());
        }
        if (turnClusterEfficiencyDoctrine && turnClusterEfficiencyDoctrine.length > 0) {
          tailBlocks.push(turnClusterEfficiencyDoctrine);
        }
        if (turnClusterProgressDoctrine && turnClusterProgressDoctrine.length > 0) {
          tailBlocks.push(turnClusterProgressDoctrine);
        }
        const planBlock = turnClusterPlan && turnClusterPlan.length > 0
          ? `--- Shared cluster plan ---\n${turnClusterPlan}`
          : undefined;
        // Outline fallback: when the full plan overflows the budget, fold a
        // deterministic outline (headings + every checkbox line verbatim +
        // labelled standing-directive sections) instead of a head-slice — the
        // actionable skeleton survives whole and omitted prose is one
        // cluster_plan_read call away.
        const planFallback = turnClusterPlan && turnClusterPlan.length > 0
          ? `--- Shared cluster plan (OUTLINE — prose omitted; call cluster_plan_read for the full plan) ---\n${planOutline(turnClusterPlan)}`
          : undefined;
        const clusterAppendCap = wf.primary.provider === 'codex' && codexTransport === 'appserver'
          ? CODEX_APP_SERVER_CLUSTER_MAX
          : APPEND_CLUSTER_MAX;
        const { combined, planTruncatedFrom, usedFallback } = composeClusterAppend(
          planBlock,
          tailBlocks,
          finalAppend?.length ?? 0,
          clusterAppendCap,
          planFallback,
        );
        if (planTruncatedFrom !== undefined) {
          console.log(
            `[arco] [${workflowId.slice(0, 8)}] cluster plan over string-form fold budget ` +
            `(${planTruncatedFrom} bytes → ${usedFallback ? 'outline fallback' : 'head-truncated'}; ` +
            `${clusterAppendCap} total cap; notice/role/addendum/doctrines preserved)`,
          );
        }
        if (combined) {
          finalAppend = finalAppend ? `${combined}\n\n${finalAppend}` : combined;
        }
      }

      const genesisSeed = wf.config.genesisSeed;
      // Separator-agnostic scratch-dir check (POSIX primary; tolerate Windows).
      const inGenesisScratch = !!genesisSeed && /[\\/]\.arco[\\/]genesis[\\/]/.test(cwd);
      // M3 Creative mode runs the same staged framing inside an EXISTING workflow
      // (real cwd) — gated on the operator-armed seed.creative flag instead of the
      // scratch-dir path. buildGenesisSystemBlock folds in seed.projectContext for
      // this case so the model stays anchored to what is really on disk.
      const inGenesisCreative = !!genesisSeed && genesisSeed.creative === true;
      if ((inGenesisScratch || inGenesisCreative || genesisSeed?.planOnly) && genesisSeed) {
        if (wf.primary.provider === 'ollama' || wf.primary.provider === 'llamacpp' || wf.primary.provider === 'lmstudio' || (wf.primary.provider === 'strata' || wf.primary.provider === 'deepseek') || isHostedApiProvider(wf.primary.provider)) {
          finalSystemPrompt = buildGenesisSystemBlock(genesisSeed, { base: finalSystemPrompt });
        } else {
          const genesisBlock = buildGenesisSystemBlock(genesisSeed);
          finalAppend = finalAppend ? `${genesisBlock}\n\n${finalAppend}` : genesisBlock;
        }
      }
      if (genesisSeed?.github?.create && genesisSeed.github.visibility === 'public') {
        if (wf.primary.provider === 'ollama' || wf.primary.provider === 'llamacpp' || wf.primary.provider === 'lmstudio' || (wf.primary.provider === 'strata' || wf.primary.provider === 'deepseek') || isHostedApiProvider(wf.primary.provider)) {
          finalSystemPrompt = finalSystemPrompt
            ? `${PUBLIC_REPO_SAFETY_SYSTEM_BLOCK}\n\n${finalSystemPrompt}`
            : PUBLIC_REPO_SAFETY_SYSTEM_BLOCK;
        } else {
          finalAppend = finalAppend
            ? `${PUBLIC_REPO_SAFETY_SYSTEM_BLOCK}\n\n${finalAppend}`
            : PUBLIC_REPO_SAFETY_SYSTEM_BLOCK;
        }
      }

      // docs/GOTCHAS.md - the north-star is NOT folded here. Native
      // injects it as its own cached system block (buildSystemBlocks reads
      // config.goal); every other transport folds goalBlock(config.goal) inside
      // its own provider (mirroring outputStyleAddendum). Doing it per-provider
      // rather than into finalAppend here is load-bearing: reviewers spawn via
      // manager.spawn and handoff seeds via runPrimaryTurn — both bypass this
      // operator-turn assembly but still carry config.goal, so the provider fold
      // is the one place that covers operator turns AND primitive seeds without
      // double-injecting.

      // docs/ARCHITECTURE.md - resolve the operator-enabled-and-allowed
      // registry MCP servers for this workflow from the global registry + the
      // workflow's per-tab allowlist (meta.mcpAllow). Produces BOTH the merged
      // server entries (for the mcp-config write / Codex `-c` overrides) AND
      // the dangerous-and-unticked `--disallowedTools` set for CLI Claude.
      // This is the ONLY model-exposed expansion besides cluster /
      // codebase-memory — no hidden, model-selected servers.
      let turnRegistryServers: import('@arco/shared').ResolvedMcpServer[] = [];
      let turnMcpDisallowedTools: string[] = [];
      if (projectContextEnabled) try {
        const metaForMcp = await readMeta(cwd, workflowId);
        const wiring = await resolveRegistryWiring(metaForMcp?.mcpAllow ?? []);
        turnRegistryServers = wiring.registryServers;
        turnMcpDisallowedTools = wiring.disallowedTools;
      } catch (err) {
        console.error(`[arco] [${workflowId.slice(0, 8)}] mcp registry resolve failed:`, err);
      }

      // docs/PROVIDERS.md - write `.arco/<wfid>/mcp-config.json`
      // for CLI Claude turns when cluster membership, the operator-attached
      // codebase-memory entry, OR §E1 registry servers apply. All coexist; the
      // writer merges deterministically and unlinks when none apply. Codex
      // transports don't use --mcp-config — they layer the same registrations
      // on via `-c mcp_servers.*` TOML overrides built in the codex provider.
      if (projectContextEnabled && wf.primary.provider === 'claude' && claudeTransport === 'cli') {
        const cbm = wf.config.codebaseMemory;
        const wantsCodebaseMemory = projectContextEnabled && cbm?.attached === true;
        // The workflow-scoped `arco` plan entry applies to EVERY workflow, so
        // the config is now written unconditionally (cwd is the only
        // precondition) rather than only when a cluster / codebase-memory /
        // registry entry applies.
        {
          try {
            turnClusterMcpConfigPath = await mcpConfigWriter.writeFor(cwd, workflowId, {
              planToolsCwd: cwd,
              handoffHistoryToken: !wf.primary.tools || wf.primary.tools.includes('handoff_history')
                ? await mintHandoffHistoryCapability(workflowId) : undefined,
              clusterId: turnClusterId,
              taskBoardAttached: turnClusterTaskBoardAttached,
              accessMode: clusterAccessMode,
              researchDirector: turnResearchDirector,
              port: PORT,
              codebaseMemoryIndexPath: wantsCodebaseMemory
                ? (cbm?.indexPath || cwd)
                : undefined,
              registryServers: turnRegistryServers,
            });
          } catch (err) {
            console.error(`[arco] [${workflowId.slice(0, 8)}] mcp-config write failed:`, err);
          }
        }
      }

      // Workbench Expansion A2 — shadow-git checkpoint. Snapshot the working
      // tree BEFORE the turn that may mutate files so the operator can
      // undo-the-agent independent of their real git history. Skipped when
      // plan mode is armed (the turn is read-only until ExitPlanMode, so
      // there's nothing to checkpoint). Wait at most two seconds; a slow or
      // failed capture is omitted and the turn proceeds without a summary.
      //
      // Hooked HERE rather than in seedWorker.ts (the plan's guess): runtime
      // verification showed runPrimaryTurn is shared by reviewers, handoff
      // seeds, exportContext, and Task children — none of which should snapshot
      // the operator's tree. The operator-turn loop in turnEngine.handleUserMessage
      // is the only dispatch path that runs an operator-driven, file-mutating
      // turn, so the checkpoint belongs at this call site. The ref suffix uses
      // the workflow's current event seq (the turn it guards), carried as
      // `checkpointSeq`; the checkpoint_created event gets its own next seq.
      // Upload-time image downscaling runs in the background; a send right
      // after a paste can beat it. Wait (bounded) here so the sync providers
      // (Claude CLI / Native, Codex exec) read the model copy too — they call
      // the sync modelImagePath() and can't wait themselves.
      if (promptAttachments && promptAttachments.length > 0) await awaitModelImages(promptAttachments);
      const geminiWake = opts?.automaticKind === 'nudge' || opts?.automaticKind === 'auto-pickup';
      const standardGeminiMember = geminiMember && !!turnClusterId
        && clusterStore.getMemberAccessMode(turnClusterId, workflowId) === 'standard';
      const geminiContext = standardGeminiMember && turnClusterId && !geminiCommand
        ? await geminiClusterInstructions(turnClusterId, workflowId, turnOpenWork) : '';
      let geminiManifestChanged = false;
      if (geminiManifestDigest && (!memberClusterId || standardGeminiMember || !geminiWake)) {
        const resume = wf.primarySessionId;
        const seen = resume ? (await readMeta(cwd, workflowId).catch(() => null))?.geminiSkillsSeen : undefined;
        geminiManifestChanged = !seen || seen.sessionId !== resume || seen.digest !== geminiManifestDigest;
      }
      // STOP landed during the pre-spawn awaits above (killAll had nothing to
      // kill yet). Spawning now would run a turn nobody owns.
      if (!ownsBusy(wf, busyToken)) break;
      if (pendingOllamaCompactions.has(wf)) {
        preserveQueue = true;
        break;
      }
      if (wf.queue.steering.some((q) => q.interrupt)) {
        firstIteration = false;
        loadQueuedPrompt(primaryTurn.holdSteer);
        continue;
      }

      let checkpointSkipNoticeSent = false;
      const onCheckpointSkipped = (content: string) => {
        if (checkpointSkipNoticeSent || workflows.get(workflowId) !== wf) return;
        checkpointSkipNoticeSent = true;
        broadcastWorkflow(workflowId, { type: 'system_notice', workflowId, content });
      };
      let checkpoint: Awaited<ReturnType<typeof createCheckpoint>> = null;
      let checkpointGuardSeq: number | undefined;
      if (!(firstIteration && primitive === 'plan-review') && shouldCaptureTurn({ chatMode, planMode: armPlanMode, isolated: isolatedMember, provider: wf.primary.provider, tools: wf.primary.tools })) {
        checkpointGuardSeq = currentWorkflowSeq(cwd, workflowId);
        activeTurnObservation = observeCheckoutWriters(workflowWritePaths(wf), wf.manager);
        // A capture that misses the cutoff is cancelled, so it neither keeps
        // working in the background nor publishes an undo point later.
        const lateCapture = new AbortController();
        checkpoint = await timelyCheckpoint((deps.captureCheckpoint ?? createCheckpoint)({ cwd, workflowId, seq: checkpointGuardSeq, onSkipped: onCheckpointSkipped, signal: lateCapture.signal }), 2000, () => lateCapture.abort());
        if (!checkpoint || !ownsBusy(wf, busyToken)) {
          activeTurnObservation.stop(); activeTurnObservation = undefined;
          checkpoint = null;
        }
      }
      // STOP or an interrupt during capture must never launch the stale prompt.
      if (!ownsBusy(wf, busyToken)) break;
      if (pendingOllamaCompactions.has(wf)) {
        preserveQueue = true;
        break;
      }
      if (wf.queue.steering.some((q) => q.interrupt)) {
        activeTurnObservation?.stop(); activeTurnObservation = undefined;
        firstIteration = false;
        loadQueuedPrompt(primaryTurn.holdSteer);
        continue;
      }
      if (checkpoint && checkpointGuardSeq !== undefined) {
        broadcastWorkflow(workflowId, {
          type: 'checkpoint_created', workflowId, checkpointSeq: checkpointGuardSeq,
          ref: checkpoint.ref, label: checkpoint.label, ts: checkpoint.ts, fileCount: checkpoint.fileCount,
          ...(checkpoint.skippedLargeFiles ? { skippedLargeFiles: checkpoint.skippedLargeFiles } : {}),
          ...(checkpoint.limitation ? { limitation: checkpoint.limitation } : {}),
        });
      }

      const policyTurnProvider = wf.primary.provider;
      const ollamaExecutionId = trackOllama ? randomUUID() : undefined;
      const executionInputSeqs = [...activeOllamaInputSeqs];
      const executionInputClientIds = [...activeInputClientIds];
      let dispatchedWorkerId: string | undefined;
      let activityTurn = 0;
      const emitSkillActivity = newSkillActivityEmitter((kind, skill) => {
        if (activityTurn) {
          const event = { type: 'skill_activity' as const, workflowId, kind, ...skill, turn: activityTurn };
          (wf.skillActivity ??= []).push(event);
          broadcastWorkflow(workflowId, event);
        }
      });
      const dispatchCurrent = () => workflows.get(workflowId) === wf && ownsBusy(wf, busyToken) && (dispatchedWorkerId === undefined || primaryTurn.workerId === dispatchedWorkerId);
      const geminiSkills = geminiManifestChanged ? primarySkillsManifest : '';
      const visibleGeminiAdditions = geminiCommand ? '' : [visibleGeminiPlan, geminiSkills].filter(Boolean).join('\n\n');
      const geminiPrompt = geminiCommand ? prompt : [geminiContext, visibleGeminiAdditions, pinnedSkillsBlock, promptWithSkills].filter(Boolean).join('\n\n');
      if (visibleGeminiAdditions && dispatchCurrent()) broadcastWorkflow(workflowId, { type: 'system_notice', workflowId, content: visibleGeminiAdditions });
      const turn = runPrimaryTurn(
        {
          workflowId,
          cwd,
          manager: wf.manager,
          knownSkills,
          loadedSkill: (skill) => { if (dispatchCurrent()) emitSkillActivity('loaded', skill); },
          broadcast: (msg) => {
            // A Task child's final status still belongs to the card after STOP.
            if (!dispatchCurrent() && !deliverAfterTurnRevoked(msg)) return;
            if (msg.type === 'primary_complete' && msg.tokens
                && msg.tokens.input + (msg.tokens.cacheRead ?? 0) + (msg.tokens.cacheCreate ?? 0) > 0) hasFreshContextReading = true;
            if (replyToPeers.length > 0 && msg.type === 'primary_text' && msg.phase === 'passthrough') replyText += msg.text;
            const delivery = msg.type === 'primary_turn_started' && executionInputClientIds.length
              ? { ...msg, inputClientMessageIds: executionInputClientIds } : msg;
            send(ws, ollamaExecutionId ? stampOllamaExecution(delivery, ollamaExecutionId, executionInputSeqs) : delivery);
            if (msg.type === 'primary_turn_started') {
              activityTurn = msg.startedAt ?? Date.now();
              emitDeliveredSkills(turnAppliedSkills, emitSkillActivity);
            }
          },
          bgTracker: chatMode ? undefined : wf.bgTracker,
          notePotentialDevServerStart: chatMode ? undefined : (cmd, toolUseId) => { if (dispatchCurrent()) deps.previewAutoDetect.notePotentialDevServerStart(workflowId, cmd, toolUseId); },
          noteAgentText: chatMode ? undefined : (text) => { if (dispatchCurrent()) deps.previewAutoDetect.noteAgentText(workflowId, text); },
        },
        {
          primary: wf.primary,
          prompt: antigravity ? geminiPrompt : promptWithPlan,
          resumeSessionId: incognito ? undefined : wf.primarySessionId,
          attachments: promptAttachments,
          disableRssGuard: wf.disableRssGuard,
          appendSystemPrompt: finalAppend,
          systemPrompt: finalSystemPrompt,
          interactionMode: (chatMode && wf.primary.provider !== 'antigravity-cli') || (firstIteration && primitive === 'plan-review') ? 'chat' : 'agent',
          antigravityInteractive: wf.primary.provider === 'antigravity-cli' && activeAntigravityOperatorInput,
          antigravityChatWorkspace: chatMode && wf.primary.provider === 'antigravity-cli',
          disableProviderHooks: firstIteration && primitive === 'plan-review',
          chatWebAccess: firstIteration && primitive === 'plan-review' ? false : chatWeb,
          voiceOperator: chatMode && wf.config.voiceOperator === true,
          incognito,
          drainSteer: () => {
            if (!dispatchCurrent()) return [];
            return drainSteerForWorker(workflowId, ws, policyTurnProvider);
          },
          peekSteer: () => {
            if (!dispatchCurrent() || wf.primaryTurn?.holdSteer || wf.queue.steering.some((item) => item.interrupt)) return [];
            return wf.queue.steering;
          },
          pendingInput: () => {
            if (!dispatchCurrent() || wf.queue.steering.some((item) => item.interrupt)) return undefined;
            const direct = (item: { automaticKind?: string }) => item.automaticKind !== 'auto-pickup';
            if (!wf.primaryTurn?.holdSteer && wf.queue.steering.some(direct)) return 'steer';
            return wf.queue.followUp.some(direct) ? 'follow-up' : undefined;
          },
          requeueSteer: (items, bucket) => {
            if (workflows.get(workflowId) === wf && (busyRevocations.get(wf) ?? 0) === interruptEpoch) requeueSteerForWorker(workflowId, ws, items, bucket);
          },
          onSteerDelivered: (items) => {
            // A provider can accept a steer after its turn settled; the
            // delivery is still true, only the skill record needs a live turn.
            if (dispatchCurrent()) emitDeliveredSteerSkills(items, emitSkillActivity);
            const clientMessageIds = items.flatMap((item) => item.clientMessageId ? [item.clientMessageId] : []);
            if (clientMessageIds.length && policyTurnProvider === 'codex') broadcastWorkflow(workflowId, { type: 'turn_messages_delivered', workflowId, clientMessageIds, ...(items[0]?.deliveryId ? { deliveryId: items[0].deliveryId } : {}) });
          },
          codexTransport,
          codexContextPolicy: wf.config.codexContextPolicy,
          providerAccountRef: claudeTransport === 'native' ? wf.config.providerAccountRef : providerAccount?.profile.id,
          codexHome: providerAccount?.codexHome,
          claudeTransport,
          ultracode,
          claudeNativeCompact,
          claudeNativeTaskDisabled: wf.config.claudeNativeTaskDisabled,
          ...(claudeNativeInTurnCompactPercent !== undefined && !(firstIteration && primitive === 'plan-review') ? { claudeNativeInTurnCompactPercent } : {}),
          claudeNativeForceInterleavedThinkingBeta,
          claudeNativeThinkingDisplay, nativeSubagents,
          claudeNativePlanModeArmed: armPlanMode,
          turnNotice: turnNoticeParts.length > 0 ? turnNoticeParts.join('\n\n') : undefined,
          efficiencyToolFilter,
          efficiencyFactForce,
          efficiencyConfigProtection,
          efficiencySandbox,
          reviewSafeMode,
          outputStyle: firstIteration && primitive === 'plan-review' ? 'normal' : outputStyle,
          goal,
          // §4.1 — session-local posture filter (runtime-only WorkflowState
          // field). Operator-turn only; primitives (reviewers / handoff seeds /
          // Task children) leave it unset ⇒ full, like outputStyle's 'normal'.
          toolPosture: wf.toolPosture,
          clusterId: turnClusterId,
          clusterAccessMode,
          clusterWebAccess,
          ...(turnResearchDirector ? { clusterResearchDirector: true } : {}),
          executionCwd: chatMode && wf.primary.provider === 'antigravity-cli' ? antigravityChatWorkspace(workflowId) : isolatedMember && turnClusterId
            ? clusterStore.isolatedWorkspaceFor(turnClusterId, workflowId)
            : undefined,
          persistenceCwd: isolatedMember || (chatMode && wf.primary.provider === 'antigravity-cli') ? cwd : undefined,
          clusterTaskBoardAttached: turnClusterTaskBoardAttached,
          clusterPlan: turnClusterPlan,
          clusterRole: turnClusterRole,
          clusterEfficiencyDoctrine: turnClusterEfficiencyDoctrine,
          clusterProgressDoctrine: turnClusterProgressDoctrine,
          clusterMcpConfigPath: turnClusterMcpConfigPath,
          codebaseMemoryAttached: projectContextEnabled && wf.config.codebaseMemory?.attached === true,
          codebaseMemoryIndexPath: projectContextEnabled && wf.config.codebaseMemory?.attached === true
            ? (wf.config.codebaseMemory.indexPath || cwd)
            : undefined,
          // §E1 — registry servers feed Codex `-c` overrides; CLI Claude got
          // them via the mcp-config write above. mcpDisallowedTools feed CLI
          // Claude's --disallowedTools (dangerous-tool denylist enforcement).
          mcpRegistryServers: turnRegistryServers,
          mcpDisallowedTools: turnMcpDisallowedTools,
          ollamaParams,
          openrouterParams,
          openrouterCompactSummary,
          ollamaReplay,
          priorFiles,
          fileContextCwd: retainLocalFiles ? cwd : undefined,
          fileContextInputIds: retainLocalFiles ? [...activeInputClientIds] : undefined,
          // Per-tab Claude Native web budget (Anthropic server-tool max_uses).
          // Native-only; the worker falls back to the server default when unset.
          webSearchMaxUses: wf.config.webSearchMaxUses,
        },
      );

      dispatchedWorkerId = turn.workerId;
      activeTurnObservation?.setPrimaryWorker(turn.workerId);
      primaryTurn.workerId = turn.workerId;

      // Claude pre-mints its session id; pin it into meta.json immediately so a
      // crash between now and turn-completion still leaves meta pointing at the
      // right CLI session. Only relevant on the first iteration — later
      // flushes resume the already-pinned session. Native transport runs
      // in-process and never writes a CLI rollout, so seedWorker's pre-minted
      // UUID is meaningless here — recording it would phantom-pollute meta and
      // break original-worker handoff (which would try `claude --resume <id>`
      // against a non-existent rollout).
      if (!incognito && firstIteration && !wf.primarySessionId && turn.initialSessionId
          && wf.primary.provider === 'claude' && claudeTransport !== 'native') {
        wf.primarySessionId = turn.initialSessionId;
        sessionSave = saveProviderSession(cwd, workflowId, wf, 'claude', turn.initialSessionId);
      }

      // Codex emits thread_id at init. Capture on first fire, persist to meta.
      turn.onSessionDiscovered((sid) => {
        if (incognito || !dispatchCurrent() || wf.primary.provider !== policyTurnProvider) return;
        if (!wf.primarySessionId) wf.primarySessionId = sid;

        announceReplacementConversation(workflowId, wf);
        sessionSave = sessionSave.then(() => saveProviderSession(cwd, workflowId, wf, policyTurnProvider, sid, providerAccount?.profile.id));
      });

      // docs/PROVIDERS.md - surface the background fleet. Under ultracode the
      // CLI's WorkflowTool runs subagents whose transcripts never touch the
      // parent stream, so the Activity tab would look dead. Poll those files and
      // emit live `ultracode_fleet_progress` snapshots, scoped strictly to this
      // turn (started here, stopped in finally). Gated on a known session id —
      // the watcher needs it to locate `<sessionId>/subagents/workflows/`.
      let fleetWatcher: FleetWatcher | null = null;
      if (ultracode && wf.primarySessionId) {
        fleetWatcher = startUltracodeFleetWatcher({
          workflowId,
          cwd,
          sessionId: wf.primarySessionId,
          emit: (msg) => broadcastTransient(workflowId, msg),
        });
      }

      policyReading = undefined;
      let outcome: Awaited<typeof turn.settled>;
      let carryInterruptedPrompt = false;
      try {
        outcome = await turn.settled;
        await sessionSave;
        if (hasFreshContextReading && dispatchCurrent()) await markConversationReading(cwd, workflowId, wf);
        // A second correction may cancel Native during auth/hooks, before
        // its first correction entered history. Carry that unsent input.
        carryInterruptedPrompt = await primaryTurn.interruption === false && primaryTurn.holdSteer;
      } catch (err) {
        if (!primaryTurn.interruption) throw err;
        preserveQueue = true;
        lastTurnErrored = true;
        broadcastWorkflow(workflowId, { type: 'system_notice', workflowId,
          content: `[INTERRUPT & SEND] Cancellation failed; queued messages were preserved without starting another turn. ${err instanceof Error ? err.message : String(err)}` });
        break;
      } finally {
        fleetWatcher?.stop();
        primaryTurn.workerId = undefined;
        primaryTurn.interruption = undefined;
      }
      if (checkpoint && checkpointGuardSeq !== undefined && activeTurnObservation && ownsBusy(wf, busyToken)) {
        // Hold this workflow's busy claim until the end snapshot is captured;
        // otherwise a queued follow-up could alter the tree before the range ends.
        const endSeq = currentWorkflowSeq(cwd, workflowId);
        if (endSeq > checkpointGuardSeq) {
          const end = await (deps.captureCheckpoint ?? createCheckpoint)({ cwd, workflowId, seq: endSeq, onSkipped: onCheckpointSkipped });
          if (end && ownsBusy(wf, busyToken)) {
            const otherWriters = activeTurnObservation.hasOverlap();
            activeTurnObservation.stop(); activeTurnObservation = undefined;
            const summary = await summarizeTurnChanges(cwd, checkpoint.ref, end.ref);
            if (summary && summary.fileCount > 0 && ownsBusy(wf, busyToken)) {
              broadcastWorkflow(workflowId, {
                type: 'turn_changes', workflowId, checkpointSeq: checkpointGuardSeq,
                fromRef: checkpoint.ref, toRef: end.ref, ...summary,
                otherWriters,
                ...((checkpoint.skippedLargeFiles || end.skippedLargeFiles) ? { skippedLargeFiles: Math.max(checkpoint.skippedLargeFiles ?? 0, end.skippedLargeFiles ?? 0) } : {}),
                timestamp: Date.now(),
              });
            }
          }
        }
      }
      activeTurnObservation?.stop(); activeTurnObservation = undefined;
      if (planSnapshot && !geminiCommand) await recordPlanSeen(cwd, workflowId, wf, planSnapshot, !outcome.error && ownsBusy(wf, busyToken));
      if (geminiManifestChanged && geminiManifestDigest && !outcome.error && ownsBusy(wf, busyToken)) {
        const seen = { sessionId: wf.primarySessionId, digest: geminiManifestDigest };
        await updateMeta(cwd, workflowId, meta => { meta.geminiSkillsSeen = seen; }).catch(() => { /* A later turn can repeat the manifest. */ });
      }
      console.log(`[arco] [${workflowId.slice(0, 8)}] turn settled${outcome.error ? ' with error: ' + outcome.error : ''}`);
      if (scratchNotice && !outcome.error && ownsBusy(wf, busyToken)) {
        await updateMeta(cwd, workflowId, (meta) => {
          if (meta.scratchEmptiedPending?.at === scratchNotice.at) delete meta.scratchEmptiedPending;
        }).catch((error) => console.warn('[arco] scratch reminder could not be cleared:', error));
      }
      if (replyToPeers.length > 0 && textOnlyClusterId && !outcome.error && ownsBusy(wf, busyToken) && replyText.trim()) {
        await routeTextOnlyReply({ workflowId, clusterId: textOnlyClusterId, senders: replyToPeers, reply: replyText,
          memberName: clusterStore.displayNameFor(workflowId), chainDepth: replyChainDepth, cwd: incognito ? undefined : cwd, broadcast: broadcastWorkflow })
          .catch((err) => console.error(`[arco] [${workflowId.slice(0, 8)}] reply to peers failed:`, err));
      }
      lastTurnErrored = !!outcome.error;
      clusterAutoTurn.noteTurnOutcome(workflowId, outcome.error);
      watchHadError ||= lastTurnErrored;
      if (firstIteration && opts?.backgroundEvent) opts.onBackgroundSettled?.(outcome.error ?? undefined);
      clearComputerBackgroundClaim(workflowId, busyToken);
      firstIteration = false;
      if (wf.config.voiceOperator && outcome.error?.startsWith(COMPUTER_TIMEOUT)) {
        // The transport may have executed earlier actions. Never replay this
        // request or drain dependent queued instructions after a timeout.
        const queued = wf.queue.steering.length + wf.queue.followUp.length;
        for (const item of [...wf.queue.steering, ...wf.queue.followUp]) if (item.clientMessageId)
          broadcastWorkflow(workflowId, { type: 'queued_message_cancelled', workflowId, clientMessageId: item.clientMessageId });
        if (queued) broadcastWorkflow(workflowId, { type: 'system_notice', workflowId,
          content: `[COMPUTER] Cancelled ${queued} queued request(s) after the timeout; resubmit them when ready. Earlier actions may already have happened.` });
        if (incognito) wf.config.computerContext = { ...(wf.config.computerContext ?? { keepContext: false, resets: 0 }), pendingFresh: true, pendingFreshReason: 'recovery' };
        break;
      }

      if (wf.primary.provider === 'claude' && wf.primarySessionId && claudeTransport !== 'native') {
        const sid = wf.primarySessionId;
        estimateContextFill(cwd, sid, wf.primary.model, wf.calibration).then((est) => {
          if (!est) return;
          broadcastTransient(workflowId, {
            type: 'context_usage',
            workflowId,
            ...est,
            claudeSessionId: sid,
          });
          // Keep the shared context signal fresh (fire-and-forget, so it may
          // settle one turn late; nothing here acts on a single reading).
          wf.lastContextPercent = est.percentOfWindow;
        }).catch(() => { /* best-effort */ });
      } else if (wf.primary.provider === 'claude' && claudeTransport === 'native' && typeof outcome.lastPromptTokens === 'number') {
        // Native Claude has no session JSONL to read. The worker's settled
        // outcome carries the last round's prompt size — convert to a fresh
        // ground-truth context_usage and fan out via broadcastTransient
        // (consistent with the CLI path: primary_complete already persists
        // lastPromptTokens, so context_usage stays derived/transient).
        const est = wf.config.voiceOperator && outcome.modelContextWindow
          ? promptContextEstimate(outcome.lastPromptTokens, outcome.modelContextWindow, Date.now())
          : nativeContextEstimate(wf.primary.model, outcome.lastPromptTokens, Date.now());
        if (est) {
          wf.lastContextPercent = est.percentOfWindow;
          broadcastTransient(workflowId, {
            type: 'context_usage',
            workflowId,
            ...est,
          });
        }
        // §2.3 — emit the deterministic budget meter alongside the CTX bar's
        // context_usage. Uses the same ground-truth lastPromptTokens but against
        // the EFFECTIVE window (real window − reserved output budget) — the
        // usable-input-pressure signal the §2.1 auto-fold trigger reads. Window +
        // reserved come straight from the model's own params (KNOWN_CTX +
        // chooseMaxTokens), so this stays deterministic and LLM-free.
        const win = lookupCtx(wf.primary.model);
        if (typeof win === 'number' && win > 0) {
          const reserved = chooseMaxTokens(wf.primary.model, wf.primary.effort ?? 'high');
          const budget = computeContextBudget(outcome.lastPromptTokens, win, reserved);
          wf.lastContextBudgetPct = budget.pct;
          const thresholds = {
            ...(typeof wf.autoFold?.foldAt === 'number' ? { foldAt: wf.autoFold.foldAt } : {}),
          };
          broadcastTransient(workflowId, {
            type: 'context_budget',
            workflowId,
            usedTokens: budget.usedTokens,
            windowSize: budget.windowSize,
            reservedOutput: budget.reservedOutput,
            effectiveWindow: budget.effectiveWindow,
            pct: budget.pct,
            thresholds,
            crossed: crossedThresholds(budget.pct, thresholds),
          });
        }
      } else if (wf.primary.provider === 'antigravity-cli' && typeof outcome.lastPromptTokens === 'number' && outcome.modelContextWindow) {
        const est = promptContextEstimate(outcome.lastPromptTokens, outcome.modelContextWindow, Date.now());
        if (est) { wf.lastContextPercent = est.percentOfWindow; broadcastTransient(workflowId, { type: 'context_usage', workflowId, ...est }); }
      } else if (wf.primary.provider === 'ollama' && typeof outcome.lastPromptTokens === 'number') {
        // M6 — Ollama has no session JSONL. The worker's settled outcome carries
        // the LAST turn's prompt_eval_count (ground truth: the exact prompt the
        // daemon saw on its final call) plus the per-backend probed num_ctx the
        // request actually used (M3/M4: the window is per-host, so the
        // denominator must be the host that produced this answer, not a static
        // map). Build the same-shaped context_usage the CTX bar already renders
        // for every other provider; fall back to Ollama's 2048 default only when
        // nothing was probed. Transient (broadcastTransient): primary_complete
        // already persisted lastPromptTokens + modelContextWindow, so this stays
        // derived. M8 reads context_usage.percentOfWindow as its compaction gate.
        const est = ollamaContextUsage(outcome.lastPromptTokens, outcome.modelContextWindow, Date.now());
        if (est) {
          wf.lastContextPercent = est.percentOfWindow;
          broadcastTransient(workflowId, {
            type: 'context_usage',
            workflowId,
            ...est,
          });
        }
      } else if ((wf.primary.provider === 'strata' || wf.primary.provider === 'deepseek' || isHostedApiProvider(wf.primary.provider)) && typeof outcome.lastPromptTokens === 'number' && outcome.modelContextWindow) {
        // Use Strata's discovered window and the final call's actual prompt;
        // never count summed tool-loop input as context occupancy.
        const est = promptContextEstimate(outcome.lastPromptTokens, outcome.modelContextWindow, Date.now());
        if (est) {
          wf.lastContextPercent = est.percentOfWindow;
          broadcastTransient(workflowId, { type: 'context_usage', workflowId, ...est });
        }
      } else

      if (incognito && wf.config.voiceOperator && wf.primary.provider === 'codex'
        && typeof outcome.lastPromptTokens === 'number' && outcome.modelContextWindow) {
        const est = promptContextEstimate(outcome.lastPromptTokens, outcome.modelContextWindow, Date.now());
        if (est) {
          wf.lastContextPercent = est.percentOfWindow;
          broadcastTransient(workflowId, { type: 'context_usage', workflowId, ...est });
        }
      }

      // This policy uses only this settled turn's own measurement, never the
      // rollout fallback or a previous turn's display snapshot.
      if (wf.primary.provider === policyTurnProvider) {
        const percent = freshAutoCompactionPercent(policyTurnProvider, policyTurnProvider === 'claude' ? claudeTransport : codexTransport, outcome);
        if (percent !== undefined) policyReading = { percent, sessionId: wf.primarySessionId, provider: policyTurnProvider, transport: policyTurnProvider === 'claude' ? claudeTransport : codexTransport };
      }

      // Codex app-server equivalent — provider turn usage can be the SUM across all
      // internal LLM calls within this operator turn. That's right for billing
      // but wrong for context-window-fill display; the live context is the LAST
      // call's prompt. Await this best-effort rollout read before threshold
      // checks so auto-handoff never fires from the previous turn's percentage.
      if ((wf.primary.provider === 'codex') && wf.primarySessionId) {
        await refreshCodexTokenSnapshot(workflowId, wf, providerAccount?.codexHome);
      }

      // Drain the whole queue at once as a single merged follow-up turn.
      // Operators typically stack queued messages as a cumulative thought
      // ("oh and also…", "I forgot to mention…") and want one integrated
      // reply, not N sequential turns each answering a partial thought.
      // Messages join with `\n\n` (blank line between, reads as paragraphs
      // of one prompt), attachments concat across all drained items.
      // `cancel` clears the queue, so STOP during the merge drops the
      // whole batch before it fires.
      //
      // Phase 4 — order is steering first, then follow-up. Steer is "do this
      // now / change direction"; follow-up is "after the current task lands."
      // Interrupt entries get their own next turn; remaining steers and
      // follow-ups stay queued until that correction has completed.
      // Cancelled (and possibly superseded by a resend) while settling: the
      // queue belongs to whoever holds busy now — don't drain it.
      if (!ownsBusy(wf, busyToken)) break;
      if (pendingOllamaCompactions.has(wf)) {
        preserveQueue = true;
        break;
      }
      if (wf.queue.steering.length === 0 && wf.queue.followUp.length === 0) break;
      loadQueuedPrompt(carryInterruptedPrompt);
    }
    watchLoopFinished = true;
  } finally {
    activeTurnObservation?.stop();
    if (wf.primaryTurn === primaryTurn) wf.primaryTurn = undefined;
    // Only the owning claim may release busy / touch the queue. A loop whose
    // claim STOP revoked exits quietly — STOP + quick resend used to let turn
    // 1's finally clear turn 2's busy flag (and drain/clear turn 2's queue).
    staleLoop = !releaseBusy(wf, busyToken, watchLoopFinished && !watchHadError ? 'finished' : 'failed');
    if (!staleLoop) {
      // The provider's `primary_turn_ended` broadcast already fired before
      // this finally runs (it's queued from the settled.then() microtask in
      // seedWorker which awaits the same promise the turn loop does — the
      // provider's .then attaches first, so it runs first). At that moment
      // wf.busy was still `true`, so the cluster_state push triggered by
      // CLUSTER_STATE_TRIGGERS read `busy` and reported the member as still
      // busy. Re-notify here so the cluster tab dot + per-card status
      // actually drop when the worker becomes idle. Without this the
      // cluster-level indicators stay lit until the next unrelated event.
      void notifyClusterStateForWorkflow(workflowId);
      // Defensive: the drain loop above already empties both arrays on each
      // iteration. This catches the case where the loop exited via throw —
      // we don't want the next turn to inherit half-drained state.
      if (!preserveQueue && (wf.queue.steering.length > 0 || wf.queue.followUp.length > 0)) {
        wf.queue.steering.length = 0;
        wf.queue.followUp.length = 0;
        broadcastQueueUpdate(workflowId);
      }
    }
  }
  // Stale loop: STOP already disarmed the goal run and owns the teardown; the
  // post-settle armed actions belong to whoever holds the tab now.
  if (staleLoop) {
    // A requested Computer reset still needs a boundary after STOP's
    // interrupt actually settles. A newer busy owner keeps it deferred.
    if (wf.config.voiceOperator) {
      await maybeFreshComputerContext(workflowId, false);
      await drainQueueIfIdle(workflowId);
      await announceComputerSettled(workflowId);
    }
    return;
  }

  if (preserveQueue) return;

  // afterTurn.ts — the post-settle steps in their fixed order.
  await runAfterTurn({
    // Computer rotates only after the complete tool/queue turn has settled.
    computer: async () => {
      await maybeFreshComputerContext(workflowId, !lastTurnErrored);
      await announceComputerSettled(workflowId);
    },
    // Phase 2 calibration: per-session ratio/overhead from ground-truth /context output.
    calibrate: () => maybeCalibrate(workflowId, wf, cwd),
    // A due auto-handoff (N compactions this conversation) runs first and
    // replaces any fold or compaction of this boundary; otherwise the cheap
    // deterministic Fold, then the auto-compaction policy.
    context: async () => {
      const clusterIdForPolicy = clusterStore.getClusterIdForWorkflow(workflowId);
      const explicitPolicy = resolveProviderAutoCompaction(wf.config.autoCompaction, clusterIdForPolicy ? clusterStore.getAutoCompaction(clusterIdForPolicy) : undefined, wf.primary.provider, claudeTransport, wf.config.claudeNativeCompact === true, cascade?.ollama?.compaction?.enabled !== undefined || cascade?.ollama?.compaction?.threshold !== undefined);
      if (explicitPolicy) {
        const action = await runExplicitContextActions(workflowId, wf, cwd, explicitPolicy, policyReading, busyToken, ws, session);
        if (action === 'stale') return 'stop';
        if (action === 'compact-attempted') { await drainQueueIfIdle(workflowId); return 'stop'; }
      } else {
        // Work without an explicit policy: a due auto-handoff first, else
        // the cheap fold. Provider-owned compaction remains with the provider.
        if (!(await maybeAutoHandoff(workflowId, wf, cwd))) await maybeAutoFold(workflowId, wf, cwd);
      }
      return 'continue';
    },
    // Messages typed while auto-fold / auto-handoff held the tab are still
    // queued; that turn runs its own post-settle chain (goal run included).
    drainQueue: () => drainQueueIfIdle(workflowId),
    // docs/GOTCHAS.md - north-star auto-continue, last on purpose: fold,
    // handoff and compaction all reshape the context this tick would run against.
    goalRun: () => wf.primary.provider === 'antigravity-cli' ? Promise.resolve() : maybeGoalRun(workflowId, wf, ws, session, lastTurnErrored),
  });
  } finally {
    const remaining = (incomingMessages.get(wf) ?? 1) - 1;
    if (remaining) incomingMessages.set(wf, remaining); else incomingMessages.delete(wf);
    resumeRequeuedSteer(workflowId, wf);
  }
}

// docs/GOTCHAS.md - one tick of an armed goal run. Every branch either
// dispatches exactly one visible turn or stops the run with an operator-
// readable reason; there is no third outcome and no model input to the
// decision (see `evaluateGoalRun`).
async function maybeGoalRun(
  workflowId: string,
  wf: WorkflowState,
  ws: WebSocket | undefined,
  session: Session | undefined,
  lastTurnErrored: boolean,
): Promise<void> {
  const state = wf.config.goalRun;
  if (!state?.enabled) return;

  const decision = evaluateGoalRun({
    state,
    hasNorthStar: !!wf.config.goal?.trim(),
    busy: wf.busy,
    queuedMessages: wf.queue.steering.length + wf.queue.followUp.length,
    lastTurnErrored,
    providerThrottled: !isAvailable(wf.primary.provider),
    contextPercent: wf.lastContextPercent,
  });

  if (decision.action === 'idle' || decision.action === 'skip') return;

  if (decision.action === 'stop') {
    state.enabled = false;
    const spent = state.total - state.remaining;
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content:
        `[GOAL RUN] Stopped after ${spent}/${state.total} iteration${spent === 1 ? '' : 's'} — ` +
        `${GOAL_RUN_STOP_TEXT[decision.reason]}. ${formatGoalRunTokens(state.tokensUsed)} spent. ` +
        `Re-arm with \`/goal run <n>\`.`,
    });
    broadcastWorkflow(workflowId, { type: 'goal_run_state', workflowId, ...snapshotGoalRun(state) });
    console.log(`[arco] [${workflowId.slice(0, 8)}] goal run stopped (${decision.reason}) after ${spent}/${state.total}`);
    return;
  }

  // Dispatching. Decrement BEFORE the await so a re-entrant settle (the turn we
  // are about to start finishing fast) can never see the old count and double-
  // spend the same iteration.
  state.remaining -= 1;
  const prompt = goalRunContinuePrompt(decision.iteration, state.total);
  broadcastWorkflow(workflowId, {
    type: 'system_notice',
    workflowId,
    content:
      `[GOAL RUN] Auto-continuing toward the north star — iteration ${decision.iteration}/${state.total}, ` +
      `${state.remaining} left, ${formatGoalRunTokens(state.tokensUsed)} spent so far. ` +
      `Type \`/goal run stop\` (or click the chip) to stop.`,
  });
  broadcastWorkflow(workflowId, { type: 'goal_run_state', workflowId, ...snapshotGoalRun(state) });
  console.log(`[arco] [${workflowId.slice(0, 8)}] goal run tick ${decision.iteration}/${state.total}`);

  if (!ws || !session) {
    // No socket to dispatch through (server-originated turn path). Stop rather
    // than silently stall — an armed run that can't tick must say so.
    state.enabled = false;
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content: '[GOAL RUN] Stopped — no operator session to dispatch the next turn through.',
    });
    return;
  }
  try {
    await handleUserMessage(ws, session, workflowId, prompt, undefined, undefined, false, undefined, undefined);
  } catch (err) {
    state.enabled = false;
    console.error(`[arco] [${workflowId.slice(0, 8)}] goal run dispatch failed:`, err);
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content: `[GOAL RUN] Stopped — dispatch failed: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
}

// Compact token count for operator-facing notices ("1.2M", "418k", "930").
function formatGoalRunTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M tokens`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k tokens`;
  return `${n} tokens`;
}

export function snapshotGoalRun(state: GoalRunState): {
  enabled: boolean; total: number; remaining: number; tokensUsed: number; tokenBudget?: number;
} {
  return {
    enabled: state.enabled,
    total: state.total,
    remaining: state.remaining,
    tokensUsed: state.tokensUsed,
    ...(typeof state.tokenBudget === 'number' ? { tokenBudget: state.tokenBudget } : {}),
  };
}
