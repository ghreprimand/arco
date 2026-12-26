// ── Clusters + peer messaging ──

import type { ArcoSkillRef, AutoCompactionPolicy } from './workflows.js';

// The role is the saved role text, not a preset key. Absent applies to all.
export interface ClusterSkillPin extends ArcoSkillRef { role?: string }

// Providers that can participate in cluster peer-mode. Claude/Codex wire peer
// tools through Native/stdio-MCP. Cursor wires them through an in-process
// loopback HTTP MCP server (docs/PROVIDERS.md - Cursor ACP honors
// MCP over http/sse only, not stdio). Local providers (ollama/llamacpp) use
// Arco's in-process tool runtime and are serialized per provider to avoid
// local model fights. OpenRouter uses the same in-process tool runtime but is
// a hosted API: its members run concurrently and are never queued.
// Gemini members can receive ordinary AUTO-PICKUP wakes. Mail from Gemini
// waits for the operator's NUDGE on the recipient
// (docs/PROTOCOL_CLUSTER.md "Gemini members").
export type ClusterMemberProvider = 'claude' | 'codex' | 'ollama' | 'llamacpp' | 'cursor' | 'antigravity-cli' | 'openrouter' | 'allmodels';

export const CLUSTER_MEMBER_PROVIDERS = ['claude', 'codex', 'ollama', 'llamacpp', 'cursor', 'antigravity-cli', 'openrouter', 'allmodels'] as const satisfies readonly ClusterMemberProvider[];

// Member turns that only the operator's NUDGE or typed message may start.
export function isOperatorSendOnlyProvider(v: unknown): boolean {
  return v === 'antigravity-cli';
}
export const GEMINI_MEMBER_NOTE = 'AUTO-PICKUP can wake Gemini for eligible incoming mail. Mail from Gemini waits for your NUDGE on the recipient.';
// Shown where a Gemini member is chosen: it runs in the project folder.
export const GEMINI_MEMBER_CHOICE_NOTE = `${GEMINI_MEMBER_NOTE} Gemini members are not isolated.`;
// Shown where a Gemini Research Director is chosen.
export const GEMINI_RESEARCH_DIRECTOR_NOTE = 'Each step of a Gemini Research Director waits for your NUDGE, and the rounds it sends wait for your NUDGE on each researcher. Review or edit them in MAILBOX first.';
export const GEMINI_RESEARCHER_NOTE = 'A Gemini researcher works in the Linux worker sandbox with the separate Gemini for research sign-in, and takes each round only on your NUDGE.';


export function isClusterMemberProvider(v: unknown): v is ClusterMemberProvider {
  return typeof v === 'string' && (CLUSTER_MEMBER_PROVIDERS as readonly string[]).includes(v);
}

// Per-member information boundary. `standard` is the historical cluster
// member shape. `blind` keeps the project cwd but withholds every cluster
// surface except peer_send / peer_read. `isolated` additionally runs the
// worker against a private scratch cwd; v1 is Claude-Native-only because its
// file-tool root can be enforced by Arco and Bash can be removed.
// `researcher` is ISOLATED for a research project (docs/RESEARCH.md): the
// same private workspace and fenced tools, research tools always on, mail
// only with the Research Director, and Claude Native or a local model only.
export const CLUSTER_MEMBER_ACCESS_MODES = ['standard', 'blind', 'isolated', 'researcher'] as const;
export type ClusterMemberAccessMode = (typeof CLUSTER_MEMBER_ACCESS_MODES)[number];
export function isClusterMemberAccessMode(v: unknown): v is ClusterMemberAccessMode {
  return typeof v === 'string' && (CLUSTER_MEMBER_ACCESS_MODES as readonly string[]).includes(v);
}
// Every mode that runs in the private isolated workspace.
export function isIsolatedAccessMode(v: ClusterMemberAccessMode | undefined): boolean {
  return v === 'isolated' || v === 'researcher';
}
// Native and local researchers use Arco's fenced tools. Claude CLI, Codex and
// Cursor researchers require a passing operating-system sandbox.
export const RESEARCHER_PROVIDERS = ['claude', 'codex', 'cursor', 'antigravity-cli', 'ollama', 'llamacpp'] as const satisfies readonly ClusterMemberProvider[];
export function isResearcherProvider(v: unknown): v is (typeof RESEARCHER_PROVIDERS)[number] {
  return typeof v === 'string' && (RESEARCHER_PROVIDERS as readonly string[]).includes(v);
}

// ── Research projects (docs/RESEARCH.md) ──
export const RESEARCH_ROUND_TIMEOUT_DEFAULT_MINUTES = 45;
export const RESEARCH_ROUND_TIMEOUT_MIN_MINUTES = 30;
export const RESEARCH_ROUND_TIMEOUT_MAX_MINUTES = 240;
/** Settings > Projects > Research time limit, in whole minutes within its range; default when unset or invalid. */
export function researchTimeLimitMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return RESEARCH_ROUND_TIMEOUT_DEFAULT_MINUTES;
  return Math.max(RESEARCH_ROUND_TIMEOUT_MIN_MINUTES, Math.min(RESEARCH_ROUND_TIMEOUT_MAX_MINUTES, Math.round(value)));
}
// docs/RESEARCH.md "Round deadline": the operator's +15 MIN on the rounds
// strip, shown when an open round or catch-up has this little time left and a
// researcher is still waiting. The round's total time stays within the maximum.
export const RESEARCH_EXTEND_MINUTES = 15;
export const RESEARCH_EXTEND_WINDOW_MINUTES = 5;
/** Whether +15 MIN applies to this round now: open, someone waiting, within the maximum. */
export function researchRoundExtendable(round: { startedAt: string; deadline: string; releasedAt?: string; entries: Record<string, { state: string }> }): boolean {
  if (round.releasedAt || !Object.values(round.entries).some((e) => e.state === 'waiting')) return false;
  return Date.parse(round.deadline) + RESEARCH_EXTEND_MINUTES * 60_000 - Date.parse(round.startedAt) <= RESEARCH_ROUND_TIMEOUT_MAX_MINUTES * 60_000;
}
export const RESEARCH_MAX_RESEARCHERS = 26;
export const RESEARCH_CONFIRM_ABOVE = 8;
export type ResearchEntryState = 'waiting' | 'replied' | 'failed' | 'stopped' | 'timed_out' | 'removed';
export interface ResearchRoundSummary {
  n: number;
  startedAt: string;
  deadline: string;
  releasedAt?: string;
  contaminated?: boolean;
  boundaryWarning?: boolean;
  // Set on a catch-up: the letter of the researcher that joined late and
  // answers the round 1 text alone.
  catchUp?: string;
  // Keyed by report letter. `source` says whether the report came by mail or
  // was taken from the researcher's final reply.
  // `late`: a report from RETRY that arrived after release; `retrying`: a
  // RETRY is running for this entry (docs/RESEARCH.md "Retry").
  entries: Record<string, { state: ResearchEntryState; at?: string; reason?: string; source?: 'mail' | 'final_reply'; late?: string; retrying?: boolean; sources?: Array<{ name: string; path: string }> }>;
  targeted: number;
}
export interface ResearchResearcherSummary {
  workflowId: string;
  letter: string;
  provider: ClusterMemberProvider;
  model: string;
  effort?: string;
  isolation: 'tool-fenced' | 'checking' | 'sandboxed';
  signInNeeded?: 'claude' | 'codex';
  claudeTransport?: 'native' | 'cli';
  // Added after the project started: the first round sent to it.
  joinedFromRound?: number;
  // Removed by the operator; kept so earlier rounds keep the letter.
  removedAt?: string;
}
// Operator-facing research state carried on cluster_state. The operator sees
// providers and models; the Director never receives this payload.
export interface ClusterResearchSummary {
  projectId: string;
  quick?: boolean;
  folder: string;
  name: string;
  brief: string;
  blind: boolean;
  revealedAt?: string;
  directorWorkflowId: string;
  sourceProject?: string;
  preRoundContaminated?: boolean;
  preRoundBoundaryWarning?: boolean;
  researchers: ResearchResearcherSummary[];
  rounds: ResearchRoundSummary[];
  // Catch-ups for researchers added after round 1.
  catchUps: ResearchRoundSummary[];
}
// Researcher row of the start dialog.
export interface ResearchResearcherSpec {
  provider: ClusterMemberProvider;
  model: string;
  effort?: string;
  providerAccountRef?: string;
}
export interface ResearchCreateSpec {
  // A single research round kept in Arco until promoted.
  quick?: boolean;
  // Short project name (tab, folder name, research.json); at most 60 characters.
  name: string;
  // Everything the operator wants researched, passed to the Director unchanged.
  brief: string;
  blind?: boolean;
  // Where research projects are created. Saved to Settings the first time.
  folderRoot?: string;
  // Originating project, kept in Arco state for result destinations.
  sourceProject?: string;
  // Source research cluster whose panel is being rerun as a new project.
  rerunFrom?: string;
  // docs/RESEARCH.md - REOPEN from the Research library: the project with
  // this id comes back in its own folder. Name, brief and blind then come
  // from Arco's record of the project, not from this message. With
  // `resumeDirector` the saved Research Director conversation rejoins as the
  // first member and members[0] is ignored.
  reopen?: { projectId: string; resumeDirector: boolean };
}

