import { setMaxListeners } from 'node:events';
import { assertNativeTaskAllowed, nativeTaskBatchApprovalReasons } from './taskAdmission.js';
import { readSettings } from '../../settings.js';
import { buildTurnWaitInstructions, isClusterDirector, resolveNativeSubagents, CLAUDE_MODELS, isIsolatedAccessMode, type NativeSubagentPolicy } from '@arco/shared';
import { RESEARCHER_DOCTRINE, researchDirectorDoctrine } from '../../research/researchDoctrine.js';
import { availableHandoffSources, executeHandoffHistory, HANDOFF_HISTORY_TOOL, HANDOFF_HISTORY_CONTEXT } from '../../handoffHistoryTool.js';
import { mediaRetirementNotice } from './mediaRetirementNotice.js';
import { nativeMediaLimits } from './mediaLimits.js';
import { retainNewestMedia } from './mediaRetention.js';
import { PLAN_TOOL_NAMES, PLAN_TOOL_DEFINITIONS, executePlanTool } from '../../planTools.js';
import { fetchFileContent } from '../../fileFetch.js';
import { nativeAttachmentContent, nativeFileOutcome, restoreChatAttachments } from './fileContent.js';
import { admitImageResult, imageReceipts, toolResultText, type ImageReadResult, type ToolResultContent } from './imageRead.js';
import { shortTextRequestParams } from './modelParams.js';
import { nativeOAuthBaseUrl } from './apiEndpoint.js';
import { createHash } from 'node:crypto';
import { ensureProjectStateIgnore } from '../../projectStateIgnore.js';
import { replayEventsWithTs } from '../../workflowStore.js';
import { reportHistoryLoadFailure } from '../../providerConversation.js';
import { computerToolDefinitions, executeComputerTool } from '../../voice/toolDefinitions.js';
// Phase 7a — long-lived per-workflow Claude Native worker.
//
// Lifecycle: per workflow (cached in workersByWorkflow). Holds the
// messages array and SDK client across operator turns; the agent loop
// runs in Arco's process so the Phase 5 steer-drain hook fires
// between tool-result append and the next API round-trip.
//
// Cancel: AbortController.abort() on the SDK fetch + on the per-turn
// tool-execution chain. No subprocess to killProcessTree.

import { EventEmitter } from 'events';
import { promises as fs, readFileSync } from 'node:fs';
import { basename, join, extname } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import type { WorkerConfig, ServerMessage, SteerItem } from '@arco/shared';
import { supportsClaudeAdaptiveThinking, isClaudeModelAlias, enforcesPreservedThinking, supportsMidConversationSystemMessages, supportsMidConversationToolChanges } from '@arco/shared';
import { loadTokens, nativeCredentialBinding } from './auth.js';
import { ClaudeNativeAccountUnavailableError } from '../../providerAccounts.js';
import type { AuthRecoveryContext } from '@arco/shared';
import { ensureLiveTokens, forceRefreshTokens, markClaudeAuthProblem, ClaudeNativeNoAuthError } from './oauth.js';
import { resolveTrustStatus } from '../../projectTrust.js';
import { isShellToolName } from '@arco/shared';
import { shellToolName } from '../../commandShell.js';
import { discoverHooks, evaluateHooks, fireHooks, hookToolInput, readHookStdout, type BackgroundHookDone, type HookConfig, type HookEvent, type HookFireResult, type HookVerdict } from './hooks.js';
import { checkPartialReadFullWrite } from './pretoolGuards.js';
import { firstBlockingGuard, postToolSteps, runPostToolSteps } from './toolChecks.js';
import { evaluateGate, gateOutcome, gateSignature, type GateProposal } from './gateReview.js';
import { recordPendingGate, clearPendingGate, readGateStore, hasStandingApproval, addStandingApproval } from './gateStore.js';
import { getCachedModelCapabilities, getCatalog, resolveClaudeAliasFromCatalog } from './catalog.js';
import { filterToolResult } from './filterToolResult.js';
import { planTurnSpill, toolEvictEnabled, turnToolTokenBudget, type EvictableResult } from './toolResultEviction.js';
import { outputHash } from '../outputSignature.js';
import { resolveRateLimitWait, classifyRateLimit } from './rateLimit.js';
import { ToolLoopGuard, hashArgs, toolLoopGuardMode, describeToolLoop } from './toolLoopGuard.js';
import { filterToolDefsByPosture } from './toolPosture.js';
import { resolveFilterPack } from './filterConfigs/index.js';
import { outputStyleAddendum } from './outputStyle.js';
import { goalBlock } from '../goalBlock.js';
import { BLIND_CLUSTER_DOCTRINE } from '../../clusterAccessDoctrine.js';
import { getPeerToolDefinitions, isPeerTool, executePeerTool } from './peerTools.js';
import { registryToolDefs, parseRegistryToolName, isRegistryToolAllowed, isRegistryToolReadOnly } from './registryTools.js';
import { connectServer, type McpSession } from '../../mcp/client.js';
import { getSandboxToolDefinitions, isSandboxTool, executeSandboxTool } from './sandboxTools.js';
import { dropPendingServerCalls, endsWithServerResult, estimateRequestTokens, oversizedResultReceipt, promptTooLong, REQUEST_FIT_SHARE, type EstimateKind } from './requestFit.js';
import { buildMessagesFromReplayEvents, replayMessagesWithResumePolicy, compactSummarySeed, NativeReconstructionLimitError, type ClaudeResumeMessage } from './resumeSummary.js';
import { readMeta, setResolvedModelId } from '../../workflowMeta.js';
import { workflowDir, WFID_PATTERN } from '../../workflowMeta.js';
import { atomicWriteFile } from '../../atomicFile.js';
import { lspManager } from '../../lsp/client.js';
import { isClaudeServerToolDef, isServerToolResultType, pendingServerTools, pruneServerToolEvidenceAfterTurn, stripDanglingServerToolResults } from './retainedContext.js';
import { gzipSync } from 'node:zlib';
import {
  executeNativeToolResult,
  type NativeToolOutcome,
  getNativeToolDefinitions,
  MAX_TOOL_OUTPUT_BYTES,
  type NativeToolContext,
  type ShellRegistry,
  type Todo,
} from './tools.js';
// Phase P0 — leaf helpers extracted to keep this file under the 2000-line cap.
import {
  buildThinkingParams,
  chooseMaxTokens,
  lookupCtx,
  shouldSendInterleavedThinkingBeta,
} from './modelParams.js';
import {
  isRecord,
  buildChatWebTools,
  buildClaudeServerTools,
  webToolMaxUses,
  buildContextManagementEditsForRequest,
  shouldSendCompactBeta,
  summarizeCompactionIterations,
  shouldContinueNativeToolLoop,
  stripTrailingThinkingFromContent,
  orphanToolUseIds,
  fullListOrphanToolUseIds,
  repairImageBlock,
  type ToolUseBlock,
  type AnyContentBlock,
  type ClaudeNativeToolDef,
  type Role,
  type MessageParam,
} from './contentBlocks.js';
import {
  replayMessagesFromEvents,
  mergeUsage,
  applyUsageDelta,
  truncateOutput,
  planParserAdvisories,
  projectCompactSummaryMessages,
  compactSplit,
  projectKeptTail,
  projectKeptTailByTokens,
  sleepWithSignal,
  splitSummaryParts,
  estimateSummaryTokens,
  inTurnCompactedHistory,
  inTurnReplaySummary,
  inTurnContinueText,
  keptRequestText,
  keptRequestFits,
  KEPT_REQUEST_MAX_BYTES,
  type KeptRequest,
} from './workerHelpers.js';
import { billableRoundUsage, roundPromptTokens, type MeasurableRound, type RoundPromptMeasure } from './usageContext.js';
import { buildFoldDigest } from './foldDigest.js';
import { CLAUDE_CLI_USER_AGENT } from './wireFingerprint.js';
// docs/PROVIDERS.md - frozen-prefix helpers (pure; unit-tested).
import {
  BETA_MID_CONVERSATION_TOOL_CHANGES,
  BETA_SYSTEM_CLEAR_AT,
  BETA_THINKING_BINDING_CONTROLS,
  BETA_THINKING_DISPLAY_UPDATES,
  appendTextToLastUserMessage,
  buildPrefixUpdateMessage,
  buildToolChangeBlocks,
  buildTurnNoticeMessage,
  diffSystemBlocks,
  diffToolSets,
  isArcoSystemMessage,
  isPrefixFeatureRejection,
  isThinkingBindingError,
  markDeferred,
  popTrailingSystemMessages,
  removeArcoSystemMessages,
  renderSystemDelta,
  sortToolDefs,
  stripAllThinkingBlocks,
  summarizeInputTransformations,
  toolKey,
  toWireMessages,
  type SystemBlock,
  type ToolDefLike,
} from './appendOnlyPrefix.js';
import { resolveThinkingDisplay } from './modelParams.js';
import {
  SERVER_FOLD_BETA,
  activeToolKeysAfterServerFold,
  buildServerFoldRequest,
  chooseServerFoldCut,
  classifyServerFoldError,
  consumeServerFoldStream,
  countTurnStarts,
  demoteLeadingServerFoldBlock,
  hasLeadingServerFoldBlock,
  historyHasThresholdCompactionBlock,
  serverFoldMissingReason,
  serverFoldSeed,
  supportsServerFold,
  type ServerFoldFailureKind,
  type ServerFoldUsage,
} from './serverFold.js';

// Re-export the public helpers/types that previously lived in this file so
// external importers (index.ts, *.test.ts) keep their `from './worker.js'`
// paths working unchanged after the P0 carve-out.
export {
  shouldSendInterleavedThinkingBeta,
  buildContextManagementEditsForRequest,
  shouldSendCompactBeta,
  shouldContinueNativeToolLoop,
  stripTrailingThinkingFromContent,
  orphanToolUseIds,
  replayMessagesFromEvents,
};
export { adaptiveMaxTokensForModel, buildThinkingParams, chooseMaxTokens, lookupCtx } from './modelParams.js';
import { THINKING_ONLY_PLACEHOLDER } from './contentBlocks.js';
export { THINKING_ONLY_PLACEHOLDER };
export type { ToolUseBlock };

const FORCED_FIRST_BLOCK = "You are Claude Code, Anthropic's official CLI for Claude.";

// Operator-triggered in-place compaction (compactInPlace). The summarizer
// system rides behind FORCED_FIRST_BLOCK; the instruction is the trailing user
// message. Tuned to mirror Claude Code CLI's `/compact`: a dense continuation
// brief, not chatty prose. Bounded output so the summary itself stays small.
const COMPACT_SUMMARY_MAX_TOKENS = 8192;
// Room in a summary request for the system blocks, the summarizer prompt and
// the estimate's error margin.
const COMPACT_SUMMARY_REQUEST_OVERHEAD_TOKENS = 16_000;
// The user note after an in-turn compaction (see inTurnCompactedHistory).
const IN_TURN_COMPACT_NOTE = 'Note from Arco: the context was compacted automatically in the middle of this turn. The summary above replaces the earlier history. Continue the task you were doing; your latest tool calls and their results follow.';
// The note when the history was compacted before a new request instead.
const PRE_TURN_COMPACT_NOTE = 'Note from Arco: the earlier history no longer fit the context window with this request, so it was compacted automatically. The summary above replaces it.';
// Results smaller than this stay when a round has to shrink.
const RECEIPT_MIN_TOKENS = 500;
// How long dispose waits for hook and shell processes to end. A shell gets
// SIGTERM and, 2 s later, SIGKILL; the Windows tree kill lists the tree first
// (up to 5 s) and then runs taskkill.
const PROCESS_EXIT_WAIT_MS = 15_000;
// NATIVE_COMPACTION_PLAN Phase 2 — keep-last-N verbatim tail for compactInPlace.
// After summarizing the older prefix, the last few user/assistant messages are
// kept verbatim (projected to the clean resume shape) so the freshly-active
// working set survives the fold — the structural answer to "don't strip out the
// thing the model is working on." 6 ≈ the last ~3 user/assistant pairs, mirroring
// Ollama's keep-tail intent (ARCO_OLLAMA_COMPACT_KEEP_LAST default 10, but
// Native pairs carry more per message). Tunable via env for the smoke test and
// for operators who want a longer/shorter retained tail.
const COMPACT_KEEP_LAST_MESSAGES = (() => {
  const env = process.env.ARCO_CLAUDE_NATIVE_COMPACT_KEEP_LAST;
  if (env) {
    const n = parseInt(env, 10);
    if (Number.isFinite(n) && n >= 0 && n <= 100) return n;
  }
  return 6;
})();
const COMPACT_SUMMARIZER_SYSTEM = [
  'You are compacting the conversation above to free up context.',
  'Your summary will REPLACE the full transcript — afterwards you continue the',
  'work with only this summary as context, so it must be self-contained.',
].join(' ');
const COMPACT_SUMMARIZER_PROMPT = [
  'Summarize our entire conversation so far into a dense continuation brief that',
  'will replace the full history. Capture everything needed to keep working with',
  'no loss of momentum:',
  '',
  '- The user\'s goals and any explicit instructions, decisions, preferences,',
  '  constraints, or boundaries still in effect — preserve their exact wording',
  '  where that wording matters',
  '- Approaches considered, attempted, or set aside, and why',
  '- Key decisions made and the reasoning behind them',
  '- Current state: what is done, what is in progress, what comes next',
  '- Concrete details that are expensive to rediscover — file paths, function and',
  '  symbol names, commands, config values, IDs, error messages',
  '- Open questions, blockers, or things to verify',
  '',
  'Write it as a brief to your future self. Output ONLY the summary — no preamble,',
  'no sign-off, no "here is the summary".',
].join('\n');
// Hard cap on assistant tool-loop iterations within a single operator turn.
// CLI is unbounded; we keep a ceiling purely as a runaway-loop safety net so
// a stuck model can't burn tokens indefinitely on a multi-tab Arco. 1000 is
// well above any real workload (sweeping refactors top out in the low
// hundreds) but catches pathological loops within a few minutes. Override via
// ARCO_CLAUDE_NATIVE_MAX_TOOL_TURNS up to 10000.
const MAX_TOOL_TURNS = (() => {
  const env = process.env.ARCO_CLAUDE_NATIVE_MAX_TOOL_TURNS;
  if (env) {
    const n = parseInt(env, 10);
    if (Number.isFinite(n) && n > 0 && n <= 10000) return n;
  }
  return 1000;
})();
const MAX_RETRY_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [15_000, 30_000, 60_000];
const AUTH_FAILURE_LOUD_THRESHOLD = 3;

// Opus-5 plan Phase 3 — Anthropic's structured refusal detail. Present on the
// response only when stop_reason === 'refusal', and even then can be null;
// `explanation` is not guaranteed. Never regex-detect refusals from text —
// stop_reason is the structured ground truth (CLAUDE.md § Non-goals).
interface StopDetails {
  type?: string;
  category?: string | null;
  explanation?: string | null;
}

interface WorkerOpts {
  workflowId: string;
  config: WorkerConfig;
  // Phase 7b — set true on a Task-spawned child to remove `Task` from its
  // tool registry (depth-1 cap). Default false.
  taskDisabled?: boolean;
}

// Phase 7b — Task tool spawns a child workflow whose final reply lands as
// the Task tool result. The worker delegates the actual spawn / lifecycle
// management to a server-level handler (registered via setTaskHandler) so
// the worker stays free of WorkflowState / WS knowledge.
export interface TaskSpawnArgs {
  parentWorkflowId: string;
  taskId?: string;
  turnSignal?: AbortSignal;
  // A background child (run_in_background) ends with this signal instead of
  // turnSignal: the parent tab's STOP, close or dispose.
  lifetimeSignal?: AbortSignal;
  signal?: AbortSignal;
  policy?: NativeSubagentPolicy;
  onQueued?: (model: string) => void;
  onModel?: (model: string) => void;
  onStarted?: () => void;
  description: string;
  prompt: string;
  subagentType?: string;
  model?: string;
}
export interface TaskSpawnHandle {
  model?: string;
  taskId: string;
  childWorkflowId: string;
  // Resolves with the child's final assistant text when the child settles.
  // Rejects with AbortError when cancelled.
  finalText: Promise<string>;
  // Read the child's accumulated text (cap 64 KB tail). settled flag tells
  // TaskOutput whether to label `[in-flight]` or `[settled]`.
  read: () => { output: string; settled: boolean };
  cancel: () => void;
}
export type TaskSpawnHandler = (args: TaskSpawnArgs) => Promise<TaskSpawnHandle>;

// Phase 7b — plan-mode broadcast hook. Server wires this to plan_set /
// plan_exited workflow-scoped broadcasts (and creates / attaches a real
// plan file under .arco/plans/ so the PLAN tab renders the body).
export interface PlanBroadcast {
  set: (plan: string) => Promise<void>;
  exited: (summary: string | undefined) => Promise<void>;
}

interface PendingQuestion {
  id: string;
  // R1 (docs/REMOTE_MANAGEMENT.md) - the question text + options are
  // kept on the park so the remote console can render the decision without
  // parsing the [ASK:…] system_notice back out of events.jsonl.
  text: string;
  options?: string[];
  validate?: (reply: string) => boolean;
  resolve: (reply: string) => void;
  reject: (err: Error) => void;
}

// DEBAG (docs/PROVIDERS.md) - a parked review gate awaiting an operator
// decision. Keyed by the tool_use id. Mirrors PendingQuestion's resolve/reject
// shape; the resolve carries the decision and (sub-phase 3) the edited args.
interface PendingGate {
  gateId: string;
  toolName: string;
  // R1 — decision context carried on the live park for the remote console
  // (mirrors the gate_required broadcast; argsPreview is bounded, not the
  // full proposedArgs — those stay desktop-only).
  category: string;
  reason: string;
  argsPreview: string;
  resolve: (r: { decision: 'approve' | 'reject'; finalArgs?: Record<string, unknown>; remember?: boolean }) => void;
  reject: (err: Error) => void;
}

// Claude Code ends the turn after Stop hooks keep the model working this many
// times in a row (the count resets when the model calls a tool).
function stopHookBlockCap(): number {
  const n = Number(process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP);
  return Number.isInteger(n) && n > 0 ? n : 8;
}

export class ClaudeNativeWorker extends EventEmitter {
  private handoffHistoryAvailable = false;

  private async refreshHandoffHistory(): Promise<void> {
    this.handoffHistoryAvailable = this.config.interactionMode !== 'chat'
      && this.config.clusterAccessMode !== 'blind' && !isIsolatedAccessMode(this.config.clusterAccessMode)
      && (await availableHandoffSources(this.workflowId).catch(() => [])).length > 0;
  }

  readonly workflowId: string;
  private config: WorkerConfig;
  private client: Anthropic | null = null;
  private compactAbort?: AbortController;
  private compactCancelEpoch = 0;
  private compactOperationEpoch?: number;
  private compactInProgress = false;
  // In-turn auto-compaction: `fired` is set when one runs and cleared once a
  // request's prompt is below the threshold again, so a compaction that did not
  // bring usage down is not repeated (one warning instead of a loop).
  private inTurnCompact = { fired: false, warned: false };
  // The Anthropic SDK pins the OAuth token at construction time. When the
  // operator runs RE-LOGIN against a long-lived tab, new tokens land on
  // disk but the cached client still holds the stale token, so every
  // subsequent API call 401s. Tracking the obtainedAt of the tokens used
  // to build the current client lets ensureStarted() detect a mismatch
  // against on-disk tokens and rebuild the client transparently.
  private authRecovery: AuthRecoveryContext = { transport: 'native', binding: nativeCredentialBinding() };
  private clientTokenObtainedAt: number | null = null;
  private clientBinding: AuthRecoveryContext['binding'];
  private messages: MessageParam[] = [];
  private heldSteerNotices = new WeakSet<object>();
  private hooks: HookConfig = { byEvent: {} };
  // Set once discoverTrustedHooks has run (ensureStarted, or a FOLD before any turn).
  private hooksLoaded = false;
  // Notification hooks: permission_prompt after a parked approval has waited,
  // idle_prompt after a finished turn with nothing sent since (Claude Code's timings).
  notifyDelays = { permissionMs: 6_000, idleMs: 60_000 };
  private idleNotifyTimer: NodeJS.Timeout | null = null;
  // Reasons already shown for hooks that did not run (one notice per reason).
  private hooksNotRunReported = new Set<string>();
  // Background hooks (async / asyncRewake) live as long as the worker.
  private hookLifetime = new AbortController();
  // Hook processes still running or being ended (hooks.ts RunOpts.running).
  private runningHooks = new Set<Promise<void>>();
  // Hook output for the model's next request: async hook context, and an
  // asyncRewake report when it arrived during a turn (`wake`).
  private pendingHookContext: Array<{ text: string; wake: boolean }> = [];
  private turnRunning = false;
  // A Task child's first turn ends with SubagentStop instead of Stop.
  private subagentTurnPending = false;
  // Set by a hook's continue:false; the turn ends after the current round.
  private hookStopRequested: string | null = null;
  private hookWakeHandler: ((text: string) => void) | null = null;
  private replayed = false;
  private todos: Todo[] = [];
  // H54 — cache-stable workspace facts block (detected verify/build/test cmds +
  // git branch). Probed ONCE per cwd in ensureStarted and cached; included in
  // every buildSystemBlocks. No per-turn volatility ⇒ no prompt-cache break.
  private projectFactsBlock: string | null = null;
  private projectFacts: import('./workspaceFacts.js').ProjectFacts | null = null;
  private factsProbedForCwd: string | null = null;
  private authFailureCount = 0;
  // A1 (docs/REMOTE_MANAGEMENT.md) - one forced token refresh per
  // turn on a 401. Anthropic revokes access tokens ahead of local expiresAt,
  // so the first 401 tries the refresh chain before surfacing [AUTH:claude];
  // the flag stops a dead chain from looping refresh attempts.
  private forcedAuthRefreshThisTurn = false;
  // Anthropic echoes the served model on every response. Re-emit init
  // with this once per worker so the chat header upgrades from the
  // requested ID to the canonical one served. Subsequent turns suppressed.
  private echoedModelEmitted: string | null = null;
  // Opus-5 plan Phase 2 — the concrete model Anthropic served, used for
  // CAPABILITY lookups only (thinking params, max_tokens, ctx window, catalog
  // ctx-management gating). The REQUEST body keeps config.model so an alias
  // tab stays auto-tracking. `servedModelFor` pins the resolution to the
  // config.model it was observed under, so a live model swap in CONFIG
  // can't be overridden by a stale resolution — capModel() falls back to
  // config.model until the next echo re-resolves.
  // Last broadcast `thinking_dropped_by_api` detail — dedupes the sticky
  // per-request notice (see message_start). Null = no drop last round.
  private lastThinkingDropKey: string | null = null;
  private servedModel: string | null = null;
  private servedModelFor: string | null = null;
  // One catalog warm attempt per worker for alias tabs (see ensureStarted).
  private catalogWarmAttempted = false;
  // Context-management capability lookup is synchronous at request-build time
  // so beta headers and body fields cannot diverge. Warm the catalog right
  // before messages.create; force-refresh at most once per unknown model per
  // worker so a cold/stale cache does not silently disable Claude-Code parity.
  private forcedCatalogRefreshModels = new Set<string>();

