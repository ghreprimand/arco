// ── Workflow / worker config + session metadata types ──

import type { EffortLevel, ModelName, ProviderName } from './providers.js';
import type { NativeSubagentPolicy, AdvancedOptions } from './settings.js';
import type { ResolvedMcpServer } from './mcp.js';
import type { GenesisSeed } from './genesis.js';

// An absent worker policy inherits the cluster policy, or retains legacy behavior.
export interface AutoCompactionPolicy {
  enabled: boolean;
  thresholdPercent: number;
}

export function isAutoCompactionPolicy(value: unknown): value is AutoCompactionPolicy {
  if (!value || typeof value !== 'object') return false;
  const policy = value as Record<string, unknown>;
  return typeof policy.enabled === 'boolean' && typeof policy.thresholdPercent === 'number'
    && Number.isInteger(policy.thresholdPercent) && policy.thresholdPercent >= 30 && policy.thresholdPercent <= 95;
}

export function resolveAutoCompactionPolicy(
  worker: AutoCompactionPolicy | undefined,
  cluster: AutoCompactionPolicy | undefined,
): AutoCompactionPolicy | undefined {
  const selected = worker !== undefined ? worker : cluster;
  if (selected === undefined) return undefined;
  // Malformed saved or wire data must not fall back to a legacy auto-on path.
  return isAutoCompactionPolicy(selected) ? selected : { enabled: false, thresholdPercent: 80 };
}

// Leave ten percent of the context window for the compaction request itself.
export function resolveProviderAutoCompaction(worker: AutoCompactionPolicy | undefined, cluster: AutoCompactionPolicy | undefined, provider: string, transport: string, serverCompact: boolean, savedOllamaPolicy = false): AutoCompactionPolicy | undefined {
  const explicit = resolveAutoCompactionPolicy(worker, cluster);
  if (explicit) return explicit;
  if (provider === 'ollama' && savedOllamaPolicy) return undefined;
  // OpenRouter compacts between turns with one summary request to the tab's model.
  if (provider === 'ollama' || provider === 'openrouter' || provider === 'allmodels' || (provider === 'claude' && transport === 'native' && !serverCompact)) return { enabled: true, thresholdPercent: 90 };
  return undefined;
}

// Auto-handoff (operator decision for 0.1.5): auto-compaction handles context
// fill; auto-handoff starts a fresh session after N compactions in the same
// conversation, at a turn boundary. Off by default; N = 5 when turned on.
export type AutoHandoffMode = 'quick' | 'original-worker' | 'fresh-summarizer';
export const AUTO_HANDOFF_DEFAULT_COMPACTIONS = 5;
export const AUTO_HANDOFF_MIN_COMPACTIONS = 1;
export const AUTO_HANDOFF_MAX_COMPACTIONS = 20;
export interface AutoHandoffConfig {
  enabled: boolean;
  // Compactions in one conversation before the handoff. Absent = 5.
  afterCompactions?: number;
  mode?: AutoHandoffMode;
  summarizer?: { provider: ProviderName; model?: ModelName; effort?: EffortLevel };
  // The context percentages Arco 0.1.4 used. Kept and written only so that
  // after going back to 0.1.4 a tab still hands off (0.1.4 needs both and
  // never fires without them). Arco 0.1.5 does not read them.
  warnAt?: number;
  autoAt?: number;
}

// Arco 0.1.4's defaults and slider ranges for the legacy percentages.
export const AUTO_HANDOFF_LEGACY_WARN_AT = 75;
export const AUTO_HANDOFF_LEGACY_AUTO_AT = 90;
function legacyPercent(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function clampAutoHandoffCompactions(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return AUTO_HANDOFF_DEFAULT_COMPACTIONS;
  return Math.min(AUTO_HANDOFF_MAX_COMPACTIONS, Math.max(AUTO_HANDOFF_MIN_COMPACTIONS, Math.round(value)));
}

// Saved configs from before 0.1.5 carry `warnAt` / `autoAt` percentages. An
// auto-handoff that was on stays on with N = 5; one that was off stays off.
// The percentages have no effect in 0.1.5 but are always present in the
// result (the saved pair, else 75 and 90), so every saved form also works in
// 0.1.4. Anything malformed reads as absent.
export function normalizeAutoHandoff(raw: unknown): AutoHandoffConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled !== 'boolean') return undefined;
  const out: AutoHandoffConfig = {
    enabled: r.enabled,
    afterCompactions: clampAutoHandoffCompactions(r.afterCompactions),
    warnAt: legacyPercent(r.warnAt, AUTO_HANDOFF_LEGACY_WARN_AT, 60, 85),
    autoAt: legacyPercent(r.autoAt, AUTO_HANDOFF_LEGACY_AUTO_AT, 75, 95),
  };
  if (r.mode === 'quick' || r.mode === 'original-worker' || r.mode === 'fresh-summarizer') out.mode = r.mode;
  const s = r.summarizer as Record<string, unknown> | undefined;
  if (s && typeof s === 'object' && typeof s.provider === 'string') {
    out.summarizer = {
      provider: s.provider as ProviderName,
      ...(typeof s.model === 'string' ? { model: s.model as ModelName } : {}),
      ...(typeof s.effort === 'string' ? { effort: s.effort as EffortLevel } : {}),
    };
  }
  return out;
}

// Whether Arco can count compactions for this tab, and so run auto-handoff.
// `compaction` is the resolved auto-compaction policy (resolveProviderAutoCompaction),
// `ollamaSavedEnabled` the global Ollama compaction switch when that applies.
export type AutoHandoffAvailability =
  | { available: true; counts: string }
  | { available: false; reason: string; needsAutoCompaction?: true };

export function autoHandoffAvailability(input: {
  provider: string;
  claudeTransport?: string;
  codexTransport?: string;
  chat?: boolean;
  compaction?: AutoCompactionPolicy;
  ollamaSavedEnabled?: boolean;
}): AutoHandoffAvailability {
  const needs = (): AutoHandoffAvailability => ({ available: false, needsAutoCompaction: true, reason: 'Needs auto-compaction. Turn on AUTO-COMPACTION to use auto-handoff.' });
  if (input.chat) return { available: false, reason: 'Chat tabs do not hand off automatically.' };
  switch (input.provider) {
    case 'claude':
      if (input.claudeTransport !== 'native') return { available: true, counts: 'Counts the compactions the Claude CLI reports.' };
      return input.compaction?.enabled ? { available: true, counts: 'Counts Claude Native compactions (automatic and COMPACT).' } : needs();
    case 'codex':
      if (input.codexTransport !== 'appserver') return { available: false, reason: 'Codex on the exec transport does not report compactions. Use the app-server transport.' };
      return { available: true, counts: 'Counts the compactions Codex reports, including its own.' };
    case 'ollama':
      return input.compaction?.enabled || (input.compaction === undefined && input.ollamaSavedEnabled !== false) ? { available: true, counts: 'Counts Arco\'s Ollama compactions.' } : needs();
    case 'openrouter':
      return input.compaction?.enabled ? { available: true, counts: 'Counts Arco\'s OpenRouter compactions (automatic and COMPACT).' } : needs();
    case 'allmodels':
      return input.compaction?.enabled ? { available: true, counts: 'Counts Arco\'s ALLMODELS compactions (automatic and COMPACT).' } : needs();
    case 'cursor':
      return { available: false, reason: 'Cursor compresses its context without reporting it, so Arco cannot count compactions.' };
    default:
      return { available: false, reason: 'This provider has no compaction. Use HANDOFF when the context fills.' };
  }
}