// docs/RESEARCH.md - one row of the Research library on Home.
export type ResearchLibraryStatus = 'open' | 'closed' | 'missing';
export interface ResearchLibraryRow {
  projectId: string;
  name: string;
  folder: string;
  status: ResearchLibraryStatus;
  // First line of the brief; empty when the folder is missing.
  question: string;
  createdAt: string;
  closedAt?: string;
  researchers: number;
  rounds: number;
  // The live cluster of an open project.
  clusterId?: string;
}
// docs/RESEARCH.md - what the REOPEN dialog needs.
export interface ResearchReopenPreview {
  projectId: string;
  name: string;
  folder: string;
  // Can REOPEN run at all; `reason` says why not.
  reopenable: boolean;
  reason?: string;
  director: {
    resumable: boolean;
    // Why the saved Research Director cannot be resumed.
    reason?: string;
    provider?: ClusterMemberProvider;
    model?: string;
    effort?: string;
  };
  // The earlier panel. In a blind project that is not revealed the rows are
  // sorted by provider and model, so their order does not tell the letters.
  researchers: Array<{ provider: ClusterMemberProvider; model: string; effort?: string; claudeTransport?: 'native' | 'cli' }>;
  // The first letter the new researchers get.
  nextLetter: string;
  // How many new researchers still fit (letters run to Z).
  slots: number;
}

// docs/PROTOCOL_CLUSTER.md - peer messaging events.
//
// Three kinds, all workflow-scoped (each member's events.jsonl carries
// only the events that apply to it):
//   peer_message_sent      — emitted on the SENDER's workflow when
//                             peer_send succeeds. Carries the preview and, for new messages, the full body.
//   peer_message_received  — emitted on the RECIPIENT's workflow at
//                             injection time (pre-turn drain or mid-turn
//                             peer_read). Replay reproduces the
//                             system-block injection; ordering rule:
//                             always lands BEFORE the operator's
//                             user_message_echo on the same turn.
//   peer_send_rejected     — emitted on the SENDER's workflow when a
//                             peer_send is refused (budget exhausted,
//                             unknown peer, content too large). Plan
//                             §6.2 forbids silent budget violations.
//
// Tool-name note (plan §13 decision log): Anthropic's tool-name regex
// rejects `.`, so peer.list / peer.send / peer.read are registered as
// peer_list / peer_send / peer_read on the wire.
export interface PeerMessageSentMessage {
  type: 'peer_message_sent';
  workflowId: string;       // sender's workflow
  msgId: string;
  from: string;             // sender workflowId (== workflowId above)
  to: string;               // recipient workflowId
  contentPreview: string;   // up to 200 chars
  content?: string;         // absent on older sender records
  ts?: number;              // original send time
  // Auto-turn-on-mailbox chain depth (docs/PROTOCOL_CLUSTER.md). 0 (or
  // absent) for operator-initiated sends. When the auto-turn detector fires a
  // turn on a recipient, peer_send originating during that turn carries
  // `chainDepth = senderTurnDepth + 1`. The detector refuses to auto-turn on
  // an incoming message whose chainDepth ≥ AUTO_TURN_MAX_CHAIN_DEPTH so a
  // peer→peer cascade can't run away. Stamped server-side at broadcast time
  // (peerOps doesn't see this field); see clusterAutoTurn.ts.
  chainDepth?: number;
}

// Text Arco added to the end of a turn's message for the model: the shared
// cluster plan when it is new or changed, and the Director's open-work list.
// History replay puts it back in the same place, so a provider that caches an
// unchanged prefix (OpenRouter) is sent the earlier turns as they were.
export interface TurnContextMessage {
  type: 'turn_context';
  workflowId: string;
  content: string;
  // Digest of the shared plan copy in `content`, when it holds one.
  planDigest?: string;
  // Digest of the tab's plan note in `content`, when it holds one.
  noteDigest?: string;
}

export interface PeerMessageReceivedMessage {
  type: 'peer_message_received';
  workflowId: string;       // recipient's workflow
  msgId: string;
  from: string;             // sender workflowId
  fromName: string;         // sender display name (8-char prefix in Phase 1)
  content: string;          // full body — durable record, mailbox file is removed on drain
  // original send time (ms epoch). When set, the client uses this
  // as the chat-row timestamp so peer messages sort at the moment they were
  // *sent*, not when the recipient drained them. Without this, mid-turn drains
  // make the peer row land below assistant text it actually triggered.
  ts?: number;
  // The message was placed in the recipient's prompt by Arco (a text-only
  // member has no peer_read). History replay puts it back in the same place.
  inlined?: true;
}

export interface PeerSendRejectedMessage {
  type: 'peer_send_rejected';
  workflowId: string;       // sender's workflow
  reason: string;           // "budget_exhausted" | "unknown_peer" | "content_too_large" | "recipient_not_in_cluster" | other code
  targetRef: string;        // resolved workflowId or operator-supplied unresolved ref
  count?: number;           // budget_exhausted: current send count this turn
  cap?: number;             // budget_exhausted: per-turn cap
}

// docs/PROTOCOL_CLUSTER.md - UI cluster tab.
//
// Phase 1 shipped the substrate (mailbox + peer tools + REST shim); Phase 2
// adds the WS surface that lets a UI tab subscribe to a cluster and broadcast
// a prompt to all idle members at once. The cluster_state push is the single
// source of truth for the operator's view; the client mirrors it under
// `clusters[clusterId]` and never derives membership from per-workflow events.
//
// Operator-only: cluster_create / cluster_delete fire only on operator clicks
// (right-click → "Add to cluster with…" or close-x on the cluster tab).
// cluster_broadcast fires only on operator submit in the broadcast composer.
// No model-triggered fan-out, no nudger — see plan §2.

export interface ClusterMember {
  workflowId: string;
  displayName: string;       // Operator-editable via rename_workflow (F5, 2026-05-11); falls back to wfid 8-char prefix when unset.
  status: 'idle' | 'busy';   // mirrors per-workflow `wf.busy`
  // docs/PROTOCOL_CLUSTER.md - optional free-form role hint
  // (≤120 chars). When set, the Native worker injects an
  // `Your role in this cluster: <role>` system block on every turn.
  // Empty / whitespace clears (no block). Director-vs-worker is emergent;
  // this is just a label that nudges framing.
  role?: string;
  // Optional operator-set Work size. peer_list exposes it so the Director
  // can match members to tasks and choose assignment boundaries.
  // The server does not route work from this metadata.
  tier?: 'light' | 'standard' | 'heavy';
  // Optional per-instance sub-specialty (2026-05-11). Free-form text ≤160
  // chars that complements `role`: where `role` is the canonical category
  // (Builder / Reviewer / etc.) `focus` is what THIS member specifically
  // does — e.g. "React frontend, Zustand store patterns" or "database
  // performance + sqlc generated code". Surfaced in peer_list so the
  // director (an LLM) can disambiguate same-role peers. Pure metadata, no
  // server-side routing.
  focus?: string;
  // Absent on old servers/records means standard. Blind/isolated modes are
  // operator-selected and persist in the cluster record, not WorkflowConfig.
  accessMode?: ClusterMemberAccessMode;
  // Absent means web access is on; false applies from the next turn.
  webAccess?: boolean;
  // Absent means incoming peer mail is enabled.
  peerEnabled?: false;
  isolation?: 'checking' | 'sandboxed' | 'tool-fenced' | 'unavailable';
  isolationReason?: string;
}