  // Per-turn state.
  private inFlight: AbortController | null = null;
  private tokenCountAbort: AbortController | null = null;
  // Text streamed by the CURRENT streamOneRound attempt. A mid-stream
  // overload retry re-generates the whole round, so this partial is retracted
  // (`text_discard`) — otherwise the adapter's _output persisted it followed
  // by the full retry (duplicated text in primary_text).
  private attemptStreamedChars = 0;
  // Whether the model wrote anything in the current attempt, text or not.
  // Results of web calls it made earlier arrive first and do not count.
  private attemptProducedOutput = false;
  // Whether the current attempt used web or code tools the provider runs.
  private attemptUsedServerTools = false;
  // One smaller resend per turn after the provider rejects a request as too long.
  private resentAfterRejection = false;
  // Per-turn cancel latch. cancel() only aborts inFlight/toolAbort, which are
  // null while ensureStarted() / MCP reconcile / UserPromptSubmit run; the
  // first streamOneRound then made a fresh, un-aborted controller, so a turn
  // cancelled during startup still ran (spent tokens, could edit files).
  private cancelRequested = false;
  private urlReadsThisTurn = 0;
  private fetchUrlContent = fetchFileContent;
  private toolAbort: AbortController | null = null;
  private shells: ShellRegistry = {
    byId: new Map(),
    mintId: () => `sh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
  };
  private readSet = new Set<string>();
  // H62 — paths Read with offset/limit this turn (partial reads). A later
  // full-file Write to one warns. Reset per turn alongside readSet.
  private partialReadSet = new Set<string>();
  // H9 — per-turn in-turn tool-loop guard. Reset at the top of runTurn; fed
  // after every dispatched tool call.
  private toolLoopGuard = new ToolLoopGuard();
  private planMode = false;
  // docs/PROVIDERS.md - frozen request prefix. Captured on the
  // worker's first messages.create and only ever EXTENDED afterwards; every
  // later change to what buildSystemBlocks()/buildToolDefs() would produce is
  // delivered as an appended `role: 'system'` message instead. `undefined`
  // = not frozen yet (fresh worker, or reset by Fold / Compact / replay).
  private frozenSystem: SystemBlock[] | undefined;
  private frozenTools: ToolDefLike[] | undefined;
  // The system-block set the model has been TOLD about (frozen + every delta
  // already appended). Diffs run against this, not frozenSystem — otherwise a
  // retried request (529 → backoff → same round) would append the same delta
  // twice. Reset together with the freeze.
  private deliveredSystem: SystemBlock[] | undefined;
  // Keys (appendOnlyPrefix.toolKey) currently VISIBLE to the model. The wire
  // array can hold more: deferred declarations not yet surfaced, and tools a
  // tool_removal hid.
  private activeToolKeys = new Set<string>();
  // Count of leading messages the API has already accepted verbatim. Pre-
  // request scrubs (empty blocks, trailing thinking) only walk the tail past
  // this index — anything before it was validated by a successful request and
  // rewriting it would be a prefix edit.
  private sentThrough = 0;
  // Set when Anthropic rejected one of the append-only wire features (org not
  // allowlisted for a beta, model turned out not to support role:'system').
  // Falls back to rebuild-per-request for the rest of the worker's life.
  private prefixThawed = false;
  // One-shot guard for the binding-400 strip-and-retry recovery.
  private bindingStripUsed = false;
  // Phase 7b — Task-disabled flag for child workers (depth-1 cap). Set
  // when constructing the child via WorkerOpts.taskDisabled.
  private taskDisabled = false;
  // External hook for broadcasting todo changes (worker → workflow events).
  // Set on construction and never mutated.
  private todosBroadcast: (todos: Todo[]) => void = () => { /* no-op */ };
  // Phase 7b hooks. Wired by ClaudeNativeProvider after construction.
  private planBroadcast: PlanBroadcast | null = null;
  private taskHandler: TaskSpawnHandler | null = null;
  private taskTurn = new AbortController();
  private taskStartsThisTurn = 0;
  private approvedTaskModels = new Map<string, { model?: string; input: string }>();
  private taskBatchRefusal = 'Task not started: the operator denied the batch.';
  private taskPolicy = resolveNativeSubagents();
  private taskRequests = new Map<string, AbortController>();
  // docs/PROVIDERS.md "Background sub-agents": children started with
  // run_in_background belong to the tab. Only STOP, the row's CANCEL and
  // closing the tab end them; their results reach the parent as one notice.
  private backgroundLife = new AbortController();
  private backgroundTaskIds = new Set<string>();
  private backgroundNotices: string[] = [];
  private backgroundNoticeTimer: NodeJS.Timeout | null = null;
  private taskNoticeHandler: ((text: string) => void) | null = null;
  private backgroundNoticeGatherMs = 2000;
  // docs/PROVIDERS.md - generic workflow-scoped event sink for
  // hook_rewrote_input / tool_gate_triggered / ctx_action. Wired by
  // ClaudeNativeProvider; no-op when absent (e.g. tests).
  private workflowEventBroadcast: (msg: ServerMessage) => void = () => { /* no-op */ };
  // Cluster-scoped event broadcaster. Wired by ClaudeNativeProvider when
  // the worker belongs to a cluster (config.clusterId set). Used only by
  // the `cluster_plan_tick` peer tool today; defaults to a no-op for non-
  // cluster workers so the tool falls back to the workflow-scoped sink.
  private clusterEventBroadcast: (msg: ServerMessage) => void = () => { /* no-op */ };
  // docs/PROVIDERS.md - running count of tool calls since the
  // last threshold emission. Increments per dispatched tool; resets when
  // the threshold is crossed (so the next emission fires after the
  // configured interval, not on every tool call past the first threshold).
  // Phase D §8b: also forwarded on every `tool_use` event so the composer
  // chip can read the worker-authoritative value instead of recounting
  // events. Worker rebuild (handoff_complete → disposeProviderResources)
  // is the implicit reset on the handoff path.
  private toolCallCountSinceCompact = 0;
  // docs/PROVIDERS.md - paths edited this turn. Reset at the
  // top of `runTurn` so each operator turn re-opens the fact-force gate.
  // `checkFactForceFirstEdit` populates this set during dispatch.
  private filesEditedThisTurn = new Set<string>();
  // docs/PROVIDERS.md - per-turn id used as the gzipped raw-tools
  // artifact filename prefix (`<turnId>-<toolUseId>.txt.gz`). Set at the
  // top of `runTurn`; falls back to 0 for any (defensive) dispatch outside
  // a turn so the filename stays well-formed.
  private currentTurnId = 0;
  // Pending AskUserQuestion. Only one open question per worker at a time;
  // a second AskUserQuestion call returns an [error] tool result without
  // displacing the existing wait.
  private pendingQuestion: PendingQuestion | null = null;
  // DEBAG (docs/PROVIDERS.md) - parked review gates by tool_use id. Multiple
  // can coexist in principle, but sequential tool dispatch means only one is
  // ever parked at a time (the for-loop suspends on the await). The durable
  // record in events.jsonl is the source of truth; this Map is the live handle.
  private pendingGates: Map<string, PendingGate> = new Map();
  // Active Task children. Map entry dropped on dispose; on parent cancel,
  // each child's cancel() runs.
  private tasksByTaskId = new Map<string, TaskSpawnHandle>();
  // Task children whose card has not received a final status yet. cancel()
  // reports them synchronously: a status emitted later, when the child's
  // promise rejects, would arrive after the operator's STOP has revoked the
  // turn and never reach a browser.
  private unsettledTasks = new Map<string, { toolUseId: string; startedAt: number }>();
  // docs/ARCHITECTURE.md (E1-Native) - open MCP sessions for this worker's
  // operator-allowed registry servers, keyed by `ResolvedMcpServer.key`
  // (`reg-<id8>`). Opened lazily and reconciled at turn start
  // (reconcileMcpSessions): open newly-allowed servers, close newly-removed.
  // Sessions persist across turns (caching is fine; correctness over micro-opt)
  // and MUST be closed on dispose — a leaked stdio child outlives the worker
  // otherwise (load-bearing, docs/GOTCHAS.md § Claude Native transport).
  private mcpSessions = new Map<string, McpSession>();
  private mcpDefinitions = new Map<string, string>();

  constructor(opts: WorkerOpts) {
    super();
    this.workflowId = opts.workflowId;
    this.config = opts.config;
    this.taskDisabled = opts.taskDisabled === true;
    this.subagentTurnPending = this.taskDisabled;
  }

  setTodosBroadcast(fn: (todos: Todo[]) => void): void {
    this.todosBroadcast = fn;
  }

  setPlanBroadcast(fn: PlanBroadcast): void {
    this.planBroadcast = fn;
  }

  setTaskHandler(fn: TaskSpawnHandler): void {
    this.taskHandler = fn;
  }

  // Delivers finished background sub-agents to the parent: a steer while a
  // turn runs, otherwise one automatic turn (server/src/index.ts).
  setTaskNoticeHandler(fn: (text: string) => void): void {
    this.taskNoticeHandler = fn;
  }

  // Starts a turn for an asyncRewake hook that exits 2 while the tab is idle.
  setHookWakeHandler(fn: (text: string) => void): void {
    this.hookWakeHandler = fn;
  }

  setWorkflowEventBroadcast(fn: (msg: ServerMessage) => void): void {
    this.workflowEventBroadcast = fn;
  }

  setClusterEventBroadcast(fn: (msg: ServerMessage) => void): void {
    this.clusterEventBroadcast = fn;
  }

  // docs/PROVIDERS.md - gzip a tool's pre-filter raw output to
  // `<cwd>/.arco/workflows/<wfId>/artifacts/raw-tools/<turnId>-<toolUseId>.txt.gz`
  // so the operator can recover what the model didn't see. Returns the
  // workspace-relative path (suitable for the `tool_filtered.rawArtifactPath`
  // wire field). Mkdir-recursive so first-call-of-the-workflow doesn't ENOENT.
  // `plain` writes the text uncompressed, for a file the model reads itself.
  // Incognito saves nothing and gets no path.
  private async persistRawArtifact(toolUseId: string, raw: string, plain = false): Promise<string | undefined> {
    if (this.config.incognito) return undefined;
    const cwd = this.config.persistenceCwd ?? this.config.cwd ?? process.cwd();
    ensureProjectStateIgnore(cwd);
    const dir = join(cwd, '.arco', 'workflows', this.workflowId, 'artifacts', 'raw-tools');
    await fs.mkdir(dir, { recursive: true });
    const turnId = this.currentTurnId.toString(36);
    const safeToolUseId = toolUseId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    const filename = `${turnId}-${safeToolUseId}.txt${plain ? '' : '.gz'}`;
    const absPath = join(dir, filename);
    await fs.writeFile(absPath, plain ? raw : gzipSync(Buffer.from(raw, 'utf8')));
    return `.arco/workflows/${this.workflowId}/artifacts/raw-tools/${filename}`;
  }

  // §2.2 — per-turn aggregate tool-result eviction. Operator-armed (off by
  // default) because, like the disabled clear_tool_uses beta, it can spill a
  // result the model still needs on the next round — so it only runs when
  // ARCO_TOOL_EVICT is set. Mutates the just-gathered `toolResults` batch in
  // place: the planner picks the largest results to replace with a semantic
  // 1-liner (largest-first) until the batch is back under the turn budget; raw
  // output is gzipped to artifacts/raw-tools/ and a tool_evicted event carries
  // the byte deltas + artifact path. Cache-safe: this batch hasn't been sent
  // yet, so no cache breakpoint exists over it. The §2.1 Fold reuses the same
  // toolResultEviction module for the cross-turn tail eviction.
  private async maybeSpillTurnResults(
    contentBlocks: AnyContentBlock[],
    toolResults: Array<{ type: 'tool_result'; tool_use_id: string; content: ToolResultContent; is_error?: boolean }>,
  ): Promise<void> {
    if (!toolEvictEnabled()) return;
    if (toolResults.length === 0) return;
    // Pair each result with its tool_use (name + input) for the 1-liner.
    const meta = new Map<string, { name: string; input: string }>();
    for (const b of contentBlocks) {
      if ((b as { type?: string }).type !== 'tool_use') continue;
      const tu = b as unknown as { id: string; name: string; input: unknown };
      let input = '';
      try { input = JSON.stringify(tu.input ?? {}); } catch { input = ''; }
      meta.set(tu.id, { name: tu.name, input });
    }
    const items: EvictableResult[] = toolResults.map((tr) => ({
      toolUseId: tr.tool_use_id,
      toolName: meta.get(tr.tool_use_id)?.name ?? '',
      inputJson: meta.get(tr.tool_use_id)?.input,
      content: tr.content,
      isError: tr.is_error,
    }));
    const plan = planTurnSpill(items, turnToolTokenBudget());
    if (plan.spill.length === 0) return;
    const byId = new Map(toolResults.map((tr) => [tr.tool_use_id, tr]));
    for (const d of plan.spill) {
      const tr = byId.get(d.toolUseId);
      if (!tr) continue;
      const originalBytes = Buffer.byteLength(typeof tr.content === 'string' ? tr.content : JSON.stringify(tr.content), 'utf8');
      let rawArtifactPath: string | undefined;
      try {
        rawArtifactPath = await this.persistRawArtifact(d.toolUseId, typeof tr.content === 'string' ? tr.content : JSON.stringify(tr.content));
      } catch (err) {
        console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] tool-evict raw artifact write failed:`, err);
      }
      tr.content = d.summary;
      this.workflowEventBroadcast({
        type: 'tool_evicted',
        workflowId: this.workflowId,
        toolUseId: d.toolUseId,
        toolName: meta.get(d.toolUseId)?.name ?? '',
        originalBytes,
        filteredBytes: Buffer.byteLength(d.summary, 'utf8'),
        ...(rawArtifactPath ? { rawArtifactPath } : {}),
      });
    }
    console.log(
      `[claude-native:${this.workflowId.slice(0, 8)}] tool-evict: spilled ${plan.spill.length}/${toolResults.length} ` +
      `result(s), ~${plan.savedTokens} tokens reclaimed (budget ${turnToolTokenBudget()})`,
    );
  }

  private emitToolActivity(
    block: ToolUseBlock,
    input: unknown,
    status: 'started' | 'completed' | 'failed',
    output?: string,
    mediaReceipt?: string,
  ): void {
    const payload: {
      id: string;
      name: string;
      input: string;
      status: 'started' | 'completed' | 'failed';
      provider: 'claude';
      output?: string;
      mediaReceipt?: string;
      outputHash?: string;
    } = {
      id: block.id,
      name: block.name,
      input: typeof input === 'string' ? input : JSON.stringify(input ?? {}),
      status,
      provider: 'claude',
    };
    if (output) {
      payload.output = output.length > 4096
        ? `${output.slice(0, 4096)}\n\n[activity preview truncated]`
        : output;
      // Watchdog instrumentation — hash the FULL output (not the truncated
      // preview) so error-persistence detection compares the whole result.
      payload.outputHash = outputHash(output);
    }
    if (mediaReceipt) payload.mediaReceipt = mediaReceipt;
    this.emit('tool_use', payload);
  }

  // H9 — feed one just-dispatched tool call to the in-turn loop guard. Emits a
  // tool_loop_warning event + a system_notice on the FIRST trip for a given
  // (tool, argsHash) this turn. Returns true only when the operator has armed
  // hard-stop (ARCO_TOOL_LOOP_GUARD=stop) and the turn's tool loop should be
  // aborted. Default ('warn') always returns false — visible, non-blocking.
  private checkToolLoop(block: ToolUseBlock, result: { text: string; isError: boolean }): boolean {
    const mode = toolLoopGuardMode();
    if (mode === 'off') return false;
    const v = this.toolLoopGuard.record(block.name, hashArgs(block.input), outputHash(result.text));
    if (!v.firstTrip || v.signal === 'none') return false;
    const stop = mode === 'stop';
    this.workflowEventBroadcast({
      type: 'tool_loop_warning',
      workflowId: this.workflowId,
      toolUseId: block.id,
      toolName: v.toolName,
      argsHash: v.argsHash,
      signal: v.signal,
      repeatCount: v.repeatCount,
      sameOutputCount: v.sameOutputCount,
      mode: stop ? 'stop' : 'warn',
    });
    this.emit('system_notice', describeToolLoop(v, mode));
    return stop;
  }

  // R1 (docs/REMOTE_MANAGEMENT.md) - read-only snapshot of parked
  // interactions for the hub link's workflow summary. Never exposes resolve
  // handles; args stay a bounded preview. Live-worker view only — a gate
  // orphaned by a server restart lives in the sidecar (gateStore), not here,
  // and is resolvable via the gate_reply orphan path, just not listed.
  getPendingInteractions(): {
    question: { questionId: string; text: string } | null;
    gates: Array<{ gateId: string; toolName: string; category: string; reason: string; argsPreview: string }>;
  } {
    const q = this.pendingQuestion;
    return {
      question: q
        ? {
            questionId: q.id,
            text: q.options?.length ? `${q.text}\nOptions: ${q.options.join(' | ')}` : q.text,
          }
        : null,
      gates: [...this.pendingGates.values()].map((g) => ({
        gateId: g.gateId,
        toolName: g.toolName,
        category: g.category,
        reason: g.reason,
        argsPreview: g.argsPreview,
      })),
    };
  }

  // Server's WS handler routes ask_user_question_reply here.
  resolveQuestion(questionId: string, reply: string): boolean {
    const pending = this.pendingQuestion;
    if (!pending || pending.id !== questionId || (pending.validate && !pending.validate(reply))) return false;
    this.pendingQuestion = null;
    pending.resolve(reply);
    try { this.workflowEventBroadcast({ type: 'claude_native_question_settled', workflowId: this.workflowId, questionId, ...(pending.validate ? { answer: reply } : {}) }); } catch { /* status must not interrupt answer delivery */ }
    return true;
  }

  settlePendingQuestion(reason = 'turn ended'): void {
    const pending = this.pendingQuestion;
    if (!pending) return;
    this.pendingQuestion = null;
    pending.reject(new Error(`AbortError: ${reason}`));
    try { this.workflowEventBroadcast({ type: 'claude_native_question_settled', workflowId: this.workflowId, questionId: pending.id, ...(pending.validate ? { answer: 'cancelled' } : {}) }); } catch { /* status must not interrupt cancellation */ }
  }

  // DEBAG (docs/PROVIDERS.md) - server's WS handler routes gate_reply here.
  // Returns false if no matching gate is parked (stale / already-resolved
  // reply), so the caller can log a drop instead of silently succeeding.
  resolveGate(
    gateId: string,
    decision: 'approve' | 'reject',
    finalArgs?: Record<string, unknown>,
    remember?: boolean,
  ): boolean {
    const pending = this.pendingGates.get(gateId);
    if (!pending) return false;
    this.pendingGates.delete(gateId);
    pending.resolve({ decision, finalArgs, remember });
    return true;
  }

  // DEBAG sub-phase 5 — broadcast the current standing-approval set so the
  // CONFIG REVIEW SAFE-MODE list can render it with revoke controls.
  private async broadcastStandingApprovals(cwd: string): Promise<void> {
    const store = await readGateStore(cwd, this.workflowId).catch(() => null);
    this.workflowEventBroadcast({
      type: 'gate_standing',
      workflowId: this.workflowId,
      approvals: (store?.standing ?? []).map((s) => ({
        signature: s.signature,
        toolName: s.toolName,
        approvedAt: s.approvedAt,
        sample: s.sample,
      })),
    });
  }

  updateConfig(next: WorkerConfig): void {
    // Refresh per-turn-variable fields. Stable identity (cwd, model)
    // shouldn't change without a worker tear-down, but
    // appendSystemPrompt rotates per turn (skills manifest, transcript)
    // and effort/model can be live-edited.
    if (this.config.providerAccountRef !== next.providerAccountRef) {
      this.catalogWarmAttempted = false;
      this.authFailureCount = 0;
    }
    this.config = next;
    this.taskDisabled = this.taskDisabled || next.claudeNativeTaskDisabled === true;
  }

  // Pre-seed the conversation history before the first runTurn fires.
  // Used by exportContext.ts (Spawn original-worker) to hydrate a fresh
  // child worker with the parent workflow's messages so the reflection
  // turn carries full context. Marks `replayed=true` so ensureStarted
  // doesn't overwrite the seed by reading the child's own (empty) events.
  seedMessages(messages: MessageParam[]): void {
    if (this.replayed) return;
    this.messages = messages.map((m) => ({ ...m }));
    this.resetPrefixFreeze('seed');
    this.replayed = true;
  }

  // ARCO_TEST-only seam for scripts/smoke/native-auto-compact.ts. Force-seeds
  // the in-memory history (even on an already-replayed worker) and marks the
  // worker started so compactInPlace doesn't try to spin up a real Anthropic
  // client. Combined with ARCO_TEST_COMPACT_CANNED_SUMMARY (read in
  // generateCompactSummary), this lets the smoke exercise the REAL auto-compact
  // trigger + keep-tail + native_compacted emission with zero API spend. Throws
  // outside ARCO_TEST so it can never be reached in production.
  __debugSeedForCompactProbe(messages: MessageParam[]): void {
    if (process.env.ARCO_TEST !== '1') {
      throw new Error('__debugSeedForCompactProbe is ARCO_TEST-only');
    }
    this.messages = messages.map((m) => ({ ...m }));
    this.resetPrefixFreeze('seed');
    this.replayed = true;
    this.compactProbeMode = true;
    // Mark "started" so compactInPlace's ensureStarted no-ops against a probe
    // client. The canned-summary path means the client is never actually used.
    if (!this.client) {
      this.client = { messages: { create: async () => { throw new Error('probe client must not call the API'); } } } as unknown as Anthropic;
      this.clientTokenObtainedAt = -1;
    }
  }
  // Set by __debugSeedForCompactProbe; makes ensureStarted/generateCompactSummary
  // short-circuit so the smoke never touches OAuth or the Anthropic API.
  private compactProbeMode = false;

  // Operator-triggered in-place compaction — the in-Arco equivalent of
  // `/compact` in Claude Code CLI. Runs ONE summarization round against the
  // worker's own in-memory history, then REPLACES `messages[]` with a compact
  // summary seed and emits a persisted `native_compacted` marker so the
  // compaction survives restart (replay re-seeds the summary; see
  // resumeSummary.ts). Far cheaper than a handoff: same worker, same tab, no
  // portable doc, no fresh-worker spawn, no transcript re-render — one focused
  // round-trip instead of a full reflection turn plus a Write.
  //
  // Idle-only (the WS handler gates on !wf.busy). Operator-initiated and
  // context-REPLACING (not an autonomous in-loop second summarizer), so it sits
  // in the same eligibility class as Handoff under the four-question test.
  async compactInPlace(stillOwner?: () => boolean): Promise<{ ok: boolean; error?: string; foldedTurns?: number }> {
    if (this.compactInProgress) return { ok: false, error: 'a compaction is already running' };
    this.compactInProgress = true;
    this.compactOperationEpoch = this.compactCancelEpoch;
    try { return await this.compactInPlaceLocked(stillOwner); }
    finally { this.compactInProgress = false; this.compactOperationEpoch = undefined; }
  }

  private async compactInPlaceLocked(stillOwner?: () => boolean): Promise<{ ok: boolean; error?: string; foldedTurns?: number }> {
    try {
      await this.ensureStarted();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (!this.client) return { ok: false, error: 'worker not started' };
    if (stillOwner && !stillOwner()) return { ok: false, error: 'compaction cancelled before it began' };
    if (this.inFlight && !this.inFlight.signal.aborted) {
      return { ok: false, error: 'a turn is in flight — wait for it to finish' };
    }
    // Count operator turns currently in history (a rough "folded N turns" for
    // the notice). Each user message is one turn boundary.
    if (this.messages.length === 0) {
      return { ok: false, error: 'nothing to compact yet' };
    }
    // Prepare against a private copy. A failed or cancelled summary must not
    // prune, demote or scrub the live history that a later turn will use.
    const originalMessages = this.messages;
    let foldedTurns: number;
    let pruned: { droppedAssistantMessages: number; droppedIds: string[] };
    let prefix: MessageParam[];
    let tailForSeed: ReturnType<typeof projectKeptTail>;
    try {
      this.messages = structuredClone(originalMessages);
      demoteLeadingServerFoldBlock(this.messages, (t) => compactSummarySeed(t) as MessageParam[]);
      foldedTurns = this.messages.filter((m) => m.role === 'user').length;
      pruned = this.pruneOrphanToolUse();
      this.scrubEmptyTextContent();
      this.stripTrailingThinkingBlocks();
      const keptTail = this.boundedKeptTail();
      const split = compactSplit(this.messages, keptTail);
      prefix = projectCompactSummaryMessages(split.summarize) as MessageParam[];
      tailForSeed = split.tail;
    } finally {
      this.messages = originalMessages;
    }
    // NATIVE_COMPACTION_PLAN Phase 3 — fire the pre-compaction marker BEFORE the
    // slow summarization round so the client can flip its "Compacting…" takeover
    // immediately. Fires once here for BOTH the manual COMPACT button and the
    // Phase 2 between-turn auto path (both reach this method). Persisted to
    // events.jsonl; the paired native_compacted (success) or the caller's
    // failure system_notice clears the takeover so it can't get stuck on.
    this.workflowEventBroadcast({
      type: 'native_compacting',
      workflowId: this.workflowId,
      foldedTurns,
    });
    let summary: string;
    try {
      summary = await this.summarizeInParts(prefix);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (!summary.trim()) return { ok: false, error: 'summary came back empty' };
    if (stillOwner && !stillOwner()) return { ok: false, error: 'compaction cancelled before history replacement' };
    this.inTurnCompact = { fired: false, warned: false };
    if (pruned.droppedAssistantMessages > 0) {
      this.workflowEventBroadcast({ type: 'ctx_action', workflowId: this.workflowId, action: 'prune_orphan_tool_use', trigger: 'recovery', detail: `dropped ${pruned.droppedAssistantMessages} orphan assistant message(s) before compact; unpaired tool_use ids: ${pruned.droppedIds.join(', ')}` });
    }
    // Replace history with the summary seed + kept tail (same shape + same helper
    // resume uses, so a replayed worker lands byte-identical) and reset the
    // auto-compact tool counter — the slate is clean.
    this.messages = compactSummarySeed(summary, tailForSeed) as MessageParam[];
    this.resetPrefixFreeze('compact');
    this.toolCallCountSinceCompact = 0;
    this.readSet.clear();
    this.partialReadSet.clear();
    // Persist the marker (load-bearing for replay) + reset the composer's
    // tool-count chip. `keptTail` rides the event so replay re-appends the SAME
    // verbatim tail via compactSummarySeed.
    this.workflowEventBroadcast({
      type: 'native_compacted',
      workflowId: this.workflowId,
      summary,
      foldedTurns,
      ...(tailForSeed.length > 0 ? { keptTail: imageReceipts(tailForSeed) } : {}),
    });
    this.workflowEventBroadcast({
      type: 'primary_tool_counter',
      workflowId: this.workflowId,
      toolCallsSinceCompact: 0,
    });
    return { ok: true, foldedTurns };
  }

  // §2.1 — Fold: a deterministic, instant, in-place trim. Unlike compactInPlace
  // (one LLM summarization round) the Fold builds the summary DETERMINISTICALLY
  // from the folded prefix + live todos (no model call, no spend, no latency),
  // keeps a TOKEN-BUDGET verbatim tail (vs compact's fixed keep-last-N), and
  // continues the SAME session. It rides the proven native-compact replay rails:
  // messages[] is replaced with compactSummarySeed(digest, keptTail) and a
  // PERSISTED context_folded marker re-seeds the SAME thing on restart, so the
  // Fold survives a server restart byte-identically (the load-bearing gotcha).
  //
  // Operator-initiated (manual Fold button) or operator-armed (auto-fold
  // threshold) + deterministic + visible (context_folded byte-delta event) +
  // reversible (events.jsonl retains the full transcript) ⇒ passes the
  // four-question test, same eligibility class as Handoff/compact.
  async foldInPlace(opts?: { tailTokenBudget?: number; trigger?: 'operator' | 'auto' }): Promise<{ ok: boolean; error?: string; foldedTurns?: number; byteDelta?: number }> {
    if (this.compactInProgress) return { ok: false, error: 'a compaction is already running' };
    if (this.inFlight && !this.inFlight.signal.aborted) {
      return { ok: false, error: 'a turn is in flight — wait for it to finish' };
    }
    await this.restoreSavedHistory();
    if (this.messages.length === 0) {
      return { ok: false, error: 'nothing to fold yet' };
    }
    const trigger = opts?.trigger ?? 'operator';
    demoteLeadingServerFoldBlock(this.messages, (t) => compactSummarySeed(t) as MessageParam[]);
    // Same Anthropic-shape defenses compactInPlace runs before reshaping history.
    const pruned = this.pruneOrphanToolUse();
    if (pruned.droppedAssistantMessages > 0) {
      this.workflowEventBroadcast({
        type: 'ctx_action',
        workflowId: this.workflowId,
        action: 'prune_orphan_tool_use',
        trigger: 'recovery',
        detail: `dropped ${pruned.droppedAssistantMessages} orphan assistant message(s) before fold; unpaired tool_use ids: ${pruned.droppedIds.join(', ')}`,
      });
    }
    this.scrubEmptyTextContent();
    this.stripTrailingThinkingBlocks();

    const foldedTurns = this.messages.filter((m) => m.role === 'user').length;
    const originalBytes = this.messages.reduce((a, m) => a + Buffer.byteLength(JSON.stringify(m.content ?? ''), 'utf8'), 0);

    // Token-budget tail (~20% of the model window by default). Mirror compact's
    // prefix/tail split: the digest summarizes the older prefix, the tail is
    // kept verbatim. keptTail is the projected clean shape both live + replay
    // feed to compactSummarySeed → byte-identical.
    const win = lookupCtx(this.capModel()) ?? 200_000;
    const tailTokenBudget = opts?.tailTokenBudget ?? Math.round(win * 0.2);
    const keptTail = projectKeptTailByTokens(this.messages, tailTokenBudget);
    const rawPrefix = keptTail.length > 0 && keptTail.length < this.messages.length
      ? this.messages.slice(0, this.messages.length - keptTail.length)
      : this.messages;
    const tailForSeed = keptTail;

    const digest = buildFoldDigest(
      rawPrefix as Array<{ role: string; content: unknown }>,
      this.todos,
    );
    if (!digest.trim()) return { ok: false, error: 'fold digest came back empty' };

    const newMessages = compactSummarySeed(digest, tailForSeed) as MessageParam[];
    // §2.1 delta 1 — orphan-free guard across the FULL new list. The clean
    // reseed shape carries no tool blocks, so this is a no-op; it's defense-in-
    // depth (and surfaces a regression loudly) per the 25bffd1 wedge class.
    const orphans = fullListOrphanToolUseIds(newMessages as Array<{ role?: string; content?: unknown }>);
    if (orphans.length > 0) {
      console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] fold produced ${orphans.length} orphan tool_use id(s) — aborting fold to avoid wedging: ${orphans.join(', ')}`);
      return { ok: false, error: `fold would orphan ${orphans.length} tool_use block(s); skipped` };
    }

    const foldedBytes = newMessages.reduce((a, m) => a + Buffer.byteLength(JSON.stringify(m.content ?? ''), 'utf8'), 0);
    const byteDelta = originalBytes - foldedBytes;

    this.messages = newMessages;

    this.resetPrefixFreeze('fold');
    this.toolCallCountSinceCompact = 0;
    this.readSet.clear();
    this.partialReadSet.clear();

    // PERSISTED marker — load-bearing on replay (re-seeds digest + tail via the
    // SAME compactSummarySeed). Carries byte deltas for the operator notice +
    // the §2.1 delta-2 anti-thrash counter.
    this.workflowEventBroadcast({
      type: 'context_folded',
      workflowId: this.workflowId,
      summary: digest,
      foldedTurns,
      trigger,
      originalBytes,
      foldedBytes,
      byteDelta,
      ...(tailForSeed.length > 0 ? { keptTail: imageReceipts(tailForSeed) } : {}),
    });
    this.workflowEventBroadcast({
      type: 'primary_tool_counter',
      workflowId: this.workflowId,
      toolCallsSinceCompact: 0,
    });
    return { ok: true, foldedTurns, byteDelta };
  }

  // Server Fold — ONE on-demand compaction call (`compact-2026-09-04`,
  // serverFold.ts). The signed block replaces the older turns; the last
  // SERVER_FOLD_KEEP_TURNS turns stay VERBATIM (thinking included). Unlike
  // Fold/compact this does NOT reset the prefix freeze when turns are kept:
  // kept thinking stays valid only while system + tools match the requests
  // that produced it, which is exactly what the freeze guarantees. Deltas that
  // lived in the summarized range are restated on the next request instead.
  //
  // Returns `fallback` on every failure so the caller runs the deterministic
  // Fold (fence B: never fail closed). History is untouched on failure.
  async serverFoldInPlace(): Promise<{
    ok: boolean;
    error?: string;
    fallback?: ServerFoldFailureKind;
    foldedTurns?: number;
    keptTurns?: number;
    byteDelta?: number;
    usage?: ServerFoldUsage;
  }> {
    try {
      await this.ensureStarted();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err), fallback: 'failed' };
    }
    if (!this.client) return { ok: false, error: 'worker not started', fallback: 'failed' };
    if (this.compactInProgress) return { ok: false, error: 'a compaction is already running' };
    if (this.inFlight && !this.inFlight.signal.aborted) {
      return { ok: false, error: 'a turn is in flight — wait for it to finish' };
    }
    if (this.messages.length === 0) return { ok: false, error: 'nothing to fold yet' };
    const model = this.capModel();
    if (!supportsServerFold(model)) {
      return { ok: false, error: `${model} does not support on-demand compaction`, fallback: 'unsupported' };
    }
    // Same Anthropic-shape defenses as compact/fold. The summarization call
    // rejects an assistant turn ending in an unanswered tool call.
    const pruned = this.pruneOrphanToolUse();
    if (pruned.droppedAssistantMessages > 0) {
      this.workflowEventBroadcast({
        type: 'ctx_action',
        workflowId: this.workflowId,
        action: 'prune_orphan_tool_use',
        trigger: 'recovery',
        detail: `dropped ${pruned.droppedAssistantMessages} orphan assistant message(s) before server fold; unpaired tool_use ids: ${pruned.droppedIds.join(', ')}`,
      });
    }
    this.scrubEmptyTextContent();
    this.stripTrailingThinkingBlocks();

    const cut = chooseServerFoldCut(this.messages);
    if (!cut) return { ok: false, error: 'nothing older than the kept turns to fold' };
    const summarized = this.messages.slice(0, cut.cut);
    const kept = this.messages.slice(cut.cut);
    const foldedTurns = countTurnStarts(summarized);

    // Freeze first if nothing went out yet (fresh replay) so the compaction
    // request and every later request share one system/tools snapshot.
    const prefix = this.frozenSystem === undefined || this.frozenTools === undefined
      ? this.resolvePrefixForRequest()
      : this.peekPrefix();
    const effort = this.config.effort ?? 'high';
    const body = buildServerFoldRequest({
      model: this.requestModel(),
      system: prefix.system,
      tools: prefix.tools,
      thinkingParams: buildThinkingParams(model, effort, this.config.claudeNativeThinkingDisplay ?? 'omitted'),
      messages: summarized,
    });
    const beta = this.buildBetaHeader();
    const betaHeader = beta.split(',').includes(SERVER_FOLD_BETA) ? beta : `${beta},${SERVER_FOLD_BETA}`;
    console.log(`[claude-native:${this.workflowId.slice(0, 8)}] → server fold model=${this.requestModel()} summarize=${summarized.length} msg(s) keep=${kept.length} msg(s)/${cut.keptTurns} turn(s) (${cut.tailBytes} B)`);

    const controller = new AbortController();
    this.inFlight = controller;
    let result;
    try {
      const resp = await this.client.messages.create(
        body as unknown as Parameters<Anthropic['messages']['create']>[0],
        { signal: controller.signal, headers: { 'anthropic-beta': betaHeader } },
      );
      result = await consumeServerFoldStream(resp as unknown as AsyncIterable<unknown>);
    } catch (err) {
      const c = classifyServerFoldError(err);
      console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] server fold ${c.kind}: ${c.detail}`);
      return { ok: false, error: c.detail, fallback: c.kind };
    } finally {
      if (this.inFlight === controller) this.inFlight = null;
    }
    if (controller.signal.aborted) return { ok: false, error: 'cancelled' };
    if (result.stopReason !== 'compaction' || !result.block) {
      // Still billed (usage.iterations) — surface it so the spend is visible.
      return { ok: false, error: serverFoldMissingReason(result.stopReason), fallback: 'failed', usage: result.usage };
    }

    const byteLen = (ms: readonly MessageParam[]) => ms.reduce((a, m) => a + Buffer.byteLength(JSON.stringify(m.content ?? ''), 'utf8'), 0);
    const originalBytes = byteLen(this.messages);
    const newMessages = serverFoldSeed(result.block, kept);
    const foldedBytes = byteLen(newMessages);
    this.messages = newMessages;
    if (kept.length === 0) {
      // Nothing bound survives — same restart semantics as Fold/compact.
      this.resetPrefixFreeze('server-fold');
    } else {
      // Keep system/tools frozen (kept thinking depends on it). The summarized
      // range took any appended system/tool deltas with it: mark them
      // undelivered so the next request restates them after the next user
      // turn (docs: never between the block and the kept turns).
      this.deliveredSystem = this.frozenSystem;
      if (this.frozenTools) this.activeToolKeys = activeToolKeysAfterServerFold(this.frozenTools, kept);
      this.sentThrough = this.messages.length;
    }
    this.toolCallCountSinceCompact = 0;
    this.readSet.clear();
    this.partialReadSet.clear();

    // PERSISTED marker — replay reseeds serverFoldSeed(compactionBlock,
    // keptMessages) from these exact fields (byte-identical to live).
    this.workflowEventBroadcast({
      type: 'context_folded',
      workflowId: this.workflowId,
      engine: 'server',
      summary: result.block.content,
      compactionBlock: result.block,
      ...(kept.length > 0 ? { keptMessages: imageReceipts(kept) } : {}),
      keptTurns: cut.keptTurns,
      foldedTurns,
      trigger: 'operator',
      originalBytes,
      foldedBytes,
      byteDelta: originalBytes - foldedBytes,
      compactionUsage: result.usage,
    });
    this.workflowEventBroadcast({
      type: 'primary_tool_counter',
      workflowId: this.workflowId,
      toolCallsSinceCompact: 0,
    });
    return { ok: true, foldedTurns, keptTurns: cut.keptTurns, byteDelta: originalBytes - foldedBytes, usage: result.usage };
  }

  // One focused, non-agentic summarization round. Reuses the worker's live
  // OAuth client + model; sends the current history plus a "summarize for
  // continuation" instruction with NO tools and NO context-management edits,
  // streaming the text out (we don't surface it as a chat turn). The OAuth
  // endpoint requires the Claude Code identity, so FORCED_FIRST_BLOCK leads the
  // system exactly as on a normal round.
  // Headroom for the summary request: the projected prefix plus the summarizer
  // instructions and the summary itself must fit the model's window. When the
  // prefix is too large for one request it is summarized in parts, oldest
  // first, each part carrying the previous part's summary in front.
  private async summarizeInParts(prefix: MessageParam[]): Promise<string> {
    const epoch = this.compactOperationEpoch ?? this.compactCancelEpoch;
    const runPart = async (messages: MessageParam[]): Promise<string> => {
      this.assertCompactionActive(epoch);
      const summary = await this.generateCompactSummary(messages, epoch);
      this.assertCompactionActive(epoch);
      return summary;
    };
    const win = lookupCtx(this.capModel()) ?? 200_000;
    const budget = win - shortTextRequestParams(this.capModel(), COMPACT_SUMMARY_MAX_TOKENS).max_tokens - COMPACT_SUMMARY_REQUEST_OVERHEAD_TOKENS;
    const pending = [prefix as unknown as Parameters<typeof splitSummaryParts>[0]];
    let running = '';
    while (pending.length > 0) {
      const next = pending.shift()!;
      const intro = running
        ? `Summary of the earlier part of this conversation:\n\n${running}`
        : next[0]?.role === 'assistant' ? 'Summarize this continuation of the conversation.' : '';
      const room = budget - (intro ? estimateSummaryTokens(`${intro}\n\n`) : 0);
      if (room < 1) throw new Error('Carried summary exceeds the summary input budget');
      const chunks = splitSummaryParts(next, room);
      const part = chunks.shift();
      if (!part) continue;
      pending.unshift(...chunks);
      const messages = part.map((m) => ({ ...m })) as unknown as MessageParam[];
      if (intro) {
        const first = messages[0] as unknown as { role: string; content: string | Array<{ text: string }> };
        if (first.role === 'user') {
          const firstText = typeof first.content === 'string' ? first.content : first.content.map((b) => b.text).join('');
          first.content = `${intro}\n\n${firstText}`;
        } else {
          messages.unshift({ role: 'user', content: intro } as MessageParam);
        }
      }
      running = await runPart(messages);
      if (!running.trim()) return '';
    }
    return running;
  }

  // Claude Native in-turn auto-compaction. Called by the turn loop at a clean
  // boundary: the round's tool results are appended and the next request has
  // not been sent. Compares that round's prompt size with the threshold and,
  // once per crossing, compacts the history before the in-progress round and
  // continues the same turn. Returns 'cancelled' when the operator cancelled
  // the turn during the summary.
  private async maybeCompactInTurn(round: MeasurableRound): Promise<'continue' | 'cancelled' | number> {
    const threshold = this.config.claudeNativeInTurnCompactPercent;
    if (typeof threshold !== 'number' || !(threshold > 0) || this.config.claudeNativeCompact === true || this.config.interactionMode === 'chat') return 'continue';
    const win = lookupCtx(this.capModel());
    if (!win) return 'continue';
    // The real prompt size, never the summed usage of a server-tool round:
    // the last pass from usage.iterations, the top-level usage for a
    // single-pass round, else count_tokens on the history as it stands (tool
    // results appended, next request not sent). Unmeasured means no decision.
    const measured = roundPromptTokens(round);
    let prompt = measured.tokens;
    if (prompt === undefined && measured.source === 'multi-pass') {
      prompt = await this.countCurrentContextTokens();
      console.log(`[claude-native:${this.workflowId.slice(0, 8)}] server-tool round without usage.iterations; context measured by count_tokens: ${prompt ?? 'unavailable'}`);
      if (this.cancelRequested) return 'cancelled';
    }
    if (prompt === undefined || !(prompt > 0)) return 'continue';
    const ratio = (prompt / win) * 100;
    const percent = Math.min(100, Math.round(ratio));
    if (ratio < threshold) {
      this.inTurnCompact = { fired: false, warned: false };
      return 'continue';
    }
    // The request that started the turn is kept word for word, never cut. A
    // request over the cap defers the compaction for this turn, said once.
    if (!keptRequestFits(this.turnOpeningRequest)) {
      if (!this.inTurnCompact.warned) {
        this.inTurnCompact.warned = true;
        this.emit('system_notice', `[AUTO-COMPACT] Context is at ${percent}%, but the request that started this turn (${Math.round((this.turnOpeningRequest?.bytes ?? 0) / 1024)} KB) is larger than the ${Math.round(KEPT_REQUEST_MAX_BYTES / 1024)} KB Arco keeps word for word through an automatic compaction, so Arco will not compact in this turn. Fold or Handoff this tab if the context fills up.`);
      }
      return 'continue';
    }
    if (this.inTurnCompact.fired) {
      if (!this.inTurnCompact.warned) {
        this.inTurnCompact.warned = true;
        this.emit('system_notice', `[AUTO-COMPACT] Context is still at ${percent}% after compacting automatically in this turn; Arco will not compact again until it falls below ${threshold}%. Fold or Handoff this tab if the context fills up.`);
      }
      return 'continue';
    }
    this.inTurnCompact = { fired: true, warned: false };
    if (this.compactInProgress) return 'continue';
    this.compactInProgress = true;
    this.compactOperationEpoch = this.compactCancelEpoch;
    try {
      const outcome = await this.compactInTurnLocked(percent, threshold);
      if (this.cancelRequested) return 'cancelled';
      if (!outcome.ok) {
        this.emit('system_notice', `[AUTO-COMPACT] Automatic compaction in this turn failed: ${outcome.error ?? 'unknown error'}. History left unchanged; the turn continues.`);
        return 'continue';
      }
      return outcome.noteIndex ?? 'continue';
    } finally {
      this.compactInProgress = false;
      this.compactOperationEpoch = undefined;
    }
  }

  // The latest messages a compaction keeps word for word: the usual number,
  // fewer when they alone would take more than a fifth of the window. What is
  // not kept is in the summary.
  private boundedKeptTail(): ReturnType<typeof projectKeptTail> {
    const room = (lookupCtx(this.capModel()) ?? 200_000) / 5;
    for (let keep = COMPACT_KEEP_LAST_MESSAGES; keep > 0; keep -= 2) {
      const tail = projectKeptTail(this.messages, keep);
      if (estimateSummaryTokens(tail.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((b) => b.text).join(''))).join('')) <= room) return tail;
    }
    return [];
  }

  private async compactInTurnLocked(percent: number, threshold: number): Promise<{ ok: boolean; error?: string; noteIndex?: number }> {
    // The in-progress round: the last assistant message (its tool_use blocks
    // and their thinking) and the user message with the tool results. It is
    // kept raw; everything before it is summarized.
    let roundStart = -1;
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i].role === 'assistant') { roundStart = i; break; }
    }
    // Before the turn's first request nothing is in progress yet: everything
    // before the operator's message is summarized and the message stays as sent.
    const beforeFirstRequest = roundStart < this.turnMessageStart;
    if (beforeFirstRequest) roundStart = this.turnMessageStart;
    if (roundStart <= 0) return { ok: false, error: 'nothing before the current request to compact' };
    const originalMessages = this.messages;
    const inProgressRound = originalMessages.slice(roundStart);
    let foldedTurns: number;
    let prefix: MessageParam[];
    let tailForSeed: ReturnType<typeof projectKeptTail>;
    try {
      this.messages = structuredClone(originalMessages.slice(0, roundStart));
      demoteLeadingServerFoldBlock(this.messages, (t) => compactSummarySeed(t) as MessageParam[]);
      foldedTurns = this.messages.filter((m) => m.role === 'user').length;
      this.pruneOrphanToolUse();
      this.scrubEmptyTextContent();
      this.stripTrailingThinkingBlocks();
      const keptTail = this.boundedKeptTail();
      const split = compactSplit(this.messages, keptTail);
      prefix = projectCompactSummaryMessages(split.summarize) as MessageParam[];
      tailForSeed = split.tail;
    } finally {
      this.messages = originalMessages;
    }
    if (prefix.length === 0) return { ok: false, error: 'nothing before the current request to summarize' };
    // PreCompact hooks run as for every automatic compaction; a block skips it.
    const blocked = await this.preCompactBlock('auto');
    if (blocked) return { ok: false, error: `a PreCompact hook blocked the compaction. ${blocked}` };
    if (this.cancelRequested) return { ok: false, error: 'cancelled' };
    const reason = { trigger: 'auto-in-turn' as const, percent, thresholdPercent: threshold };
    this.emit('system_notice', `Compacting automatically (context ${percent}%)`);
    this.workflowEventBroadcast({ type: 'native_compacting', workflowId: this.workflowId, foldedTurns, ...reason });
    let summary: string;
    try {
      summary = await this.summarizeInParts(prefix);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (this.cancelRequested) return { ok: false, error: 'cancelled' };
    if (!summary.trim()) return { ok: false, error: 'summary came back empty' };
    // The history may only have grown by nothing while the summary ran: the
    // loop is paused here, so the in-progress round is still the last one.
    if (this.messages !== originalMessages || this.messages.length !== roundStart + inProgressRound.length) {
      return { ok: false, error: 'history changed during the summary' };
    }
    const seed = compactSummarySeed(summary, tailForSeed);
    const keptRequest = this.turnOpeningRequest ?? undefined;
    const note = beforeFirstRequest ? PRE_TURN_COMPACT_NOTE : IN_TURN_COMPACT_NOTE;
    if (beforeFirstRequest) {
      const [request, ...rest] = inProgressRound;
      const content = typeof request.content === 'string' ? [{ type: 'text' as const, text: request.content }] : request.content;
      this.messages = [...seed as unknown as MessageParam[], { ...request, content: [{ type: 'text', text: note }, ...content] } as MessageParam, ...rest];
    } else {
      this.messages = inTurnCompactedHistory(seed, note, inProgressRound, keptRequest);
    }
    // Persisted only when the history gained it (replay composes the same text).
    // Before the first request the message itself is still in place, but its
    // saved echo sits ahead of this marker, so replay needs the copy.
    const requestKept = keptRequest !== undefined && (beforeFirstRequest || inTurnContinueText(note, keptRequest, tailForSeed) !== note);
    this.resetPrefixFreeze('compact');
    this.toolCallCountSinceCompact = 0;
    this.readSet.clear();
    this.partialReadSet.clear();
    const after = await this.countCurrentContextTokens();
    const win = lookupCtx(this.capModel());
    this.workflowEventBroadcast({
      type: 'native_compacted',
      workflowId: this.workflowId,
      summary: beforeFirstRequest ? summary : inTurnReplaySummary(summary, inProgressRound),
      foldedTurns,
      ...(tailForSeed.length > 0 ? { keptTail: imageReceipts(tailForSeed) } : {}),
      ...reason,
      inTurn: true,
      continueNote: note,
      ...(requestKept ? { keptRequest: keptRequest.text } : {}),
      ...(typeof after === 'number' && after > 0 ? { promptTokensAfter: after } : {}),
      ...(win ? { contextWindow: win } : {}),
    });
    this.workflowEventBroadcast({ type: 'primary_tool_counter', workflowId: this.workflowId, toolCallsSinceCompact: 0 });
    const afterPercent = typeof after === 'number' && after > 0 && win ? ` (context now ${Math.min(100, Math.round((after / win) * 100))}%)` : '';
    this.emit('system_notice', `Compacted, continuing${afterPercent}`);
    return { ok: true, noteIndex: this.messages.length - inProgressRound.length - (beforeFirstRequest ? 0 : 1) };
  }

  // The size the provider reported for the last accepted request (or counted
  // since), and how much of the history it covers. Only what was added after
  // it has to be estimated. Unusable once the history is rebuilt.
  private measuredPrompt: { messages: MessageParam[]; upTo: number; last: MessageParam; tokens: number } | null = null;

  private noteMeasuredPrompt(tokens: number | undefined): void {
    const last = this.messages[this.messages.length - 1];
    this.measuredPrompt = tokens !== undefined && last ? { messages: this.messages, upTo: this.messages.length, last, tokens } : null;
  }

  // Estimated size of the request as it would be sent now: system text and any
  // change to it not delivered yet, tools, history and pending tool results.
  private estimateNextRequest(kind: EstimateKind): number {
    const prefix = this.peekPrefix();
    const fresh = this.buildSystemBlocks() as SystemBlock[];
    const undelivered = this.deliveredSystem ? diffSystemBlocks(this.deliveredSystem, fresh).added : [];
    const known = this.measuredPrompt;
    if (known && known.messages === this.messages && this.messages[known.upTo - 1] === known.last) {
      return known.tokens + estimateRequestTokens(undelivered, kind) + estimateRequestTokens(this.messages.slice(known.upTo), kind);
    }
    return estimateRequestTokens([prefix.system.map((b) => b.text), undelivered, prefix.tools, this.messages], kind);
  }

  // Tokens the next request needs. A generous local estimate under `target` is
  // enough; only a request near the window is counted by the provider. When
  // the count fails the typical estimate decides what to shrink, but it is
  // not proof (`counted`), so it never stops a request by itself.
  private async measureNextRequest(target: number): Promise<{ tokens: number; counted: boolean }> {
    const high = this.estimateNextRequest('high');
    if (high <= target) return { tokens: high, counted: false };
    const counted = await this.countCurrentContextTokens();
    if (counted !== undefined) this.noteMeasuredPrompt(counted);
    return { tokens: this.estimateNextRequest('typical'), counted: counted !== undefined };
  }

  // Leave out the largest results of the round that was not sent yet until
  // about `excess` tokens are gone. Each gets a receipt in its place, so every
  // tool_use keeps its tool_result and nothing is run again.
  private async receiptOversizedResults(excess: number): Promise<number> {
    let from = this.messages.length;
    while (from > 0 && this.messages[from - 1].role !== 'assistant') from--;
    const calls = new Map<string, ToolUseBlock>();
    const asked = this.messages[from - 1]?.content;
    if (Array.isArray(asked)) for (const b of asked) if (b.type === 'tool_use') calls.set((b as ToolUseBlock).id, b as ToolUseBlock);
    type Result = { type: 'tool_result'; tool_use_id: string; content: ToolResultContent };
    const results = this.messages.slice(from).flatMap((m) => (m.role === 'user' && Array.isArray(m.content) ? m.content : []))
      .filter((b) => b.type === 'tool_result' && calls.has((b as unknown as Result).tool_use_id))
      .map((b) => ({ block: b as unknown as Result, tokens: estimateRequestTokens((b as unknown as Result).content, 'typical') }))
      .filter((r) => r.tokens > RECEIPT_MIN_TOKENS)
      .sort((a, b) => b.tokens - a.tokens);
    let left = excess;
    let replaced = 0;
    // A paused reply can end with web pages the model has not read yet. Their
    // text or PDF is replaced in place; the call and its result stay paired.
    const paused = this.messages[this.messages.length - 1];
    if (paused?.role === 'assistant' && Array.isArray(paused.content)) {
      for (const b of paused.content as unknown as Array<{ type: string; content?: { type?: string; content?: unknown } }>) {
        const page = b.type === 'web_fetch_tool_result' && b.content?.type === 'web_fetch_result' ? b.content : undefined;
        const tokens = page ? estimateRequestTokens(page.content, 'typical') : 0;
        if (!page || left <= 0 || tokens <= RECEIPT_MIN_TOKENS) continue;
        page.content = { type: 'document', source: { type: 'text', media_type: 'text/plain', data: '[Arco receipt: this page was fetched, but it did not fit the context window and was left out. If it is needed, read only a part of it.]' } };
        left -= tokens;
        replaced++;
      }
    }
    const canRead = this.peekPrefix().tools.some((t) => (t as { name?: string }).name === 'Read');
    for (const { block, tokens } of results) {
      if (left <= 0) break;
      const call = calls.get(block.tool_use_id)!;
      const media = Array.isArray(block.content) && block.content.some((b) => b.type !== 'text');
      const originalBytes = Buffer.byteLength(typeof block.content === 'string' ? block.content : JSON.stringify(block.content), 'utf8');
      let saved: string | undefined;
      // Saved only where the model can open it: it has Read, and the workflow
      // folder is inside its own working folder.
      if (canRead && !media && call.name !== 'Read' && (this.config.persistenceCwd ?? this.config.cwd) === this.config.cwd) {
        try { saved = await this.persistRawArtifact(block.tool_use_id, toolResultText(block.content), true); }
        catch (err) { console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] oversized result could not be saved:`, err); }
      }
      block.content = oversizedResultReceipt(call.name, call.input, block.content, saved);
      this.workflowEventBroadcast({
        type: 'tool_evicted', workflowId: this.workflowId, toolUseId: block.tool_use_id, toolName: call.name,
        originalBytes, filteredBytes: Buffer.byteLength(block.content, 'utf8'), ...(saved ? { rawArtifactPath: saved } : {}),
      });
      left -= tokens;
      replaced++;
    }
    if (replaced > 0) {
      this.measuredPrompt = null;
      // A file whose content was left out has not been read.
      this.readSet.clear();
      this.partialReadSet.clear();
    }
    return replaced;
  }

  // `web`: the provider's own web results took the request over the window.
  private explainOversizedRequest(tokens: number | undefined, limit: number, web = false): void {
    const size = tokens !== undefined && tokens > limit
      ? `needs about ${Math.round(tokens).toLocaleString('en-US')} tokens and the model accepts ${limit.toLocaleString('en-US')}`
      : 'is larger than the model accepts';
    if (web) {
      this.emit('system_notice', `This request ${size}, because of the web pages or documents fetched for it. The conversation is kept. Send your message again and ask for fewer or smaller sources, or for certain pages of a PDF. If it is still too large, click COMPACT first.`);
    } else {
      this.emit('system_notice', `This request ${size}, so it cannot be sent. The conversation is kept. Click COMPACT, then send your message again. If it still does not fit, send less text or fewer files at a time.`);
    }
    this.emit('error', `claude-native: the request ${size}`);
  }

  // Runs before every request, and once more when the provider rejects one as
  // too long (`rejected`). A request that does not fit is made smaller without
  // touching what the operator wrote: older history is compacted when
  // automatic compaction is on for this turn, and the largest results of the
  // unsent round become receipts. Whichever alone frees enough goes first.
  // 'stopped' means it still does not fit; the reason has been shown.
  private async fitNextRequest(rejected?: { tokens?: number; limit?: number }): Promise<'fits' | 'cancelled' | 'stopped'> {
    const limit = rejected?.limit ?? lookupCtx(this.capModel());
    if (!limit) return rejected ? 'stopped' : 'fits';
    // With Claude API compaction the provider drops what its compaction block
    // covers, so the size of the whole history says nothing.
    if (!rejected && (this.config.claudeNativeCompact === true || historyHasThresholdCompactionBlock(this.messages))) return 'fits';
    const target = Math.floor(limit * REQUEST_FIT_SHARE);
    let { tokens, counted } = rejected ? { tokens: Math.max(rejected.tokens ?? 0, limit + 1), counted: true } : await this.measureNextRequest(target);
    if (this.cancelRequested) return 'cancelled';
    if (tokens <= target) return 'fits';
    // The provider's figure against Arco's own, for sizes read after a change.
    const scale = Math.max(1, tokens / Math.max(1, this.estimateNextRequest('typical')));
    const threshold = this.config.claudeNativeInTurnCompactPercent;
    const mayCompact = typeof threshold === 'number' && threshold > 0 && this.config.claudeNativeCompact !== true
      && this.config.interactionMode !== 'chat' && !this.compactInProgress && keptRequestFits(this.turnOpeningRequest)
      && pendingServerTools(this.messages, this.turnMessageStart).length === 0;
    // What a compaction would summarize: everything before the round in
    // progress, or before the operator's message when no round ran yet.
    let lastAssistant = this.messages.length - 1;
    while (lastAssistant >= 0 && this.messages[lastAssistant].role !== 'assistant') lastAssistant--;
    const older = estimateRequestTokens(this.messages.slice(0, Math.max(0, lastAssistant, lastAssistant < this.turnMessageStart ? this.turnMessageStart : 0)), 'typical') * scale;
    const compact = async (): Promise<boolean> => {
      if (!mayCompact) return false;
      this.compactInProgress = true;
      this.compactOperationEpoch = this.compactCancelEpoch;
      try {
        const outcome = await this.compactInTurnLocked(Math.min(100, Math.round((tokens / limit) * 100)), threshold);
        if (!outcome.ok) {
          if (!this.cancelRequested) this.emit('system_notice', `[AUTO-COMPACT] Automatic compaction before this request failed: ${outcome.error ?? 'unknown error'}. History left unchanged.`);
          return false;
        }
        this.inTurnCompact = { fired: true, warned: false };
        if (outcome.noteIndex !== undefined) this.turnMessageStart = outcome.noteIndex;
        return true;
      } finally {
        this.compactInProgress = false;
        this.compactOperationEpoch = undefined;
      }
    };
    let receipts = 0;
    const leaveOut = async (all: boolean): Promise<boolean> => {
      const n = await this.receiptOversizedResults(all ? Infinity : ((tokens - target) / scale) * 1.1);
      receipts += n;
      return n > 0;
    };
    // A compaction keeps up to a fifth of the window word for word.
    const steps = older - limit / 5 > tokens - target
      ? [compact, () => leaveOut(false), () => leaveOut(true)]
      : [() => leaveOut(false), () => leaveOut(true), compact];
    for (const step of steps) {
      const changed = await step();
      if (this.cancelRequested) return 'cancelled';
      if (!changed) continue;
      ({ tokens, counted } = await this.measureNextRequest(target));
      if (this.cancelRequested) return 'cancelled';
      if (tokens <= target) break;
    }
    if (receipts > 0) this.emit('system_notice', `${receipts} tool result${receipts === 1 ? '' : 's'} did not fit the context window and ${receipts === 1 ? 'was' : 'were'} left out of the request. The agent was told ${receipts === 1 ? 'it' : 'they'} ran and how to read the content in smaller parts.`);
    // Inside the last 2% or without a count, the provider decides.
    if (tokens <= limit || !counted) return 'fits';
    this.explainOversizedRequest(tokens, limit);
    return 'stopped';
  }

  private assertCompactionActive(epoch: number): void {
    if (epoch !== this.compactCancelEpoch) throw new Error('Compaction cancelled');
  }

  private async generateCompactSummary(toSummarize: MessageParam[] = this.messages, epoch = this.compactOperationEpoch ?? this.compactCancelEpoch): Promise<string> {
    this.assertCompactionActive(epoch);
    // ARCO_TEST compact-probe: return a canned summary instead of calling the
    // Anthropic API, so the smoke can exercise the real compactInPlace keep-tail
    // + native_compacted emission without spend. Gated on both the probe flag
    // (set only by __debugSeedForCompactProbe) and ARCO_TEST.
    if (this.compactProbeMode && process.env.ARCO_TEST === '1') {
      return process.env.ARCO_TEST_COMPACT_CANNED_SUMMARY
        ?? 'Canned probe summary: older history folded for the auto-compact smoke.';
    }
    const system = [
      { type: 'text' as const, text: FORCED_FIRST_BLOCK },
      { type: 'text' as const, text: COMPACT_SUMMARIZER_SYSTEM },
    ];
    const messages = [
      ...toSummarize,
      { role: 'user' as const, content: COMPACT_SUMMARIZER_PROMPT },
    ];
    const controller = new AbortController();
    this.compactAbort = controller;
    try {
      const resp = await this.client!.messages.create({
        model: this.requestModel(),
        ...shortTextRequestParams(this.capModel(), COMPACT_SUMMARY_MAX_TOKENS),
        system: system as unknown as string,
        messages: messages as unknown as Parameters<Anthropic['messages']['create']>[0]['messages'],
        stream: true,
      } as Parameters<Anthropic['messages']['create']>[0], {
        signal: controller.signal,
        headers: { 'anthropic-beta': this.buildBetaHeader() },
      });
      let text = '';
      for await (const ev of resp as AsyncIterable<{ type?: string; delta?: { type?: string; text?: string } }>) {
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
          text += ev.delta.text;
        }
      }
      return text;
    } finally { if (this.compactAbort === controller) this.compactAbort = undefined; }
  }

  cancelCompaction(): void { this.compactCancelEpoch++; this.compactAbort?.abort(); }

  private async restoreSavedHistory(): Promise<void> {
    if (!this.replayed) {
      const cwd = this.config.persistenceCwd ?? this.config.cwd;
      if (cwd) {
        try {
          // docs/PERSISTENCE.md - if the head was rewound, replay walks the
          // branch from meta.leafSeq instead of the physical tail. Absent ⇒
          // tail ⇒ byte-identical to pre-Phase-9 cold start.
          const meta = await readMeta(cwd, this.workflowId);
          // Opus-5 plan Phase 2 — restore the alias→concrete resolution from a
          // prior session so turn 1 after a restart resolves capabilities from
          // the concrete id. Alias-guarded: a tab pinned to a concrete id (or
          // re-pinned since the resolution was written) ignores the stale value.
          if (meta?.resolvedModelId && isClaudeModelAlias(this.config.model)) {
            this.servedModel = meta.resolvedModelId;
            this.servedModelFor = this.config.model;
          }
          const attachmentMarkers = this.config.interactionMode === 'chat' && !this.config.voiceOperator ? new Map<string, string>() : undefined;
          const replay = this.config.voiceOperator
            ? { messages: buildMessagesFromReplayEvents((await replayEventsWithTs(cwd, this.workflowId, 0))
                .filter((e) => meta?.computerContext?.lastResetSeq !== undefined
                  ? (('seq' in e.message && typeof e.message.seq === 'number') ? e.message.seq : 0) > meta.computerContext.lastResetSeq
                  : e.ts > (meta?.computerContext?.lastResetAt ?? 0)).map((e) => e.message) as unknown as Parameters<typeof buildMessagesFromReplayEvents>[0]),
                mode: 'exact', reconstructed: false, summaryThroughSeq: undefined, tailEvents: undefined, summaryNotice: undefined }
            : await replayMessagesWithResumePolicy(cwd, this.workflowId, undefined, { leafSeq: meta?.leafSeq, attachmentMarkers });
          this.messages = attachmentMarkers ? await restoreChatAttachments(replay.messages as MessageParam[], attachmentMarkers) : replay.messages as MessageParam[];
          this.resetPrefixFreeze('replay');
          if (replay.summaryNotice) this.emit('system_notice', replay.summaryNotice);
          if (replay.reconstructed) {
            // docs/PERSISTENCE.md - the rewound branch's ancestry
            // had rotated off the size-capped log, so this is a RECONSTRUCTED
            // (lossy) rewind, not a byte-for-byte replay. Surface it loudly
            // rather than silently degrading (hygiene-B).
            console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] RECONSTRUCTED rewound branch from leafSeq=${meta?.leafSeq} — older ancestry had rotated off events.jsonl; some context is lost`);
          }
          if (this.messages.length > 0) {
            const bytes = JSON.stringify(this.messages).length;
            const detail = replay.mode === 'summary_tail'
              ? `summary through seq ${replay.summaryThroughSeq ?? 'unknown'} + ${replay.tailEvents ?? 0} tail events`
              : replay.mode;
            console.log(`[claude-native:${this.workflowId.slice(0, 8)}] replayed ${this.messages.length} messages (~${bytes} bytes) from events.jsonl using ${detail}`);
          }
        } catch (err) {
          console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] replay failed:`, err);
          reportHistoryLoadFailure(this.workflowId, this, 'native', content => this.emit('system_notice', content),
            err instanceof NativeReconstructionLimitError ? err.limitBytes : undefined);
        }
      }
      if (cwd) {
        const marker = this.batchMarkerPath();
        if (marker) {
          try {
            await fs.access(marker);
            await fs.unlink(marker);
            const notice = 'A pending sub-agent approval was cancelled when the service restarted. No child was started from that approval.';
            this.emit('system_notice', notice);
            this.messages.push({ role: 'user', content: notice });
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
          }
        }
      }
      this.replayed = true;
    }
  }

  async ensureStarted(): Promise<void> {
    // ARCO_TEST compact-probe: history is pre-seeded and the summary is
    // canned, so skip the OAuth / client-rebuild path entirely.
    if (this.compactProbeMode) return;
    // Always probe live tokens — if the operator re-logged in since this
    // worker built its client, ensureLiveTokens() returns the fresh set
    // and the obtainedAt mismatch below forces a client rebuild. Cheap:
    // ensureLiveTokens is a single disk read on the happy path.
    const accountRef = this.config.providerAccountRef;
    const tokens = await ensureLiveTokens(accountRef);
    const binding = nativeCredentialBinding(tokens, accountRef);
    this.authRecovery = { transport: 'native', binding, ...(accountRef ? { accountRef } : {}) };
    // An alias tab can't be dispatched until the alias resolves to a concrete
    // id. Warm the catalog once per worker so the resolution is catalog-backed
    // (newest family member) rather than the static CLAUDE_ALIAS_FALLBACK.
    // Failure is non-fatal — the fallback still yields a real, dispatchable id.
    if ((!this.catalogWarmAttempted || this.clientBinding?.revision !== binding.revision) && isClaudeModelAlias(this.config.model)) {
      this.catalogWarmAttempted = true;
      await getCatalog(false, this.config.providerAccountRef).catch((err) => {
        console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] catalog warm for alias '${this.config.model}' failed; using static fallback:`, err instanceof Error ? err.message : err);
      });
    }
    const baseURL = await nativeOAuthBaseUrl();
    if (this.client && this.clientBinding?.storeId === binding.storeId && this.clientBinding.revision === binding.revision && this.client.baseURL === baseURL) return;
    const isRebuild = this.client !== null;
    if (isRebuild) {
      console.log(`[claude-native:${this.workflowId.slice(0, 8)}] credentials or endpoint changed - rebuilding Anthropic client`);
    }
    this.client = new Anthropic({
      authToken: tokens.accessToken,
      apiKey: null,
      baseURL,
      defaultHeaders: this.buildDefaultHeaders(),
      // H10 — our handleApiError ladder is the SINGLE retry path. The SDK's
      // default maxRetries:2 would retry 429/529/500 INTERNALLY before throwing,
      // then our 3-attempt ladder ran on top — compounding to ~6 attempts and
      // minutes of stacked backoff per turn. 0 lets our header-aware ladder own
      // the timing.
      maxRetries: 0,
    } as ConstructorParameters<typeof Anthropic>[0]);
    this.clientTokenObtainedAt = tokens.obtainedAt;
    this.clientBinding = binding;
    // Token-rotation rebuilds reuse the existing hooks + replayed state
    // and skip the worker-init emit. Hooks come from CLAUDE.md files,
    // unrelated to auth; replay only ever runs once per worker; 'init'
    // is for first-time wiring on the consumer side.
    if (isRebuild) return;
    if (!this.hooksLoaded) {
      this.hooks = await this.discoverTrustedHooks();
      this.hooksLoaded = true;
    }
    await this.restoreSavedHistory();
    // H54 — probe workspace facts once per cwd (cache-stable). Best-effort: a
    // failure just means no facts block, never a broken turn.
    const factsCwd = this.config.cwd ?? process.cwd();
    if (this.factsProbedForCwd !== factsCwd) {
      try {
        const { probeProjectFacts, renderProjectFactsBlock } = await import('./workspaceFacts.js');
        this.projectFacts = await probeProjectFacts(factsCwd);
        this.projectFactsBlock = renderProjectFactsBlock(this.projectFacts);
        this.factsProbedForCwd = factsCwd;
        if (this.projectFacts.verifyCommands.length > 0) {
          console.log(`[claude-native:${this.workflowId.slice(0, 8)}] workspace facts: ${this.projectFacts.ecosystem.join('+')} verify=[${this.projectFacts.verifyCommands.join(', ')}]`);
        }
      } catch (err) {
        console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] workspace-facts probe failed:`, err);
      }
    }
    console.log(`[claude-native:${this.workflowId.slice(0, 8)}] worker started; messages=${this.messages.length}`);
    // Report the id we'll actually dispatch, not the alias — an alias tab
    // otherwise displays a model name that never reaches Anthropic.
    this.emit('init', { model: this.requestModel(), sessionId: undefined });
  }

  // The concrete model id this worker actually asks Anthropic for. Config
  // stays the operator's pick — including a family alias, so the tab keeps
  // tracking the newest member — but the Messages API has no alias resolution
  // of its own, so an alias MUST be resolved here or the turn 404s with
  // `not_found_error: model: opus`. Resolved per call, not cached: the operator
  // can live-swap the model through updateConfig mid-session.
  private requestModel(): string {
    return resolveClaudeAliasFromCatalog(this.config.model, this.config.providerAccountRef);
  }

  // Opus-5 plan Phase 2 — the model id capability decisions key on. For a
  // pinned concrete id this is always config.model; for an alias tab it is
  // the concrete id Anthropic echoed (or persisted from a prior session),
  // falling back to the catalog's alias resolution before turn 1 lands. Either
  // way it's a concrete id, which is what unlocks catalog-keyed gating
  // (`getCachedModelCapabilities` misses on aliases — they're absent from
  // /v1/models).
  private capModel(): string {
    return this.servedModel !== null && this.servedModelFor === this.config.model
      ? this.servedModel
      : this.requestModel();
  }

  private buildDefaultHeaders(): Record<string, string> {
    // Pi-derived wire fingerprint; the version pin lives in wireFingerprint.ts
    // (bump deliberately — see plan §5/§12 and the history there).
    // The `anthropic-beta` header is also overridden per-request in
    // streamOneRound so context-management betas (currently compact only by
    // default) reflect the live config + current model's catalog capabilities
    // rather than the construct-time snapshot.
    return {
      'anthropic-beta': this.buildBetaHeader(),
      'anthropic-dangerous-direct-browser-access': 'true',
      'user-agent': CLAUDE_CLI_USER_AGENT,
      'x-app': 'cli',
    };
  }

  // Phase 7c-followup — single source of truth for the anthropic-beta
  // header. Returns the standard wire-fingerprint betas plus any
  // context-management betas that are actually active. Do not send
  // clear_thinking / clear_tool_uses by default: on Opus 4.8 research turns,
  // clear_tool_uses can replace fresh web_search results with "Search result
  // was cleared" before the model has integrated them, causing the model to
  // re-search and spiral. compact rides on `compact-2026-01-12`.
  //
  // Gating against the catalog: a model the operator picks but Anthropic
  // hasn't advertised these capabilities for would 400 if we sent the
  // beta. The catalog miss path (cold-start, fetch failure) returns
  // `null` and we conservatively skip — better to leave a feature off
  // than break the turn.
  private buildBetaHeader(): string {
    const parts: string[] = ['claude-code-20250219', 'oauth-2025-04-20'];
    if (shouldSendInterleavedThinkingBeta(this.capModel(), this.config.claudeNativeForceInterleavedThinkingBeta === true)) parts.push('interleaved-thinking-2025-05-14');
    const caps = getCachedModelCapabilities(this.capModel(), this.config.providerAccountRef);
    // compact is OFF by default for Native (NATIVE_COMPACTION_PLAN §1); the
    // beta is only attached when WorkflowConfig.claudeNativeCompact is the
    // explicit per-tab/global opt-in true. Once a server compaction block is
    // in history the beta stays on even if the toggle is later cleared — the
    // block is replayed verbatim and is an unknown type without it.
    // A leading on-demand (server Fold) block rules the threshold edit out —
    // the API won't run compact_20260112 on a request carrying a signed block.
    const serverFoldLead = hasLeadingServerFoldBlock(this.messages);
    if (shouldSendCompactBeta(caps, this.config.claudeNativeCompact === true && !serverFoldLead, historyHasThresholdCompactionBlock(this.messages))) {
      parts.push('compact-2026-01-12');
    }
    // Every request that carries the signed server-Fold block needs its beta,
    // or the block reads as an unknown content type (400).
    if (serverFoldLead) parts.push(SERVER_FOLD_BETA);
    // docs/PROVIDERS.md - pairs with the request-body fields the
    // frozen-prefix path adds. Each beta only when its feature is actually on
    // the wire, so a model/org that lacks one never sees the header.
    const model = this.capModel();
    if (enforcesPreservedThinking(model)) parts.push(BETA_THINKING_BINDING_CONTROLS);
    if (resolveThinkingDisplay(model, this.config.claudeNativeThinkingDisplay ?? 'omitted') === 'updates') parts.push(BETA_THINKING_DISPLAY_UPDATES);
    if (!this.prefixThawed && supportsMidConversationToolChanges(model) && this.wireHasToolChanges()) parts.push(BETA_MID_CONVERSATION_TOOL_CHANGES);
    return parts.join(',');
  }

  // True once any tool_addition/tool_removal block or deferred declaration is
  // on the wire — the beta must accompany every later request that replays it.
  private wireHasToolChanges(): boolean {
    if (this.frozenTools?.some((t) => t.defer_loading === true)) return true;
    return this.messages.some((m) => isArcoSystemMessage(m) && (m as unknown as { arco?: string }).arco === 'tool_set_change');
  }

  // docs/PROVIDERS.md - the conversation itself restarted
  // (summary seed, replay from disk, handoff seed): nothing bound survives, so
  // the next request may take a fresh snapshot. Never call this for a config
  // change — that is exactly the edit the freeze exists to absorb.
  private resetPrefixFreeze(reason: string): void {
    if (this.frozenSystem !== undefined || this.frozenTools !== undefined) {
      console.log(`[claude-native:${this.workflowId.slice(0, 8)}] prefix freeze reset (${reason})`);
    }
    this.frozenSystem = undefined;
    this.deliveredSystem = undefined;
    this.frozenTools = undefined;
    this.activeToolKeys = new Set();
    this.sentThrough = 0;
  }

  // docs/PROVIDERS.md - the `system` + `tools` that go on
  // the wire for this round, and the `role: 'system'` message (if any) that
  // carries what changed since the freeze. MUTATES worker state: extends the
  // frozen tool array with deferred declarations and updates activeToolKeys.
  // Called once per messages.create attempt; countTokens uses peekPrefix().
  private resolvePrefixForRequest(): { system: SystemBlock[]; tools: ClaudeNativeToolDef[]; notes: string[] } {
    const fresh = this.buildSystemBlocks() as SystemBlock[];
    const freshTools = sortToolDefs(this.buildToolDefs() as unknown as ToolDefLike[]);
    const model = this.capModel();
    const notes: string[] = [];
    if (this.frozenSystem === undefined || this.frozenTools === undefined) {
      this.frozenSystem = fresh;
      this.deliveredSystem = fresh;
      this.frozenTools = freshTools;
      this.activeToolKeys = new Set(freshTools.map(toolKey));
      return { system: fresh, tools: freshTools as unknown as ClaudeNativeToolDef[], notes };
    }
    const canSystem = !this.prefixThawed && supportsMidConversationSystemMessages(model);
    const canTools = !this.prefixThawed && supportsMidConversationToolChanges(model);

    let system = fresh;
    let deltaText: string | null = null;
    // Only append the update when it can legally sit here (directly after a
    // user turn). Every current call site satisfies this; if a future path
    // doesn't, the change simply waits for the next request rather than
    // producing a 400.
    const last = this.messages[this.messages.length - 1] as { role?: string } | undefined;
    const canAppend = last?.role === 'user';
    if (canSystem) {
      const delta = diffSystemBlocks(this.deliveredSystem ?? this.frozenSystem, fresh);
      if (delta.changed && canAppend) {
        deltaText = renderSystemDelta(delta);
        this.deliveredSystem = fresh;
        notes.push(`system Δ +${delta.added.length}/−${delta.removed.length} block(s) → role:system message`);
      } else if (delta.changed) {
        notes.push('system Δ pending (last message is not a user turn)');
      }
      system = this.frozenSystem;
    } else {
      // Status-quo rebuild: the model doesn't take role:'system' (Sonnet 5,
      // Opus 4.7 and older) and doesn't enforce binding, so a changed system
      // costs one cache miss and nothing else.
      this.frozenSystem = fresh;
      this.deliveredSystem = fresh;
    }

    let tools: ToolDefLike[] = freshTools;
    let toolBlocks: ReturnType<typeof buildToolChangeBlocks> = [];
    if (canTools && canAppend) {
      const d = diffToolSets(this.frozenTools, this.activeToolKeys, freshTools);
      const addKeys = [...d.addKeys];
      for (const def of d.declare) {
        // Anthropic server tools carry no `defer_loading` contract; declare
        // them live (a prefix extension the API drops later thinking for —
        // logged, rare: only a posture that re-adds web_search hits it).
        if (isClaudeServerToolDef(def)) {
          this.frozenTools.push(def);
          this.activeToolKeys.add(toolKey(def));
          notes.push(`declared server tool ${toolKey(def)} live (no defer_loading)`);
        } else {
          this.frozenTools.push(markDeferred(def));
          addKeys.push(toolKey(def));
        }
      }
      if (addKeys.length > 0 || d.removeKeys.length > 0) {
        toolBlocks = buildToolChangeBlocks(addKeys, d.removeKeys);
        for (const k of addKeys) this.activeToolKeys.add(k);
        for (const k of d.removeKeys) this.activeToolKeys.delete(k);
        notes.push(`tools Δ +[${addKeys.join(',')}] −[${d.removeKeys.join(',')}] → tool_addition/tool_removal`);
      }
      if (d.definitionChanged.length > 0) {
        notes.push(`ignored definition change on frozen tool(s): ${d.definitionChanged.join(',')}`);
      }
      tools = this.frozenTools;
    } else if (canTools) {
      // Can't append the change message this round — keep the frozen set on
      // the wire (dispatch-time guards still enforce posture / plan mode) and
      // let the next request carry the tool_addition/tool_removal.
      tools = this.frozenTools;
      notes.push('tools Δ pending (last message is not a user turn)');
    } else {
      this.frozenTools = freshTools;
      this.activeToolKeys = new Set(freshTools.map(toolKey));
    }

    const update = buildPrefixUpdateMessage(deltaText, toolBlocks);
    if (update) {
      // Always directly after a user message: runTurn pops trailing system
      // messages before pushing the operator turn, and the tool loop pushes
      // tool_results before the next round, so the last entry is a user turn.
      this.messages.push(update as unknown as MessageParam);
      const bytes = Buffer.byteLength(JSON.stringify(update.content), 'utf8');
      this.workflowEventBroadcast({
        type: 'ctx_action',
        workflowId: this.workflowId,
        action: update.arco === 'tool_set_change' ? 'tool_set_change' : 'system_delta',
        trigger: 'operator',
        detail: `${notes.join('; ')} (${bytes} bytes appended; frozen prefix untouched)`,
      });
    }
    return { system, tools: tools as unknown as ClaudeNativeToolDef[], notes };
  }

  // Non-mutating view of the current wire prefix for countTokens.
  private peekPrefix(): { system: SystemBlock[]; tools: ClaudeNativeToolDef[] } {
    return {
      system: (this.frozenSystem ?? this.buildSystemBlocks()) as SystemBlock[],
      tools: (this.frozenTools ?? sortToolDefs(this.buildToolDefs() as unknown as ToolDefLike[])) as unknown as ClaudeNativeToolDef[],
    };
  }

  // Per-request body fragment that activates context-management edits.
  // The header alone is necessary-but-not-sufficient: Anthropic requires
  // `context_management.edits` on each `messages.create` payload. Returns
  // an empty object when no context-management feature is active so the
  // call site can spread it unconditionally.
  private buildContextManagementBody(): Record<string, unknown> {
    const caps = getCachedModelCapabilities(this.capModel(), this.config.providerAccountRef);
    const edits = buildContextManagementEditsForRequest(caps, this.config.claudeNativeCompact === true && !hasLeadingServerFoldBlock(this.messages));
    // Anthropic's server-managed compaction is an edit strategy, not a sibling
    // `context_management.compact` object. Let the model+server pick the
    // trigger threshold (default ~150K tokens per the docs); we don't override
    // unless we have a concrete reason to.
    return edits.length > 0 ? { context_management: { edits } } : {};
  }

  private async hydrateContextManagementCapabilities(): Promise<void> {
    const model = this.capModel();
    if (getCachedModelCapabilities(model, this.config.providerAccountRef)) return;
    await getCatalog(false, this.config.providerAccountRef).catch((err) => {
      console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] catalog warm-up failed:`, err instanceof Error ? err.message : err);
    });
    if (getCachedModelCapabilities(model, this.config.providerAccountRef)) return;
    if (this.forcedCatalogRefreshModels.has(model)) return;
    this.forcedCatalogRefreshModels.add(model);
    await getCatalog(true, this.config.providerAccountRef).catch((err) => {
      console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] catalog force-refresh failed for ${model}:`, err instanceof Error ? err.message : err);
    });
  }

  // docs/PROTOCOL_CLUSTER.md - peer tools register only when the
  // worker is in a cluster. Plan §6.1d: leaking peer tools into a
  // non-cluster workflow breaks the no-orchestrator invariant (operator
  // hasn't opted that workflow into peer messaging). Gate is strictly
  // `clusterId !== undefined`.
  // docs/ARCHITECTURE.md (E1-Native) - reconcile the open MCP sessions
  // against `config.mcpRegistryServers` at turn start. Open newly-allowed
  // servers (lazy connect → cache), close servers the operator removed since
  // the last turn (per-tab disable / global disable / dangerous-tick change
  // that drops the server entirely). Idempotent: an already-open server is
  // left as-is. connectServer never throws — a failed spawn/init yields a
  // closed session that reports errors, so a dead server can't wedge the turn.
  private async reconcileMcpSessions(): Promise<void> {
    const wanted = this.config.mcpRegistryServers ?? [];
    const wantedKeys = new Set(wanted.map((s) => s.key));

    // Close + drop sessions no longer wanted (no leaked children).
    for (const [key, session] of this.mcpSessions) {
      if (!wantedKeys.has(key) || session.isClosed()) {
        try { session.close(); } catch { /* already gone */ }
        this.mcpSessions.delete(key);
        this.mcpDefinitions.delete(key);
      }
    }

    // Open newly-allowed servers. connectServer takes an McpServerDef shape;
    // ResolvedMcpServer carries the spawn fields (command/args/env) — the rest
    // (id/name/enabled/createdAt) are unused by the spawn path.
    for (const server of wanted) {
      const fingerprint = createHash('sha256').update(JSON.stringify([
        server.command, server.args, Object.entries(server.env ?? {}).sort(([a], [b]) => a.localeCompare(b)),
      ])).digest('hex');
      const current = this.mcpSessions.get(server.key);
      if (current && this.mcpDefinitions.get(server.key) === fingerprint) continue;
      if (current) {
        current.close();
        this.mcpSessions.delete(server.key);
        this.mcpDefinitions.delete(server.key);
      }
      const session = await connectServer({
        id: server.key,
        name: server.key,
        command: server.command,
        args: server.args,
        env: server.env ?? {},
        enabled: true,
        createdAt: 0,
      });
      this.mcpSessions.set(server.key, session);
      this.mcpDefinitions.set(server.key, fingerprint);
    }
  }

  // Force-close every open MCP session and clear the map. Called from dispose;
  // safe to call repeatedly (close() is idempotent).
  private closeMcpSessions(): void {
    for (const session of this.mcpSessions.values()) {
      try { session.close(); } catch { /* already gone */ }
    }
    this.mcpSessions.clear();
    this.mcpDefinitions.clear();
  }

  private buildToolDefs(): ClaudeNativeToolDef[] {
    // Chat has no project toolset. When the operator arms web access the tab
    // gets web_search + web_fetch + read_url - no filesystem, no shell, no MCP,
    // no posture filter (there is nothing left for it to filter).
    if (this.config.interactionMode === 'chat') {
      if (this.config.voiceOperator) return computerToolDefinitions().map(({ function: f }) => ({ name: f.name, description: f.description, input_schema: f.parameters })) as ClaudeNativeToolDef[];
      return this.config.chatWebAccess ? buildChatWebTools(this.config.webSearchMaxUses, lookupCtx(this.capModel())) : [];
    }
    const inCluster = this.config.clusterId !== undefined;
    const isolated = isIsolatedAccessMode(this.config.clusterAccessMode);
    const base = getNativeToolDefinitions({ taskDisabled: this.taskDisabled || inCluster, isolated });
    const extras: ReturnType<typeof getNativeToolDefinitions> = [];
    if (!isolated && this.config.cwd && this.workflowId) extras.push(...PLAN_TOOL_DEFINITIONS);
    if (this.handoffHistoryAvailable && !isolated && this.config.clusterAccessMode !== 'blind') extras.push(HANDOFF_HISTORY_TOOL);
    if (inCluster) {
      extras.push(...getPeerToolDefinitions({
        taskBoardAttached: this.config.clusterTaskBoardAttached === true,
        accessMode: this.config.clusterAccessMode,
        researchDirector: this.config.clusterResearchDirector === true,
      }));
    }
    // §E1 (E1-Native) — append the operator-allowed registry servers' tools.
    // registryToolDefs is the AUTHORITATIVE denylist gate for Native: a
    // dangerous-and-unticked tool is OMITTED here (never advertised), so the
    // model can't call it. Mirrors the cluster peer-tool registration gate.
    const registryDefs = isolated ? [] : registryToolDefs(
      this.config.mcpRegistryServers ?? [],
      this.mcpSessions,
      (note) => console.log(`[claude-native:${this.workflowId.slice(0, 8)}] ${note}`),
      this.planMode, // DD11a — hide non-readonly MCP tools while planning
    );
    if (registryDefs.length > 0) extras.push(...registryDefs);
    // docs/PROVIDERS.md - sandbox tools are operator-opted-in
    // per tab. Adding them mid-life takes effect on the next turn (tools[]
    // is rebuilt per messages.create), matching the toggle's CONFIG-tab
    // contract. Flipping back to 'off' un-registers the descriptors.
    if (!isolated && (this.config.efficiencySandbox ?? 'off') === 'on') extras.push(...getSandboxToolDefinitions());
    // docs/ARCHITECTURE.md - Deep Research threads its `maxRounds`
    // through as `webSearchMaxUses` so the web_search / web_fetch budget is a
    // MECHANICAL hard ceiling, not just a prompt-stated cap. Unset uses the default of 15.
    const serverTools = buildClaudeServerTools(this.config.webSearchMaxUses, lookupCtx(this.capModel()));
    const all = [...base, ...extras, ...serverTools].filter(tool =>
      !isolated || this.config.clusterWebAccess !== false || !['web_search', 'web_fetch', 'read_url', 'code_execution'].includes(tool.name));
    // §4.1 — posture filter. 'full'/unset is a no-op (returns `all`). A bundle
    // drops its omitted core/server tools (dynamic opt-ins always survive),
    // scrubs dangling "X still available" cross-refs in survivors, and falls
    // back to full if it would empty the set. Re-run per request, so flipping
    // posture re-breaks the cached tools[] breakpoint once, then re-warms.
    const filtered = filterToolDefsByPosture(all as Array<{ name: string; description?: string }>, this.config.toolPosture);
    if (filtered.removed.length > 0 || filtered.fellBackToFull) {
      console.log(
        `[claude-native:${this.workflowId.slice(0, 8)}] posture=${this.config.toolPosture ?? 'full'} ` +
        (filtered.fellBackToFull
          ? '→ empty bundle, fell back to full'
          : `dropped ${filtered.removed.length} tool(s): ${filtered.removed.join(', ')}`),
      );
    }
    return filtered.tools as ClaudeNativeToolDef[];
  }

  private buildSystemBlocks(): Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral'; ttl?: string } }> {
    const blocks: Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral'; ttl?: string } }> = [];
    const isolated = isIsolatedAccessMode(this.config.clusterAccessMode);

    // Block ordering invariant (gotcha-tracked): FORCED_FIRST_BLOCK →
    // north-star → cluster plan → role → efficiency doctrine → delegation
    // contract → sandbox nudge → env note → turn discipline → workspace facts →
    // appendSystemPrompt → systemPrompt → output style.
    // Cache breakpoints are assigned AFTER
    // all blocks are pushed — Anthropic caps requests at 4 blocks with
    // cache_control. Pushing every "stable" block as cached (the old
    // pattern) hits the limit the moment cluster plan + role + sandbox
    // nudge + an operator system prompt are all present, returning
    // 400 invalid_request_error from the API.
    blocks.push({ type: 'text', text: FORCED_FIRST_BLOCK });
    const forcedBlockIdx = 0;

    if (this.config.interactionMode === 'chat') {
      const chatPrompt = this.config.systemPrompt ?? this.config.appendSystemPrompt;
      if (chatPrompt) blocks.push({ type: 'text', text: chatPrompt });
      blocks[forcedBlockIdx].cache_control = { type: 'ephemeral', ttl: '1h' };
      if (blocks.length > 1) blocks[blocks.length - 1].cache_control = { type: 'ephemeral' };
      return blocks;
    }

    // docs/GOTCHAS.md - operator-set persistent north-star. Pushed
    // immediately after the identity block and before the cluster plan: it is
    // the most stable per-session block after FORCED_FIRST_BLOCK, so it belongs
    // in the cached prefix. Zero model authority — the block's own trailer
    // forecloses reading it as license to self-drive. Absent / blank ⇒ no block,
    // zero extra input tokens. No dedicated cache breakpoint (only 3 slots) —
    // it rides the plan-boundary breakpoint's cached prefix (or the last-block
    // breakpoint when no plan is set).
    const goalText = goalBlock(this.config.goal);
    if (goalText) {
      blocks.push({ type: 'text', text: goalText });
    }

    if (this.handoffHistoryAvailable && this.buildToolDefs().some(tool => tool.name === 'handoff_history')) {
      blocks.push({ type: 'text', text: HANDOFF_HISTORY_CONTEXT });
    }
    let planIdx = -1;
    const planText = this.config.clusterPlan;
    if (planText && planText.trim().length > 0) {
      planIdx = blocks.length;
      blocks.push({ type: 'text', text: `--- Shared cluster plan ---\n${planText}` });
    }

    let roleIdx = -1;
    const roleText = this.config.clusterRole;
    if (roleText && roleText.trim().length > 0) {
      roleIdx = blocks.length;
      blocks.push({ type: 'text', text: `Your role in this cluster: ${roleText.trim()}` });
    }

    // per-cluster efficiency doctrine. Pre-built in turnEngine
    // (canned restraint text for the cluster's efficiency level + optional
    // operator addendum); undefined for the 'thorough' default ⇒ no block.
    // Lands after role + before the delegation contract so the "chunk bigger,
    // don't over-review" framing colours how the contract's "use peer_send to
    // assign work" is read. No dedicated cache breakpoint (only 3 slots; the
    // doctrine is small + rarely changes, and the suffix/role breakpoints
    // already cover it).
    const doctrineText = this.config.clusterEfficiencyDoctrine;
    if (doctrineText && doctrineText.trim().length > 0) {
      blocks.push({ type: 'text', text: doctrineText });
    }

    // per-cluster progress-tracking doctrine (keep the plan and/or
    // board current). Pre-built in turnEngine from the cluster's mode gated on
    // what actually exists; undefined ⇒ no block. Lands right after the
    // efficiency doctrine so "keep both surfaces current" reads alongside the
    // restraint framing, and before the delegation contract.
    const progressDoctrineText = this.config.clusterProgressDoctrine;
    if (progressDoctrineText && progressDoctrineText.trim().length > 0) {
      blocks.push({ type: 'text', text: progressDoctrineText });
    }

    if (this.config.clusterId !== undefined && this.config.clusterAccessMode === 'standard') {
      blocks.push({
        type: 'text',
        text:
          '--- Cluster delegation contract ---\n' +
          'You are already inside an Arco cluster. The operator-assigned workers are your peers. ' +
          'Use peer_list to identify them, peer_send to assign work, and peer_read to receive results. ' +
          'Do not use the Task/subagent tool for cluster delegation unless the operator explicitly asks for Claude Native Task fan-out.',
      });
    }

    // docs/PROVIDERS.md - soft nudge about the sandbox tools.
    // Lands AFTER plan + role (so they read as a higher-priority framing)
    // and BEFORE the operator's appendSystemPrompt / systemPrompt (so the
    // operator's instructions still win on conflict). Skipped when the
    // toggle is 'off' — no input-token cost when the operator hasn't
    // opted the tab in.
    if (this.config.clusterAccessMode === 'researcher') {
      blocks.push({ type: 'text', text: RESEARCHER_DOCTRINE });
    } else if (this.config.clusterAccessMode === 'isolated') {
      blocks.push({
        type: 'text',
        text:
          '--- Isolated cluster member ---\n' +
          'You are intentionally blind to the cluster project and its coordination state. Your workspace is a private scratch directory. ' +
          'You may read and write only inside it. You have only peer_send and peer_read for cluster communication. ' +
          'To return files, pass paths inside this workspace as peer_send artifact_paths; Arco copies them into the recipient workspace. ' +
          'Do not infer or request cluster plans, boards, rosters, roles, or project files unless another member explicitly sends the needed material.',
      });
    } else if (this.config.clusterAccessMode === 'blind') {
      blocks.push({
        type: 'text',
        text: BLIND_CLUSTER_DOCTRINE,
      });
    }
    if (this.config.clusterResearchDirector) blocks.push({ type: 'text', text: researchDirectorDoctrine() });

    if (!isolated && (this.config.efficiencySandbox ?? 'off') === 'on') {
      blocks.push({
        type: 'text',
        text:
          `You have ctx_execute / ctx_search / ctx_fetch available alongside Read / ${shellToolName()}. Prefer them when:\n` +
          '  - Reading large files where you only need a small section (pipe through head/grep/jq in the script and console.log only the slice).\n' +
          "  - Running shell commands whose output is mostly noise — you can filter inside the script and only print what's relevant.\n" +
          `The full Read / ${shellToolName()} tools remain available — use them when the operator asked for full output, or when the section you need is small. ` +
          'To stash content for later retrieval print lines as `[chunk] <text>` (or open `[chunk]` / close `[/chunk]` for multi-line); each becomes a searchable chunk. ' +
          'Retrieve via ctx_search (BM25) and ctx_fetch (exact id).',
      });
    }
    if (!isolated) blocks.push({
      type: 'text',
      text:
        `You have two execution environments. Use Arco local tools (Read, ${shellToolName()}, Edit, Write, Grep, Glob) for the operator workspace and machine state. ` +
        'The Anthropic code_execution server tool is a separate sandbox; use it only for web_search/web_fetch dynamic filtering or isolated computation that does not require local files/processes.',
    });
    // Place turn-completion guidance before operator instructions, which
    // retain precedence if there is a conflict.
    blocks.push({
      type: 'text',
      text:
        (isClusterDirector(this.config.clusterRole) ? '' :
          'Turn discipline: the operator is not watching in real time and cannot answer mid-turn. ' +
          'Continue working until the request is complete or you are genuinely blocked on operator input. ' +
          "Never end your turn with a status update, a plan, or a promise of future work ('Continuing now', 'I'll do X next') — " +
          'if your final paragraph describes work you have not done, do that work now instead of ending the turn. ') +
        buildTurnWaitInstructions(this.config.clusterRole) + ' ' +
        'If a delegated Task child fails or returns an error or nonsense (e.g. a login error), say so explicitly in your reply and adapt openly — never silently work around a failed delegation. ' +
        // Fable 5.1 / 5.2 can rewrite whole files where a targeted edit would do
        // (docs/PROVIDERS.md); Anthropic's documented one-liner.
        'The number of tokens used to edit files is best minimized, all else being equal. Therefore, when it will not affect the end result, try to surgically edit a file rather than rewrite the entire thing.',
    });
    // H54 — workspace facts (detected verify/build/test commands + git branch).
    // BEFORE appendSystemPrompt/systemPrompt so the operator's instructions
    // still win on conflict. Cache-stable (probed once in ensureStarted).
    if (this.projectFactsBlock) {
      blocks.push({ type: 'text', text: this.projectFactsBlock });
    }
    if (this.config.appendSystemPrompt) {
      blocks.push({ type: 'text', text: this.config.appendSystemPrompt });
    }
    if (this.config.systemPrompt) {
      blocks.push({ type: 'text', text: this.config.systemPrompt });
    }
    // docs/PROVIDERS.md - append after project context so the level's
    // verbatim/auto-clarity rules are read alongside any operator system
    // prompt. `normal` returns null (no block, no extra input tokens).
    const styleText = outputStyleAddendum(this.config.outputStyle);
    if (styleText) {
      blocks.push({ type: 'text', text: styleText });
    }

    // Apply cache_control at strategic explicit breakpoints, in priority
    // order. We reserve one of Anthropic's 4 breakpoint slots for the
    // top-level automatic cache_control on messages.create, which advances
    // through the growing messages[] history during tool loops. That leaves
    // at most 3 block-level breakpoints here.
    //
    //   1. FORCED_FIRST_BLOCK (1h TTL) — essentially static; long-lived
    //      cache pays for itself across hours of operator use.
    //   2. Final block (5min TTL) — caches the whole prefix so repeated
    //      turns with unchanged system blocks reuse it.
    //   3. Cluster-plan boundary (5min) — plan edits invalidate only the
    //      suffix, not the FORCED_FIRST_BLOCK 1h cache.
    //   4. Role boundary (5min) — skipped when automatic caching is on
    //      because role changes are rare and message-history caching is more
    //      valuable for agentic turns.
    //
    // Breakpoints are skipped when the corresponding block is absent or
    // collides with a higher-priority breakpoint (e.g. role IS the last
    // block when nothing else trails it).
    blocks[forcedBlockIdx].cache_control = { type: 'ephemeral', ttl: '1h' };
    let cachedCount = 1;
    const maxExplicitCacheBreakpoints = 3;
    const lastIdx = blocks.length - 1;
    if (lastIdx > forcedBlockIdx && cachedCount < maxExplicitCacheBreakpoints) {
      blocks[lastIdx].cache_control = { type: 'ephemeral' };
      cachedCount++;
    }
    if (planIdx > forcedBlockIdx && planIdx !== lastIdx && cachedCount < maxExplicitCacheBreakpoints) {
      blocks[planIdx].cache_control = { type: 'ephemeral' };
      cachedCount++;
    }
    if (
      roleIdx > forcedBlockIdx &&
      roleIdx !== lastIdx &&
      roleIdx !== planIdx &&
      cachedCount < maxExplicitCacheBreakpoints
    ) {
      blocks[roleIdx].cache_control = { type: 'ephemeral' };
      cachedCount++;
    }

    return blocks;
  }

  // settings.json hooks run arbitrary commands as the operator, so discovery
  // is gated like every other project surface:
  //   • Chat tabs get NONE — they expose no project surface, and an incognito
  //     chat's cwd is os.tmpdir(), where a planted /tmp/.claude/settings.json
  //     UserPromptSubmit hook would receive every incognito prompt.
  //   • Agent tabs get project-level hooks only when DD7 trust is an explicit
  //     'always' (resolveTrustStatus, same raw-decision read as DD10 prompts —
  //     `.claude/settings.json` isn't one of gateProjectResources' triggers).
  //     User-level ~/.claude hooks are the operator's own and always load.
  //     A gate error fails safe (project hooks suppressed).
  // Cached per worker (ensureStarted); a trust grant applies on tab reopen.
  // Managed bake-off worktrees resolve trust on the worktree path (the source
  // cwd isn't on WorkerConfig), so their project hooks stay suppressed.
  private async discoverTrustedHooks(): Promise<HookConfig> {
    if (this.config.interactionMode === 'chat' || isIsolatedAccessMode(this.config.clusterAccessMode)) return { byEvent: {} };
    const cwd = this.config.cwd ?? process.cwd();
    let includeProject = false;
    try {
      includeProject = (await resolveTrustStatus(cwd)) === 'always';
    } catch (err) {
      console.error(`[claude-native:${this.workflowId.slice(0, 8)}] project-trust lookup failed; suppressing project hooks:`, err);
    }
    const found = await discoverHooks(cwd, { includeProject });
    if (found.suppressedProjectFiles.length > 0) {
      this.emit('system_notice', `[PROJECT TRUST] Project hooks not loaded (repo not trusted): ${found.suppressedProjectFiles.join(', ')}. Trust the repo, then reopen the tab to enable them.`);
    }
    return { byEvent: found.byEvent };
  }

  // The common hook input fields Claude Code sends, plus Arco's workflow_id.
  // transcript_path is this tab's event log (JSON lines in Arco's own format,
  // written in the background, so it can lag the current turn as Claude
  // Code's transcript can). During a Task child's turn the hooks also get
  // agent_id and agent_type, and transcript_path is the parent's log.
  private hookInput(extra: Record<string, unknown>): Record<string, unknown> {
    const sub = this.subagentTurnPending ? this.config.claudeNativeSubagent : undefined;
    return {
      session_id: sub?.parentWorkflowId ?? this.workflowId,
      transcript_path: this.transcriptPath(sub?.parentWorkflowId ?? this.workflowId),
      cwd: this.config.cwd ?? process.cwd(),
      permission_mode: this.planMode ? 'plan' : 'default',
      workflow_id: this.workflowId,
      ...(sub ? { agent_id: this.workflowId, agent_type: sub.agentType } : {}),
      ...extra,
    };
  }

  private transcriptPath(workflowId: string): string {
    return join(this.config.persistenceCwd ?? this.config.cwd ?? process.cwd(), '.arco', 'workflows', workflowId, 'events.jsonl');
  }

  // Notification hooks run in the background; their exit code, output and
  // stderr are ignored, as in Claude Code. Only a hook that could not start
  // is reported.
  private fireNotification(type: 'permission_prompt' | 'idle_prompt', message: string, title: string): void {
    if (!this.hooks.byEvent.Notification?.length) return;
    const cwd = this.config.cwd ?? process.cwd();
    void fireHooks(this.hooks, 'Notification', type, this.hookInput({ message, title, notification_type: type }), this.hookRunOpts(cwd, this.hookLifetime.signal))
      .then((results) => this.reportHooks('Notification', results, evaluateHooks('Notification', type, [])))
      .catch(() => { /* reported through the results */ });
  }

  private clearIdleNotification(): void {
    if (this.idleNotifyTimer) clearTimeout(this.idleNotifyTimer);
    this.idleNotifyTimer = null;
  }

  // PreCompact hooks before COMPACT and FOLD, manual or automatic, matched
  // against the trigger. Exit 2, decision "block" or a failure with onFailure
  // "block" skips the compaction; the reason comes back for the notice.
  async preCompactBlock(trigger: 'manual' | 'auto', customInstructions: string | null = null): Promise<string | null> {
    if (!this.hooksLoaded) {
      this.hooks = await this.discoverTrustedHooks();
      this.hooksLoaded = true;
    }
    if (!this.hooks.byEvent.PreCompact?.length) return null;
    const v = await this.runHooks('PreCompact', trigger, { trigger, custom_instructions: customInstructions }, this.config.cwd ?? process.cwd(), this.hookLifetime.signal);
    if (v.blocks.length === 0) return null;
    return v.blocks.map((b) => `[${b.command}]: ${b.reason}`).join('\n').slice(0, 2000);
  }

  private hookRunOpts(cwd: string, abortSignal: AbortSignal): Parameters<typeof fireHooks>[4] {
    return {
      cwd,
      abortSignal,
      shells: this.shells,
      workflowId: this.workflowId,
      backgroundSignal: this.hookLifetime.signal,
      onBackground: (done) => this.onBackgroundHook(done),
      running: this.runningHooks,
    };
  }

  // Runs the hooks for one event, shows the operator what Claude Code shows
  // (non-blocking errors, systemMessage, not-run reasons, the PowerShell
  // notice) and returns the verdict.
  private async runHooks(event: HookEvent, target: string, extra: Record<string, unknown>, cwd: string, abortSignal: AbortSignal): Promise<HookVerdict> {
    const results = await fireHooks(this.hooks, event, target, this.hookInput(extra), this.hookRunOpts(cwd, abortSignal));
    const verdict = evaluateHooks(event, target, results);
    this.reportHooks(event, results, verdict);
    return verdict;
  }

  private reportHooks(event: string, results: HookFireResult[], verdict: HookVerdict): void {
    const blockedBy = new Set(verdict.blocks.filter((b) => b.via === 'failure').map((b) => b.command));
    for (const r of results) {
      if (r.shellNotice && !this.hooksNotRunReported.has(r.shellNotice)) {
        this.hooksNotRunReported.add(r.shellNotice);
        this.emit('system_notice', `[HOOKS] ${r.shellNotice}`);
      }
      if (!r.notRun || blockedBy.has(r.command ?? '') || this.hooksNotRunReported.has(r.notRun)) continue;
      this.hooksNotRunReported.add(r.notRun);
      this.emit('system_notice', `[HOOKS] A ${event} hook did not run, so the action went ahead. ${r.notRun}${r.command ? ` Hook: ${r.command.slice(0, 200)}` : ''}`);
    }
    for (const n of verdict.notices) this.emit('system_notice', `[HOOKS] ${n.slice(0, 1500)}`);
    // Claude Code discards systemMessage and continue on these events.
    if (event === 'PreCompact' || event === 'Notification') return;
    for (const m of verdict.systemMessages) this.emit('system_notice', `[HOOKS] ${m.slice(0, 2000)}`);
    if (verdict.stop) this.emit('system_notice', `[HOOKS] A ${event} hook stopped processing${verdict.stop.reason ? `: ${verdict.stop.reason.slice(0, 1000)}` : '.'}`);
  }

  // async: its additionalContext and systemMessage reach the model with the
  // next request. asyncRewake: exit 2 wakes the model with stderr (or stdout).
  private onBackgroundHook({ event, target, hook, result }: BackgroundHookDone): void {
    const label = event === 'UserPromptSubmit' || event === 'Stop' ? event : `${event}:${target}`;
    if (hook.asyncRewake === true) {
      if (result.exitCode !== 2) return;
      const said = (result.stderr.trim() || result.stdout.trim()).slice(0, 4000);
      const text = `${label} hook [${hook.command}] reported (asyncRewake):\n${said || '(no output)'}`;
      if (this.turnRunning) this.pendingHookContext.push({ text, wake: true });
      else this.hookWakeHandler?.(text);
      return;
    }
    const json = readHookStdout(result.stdout).json;
    if (!json) return;
    const hso = json.hookSpecificOutput && typeof json.hookSpecificOutput === 'object' ? json.hookSpecificOutput as Record<string, unknown> : {};
    for (const value of [hso.additionalContext, json.systemMessage]) {
      if (typeof value === 'string' && value.trim()) this.pendingHookContext.push({ text: `${label} hook [${hook.command}] (async):\n${value.slice(0, 10_000)}`, wake: false });
    }
  }

  // Hook text waiting for the model, as one block; empties the queue.
  private takeHookContext(): string | null {
    if (this.pendingHookContext.length === 0) return null;
    const text = this.pendingHookContext.map((c) => c.text).join('\n\n');
    this.pendingHookContext = [];
    return text;
  }

  // Operator clicks CANCEL / RSS guard / tab close. INTERRUPT & SEND keeps
  // background sub-agents running (keepBackground).
  cancel(opts: { keepBackground?: boolean } = {}): void {
    this.cancelCompaction();
    this.cancelRequested = true;
    try { this.tokenCountAbort?.abort(); } catch { /* already aborted */ }
    try { this.inFlight?.abort(); } catch { /* already aborted */ }
    try { this.toolAbort?.abort(); } catch { /* already aborted */ }
    // Reject any awaiting AskUserQuestion so the tool result returns the
    // abort path cleanly rather than orphaning the promise.
    this.settlePendingQuestion('turn cancelled');
    // DEBAG — reject any parked review gates so the tool loop unwinds cleanly
    // rather than orphaning the promise (mirrors the pendingQuestion drain).
    if (this.pendingGates.size > 0) {
      const gates = Array.from(this.pendingGates.values());
      this.pendingGates.clear();
      for (const g of gates) {
        try { g.reject(new Error('AbortError: turn cancelled')); } catch { /* ignore */ }
      }
    }
    this.cancelPendingTasks(opts.keepBackground !== true);
  }

  // Foreground children end with the turn; background children only when
  // `includeBackground` (STOP, close, dispose).
  private cancelPendingTasks(includeBackground = false): void {
    const kept = (id: string) => !includeBackground && this.backgroundTaskIds.has(id);
    if (includeBackground) {
      this.backgroundLife.abort();
      this.backgroundLife = new AbortController();
      setMaxListeners(0, this.backgroundLife.signal);
    }
    // Settle before the parent error/result unwires lifecycle forwarding.
    const active = [...this.unsettledTasks.keys()].filter((id) => !kept(id));
    for (const taskId of active) {
      const task = this.unsettledTasks.get(taskId)!;
      this.emitTaskEvent('task_status', { taskId, toolUseId: task.toolUseId, phase: 'cancelled', elapsedMs: Date.now() - task.startedAt, summary: 'Cancelled.' });
      this.unsettledTasks.delete(taskId);
    }
    this.taskTurn.abort();
    for (const [id, request] of this.taskRequests) if (!kept(id)) request.abort();
    for (const id of active) {
      try { this.tasksByTaskId.get(id)?.cancel(); } catch { /* already gone */ }
    }
  }

  // A background child's lifecycle event can arrive between turns, when the
  // turn's listeners are unwired; it then goes straight to the workflow.
  private emitTaskEvent(event: 'task_started' | 'task_status', data: Record<string, unknown>): void {
    const id = typeof data.taskId === 'string' ? data.taskId : '';
    if (this.backgroundTaskIds.has(id) && !this.turnRunning) {
      this.workflowEventBroadcast({ type: event, workflowId: this.workflowId, ...data } as ServerMessage);
      return;
    }
    this.emit(event, data);
  }

  // docs/PROVIDERS.md "Background sub-agents": children settling within two
  // seconds of each other share one notice. A STOP or close sends none.
  private noteBackgroundSettled(taskId: string, description: string, phase: 'done' | 'error' | 'cancelled', text: string): void {
    const LIMIT = 16 * 1024;
    const body = text.length <= LIMIT ? text : `${text.slice(0, LIMIT)}\n[${text.length - LIMIT} more characters: read them with TaskOutput ${taskId}, or open the sub-agent's tab.]`;
    const outcome = phase === 'done' ? 'finished' : phase === 'error' ? 'failed' : 'was cancelled';
    this.backgroundNotices.push(`Background sub-agent ${outcome}: ${description} (${taskId})\n${body || '(no reply)'}`);
    if (this.backgroundNoticeTimer) return;
    this.backgroundNoticeTimer = setTimeout(() => this.flushBackgroundNotices(), this.backgroundNoticeGatherMs);
    this.backgroundNoticeTimer.unref?.();
  }

  private flushBackgroundNotices(): void {
    this.backgroundNoticeTimer = null;
    const notices = this.backgroundNotices.splice(0);
    if (!notices.length) return;
    const head = notices.length === 1 ? notices[0].split('\n', 1)[0] : `${notices.length} background sub-agents settled.`;
    this.taskNoticeHandler?.(notices.length === 1 ? notices[0] : `${head}\n\n${notices.join('\n\n')}`);
  }

  // Starts a background child and returns at once; the result arrives later
  // as a notice (noteBackgroundSettled).
  private startBackgroundTask(args: { description: string; prompt: string; subagentType?: string; model?: string; toolUseId: string }): string {
    const requestId = `task-${crypto.randomUUID()}`;
    this.backgroundTaskIds.add(requestId);
    const life = this.backgroundLife;
    void this.handleSpawnTask({ ...args, requestId, background: true }).then(
      (text) => ({ text, phase: /^\[error\] Task /.test(text) ? 'error' as const : / the operator cancelled this sub-agent\./.test(text) ? 'cancelled' as const : 'done' as const }),
      (err: unknown) => ({ text: err instanceof Error ? err.message : String(err), phase: /AbortError/.test(String(err)) ? 'cancelled' as const : 'error' as const }),
    ).then(({ text, phase }) => {
      this.backgroundTaskIds.delete(requestId);
      if (life.signal.aborted) return;
      this.noteBackgroundSettled(requestId, args.description, phase, text);
    });
    return `Task ${requestId} is running in the background: ${args.description}. Continue with other work; a notice with its result arrives when it finishes. TaskOutput ${requestId} reads its progress. Do not wait for it or start it again.`;
  }

  async dispose(): Promise<void> {
    this.cancel();
    if (this.backgroundNoticeTimer) { clearTimeout(this.backgroundNoticeTimer); this.backgroundNoticeTimer = null; }
    this.backgroundNotices = [];
    this.clearIdleNotification();
    this.hookLifetime.abort();
    // Kill any leftover background shells, and wait below until they have ended.
    const shellsEnding: Promise<void>[] = [];
    for (const reg of this.shells.byId.values()) {
      try { reg.kill(); } catch { /* gone */ }
      if (reg.ended) shellsEnding.push(reg.ended);
    }
    this.shells.byId.clear();
    this.tasksByTaskId.clear();
    // §E1 (E1-Native) — force-close every open MCP session. dispose is the sole
    // teardown path (disposeClaudeNativeWorker on tab close + after
    // handoff_complete); a leaked stdio child would otherwise outlive the
    // worker. cancel() above does NOT touch sessions — they persist across
    // operator turns by design — so this is where the children actually die.
    this.closeMcpSessions();
    this.client = null;
    this.messages = [];
    this.replayed = false;
    // Background hooks (async, asyncRewake, Notification) have no timeout and
    // run_in_background shells run until they finish, so dispose waits until
    // the kills above have ended every hook and shell process tree: a leftover
    // process would keep running and, on Windows, keep the project folder in
    // use. Capped so a stuck taskkill cannot hold dispose forever.
    const ending = [...this.runningHooks, ...shellsEnding];
    if (ending.length > 0) {
      let capTimer: NodeJS.Timeout | undefined;
      const capped = await Promise.race([
        Promise.all(ending).then(() => false),
        new Promise<boolean>((resolve) => { capTimer = setTimeout(() => resolve(true), PROCESS_EXIT_WAIT_MS); }),
      ]);
      if (capTimer) clearTimeout(capTimer);
      if (capped) console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] hook or shell processes still ending ${PROCESS_EXIT_WAIT_MS}ms after dispose`);
    }
  }

  // Defense-in-depth before every messages.create. Anthropic rejects with
  // `400 invalid_request_error: tool_use ids were found without tool_result
  // blocks immediately after` when the model's prior assistant turn carried
  // `tool_use` blocks and the next user message lacks the paired
  // `tool_result`s. The canonical way this happens: a prior turn was
  // cancelled (operator CANCEL, RSS guard, tab close, `inFlight.abort()`)
  // AFTER the assistant emitted tool_use blocks but BEFORE `runTurn`'s
  // tool-dispatch loop pushed the matching `user(tool_result)` user message
  // (see the `Worker killed` early returns in the tool loop). The trailing
  // orphan assistant message survives in `this.messages`, and the next turn —
  // operator prompt, handoff seed, reflection — appends a string-content
  // user message right after it, tripping Anthropic's pairing check on the
  // very next API round-trip. Replay-on-restart can't produce this state
  // (replayMessagesFromEvents skips tool_use entries entirely), so the
  // mitigation only matters for the in-memory mid-life state.
  //
  // We only handle the trailing-orphan tail case (the only shape our own
  // code paths can generate); a mid-array orphan would require an external
  // mutation that doesn't exist today. Drops are emitted to events.jsonl as
  // a `ctx_action` with `trigger:'recovery'` so transcript review can attribute
  // the mutation — silent context manipulation is a hard fence per
  // docs/GOTCHAS.md.
  private pruneOrphanToolUse(): { droppedAssistantMessages: number; droppedIds: string[] } {
    const droppedIds: string[] = [];
    let dropped = 0;
    while (this.messages.length > 0) {
      const last = this.messages[this.messages.length - 1];
      if (last.role !== 'assistant' || !Array.isArray(last.content)) break;
      // Orphan = an unpaired client tool_use (its tool_result would live in a
      // following user message that can never exist on a trailing assistant)
      // OR an unpaired server_tool_use (web_search / web_fetch) whose
      // *_tool_result belongs in THIS message but didn't stream in before an
      // interrupt/abort. The latter wedges every later messages.create with
      // Anthropic's "found without a corresponding web_search_tool_result"
      // 400, so it must be dropped here too — not just client tool_use.
      const ids = orphanToolUseIds(last.content as Array<{ type?: string; id?: string; tool_use_id?: string }>);
      if (ids.length === 0) break;
      droppedIds.push(...ids);
      this.messages.pop();
      dropped++;
    }
    return { droppedAssistantMessages: dropped, droppedIds };
  }

  // Early-return turn exits (hard stream error, mid-tool abort, iteration cap)
  // skip the normal end-of-turn `pruneServerToolEvidenceAfterTurn` at the
  // bottom of `runTurn`. If the aborted round left an assistant turn ending in
  // a server_tool_use (web_search / web_fetch) without its *_tool_result, that
  // orphan persists in `messages[]` and 400s every later request — the
  // recovery pruner only re-checks at the TOP of the NEXT turn, so a between-
  // turn `countTokens` / auto-compact would still hit it. Scrub on the way out
  // so the orphan never survives the turn. No-op on the normal path (the same
  // prune already ran) — `pruneServerToolEvidenceAfterTurn` removes all
  // server_tool_use blocks regardless of pairing, so unpaired ones go too.
  private scrubServerToolEvidenceOnAbort(turnMessageStart: number): void {
    // The ONLY caller that opts out of latest-assistant protection, and
    // deliberately so. An aborted round leaves a partial assistant message
    // Arco assembled from a truncated stream — not a completed response the
    // API would hold us to — and its dangling `server_tool_use` (no matching
    // result) is itself a guaranteed 400 on the next request. So the edit is
    // mandatory here, where after a *settled* turn it is forbidden. If
    // Anthropic ever objects to this scrub, `isThinkingBindingError` catches
    // it and the worker strips thinking and retries; leaving the orphan in
    // place has no recovery at all.
    const scrub = pruneServerToolEvidenceAfterTurn(
      this.messages as Array<{ role?: string; content?: unknown }>,
      turnMessageStart,
      { protectLatestAssistant: false },
    );
    if (scrub.blocks > 0) {
      console.log(
        `[claude-native:${this.workflowId.slice(0, 8)}] aborted turn: scrubbed ${scrub.blocks} server-tool block(s) ` +
        `(${scrub.bytes} bytes) so an orphan server_tool_use can't wedge the next request`,
      );
    }
  }

  // Anthropic rejects `text` content blocks with an empty string and `image`
  // blocks with empty base64 data. The common text source is an image-only
  // operator turn: older Arco builds appended `[image, {type:'text',
  // text:''}]`. The image source is a 0-byte upload encoded to `data: ''`
  // buildImageBlock now guards, but a poisoned block already in messages[]
  // would otherwise make later requests fail. Scrub just
  // before each API call so live workers recover without a process restart.
  // Same pass repairs over-cap / mistyped image blocks (repairImageBlock):
  // buildImageBlock now refuses them, but one already in history would 400
  // every later request exactly like the empty image did.
  private scrubEmptyTextContent(): { droppedTextBlocks: number; droppedImageBlocks: number; patchedEmptyMessages: number; patchedToolResults: number; replacedOversizedImages: number; retypedImages: number } {
    let droppedTextBlocks = 0;
    let droppedImageBlocks = 0;
    let patchedEmptyMessages = 0;
    let patchedToolResults = 0;
    let replacedOversizedImages = 0;
    let retypedImages = 0;
    const isEmptyImage = (b: Record<string, unknown>): boolean =>
      b.type === 'image' && isRecord(b.source) && b.source.type === 'base64' && b.source.data === '';
    // Returns a replacement text block for an over-cap image, else null
    // (retyping happens in place).
    const repairImage = (b: Record<string, unknown>): AnyContentBlock | null => {
      const r = repairImageBlock(b, nativeMediaLimits(lookupCtx(this.capModel()), this.client?.baseURL));
      if (r.action === 'retyped') retypedImages++;
      if (r.action !== 'replace') return null;
      replacedOversizedImages++;
      return { type: 'text', text: r.text };
    };

    // Tail only (docs/PROVIDERS.md): everything before
    // sentThrough was accepted by a successful request as-is.
    for (const msg of this.unsentTail()) {
      if (typeof msg.content === 'string') {
        if (msg.content.length === 0) {
          msg.content = '[empty message omitted by Arco]';
          patchedEmptyMessages++;
        }
        continue;
      }

      const next: AnyContentBlock[] = [];
      for (const block of msg.content as Array<unknown>) {
        if (!isRecord(block)) {
          next.push(block as AnyContentBlock);
          continue;
        }
        if (block.type === 'text' && block.text === '') {
          droppedTextBlocks++;
          continue;
        }
        if (isEmptyImage(block)) {
          droppedImageBlocks++;
          continue;
        }
        const imageReplacement = repairImage(block);
        if (imageReplacement) {
          next.push(imageReplacement);
          continue;
        }
        if (block.type === 'tool_result' && block.content === '') {
          block.content = '(no output)';
          patchedToolResults++;
        } else if (block.type === 'tool_result' && Array.isArray(block.content)) {
          const content = block.content as Array<unknown>;
          const filtered = content.filter((sub) => {
            if (!isRecord(sub)) return true;
            if (sub.type === 'text' && sub.text === '') { droppedTextBlocks++; return false; }
            if (isEmptyImage(sub)) { droppedImageBlocks++; return false; }
            return true;
          }).map((sub) => (isRecord(sub) ? repairImage(sub) ?? sub : sub));
          block.content = filtered.length > 0 ? filtered : '(no output)';
          if (filtered.length === 0) patchedToolResults++;
        }
        next.push(block as AnyContentBlock);
      }

      if (next.length === 0) {
        msg.content = '[empty message omitted by Arco]';
        patchedEmptyMessages++;
      } else if (next.length !== msg.content.length || next.some((b, i) => b !== (msg.content as unknown[])[i])) {
        msg.content = next;
      }
    }

    return { droppedTextBlocks, droppedImageBlocks, patchedEmptyMessages, patchedToolResults, replacedOversizedImages, retypedImages };
  }

  // Anthropic rejects an assistant message whose content array ENDS with a
  // `thinking` / `redacted_thinking` block (`messages.N: The final block in an
  // assistant message cannot be 'thinking'`). With interleaved thinking, Opus
  // 4.8 frequently emits a round whose last streamed block is a thinking block
  // (it reasons after its final tool_use / text, then the response ends). We
  // push round.contentBlocks verbatim into history, so that trailing thinking
  // becomes a landmine: any later resend re-validates the whole history and
  // 400s on that earlier message (observed as `messages.15: …` mid-turn, 3 min
  // into a heavy research turn). Strip the contiguous trailing run of thinking
  // blocks from every assistant message before each request. Thinking blocks
  // that PRECEDE a tool_use / text are kept (with signatures) for reasoning
  // continuity — only the trailing run, which the API forbids keeping anyway,
  // is removed. A pure-thinking message (no other blocks) is replaced with a
  // placeholder text block so it stays valid.
  // Messages not yet validated by a successful request. sentThrough can exceed
  // the length after a trailing pop (orphan prune / system pop) — clamp.
  private unsentTail(): MessageParam[] {
    const from = Math.min(this.sentThrough, this.messages.length);
    return this.messages.slice(from);
  }

  private stripTrailingThinkingBlocks(): { strippedMessages: number; strippedBlocks: number } {
    let strippedMessages = 0;
    let strippedBlocks = 0;
    for (const msg of this.unsentTail()) {
      if (msg.role !== 'assistant' || !Array.isArray(msg.content)) continue;
      const res = stripTrailingThinkingFromContent(msg.content as Array<{ type?: string }>);
      if (res.stripped > 0) {
        msg.content = res.content as unknown as AnyContentBlock[];
        strippedMessages++;
        strippedBlocks += res.stripped;
      }
    }
    return { strippedMessages, strippedBlocks };
  }

  // True (and 'Worker killed' emitted) when cancel() landed while runTurn was
  // awaiting startup work — see cancelRequested.
  private cancelledDuringStartup(): boolean {
    if (!this.cancelRequested) return false;
    this.emit('error', 'Worker killed');
    this.inFlight = null;
    this.toolAbort = null;
    return true;
  }

  // An interrupt during auth/hooks must not silently lose a queued correction.
  turnInputAccepted = false;
  // The request that started the running turn (text plus attachment
  // references, byte-capped). An in-turn compaction keeps it word for word:
  // in a long turn the kept tail holds tool rounds, and a turn whose model
  // wrote no text between tool calls would otherwise keep the request only
  // inside the summary.
  private turnOpeningRequest: KeptRequest | null = null;
  // Where the running turn's own messages start; a compaction moves it.
  private turnMessageStart = 0;

  private retiredImagesThisTurn = 0;
  private retiredDocumentsThisTurn = 0;

  private flushMediaRetirementNotice(): void {
    const notice = mediaRetirementNotice(this.retiredImagesThisTurn, this.retiredDocumentsThisTurn);
    this.retiredImagesThisTurn = 0;
    this.retiredDocumentsThisTurn = 0;
    if (notice) this.emit('system_notice', notice);
  }

  override emit(event: string | symbol, ...args: unknown[]): boolean {
    // The adapter unwires on result/error, so deliver the aggregate first.
    if (event === 'result' || event === 'error') { this.cancelPendingTasks(false); this.flushMediaRetirementNotice(); }
    return super.emit(event, ...args);
  }

  private async admitMedia(pending: unknown, result: ImageReadResult, origin: 'tool' | 'attachment' = 'tool'): Promise<ImageReadResult> {
    const limits = nativeMediaLimits(lookupCtx(this.capModel()), this.client?.baseURL);
    // Attachment and tool preparation happen between API requests. Retirement
    // builds new objects; the previous request's history is never edited.
    let protectedRoundStart = this.messages.length;
    for (let index = this.messages.length - 1; index >= 0; index--) {
      const message = this.messages[index];
      if (message.role !== 'assistant') continue;
      if (Array.isArray(message.content) && message.content.some(block => block.type === 'tool_use')) protectedRoundStart = index;
      break;
    }
    const retained = await retainNewestMedia(this.messages, pending, result, limits, protectedRoundStart);
    if (retained.history !== this.messages) {
      this.messages = retained.history;
      this.resetPrefixFreeze('media-retention');
    }
    if (retained.pending !== pending && Array.isArray(pending) && Array.isArray(retained.pending)) pending.splice(0, pending.length, ...retained.pending);
    this.retiredImagesThisTurn += retained.imagesReplaced;
    this.retiredDocumentsThisTurn += retained.documentsReplaced;
    return admitImageResult(this.messages, pending, result, origin, limits);
  }

  async runTurn(prompt: string): Promise<void> {
    this.cancelPendingTasks();
    this.taskTurn = new AbortController();
    this.taskStartsThisTurn = 0;
    this.approvedTaskModels.clear();
    setMaxListeners(0, this.taskTurn.signal);
    this.retiredImagesThisTurn = 0;
    this.retiredDocumentsThisTurn = 0;
    this.turnRunning = true;
    this.hookStopRequested = null;
    this.clearIdleNotification();
    const subagentTurn = this.subagentTurnPending;
    try {
      await this.runTurnInner(prompt);
    } finally {
      this.cancelPendingTasks();
      this.flushMediaRetirementNotice();
      this.turnRunning = false;
      this.subagentTurnPending = false;
      // idle_prompt: the turn finished and nothing was sent for a while. Not
      // after a cancel, and not for a Task child's own turn.
      if (!subagentTurn && !this.cancelRequested && this.hooks.byEvent.Notification?.length) {
        this.idleNotifyTimer = setTimeout(() => {
          this.idleNotifyTimer = null;
          this.fireNotification('idle_prompt', 'Claude is waiting for your input', 'Claude Code');
        }, this.notifyDelays.idleMs);
        this.idleNotifyTimer.unref?.();
      }
      // An asyncRewake report that arrived during the turn and was not sent
      // with a later request wakes the model now.
      const wakes = this.pendingHookContext.filter((c) => c.wake);
      if (wakes.length > 0) {
        this.pendingHookContext = this.pendingHookContext.filter((c) => !c.wake);
        this.hookWakeHandler?.(wakes.map((w) => w.text).join('\n\n'));
      }
    }
  }

  private async runTurnInner(prompt: string): Promise<void> {
    // Reset synchronously, before the first await: the adapter calls runTurn
    // from spawn() and any kill() can only land after this line.
    this.cancelRequested = false;
    this.urlReadsThisTurn = 0;
    this.turnInputAccepted = false;
    try {
      await this.refreshHandoffHistory();
      if (this.cancelledDuringStartup()) return;
      const taskDefaults = await readSettings(this.config.cwd).catch(() => undefined);
      if (this.cancelledDuringStartup()) return;
      this.taskPolicy = resolveNativeSubagents(taskDefaults?.nativeSubagents, this.config.nativeSubagents);
      await this.ensureStarted();
    } catch (err) {
      const accountRef = this.config.providerAccountRef;
      if (err instanceof ClaudeNativeAccountUnavailableError) {
        this.emit('system_notice', `[AUTH:claude] ${err.message}`, { transport: 'native', accountRef, accountUnavailable: true });
        this.emit('error', 'claude account unavailable');
        return;
      }
      try { this.authRecovery = { transport: 'native', ...(accountRef ? { accountRef } : {}), binding: nativeCredentialBinding(await loadTokens(accountRef), accountRef) }; }
      catch { this.authRecovery = { transport: 'native', ...(accountRef ? { accountRef } : {}) }; }
      // Pre-flight auth surface: emit the [AUTH:claude] sentinel so the
      // chat renderer offers RE-LOGIN instead of a raw error string.
      if (err instanceof ClaudeNativeNoAuthError) {
        markClaudeAuthProblem('not authenticated', accountRef); // A2 — phone banner + notice
        this.emit('system_notice', '[AUTH:claude] Claude Native is not authenticated. Re-login to continue.', this.authRecovery);
        this.emit('error', 'claude auth required');
        return;
      }
      const detail = err instanceof Error ? err.message : String(err);
      markClaudeAuthProblem(detail, accountRef); // A2 — pre-flight refresh failure
      this.emit('system_notice', `[AUTH:claude] Claude Native auth failed: ${detail}. Re-login to continue.`, this.authRecovery);
      this.emit('error', 'claude auth failed');
      return;
    }
    if (this.cancelledDuringStartup()) return;
    // §E1 (E1-Native) — reconcile MCP sessions against the operator's current
    // allowlist BEFORE buildToolDefs runs in the loop below, so the tool defs
    // reflect this turn's allowed servers. Best-effort: a failed reconcile must
    // not abort the turn — the worst case is a server's tools are absent this
    // turn (connectServer itself never throws; this guard covers anything else).
    try {
      await this.reconcileMcpSessions();
    } catch (err) {
      console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] mcp session reconcile failed:`, err);
    }
    if (this.cancelledDuringStartup()) return;

    this.readSet = new Set();
    this.resentAfterRejection = false;
    this.forcedAuthRefreshThisTurn = false; // A1 — one forced refresh per turn
    this.partialReadSet.clear(); // H62 — partial-read tracking re-arms each turn
    // The strip-and-retry recovery for a preserved-thinking 400 re-arms per
    // turn. Within a turn it stays one-shot (retries are bounded by `attempt`),
    // but a worker that self-healed once must not be left defenceless for the
    // rest of its life — that turned a recoverable 400 into a dead tab.
    this.bindingStripUsed = false;
    this.todos = [];
    // docs/PROVIDERS.md - fact-force gate re-arms every turn.
    // `filesEditedThisTurn` carries cross-tool-call state within one turn
    // only; clearing here is the single load-bearing reset (every
    // operator-initiated turn flows through runTurn). Cancel paths return
    // before mutating this set, so a cancelled turn leaves the prior
    // turn's set in place — defensible because the gate engages on the
    // NEXT operator message regardless.
    this.filesEditedThisTurn.clear();

    // Operator-initiated plan-mode entry. Dispatcher sets this on the
    // upcoming turn's WorkerConfig when the inline composer toggle was
    // armed; we flip the gate here so the first messages.create runs with
    // Write/Edit refused. The model is independently nudged (via
    // appendSystemPrompt) to call EnterPlanMode — when it does, that path
    // overwrites the same flag and drives the plan_set broadcast normally.
    if (this.config.claudeNativePlanModeArmed === true) {
      this.planMode = true;
    }

    // UserPromptSubmit hooks run before the first messages.create. Exit 2 or
    // decision "block" (or continue:false) rejects the prompt and shows the
    // reason to the operator only; other non-zero exits are non-blocking
    // errors. additionalContext and plain stdout ride with the prompt.
    const ups = await this.runHooks('UserPromptSubmit', 'UserPromptSubmit',
      { prompt, project_dir: this.config.cwd ?? '' },
      this.config.cwd ?? process.cwd(), this.makeAbortSignal('toolAbort'));
    if (ups.blocks.length > 0 || ups.stop) {
      const why = ups.blocks.length > 0 ? ups.blocks.map((b) => b.reason).join('\n') : (ups.stop?.reason || 'a hook stopped processing');
      this.emit('system_notice', `UserPromptSubmit hook blocked the prompt: ${why.slice(0, 1500)}${ups.suppressOriginalPrompt ? '' : `\nOriginal prompt: ${prompt.slice(0, 2000)}`}`);
      this.emit('error', 'turn aborted by UserPromptSubmit hook');
      return;
    }
    if (this.cancelledDuringStartup()) return;

    // Drop any trailing orphan assistant(tool_use) before appending the
    // operator's user message — see pruneOrphanToolUse for the rationale.
    // Most turns are no-ops; only fires when a prior turn returned
    // mid-tool-dispatch (cancel / abort / fatal). Emit a ctx_action so the
    // operator can see what we removed.
    const pruned = this.pruneOrphanToolUse();
    if (pruned.droppedAssistantMessages > 0) {
      this.workflowEventBroadcast({
        type: 'ctx_action',
        workflowId: this.workflowId,
        action: 'prune_orphan_tool_use',
        trigger: 'recovery',
        detail: `dropped ${pruned.droppedAssistantMessages} orphan assistant message(s) before turn; unpaired tool_use ids: ${pruned.droppedIds.join(', ')}`,
      });
    }

    // Mirror recovery: a `*_tool_result` whose `server_tool_use` is gone 400s
    // every later request just as permanently, and neither orphan detector
    // above looks in that direction. `pruneServerToolEvidenceAfterTurn` no
    // longer produces the shape, so this is a no-op on every healthy turn —
    // it exists so no future path can wedge a worker for good.
    const dangling = stripDanglingServerToolResults(this.messages as Array<{ role?: string; content?: unknown }>);
    if (dangling.blocks > 0) {
      this.workflowEventBroadcast({
        type: 'ctx_action',
        workflowId: this.workflowId,
        action: 'prune_orphan_tool_use',
        trigger: 'recovery',
        detail: `dropped ${dangling.blocks} server-tool result block(s) with no matching server_tool_use before turn; tool_use ids: ${dangling.ids.join(', ')}`,
      });
    }

    // Append the operator's message. Image attachments become first-class
    // image content blocks (Anthropic supports png/jpeg/gif/webp via base64);
    // non-image attachments fold to `[attached file: ...]` text refs.
    // A role:'system' message directly followed by a user message is a 400;
    // trailing ones are only left behind when the round after them never
    // produced an assistant turn (abort / orphan prune). Nothing later is
    // bound to them, and the prefix diff re-appends whatever they carried.
    const poppedSystem = popTrailingSystemMessages(this.messages);
    if (poppedSystem > 0) console.log(`[claude-native:${this.workflowId.slice(0, 8)}] popped ${poppedSystem} trailing role:system message(s) before operator turn`);
    const attached = await nativeAttachmentContent(prompt, this.config.attachments, this.messages, this.inFlight?.signal, (pending, result, origin) => this.admitMedia(pending, result, origin), this.config.interactionMode === 'chat' && !this.config.voiceOperator);
    for (const notice of attached.notices) this.emit('system_notice', notice);
    this.messages.push({ role: 'user', content: attached.content });
    this.turnInputAccepted = true;
    this.turnOpeningRequest = keptRequestText(prompt, this.config.interactionMode === 'chat' && !this.config.voiceOperator ? this.config.attachments?.map(path => basename(path)) : this.config.attachments);
    this.inTurnCompact = { fired: false, warned: false };
    // UserPromptSubmit context and waiting async hook output ride with the
    // operator's message (never in `system`, so the cached prefix is kept).
    const promptHookText = [
      ...ups.context.map((c) => `UserPromptSubmit hook additional context:\n${c.slice(0, 10_000)}`),
      ...(() => { const t = this.takeHookContext(); return t ? [t] : []; })(),
    ].join('\n\n');
    if (promptHookText) appendTextToLastUserMessage(this.messages, promptHookText);
    // docs/PROVIDERS.md - per-turn operator notice (mailbox
    // depth, plan-mode arm). Lives on the user turn, never in `system`, and is
    // never removed: rebuilding it next turn would be a prefix edit.
    if (this.config.turnNotice && this.config.turnNotice.trim().length > 0) {
      appendTextToLastUserMessage(this.messages, this.config.turnNotice.trim());
      this.workflowEventBroadcast({
        type: 'ctx_action',
        workflowId: this.workflowId,
        action: 'turn_notice',
        trigger: 'operator',
        detail: `appended ${Buffer.byteLength(this.config.turnNotice, 'utf8')}-byte per-turn notice to the operator message (kept in history)`,
      });
    }

    const startMs = Date.now();
    this.currentTurnId = startMs;
    // H9 — fresh loop counters for this turn (primary_turn_started boundary).
    this.toolLoopGuard.reset();
    let totalUsage: Record<string, number> | undefined;
    // Track the LATEST round's prompt size separately. mergeUsage sums across
    // rounds, which is right for billing/output but wrong for context-fill:
    // the size of the prompt the model saw is the LAST round's, and for a
    // round that ran server tools it is the last PASS of that round, never
    // the round's summed usage (usageContext.ts).
    let lastRoundPrompt: RoundPromptMeasure | undefined;
    let stopReason: string | null = null;
    let finalText = '';
    // Opus-5 plan Phase 3 — carry the LAST round's stop_details so the
    // refusal branch below can name the category/explanation.
    let stopDetails: StopDetails | null = null;

    // docs/PROVIDERS.md - index where this turn's appended messages
    // start, so the end-of-turn telemetry walk only counts blocks added on
    // this turn (not the entire session).
    this.turnMessageStart = this.messages.length - 1;

    let iterations = 0;
    let pendingTaskSteers: SteerItem[] = [];
    let stopHookContinuations = 0;
    while (iterations++ < MAX_TOOL_TURNS) {
      const fit = await this.fitNextRequest();
      if (fit === 'cancelled') this.emit('error', 'Worker killed');
      const round = fit === 'fits' ? await this.streamOneRound() : null;
      if (!round) {
        // hard error; already emitted
        this.scrubServerToolEvidenceOnAbort(this.turnMessageStart);
        this.inFlight = null;
        this.toolAbort = null;
        return;
      }
      if (pendingTaskSteers.length) { this.config.onSteerDelivered?.(pendingTaskSteers); pendingTaskSteers = []; }
      stopReason = round.stopReason;
      finalText = round.text;
      stopDetails = round.stopDetails ?? null;
      totalUsage = mergeUsage(totalUsage, billableRoundUsage(round.usage, round.usageIterations));
      if (round.usage) lastRoundPrompt = roundPromptTokens(round);

      // Re-emit init with the *echoed* model on the first round-trip so the
      // chat header upgrades from the requested ID to the canonical one
      // Anthropic actually ran. Mirrors the CLI's primary_model surface;
      // WorkerManager's init handler broadcasts worker_model → primary_model.
      if (round.echoedModel && round.echoedModel !== this.echoedModelEmitted) {
        this.echoedModelEmitted = round.echoedModel;
        this.emit('init', { model: round.echoedModel, sessionId: undefined });
        // Opus-5 plan Phase 2 — adopt the echo for capability lookups and,
        // when it differs from the requested id (alias tab), make the
        // resolution durable: a model_resolved event in events.jsonl (the
        // explicit release signal) + meta.resolvedModelId (turn-1 capability
        // fidelity after a restart). Persist is fire-and-forget — a failed
        // write must never break the turn.
        this.servedModel = round.echoedModel;
        this.servedModelFor = this.config.model;
        if (round.echoedModel !== this.config.model) {
          this.workflowEventBroadcast({
            type: 'model_resolved',
            workflowId: this.workflowId,
            requested: this.config.model,
            served: round.echoedModel,
          });
          const metaCwd = this.config.persistenceCwd ?? this.config.cwd;
          if (metaCwd && isClaudeModelAlias(this.config.model)) {
            void setResolvedModelId(metaCwd, this.workflowId, round.echoedModel).catch((err) => {
              console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] resolvedModelId persist failed:`, err instanceof Error ? err.message : err);
            });
          }
        }
      }

      // Push the assistant turn to history (preserves thinking signatures
      // for verifiable reasoning continuity).
      this.messages.push({ role: 'assistant', content: round.contentBlocks });
      const sentPrompt = round.usage && !endsWithServerResult(round.contentBlocks) ? roundPromptTokens(round).tokens : undefined;
      this.noteMeasuredPrompt(sentPrompt === undefined ? undefined : sentPrompt + (round.usage?.output_tokens ?? 0));

      // Decide whether to continue the client-tool loop by the WORK Arco
      // itself must do — not by stop_reason alone. Opus 4.8 can return
      // stop_reason 'end_turn' for responses that still carry an unexecuted
      // client tool_use; gating on stop_reason alone abandons the client tool
      // and leaves an orphaned tool_use.
      //
      // Important distinction: Anthropic server tools (web_search / web_fetch)
      // are NOT Arco-dispatched tools. The API executes them internally; per
      // the server-tool contract, their result appears in the same assistant
      // turn. The documented "resend assistant content as-is" path is
      // stop_reason === 'pause_turn'. Do not treat a bare server_tool_use under
      // end_turn as pending work to loop on — that re-feeds the same server-tool
      // call and makes Opus 4.8 over-search instead of settling, which diverges
      // from Claude Code's behavior.
      // Gating on stop_reason alone silently abandons the tools: the model
      // narrates intent, the tool calls show in Activity, but nothing runs
      // (`tools 0B`) and the orphaned client tool_use is pruned next turn.
      if (!shouldContinueNativeToolLoop(round.contentBlocks, stopReason)) {
        // Stop (SubagentStop for a Task child's turn) hooks: exit 2, decision
        // "block" or additionalContext keep the model working with the reason
        // as its next instruction, at most STOP_HOOK_BLOCK_CAP times in a row.
        const feedback = await this.runStopHooks(round.text, stopReason, stopHookContinuations);
        if (feedback === null) break;
        stopHookContinuations += 1;
        const extra = this.takeHookContext();
        this.messages.push({ role: 'user', content: [{ type: 'text', text: extra ? `${feedback}\n\n${extra}` : feedback }] as unknown as AnyContentBlock[] });
        continue;
      }
      if (round.contentBlocks.some((b) => b.type === 'tool_use')) stopHookContinuations = 0;

      // ── Tool-use round-trip ──
      this.toolAbort = new AbortController();
      const toolResults: Array<{ type: 'tool_result'; tool_use_id: string; content: ToolResultContent; is_error?: boolean }> = [];
      // Task children run in isolated child workflows with no shared
      // filesystem/process state, so concurrent dispatch is safe and
      // turns "write four docs in parallel" into actual parallelism.
      // Everything else stays sequential — Write/Edit/Bash can have
      // ordering requirements within a turn.
      const taskBlocks: ToolUseBlock[] = [];
      const otherBlocks: ToolUseBlock[] = [];
      for (const block of round.contentBlocks) {
        if (block.type !== 'tool_use') continue;
        if (block.name === 'Task') taskBlocks.push(block);
        else otherBlocks.push(block);
      }
      let batchAllowed: boolean;
      try {
        batchAllowed = await this.approveTaskBatch(taskBlocks);
      } catch (err) {
        if (this.taskTurn.signal.aborted || this.inFlight?.signal.aborted) {
          this.emit('error', 'Worker killed');
          this.scrubServerToolEvidenceOnAbort(this.turnMessageStart);
          this.inFlight = null;
          this.toolAbort = null;
          return;
        }
        this.taskBatchRefusal = `Task not started: approval failed (${err instanceof Error ? err.message : String(err)}).`;
        batchAllowed = false;
      }
      const taskPromises = taskBlocks.map((block) => batchAllowed
        ? this.dispatchTool(block).then((result) => ({ block, result }))
        : Promise.resolve({ block, result: { text: this.taskBatchRefusal, content: undefined, isError: true } }),
      );
      // H9 — in-turn loop guard. Set when the operator has armed hard-stop and a
      // tool tripped; handled (graceful abort) once this round's results are in.
      let loopStopRequested = false;
      for (const block of otherBlocks) {
        // A hook returned continue:false: the rest of this round does not run.
        if (this.hookStopRequested !== null) {
          toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: 'Not run: a hook stopped processing.', is_error: true });
          continue;
        }
        const result = await this.dispatchTool(block, toolResults);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: result.content ?? truncateOutput(result.text),
          ...(result.isError ? { is_error: true } : {}),
        });
        if (this.checkToolLoop(block, result)) loopStopRequested = true;
        if (this.inFlight?.signal.aborted) {
          this.emit('error', 'Worker killed');
          this.scrubServerToolEvidenceOnAbort(this.turnMessageStart);
          this.inFlight = null;
          this.toolAbort = null;
          return;
        }
      }
      const taskOutcomes = await Promise.all(taskPromises);
      for (const { block, result } of taskOutcomes) {
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: result.content ?? truncateOutput(result.text),
          ...(result.isError ? { is_error: true } : {}),
        });
        if (this.checkToolLoop(block, result)) loopStopRequested = true;
      }
      if (this.inFlight?.signal.aborted) {
        this.emit('error', 'Worker killed');
        this.scrubServerToolEvidenceOnAbort(this.turnMessageStart);
        this.inFlight = null;
        this.toolAbort = null;
        return;
      }
      // Only append a user(tool_result) turn when client tools actually ran.
      // When we continued for `pause_turn`, toolResults may be empty; pushing an
      // empty user message would 400 (and break the resend-as-is contract), so
      // skip it and let the assistant content alone drive the continuation.
      if (toolResults.length > 0) {
        // §2.2 — per-turn aggregate tool-result eviction. Cache-safe: rewrites
        // only THIS round's just-gathered results, before they are ever sent
        // (so no cache breakpoint has formed over them yet). Off unless the
        // operator arms ARCO_TOOL_EVICT — like clear_tool_uses it can spill a
        // result the model still needs. Cross-turn tail eviction lives in Fold.
        await this.maybeSpillTurnResults(round.contentBlocks, toolResults);
        const hookText = this.takeHookContext();
        const content = hookText ? [...toolResults, { type: 'text', text: hookText }] : toolResults;
        this.messages.push({ role: 'user', content: content as unknown as AnyContentBlock[] });
      }

      // A hook returned continue:false: end the turn now that every tool_use
      // of this round has its result.
      if (this.hookStopRequested !== null) {
        this.hookStopRequested = null;
        break;
      }

      // H9 — graceful hard-stop (armed only). The tool_results are appended above
      // (so no assistant tool_use is left orphaned), then we abort the turn the
      // same way the MAX_TOOL_TURNS overflow does. Reversible: the operator just
      // sends the next turn. Default 'warn' mode never sets this.
      if (loopStopRequested) {
        this.emit('error', 'tool-loop guard stopped the turn — a tool looped without progress (ARCO_TOOL_LOOP_GUARD=stop)');
        this.scrubServerToolEvidenceOnAbort(this.turnMessageStart);
        this.inFlight = null;
        this.toolAbort = null;
        return;
      }

      // Client results alone do not close a mixed server/client turn. Match
      // server results across assistant messages before adding ordinary user
      // input or replacing history; either would end an unresolved turn.
      const pendingServer = pendingServerTools(this.messages, this.turnMessageStart);
      if (pendingServer.length > 0) {
        const work = pendingServer.every((name) => name === 'web_search') ? 'web search finishes'
          : pendingServer.every((name) => name === 'web_fetch') ? 'web fetch finishes' : 'server tools finish';
        for (const item of this.config.peekSteer?.() ?? []) {
          if (this.heldSteerNotices.has(item)) continue;
          this.heldSteerNotices.add(item);
          this.emit('system_notice', `Message held until ${work}.`);
        }
        continue;
      }

      // In-turn auto-compaction at a clean boundary: every tool_use of this
      // round has its result and the next request has not been sent. Runs
      // before the steer drain so a steer lands after the compacted history.
      if (toolResults.length > 0) {
        const compacted = await this.maybeCompactInTurn(round);
        if (compacted === 'cancelled') {
          this.emit('error', 'Worker killed');
          this.scrubServerToolEvidenceOnAbort(this.turnMessageStart);
          this.inFlight = null;
          this.toolAbort = null;
          return;
        }
        // The rebuilt history starts this turn's own messages at the note.
        if (typeof compacted === 'number') this.turnMessageStart = compacted;
      }

      // Phase 5 hook — same placement as ollama.ts. Drained items become
      // role:'user' messages before the next round-trip. Steer attachments
      // get the same image-block treatment as the operator's first prompt.
      //
      // Only drain after a client tool_result turn. A `pause_turn` round ends
      // the history on an assistant message whose server_tool_use has no result
      // yet; the continuation MUST resend it as the last message. Appending a
      // steer there 400s with "`web_fetch` tool use … found without a
      // corresponding `web_fetch_tool_result`". Leaving
      // the steer queued is safe — the next client-tool round drains it, or
      // turnEngine dispatches it as its own turn once this one settles.
      if (toolResults.length === 0) continue;
      const steer = this.config.drainSteer?.() ?? [];
      pendingTaskSteers = steer;
      for (const item of steer) {
        const attached = await nativeAttachmentContent(item.content, item.attachments, this.messages, this.inFlight?.signal, (pending, result, origin) => this.admitMedia(pending, result, origin), this.config.interactionMode === 'chat' && !this.config.voiceOperator);
        for (const notice of attached.notices) this.emit('system_notice', notice);
        this.messages.push({ role: 'user', content: attached.content });
      }
    }

    // Exhausting the iteration cap means the loop never hit the genuine-end
    // `break` above — work was still pending every round. stopReason is no
    // longer the continuation signal (Opus 4.8 mislabels it), so the cap
    // overflow alone is the runaway condition.
    if (iterations > MAX_TOOL_TURNS) {
      // §3.1 — surface the ceiling hit as a structured breaker event BEFORE the
      // bare error, so an operator reviewing events.jsonl sees a 'limit' trip
      // (same surface as the error-persistence breaker) rather than a silent
      // hard-exit. The turn still ends; this is the visible escort.
      this.workflowEventBroadcast({
        type: 'worker_stuck',
        workflowId: this.workflowId,
        escalation: 'limit',
        recommendedAction: 'pause',
        reason: `tool-loop hit the ${MAX_TOOL_TURNS}-iteration ceiling without an end_turn — ending the turn (raise ARCO_CLAUDE_NATIVE_MAX_TOOL_TURNS only if this is a genuine large workload).`,
      });
      this.emit('error', `tool-loop exceeded ${MAX_TOOL_TURNS} iterations without an end_turn`);
      this.scrubServerToolEvidenceOnAbort(this.turnMessageStart);
      this.inFlight = null;
      this.toolAbort = null;
      return;
    }

    const ctx = lookupCtx(this.capModel());
    // Surface a max_tokens truncation so the operator knows why the chat may
    // be empty or cut off mid-sentence — otherwise the turn just ends silent.
    if (stopReason === 'max_tokens') {
      const cap = chooseMaxTokens(this.capModel(), this.config.effort ?? 'high');
      const noun = finalText.length === 0 ? 'before producing any text' : 'mid-response';
      this.emit('system_notice', `Response truncated at max_tokens (${cap.toLocaleString()}) ${noun}. Try again with lower effort or a tighter prompt.`);
    }
    // The loop stops on this like max_tokens (shouldContinueNativeToolLoop) —
    // any tool_use in the truncated round is not run. Retrying as-is hits the
    // same wall, so point at the context valves instead.
    if (stopReason === 'model_context_window_exceeded') {
      const noun = finalText.length === 0 ? 'before producing any text' : 'mid-response';
      this.emit('system_notice', `Response truncated ${noun}: the context window is full (stop_reason: model_context_window_exceeded). Any pending tool call was not run. Fold or Handoff this tab to free context, then continue.`);
    }
    // Opus-5 plan Phase 3 — a classifier decline is HTTP 200 with
    // stop_reason 'refusal', so errorClassifier never sees it and the turn
    // used to end blank. Surface WHY in chat + a durable primary_refusal
    // event for Activity/transcript review. No pruning needed here: the
    // per-request scrubEmptyTextContent / stripTrailingThinkingBlocks pass in
    // streamOneRound repairs the empty/partial assistant message before the
    // next messages.create ships it.
    if (stopReason === 'refusal') {
      const category = stopDetails?.category ?? null;
      const explanation = stopDetails?.explanation ?? null;
      const hadPartialOutput = finalText.length > 0;
      this.workflowEventBroadcast({
        type: 'primary_refusal',
        workflowId: this.workflowId,
        category,
        explanation,
        hadPartialOutput,
      });
      this.emit('system_notice',
        `Anthropic declined this request (stop_reason: refusal${category ? `, category: ${category}` : ''}).`
        + (explanation ? ` ${explanation}` : '')
        + (hadPartialOutput
          ? ' The partial output above was kept; the decline landed mid-response.'
          : ' No output was produced.')
        + ' Rephrase the request and try again.');
    }
    // docs/PROVIDERS.md - walk the turn's appended messages and
    // sum thinking + tool_result bytes. Block content can be string or an
    // array of typed blocks (Anthropic SDK shape); guard both.
    let thinkingBytes = 0;
    let toolResultBytes = 0;
    let serverToolResultBytes = 0;
    for (let i = Math.max(0, this.turnMessageStart); i < this.messages.length; i++) {
      const msg = this.messages[i];
      const content = (msg as { content?: unknown }).content;
      if (!Array.isArray(content)) continue;
      for (const block of content as Array<Record<string, unknown>>) {
        const t = block?.type;
        if (t === 'thinking') {
          const txt = typeof block.thinking === 'string' ? block.thinking : '';
          thinkingBytes += Buffer.byteLength(txt, 'utf8');
        } else if (t === 'tool_result') {
          const c = block.content;
          if (typeof c === 'string') {
            toolResultBytes += Buffer.byteLength(c, 'utf8');
          } else if (Array.isArray(c)) {
            for (const sub of c as Array<Record<string, unknown>>) {
              const txt = typeof sub.text === 'string' ? sub.text : '';
              toolResultBytes += Buffer.byteLength(txt, 'utf8');
              if ((sub.type === 'image' || sub.type === 'document') && isRecord(sub.source) && typeof sub.source.data === 'string') toolResultBytes += Buffer.byteLength(sub.source.data, 'utf8');
            }
          }
        } else if (typeof t === 'string' && isServerToolResultType(t)) {
          // Anthropic server tools return evidence inside the assistant turn.
          // It is not a user-side tool_result, but it still becomes prompt
          // context on the next provider request and explains large CTX jumps.
          serverToolResultBytes += Buffer.byteLength(JSON.stringify(block), 'utf8');
        }
      }
    }
    // docs/PROVIDERS.md - on binding-enforcing models the
    // turn's own messages are already bound by its later thinking blocks, so
    // the evidence prune would be a prefix edit; keep everything and let
    // Fold / Compact be the pressure valves. Thinking is kept on every model.
    // On every OTHER model the prune still runs, but it leaves the latest
    // assistant message alone — see pruneServerToolEvidenceAfterTurn; editing
    // that one message is what wedged two tabs on 2026-09-05.
    if (!enforcesPreservedThinking(this.capModel())) {
      const prunedServerEvidence = pruneServerToolEvidenceAfterTurn(this.messages as Array<{ role?: string; content?: unknown }>, this.turnMessageStart);
      if (prunedServerEvidence.blocks > 0) {
        console.log(
          `[claude-native:${this.workflowId.slice(0, 8)}] pruned ${prunedServerEvidence.blocks} server-tool evidence block(s) ` +
          `(${prunedServerEvidence.bytes} bytes) from retained Native history after final answer (thinking kept)`,
        );
      }
    }
    const countedPromptTokens = await this.countCurrentContextTokens();
    // Fallback only for a single-pass round (or a round whose iterations name
    // the last pass). A server-tool round without iterations has no honest
    // usage figure: better no CTX reading this turn than an inflated one.
    const usagePromptTokens = lastRoundPrompt?.tokens;
    if (countedPromptTokens === undefined && lastRoundPrompt?.source === 'multi-pass') {
      console.log(`[claude-native:${this.workflowId.slice(0, 8)}] last round ran server tools and reported no usage.iterations; no context figure for this turn (count_tokens unavailable)`);
    }
    const lastPromptTokens = countedPromptTokens ?? usagePromptTokens;

    this.emit('result', {
      text: finalText,
      costUsd: 0,
      durationMs: Date.now() - startMs,
      ...(totalUsage ? { usage: totalUsage } : {}),
      ...(ctx !== undefined ? { modelContextWindow: ctx } : {}),
      ...(typeof lastPromptTokens === 'number' && lastPromptTokens > 0 ? { lastPromptTokens } : {}),
      thinkingBytes,
      toolResultBytes,
      toolResultBytesRaw: toolResultBytes,
      serverToolResultBytes,
    });

    // Stop hooks ran in the loop above, before the turn ended.
    // Clear the per-turn controller before returning to idle. `streamOneRound`
    // installs a fresh AbortController for every provider round; leaving the
    // final successful controller in place made later operator COMPACT clicks
    // look like a live turn even after `wf.busy` had cleared.
    this.inFlight = null;
    this.toolAbort = null;
  }

  // Stop hooks when the model finished responding (SubagentStop on a Task
  // child's turn, matched against its agent type). Returns the feedback for
  // the model's next request when a hook keeps it working, else null. Not run
  // for a truncated, refused or cancelled response (Claude Code fires
  // StopFailure there, which Arco does not run).
  private async runStopHooks(lastText: string, stopReason: string | null, continuations: number): Promise<string | null> {
    if (stopReason === 'model_context_window_exceeded' || stopReason === 'refusal' || stopReason === 'max_tokens') return null;
    if (this.cancelRequested || this.inFlight?.signal.aborted) return null;
    const subagent = this.subagentTurnPending;
    const agentType = this.config.claudeNativeSubagent?.agentType ?? 'general-purpose';
    const event: HookEvent = subagent ? 'SubagentStop' : 'Stop';
    const extra: Record<string, unknown> = {
      stop_hook_active: continuations > 0,
      last_assistant_message: lastText,
      stop_reason: stopReason ?? 'unknown',
      ...(subagent ? { agent_id: this.workflowId, agent_type: agentType, agent_transcript_path: this.transcriptPath(this.workflowId) } : {}),
    };
    const v = await this.runHooks(event, subagent ? agentType : 'Stop', extra, this.config.cwd ?? process.cwd(), this.makeAbortSignal('toolAbort'));
    if (v.stop) return null;
    const parts = [...v.blocks.map((b) => `[${b.command}]: ${b.reason}`), ...v.context];
    if (parts.length === 0) return null;
    const cap = stopHookBlockCap();
    if (continuations >= cap) {
      this.emit('system_notice', `[HOOKS] ${event} hooks kept the model working ${cap} times in a row, so the turn ends here. CLAUDE_CODE_STOP_HOOK_BLOCK_CAP raises the limit.`);
      return null;
    }
    const text = parts.join('\n\n').slice(0, 20_000);
    this.emit('system_notice', `[HOOKS] ${event} hook feedback; the model keeps working:\n${text.slice(0, 1500)}`);
    return `${event} hook feedback:\n${text}`;
  }

  private async countCurrentContextTokens(): Promise<number | undefined> {
    if (!this.client || this.cancelRequested) return undefined;
    const controller = new AbortController();
    this.tokenCountAbort = controller;
    const timer = setTimeout(() => controller.abort(), 5_000);
    let onAbort!: () => void;
    const cancelled = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new Error('Token count cancelled or timed out'));
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const effort = this.config.effort ?? 'high';
      const thinkingParams = buildThinkingParams(this.capModel(), effort, this.config.claudeNativeThinkingDisplay ?? 'omitted');
      const betaHeader = this.buildBetaHeader();
      const prefix = this.peekPrefix();
      const counted = await Promise.race([cancelled, this.client.messages.countTokens({
        model: this.requestModel(),
        cache_control: { type: 'ephemeral' },
        system: prefix.system as unknown as string,
        messages: toWireMessages(this.messages) as unknown as Parameters<Anthropic['messages']['countTokens']>[0]['messages'],
        ...(prefix.tools.length > 0 ? {
          tools: prefix.tools.filter((t) => !isClaudeServerToolDef(t)) as unknown as Parameters<Anthropic['messages']['countTokens']>[0]['tools'],
        } : {}),
        ...thinkingParams,
      } as Parameters<Anthropic['messages']['countTokens']>[0], {
        headers: { 'anthropic-beta': betaHeader },
        signal: controller.signal,
        timeout: 5_000,
        maxRetries: 0,
      })]);
      return counted.input_tokens;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] count_tokens failed; falling back to response usage: ${detail.slice(0, 300)}`);
      return undefined;
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
      if (this.tokenCountAbort === controller) this.tokenCountAbort = null;
    }
  }

  // One messages.create round-trip with streaming + retry-with-backoff
  // for transient errors. Returns null on hard failure (already emitted).
  private async streamOneRound(): Promise<null | {
    stopReason: string | null;
    text: string;
    contentBlocks: AnyContentBlock[];
    usage?: Record<string, number>;
    // Raw `usage.iterations` when the API sent it: one entry per sampling
    // pass. The last message pass is the real prompt size of a server-tool
    // round (usageContext.ts); a compaction pass is billed but absent from
    // the top-level fields.
    usageIterations?: unknown;
    echoedModel?: string;
    stopDetails?: StopDetails | null;
  }> {
    let attempt = 0;
    while (true) {
      if (this.cancelRequested) {
        this.emit('error', 'Worker killed');
        return null;
      }
      this.inFlight = new AbortController();
      this.attemptStreamedChars = 0;
      this.attemptProducedOutput = false;
      this.attemptUsedServerTools = false;
      try {
        const effort = this.config.effort ?? 'high';
        const thinkingDisplay = this.config.claudeNativeThinkingDisplay ?? 'omitted';
        const thinkingParams = buildThinkingParams(this.capModel(), effort, thinkingDisplay);
        const maxTokens = chooseMaxTokens(this.capModel(), effort);
        // One-line per round-trip so an operator-driven mid-session swap
        // is visible in server stderr without grepping events.jsonl.
        const thinkingLabel = supportsClaudeAdaptiveThinking(this.capModel())
          ? `adaptive(${effort},${thinkingDisplay})`
          : (thinkingParams.thinking ? `budget(${(thinkingParams.thinking as { budget_tokens?: number }).budget_tokens})` : 'none');
        // Phase 7c-followup — recompute beta header per-request so a
        // live model swap (CONFIG-tab picker → update_primary_config)
        // re-evaluates the model's catalog capabilities before sending.
        // The SDK's defaultHeaders snapshot is overridden via the
        // per-request `headers` option below.
        await this.hydrateContextManagementCapabilities();
        const ctxMgmtBody = this.buildContextManagementBody();
        const ctxMgmtEdits = (ctxMgmtBody.context_management as { edits?: Array<{ type?: string }> } | undefined)?.edits ?? [];
        const ctxMgmtLabel = ctxMgmtBody.context_management
          ? ` ctx_mgmt=${[
              ctxMgmtEdits.some((e) => e.type === 'clear_thinking_20251015' || e.type === 'clear_tool_uses_20250919') ? 'clear' : null,
              ctxMgmtEdits.some((e) => e.type === 'compact_20260112') ? 'compact' : null,
            ].filter(Boolean).join('+')}`
          : '';
        const scrubbed = this.scrubEmptyTextContent();
        if (scrubbed.droppedTextBlocks > 0 || scrubbed.droppedImageBlocks > 0 || scrubbed.patchedEmptyMessages > 0 || scrubbed.patchedToolResults > 0 || scrubbed.replacedOversizedImages > 0 || scrubbed.retypedImages > 0) {
          const imageRepairs = scrubbed.replacedOversizedImages > 0 || scrubbed.retypedImages > 0
            ? `; replaced ${scrubbed.replacedOversizedImages} over-5MB image block(s) with a text placeholder and corrected ${scrubbed.retypedImages} image media_type(s)`
            : '';
          this.workflowEventBroadcast({
            type: 'ctx_action',
            workflowId: this.workflowId,
            action: 'scrub_empty_text_blocks',
            trigger: 'recovery',
            detail: `dropped ${scrubbed.droppedTextBlocks} empty text block(s) and ${scrubbed.droppedImageBlocks} empty image block(s); patched ${scrubbed.patchedEmptyMessages} empty message(s) and ${scrubbed.patchedToolResults} empty tool result(s)${imageRepairs} before Anthropic request`,
          });
        }
        const trimmedThinking = this.stripTrailingThinkingBlocks();
        if (trimmedThinking.strippedBlocks > 0) {
          this.workflowEventBroadcast({
            type: 'ctx_action',
            workflowId: this.workflowId,
            action: 'strip_trailing_thinking',
            trigger: 'recovery',
            detail: `stripped ${trimmedThinking.strippedBlocks} trailing thinking block(s) from ${trimmedThinking.strippedMessages} assistant message(s) — Anthropic rejects an assistant message ending in a thinking block`,
          });
        }
        // Log the configured value alongside the dispatched one so an alias
        // tab's resolution is visible in journalctl without a code read.
        const dispatchModel = this.requestModel();
        const modelLabel = dispatchModel === this.config.model ? dispatchModel : `${this.config.model}→${dispatchModel}`;
        // docs/PROVIDERS.md - frozen prefix (+ appended delta
        // message when config changed). Must run AFTER the scrubs above so the
        // appended role:'system' message is never itself scrubbed, and BEFORE
        // the beta header is finalised (a first tool change turns the beta on).
        const prefix = this.resolvePrefixForRequest();
        const betaHeaderFinal = this.buildBetaHeader();
        const wireMessages = toWireMessages(this.messages);
        const wireCount = this.messages.length;
        const prefixLabel = prefix.notes.length > 0 ? ` prefix=[${prefix.notes.join('; ')}]` : (this.prefixThawed ? ' prefix=thawed' : ' prefix=frozen');
        console.log(`[claude-native:${this.workflowId.slice(0, 8)}] → messages.create model=${modelLabel} effort=${effort} thinking=${thinkingLabel} max_tokens=${maxTokens}${ctxMgmtLabel}${prefixLabel}`);
        const resp = await this.client!.messages.create({
          model: dispatchModel,
          max_tokens: maxTokens,
          // Top-level automatic prompt caching moves the cache breakpoint
          // forward through messages[] as the conversation/tool loop grows.
          // Explicit system breakpoints above keep the stable front matter
          // warm; this catches the expensive assistant/tool_result history.
          cache_control: { type: 'ephemeral' },
          system: prefix.system as unknown as string,
          messages: wireMessages as unknown as Parameters<Anthropic['messages']['create']>[0]['messages'],
          ...(prefix.tools.length > 0 ? {
            tools: prefix.tools as unknown as Parameters<Anthropic['messages']['create']>[0]['tools'],
          } : {}),
          stream: true,
          ...thinkingParams,
          ...ctxMgmtBody,
        } as Parameters<Anthropic['messages']['create']>[0], {
          signal: this.inFlight.signal,
          headers: { 'anthropic-beta': betaHeaderFinal },
        });

        const round = await this.consumeStream(resp as AsyncIterable<unknown>);
        // Everything on the wire for this round was accepted verbatim; later
        // scrubs must not revisit it (docs/PROVIDERS.md).
        this.sentThrough = Math.max(this.sentThrough, wireCount);
        return round;
      } catch (err) {
        // The provider found the request too long after all. Make it smaller
        // and send it once more, only when nothing of a reply has arrived.
        const status = (err as { status?: number }).status ?? 0;
        const tooLong = !this.cancelRequested && (status === 400 || status === 0) ? promptTooLong(err) : null;
        if (tooLong) {
          const limit = tooLong.limit ?? lookupCtx(this.capModel()) ?? 0;
          const webWaiting = pendingServerTools(this.messages, this.turnMessageStart).length > 0;
          if (this.resentAfterRejection || this.attemptProducedOutput || !limit || attempt >= MAX_RETRY_ATTEMPTS - 1) {
            this.explainOversizedRequest(tooLong.tokens, limit, webWaiting || this.attemptUsedServerTools);
            return null;
          }
          this.resentAfterRejection = true;
          const left = dropPendingServerCalls(this.messages, this.turnMessageStart);
          if (left > 0) {
            this.measuredPrompt = null;
            this.emit('system_notice', `${left} web request${left === 1 ? '' : 's'} returned more than the context window can hold and ${left === 1 ? 'was' : 'were'} left out. The agent was told, and the turn continues.`);
          }
          // The web results were what did not fit; without them the request is
          // measured like any other.
          const fit = await this.fitNextRequest(left > 0 ? undefined : { ...tooLong, limit });
          if (fit === 'cancelled') this.emit('error', 'Worker killed');
          if (fit !== 'fits') return null;
          attempt++;
          continue;
        }
        const handled = await this.handleApiError(err, attempt);
        if (handled === 'retry' && attempt < MAX_RETRY_ATTEMPTS - 1) {
          if (this.attemptStreamedChars > 0) {
            const n = this.attemptStreamedChars;
            this.attemptStreamedChars = 0;
            this.emit('text_discard', n);
            this.emit('system_notice', `Discarded ${n.toLocaleString()} chars of partial output from the interrupted attempt; the retry regenerates the response from the start.`);
          }
          attempt++;
          continue;
        }
        return null;
      }
    }
  }

  private async consumeStream(stream: AsyncIterable<unknown>): Promise<{
    stopReason: string | null;
    text: string;
    contentBlocks: AnyContentBlock[];
    usage?: Record<string, number>;
    echoedModel?: string;
    stopDetails?: StopDetails | null;
  }> {
    const blocks: AnyContentBlock[] = [];
    // Track current tool_use input json accumulation per block index.
    const toolJson = new Map<number, string>();
    let stopReason: string | null = null;
    let usage: Record<string, number> | undefined;
    let allText = '';
    let echoedModel: string | undefined;
    // Opus-5 plan Phase 3 — populated only on stop_reason 'refusal' (and can
    // still be null then); rides message_delta alongside stop_reason.
    let stopDetails: StopDetails | null | undefined;
    // Raw `usage.iterations` (non-numeric, so applyUsageDelta drops it) — the
    // only place a server compaction's summarized-token count is reported.
    let usageIterations: unknown;

    for await (const evRaw of stream) {
      const ev = evRaw as unknown as {
        type: string;
        index?: number;
        content_block?: {
          type: string;
          id?: string;
          name?: string;
          text?: string;
          thinking?: string;
          data?: string;
          input?: unknown;
          caller?: unknown;
          tool_use_id?: string;
          content?: unknown;
          file_id?: string;
          [key: string]: unknown;
        };
        delta?: { type?: string; text?: string; thinking?: string; signature?: string; partial_json?: string; content?: string | null; stop_reason?: string; stop_details?: StopDetails | null };
        message?: { model?: string; usage?: Record<string, number>; stop_details?: StopDetails | null; input_transformations?: unknown };
        usage?: Record<string, number>;
      };
      switch (ev.type) {
        case 'message_start': {
          if (ev.message?.usage) usage = { ...ev.message.usage };
          if (ev.message?.usage && 'iterations' in ev.message.usage) usageIterations = (ev.message.usage as Record<string, unknown>).iterations;
          if (ev.message?.model) echoedModel = ev.message.model;
          if (ev.message?.stop_details !== undefined) stopDetails = ev.message.stop_details;
          // docs/PROVIDERS.md - under the binding-controls beta
          // every response says what the API dropped from OUR request. Empty
          // on every round = the harness is append-only; a
          // prefix_binding_mismatch is a bug to chase; model_binding_mismatch
          // right after a model swap is expected.
          const xf = summarizeInputTransformations(ev.message?.input_transformations);
          if (xf) {
            console.log(`[claude-native:${this.workflowId.slice(0, 8)}] input_transformations=${xf.count}${xf.count > 0 ? ` (${xf.detail})` : ''}`);
            // Broadcast only when the dropped set CHANGES. A drop is sticky — the
            // edited message is resent on every round of every later turn — so
            // an unconditional broadcast floods the chat with one identical
            // notice per API request. The first occurrence lands in
            // events.jsonl; every repeat is still in the console log above.
            const dropKey = xf.count > 0 ? xf.detail : null;
            const dropChanged = dropKey !== this.lastThinkingDropKey;
            this.lastThinkingDropKey = dropKey;
            if (xf.count > 0 && dropChanged) {
              this.workflowEventBroadcast({
                type: 'ctx_action',
                workflowId: this.workflowId,
                action: 'thinking_dropped_by_api',
                trigger: 'api',
                detail: `Anthropic dropped ${xf.count} thinking block(s) from the request (prefix mismatch: ${xf.prefixMismatch}, model mismatch: ${xf.modelMismatch}): ${xf.detail}`,
              });
            }
          }
          break;
        }
        case 'content_block_start': {
          const idx = ev.index ?? 0;
          const cb = ev.content_block;
          if (!cb) break;
          const serverResult = isServerToolResultType(cb.type);
          if (serverResult || cb.type === 'server_tool_use') this.attemptUsedServerTools = true;
          if (!serverResult) this.attemptProducedOutput = true;
          if (cb.type === 'text') {
            blocks[idx] = { type: 'text', text: '' };
          } else if (cb.type === 'thinking') {
            blocks[idx] = { type: 'thinking', thinking: '' };
          } else if (cb.type === 'redacted_thinking') {
            blocks[idx] = { type: 'redacted_thinking', data: cb.data ?? '' };
          } else if (cb.type === 'tool_use') {
            blocks[idx] = { type: 'tool_use', id: cb.id ?? '', name: cb.name ?? '', input: {} };
            toolJson.set(idx, '');
          } else if (cb.type === 'server_tool_use') {
            blocks[idx] = {
              type: 'server_tool_use',
              id: cb.id ?? '',
              name: cb.name ?? '',
              input: cb.input ?? {},
              ...(cb.caller !== undefined ? { caller: cb.caller } : {}),
            };
            toolJson.set(idx, '');
          } else if (isServerToolResultType(cb.type)) {
            blocks[idx] = { ...cb, type: cb.type };
          } else if (cb.type === 'compaction') {
            // Server compaction summary (see CompactionBlock). Captured in
            // stream order so it goes back verbatim; deliberately NOT emitted
            // as 'text' — the raw summary never reaches the chat transcript.
            blocks[idx] = { ...cb, type: 'compaction', content: typeof cb.content === 'string' ? cb.content : null };
          }
          break;
        }
        case 'content_block_delta': {
          const idx = ev.index ?? 0;
          const delta = ev.delta;
          if (!delta) break;
          const block = blocks[idx];
          if (delta.type === 'text_delta' && delta.text && block?.type === 'text') {
            block.text += delta.text;
            allText += delta.text;
            this.attemptStreamedChars += delta.text.length;
            this.emit('text', delta.text);
          } else if (delta.type === 'thinking_delta' && delta.thinking && block?.type === 'thinking') {
            block.thinking += delta.thinking;
            this.emit('thinking', delta.thinking);
          } else if (delta.type === 'signature_delta' && delta.signature && block?.type === 'thinking') {
            block.signature = delta.signature;
          } else if (delta.type === 'input_json_delta' && delta.partial_json !== undefined && (block?.type === 'tool_use' || block?.type === 'server_tool_use')) {
            toolJson.set(idx, (toolJson.get(idx) ?? '') + delta.partial_json);
          } else if (delta.type === 'compaction_delta' && typeof delta.content === 'string' && block?.type === 'compaction') {
            // Documented as one delta carrying the whole summary; append anyway
            // so a future multi-delta stream can't silently truncate it.
            block.content = (block.content ?? '') + delta.content;
          }
          break;
        }
        case 'content_block_stop': {
          const idx = ev.index ?? 0;
          const block = blocks[idx];
          if (block?.type === 'tool_use') {
            const raw = toolJson.get(idx) ?? '';
            try { block.input = raw ? JSON.parse(raw) : {}; }
            catch { block.input = { _parse_error: raw }; }
            this.emitToolActivity(block, block.input, 'started');
          } else if (block?.type === 'server_tool_use') {
            const raw = toolJson.get(idx) ?? '';
            if (raw) {
              try { block.input = JSON.parse(raw); }
              catch { block.input = { _parse_error: raw }; }
            }
            this.emit('tool_use', { name: block.name, input: typeof block.input === 'string' ? block.input : JSON.stringify(block.input) });
          }
          toolJson.delete(idx);
          break;
        }
        case 'message_delta': {
          if (ev.delta?.stop_reason) stopReason = ev.delta.stop_reason;
          if (ev.delta?.stop_details !== undefined) stopDetails = ev.delta.stop_details;
          // Cumulative per message — overwrite, never sum (applyUsageDelta).
          if (ev.usage) usage = applyUsageDelta(usage, ev.usage);
          if (ev.usage && 'iterations' in ev.usage) usageIterations = (ev.usage as Record<string, unknown>).iterations;
          break;
        }
        case 'message_stop':
        case 'ping':
        default:
          break;
      }
    }

    // Densify blocks (skip undefined slots in case the array isn't contiguous).
    const dense: AnyContentBlock[] = [];
    for (const b of blocks) if (b) dense.push(b);
    this.noticeServerCompaction(dense, usageIterations);
    return { stopReason, text: allText, contentBlocks: dense, usage, ...(usageIterations !== undefined ? { usageIterations } : {}), echoedModel, stopDetails };
  }

  // One cheap system_notice per compacting response so the operator can see
  // the server replaced earlier context (hygiene B: no silent context
  // manipulation). The summary itself stays out of the transcript.
  private noticeServerCompaction(blocks: readonly AnyContentBlock[], iterations: unknown): void {
    const block = blocks.find((b) => b.type === 'compaction');
    if (!block) return;
    const chars = typeof block.content === 'string' ? block.content.length : 0;
    const it = summarizeCompactionIterations(iterations);
    const detail = it
      ? `summarized ${it.inputTokens.toLocaleString()} earlier tokens into a ${it.outputTokens.toLocaleString()}-token summary`
      : `summarized earlier context into a ${chars.toLocaleString()}-char summary`;
    console.log(`[claude-native:${this.workflowId.slice(0, 8)}] server compaction block received (${chars} chars${it ? `, in=${it.inputTokens} out=${it.outputTokens}` : ''})`);
    this.emit('system_notice', `Server compaction ${detail}; the summary replaces that history on later requests.`);
  }

  private async dispatchTool(block: ToolUseBlock, pendingResults: unknown = []): Promise<NativeToolOutcome> {
    if (isIsolatedAccessMode(this.config.clusterAccessMode) && !this.buildToolDefs().some(tool => tool.name === block.name)) {
      return { text: `[error] tool "${block.name}" is unavailable for this isolated member.`, isError: true };
    }
    if (this.config.interactionMode === 'chat' && this.config.voiceOperator) {
      const text = await executeComputerTool(this.workflowId, block.name, block.input);
      return { text, isError: text.startsWith('[error]') };
    }
    // A frozen tool prefix can outlive a switch into chat mode. Never execute
    // a local tool from that older prefix after the switch.
    if (block.name === 'read_url') {
      if (!this.buildToolDefs().some(tool => tool.name === 'read_url')) {
        return { text: '[error] URL reading is unavailable with the current web access or tool posture.', isError: true };
      }
      if (this.urlReadsThisTurn >= webToolMaxUses(this.config.webSearchMaxUses)) {
        return { text: '[error] URL reading reached its per-turn web lookup limit.', isError: true };
      }
      this.urlReadsThisTurn++;
    } else if (this.config.interactionMode === 'chat') return { text: '[error] tools are unavailable in chat mode', isError: true };
    const matcher = block.name;
    // One shell tool is offered (Bash, or PowerShell on Windows without Git
    // Bash). The other name is an unknown tool, as in Claude Code: refused
    // before any hook, so a "Bash" call cannot slip past "PowerShell" hooks.
    if (isShellToolName(block.name) && block.name !== shellToolName()) {
      const text = `[error] unknown tool "${block.name}". The shell tool here is ${shellToolName()}.`;
      this.emitToolActivity(block, (block.input ?? {}) as Record<string, unknown>, 'failed', text);
      return { text, isError: true };
    }
    const ctx: NativeToolContext = {
      cwd: this.config.cwd ?? process.cwd(),
      abortSignal: this.makeAbortSignal('toolAbort'),
      shells: this.shells,
      readSet: this.readSet,
      partialReadSet: this.partialReadSet,
      planMode: this.planMode,
      taskDisabled: this.taskDisabled || this.config.clusterId !== undefined || this.config.interactionMode === 'chat',
      onTodos: (todos) => {
        this.todos = todos;
        this.todosBroadcast(todos);
      },
      // §C3 — post-write LSP diagnostics. Fire-and-forget: notifyWritten never
      // throws synchronously and we ignore the returned promise (the tool
      // already wraps the call in try/catch, but be belt-and-suspenders so an
      // async rejection can't surface as an unhandled rejection). Diagnostics
      // forwarded as workflow-scoped `diagnostics` events the client renders.
      onFileWritten: (absPath) => {
        const cwd = this.config.cwd ?? process.cwd();
        void lspManager.notifyWritten(absPath, cwd, this.workflowId, (msg) => {
          this.workflowEventBroadcast(msg);
        }).catch(() => { /* diagnostics are best-effort */ });
      },
      // DD3 — a Write/Edit waited on the per-realpath mutation lock (another
      // member/Task was mid-write on the same file). Surface it as a durable
      // workflow event so a contended file is visible in transcript review.
      onFileMutationQueued: ({ tool, path, waitedForMs }) => {
        this.workflowEventBroadcast({
          type: 'file_mutation_queued',
          workflowId: this.workflowId,
          toolUseId: block.id,
          toolName: tool,
          path,
          waitedForMs,
        });
      },
      enterPlanMode: async (plan) => this.handleEnterPlanMode(plan),
      exitPlanMode: async (summary) => this.handleExitPlanMode(summary),
      askUserQuestion: async (question, options) => this.handleAskUserQuestion(question, options),
      // Capture the parent assistant's tool_use block id in closure so the
      // task_started/task_status broadcasts can reference it for chat-side
      // lookup (the inline Task card matches on toolUseId).
      spawnTask: async ({ runInBackground, ...args }) => {
        if (runInBackground && this.taskPolicy.background) return this.startBackgroundTask({ ...args, toolUseId: block.id });
        const text = await this.handleSpawnTask({ ...args, toolUseId: block.id });
        return runInBackground ? `${text}\n\nBackground sub-agents are off in Settings, so this call waited for the result.` : text;
      },
      readTaskOutput: async (taskId) => this.handleReadTaskOutput(taskId),
    };

    const initialInput = (block.input && typeof block.input === 'object' ? block.input : {}) as Record<string, unknown>;
    let input: Record<string, unknown> = initialInput;

    // PreToolUse hooks, as in Claude Code: exit 2 or permissionDecision
    // "deny" refuses the call with the reason as the tool result; "ask" parks
    // it for the operator (below, after the guards); updatedInput replaces the
    // input; continue:false refuses it and ends the turn. Other non-zero exits
    // are non-blocking errors. "allow" skips no Arco check: the guards and the
    // operator's review gate still apply, like Claude Code's deny and ask rules.
    const pre = await this.runHooks('PreToolUse', matcher,
      { tool_name: block.name, tool_input: hookToolInput(input, ctx.cwd), tool_use_id: block.id },
      ctx.cwd, ctx.abortSignal);
    const preContext = pre.context.map((c) => `PreToolUse:${block.name} hook additional context: ${c.slice(0, 10_000)}`);
    if (pre.blocks.length > 0 || pre.permission === 'deny' || pre.stop) {
      const lines = pre.blocks.length > 0
        ? pre.blocks.map((b) => `PreToolUse:${block.name} hook error: [${b.command}]: ${b.reason.slice(0, 1000)}`)
        : pre.permission === 'deny'
          ? [`PreToolUse:${block.name} hook denied this tool call: ${(pre.permissionReason ?? '').slice(0, 1000)}`]
          : [`PreToolUse:${block.name} hook stopped processing${pre.stop?.reason ? `: ${pre.stop.reason.slice(0, 1000)}` : '.'}`];
      if (pre.stop) this.hookStopRequested = pre.stop.reason;
      const text = [...lines, ...preContext].join('\n\n');
      this.emitToolActivity(block, input, 'failed', text);
      return { text, isError: true };
    }

    // updatedInput replaces the whole input (Claude Code's contract). Each
    // rewrite emits a hook_rewrote_input event so transcript review can
    // attribute the change to its hook (e.g. rtk vs. a bespoke project hook).
    for (const rw of pre.rewrites) {
      this.workflowEventBroadcast({
        type: 'hook_rewrote_input',
        workflowId: this.workflowId,
        toolUseId: block.id,
        toolName: block.name,
        hookCommand: rw.command || '(unknown)',
        originalInput: JSON.stringify(input),
        rewrittenInput: JSON.stringify(rw.input),
      });
    }
    if (pre.updatedInput) input = pre.updatedInput;

    // docs/PROVIDERS.md - tool-call counter for the auto-
    // threshold opt-in. Counts every dispatched tool call (including
    // gated/blocked ones — the model still spent context on the call).
    this.toolCallCountSinceCompact += 1;
    // docs/PROVIDERS.md - broadcast the worker-authoritative
    // count so the composer chip can read it instead of recounting from
    // events. `maybeEmitAutoThreshold` below resets the counter on auto-
    // compact firing and emits a 0 follow-up after the action lands.
    this.workflowEventBroadcast({
      type: 'primary_tool_counter',
      workflowId: this.workflowId,
      toolCallsSinceCompact: this.toolCallCountSinceCompact,
    });

    // docs/PROVIDERS.md - pre-tool-use guards in a deterministic order
    // (toolChecks.ts PRE_TOOL_GUARDS): the hardline command floor (always on,
    // first), config protection (on unless the tab opts out) and fact-force
    // (operator opt-in). Each blocking decision emits `tool_gate_triggered`;
    // only the first one returns a synthetic tool_result. Documented in
    // `docs/GOTCHAS.md § Efficiency`.
    const guardBlock = firstBlockingGuard({
      name: block.name,
      input,
      cwd: ctx.cwd,
      configProtection: (this.config.efficiencyConfigProtection ?? 'on') === 'on',
      factForce: (this.config.efficiencyFactForce ?? 'off') === 'on',
      filesEditedThisTurn: this.filesEditedThisTurn,
    });
    if (guardBlock) {
      this.workflowEventBroadcast({
        type: 'tool_gate_triggered',
        workflowId: this.workflowId,
        toolUseId: block.id,
        toolName: block.name,
        gate: guardBlock.gate,
        decision: 'blocked',
        reason: guardBlock.reason,
      });
      this.emitToolActivity(block, input, 'failed', guardBlock.syntheticResult);
      return { text: guardBlock.syntheticResult, isError: true };
    }

    // DEBAG (docs/PROVIDERS.md) - operator-armed durable review
    // gate. `evaluateGate` returns a proposal ONLY when `reviewSafeMode` is
    // armed for this tab AND the call is sensitive (static allowlist in
    // gateReview.ts). Default OFF ⇒ null ⇒ the hot path is untouched. It runs
    // AFTER the existing hardline/config/fact-force guards (a call already
    // refused there never reaches here) and sees the EFFECTIVE post-hook-rewrite
    // `input`, so the operator-facing proposal matches what would actually run.
    //
    // The gate PARKS the turn. We persist the pending gate to the sidecar and
    // write the durable `gate_required` proposal BEFORE suspending (plan §4.6 —
    // writing it after reopens the lost-on-crash hole). Sequential tool dispatch
    // means the for-loop simply waits here (plan §4.4). Sub-phase 4: the sidecar
    // record lets rehydrateGatesOnce re-surface this gate after a restart.
    const reviewGate = evaluateGate((this.config.reviewSafeMode ?? 'off') === 'on', block.name, input, ctx.cwd);
    // A PreToolUse hook's "ask" parks the call through the same approval card.
    const gate: GateProposal | null = pre.permission === 'ask'
      ? {
        category: 'hook-ask',
        reason: `A PreToolUse hook asks for confirmation: ${pre.permissionReason ?? ''}${reviewGate ? ` (${reviewGate.reason})` : ''}`.slice(0, 1000),
        signature: gateSignature(block.name, input),
        proposedArgs: input,
      }
      : reviewGate;
    if (gate) {
      const liveArgsAtFire = gate.proposedArgs;
      const createdAt = Date.now();
      // Sub-phase 5 — scoped standing approval ("approve all like this"). The
      // LIVE signature (computed by evaluateGate from the current args, §4.1) is
      // matched against the operator's standing list: an exact, non-lossy match
      // auto-approves WITHOUT parking. A changed command hashes differently →
      // no match → it parks normally. The auto-approval is still recorded
      // (gate_resolved, standing:true) so the transcript shows it was allowed.
      const standingApproved = await hasStandingApproval(ctx.cwd, this.workflowId, gate.signature).catch(() => false);
      if (standingApproved) {
        this.workflowEventBroadcast({
          type: 'gate_resolved',
          workflowId: this.workflowId,
          gateId: block.id,
          toolUseId: block.id,
          toolName: block.name,
          decision: 'approve',
          wasEdited: false,
          liveArgsAtFire,
          standing: true,
          createdAt,
        });
        // Fall through (no park) — the call runs below with the original input.
      } else {
        // Best-effort durability — never block the turn on a sidecar write
        // failure (the events.jsonl gate_required below is the audit source).
        await recordPendingGate(ctx.cwd, this.workflowId, {
          gateId: block.id,
          toolName: block.name,
          category: gate.category,
          reason: gate.reason,
          proposedArgs: gate.proposedArgs,
          signature: gate.signature,
          createdAt,
        }).catch((e) => console.warn(`[arco] [${this.workflowId.slice(0, 8)}] gate sidecar write failed:`, e));
        this.workflowEventBroadcast({
          type: 'gate_required',
          workflowId: this.workflowId,
          gateId: block.id,
          toolUseId: block.id,
          toolName: block.name,
          category: gate.category,
          reason: gate.reason,
          proposedArgs: gate.proposedArgs,
          signature: gate.signature,
          createdAt,
        });
        let resolution: { decision: 'approve' | 'reject'; finalArgs?: Record<string, unknown>; remember?: boolean };
        // Notification hooks (permission_prompt) once the card has waited.
        const permissionTimer = setTimeout(() => this.fireNotification('permission_prompt', `Claude needs your permission to use ${block.name}`, 'Permission needed'), this.notifyDelays.permissionMs);
        permissionTimer.unref?.();
        try {
          resolution = await new Promise((resolve, reject) => {
            this.pendingGates.set(block.id, {
              gateId: block.id,
              toolName: block.name,
              category: gate.category,
              reason: gate.reason,
              argsPreview: JSON.stringify(gate.proposedArgs).slice(0, 400),
              resolve,
              reject,
            });
          });
        } catch (err) {
          // cancel()/dispose() rejected the park. Drop the handle + sidecar
          // record and unwind the tool loop with an error result (the
          // aborted-signal check downstream handles the turn teardown). Clearing
          // the sidecar stops a cancelled turn's gate from resurrecting on the
          // next rehydrate.
          this.pendingGates.delete(block.id);
          await clearPendingGate(ctx.cwd, this.workflowId, block.id).catch(() => { /* ignore */ });
          const m = err instanceof Error ? err.message : String(err);
          this.emitToolActivity(block, input, 'failed', `[review gate aborted] ${m}`);
          return { text: `[review gate aborted] ${m}`, isError: true };
        } finally {
          clearTimeout(permissionTimer);
        }
        await clearPendingGate(ctx.cwd, this.workflowId, block.id).catch(() => { /* ignore */ });
        const outcome = gateOutcome(resolution.decision, block.name, input, resolution.finalArgs);
        this.workflowEventBroadcast({
          type: 'gate_resolved',
          workflowId: this.workflowId,
          gateId: block.id,
          toolUseId: block.id,
          toolName: block.name,
          decision: resolution.decision,
          wasEdited: outcome.wasEdited,
          ...(outcome.wasEdited ? { finalArgs: outcome.effectiveInput } : {}),
          liveArgsAtFire,
          createdAt: Date.now(),
        });
        if (!outcome.run) {
          this.emitToolActivity(block, input, 'failed', outcome.refusalText!);
          return { text: outcome.refusalText!, isError: true };
        }
        // Sub-phase 5 — "approve all like this". Persist a standing approval
        // ONLY on an UNEDITED approve, so the stored signature matches what will
        // actually recur (an edit is a one-off; remembering it could auto-run a
        // form the operator never approved). Broadcast the updated list.
        if (resolution.remember && !outcome.wasEdited) {
          await addStandingApproval(ctx.cwd, this.workflowId, {
            signature: gate.signature,
            toolName: block.name,
            approvedAt: Date.now(),
            sample: isShellToolName(block.name) && typeof input.command === 'string' ? String(input.command).slice(0, 200) : undefined,
          }).catch((e) => console.warn(`[arco] [${this.workflowId.slice(0, 8)}] standing-approval write failed:`, e));
          await this.broadcastStandingApprovals(ctx.cwd);
        }
        // approve — run below with the (possibly edited) effective input.
        input = outcome.effectiveInput;
      }
    }

    if (block.name === 'Task') {
      const approved = this.approvedTaskModels.get(block.id);
      if (!approved || approved.input !== JSON.stringify(input)) {
        return { text: 'Task not started: its input changed after the batch decision.', isError: true };
      }
    }

    // H62 (Phase 3) — partial-read → full-write warning. NON-BLOCKING: computed
    // before dispatch (read-state is unaffected by the write), the note is
    // appended to the SUCCESSFUL Write result so the model self-corrects next
    // turn if it just nuked an unseen tail. Emitted as a `tool_gate_triggered`
    // with decision 'allowed' (the write still runs) for transcript review.
    const partialWarn = checkPartialReadFullWrite(block.name, input, ctx.cwd, this.partialReadSet);
    if (partialWarn.warn) {
      this.workflowEventBroadcast({
        type: 'tool_gate_triggered',
        workflowId: this.workflowId,
        toolUseId: block.id,
        toolName: block.name,
        gate: 'partial-read-full-write',
        decision: 'allowed',
        reason: partialWarn.reason,
      });
      // Clear the flag so a second Write to the same path this turn doesn't
      // re-warn (the model has been told once).
      this.partialReadSet.delete(partialWarn.resolvedPath);
    }

    let resultText: string;
    let toolOutcome: NativeToolOutcome | undefined;
    let decodedPdfReceipt: string | undefined;
    let isError = false;
    // §E1 (E1-Native) — decoded once; the registry branch below uses it.
    const registryTool = parseRegistryToolName(block.name);
    // docs/PROTOCOL_CLUSTER.md - route peer_* tool_use blocks to the
    // peerTools dispatcher when the worker is in a cluster. The hard gate
    // here mirrors the registration gate in buildToolDefs(): a non-cluster
    // worker will never have advertised the tool, so a model attempting to
    // call peer_send without a clusterId gets the standard "unknown tool"
    // path through executeNativeTool.
    if (block.name === 'read_url') {
      try {
        const result = await this.fetchUrlContent(typeof input.url === 'string' ? input.url : '', {
          signal: ctx.abortSignal,
          pages: typeof input.pages === 'string' ? input.pages : undefined,
          offset: typeof input.offset === 'number' ? input.offset : undefined,
          limit: typeof input.limit === 'number' ? input.limit : undefined,
          pdfMode: input.pdf_mode === 'visual' ? 'visual' : undefined,
          limits: { images: true, documents: input.pdf_mode === 'visual' },
        });
        toolOutcome = await this.admitMedia(pendingResults, nativeFileOutcome(result));
        resultText = toolOutcome.text;
        isError = toolOutcome.isError;
      } catch (err) {
        resultText = `[error] ${err instanceof Error ? err.message : String(err)}`;
        isError = true;
      }
    } else if (block.name === 'handoff_history') {
      try {
        if (!this.buildToolDefs().some(tool => tool.name === block.name)) throw new Error('History tool is unavailable.');
        resultText = JSON.stringify(await executeHandoffHistory(this.workflowId, input));
      } catch (error) {
        resultText = `[error] ${error instanceof Error ? error.message.slice(0, 2000) : 'History unavailable.'}`;
        isError = true;
      }
    } else if (PLAN_TOOL_NAMES.includes(block.name)) {
      if (!this.buildToolDefs().some(tool => tool.name === block.name)) {
        resultText = '[error] Plan tool is not available for this workflow.';
      } else {
        resultText = await executePlanTool(block.name, input, {
          cwd: this.config.cwd ?? '', workflowId: this.workflowId,
          arcoPort: parseInt(process.env.ARCO_PORT ?? '3001', 10),
        });
      }
      isError = resultText.startsWith('[error]');
    } else if (this.config.clusterId !== undefined && isPeerTool(block.name)) {
      try {
        resultText = await executePeerTool(block.name, input, {
          workflowId: this.workflowId,
          clusterId: this.config.clusterId,
          taskBoardAttached: this.config.clusterTaskBoardAttached === true,
          accessMode: this.config.clusterAccessMode,
          broadcast: (msg) => this.workflowEventBroadcast(msg),
          broadcastCluster: (msg) => this.clusterEventBroadcast(msg),
        });
        if (resultText.startsWith('[error] ')) isError = true;
      } catch (err) {
        resultText = `[error] ${err instanceof Error ? err.message : String(err)}`;
        isError = true;
      }
    } else if (registryTool && this.mcpSessions.has(registryTool.key)) {
      // §E1 (E1-Native) — route `mcp__reg-<id8>__<tool>` to its open session.
      // A call to a server with no open session (closed/removed) falls through
      // to the unknown-tool path below; a closed/errored session returns a
      // clean `[error] …` (never throws).
      const session = this.mcpSessions.get(registryTool.key)!;
      // Defense in depth: re-check the denylist AT DISPATCH. buildToolDefs()
      // only OMITS dangerous-unticked tools from what the model sees — but a
      // model can emit a tool_use for an un-advertised name (guessed off an
      // advertised safe sibling's namespace, or replayed from context). Without
      // this guard the open session would execute it, defeating the operator
      // gate. Matches the CLI path, where Claude Code's --disallowedTools
      // rejects the same call at its own dispatch.
      if (this.planMode && !isRegistryToolReadOnly(session, registryTool.tool)) {
        // DD11a — plan mode only runs read-only MCP tools. buildToolDefs already
        // omits non-readonly ones; this rejects a model that emits an
        // un-advertised (guessed/replayed) write tool_use anyway.
        resultText = `[error] tool '${block.name}' is disabled in plan mode (only read-only MCP tools run until ExitPlanMode)`;
        isError = true;
      } else if (!isRegistryToolAllowed(this.config.mcpRegistryServers ?? [], registryTool.key, registryTool.tool)) {
        resultText = `[error] tool '${block.name}' is not enabled for this tab (dangerous tools are off until the operator ticks them)`;
        isError = true;
      } else {
        try {
          const r = await session.callTool(registryTool.tool, input);
          decodedPdfReceipt = r.pdfReceipt;
          toolOutcome = r.blocks ? await this.admitMedia(pendingResults, nativeFileOutcome({ text: r.text, blocks: r.blocks, kind: 'tool', truncated: false, isError: r.isError })) : undefined;
          resultText = toolOutcome?.text ?? r.text;
          isError = toolOutcome?.isError ?? r.isError;
        } catch (err) {
          resultText = `[error] ${err instanceof Error ? err.message : String(err)}`;
          isError = true;
        }
      }
    } else if ((this.config.efficiencySandbox ?? 'off') === 'on' && isSandboxTool(block.name)) {
      // docs/PROVIDERS.md - sandbox tool dispatch. The
      // registration gate in buildToolDefs() mirrors this predicate so a
      // toggle-off tab will never see ctx_* tool_use blocks. The
      // `onChunkStored` callback fires sandbox_chunk_added so the UI's
      // Files-tab sub-section can refresh without polling.
      try {
        resultText = await executeSandboxTool(block.name, input, {
          workflowId: this.workflowId,
          cwd: ctx.cwd,
          onChunkStored: (chunkId, byteLen, language) => {
            this.workflowEventBroadcast({
              type: 'sandbox_chunk_added',
              workflowId: this.workflowId,
              chunkId,
              byteLen,
              language,
            });
          },
        });
        if (resultText.startsWith('[error] ')) isError = true;
      } catch (err) {
        resultText = `[error] ${err instanceof Error ? err.message : String(err)}`;
        isError = true;
      }
    } else {
      try {
        toolOutcome = await this.admitMedia(pendingResults, await executeNativeToolResult(block.name, input, ctx));
        resultText = toolOutcome.text;
        isError = toolOutcome.isError;
      } catch (err) {
        resultText = `[error] ${err instanceof Error ? err.message : String(err)}`;
        isError = true;
      }
    }

    // After the tool, in order (toolChecks.ts postToolSteps): the output
    // filter, the partial-read note, then PostToolUse hooks.
    const done = await runPostToolSteps(postToolSteps({
      filter: (text, failed) => this.filterToolOutput(block, input, text, failed, toolOutcome?.exitCode),
      partialNote: partialWarn.warn ? partialWarn.note : null,
      postHooks: (text, failed) => this.runHooks(failed ? 'PostToolUseFailure' : 'PostToolUse', matcher,
        failed
          ? { tool_name: block.name, tool_input: hookToolInput(input, ctx.cwd), tool_use_id: block.id, error: text, is_interrupt: ctx.abortSignal.aborted || toolOutcome?.aborted === true, ...(toolOutcome?.exitCode !== undefined ? {exit_code:toolOutcome.exitCode,signal:toolOutcome.signal,timed_out:toolOutcome.timedOut} : {}) }
          : { tool_name: block.name, tool_input: hookToolInput(input, ctx.cwd), tool_use_id: block.id, tool_response: text },
        ctx.cwd, ctx.abortSignal),
      toolName: block.name,
      preContext,
    }), { text: resultText, isError });
    if (done.stop !== undefined) this.hookStopRequested = done.stop;
    const media = !done.isError ? toolOutcome?.content?.filter(b => b.type === 'image' || b.type === 'document') : undefined;
    const mediaReceipt = media?.length ? media.map(b => b.type === 'document' ? `document: ${b.title ?? 'tool document'} (${b.arcoPages ?? 'unknown'} pages)` : `image: ${b.source.media_type}`).join('; ') : decodedPdfReceipt;
    this.emitToolActivity(block, input, done.isError ? 'failed' : 'completed', done.text, mediaReceipt);
    return { text: done.text, isError: done.isError, ...(toolOutcome?.content && !done.isError ? { content: [{ type: 'text' as const, text: done.text }, ...toolOutcome.content.filter(b => b.type !== 'text')] } : {}) };
  }

  // docs/PROVIDERS.md - Native-side tool-result filter. Runs on
  // the current turn's tool_result only (cache invariant: `messages[]`
  // is never mutated retroactively). Filter runs BEFORE PostToolUse hook
  // augmentation so operator-curated hook stderr / additionalContext
  // stays untouched. When the filter actually shrinks output we gzip
  // the raw bytes to artifacts/raw-tools/ so the operator can recover
  // what the model didn't see — reversibility is non-negotiable.
  private async filterToolOutput(block: ToolUseBlock, input: Record<string, unknown>, resultText: string, isError: boolean, exitCode?: number | null): Promise<string> {
    const filterMode = this.config.efficiencyToolFilter ?? 'off';
    if (filterMode === 'off') return resultText;
    const pack = resolveFilterPack(block.name, input, filterMode);
    if (!pack) return resultText;
    // Shell results carry their real status; other tools retain the existing
    // success/failure adapter for packs that only need that distinction.
    const fr = filterToolResult(block.name, resultText, exitCode ?? (isError ? 1 : 0), pack);
    if (fr.filteredBytes !== fr.originalBytes) {
      let rawArtifactPath: string | undefined;
      try {
        rawArtifactPath = await this.persistRawArtifact(block.id, resultText);
      } catch (err) {
        console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] raw-tools artifact write failed:`, err);
      }
      this.workflowEventBroadcast({
        type: 'tool_filtered',
        workflowId: this.workflowId,
        toolUseId: block.id,
        toolName: block.name,
        filterName: fr.filterName,
        originalBytes: fr.originalBytes,
        filteredBytes: fr.filteredBytes,
        ...(rawArtifactPath ? { rawArtifactPath } : {}),
      });
      return fr.filtered;
    }
    // No-op — still emit so transcript review can confirm the filter
    // ran and chose to pass through.
    this.workflowEventBroadcast({
      type: 'tool_filtered',
      workflowId: this.workflowId,
      toolUseId: block.id,
      toolName: block.name,
      filterName: fr.filterName,
      originalBytes: fr.originalBytes,
      filteredBytes: fr.filteredBytes,
    });
    return resultText;
  }

  // ── Phase 7b tool handlers ──

  private async handleEnterPlanMode(plan: string): Promise<{ warnings: string[] }> {
    const warnings = planParserAdvisories(plan);
    this.planMode = true;
    if (this.planBroadcast) {
      try { await this.planBroadcast.set(plan); }
      catch (err) { console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] plan_set broadcast failed:`, err); }
    }
    return { warnings };
  }

  private async handleExitPlanMode(summary: string | undefined): Promise<void> {
    this.planMode = false;
    if (this.planBroadcast) {
      try { await this.planBroadcast.exited(summary); }
      catch (err) { console.warn(`[claude-native:${this.workflowId.slice(0, 8)}] plan_exited broadcast failed:`, err); }
    }
  }

  private batchMarkerPath(): string | null {
    const cwd = this.config.persistenceCwd ?? this.config.cwd;
    return !this.config.incognito && cwd && WFID_PATTERN.test(this.workflowId) ? join(workflowDir(cwd, this.workflowId), 'pending-subagent-approval.json') : null;
  }

  private async batchCatalog(force: boolean) { return await getCatalog(force, this.config.providerAccountRef); }

  private async approveTaskBatch(blocks: ToolUseBlock[]): Promise<boolean> {
    if (!blocks.length) return true;
    this.taskBatchRefusal = 'Task not started: the operator denied the batch.';
    try {
      assertNativeTaskAllowed({ interactionMode: this.config.interactionMode, inCluster: this.config.clusterId !== undefined, taskDisabled: this.taskDisabled });
    } catch {
      for (const block of blocks) this.approvedTaskModels.set(block.id, { input: JSON.stringify(block.input && typeof block.input === 'object' ? block.input : {}) });
      return true;
    }
    if (this.taskStartsThisTurn + blocks.length > this.taskPolicy.maxStarts) {
      this.taskBatchRefusal = `Task not started: the batch exceeds the limit of ${this.taskPolicy.maxStarts} starts per turn.`;
      return false;
    }
    const turn = this.taskTurn;
    const entries = blocks.map((block) => {
      const input = block.input && typeof block.input === 'object' ? block.input as Record<string, unknown> : {};
      const requested = typeof input.model === 'string' ? input.model.trim() : '';
      return { block, input, requested, effective: this.taskPolicy.model || requested || this.config.model };
    });
    const reasons = nativeTaskBatchApprovalReasons({ starts: this.taskStartsThisTurn, parentModel: this.config.model, effectiveModels: entries.map((e) => e.effective), requestedModels: entries.map((e) => e.requested).filter(Boolean) });
    let selected: string | undefined;
    if (reasons.length) {
      const snapshot = await this.batchCatalog(false);
      if (turn !== this.taskTurn || turn.signal.aborted) throw new Error('AbortError: Task batch cancelled');
      const models: string[] = snapshot.models.length ? snapshot.models.map((m) => m.id) : [...CLAUDE_MODELS];
      const detail = entries.map((e, i) => `${i + 1}. ${String(e.input.description ?? 'Task').slice(0, 120)}; requested: ${e.requested || 'parent'}; effective: ${e.effective}`).join('\n');
      const payload = Buffer.from(JSON.stringify({ models })).toString('base64url');
      const question = `[BATCH_APPROVAL:${payload}]\nStart ${entries.length} sub-agent${entries.length === 1 ? '' : 's'}? ${reasons.includes('count') ? 'This exceeds four starts in this turn. ' : ''}${reasons.includes('unknown_cost') ? 'Relative model cost is unknown.' : ''}\n${detail}`;
      const valid = (value: string) => value === 'allow' || value === 'deny' || (value.startsWith('model:') && models.includes(value.slice(6)));
      const marker = this.batchMarkerPath();
      if (marker) {
        const cwd = this.config.persistenceCwd ?? this.config.cwd!;
        ensureProjectStateIgnore(cwd);
        await atomicWriteFile(marker, '{"pending":true}\n');
      }
      let answer: string;
      try {
        if (turn !== this.taskTurn || turn.signal.aborted) throw new Error('AbortError: Task batch cancelled');
        answer = await this.handleAskUserQuestion(question, undefined, valid);
      } finally {
        if (marker) await fs.rm(marker, { force: true });
      }
      if (turn !== this.taskTurn || turn.signal.aborted) throw new Error('AbortError: Task batch cancelled');
      if (answer === 'deny') return false;
      if (answer.startsWith('model:')) selected = answer.slice(6);
      const current = await this.batchCatalog(true);
      if (turn !== this.taskTurn || turn.signal.aborted) throw new Error('AbortError: Task batch cancelled');
      if (!current.fresh || !current.models.length) {
        this.taskBatchRefusal = 'Task not started: model availability could not be checked.';
        this.emit('system_notice', 'Sub-agent batch not started: model availability could not be checked.');
        return false;
      }
      const available = current.models.map((m) => m.id);
      const proposed = selected ? [selected] : entries.map((e) => e.effective);
      if (proposed.some((model) => !available.includes(model) && !available.includes(resolveClaudeAliasFromCatalog(model, this.config.providerAccountRef)))) {
        this.taskBatchRefusal = 'Task not started: a selected model is no longer available.';
        this.emit('system_notice', 'Sub-agent batch not started: a selected model is no longer available.');
        return false;
      }
    }
    for (const entry of entries) this.approvedTaskModels.set(entry.block.id, { model: selected, input: JSON.stringify(entry.input) });
    return true;
  }

  private async handleAskUserQuestion(question: string, options: string[] | undefined, validate?: (reply: string) => boolean): Promise<string> {
    if (this.pendingQuestion) {
      throw new Error('another question is awaiting response');
    }
    const id = `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let optionsLine = '';
    if (options && options.length > 0) {
      const encoded = options.map((o) => o.replace(/\|/g, '\\|')).join(' | ');
      optionsLine = `\n[ASK_OPTIONS:${encoded}]`;
    }
    this.emit('system_notice', `[ASK:claude-native:${id}] ${question}${optionsLine}`);
    return await new Promise<string>((resolve, reject) => {
      this.pendingQuestion = { id, text: question, options, validate, resolve, reject };
    });
  }

  private async handleSpawnTask(args: { description: string; prompt: string; subagentType?: string; model?: string; toolUseId: string; requestId?: string; background?: boolean }): Promise<string> {
    assertNativeTaskAllowed({ interactionMode: this.config.interactionMode, inCluster: this.config.clusterId !== undefined, taskDisabled: this.taskDisabled });
    if (!this.taskHandler) throw new Error('Task handler not registered');
    const turn = this.taskTurn;
    // A foreground child ends with the turn; a background one with the tab.
    const background = args.background === true;
    const life = background ? this.backgroundLife : turn;
    const fenced = () => life.signal.aborted || (!background && this.taskTurn !== turn);
    const batchModel = this.approvedTaskModels.get(args.toolUseId)?.model;
    const spawnPolicy = batchModel ? { ...this.taskPolicy, model: batchModel } : this.taskPolicy;
    const request = new AbortController();
    const requestId = args.requestId ?? `task-${crypto.randomUUID()}`;
    this.taskRequests.set(requestId, request);
    const operatorCancellation = () => `Task ${requestId}: the operator cancelled this sub-agent. Do not start a replacement unless the operator asks. Count this task as cancelled in your final reply.`;
    let queued = false;
    let chosenModel: string | undefined;
    let handle: TaskSpawnHandle;
    try {
      handle = await this.taskHandler({
        parentWorkflowId: this.workflowId,
        taskId: requestId, turnSignal: turn.signal, ...(background ? { lifetimeSignal: life.signal } : {}), signal: request.signal,
        policy: spawnPolicy,
        description: args.description, prompt: args.prompt, subagentType: args.subagentType, model: args.model,
        onStarted: () => { if (this.taskTurn === turn) this.taskStartsThisTurn++; },
        onQueued: (model) => {
          if (life.signal.aborted || request.signal.aborted) throw new Error('AbortError: Task cancelled');
          chosenModel = model; queued = true;
          const startedAt = Date.now();
          this.unsettledTasks.set(requestId, { toolUseId: args.toolUseId, startedAt });
          this.emitTaskEvent('task_started', { taskId: requestId, toolUseId: args.toolUseId, description: args.description, startedAt, phase: 'queued', model, ...(background ? { background: true } : {}) });
        },
        onModel: (model) => {
          chosenModel = model;
          if (this.tasksByTaskId.has(requestId) && this.unsettledTasks.has(requestId)) {
            this.emitTaskEvent('task_status', { taskId: requestId, toolUseId: args.toolUseId, phase: 'running', elapsedMs: 0, model });
          }
        },
      });
      if (request.signal.aborted || fenced()) {
        handle.finalText.catch(() => {});
        handle.cancel();
        throw new Error('AbortError: Task cancelled during initialization');
      }
    } catch (err) {
      if (queued && this.unsettledTasks.delete(requestId)) {
        const text = String(err);
        this.emitTaskEvent('task_status', { taskId: requestId, toolUseId: args.toolUseId, phase: /AbortError/.test(text) ? 'cancelled' : 'error', elapsedMs: 0, summary: text.slice(0, 200) });
      }
      this.taskRequests.delete(requestId);
      if (request.signal.aborted && !life.signal.aborted) return operatorCancellation();
      throw err;
    }
    this.taskRequests.delete(requestId);
    this.taskRequests.set(handle.taskId, request);
    this.unsettledTasks.delete(requestId);
    this.tasksByTaskId.set(handle.taskId, handle);
    const startedAt = Date.now();
    this.unsettledTasks.set(handle.taskId, { toolUseId: args.toolUseId, startedAt });
    // Lifecycle broadcast — picked up by ClaudeNativeTurn → WorkerManager →
    // seedWorker.ts which adds workflowId and forwards as `task_started`.
    this.emitTaskEvent('task_started', {
      ...(background ? { background: true } : {}),
      taskId: handle.taskId,
      childWorkflowId: handle.childWorkflowId,
      toolUseId: args.toolUseId,
      description: args.description,
      model: chosenModel ?? handle.model ?? args.model ?? this.config.model,
      startedAt,
    });
    let finalText: string;
    try {
      finalText = await handle.finalText;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const phase: 'cancelled' | 'error' = /AbortError/i.test(msg) ? 'cancelled' : 'error';
      // Already reported by cancel().
      if (this.unsettledTasks.delete(handle.taskId)) {
        this.emitTaskEvent('task_status', {
          taskId: handle.taskId,
          toolUseId: args.toolUseId,
          phase,
          elapsedMs: Date.now() - startedAt,
          summary: phase === 'cancelled' ? 'Cancelled.' : msg.slice(0, 200),
        });
      }
      if (request.signal.aborted && !life.signal.aborted) return operatorCancellation();
      return `[error] Task ${handle.taskId} failed: ${msg.slice(0, 500)}`;
    } finally {
      this.taskRequests.delete(handle.taskId);
    }
    if (!this.unsettledTasks.delete(handle.taskId)) return finalText;
    this.emitTaskEvent('task_status', {
      taskId: handle.taskId,
      toolUseId: args.toolUseId,
      phase: 'done',
      elapsedMs: Date.now() - startedAt,
      summary: finalText.slice(0, 200),
    });
    const overridden = spawnPolicy.model && args.model
      && resolveClaudeAliasFromCatalog(spawnPolicy.model, this.config.providerAccountRef) !== resolveClaudeAliasFromCatalog(args.model, this.config.providerAccountRef);
    return overridden
      ? `${finalText}\n\nSub-agent used ${chosenModel ?? handle.model ?? spawnPolicy.model}: the operator's model selection overrides the requested ${args.model}.`
      : finalText;
  }

  hasActiveTask(taskId: string): boolean {
    return this.taskRequests.has(taskId) || this.unsettledTasks.has(taskId);
  }

  cancelTask(taskId: string): boolean {
    const request = this.taskRequests.get(taskId);
    const handle = this.tasksByTaskId.get(taskId);
    if (request) request.abort();
    if (handle) handle.cancel();
    return !!(request || handle);
  }

  private async handleReadTaskOutput(taskId: string): Promise<string> {
    const handle = this.tasksByTaskId.get(taskId);
    if (!handle && this.backgroundTaskIds.has(taskId)) return `[queued] task ${taskId} is waiting for a running place.`;
    if (!handle) return `[error] no such task: ${taskId}`;
    const { output, settled } = handle.read();
    const head = settled ? '[settled]' : '[in-flight]';
    const TAIL_CAP = 64 * 1024;
    const tail = output.length <= TAIL_CAP
      ? output
      : `[…truncated head ${output.length - TAIL_CAP} bytes]\n` + output.slice(output.length - TAIL_CAP);
    return `${head} task ${taskId} (child ${handle.childWorkflowId.slice(0, 8)})\n\n${tail || '(no output yet)'}`;
  }

  private makeAbortSignal(which: 'inFlight' | 'toolAbort'): AbortSignal {
    if (which === 'inFlight') {
      this.inFlight ??= new AbortController();
      return this.inFlight.signal;
    }
    this.toolAbort ??= new AbortController();
    return this.toolAbort.signal;
  }

  // Map Anthropic SDK errors → retry / system_notice / hard fail.
  private async handleApiError(err: unknown, attempt: number): Promise<'retry' | 'fatal'> {
    // SDK streaming errors (SSE `error` event mid-stream) are thrown as
    // `new APIError(undefined, body, undefined, headers, type)` — status is
    // explicitly `undefined`. The inner error subtype lands on `e.type` (the
    // SDK's own `.type` property), NOT on `e.error.type` (which is the outer
    // body wrapper field "error"). Read `e.type` first so overloaded/rate-limit
    // mid-stream errors are correctly classified for retry.
    const e = err as { status?: number; message?: string; error?: { type?: string; message?: string; error?: { type?: string; message?: string } }; type?: string; name?: string; code?: string; cause?: { code?: string } };
    const name = e.name ?? '';
    // Inner message is at e.error.error.message (full body → error → message)
    // for streaming errors; fall back through outer body message and SDK message.
    const msg = e.error?.error?.message || e.error?.message || e.message || String(err);
    const errType = e.type ?? e.error?.type ?? '';

    if (this.cancelRequested || name === 'AbortError' || name === 'APIUserAbortError') {
      this.emit('error', 'Worker killed');
      return 'fatal';
    }
    const status = e.status ?? 0;
    // 401 — auth failure. NOTE: ensureLiveTokens only refreshes near local
    // expiresAt, so a token Anthropic revoked EARLY sails through it and 401s
    // here having never touched the refresh chain. A1: try one forced refresh
    // per turn before declaring re-auth (docs/REMOTE_MANAGEMENT.md).
    if (status === 401 || errType === 'authentication_error') {
      // Guard on the attempt budget too: a 'retry' returned on the final
      // attempt is discarded by streamOneRound's loop, which would end the
      // turn silently with no [AUTH:claude] surface at all.
      if (!this.forcedAuthRefreshThisTurn && attempt < MAX_RETRY_ATTEMPTS - 1) {
        this.forcedAuthRefreshThisTurn = true;
        try {
          await forceRefreshTokens(this.clientTokenObtainedAt ?? 0, this.config.providerAccountRef);
          // On-disk tokens rotated → obtainedAt mismatch → client rebuild.
          await this.ensureStarted();
          console.log(`[claude-native:${this.workflowId.slice(0, 8)}] 401 on unexpired token — forced refresh ok, retrying`);
          return 'retry';
        } catch (refreshErr) {
          // refreshUnlocked already journaled `refresh rejected (NNN)` when the
          // endpoint said no; anything else (network, no-auth) logs here. Fall
          // through to the re-auth surface either way.
          const detail = refreshErr instanceof Error ? refreshErr.message : String(refreshErr);
          console.error(`[claude-native:${this.workflowId.slice(0, 8)}] 401 → forced refresh failed: ${detail}`);
        }
      }
      this.authFailureCount += 1;
      const detail = 'The provider rejected this account credentials';
      // A2 — flip the live auth-problem flag (phone console banner + one
      // auth-expired notice). Cleared by a successful refresh/bootstrap.
      markClaudeAuthProblem(detail, this.config.providerAccountRef);
      const loud = this.authFailureCount >= AUTH_FAILURE_LOUD_THRESHOLD;
      const prefix = loud
        ? `[AUTH:claude] Repeated Claude auth failures (${this.authFailureCount}). Re-login required to continue.`
        : `[AUTH:claude] Claude authentication failed: ${detail}. Re-login to continue.`;
      this.emit('system_notice', prefix, this.authRecovery);
      this.emit('error', `claude auth failed (${status})`);
      return 'fatal';
    }
    if (status === 413 || errType === 'request_too_large') {
      this.emit('system_notice', `Anthropic request_too_large: ${msg} — Handoff is recommended.`);
      this.emit('error', 'request_too_large');
      return 'fatal';
    }
    const gatewayError = status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 524);
    // The SDK wraps failures before headers in APIConnectionError (including
    // APIConnectionTimeoutError). A dropped response body can instead expose
    // the fetch socket error directly; do not retry arbitrary statusless errors.
    const connectionCode = e.cause?.code ?? e.code ?? '';
    const connectionError = status === 0 && (err instanceof Anthropic.APIConnectionError
      || /^(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|UND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT))$/.test(connectionCode));
    const transportError = gatewayError || connectionError;
    if (transportError || status === 429 || status === 529 || errType === 'rate_limit_error' || errType === 'overloaded_error' || status === 500 || errType === 'api_error') {
      // H10 — honor Anthropic's own retry timing when it sends one. `retry-after`
      // (seconds or HTTP-date) wins; else the soonest `anthropic-ratelimit-*-reset`.
      // Falls back to the fixed 15/30/60s ladder when no usable header is present
      // (e.g. mid-stream SSE errors, which carry no headers). With the SDK's
      // internal retries now off (maxRetries:0) this ladder is the only backoff.
      const headers = (e as { headers?: unknown }).headers;
      const timing = resolveRateLimitWait(headers, Date.now());
      const kind = classifyRateLimit(status, errType, headers);
      const backoff = timing.waitMs ?? RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)];
      const via = timing.source
        ? ` (per ${timing.source}${timing.capped ? ', capped' : ''})`
        : '';
      const label = gatewayError ? `gateway error (HTTP ${status})`
        : connectionError ? (err instanceof Anthropic.APIConnectionTimeoutError ? 'connection timeout' : 'connection error')
        : kind === 'genuine'
        ? `rate limit (${errType || `HTTP ${status}`})`
        : `overload (${errType || `HTTP ${status}`})`;
      // Same attempt-budget guard as the auth / thinking branches: a 'retry'
      // on the last attempt is discarded by streamOneRound, which returns null
      // WITHOUT emitting — runTurn reads null as "error already emitted", so a
      // third consecutive 429/529/500 left the tab busy forever.
      if (attempt >= MAX_RETRY_ATTEMPTS - 1) {
        this.emit('system_notice', transportError
          ? `Anthropic could not be reached${gatewayError ? ` (HTTP ${status})` : ` (${label})`} after ${MAX_RETRY_ATTEMPTS} attempts. The conversation is intact; send a message to continue.`
          : `Anthropic ${label}: still failing after ${MAX_RETRY_ATTEMPTS} attempts — giving up on this turn. ${msg.slice(0, 300)}`);
        this.emit('error', `claude-native: ${label} after ${MAX_RETRY_ATTEMPTS} attempts`);
        return 'fatal';
      }
      this.emit('system_notice', `Anthropic ${label}: retrying in ${Math.round(backoff / 1000)}s${via} (${attempt + 1}/${MAX_RETRY_ATTEMPTS})…`);
      try { await sleepWithSignal(backoff, this.inFlight?.signal); }
      catch { this.emit('error', 'Worker killed'); return 'fatal'; }
      return 'retry';
    }
    // docs/PROVIDERS.md - preserved-thinking rejection (edited
    // history from a pre-refactor session, or an enforced org without the
    // beta). One-time recovery: drop every thinking block and retry once.
    if (status === 400 && isThinkingBindingError(msg) && !this.bindingStripUsed && attempt < MAX_RETRY_ATTEMPTS - 1) {
      this.bindingStripUsed = true;
      const stripped = stripAllThinkingBlocks(this.messages as Array<{ role?: string; content?: unknown }>, THINKING_ONLY_PLACEHOLDER);
      this.workflowEventBroadcast({
        type: 'ctx_action',
        workflowId: this.workflowId,
        action: 'strip_thinking_binding_mismatch',
        trigger: 'recovery',
        detail: `Anthropic rejected a replayed thinking block (${msg.slice(0, 200)}); stripped ${stripped.blocks} thinking block(s) from ${stripped.messages} assistant message(s) and retrying once`,
      });
      this.emit('system_notice', `Anthropic rejected replayed thinking (edited history); retrying without ${stripped.blocks} thinking block(s).`);
      return 'retry';
    }
    // The org / model doesn't take one of the append-only wire features.
    // Thaw: drop Arco's role:'system' messages, forget the freeze, and run
    // rebuild-per-request (the pre-plan behaviour) for the rest of this worker.
    if (status === 400 && !this.prefixThawed && isPrefixFeatureRejection(msg) && attempt < MAX_RETRY_ATTEMPTS - 1) {
      this.prefixThawed = true;
      const removed = removeArcoSystemMessages(this.messages);
      this.resetPrefixFreeze('thaw');
      this.workflowEventBroadcast({
        type: 'ctx_action',
        workflowId: this.workflowId,
        action: 'system_delta',
        trigger: 'recovery',
        detail: `Anthropic rejected an append-only prefix feature (${msg.slice(0, 200)}); removed ${removed} Arco system message(s) and fell back to rebuild-per-request for this worker`,
      });
      this.emit('system_notice', `Anthropic rejected a mid-conversation prefix update (${msg.slice(0, 160)}); this tab falls back to rebuilding its system prompt per request.`);
      return 'retry';
    }
    // Non-retryable: invalid_request, permission, billing, not_found.
    this.emit('system_notice', `Anthropic ${errType || `HTTP ${status}`}: ${msg.slice(0, 500)}`);
    this.emit('error', `claude-native: ${msg.slice(0, 200)}`);
    return 'fatal';
  }

}