export interface WorkflowSessionMetadata {
  // Read-only historical continuation metadata; no active provider uses this kind.
  sessionKind?: 'antigravity-cascade';
  cascadeId?: string;
  opaqueContext?: boolean;
  arcoAutoCompact?: boolean;
  contextLabel?: string;
}

// §4.1 — posture-based toolsets. A per-tab pill that filters the Native tool
// union to a named, deterministic bundle (cuts tool-def tokens + attention
// dilution). SESSION-LOCAL + NON-PERSISTENT (lives in WorkflowState, never
// meta.json) so a reload returns to 'full'. The bundle mapping is the single
// source of truth in server/src/providers/claude-native/toolPosture.ts
// (clusterEfficiency.ts pattern). Native-only. Four-question test: operator-set
// pill, deterministic readable bundles, logged via the set event, reversible
// (flip back to full).
export const TOOL_POSTURES = ['full', 'coding', 'chat', 'review'] as const;
export type ToolPosture = (typeof TOOL_POSTURES)[number];
export function isToolPosture(v: unknown): v is ToolPosture {
  return typeof v === 'string' && (TOOL_POSTURES as readonly string[]).includes(v);
}
export const TOOL_POSTURE_DEFAULT: ToolPosture = 'full';

// Stable identity for an Arco-managed skill. Bodies deliberately stay on
// disk: a pinned tab re-resolves SKILL.md every turn so edits take effect
// immediately without bloating meta.json or the wire protocol.
export interface ArcoSkillRef {
  scope: 'project' | 'global';
  slug: string;
}