// Focus cap. 160 lets operators write a useful specialty line without
// blowing up the per-turn system block. Server clamps.
export const MEMBER_FOCUS_MAX = 160;

// Builder-tier values + UI label table. Mirrored by the server's
// MEMBER_TIER_VALUES guard in clusterStore. Kept here so the client can
// import a single source-of-truth list for the picker pills.
export const MEMBER_TIERS = ['light', 'standard', 'heavy'] as const;
export type MemberTier = (typeof MEMBER_TIERS)[number];
export function isMemberTier(v: unknown): v is MemberTier {
  return typeof v === 'string' && (MEMBER_TIERS as readonly string[]).includes(v);
}

// Coordination style controls generated instructions. Omitted stored styles keep
// the legacy Thorough interpretation; only new creation uses Balanced.
export const CLUSTER_EFFICIENCY_LEVELS = ['thorough', 'balanced', 'lean'] as const;
export type ClusterEfficiencyLevel = (typeof CLUSTER_EFFICIENCY_LEVELS)[number];
export function isClusterEfficiencyLevel(v: unknown): v is ClusterEfficiencyLevel {
  return typeof v === 'string' && (CLUSTER_EFFICIENCY_LEVELS as readonly string[]).includes(v);
}
export const CLUSTER_EFFICIENCY_DEFAULT: ClusterEfficiencyLevel = 'thorough';
export const CLUSTER_EFFICIENCY_CREATE_DEFAULT: ClusterEfficiencyLevel = 'balanced';

// Short UI label + one-line operator description per level. Single source of
// truth for the picker pills (WorkflowCreator + ClusterRightPanel chip) so
// the client never hard-codes the copy. The server's clusterEfficiency.ts
// owns the generated coordination policy; this is operator-facing summary
// only.
export const CLUSTER_EFFICIENCY_LABELS: Record<ClusterEfficiencyLevel, { label: string; blurb: string }> = {
  thorough: { label: 'Thorough', blurb: 'More explanation; test new behaviour and faults, neighbouring tests and the full check before handover.' },
  balanced: { label: 'Balanced', blurb: 'New-cluster default: complete outcomes, one test per real fault, area tests per change and the full check before release.' },
  lean: { label: 'Lean', blurb: 'Brief coordination; tests only for changed work and real faults, full check only when requested.' },
};

// Optional free-text the operator appends to the canned doctrine for a
// cluster (e.g. project-specific restraint notes). Clamped server-side.
export const CLUSTER_EFFICIENCY_ADDENDUM_MAX = 1000;

// Message quota is independent of coordination style. Thresholds are whole
// numbers from 1 through 1000; No limit retains the value for later mode edits.
export interface ClusterMessageGuard {
  mode: 'warn' | 'hard' | 'none';
  threshold: number;
}
export const CLUSTER_MESSAGE_GUARD_MAX = 1000;
export const CLUSTER_MESSAGE_GUARD_CREATE_DEFAULT: ClusterMessageGuard = { mode: 'warn', threshold: 15 };
export function isClusterMessageGuard(v: unknown): v is ClusterMessageGuard {
  if (!v || typeof v !== 'object') return false;
  const g = v as ClusterMessageGuard;
  return ['warn', 'hard', 'none'].includes(g.mode) && Number.isInteger(g.threshold) && g.threshold >= 1 && g.threshold <= CLUSTER_MESSAGE_GUARD_MAX;
}
export function resolveClusterMessageGuard(state: { messageGuard?: ClusterMessageGuard; efficiencyLevel?: ClusterEfficiencyLevel }): ClusterMessageGuard {
  if (isClusterMessageGuard(state.messageGuard)) return { ...state.messageGuard };
  return { mode: 'hard', threshold: state.efficiencyLevel === 'lean' ? 4 : state.efficiencyLevel === 'balanced' ? 8 : 15 };
}
export interface ClusterCreationSettings {
  efficiencyLevel?: ClusterEfficiencyLevel;
  efficiencyAddendum?: string;
  messageGuard?: ClusterMessageGuard;
  taskBoardMode?: ClusterTaskBoardMode;
  progressTracking?: ClusterProgressMode;
}

export const CLUSTER_TASK_BOARD_MODES = ['none', 'project', 'cluster'] as const;
export type ClusterTaskBoardMode = (typeof CLUSTER_TASK_BOARD_MODES)[number];
export function isClusterTaskBoardMode(v: unknown): v is ClusterTaskBoardMode {
  return typeof v === 'string' && (CLUSTER_TASK_BOARD_MODES as readonly string[]).includes(v);
}

export function isClusterCreationSettings(v: ClusterCreationSettings): boolean {
  return (v.efficiencyLevel === undefined || isClusterEfficiencyLevel(v.efficiencyLevel)) &&
    (v.efficiencyAddendum === undefined || typeof v.efficiencyAddendum === 'string') &&
    (v.messageGuard === undefined || isClusterMessageGuard(v.messageGuard)) &&
    (v.taskBoardMode === undefined || isClusterTaskBoardMode(v.taskBoardMode)) &&
    (v.progressTracking === undefined || isClusterProgressMode(v.progressTracking));
}

// per-cluster progress-tracking mode. Which standing surface(s)
// the members are instructed to KEEP CURRENT as work advances: the shared plan
// (tick `- [ ]`→`- [x]` via cluster_plan_tick), the task board (move cards
// through statuses), or both. The injected doctrine is gated on what actually
// exists for the cluster — a 'plan'/'both' mode with no plan attached, or a
// 'board'/'both' mode with no board, injects nothing for the missing surface.
//
// Why this exists: plans were injected as inert read-only context, so directors
// worked the action-shaped board and let the plan's [ ]/[x] state drift. This
// is the operator knob that turns plan-upkeep into a standing instruction. The
// server (clusterProgress.ts) owns the deterministic doctrine bundle.
//
// Default is 'both':
// pre-feature clusters with a plan SHOULD start getting the upkeep nudge — that
// is the fix. The text is deterministic + reversible (flip the chip), so it
// passes the §2 four-question test.
export const CLUSTER_PROGRESS_MODES = ['plan', 'board', 'both'] as const;
export type ClusterProgressMode = (typeof CLUSTER_PROGRESS_MODES)[number];
export function isClusterProgressMode(v: unknown): v is ClusterProgressMode {
  return typeof v === 'string' && (CLUSTER_PROGRESS_MODES as readonly string[]).includes(v);
}
export const CLUSTER_PROGRESS_DEFAULT: ClusterProgressMode = 'both';

// Short UI label + one-line operator description per mode. Single source of
// truth for the picker pills (ClusterRightPanel chip) so the client never
// hard-codes the copy. The server's clusterProgress.ts owns the doctrine text.
export const CLUSTER_PROGRESS_LABELS: Record<ClusterProgressMode, { label: string; blurb: string }> = {
  plan: { label: 'Plan', blurb: 'Keep the shared plan checkboxes current via cluster_plan_tick.' },
  board: { label: 'Board', blurb: 'Keep the task board statuses current as work moves.' },
  both: { label: 'Both', blurb: 'Keep both the plan and the board current (default).' },
};

export interface ClusterStatePayload {
  skillPins?: ClusterSkillPin[];
  autoCompaction?: AutoCompactionPolicy;
  clusterId: string;
  cwd: string;
  members: ClusterMember[];
  mailboxDepth: Record<string, number>;  // workflowId → pending message count
  createdAt: string;
  // Task board mode for this cluster. `none` disables BOARD/tool/dispatcher
  // use; `project` uses the cwd's normal task ledger; `cluster` uses a fresh
  // private board under the same cwd, keyed by taskBoardKey.
  taskBoardMode: ClusterTaskBoardMode;
  taskBoardKey?: string;
  // Back-compat derived flag for older clients/transports: true for project
  // or cluster modes, false for none.
  taskBoardAttached: boolean;
  // Operator-set display name (slice 6a). When absent, the client derives a
  // default of `<basename(cwd)> · <short-id>`. Never persisted unless the
  // operator explicitly renamed — empty-string in cluster_rename clears back
  // to the derived default.
  name?: string;
  // Shared cluster plan. The body is canonical under
  // <cwd>/.arco/plans/<id>.md, and the cluster attaches exactly one active
  // plan at a time, matching workflow plan semantics. Absent ≡ no plan
  // attached. The body is capped to 32768 chars for cluster prompt injection.
  plan?: { id: string; title: string; body: string; updatedAt: number };
  // docs/PROTOCOL_CLUSTER.md - operator-armed idle-nudger toggle.
  // Default OFF (absent or false). When true, the server detector emits
  // cluster_member_nudged on the idle+pending predicate. See §10.
  idleNudgerEnabled?: boolean;
  // docs/PROTOCOL_CLUSTER.md - operator-armed auto-turn-on-mailbox.
  // Default OFF (absent or false). When true, a peer_message_sent to a
  // currently-idle recipient fires a single primary turn on the recipient
  // with buildClusterAutoPickup: "(auto-pickup) Peer mail arrived while
  // idle. Read your mailbox." plus a role- and efficiency-aware mail
  // action — rate-capped + chain-depth-capped server-side. See
  // clusterAutoTurn.ts and shared/src/clusterCoordination.ts.
  autoTurnOnMailboxEnabled?: boolean;
  // AUTO-PICKUP mode, limits, Smart session, counters and last decision.
  // autoTurnOnMailboxEnabled stays the echo of Rule-based mode for older
  // clients and the remote console.
  autoPickup?: import('./autoPickup.js').ClusterAutoPickupState;
  // docs/TASK_LEDGER.md Stage G - operator-armed task
  // dispatcher daemon. Default OFF when absent. The daemon repeatedly runs
  // the same deterministic ready-task sweep as `cluster_dispatch_once`, with
  // server-side caps. All fields are state echoes from cluster meta.
  dispatcher?: ClusterDispatcherState;
  // Stored omitted styles retain Thorough. New clusters explicitly use Balanced.
  // The independent guard is echoed with its resolved legacy fallback.
  efficiencyLevel?: ClusterEfficiencyLevel;
  // Optional operator free-text appended to the canned doctrine for this
  // cluster. Clamped to CLUSTER_EFFICIENCY_ADDENDUM_MAX. Absent ≡ none.
  efficiencyAddendum?: string;
  messageGuard?: ClusterMessageGuard;
  // per-cluster progress-tracking mode (see CLUSTER_PROGRESS_MODES).
  // Absent ≡ 'both' (default; members are nudged to keep BOTH the plan and the
  // board current — the missing-surface halves are gated off server-side). Only
  // echoed when non-default so pre-feature snapshots stay clean. State echo from
  // cluster meta.
  progressTracking?: ClusterProgressMode;
  // R3 (docs/REMOTE_MANAGEMENT.md) - cluster-level remote opt-in.
  // Absent ≡ OFF. Drives the ◉ REMOTE header chip; while on, the hub link
  // reports the cluster + all members to the phone console.
  remoteEnabled?: boolean;
  // cluster-level gates arming echo (⛨ GATES chip). Absent ≡ OFF.
  remoteGatesEnabled?: boolean;
  // Present only on research projects.
  research?: ClusterResearchSummary;
}

export interface ClusterDispatcherState {
  enabled: boolean;
  intervalMs: number;
  maxTasksPerSweep: number;
  maxConcurrentRuns: number;
  autoWorktree: boolean;
  armedByWorkflowId?: string;
  updatedAt?: number;
}

export interface ClusterDispatcherSettingsPatch {
  intervalMs?: number;
  maxTasksPerSweep?: number;
  maxConcurrentRuns?: number;
  autoWorktree?: boolean;
}

export interface ClusterSwarmCreateMessage {
  type: 'cluster_swarm_create';
  clusterId: string;
  workflowId: string;        // requesting operator/member workflowId; must be a cluster member
  requestId?: string;
  goal: string;
  workerWorkflowIds: string[];
  verifierWorkflowId: string;
  synthesizerWorkflowId: string;
  armDispatch?: boolean;     // when true, run one deterministic dispatch sweep after graph creation
}

// Client → server
export interface ClusterSubscribeMessage {
  type: 'cluster_subscribe';
  clusterId: string;
}

export interface ClusterUnsubscribeMessage {
  type: 'cluster_unsubscribe';
  clusterId: string;
}

// Materialize a roster member's client-side job on demand. The roster
// (cluster_state) and each member's transcript job (workflow_created) are
// decoupled: a member that never took a turn before a server restart was never
// persisted, so it can't ride the reconnect `rehydrate_workflows` (the client
// lacks its config). The client renders its card but has no job, so the pane is
// stuck on "AWAITING REHYDRATE…". The server owns the config, so the client
// asks it to send workflow_created + replay for any member it has no job for.
export interface ClusterMemberRehydrateMessage {
  type: 'cluster_member_rehydrate';
  clusterId: string;
  workflowId: string;
}

export interface ClusterCreateMessage extends ClusterCreationSettings {
  type: 'cluster_create';
  cwd: string;
  memberWorkflowIds: string[];
}

export interface ClusterDeleteMessage {
  type: 'cluster_delete';
  clusterId: string;
}

// Slice 6a — operator renamed a cluster from the ClusterRightPanel Members
// header. Empty `name` clears back to the derived default. Server validates
// length (≤64) and persists on the cluster's meta.json; pushes cluster_state.
export interface ClusterRenameMessage {
  type: 'cluster_rename';
  clusterId: string;
  name: string;
}

// Slice 6a — operator clicked × on a member tab in the bottom row. Detaches
// the member from the cluster (existing cluster_member_removed event fires)
// and tears down the workflow itself (mirrors remove_workflow). The single ×
// is the operator's intent: "I'm done with this member."
export interface ClusterMemberRemoveMessage {
  type: 'cluster_member_remove';
  clusterId: string;
  workflowId: string;
}

// Phase 2.5 B2 — operator right-clicked a Native tab and chose "Add to
// existing cluster…". Server validates: target cluster exists, workflow is
// Native Claude, cwd matches, workflow not already in a cluster. On success,
// emits `cluster_member_added` + fresh `cluster_state`.
export interface ClusterMemberAddMessage {
  type: 'cluster_member_add';
  clusterId: string;
  workflowId: string;
}

// Phase 2.5 B3 — operator right-clicked a Native tab and chose "Create
// cluster with N fresh workers…". Server creates N new workflows (each
// sharing the source tab's cwd + primary), then creates the cluster with
// source + N new members. The Native-only fence applies. `additionalCount`
// is 1–4 (server clamps).
export interface ClusterCreateWithFreshWorkersMessage extends ClusterCreationSettings {
  type: 'cluster_create_with_fresh_workers';
  sourceWorkflowId: string;
  additionalCount: number;
  name?: string;            // operator-typed cluster name (≤64). Empty = derived default.
  // operator picked a non-default provider/model/effort at spawn
  // time, overriding the clone-from-anchor behaviour. All three are optional;
  // when undefined, the server inherits from the anchor. Provider is fenced
  // to ClusterMemberProvider (cluster fence applies). Model is validated server-
  // side against the live catalog when populated; cold-catalog falls back
  // to non-empty-string. Effort is checked against the provider and model.
  // Constraint: when `provider` differs from the anchor's provider, the
  // operator MUST also pass `model` (the anchor's model name doesn't make
  // sense on the new provider). UI enforces this; server rejects with
  // `unknown_model` if it slips through.
  provider?: ClusterMemberProvider;
  model?: string;
  effort?: 'low' | 'medium' | 'high' | string;
  providerAccountRef?: string;
  // docs/PROTOCOL_CLUSTER.md - one entry per fresh worker, each configured on its own
  // with the + ADD FRESH choices. When present, its length is additionalCount
  // and the single provider/model/effort/providerAccountRef fields above are
  // not sent. Absent: every worker uses the fields above (older clients).
  members?: ClusterFreshMemberSpec[];
}

// One fresh worker: the choices of + ADD FRESH for a single member. Absent
// fields keep the template tab's value; name absent gives the default name.
export interface ClusterFreshMemberSpec extends ClusterMemberTuning {
  provider?: ClusterMemberProvider;
  model?: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | string;
  providerAccountRef?: string;
  accessMode?: ClusterMemberAccessMode;
  webAccess?: boolean;
  claudeTransport?: 'native' | 'cli';
  name?: string;
  role?: string;
}