// Tab-level config. In Lite, these fields describe the *primary worker's*
// (the one long-lived chat agent per tab) provider/model/effort. Persisted
// shape is flat; nested `primary: PrimaryWorkerConfig` (plan §7) can land
// later as another mechanical rename if the surface gets big.
export interface WorkflowConfig {
  autoCompaction?: AutoCompactionPolicy;
  name: string;
  // docs/PROTOCOL_CLUSTER.md - tab kind discriminator. Absent or
  // 'workflow' = the existing single-primary tab shape (every persisted
  // pre-Phase-2 tab back-compats to this). 'cluster' = a parent tab that
  // hosts N member workflows; created via cluster_create, never via
  // create_workflow. Cluster tabs do not carry a primary worker — the
  // primaryProvider/primaryModel/primaryEffort fields are unused for
  // kind='cluster'. The client routes cluster tabs to ClusterTab; non-
  // cluster tabs to WorkflowView.
  kind?: 'workflow' | 'cluster' | 'chat';
  // Chat-only privacy mode. Incognito conversations live solely in server +
  // browser memory: no Arco events.jsonl/meta.json/Recall entry and no
  // localStorage job snapshot. A reload, tab close, or server restart loses
  // the conversation. Provider-side API retention remains provider-owned.
  incognito?: boolean;
  // Chat-only web access (web_search / web_fetch). Chat tabs otherwise expose
  // no tools at all, which is why an operator asking for a lookup got "I have
  // no web access here" instead of an answer. Absent ⇒ armed for a saved Chat,
  // disarmed for an Incognito Chat (a query leaves the machine, so incognito
  // opts in explicitly). Only claude / codex chats can honor it — see
  // CHAT_WEB_PROVIDERS. Ignored on kind!=='chat' tabs, which get the full
  // agent toolset anyway.
  chatWebAccess?: boolean;
  // docs/VOICE.md - this Chat is the hands-free "Computer" operator. It
  // exposes bounded arco_* tools that run in the owning browser. Codex
  // carries one arco-voice MCP child; Native/local APIs share its relay. Second documented exception to toolless Chat.
  voiceOperator?: boolean;
  computerContext?: import('./voiceOperator.js').ComputerContextState;
  primaryProvider?: ProviderName;
  primaryModel: ModelName;
  primaryEffort: EffortLevel;
  // docs/ARCHITECTURE.md - transient client-only token. The RESEARCH
  // dialog's "new tab" path mints this and threads it onto the spawned tab's
  // config so the client can recognize the resulting `workflow_created` and
  // fire the deferred `research_request` against the new workflow id. The
  // server treats it as an opaque passthrough (echoed back in workflow_created,
  // never persisted meaningfully). Absent on every ordinary tab.
  researchSpawnToken?: string;
  // docs/ARCHITECTURE.md - transient client-only token, same shape +
  // lifecycle as researchSpawnToken. The template picker mints this and threads
  // it onto the new tab's config so the client can recognize the resulting
  // `workflow_created` and apply the deferred seedPrompt (composer pre-fill) +
  // plan (POST /api/plans attach). Server treats it as opaque passthrough
  // (echoed in workflow_created, never persisted meaningfully). Never
  // auto-sends — pre-fill only (§D4 design decision 2). Absent on ordinary tabs.
  templateSpawnToken?: string;
  // Transient/durable provenance for a worktree bake-off attempt. These
  // fields identify the attempt in the UI; authority remains with the
  // source workflow's Bake-off tab and manifest.
  bakeoffId?: string;
  bakeoffAttemptId?: string;
  bakeoffSourceWorkflowId?: string;
  // A managed bake-off worktree is byte-identical to this operator-opened
  // source repo at creation. DD7 resolves the trust decision from this source
  // path while still discovering/reading resources from the worktree path.
  managedWorktreeSourceCwd?: string;
  // Provider-account profile id, scoped to primaryProvider. v1 routes Codex
  // by setting CODEX_HOME per worker; unset preserves legacy default auth.
  providerAccountRef?: string;
  skipPermissions: boolean;
  workingDirectory: string;
  resumeSessionId?: string;
  // Arco workflow id to resume. Kept for back-compat with any old
  // persisted state; Phase 3 replaced the picker with native-session ids.
  resumeWorkflowId?: string;
  // Narrow which provider pools this tab may use. Undefined or empty means
  // "all available providers".
  allowedProviders?: ProviderName[];
  // Pass --fast on Claude primary spawn for faster (higher-throughput)
  // output. Opus 4.6 fast-mode toggle parity with native CLI. Default false.
  fastMode?: boolean;
  advanced?: AdvancedOptions;
  // Per-tab auto-handoff: off when absent; when on, a handoff starts after
  // `afterCompactions` (default 5) compactions in one conversation.
  // `mode` picks quick deterministic, original-worker, or fresh-summarizer.
  // Absent resolves from the global default, then quick. `summarizer` pins
  // which model writes a
  // fresh-summarizer handoff (per-tab override; falls back to the global
  // settings.handoffSummarizer, then the tab's primary). model/effort optional
  // - the resolver uses the primary model and medium effort when absent.
  autoHandoff?: AutoHandoffConfig;
  // §2.1 — per-tab auto-fold (Claude Native only). When enabled, an in-place
  // deterministic Fold fires once the §2.3 budget meter's effective-window pct
  // crosses `foldAt`. A Fold is not a compaction for auto-handoff counting. `tailBudget` is the verbatim-tail
  // token budget (default ~20% of the model window). OFF by default — like
  // auto-handoff it's an operator-armed surface. Persisted to meta.json.
  autoFold?: {
    enabled: boolean;
    foldAt: number;
    tailBudget?: number;
  };
  // Phase 6e — per-tab Codex transport override. Falls through to the
  // settings cascade (`settings.codex.transport`) when absent; final default
  // is `'exec'`. Only honored on Codex tabs. Persisted to meta.json so it
  // survives reload + server restart. See docs/PROVIDERS.md
  codexTransport?: 'exec' | 'appserver';
  // Codex context-window policy. Absent / 'max' asks Codex for the selected
  // model's live catalog max; 'standard' leaves Codex at its conservative
  // catalog default. Persisted per tab. Codex still reports the authoritative
  // effective window after each turn.
  codexContextPolicy?: 'max' | 'standard';
  // Phase 7a — per-tab Claude transport override. Falls through to
  // `settings.claude.transport` cascade; final default `'cli'`. Only
  // honored on Claude tabs. See docs/PROVIDERS.md
  claudeTransport?: 'cli' | 'native';
  // docs/PROVIDERS.md - sticky per-tab ultracode mode (default off / undefined).
  // While on, every Claude turn is forced onto the CLI transport with the
  // Workflow tool + xhigh (the harness WorkflowTool lives only in the `claude`
  // binary). The force happens at turn time in turnEngine WITHOUT overwriting
  // `claudeTransport`, so the operator's stored base transport (e.g. 'native')
  // is preserved and restores itself the moment ultracode is turned off — no
  // separate "remembered base" field needed. Persisted to meta.json.
  ultracode?: boolean;
  // Per-tab override for the Claude Native web_search / web_fetch per-turn
  // budget (the Anthropic server tools' `max_uses`). Absent ⇒ the server
  // default (DEFAULT_WEB_TOOL_MAX_USES, 15). Native-only — CLI Claude uses the
  // `claude` binary's own web tooling and ignores this. Persisted to meta.json.
  webSearchMaxUses?: number;
  // Phase 7c-followup — Claude Native worker support for Anthropic's
  // server-managed `compact_20260112` context management. When explicitly
  // enabled, the worker appends `compact-2026-01-12` to the request's anthropic-beta
  // header on each turn so Anthropic transparently summarizes earlier
  // history once the model's compaction trigger fires. Only honored on
  // Claude Native tabs whose active model exposes the capability in the
  // catalog; ignored otherwise. Coexists with `autoHandoff.enabled` —
  // both can be on (two safety nets) or either off. See
  // docs/PROVIDERS.md
  claudeNativeCompact?: boolean;
  // Debug override for Claude Native adaptive-thinking models. Default false:
  // adaptive models get interleaved thinking automatically and do not need
  // the `interleaved-thinking-2025-05-14` beta. True forces that beta anyway
  // for A/B testing if a future model regresses on multi-tool reasoning.
  claudeNativeForceInterleavedThinkingBeta?: boolean;
  // Adaptive-thinking display for Claude Native models. Absent / 'omitted'
  // keeps the Claude-Code-parity default (no thinking streamed back — a long
  // Fable/Opus think is invisible in the Activity tab). 'summarized' streams
  // summarized thinking deltas, which land as primary_thinking Activity rows
  // and keep the stuck-detector clock fresh. Budget-thinking models already
  // stream summarized thinking and ignore this. Persisted to meta.json.
  claudeNativeThinkingDisplay?: 'omitted' | 'summarized' | 'updates';
  nativeSubagents?: NativeSubagentPolicy;
  // Server-set marker retained when a Task child is restored.
  claudeNativeTaskDisabled?: boolean;
  // NATIVE_COMPACTION_PLAN Phase 3 — opt-in auto-continue after a Native
  // compaction. Default false (MANUAL resume): the operator clicks "Continue"
  // in the composer to resume from the compacted seed. When true, the server
  // auto-sends a short continuance prompt after the compaction settles
  // (manual COMPACT button OR Phase 2 between-turn auto path). Kept opt-in
  // because between-turn compaction means the turn already ended — auto-
  // continuing is autonomous continuation, which the autonomy fence
  // (CLAUDE.md) keeps off by default. Native-only.
  nativeCompactAutoContinue?: boolean;
  // docs/PROVIDERS.md - Native-side tool-result filter mode.
  // `off`: no filter; tool stdout/stderr lands verbatim (subject only to
  // the existing 50 MB hard cap).
  // `conservative` (default for new tabs once Phase C ships): the
  // ship-day pack list — bash-cargo-test, bash-jest-vitest, bash-pytest,
  // bash-git-status, bash-find, bash-grep, bash-ls.
  // `aggressive`: reserved for measured-and-promoted packs. Today
  // resolves to the same list as conservative; promoting a pack into
  // aggressive requires a follow-up phase with operator data per the
  // docs/PROVIDERS.md doc-discipline rule.
  // Per-tab CONFIG-tab toggle; only honored on Claude Native tabs.
  efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive';
  // docs/PROVIDERS.md - fact-force first-edit gate toggle.
  // `'on'`: the first `Edit`/`Write`/`MultiEdit` of a turn targeting any
  // not-yet-edited path is intercepted with a synthetic tool_result asking
  // the model to state importers + API surface + the operator instruction
  // it satisfies. `'off'` skips the gate entirely. Per-tab CONFIG toggle;
  // only honored on Claude Native (CLI parity is deferred — master
  // refactor §3.3 F4). Defaults to `'off'`; the operator explicitly opts in.
  efficiencyFactForce?: 'on' | 'off';
  efficiencyConfigProtection?: 'on' | 'off';
  efficiencySandbox?: 'off' | 'on';
  reviewSafeMode?: 'off' | 'on';
  outputStyle?: import('../outputStyle.js').OutputStyle;
  // docs/GOTCHAS.md - operator-set persistent north-star. Short free-text
  // objective ("what is this whole session ultimately in service of") injected as
  // a high-priority stable system block on every turn until cleared. Durable
  // across restarts and resumes (meta.json). ZERO model authority: pure steering
  // context, never a controller — no loop, no completion judge, no spawn. Absent
  // / empty ⇒ no block, byte-identical to pre-feature behavior. Cap
  // GOAL_MAX_BYTES = 2048 (goalBlock.ts). Honored by every transport that folds
  goal?: string;
  // docs/GOTCHAS.md - operator-armed north-star auto-continue. While armed,
  // a deterministic continuation turn is dispatched after each settled turn
  // until the iteration budget runs out or a stop condition trips. Requires a
  // `goal` (there is nothing to continue toward without one). Default absent
  // ⇒ OFF; byte-identical to pre-feature behavior.
  //
  // Deliberately NOT Codex's `create_goal`: the operator arms it (no model
  // tool can), every tick is a real visible turn, the budget is mandatory and
  // finite, and disarming is one click. It carries no model authority — the
  // loop continues because budget remains, never because a model judged the
  // work unfinished. See docs/GOTCHAS.md § Codex app-server for the
  // The distinction prevents provider-owned goals from bypassing these limits.
  goalRun?: {
    enabled: boolean;
    // Iterations armed / left. `remaining` counts down per dispatched tick and
    // is what makes the loop terminate; `total` is kept for the chip's "3/10".
    total: number;
    remaining: number;
    // Output+input tokens accumulated across the run, for the cost chip. An
    // optional ceiling stops the run when crossed (unset ⇒ iterations only).
    tokensUsed: number;
    tokenBudget?: number;
  };
  // Operator-pinned Arco skills. Unlike one-shot `pickedSkills`, these are
  // re-resolved and injected as standing system instructions on every primary
  // turn until removed. Durable across restart / Handoff / Native compaction.
  // References only; SKILL.md remains the source of truth.
  pinnedSkills?: ArcoSkillRef[];
  // REMOTE_MANAGEMENT.md §1.4 — per-workflow opt-in to the management hub. The
  // documented `REMOTE CONTINUATION` gate: default OFF. When false (the
  // default), this workflow is NOT reported to the hub (invisible in the VPS
  // console), remote actions (reply/stop/continue/handoff) are rejected
  // (`remote-disabled`), and it generates NO phone notifications. Flip true to
  // monitor / respond / get notified from the tailnet console. Persists to
  // meta.json. Only meaningful when the instance is hub-linked (ARCO_HUB_URL
  // set); inert otherwise.
  remoteEnabled?: boolean;
  // R1 (docs/REMOTE_MANAGEMENT.md) - SECOND arming for remote DEBAG
  // gate resolution, default OFF. `remoteEnabled` alone lets the phone converse
  // with the workflow; approving/rejecting a parked sensitive tool call from
  // the phone additionally requires this flag. Remote conversation never
  // implies remote approval authority. Persists to meta.json; inert unless
  // hub-linked AND reviewSafeMode is arming gates in the first place.
  remoteGatesEnabled?: boolean;
  // docs/PROVIDERS.md - operator-attached `DeusData/codebase-memory-
  // mcp` for this tab. The binary is operator-installed once per machine
  // (see docs/OPERATIONS.md) and Arco invokes it with `--skip-config` so
  // it doesn't auto-edit other agent configs. Phase F ships UX wiring only;
  // the actual `--mcp-config` write-in at CLI spawn time is deferred to the
  // follow-up that piggybacks on Cluster Phase 3's `mcpConfigWriter`.
  // `attached` is the operator's intent bit; `indexPath` defaults to the
  // workflow's workingDirectory when absent. `lastIndexedAt` + `fileCount`
  // are populated by the one-shot re-index endpoint until the spawn-site
  // wiring lands. Persists to meta.json.
  codebaseMemory?: {
    attached: boolean;
    indexPath?: string;
    lastIndexedAt?: number;
    fileCount?: number;
  };
  // docs/GENESIS.md - the staged-ideation seed for a
  // from-nothing genesis workflow. THE durable home for the seed while the
  // workflow has no working directory: it rides the client-persisted config and
  // is re-sent on `rehydrate_workflows`, so a server restart mid-ideation
  // restores it. Once `genesis_scaffold` binds a cwd, the seed is also mirrored
  // into meta.json. Absent on every ordinary (non-genesis) workflow. The turn
  // engine reads it to inject the genesis system block until the seed is
  // scaffolded (the workflow gains a real cwd).
  genesisSeed?: GenesisSeed;
  // docs/PROVIDERS.md - per-tab Ollama generation-param preset blob,
  // keyed by Ollama option name (num_ctx, keep_alive, num_gpu, temperature,
  // and the pre-wired extensions in providers/ollamaParams.ts). Edited via the
  // CONFIG-tab "advanced params" affordance (Ollama tabs only), persisted to
  // meta.json, threaded to the worker per turn, and merged into the /api/chat
  // body through the typed allowlist boundary. Absent ⇒ Modelfile/daemon
  // defaults (status quo). num_ctx is trusted-only — clamped against the
  // model's probed Modelfile window, never sent on a guess (Hardening §3).
  ollamaParams?: Record<string, unknown>;
  // Per-tab OpenRouter request options (sampling and text-only mode). Saved
  // to meta.json and sanitized by sanitizeOpenRouterParams on every write and
  // every request. Only OpenRouter tabs read it.
  openrouterParams?: import('./openrouter.js').OpenRouterParams;
}