// operator picked CLUSTER mode in the +NEW WorkflowCreator
// and submitted. No source workflow — every member is minted fresh from
// the per-row config. Mirrors ClusterCreateWithFreshWorkersMessage on the
// server side (createBlankNativeWorkflow loop + clusterStore.createCluster)
// but every member's provider/model/effort/role/tier is operator-picked
// up front. Cluster fence applies: provider is ClusterMemberProvider only.
// Server validates ≥1 member; client UI enforces ≥2. `name` is optional;
// empty = derived default per the cluster-rename rule. Per-member optional
// fields (displayName/role/tier) are written after the cluster is created
// via the existing setMemberRole / setMemberTier / rename_workflow paths.
export interface ClusterCreateFromScratchMessage extends ClusterCreationSettings {
  type: 'cluster_create_from_scratch';
  requestId?: string;
  cwd: string;
  name?: string;
  // Operator-requested initial draft; returned to the creating client only.
  initialPlanGoal?: string;
  // Existing project plan selected during cluster creation.
  initialPlanId?: string;
  // New creation defaults apply only here, never when reading saved metadata.
  efficiencyLevel?: ClusterEfficiencyLevel;
  efficiencyAddendum?: string;
  messageGuard?: ClusterMessageGuard;
  members: Array<{
    provider: ClusterMemberProvider;
    model: string;
    effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | string;
    providerAccountRef?: string;
    displayName?: string;
    role?: string;
    tier?: MemberTier;
    focus?: string;
    skipPermissions?: boolean;
    fastMode?: boolean;
    efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive';
    outputStyle?: import('../outputStyle.js').OutputStyle;
    accessMode?: ClusterMemberAccessMode;
    webAccess?: boolean;
    claudeTransport?: 'native' | 'cli';
    // Research projects only (start dialog ADVANCED): Claude Native web
    // searches per turn, and an Ollama researcher's context size.
    webSearchMaxUses?: number;
    contextSize?: number;
    // Research-only transport; CLI requires a passing sandbox check.
    researchClaudeTransport?: 'native' | 'cli';
    // OpenRouter members: sampling options and text-only mode.
    openrouterParams?: import('./openrouter.js').OpenRouterParams;
  }>;
  // Creates a research project: the folder is made under the research
  // folder, the director runs there and researcher members are isolated.
  research?: ResearchCreateSpec;
}

// cluster presets. Operator-saved snapshot of a cluster's
// per-member configs + optional name template, so a familiar shape can be
// re-applied to a different cwd. Persisted server-side at
// ~/.arco/cluster-presets.json; consumed by the WorkflowCreator's CLUSTER
// mode (PRESETS row above DEFAULT FOR NEW MEMBERS). CWD is intentionally NOT
// part of a preset — presets are project-agnostic.
//
// Member shape mirrors ClusterCreateFromScratchMessage's per-member entries,
// minus runtime-only UI fields (react keys, expanded state). The cluster-
// create path validates models against the live catalog at apply time, so
// presets stored against a since-renamed model still surface and fail
// loudly only on apply.
export interface ClusterPresetMember {
  provider: ClusterMemberProvider;
  model: string;
  effort?: string;
  providerAccountRef?: string;
  role?: string;
  tier?: MemberTier;
  focus?: string;
  displayName?: string;
  skipPermissions?: boolean;
  fastMode?: boolean;
  efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive';
  outputStyle?: import('../outputStyle.js').OutputStyle;
  accessMode?: ClusterMemberAccessMode;
  webAccess?: boolean;
  claudeTransport?: 'native' | 'cli';
  // Research panels: a researcher's ADVANCED limits.
  webSearchMaxUses?: number;
  contextSize?: number;
  researchClaudeTransport?: 'native' | 'cli';
  openrouterParams?: import('./openrouter.js').OpenRouterParams;
}

export interface ClusterPreset {
  id: string;                   // crypto.randomUUID()
  name: string;                 // operator-typed, trimmed, ≤64; unique case-insensitive
  createdAt: string;            // ISO timestamp
  clusterNameTemplate?: string; // optional pre-fill for CLUSTER NAME on apply
  members: ClusterPresetMember[];
}

// ── Cluster snapshots ──
//
// a snapshot is a full, restorable capture of a LIVE cluster:
// the ClusterState (config + roles/tiers/focus/dispatcher/plan id) PLUS every
// member's complete conversation history (meta.json + events.jsonl). Unlike a
// preset (config-only, project-agnostic), a snapshot is heavyweight and
// carries history, so it lives in its own on-disk directory tree at
// ~/.arco/cluster-snapshots/<snapshotId>/ rather than a flat JSON file.
//
// Restore is fork semantics: a brand-new clusterId + brand-new member
// workflowIds are minted (never reuse the originals — the source cluster may
// still be open). Every embedded workflowId in meta.json + events.jsonl is
// rewritten old→new on restore so the client routes the replayed events to
// the right member. The mailbox is transient and is NOT captured or restored.
//
// The list surface returns a lightweight summary (no member bodies); the full
// manifest + member copies are only read at restore time.
export interface ClusterSnapshotSummary {
  id: string;          // snapshotId — crypto.randomUUID()
  name: string;        // operator-typed, trimmed, ≤64; unique case-insensitive
  createdAt: string;   // ISO timestamp
  memberCount: number; // number of members captured
  sourceCwd: string;   // cwd of the cluster at save time (restore default target)
  sameFolder?: boolean; // only on an HTTP list scoped to a server-verified cwd
}

// Client → server: save the live cluster identified by `clusterId` under the
// operator-typed `name`. `workflowId` is the requesting member (must be a
// member of the cluster) — mirrors the requester-is-member fence used by the
// other cluster operator surfaces. Name rules match presets: trimmed,
// non-empty, ≤64 chars, unique case-insensitive. A duplicate first produces
// `cluster_snapshot_conflict`; the operator-confirmed retry echoes the exact
// existing id in `replaceSnapshotId` so a stale UI cannot overwrite a
// different snapshot by name.
export interface ClusterSnapshotSaveMessage {
  type: 'cluster_snapshot_save';
  clusterId: string;
  workflowId: string;
  name: string;
  replaceSnapshotId?: string;
}

// Client → server: list all saved snapshots (summaries only). Server replies
// with a single cluster_snapshot_list (server→client) carrying the array.
export interface ClusterSnapshotListMessage {
  type: 'cluster_snapshot_list';
}

// Client → server: restore a snapshot into a fresh cluster. `targetCwd` is
// optional — when absent or empty the server restores into the snapshot's
// captured sourceCwd. Mints a new clusterId + new member workflowIds, rewrites
// embedded workflowIds, registers the cluster, then broadcasts cluster_created
// + cluster_state so connected clients rehydrate the new cluster with full
// member history.
export interface ClusterSnapshotRestoreMessage {
  type: 'cluster_snapshot_restore';
  snapshotId: string;
  targetCwd?: string;
  // operator-chosen "last N turns per member" truncation, applied
  // uniformly to every restored member. A turn is delimited by a
  // `primary_turn_started` event in events.jsonl. Omitted / 0 / negative ⇒
  // restore ALL turns (full history). Positive N ⇒ keep only the events from
  // the Nth-from-last `primary_turn_started` line through end-of-file. Bounds
  // both the on-disk copy and the over-the-wire replay so a real ~47k-event log
  // doesn't swamp the client before cluster_created lands.
  turnsPerMember?: number;
}

// Client → server: delete a saved snapshot directory.
export interface ClusterSnapshotDeleteMessage {
  type: 'cluster_snapshot_delete';
  snapshotId: string;
}

// Server → client: full snapshot list (reply to cluster_snapshot_list, and
// also re-pushed after a save or delete so every connected client's list view
// stays current). Same `type` string as the client request — the discriminant
// on the wire is the presence of `snapshots`.
export interface ClusterSnapshotListResultMessage {
  type: 'cluster_snapshot_list';
  snapshots: ClusterSnapshotSummary[];
}

// Server → client: a save succeeded. Carries the new summary so the client can
// toast + optimistically prepend it to the list.
export interface ClusterSnapshotSavedMessage {
  type: 'cluster_snapshot_saved';
  snapshot: ClusterSnapshotSummary;
}

// Server → client: save found a case-insensitive name collision. This is not
// an error toast: the client presents an explicit destructive confirmation,
// then retries with `replaceSnapshotId: existing.id` if approved.
export interface ClusterSnapshotConflictMessage {
  type: 'cluster_snapshot_conflict';
  clusterId: string;
  requestedName: string;
  existing: ClusterSnapshotSummary;
}