export interface SessionInfo {
  sessionId: string;
  cwd: string;
  name: string;
  startedAt: number;
  // Which provider CLI owns this native session. Drives the Resume picker —
  // selecting an entry auto-sets the new tab's primary provider so `--resume`
  // / `codex exec resume` targets the right binary.
  provider: ProviderName;
  providerAccountRef?: string;
  providerAccountLabel?: string;
  providerAccountShortLabel?: string;
  // True when an Arco workflow meta.json already claims this session. The
  // Resume picker can show "Arco: <name>" instead of the raw first-turn
  // preview and — on server-side — reuse the existing workflow id rather
  // than minting a new one on resume.
  arcoWorkflowId?: string;
  arcoName?: string;
  arcoInternal?: boolean;
  // Claude's dynamic conversation title (`ai-title` entry in the session
  // JSONL). Claude writes this AT MOST ONCE per session — many sessions
  // never get one — so treat it as "Claude's best guess at naming the
  // conversation", not a live summary. Undefined for Codex + fresh sessions.
  aiTitle?: string;
  // Preview of the most recent user turn (≤80 chars, one line). Picker
  // uses this as the dynamic subtitle so "what am I working on right now"
  // is visible even when aiTitle is absent / stale / identical to the
  // first-user-message fallback.
  lastUserPreview?: string;
}

// Entry returned by GET /api/workflows?path=<cwd>. Built from
// <cwd>/.arco/workflows/<wfid>/meta.json. Phase 3 Lite shifted the Resume
// picker to /api/sessions (native CLI sessions unified); this summary is
// still emitted for tooling / debugging.
export interface WorkflowMetaSummary {
  workflowId: string;
  name: string;
  cwd: string;
  createdAt: number;
  lastActiveAt: number;
  primaryProvider: ProviderName;
  primaryModel: ModelName;
  primaryEffort: EffortLevel;
  // Last Claude CLI session bound to this workflow.
  lastClaudeSessionId?: string;
}

// GET /api/chats — machine-global saved Chat conversations. The config is
// reconstructed from meta.json server-side so reopening preserves transport,
// provider account, model, effort, and other turn-relevant choices.
export interface SavedChatSummary {
  workflowId: string;
  name: string;
  createdAt: number;
  lastActiveAt: number;
  primaryProvider: ProviderName;
  primaryModel: ModelName;
  primaryEffort: EffortLevel;
  lastUserPreview?: string;
  config: WorkflowConfig;
}

// Phase 5 — single mid-turn steer entry handed off from the server's queue
// to the worker. `clientMessageId` matches the optimistic chat row created
// at enqueue time so the client can flip its QUEUED pill on
// `queued_messages_drained`. `attachments` are folded into the injected
// user-message content through the same decoder as initial attachments.
export interface SteerItem {
  // Server-side delivery attempt identity; never part of model text.
  deliveryId?: string;
  content: string;
  clientMessageId?: string;
  attachments?: string[];
}

// Saved file-context references contain names and locations, never encoded media.
export type FileContextReference =
  | { kind: 'source'; name: string; path: string; restore?: boolean; media?: 'image' | 'text' }
  | { kind: 'cached'; name: string; cacheName: string; ownerWorkflowId: string; media: 'image' | 'text'; originalPaths?: string[] }
  | { kind: 'memory'; name: string; key: string; media: 'image' | 'text'; originalPaths?: string[] };