// Server → client: a snapshot operation (save / restore / delete) failed. The
// `op` discriminates which surface raised it so the client can route the toast
// to the right dialog. `message` is operator-facing.
export interface ClusterSnapshotErrorMessage {
  type: 'cluster_snapshot_error';
  op: 'save' | 'list' | 'restore' | 'delete';
  message: string;
  // Set on restore failures only — echoes the snapshotId the operator tried to
  // restore so the client can clear the right row's spinner. Absent otherwise.
  snapshotId?: string;
}

// Member settings that ADD WORKERS and REPLACE take besides provider, model,
// effort, account and access mode. Absent keeps the path's default: ADD
// WORKERS starts from the first member's tab settings with no tier, focus or
// own auto-compaction; REPLACE keeps the old member's. `tier: null`, an empty
// `focus` and `autoCompaction: null` clear (null auto-compaction follows the
// cluster default). OFF, the default output style and fast mode false are
// stored as unset.
export interface ClusterMemberTuning {
  tier?: MemberTier | null;
  focus?: string;
  outputStyle?: import('../outputStyle.js').OutputStyle;
  efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive';
  fastMode?: boolean;
  autoCompaction?: AutoCompactionPolicy | null;
  // OpenRouter members: sampling options and text-only mode. An empty object clears them.
  openrouterParams?: import('./openrouter.js').OpenRouterParams;
}

// docs/RESEARCH.md - the operator adds a researcher to a running research
// project. `catchUp` runs the round 1 text for it alone.
export interface ResearchResearcherAddMessage {
  type: 'research_researcher_add';
  clusterId: string;
  researcher: ResearchResearcherSpec & {
    webAccess?: boolean;
    webSearchMaxUses?: number;
    contextSize?: number;
    researchClaudeTransport?: 'native' | 'cli';
  };
  catchUp: boolean;
}
// The operator removes a researcher; its earlier reports stay.
export interface ResearchResearcherRemoveMessage {
  type: 'research_researcher_remove';
  clusterId: string;
  letter: string;
  moveUnsent?: boolean;
}

// Phase 2.5.1 — operator clicked "+ ADD WORKER" in ClusterRightPanel
// Members tab and chose "spawn N fresh." Server creates N new workflows
// inheriting the cluster's cwd + the first member's primary config, then
// adds each to the cluster. `count` clamped to [1, 4]. Native-only fence
// applies to the inherited template — if members[0] isn't Native Claude
// the request is rejected.
export interface ClusterAddFreshWorkersMessage extends ClusterMemberTuning {
  type: 'cluster_add_fresh_workers';
  clusterId: string;
  count: number;
  // operator picked a non-default provider/model/effort at spawn
  // time. Same semantics as on ClusterCreateWithFreshWorkersMessage: when
  // undefined, the server inherits from `members[0]` (the cluster template);
  // when populated, the server overrides those three fields on the spawned
  // childConfig. Provider stays fenced to ClusterMemberProvider. Model required
  // when provider differs from the template's provider.
  provider?: ClusterMemberProvider;
  model?: string;
  effort?: 'low' | 'medium' | 'high' | string;
  providerAccountRef?: string;
  accessMode?: ClusterMemberAccessMode;
  webAccess?: boolean;
  claudeTransport?: 'native' | 'cli';
  // Optional identity for the new workers. `name` is used as typed for one
  // worker and gets " #k" appended per worker for several. `role` goes through
  // the member role-set validation (at most one director); a refused role
  // rejects the request before anything is spawned. Absent name: automatic
  // naming from the role label or "Worker".
  name?: string;
  role?: string;
}

// Operator replaces one cluster slot with a brand-new workflow. The new
// workflow always gets a new workflowId/provider session. WorkflowConfig and
// cluster metadata clone from `workflowId`, then every field the request
// carries (provider triple, account, access mode, name, role and the member
// tuning) overrides the clone. Prior context and active task ownership are
// independent, explicit opt-ins.
export interface ClusterMemberReplaceMessage extends ClusterMemberTuning {
  type: 'cluster_member_replace';
  clusterId: string;
  workflowId: string;
  provider?: ClusterMemberProvider;
  model?: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | string;
  providerAccountRef?: string;
  accessMode?: ClusterMemberAccessMode;
  claudeTransport?: 'native' | 'cli';
  // A non-empty name renames the new member; an empty or absent one keeps the old name.
  name?: string;
  // Absent keeps the old role; an empty string clears it.
  role?: string;
  includeHistory?: boolean;
  // Legacy includeHistory:true means full. New clients send the preview token.
  historyMode?: 'none' | 'recent' | 'full';
  historyTurns?: number;
  historyToken?: string;
  transferActiveTasks?: boolean;
}

// docs/PROTOCOL_CLUSTER.md - operator authored / edited the cluster's
// shared plan (markdown body). Server caps body length at 32768 chars; the
// client should warn at 28672 (soft) and refuse to send at >32768 (hard).
// Bumped from 8 KB / 7 KB on 2026-05-11 (§13). Empty / whitespace `body`
// is rejected — use `cluster_plan_clear` to wipe.
export interface ClusterPlanSetMessage {
  type: 'cluster_plan_set';
  clusterId: string;
  body: string;
}

// Attach an existing per-cwd plan to a cluster without copying the body.
export interface ClusterPlanAttachMessage {
  type: 'cluster_plan_attach';
  clusterId: string;
  planId: string;
}

// docs/PROTOCOL_CLUSTER.md - operator cleared the cluster's shared
// plan. Server detaches the cluster from its active per-cwd plan; the plan
// file remains available to future workers and clusters in the same cwd.
export interface ClusterPlanClearMessage {
  type: 'cluster_plan_clear';
  clusterId: string;
}

// docs/PROTOCOL_CLUSTER.md - operator edited a member's role hint.
// Free-form text, ≤120 chars. Empty / whitespace clears the field. The
// next turn's system block reflects the new value; in-flight turns are
// untouched.
export interface ClusterMemberRoleSetMessage {
  type: 'cluster_member_role_set';
  clusterId: string;
  workflowId: string;
  role: string;
}

// operator edited a member's builder-tier hint. `tier` is
// one of `MEMBER_TIERS` or null to clear. Server rejects unknown strings.
// Pure metadata: the director sees `tier` in `peer_list` rows and decides
// routing; no server-side routing logic. Mirrors `ClusterMemberRoleSet`
// in handler shape — server persists in meta.json and rebroadcasts
// `cluster_state` so every observer sees the new value inline.
export interface ClusterMemberTierSetMessage {
  type: 'cluster_member_tier_set';
  clusterId: string;
  workflowId: string;
  tier: MemberTier | null;
}

// operator set a per-member focus string (sub-specialty).
// Free-form ≤MEMBER_FOCUS_MAX chars; null clears. Mirrors tier-set in
// handler shape: server clamps + persists in meta.json + rebroadcasts
// cluster_state. Pure metadata.
export interface ClusterMemberFocusSetMessage {
  type: 'cluster_member_focus_set';
  clusterId: string;
  workflowId: string;
  focus: string | null;
}

export interface ClusterMemberWebSetMessage {
  type: 'cluster_member_web_set';
  clusterId: string;
  workflowId: string;
  enabled: boolean;
}

export interface ClusterMemberPeerSetMessage {
  type: 'cluster_member_peer_set';
  clusterId: string;
  workflowId: string;
  enabled: boolean;
}

// MASTER_REFACTOR §3.3 F5 (2026-05-11) — operator renamed a workflow.
// `name` is trimmed; ≤64 chars (mirrors `cluster_rename` cap). Empty string
// clears to default — server snapshots back to the wfid 8-char prefix for
// ClusterMember.displayName. Server persists `wf.config.name` to meta.json,
// emits `workflow_renamed`, and re-emits any affected `cluster_state`.
export interface RenameWorkflowMessage {
  type: 'rename_workflow';
  workflowId: string;
  name: string;
  requestId?: string;
}

export interface WorkflowRenameResultMessage {
  type: 'workflow_rename_result';
  workflowId: string;
  requestId: string;
  error?: string;
}

// MASTER_REFACTOR §3.3 F5 — server → all observers when a workflow's name
// changes. `name === null` ⇒ cleared back to default (wfid prefix).
export interface WorkflowRenamedMessage {
  type: 'workflow_renamed';
  workflowId: string;
  name: string | null;
}

// docs/PROVIDERS.md - operator toggled "Attach codebase memory"
// in the CONFIG tab. Server flips `WorkflowConfig.codebaseMemory.attached`
// + persists to meta.json + broadcasts `codebase_memory_state`. The actual
// `--mcp-config` write-in at CLI spawn time is deferred to a follow-up
// after Cluster Phase 3 ships `mcpConfigWriter`. `indexPath` defaults to
// the workflow's `workingDirectory` when absent.
export interface AttachCodebaseMemoryMessage {
  type: 'attach_codebase_memory';
  workflowId: string;
  indexPath?: string;
}

// Phase F — operator unchecked the toggle. Server drops `attached` (keeps
// any `indexPath` the operator typed so re-attaching is one click).
export interface DetachCodebaseMemoryMessage {
  type: 'detach_codebase_memory';
  workflowId: string;
}

// Operator submitted the broadcast composer. Server resolves members; idle
// members get the message via the normal handleUserMessage path (immediate
// turn start), busy members get the message enqueued as a follow-up on their
// existing queue. Per-member dispatch reuses the user-message pipeline so
// events.jsonl ordering is identical to a manual prompt; peer_message_received
// drains still fire BEFORE user_message_echo on each member.
export interface ClusterBroadcastMessage {
  type: 'cluster_broadcast';
  clusterId: string;
  content: string;
  attachments?: string[];
  clientMessageId?: string;
  // optional recipient subset. When present and non-empty,
  // the broadcast fans out only to these member workflowIds (must all be
  // current cluster members or the server rejects with `unknown_recipient`).
  // When omitted or empty, the broadcast goes to ALL members — the
  // existing behaviour, preserved for backward compatibility.
  // (Appended at the end of the interface body to minimize merge conflicts
  // with parallel agents extending this protocol.)
  recipientWorkflowIds?: string[];
}

export interface ClusterDispatchToggleMessage {
  type: 'cluster_dispatch_toggle';
  clusterId: string;
  workflowId: string;
  enabled: boolean;
}

export interface ClusterDispatchSettingsUpdateMessage {
  type: 'cluster_dispatch_settings_update';
  clusterId: string;
  workflowId: string;
  settings: ClusterDispatcherSettingsPatch;
}

export interface ClusterTaskBoardAttachSetMessage {
  type: 'cluster_task_board_attach_set';
  clusterId: string;
  attached: boolean;
}

export interface ClusterTaskBoardModeSetMessage {
  type: 'cluster_task_board_mode_set';
  clusterId: string;
  mode: ClusterTaskBoardMode;
}

// Operator-driven peer_send. Lets the operator paste an arbitrary chunk of
// chat content (full transcript / last turn / last N turns) into a single
// peer's mailbox FROM a worker they pick. Reuses the peer_send substrate but
// bypasses the model-facing budget + dedupe gates (operator action is
// intentional). Cap is raised to 32 KB (matches cluster-plan body cap) to
// give "last few turns" room without forcing chunking. Server emits the
// usual peer_message_sent event from the chosen sender's workflow channel
// so the recipient sees no difference between an operator-driven and a
// model-driven send.
export interface OperatorPeerSendMessage {
  type: 'operator_peer_send';
  clusterId: string;
  from: string;     // sender's workflowId (must be a cluster member)
  to: string;       // recipient's workflowId (must be a cluster member)
  content: string;  // ≤ 32 KB UTF-8
}

// Server → client
export interface ClusterStateMessage {
  type: 'cluster_state';
  clusterId: string;
  state: ClusterStatePayload;
}

// A persisted client tab subscribed to an id that no longer exists on this
// Arco instance. Structured separately from generic errors so the client can
// prune only that stale mirror instead of showing "Unknown cluster" on every
// reconnect forever.
export interface ClusterNotFoundMessage {
  type: 'cluster_not_found';
  clusterId: string;
}

export interface ClusterCreationFinishedMessage {
  type: 'cluster_creation_finished';
  requestId: string;
}

export interface ClusterCreatedMessage {
  type: 'cluster_created';
  requestId?: string;
  clusterId: string;
  state: ClusterStatePayload;
  initialPlanDraft?: { workflowId: string; goal: string };
}

export interface ClusterDeletedMessage {
  type: 'cluster_deleted';
  clusterId: string;
}

// Reserved shapes — Phase 2 ships fixed-membership-at-create, but the wire
// types are stable so Phase 5 polish (member detach, model-proposes-sibling)
// can land without a schema bump.
export interface ClusterMemberAddedMessage {
  type: 'cluster_member_added';
  clusterId: string;
  member: ClusterMember;
}

export interface ClusterMemberRemovedMessage {
  type: 'cluster_member_removed';
  clusterId: string;
  workflowId: string;
}

export interface ClusterMemberReplacedMessage {
  type: 'cluster_member_replaced';
  clusterId: string;
  oldWorkflowId: string;
  newWorkflowId: string;
  member: ClusterMember;
  accessMode: ClusterMemberAccessMode;
  historyIncluded: boolean;
  transferredTaskCount: number;
}

// docs/PROTOCOL_CLUSTER.md - server push when the shared cluster
// plan body changes (set or cleared). `body` carries the new full text
// (empty string ≡ plan cleared). `updatedAt` is wall-clock ms.
// `bodyLength` is logged into events.jsonl (the lightweight audit shape —
// the full body lives on disk under <cwd>/.arco/plans/ and in the next
// cluster_state push). Fired on cluster_plan_set / attach / clear.
// Live pushes carry `body`. The audit copy written to each member's
// events.jsonl carries `bodySha256` instead (P7.2): the body is stored once in
// <cwd>/.arco/plans/.history/<sha256>.md. Logs written before 0.1.4 carry
// `body`; a cleared plan, or a body that could not be stored, keeps `body`.
export interface ClusterPlanChangedMessage {
  type: 'cluster_plan_changed';
  clusterId: string;
  body?: string;           // empty string = cleared
  bodySha256?: string;
  updatedAt: number;
  bodyLength: number;      // duplicates body.length for the events.jsonl audit row
}

// docs/PROVIDERS.md - server push reflecting the current
// codebase-memory attach state for a workflow. Fired on attach / detach /
// reindex. `attached === false` ⇒ indexPath / lastIndexedAt / fileCount
// may still be present (operator's last-typed values) so re-attaching
// reuses them; the section just renders them dim.
export interface CodebaseMemoryStateMessage {
  type: 'codebase_memory_state';
  workflowId: string;
  attached: boolean;
  indexPath?: string;
  lastIndexedAt?: number;
  fileCount?: number;
}

// Reply to cluster_broadcast — single transient message, used for the
// post-submit toast. `idle` = members that started a new turn now; `queued`
// = members that were busy and got the prompt enqueued as a follow-up. Sum
// equals total membership at fan-out time. Failed dispatches (member has no
// live ws session) land in `failed` so the toast can name them.
export interface ClusterBroadcastDispatchedMessage {
  type: 'cluster_broadcast_dispatched';
  clusterId: string;
  clientMessageId?: string;  // echoes the request's id for correlation
  idle: string[];            // workflowIds dispatched immediately
  queued: string[];          // workflowIds whose prompt landed on the follow-up queue
  failed: Array<{ workflowId: string; reason: string }>;
}

// Director/workers Stage F — operator-clicked one-shot dispatcher. Default
// assignment mode is intentionally explicit-assignee-only: the server does
// not infer routing from role/tier/focus yet. Eligible ready tasks with a
// concrete idle assignee are claimed and fired through the normal primary-turn
// path; all refusals are logged as dispatch_skipped task events.
export interface ClusterDispatchOnceMessage {
  type: 'cluster_dispatch_once';
  clusterId: string;
  workflowId: string;        // requesting operator/member workflowId; must be a cluster member
  requestId?: string;
  maxTasks?: number;         // optional cap for this sweep; defaults to member count
}

export type ClusterDispatchSkipReason =
  | 'dependency_missing'
  | 'dependency_blocked'
  | 'active_run'
  | 'no_assignee'
  | 'assignee_not_member'
  | 'member_not_hydrated'
  | 'member_busy'
  | 'unsupported_provider'
  | 'worktree_required'
  | 'worktree_failed'
  | 'member_cap'
  | 'cluster_cap'
  | 'race_lost';