export interface WorkerConfig {
  // Server-only authorization for an operator-initiated interactive ACP turn.
  antigravityInteractive?: boolean;
  antigravityHandoffWriter?: boolean;
  antigravityChatWorkspace?: boolean;
  // Server-local primary replay context. These fields are not worker settings.
  priorFiles?: FileContextReference[];
  fileContextCwd?: string;
  fileContextInputIds?: string[];
  // Server-local replay context; never persisted in worker settings.
  ollamaReplay?: {
    events: import('./serverMessages.js').ServerMessage[];
    activeInputSeqs: number[];
    // Absent when the worker uses the saved global Ollama settings.
    policy?: AutoCompactionPolicy;
    stillOwner: () => boolean;
  };
  model: ModelName;
  effort: EffortLevel;
  provider?: ProviderName;
  // Hard execution contract: chat workers receive no project tools and run
  // from an isolated storage cwd. This is not merely presentation metadata.
  interactionMode?: 'agent' | 'chat';
  // Server-only: disable provider-configured hooks for tool-free reflection.
  disableProviderHooks?: boolean;
  // Chat-only: arm the provider's web tools for this turn. Never set for
  // agent-mode turns (they already carry the full toolset).
  chatWebAccess?: boolean;
  // Chat-only: expose the bounded Computer tools (Codex MCP / Native/local relay).
  voiceOperator?: boolean;
  // Incognito Chat only. Provider adapters use this to disable their own CLI
  // session files where supported (Claude --no-session-persistence, Codex
  // --ephemeral). Never set for project workflows or saved Chat.
  incognito?: boolean;
  providerAccountRef?: string;
  // Codex-only: alternate CODEX_HOME for multi-subscription profiles.
  codexHome?: string;
  skipPermissions?: boolean;
  cwd?: string;
  systemPrompt?: string;
  appendSystemPrompt?: string;
  tools?: string[];
  additionalDirectories?: string[];
  fallbackModel?: ModelName;
  sessionId?: string;       // use --session-id <id> (enables persistence)
  resumeSessionId?: string; // use --resume <id>
  // Server-local filesystem paths for files the operator attached to this
  // turn. Provider adapters fit images, decode documents and notebooks, and
  // retain named source labels alongside supported content.
  attachments?: string[];
  // Codex-only: explicit sandbox level. When set, wins over `skipPermissions`
  // (which only chooses between workspace-write / danger-full-access).
  // Reviewers set this to `'read-only'` so the `-s read-only` flag is honored
  // — Codex has no tools allow-list, so the sandbox flag is how read-only is
  // enforced. Other providers ignore this field.
  sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access';
  // Phase 5 — mid-turn steer hook for providers that own their own agent loop
  // (Ollama, llama.cpp). Called between tool-result append and the next API
  // round-trip; returns any pending steer entries (FIFO) and side-effects on
  // the server (queue-update broadcast + queued_messages_drained). Worker
  // appends each entry as a `role:'user'` message before the next call.
  // Wired only by the primary-turn path; reviewers/handoffs leave it unset
  // so a steer queued during a handoff-seed turn waits for the operator's
  // first real reply rather than landing inside the ack.
  // In-process callback only; not serialized.
  drainSteer?: () => SteerItem[];
  // Server-local, non-destructive view of the same eligible queue objects.
  // Native uses their identity to show one notice per held message without
  // acknowledging or removing input before its safe delivery boundary.
  peekSteer?: () => readonly SteerItem[];
  // Codex app-server only: while a turn waits on a command, which queued
  // input the operator (or an explicit nudge) has sent. Automatic pickup
  // reminders are left out: they wait for the turn to end as usual.
  pendingInput?: () => 'steer' | 'follow-up' | undefined;
  // Phase 6b — re-enqueue hook for the Codex app-server worker. Called when
  // a `turn/steer` round-trip fails and the drained items have to land
  // back in a queue: `'steer'` for `activeTurnNotSteerable` (the next
  // operator turn picks them up as steer); `'follow-up'` for a mismatched
  // expectedTurnId / generic transport blip. Symmetrical with `drainSteer`
  // — both are in-process callbacks owned by the primary-turn dispatch
  // site and carry the same not-serialized contract.
  requeueSteer?: (items: SteerItem[], bucket: 'steer' | 'follow-up') => void;
  onSteerDelivered?: (items: SteerItem[]) => void;
  // Phase 6 — workflow id for providers with a per-workflow lifetime.
  // The Codex app-server worker is cached per workflowId so subsequent
  // turns reuse the same long-lived `codex app-server` subprocess (the
  // tab's Codex thread stays warm across turns). Other providers (and the
  // Codex `exec` transport) ignore this field. Reviewers/handoff seeds
  // pass it through too — reviewers always run with `codexTransport:
  // 'exec'` so the per-workflow cache never picks them up.
  workflowId?: string;
  // Server-generated UUID for an auxiliary provider cache/replay scope.
  // Event attribution remains workflowId; this is never a saved tab setting.
  sessionScopeId?: string;
  // Phase 6 — Codex transport selector. `'exec'` (default, undefined) keeps
  // the existing per-turn `codex exec --json` worker. `'appserver'` opts
  // into the long-lived `codex app-server` worker (mid-turn steer + structured
  // interrupt). Resolved from the project/global cascade in
  // `handleUserMessage` and threaded through to the dispatcher; reviewers
  // hard-code `'exec'`. See docs/PROVIDERS.md.
  codexTransport?: 'exec' | 'appserver';
  // Resolved per-tab Codex context policy. Absent means Arco's MAX default.
  codexContextPolicy?: 'max' | 'standard';
  // Phase 7a — Claude transport selector. `'cli'` (default, undefined) keeps
  // the per-turn `claude -p` CLI spawn. `'native'` opts into the long-lived
  // in-process Anthropic-API worker (mid-turn steer; OAuth subscription auth;
  // CLAUDE.md auto-discovery). Reviewers / handoff seeds always run on
  // `'cli'`. See docs/PROVIDERS.md
  claudeTransport?: 'cli' | 'native';
  // docs/PROVIDERS.md - operator-armed sticky mode. When true on a CLI Claude
  // turn: prepend the `ultracode` keyword, ensure the Workflow tool is exposed,
  // force `xhigh`, and switch turn-completion to wait-for-process-exit +
  // coalesce-to-last-result (a background workflow emits MULTIPLE `result`
  // events; the last before exit is the real synthesis). Only honored on
  // provider='claude' + claudeTransport='cli'; other transports ignore it.
  ultracode?: boolean;
  // Phase 7b — Task-spawned child workers carry this so their tool registry
  // drops the `Task` tool (depth-1 cap; non-goals doc forbids autonomous
  // orchestration trees). The parent never sets it. In-process callback path
  // only — never JSON-serialized over the wire.
  claudeNativeTaskDisabled?: boolean;
  // A Task child: the agent type the parent asked for (default
  // "general-purpose") and the parent tab, so hooks during the child's turn
  // get agent_type, agent_id and both transcript paths, as in Claude Code.
  claudeNativeSubagent?: { agentType: string; parentWorkflowId: string };
  // Phase 7c-followup — unless explicitly false, the Claude Native worker
  // appends the `compact-2026-01-12` beta to its anthropic-beta header per
  // request and includes `context_management.edits =
  // [{type: 'compact_20260112'}]` on every messages.create. Resolved by the
  // dispatcher from WorkflowConfig.claudeNativeCompact and gated against the
  // model's catalog capability. Other transports ignore the field.
  claudeNativeCompact?: boolean;
  // Claude Native in-turn auto-compaction: the percent of the model's context
  // window at which the worker compacts between two requests of one turn and
  // continues the same turn. Absent = off. Resolved per operator turn by the
  // dispatcher (resolveNativeInTurnCompactPercent); primitives leave it unset.
  claudeNativeInTurnCompactPercent?: number;
  // Mirror of WorkflowConfig.claudeNativeForceInterleavedThinkingBeta.
  // Native-only debug override; other transports ignore the field.
  claudeNativeForceInterleavedThinkingBeta?: boolean;
  // Mirror of WorkflowConfig.claudeNativeThinkingDisplay threaded into the
  // worker so buildThinkingParams picks the adaptive-thinking display per
  // request. Absent ⇒ 'omitted'. Primitives (reviewers / handoff seeds) leave
  // it unset, like outputStyle's forced 'normal'. Other transports ignore.
  claudeNativeThinkingDisplay?: 'omitted' | 'summarized' | 'updates';
  nativeSubagents?: NativeSubagentPolicy;
  // docs/PROVIDERS.md - per-turn operator notice (peer-mailbox
  // depth, plan-mode arm nudge). The Native worker appends it to the
  // operator's user message and leaves it there for the life of the
  // conversation; folding it into `system` and dropping it next turn was a
  // prefix edit. Other transports keep receiving it inside appendSystemPrompt.
  // Operator-turn only; unset on auto-continue / drain iterations.
  turnNotice?: string;
  // docs/PROVIDERS.md - mirror of WorkflowConfig.efficiencyToolFilter
  // threaded into the worker so dispatchTool can resolve a filter pack per
  // tool call. Other transports ignore the field. See WorkflowConfig for
  // semantics.
  efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive';
  // docs/PROVIDERS.md - mirror of WorkflowConfig.efficiencyFactForce
  // threaded into the worker so dispatchTool can evaluate the first-edit
  // fact-force gate per turn. Other transports ignore. See WorkflowConfig.
  efficiencyFactForce?: 'on' | 'off';
  // Mirror of WorkflowConfig.efficiencyConfigProtection threaded into the
  // worker so dispatchTool can decide whether to run the config-protection
  // gate. Absent ⇒ gate ON. Other transports ignore. See WorkflowConfig.
  efficiencyConfigProtection?: 'on' | 'off';
  // docs/PROVIDERS.md - mirror of WorkflowConfig.efficiencySandbox
  // threaded into the worker so buildToolDefs() can register the three
  // `ctx_*` tools and buildSystemBlocks() can append the sandbox nudge.
  // Other transports ignore. See WorkflowConfig.
  efficiencySandbox?: 'off' | 'on';
  // docs/PROVIDERS.md - mirror of WorkflowConfig.reviewSafeMode threaded into the
  // worker so dispatchTool can decide whether to run the review gate. Absent ⇒
  // gate OFF. Other transports ignore. See WorkflowConfig.
  reviewSafeMode?: 'off' | 'on';
  // docs/PROVIDERS.md - mirror of WorkflowConfig.outputStyle threaded into
  // the worker so the system-block builder can append the matching addendum
  // text (`outputStyleAddendum`). Reviewers / Handoff seeds / DOCS / GIT
  // primitives hard-code `'normal'` regardless of source-tab value (plan §6).
  // Spawn-from-here inherits parent's value. Honored by every provider; an
  // unset value adds no addendum (tab turns pass the resolved level).
  outputStyle?: import('../outputStyle.js').OutputStyle;
  // docs/GOTCHAS.md - mirror of WorkflowConfig.goal threaded into the
  // worker so the system-block builder can push the operator's north-star block
  // (`goalBlock`) immediately after FORCED_FIRST_BLOCK, before the cluster plan.
  // Zero model authority — steering context only. Absent / empty ⇒ no block.
  // Honored by every transport that folds `clusterPlan`. Review / Handoff / DOCS
  // / GIT primitive seeds INHERIT the source tab's value (they set it, unlike
  // outputStyle's forced 'normal'); Spawn-from-here inherits the parent's.
  goal?: string;
  // §4.1 — posture-based toolset. Session-local pill (WorkflowState, not
  // persisted) threaded into the worker so buildToolDefs() filters the tool
  // union to the posture's bundle. Unset / 'full' ⇒ no filtering. Native-only;
  // takes effect next turn (tools[] is rebuilt per messages.create).
  toolPosture?: ToolPosture;
  // Operator-initiated plan-mode entry. When true, the Claude Native worker
  // flips `planMode = true` before the turn's first messages.create so the
  // Write/Edit gate is active, and the dispatcher prepends a system-prompt
  // nudge instructing the model to call EnterPlanMode. Single-turn —
  // resolved by the dispatcher from WorkflowState.pendingPlanModeEntry and
  // cleared after consumption. Other providers / transports ignore it.
  claudeNativePlanModeArmed?: boolean;
  // docs/PROTOCOL_CLUSTER.md - when set, the Claude Native worker
  // registers the three `peer_*` tools into its tool list and routes
  // matching tool_use blocks to peerTools.executePeerTool. Resolved by
  // handleUserMessage from clusterStore.getClusterIdForWorkflow at turn
  // start. Hard requirement (plan §6.1d): leaking peer tools into a
  // non-cluster workflow breaks the no-orchestrator invariant — the gate
  // is `clusterId !== undefined`. Other transports ignore the field for
  // now (Phase 3+ wires them via MCP).
  clusterId?: string;
  // Cluster-member information boundary. Blind members retain their normal
  // project cwd but only receive mailbox tools/context. Isolated members run
  // Claude Native in a private cwd and also keep persistence rooted at the
  // real project via `persistenceCwd`.
  clusterAccessMode?: import('./clusters.js').ClusterMemberAccessMode;
  clusterWebAccess?: boolean;
  persistenceCwd?: string;
  // The Research Director of a research project: research_round and the
  // director's research instructions are added (docs/RESEARCH.md).
  clusterResearchDirector?: boolean;
  // True only when this cluster is explicitly attached to the cwd-scoped
  // project task ledger. Peer/plan cluster tools still follow clusterId;
  // cluster_task_* tools additionally require this flag so same-cwd clusters
  // do not automatically share a board.
  clusterTaskBoardAttached?: boolean;
  // Shared cluster plan body, resolved by handleUserMessage at turn start
  // from the cluster's active <cwd>/.arco/plans/<id>.md.
  // Threaded into the worker so buildSystemBlocks() can inject it as a
  // forced system block after FORCED_FIRST_BLOCK. Empty / undefined ⇒ no
  // block. Hard cap 32768 chars (enforced server-side at write time).
  // Non-Native transports ignore the field.
  clusterPlan?: string;
  // docs/PROTOCOL_CLUSTER.md - this member's role hint (<=120 chars),
  // resolved by handleUserMessage at turn start from clusterStore. When
  // set, the Native worker injects `Your role in this cluster: <role>` as
  // a system block immediately after the cluster-plan block. Empty /
  // undefined ⇒ no block. Non-Native transports ignore the field.
  clusterRole?: string;
  // per-cluster efficiency doctrine, resolved by
  // handleUserMessage at turn start from clusterEfficiency.buildDoctrine()
  // (canned text for the cluster's efficiencyLevel + the optional operator
  // addendum). When set, injected as a forced system block immediately after
  // the role block (Native), folded into finalAppend (CLI / Codex), and added
  // to buildLocalClusterSystemPrompt (Ollama / llama.cpp). Empty / undefined ⇒
  // no block (the 'thorough' default produces no doctrine). The peer-send
  // budget + mailbox-notice variant ride the same level resolution but are
  // applied at their own sites, not via this field.
  clusterEfficiencyDoctrine?: string;
  // per-cluster progress-tracking doctrine, resolved by
  // handleUserMessage at turn start from clusterProgress.buildProgressDoctrine()
  // (which surface[s] to keep current, gated on whether a plan/board actually
  // exists for the cluster). When set, injected as a forced system block right
  // after the efficiency-doctrine block (Native), folded into finalAppend
  // (CLI / Codex), and added to buildLocalClusterSystemPrompt (Ollama /
  // llama.cpp). Empty / undefined ⇒ no block.
  clusterProgressDoctrine?: string;
  // docs/PROTOCOL_CLUSTER.md + docs/PROVIDERS.md - absolute
  // path to the per-workflow `mcp-config.json` written by
  // `mcpConfigWriter.writeFor`. Only set on CLI Claude turns when the
  // workflow is a cluster member AND/OR has codebase-memory attached; the
  // CLI provider appends `--mcp-config <path>` to its `claude` argv so the
  // claude CLI spawns the per-spawn MCP stdio children declared in that
  // file. Native ignores this field — it dispatches peer_* in-process via
  // peerTools, and a Native equivalent for codebase-memory is deferred
  // (MASTER_REFACTOR §3.3 row F10).
  clusterMcpConfigPath?: string;
  // docs/PROVIDERS.md - operator-attached codebase-memory-mcp
  // intent + resolved index path. Set on every turn when
  // `wf.config.codebaseMemory.attached === true`. The Codex providers
  // (`exec` per-turn, `app-server` per-process) layer the registration on
  // via `-c mcp_servers.codebase-memory.*` TOML overrides built from these
  // fields. The Claude CLI provider gets the same registration via the
  // merged `mcp-config.json` referenced by `clusterMcpConfigPath` above.
  // Native ignores both — see F10.
  codebaseMemoryAttached?: boolean;
  codebaseMemoryIndexPath?: string;
  // docs/ARCHITECTURE.md - namespaced tool names (`mcp__<key>__<tool>`) for
  // dangerous-and-UNticked tools of the workflow's operator-enabled registry
  // servers. The CLI Claude provider appends each as `--disallowedTools`,
  // which composes with `--dangerously-skip-permissions` (verified) and
  // removes the tool from the model's set. Codex has no per-tool deny flag, so
  // it ignores this field (documented gap). Native ignores it in this pass
  // (E1-Native is pass 2).
  mcpDisallowedTools?: string[];
  // docs/ARCHITECTURE.md - operator-enabled-and-allowed registry MCP servers
  // for this workflow turn. The Codex providers (exec / app-server) build
  // `-c mcp_servers.<key>.*` TOML overrides from these (Codex has no
  // --mcp-config). CLI Claude gets the SAME servers via the merged
  // mcp-config.json written by mcpConfigWriter.writeFor (the writer takes them
  // through McpConfigOptions.registryServers), so it ignores this field.
  // Native ignores it in this pass (E1-Native is pass 2).
  mcpRegistryServers?: ResolvedMcpServer[];
  // docs/ARCHITECTURE.md (Deep Research) - overrides the Claude
  // Native web_search / web_fetch `max_uses` budget for a single spawn so a
  // research run's operator-set `maxRounds` is a MECHANICAL hard ceiling, not
  // just prompt-advisory. Only honored on Claude Native; other transports
  // ignore it (Codex's `web_search: 'live'` exposes no per-turn max_uses knob,
  // so its hard stop is the single bounded turn + the prompt-stated cap — this
  // provider asymmetry is documented in runResearch.ts and docs/PRIMITIVES.md).
  // Unset ⇒ historical default of 10.
  webSearchMaxUses?: number;
  // docs/PROVIDERS.md - per-tab Ollama generation-param preset blob.
  // Mirror of WorkflowConfig.ollamaParams, resolved at turn start. The Ollama
  // provider merges it through the typed allowlist boundary
  // (providers/ollamaParams.ts) into the /api/chat `options` envelope
  // (keep_alive lifts to the body root). Only honored on Ollama tabs; every
  // other provider ignores it. num_ctx is trusted-only (clamped against the
  // model's probed Modelfile window). The blob is byte-stable across a
  // workflow's turns unless the operator edits it — Ollama's prefix cache
  // keys on request byte-stability, so a mid-workflow change is an explicit
  // cache-invalidation event (logged, same as an effort switch).
  ollamaParams?: Record<string, unknown>;
  // Mirror of WorkflowConfig.openrouterParams, resolved at turn start.
  openrouterParams?: import('./openrouter.js').OpenRouterParams;
  // OpenRouter: the saved compaction summary that replaces the history before
  // its boundary. The transcript in appendSystemPrompt then holds only the
  // turns after that boundary.
  openrouterCompactSummary?: string;
  // docs/PROVIDERS.md / Excellence LE-4 - Ollama structured-output
  // request. When set, the Ollama provider sends it as the top-level `format`
  // field on /api/chat (sibling of messages/options/tools), constraining
  // decoding at the sampler level to either free-form JSON ("json") or a raw
  // JSON-Schema object. Set ONLY by primitives that ask an Ollama model to
  // PRODUCE structured/parseable output (e.g. the Review verdict — see
  // reviewSchema.ts); never by normal chat turns, so the prefix cache and
  // every non-structured turn are unaffected. Every other provider ignores it
  // (no equivalent sampler-constrained field). Mutually exclusive with tools
  // on the wire (Ollama can't tool-call AND grammar-constrain the same turn),
  // so the provider only honors it on a tool-free turn — see ollama.ts.
  ollamaFormat?: 'json' | Record<string, unknown>;
}

// -- docs/ARCHITECTURE.md - project-local session index --
//
// `<cwd>/.arco/session-index.json` is a per-project PROJECTION of that
// project's resumable sessions — one entry per (provider, sessionId) the
// project has run. It exists so the resume surface (§H3) can render rich rows
// (title / subtitle / last-active / outcome) WITHOUT re-scanning every
// meta.json + provider JSONL on each open. Like Recall's recall.db it is a
// rebuildable projection, never a source of truth: deleting it costs nothing
// (it's rebuilt from meta.json on the next turn / discovery). Distinct from the
// machine-global recall.db (which is cross-cwd + SQLite-backed); this is a
// single small JSON file scoped to one cwd, cheap to read in the UI.
//
// ACCEPTANCE INVARIANT (§H1): building / updating the index NEVER mutates a
// provider's own session files (~/.claude, ~/.codex, …). It only reads them
// and only writes <cwd>/.arco/session-index.json.
export interface SessionIndexEntry {
  // Which provider CLI/transport owns the resumable session.
  provider: ProviderName;
  sessionId: string;
  // The Arco workflow that owns this session, when one claims it. Absent for
  // a native session discovered on disk with no Arco meta.json.
  workflowId?: string;
  // Absolute cwd the session ran under (constant within one project file, but
  // carried per-entry so entries stay self-describing if ever aggregated).
  cwd: string;
  startedAt: number;
  lastActiveAt: number;
  // Never blank. H1 resolves it deterministically (first operator message →
  // `<provider> · <project> · <date>`). H2 layers AI/model titles on top and
  // populates `subtitle`.
  title: string;
  // H2 — which layer produced the current `title`. Drives the refresh
  // precedence: a derived (deterministic/dynamic) upsert may only overwrite a
  // title whose source ranks at or below it, so a `model`-generated or
  // `operator`-renamed title survives an opportunistic refresh. Absent on
  // legacy (H1) entries → treated as `deterministic` (lowest rank).
  //   deterministic — first meaningful operator ask / Arco workflow name / label
  //   dynamic       — fell back to a non-trivial later message
  //   model         — H2 background 5–8 word generated title (gated/opt-in)
  //   operator      — H3 manual rename (always wins)
  titleSource?: 'deterministic' | 'dynamic' | 'model' | 'operator';
  // H2 — when a `model` title was generated/cached (epoch ms). Undefined for
  // non-model titles.
  titleGeneratedAt?: number;
  // H2 — one-line "where this left off". Two sources, summary wins: a generated
  // Recall summary's first line (`subtitleSource = 'summary'`, sticky), else the
  // last non-trivial operator message (`'dynamic'`, refreshed each upsert).
  subtitle?: string;
  subtitleSource?: 'summary' | 'dynamic';
  // H2/H3 — short status of how the last turn ended; the open question the
  // agent is waiting on, if any. Undefined in H1.
  lastOutcome?: string;
  currentQuestion?: string;
  // H3 — operator tags (preserved across opportunistic upserts — a derived
  // refresh never clobbers them).
  tags?: string[];
  // H3 — operator pin: pinned entries sort to the top of the resume picker.
  // Preserved across derived upserts (a refresh never clears it).
  pinned?: boolean;
  // H3 — operator archive/hide: archived entries are filtered out of the
  // picker unless "show archived" is on. Preserved across derived upserts.
  archived?: boolean;
  // H3 — live-workflow telemetry surfaced in the picker (context use, quota
  // label). Undefined for inactive/disk-only entries.
  contextPercent?: number;
  quotaLabel?: string;
  // Cheap material-change marker (H1: the workflow's last event seq as a
  // string). H2's title generator compares it to decide whether a cached title
  // is stale and worth regenerating.
  sourceHash?: string;
  // Highest event seq seen for the owning workflow (mirrors meta.lastEventSeq).
  lastSeq?: number;
}