export interface ClusterDispatchFired {
  taskId: string;
  workflowId: string;
  runId: string;
}

export interface ClusterDispatchSkipped {
  taskId: string;
  reason: ClusterDispatchSkipReason;
  assignee?: string;
  detail?: string;
}

export interface ClusterDispatchResultMessage {
  type: 'cluster_dispatch_result';
  clusterId: string;
  workflowId: string;        // requester
  requestId?: string;
  source?: 'manual' | 'daemon';
  fired: ClusterDispatchFired[];
  skipped: ClusterDispatchSkipped[];
  at: number;
}

export interface ClusterSwarmCreatedMessage {
  type: 'cluster_swarm_created';
  clusterId: string;
  workflowId: string;        // requester
  requestId?: string;
  rootTaskId: string;
  workerTaskIds: string[];
  verifierTaskId: string;
  synthesizerTaskId: string;
  armDispatch: boolean;
  at: number;
}

// docs/PROTOCOL_CLUSTER.md - operator-armed per-cluster idle-nudger
// toggle. Default OFF. When ON, the server-side detector emits
// cluster_member_nudged to alert the operator (NOT the worker) when a member
// has been idle for ≥ IDLE_FLOOR_SECONDS AND has ≥1 pending message in its
// mailbox. The four-question test (plan §2) is the gate: operator-armed,
// deterministic predicate, events.jsonl-visible, reversible toggle.
export interface ClusterIdleNudgerToggleMessage {
  type: 'cluster_idle_nudger_toggle';
  clusterId: string;
  enabled: boolean;
}

// operator set the cluster's efficiency level (and optional
// doctrine addendum) from the ClusterRightPanel chip. Mirrors the
// idle-nudger toggle handler shape: server persists to meta.json, then
// rebroadcasts cluster_state so every observer sees the new level inline.
// `level` must be one of CLUSTER_EFFICIENCY_LEVELS (server rejects unknown
// strings). `addendum` is optional free-text appended to the canned
// doctrine; omitted ⇒ keep current addendum, empty string ⇒ clear it.
// The new level takes effect on each member's NEXT turn (in-flight turns
// are untouched, same as role/plan edits). Four-question test: operator-set,
// deterministic preset bundle, logged via cluster_state, reversible.
export interface ClusterAutoCompactionSetMessage {
  type: 'cluster_auto_compaction_set';
  clusterId: string;
  policy: AutoCompactionPolicy | null;
}

export interface ClusterEfficiencySetMessage {
  type: 'cluster_efficiency_set';
  clusterId: string;
  level: ClusterEfficiencyLevel;
  addendum?: string;
  messageGuard?: ClusterMessageGuard;
}

// Operator-only browser action; no agent tool exposes this mutation.
export interface ClusterSkillsSetMessage {
  type: 'cluster_skills_set';
  clusterId: string;
  pins: ClusterSkillPin[];
}

// operator drag-reordered the member grid. `memberIds` is the
// complete new display order and must be an exact permutation of the current
// members (server rejects drops/duplicates from a stale drag). Persists to
// meta.json members[] + rebroadcasts cluster_state, so every surface that maps
// members[] (desktop grid, right panel, phone console) follows the new order.
export interface ClusterMemberReorderMessage {
  type: 'cluster_member_reorder';
  clusterId: string;
  memberIds: string[];
}

// R3 (docs/REMOTE_MANAGEMENT.md) - operator flipped the cluster-level
// ◉ REMOTE chip. ONE switch covers the whole cluster: while on, the hub link
// reports the cluster and every member to the management console (members'
// individual remoteEnabled flags are ignored while clustered). Persists to the
// cluster's meta.json + rebroadcasts cluster_state + re-pushes the hub
// snapshot immediately. Default OFF; reversible by flipping back.
export interface ClusterRemoteSetMessage {
  type: 'cluster_remote_set';
  clusterId: string;
  enabled: boolean;
}

// 2026-07-18 (§9.2 follow-up) — operator flipped the cluster-level ⛨ GATES
// chip: ONE switch arms remote DEBAG gate approval for every member (member
// flags ignored while clustered, mirroring cluster_remote_set). Default OFF —
// remote conversation never implies remote approval authority.
export interface ClusterGatesSetMessage {
  type: 'cluster_gates_set';
  clusterId: string;
  enabled: boolean;
}

// operator picked which surface(s) the cluster keeps current from
// the ClusterRightPanel chip. Server persists to meta.json + rebroadcasts
// cluster_state. `mode` must be one of CLUSTER_PROGRESS_MODES (server rejects
// unknown strings). Takes effect on each member's NEXT turn (in-flight turns
// untouched, same as role/plan/efficiency edits). Four-question test:
// operator-set, deterministic doctrine bundle, logged via cluster_state,
// reversible by flipping the chip.
export interface ClusterProgressSetMessage {
  type: 'cluster_progress_set';
  clusterId: string;
  mode: ClusterProgressMode;
}

// docs/PROTOCOL_CLUSTER.md - server-side detector found a member that
// matches the nudge predicate (idle ≥ floor AND pending ≥ 1) and is below
// the NUDGES_PER_TURN cap. `reason` is always 'idle_with_pending' today;
// kept open for future predicate classes. Operator-only — the worker never
// sees this event. NotificationToasts surfaces a toast.
export interface ClusterMemberNudgedMessage {
  type: 'cluster_member_nudged';
  clusterId: string;
  workflowId: string;
  reason: 'idle_with_pending';
  idleSeconds: number;
  pendingCount: number;
}

// docs/PROTOCOL_CLUSTER.md - operator-armed auto-turn-on-mailbox toggle.
// Default OFF. When ON, a peer_message_sent to a currently-idle recipient
// fires a single primary turn on the recipient with buildClusterAutoPickup:
// "(auto-pickup) Peer mail arrived while idle. Read your mailbox." plus a
// role- and efficiency-aware mail action. Three guards prevent runaway
// loops: 20s per-recipient cooldown, 10/minute per-cluster rate cap, and a
// chain-depth cap of 3 carried on PeerMessageSentMessage.chainDepth. All
// guards are env-overridable (ARCO_CLUSTER_AUTO_TURN_*). Mirrors the
// four-question test (plan §2): operator-armed, deterministic,
// events.jsonl-visible, reversible.
export interface ClusterAutoTurnToggleMessage {
  type: 'cluster_auto_turn_toggle';
  clusterId: string;
  enabled: boolean;
}

// docs/PROTOCOL_CLUSTER.md - server-side detector fired (or refused to
// fire) an auto-turn on a recipient after a peer_message_sent delivery. Rides
// through broadcastWorkflow so events.jsonl carries the audit trail. The
// client surfaces a toast (same pattern as cluster_member_nudged). `reason`
// distinguishes the fire path ('mailbox_arrival') from skips
// ('rate_capped' / 'depth_capped' / 'cooldown' / 'recipient_busy' /
// 'disabled'). Skip events are rate-limited to 1/min/cluster so a tight loop
// can't spam the log.
export interface ClusterAutoTurnFiredMessage {
  type: 'cluster_auto_turn_fired';
  clusterId: string;
  workflowId: string;        // recipient (the workflow whose turn fires / would have fired)
  sender: string;            // sender workflowId of the triggering peer_message_sent
  chainDepth: number;        // depth this auto-turn lands at (sender's + 1 on fire; reported as-is on skip)
  reason: 'mailbox_arrival' | 'rate_capped' | 'depth_capped' | 'cooldown' | 'recipient_busy' | 'disabled' | 'ack_only' | 'budget_paused' | 'member_capped' | 'pair_paused' | 'operator_send_only' | 'gemini_mail' | 'member_blocked';
  notice?: string;           // operator-facing pause notice
  fired: boolean;            // true → a turn was dispatched; false → guard refused
}

// Dev/smoke-only test hook for Phase 5b: directly invokes the auto-turn
// detector's onPeerMessageSent() with a caller-specified chainDepth. Used by
// scripts/smoke/phase-5b.ts to exercise the depth cap + rate cap without
// needing real LLM turns to generate naturally-chained peer_sends. Gated
// server-side on `process.env.ARCO_TEST === '1'`.
export interface DebugClusterAutoTurnInjectMessage {
  type: '__debug_cluster_auto_turn_inject';
  clusterId: string;
  senderWfid: string;
  recipientWfid: string;
  chainDepth: number;
}