export interface SessionIndex {
  // Bump when the on-disk shape changes in a way readers must know about.
  version: number;
  updatedAt: number;
  entries: SessionIndexEntry[];
}

// H2 — append-only audit line for a session-title change, written to
// <cwd>/.arco/title-events.jsonl. Satisfies the §H2 "record title-generation
// events" requirement (CLAUDE.md four-question fence #3 — visible on disk for
// review) without minting a new per-workflow events.jsonl ServerMessage type.
// Currently emitted only when a `model` title is applied (the generation event);
// the deterministic/dynamic refresh path is silent (it carries no new
// information beyond what meta.json already records).
export interface SessionTitleEvent {
  ts: number;
  workflowId: string;
  provider: ProviderName;
  sessionId: string;
  // The title before/after this change ('' when there was no prior title).
  from: string;
  to: string;
  // The layer that produced `to`. H2 logs 'model'; H3 logs 'operator' renames.
  source: NonNullable<SessionIndexEntry['titleSource']>;
  // The entry's material-change marker at generation time (the cache key).
  sourceHash?: string;
}

// H3 — HTTP shapes for the resume-picker surface.
//   GET  /api/session-index?path=<cwd>            → SessionIndexResponse
//   POST /api/session-index/{rename,pin,archive}  → SessionIndexEntryResponse
// A mutation is selected by the (provider, sessionId) entry key.
export interface SessionIndexResponse {
  entries: SessionIndexEntry[];
}
export interface SessionIndexEntryResponse {
  // The updated entry, or null when no entry matched the selector.
  entry: SessionIndexEntry | null;
}

// Server-authoritative open-tab set (server/src/workspace.ts). Every browser
// connected to one server reconciles its tab strip to this; active tab stays
// per-browser. Incognito tabs are never included.
export interface WorkspaceWorkflowEntry {
  workflowId: string;
  config: WorkflowConfig;
  parentWorkflowId?: string;
}

export interface WorkspaceSnapshotPayload {
  workflows: WorkspaceWorkflowEntry[];
  clusters: Array<{ clusterId: string; memberIds: string[] }>;
}
