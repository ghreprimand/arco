# Client

**Status:** Stable project identity, organization, creation and removal, and missing-path or relocation recovery remain in progress. See [Development status](DEVELOPMENT_STATUS.md).

The web UI. Vite + React 19 + Zustand. Two-column layout: chat + composer on the left (2/3), tabbed right pane (1/3). Uses a persistent WebSocket for workflow events and actions, plus HTTP for authentication, settings, catalogs, file operations, project data, artifacts, plans, media, and other request-response APIs.

This doc covers the store, components, render pipeline, theme + shader system, and performance patterns. For the WebSocket protocol see [`PROTOCOL.md`](PROTOCOL.md). For the server side see [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Worker conversation scrollback

A standard cluster conversation, including the Director's, opens the latest 20 whole turns regardless of age. Active work and unanswered questions remain accessible. The same window applies to saved, live, and cached rows.

Select **Show earlier turns** to open the preceding page without moving the text in view. Select it again for the next older page. A very large turn can continue over several pages. **Read full saved message** opens a message that exceeds the row budget. Use **Previous part** and **Next part** to read it in order. Outside standard cluster conversations, **PRIOR SESSIONS** shows earlier sessions. The separate **LOAD EARLIER MESSAGES** control loads older Claude session records.

A message that the saved events record more than once, such as peer mail announced again after a restart, appears once, at its first place in the conversation. The first scroll away from the newest message moves the conversation by the distance scrolled.

Scrollback reads the saved workflow events, including sealed segments. It does not start a model turn, change the provider session, or rewrite the conversation.

## Connections, activity and terminal recovery

In Connections, clear **Model server address** and choose **Save endpoint** to restore the runtime default. The request sends `baseUrl: null`; clearing an Ollama address keeps its other saved options.

**ACTIVITY > TOKEN USAGE** counts Codex cached input within its prompt total. Fresh input excludes cache hits. Claude's fresh, cache-read and cache-write counts are separate. Session totals normalize each turn before adding them. The session CTX uses the current context reading, while turn rows name the context at the end of that turn. Claude spawned-worker usage totals remain output usage; they are not context readings, so the context badge shows `-`.

A terminal reconnect replaces the old display with the server's bounded scrollback replay. It keeps the live shell and avoids duplicate output. **CREATE WITH FRESH** uses the provider shown in its picker, including when the anchor uses Ollama or llama.cpp.

## Edit pending messages

Open PENDING beside the composer, then choose EDIT beside CANCEL. PREVIEW shows one message with the same actions; automatic mailbox reminders start folded. Use + to read the full text; BACK TO LIST returns. The server removes the queued item before its text, kind, attachments and selected skills return to that tab's message box. This works in single and cluster tabs.

Existing draft text is kept and the pending text is appended after a blank line. Existing skill choices are kept and merged without duplicates. Choices stay with their tab across navigation. Resending resolves each selected skill once; delivery text already expanded for the removed message is not copied into the draft. If delivery wins the removal race, Arco says `Already sent, nothing to edit` and leaves the draft unchanged. An offline page cannot edit the queue. Reconnect retries the same pending edit request without removing an item twice.

While the worker is busy, SEND or Enter preserves the restored kind shown by EDITING. Alt+Enter explicitly chooses follow-up; INTERRUPT & SEND or Ctrl/Cmd+Enter chooses interrupt where available. An idle worker receives an ordinary new turn. Sending or clearing the draft clears the marker.


## Pending work and navigation

Attachment uploads require the configured upload folder to be a real folder, not a link. SEND waits for every pending attachment upload in Agent and Chat composers. Overlapping paste or drop batches cannot release the guard early. Completed files remain staged for the message.

HISTORY advances its saved-event cursor even when a page contains no narrative rows. Selecting an older message expands PRIOR SESSIONS when needed before scrolling and highlighting it.

Open task drawers use the live ledger row. Snapshot changes refresh comments, runs and dependencies; a new selection clears the previous details while loading.

Opening a FILES or CONTENT command-palette result hides the palette while the file viewer is open. Closing the viewer restores the query and selection. A restored workflow with an invalid saved effort uses a valid level for its provider and model; unsupported new effort values are refused.

PREVIEW fits within its panel at the current interface text size. Cluster CAPTURE SCREENSHOT, CHECK CONSOLE and CHECK NETWORK target the member in view with the selected capture viewport. Capture controls are disabled without a sender.

The composer agent-skill section shows discovery progress and errors for supported runtimes. Reopen the menu to retry after a failure.


## Topics

| Topic |
| --- |
| [Boot sequence](#boot-sequence) |
| [State management (Zustand)](#state-management-zustand) |
| [WebSocket hook](#websocket-hook) |
| [Component tree](#component-tree) |
| [Chat rendering pipeline](#chat-rendering-pipeline) |
| [Hands-free voice](#hands-free-voice) |
| [Composer state](#composer-state) |
| [Theme + shader system](#theme--shader-system) |
| [Performance](#performance) |
| [Right panel tabs](#right-panel-tabs) |
| [Dialogs](#dialogs) |
| [Overlays](#overlays) |
| [Hooks](#hooks) |
| [Utilities](#utilities) |
| [Adding a new component](#adding-a-new-component) |
| [Cluster tab rendering](#cluster-tab-rendering) |
| [Layout ranges](#layout-ranges) |
| [Mobile view](#mobile-view) |
| [Menus and popovers inside the window](#menus-and-popovers-inside-the-window) |
| [ARTIFACTS explorer (`?app=explorer`)](#artifacts-explorer-appexplorer) |
| [Cross-references](#cross-references) |
| [Workspace Outputs](#workspace-outputs) |

## Boot sequence

`client/src/main.tsx` is tiny:

1. **`bootstrapCachedTheme`** - synchronous. Reads the cached `themeId` from localStorage and applies CSS vars to `:root` before React mounts. This avoids the 100-500 ms flash of default Phosphor Electric Blue (`phosphor:arco:electric`) colors that was happening when theme apply ran post-mount.
2. **Terminal pop-out branch** - there is no router. `main.tsx` reads `?popoutTerminal=<sessionId>` from `window.location.search`; if present it renders a standalone `<TerminalPopout/>` (no app stores, no `/ws`) **instead of** `<App/>`. The bootstrap above still runs first, so the pop-out inherits the operator's theme. See [`TERMINAL.md`](TERMINAL.md).
3. **ARTIFACTS explorer branch** - `main.tsx` also reads `?app=explorer`; when set it renders the standalone chromeless `<ExplorerApp/>` (the project-artifact, plans and storage window) instead of `<App/>`, parallel to the terminal pop-out. Theme bootstrap still runs first so the window inherits the operator's theme.
4. **`createRoot(...).render(<App />)`** - mount the app (or the pop-out / explorer, per the branches above). The two standalone entries mount no workflow store; when the Phosphor family is active with effects on they share only a lazy `PhosphorBackdrop`.

`App.tsx` then:

1. **Tab singleton gate** - `useTabSingleton` uses BroadcastChannel to detect a duplicate Arco tab. If another tab is already alive, this one shows `DuplicateTabOverlay` and returns. (Why: two tabs with the same persisted jobs would both rehydrate the same workflows on connect, fighting over observer state and confusing the WS handler.)
2. **`useWebSocket`** - opens the persistent WS, returns the outbound action helpers plus `{ reconnect, reconnectState }`.
3. **Auth poll** - `GET /api/auth-status` on mount, then every 2 minutes while Claude is logged in and at the faster logged-out interval otherwise.
4. **Fetches keyed on `connected`** - `/api/settings` and `/api/capabilities` re-run on every WS reconnect (the page may load while the server is still starting; re-keying avoids a manual refresh after each restart). Pollers: `/api/usage`, `/api/codex-usage`, `/api/cursor-usage` (`USAGE_POLL_MS` = 3 min); `/api/claude-native/catalog`, `/api/codex/catalog` (+ `?account=` per Codex profile), `/api/cursor/catalog` (30 min); `/api/ollama-live` + `/api/llamacpp-live` (15 s, only while enabled + reachable). `/api/toolbox` is workflow-specific and fetched lazily when that workflow's `SKILLS` menu opens.
5. **Gates, in order** - `ShutdownOverlay` replaces the tree on `shutdown`; when `firstRunOpen` or the unused-home setup gate is active, `FirstRun` mounts (local providers count as primary-capable; Settings + Manual stay mountable above it). `AuthOverlay` is the Connections dialog used during setup / CONNECT A PROVIDER, not a Claude/Codex-only fullscreen gate.
6. **Main-view routing** - `showGithub` -> `GitHubPanel`; `showHome` -> `HomeView` (default start surface); `activeClusterId` -> `ClusterTab`; `showCreator || !activeJob` -> `WorkflowCreator`; `activeJob.config.kind === 'chat'` -> `ChatModeView`; else `WorkflowView`. The routed view sits inside an `ErrorBoundary` keyed on the active id so one tab's render crash doesn't blank the shell.
7. **Connection status** - the header shows SYNCING while saved tabs receive their workflow snapshots. The workspace stays visible on initial load and reconnect. An explicitly refused restore shows TAB UNAVAILABLE when the remaining tabs are ready. SEND keeps the draft until its target tab is ready. Fresh workflows start ready.

---

## State management (Zustand)

Session-index and Recall reads keep the newest request in control of results, loading and errors. A terminal-session snapshot reconciles only windows belonging to that workflow.

`client/src/stores/appStore.ts` - the central per-tab store (state shape + action creators). A file-size refactor split the pure helpers out (move-only, no behavior change): the `AppState` / `JobState` types live in **`appStore.types.ts`**, pure read selectors in **`selectors.ts`**, and the memory-cap constants + capping helpers in **`memoryTrim.ts`** (which must not import `appStore`).

**Voice transcript follow.** `chatFollowStore` holds one memory-only targeted
request. Computer selection/back and a successful voice send/nudge to the
selected worker re-pin `ChatPanel` in a layout effect, including when React
reuses the panel. The existing resize/streaming paths then follow normally.
Manual scroll-up detaches again; unrelated recipients and failed sends do not
move the pane. This is UI intent, never worker/background activity.

**Standalone feature stores.** Several global, cross-workflow or transient-wizard surfaces keep their state OUT of `appStore` (so they don't touch the load-bearing per-tab store and can mount independent of props) - each a small dedicated Zustand store: `draftStore` (per-workflow composer drafts - a **performance boundary**: a draft in `appStore` triggers the whole subscriber fan-out on every keystroke; `appStore.setDraft` / `clearDraft` remain as delegating wrappers), `terminalStore` (operator PTY windows/sessions), `recallStore` (cross-session search), `compareStore` (Compare primitive), `docEditStore` (A7 AI-edit proposals), `knowledgeDistillStore` (distill-from-session wizard draft), `notificationStore` (notice history + mutes + unread marker), `hubLinkStore` (management-hub link status in the header), `orchestrationAssistStore` (per-cluster orchestration proposals - see below), `clusterSnapshotsStore` (operator-saved whole-cluster snapshots - config + members + conversation histories, over the `cluster_snapshot_*` WS messages), `liveChangesStore` (live working-tree change subscription via `live_changes_subscribe` / `_unsubscribe`, backing the FILES **LIVE** sub-tab (`LiveChangesPanel`)), and `mdTuneupStore` (agent-instruction-file tune-up proposals backing the composer ✎ TUNEUP / `MdTuneupDialog` surface - the file list shows line counts, approximate tokens and deterministic hints, and VIEW opens the current text before a model run; the agent drafts `md_tuneup_proposed` and the operator approves the diff. After ACCEPT, UNDO restores the backup, with CONFIRM UNDO required if the accepted file has changed; undo is available while the review remains open and the server is running). Other small stores follow the same rule: `messageSelectionStore` (messages ticked for FORWARD and the phone's long-press actions; transient, cleared per tab), `directorContinueStore` (the server's current Director-continue offer per Director workflow; live only), `appUpdateStore` (update-check status and the available-update notice), `planGenesisStore` (which creator, cluster or workflow a plan-genesis run belongs to, and its result), `startupStore` (startup and provider-setup state, never persisted), `storageWarningStore` (storage warnings shown by `StorageWarnings`), `notificationChannelsStore` (the desktop, phone and ntfy channel settings view), `tabStatusStore` (tabs whose turn finished while another view was showing) and `phoneStore` (see Mobile view). Each is described inline where its UI is covered.

### Two tiers

**Global singletons:**

- `connected: boolean`, `sessionId: string | null` - WS state
- `connectionState: 'connecting' | 'online' | 'disconnected' | 'server-down'` - observable connection state (`runtime/runtimeState.ts`); a closed socket probes `/healthz` to split a WS-layer drop from a dead server. Not persisted.
- `authStatus: AuthStatusByProvider | null` - per-provider auth snapshot
- `capabilities: Capabilities | null` - CLI versions, supported efforts, models
- `quotaState: QuotaSnapshot | null` - per-provider throttle snapshot
- `cliChanges: CliChangeEntry[]` - recent CLI version changes (drives the CONFIG red dot)
- `usage: UsageInfo | null` - Claude 5-hour / weekly usage
- `codexUsage: CodexUsageInfo | null` - Codex billing snapshot
- `cursorUsage: CursorUsageInfo | null` - dashboard-polled Cursor MTD usage (ACP exposes no per-turn tokens)
- `localRuntimeStatus: LocalRuntimeSnapshot | null` - enabled-only local status; a cached read-only `GET /api/local-runtime-status` feeds this and the existing `ollamaLive` / `llamacppLive` version snapshots. The browser polls every 15 seconds; the server deduplicates requests and caches results for five seconds. Disabled runtimes are never probed by this route.
- `claudeNativeCatalog: ClaudeCatalogSnapshot | null` / `codexCatalog: CodexCatalogSnapshot | null` - server-fetched model catalogs (Anthropic / OpenAI), 1-hour lazy cache; pickers fall back to the static `CLAUDE_MODELS` / `CODEX_MODELS` lists when null or unavailable; a missing Codex CLI does not stop the server · `cursorCatalog: CursorCatalogSnapshot | null` - Cursor's ~153-model roster (30-min poll)
- `codexCatalogByAccount: Record<profileId, CodexCatalogSnapshot>` - per-Codex-account catalogs (HOME/WORK entitlements differ; read via `useCodexCatalog(accountRef)`)
- `settings: ArcoSettings | null` - operator preferences (theme, default provider, font-pack override, tab order, etc.)
- `shutdown: boolean` + `shutdownReason: string | null` - server is shutting down/restarting
- `activeJobId: string | null` - currently focused workflow tab
- `activeClusterId: string | null` - currently focused cluster tab. Mutually exclusive with `activeJobId` - setting one clears the other so the App.tsx routing branch picks deterministically.
- `jobs: Record<string, JobState>` - per-workflow state (the workhorse)
- `clusters: Record<string, ClusterStatePayload>` - server-authoritative cluster mirror, persisted alongside `jobs`
- `clusterFocusedMember: Record<clusterId, workflowId>` - operator's currently-focused member inside each cluster tab (persisted only while the member still belongs to that saved cluster)
- `clusterGridSplit: number` - fraction of `ClusterTab` body width given to the `MemberCard` grid (left); detail `MemberPane` gets the remainder. Default `0.35`; persisted.
- `attachments: Record<workflowId, DraftAttachment[]>` - staged composer files, lifted to the store so tab-switch remounts don't drop them (blob-URL revocation lives in the actions). Drafts live in `draftStore`. Neither is persisted.
- `attachmentUploads` - pending files and upload errors by workflow. Pending previews have no server path until their upload succeeds.
- `clusterMemberLabels`, `clusterCardLayout` (persisted), `handoffLocksByCwd` (`handoff_lock_snapshot` mirror) - cluster/handoff UI mirrors
- `bakeoffsByWorkflow: Record<workflowId, BakeoffState[]>` - server-rehydrated bake-off projection
- `taskLedger: Record<cwd|cwd::boardKey, LedgerTask[]>` - LEDGER / BOARD mirror of `task_ledger_snapshot`
- `mcpRegistry` / `mcpProbeResults` / `mcpAllow` / `mcpMalwareWarning` - CONFIG `McpRegistrySection` state
- `artifactQueue: ArtifactItem[]` - pending `primary_artifact` items for `ArtifactModal`
- `showSettings`, `showGithub`, `showManual`, `showCreator`, `showRecall`, `showHome: boolean` - modal/view open flags. (The Compare, Media studio, and doc-edit surfaces keep their open flags in their own dedicated stores, not here - see the standalone-store list below.)
- `focusMode: boolean` - I3 focus mode active; collapses the header + unmounts the right panel. Persisted to `arco.focusMode`.
- `mediaStudio: { open; path?; mode?: 'image'|'audio'|'video'; edit?; context?: { cwd, workflowId } }` - Media studio modal open-state (set by `setMediaStudio` / the `media/launchers.ts` helpers).
- `helpMode: boolean` - contextual help mode active. Body class `help-mode` is mirrored from this in `useHelpMode`.
- `activeHelpCard: { section, title } | null` - the floating `HelpCard` a tool modal's `ModalHelpButton` raises (scoped manual snippets above the modal)
- `activeHelpPopover: { key, anchorRect } | null` - the popover surfaced when the operator clicked a `[data-help]` element; key looks up `HELP_CONTENT[key]` (in `help/helpContent.tsx`); `anchorRect` is captured at click time so the popover doesn't drift if the underlying element re-renders.
- `activeDocRef: { path } | null` - file currently shown in `DocViewer`. Repo-relative; loaded via `GET /api/docs?file=<path>`. Replace-in-place: clicking a different `DocRef` while one is open just updates this field rather than stacking modals.
- `notifications: Array<{ id, level, message, createdAt }>` - transient toasts driven by `NotificationToasts`; auto-dismiss 6s after `createdAt`. Fed by the WS `error` handler so cluster-action rejections (Native fence etc.) surface regardless of which tab is focused.
- `detailWorker: { jobId, workerId } | null` - worker the operator clicked to inspect (opens `WorkerDetailModal`).
- `flashTarget: { jobId, messageId, at } | null` - HISTORY -> ChatPanel scroll-and-flash signal; `at` bumps each selection so the same row can re-fire the effect.
- `wsSendRaw: ((msg) => void) | null` - raw WS sender registered by `useWebSocket` on mount, so self-contained chat-row components (`AskUserQuestionNotice`, `HistoryTab` operator actions) can dispatch without threading callbacks through the prop tree.

**Per-workflow `JobState`** - keyed by `workflowId`. The big one:

```ts
interface JobState {
  // Identity
  id: string;
  currentSessionId: string;          // rotates on Handoff
  config: WorkflowConfig;
  resumedVia?: 'native' | 'bootstrapped';
  claudeSessionId?: string;          // Native Claude session UUID (for `claude --resume`)
  sessionMetadata?: WorkflowSessionMetadata;

  // Chat
  messages: ChatMessage[];           // optimistic adds + streaming + system notices + peer rows
  sessionChat: ChatMessage[]; // Claude JSONL entries - not persisted, rebuilt on reconnect
  hasEarlierSessionHistory?: boolean;
  earlierSource?: 'ws' | 'transcript';
  earlierTranscriptCursor?: number;
  transcriptFetch?: { sessionId: string; provider: 'claude' | 'codex'; cwd: string };

  // Turn state
  busy?: boolean;                    // server-authoritative
  turnStartedAt?: number;
  lastTurnEndedAt?: number;          // drives prompt-cache warmth countdown
  lastPrimaryEventAt?: number;       // - last primary event; drives the stalled/recovered runtime state
  recoveredAt?: number;              // replay-recovered window marker (cleared by clearRecovered)
  lastTurnTokens?: TokenUsage;
  lastGenSpeed?: GenerationSpeed;    // Ollama / Strata - runtime-measured decode/prefill; shared Agent and Chat tok/s readout
  totalTokens: TokenUsage;
  totalCost: number;

  //  signals
  turnTokenUsage?: PrimaryTurnTokenUsageMessage[];   // Sliding token-usage window, capped at TURN_TOKEN_USAGE_CAP=200
  toolCallsSinceHandoff?: number; // audit counter, client-recounted
  toolCallsSinceCompact?: number;                    // Native worker-authoritative mirror; preferred over local recount
  sandboxChunkCount?: number;                        // Best-effort mirror of per-workflow SQLite chunk count (Native only)
  toolFiltered?: Record<toolUseId, { filterName; originalBytes; filteredBytes; rawArtifactPath? }>;
  modelContextWindow?: number;                       // provider-reported window (Codex populates; CTX-bar denominator uses this)

  // Workers
  workers: Record<string, WorkerState>;
  totalWorkers: number;              // monotonic counter

  // Reviews / Research / Handoffs
  reviews: ReviewEntry[];
  research: ResearchEntry[];         // Deep Research runs (RESEARCH tab)
  handoffs: HandoffEntry[];          // mode: quick | original-worker | fresh-summarizer | fresh-agent

  // Replay machinery
  lastSeq?: number;
  snapshotReceived?: boolean;

  // Task children. Map keyed by taskId; populated from
  // task_started / task_status broadcast on the parent workflow. Survives
  // refresh-after-settle because lifecycle events are re-broadcast on
  // rehydrate regardless of clientLastSeq, and the recordTaskStarted/Status
  // actions are idempotent. background marks a run_in_background child.
  taskChildren?: Record<string, TaskChildEntry>;
  parentWorkflowId?: string;         // set when this workflow was minted by a Task tool call; gates TabBar filter
  promoted?: boolean;                // client-only flag: a parented child surfaced into the top tab strip

  // HISTORY tab event entries. Capped at 1000 in memory; last 500 persisted.
  historyEvents?: HistoryEventEntry[];

  // Live Preview tab state
  preview?: { port: number; framework?: string; manual: boolean } | null;
  previewUnread?: boolean;
  previewHistory?: PreviewHistoryEntry[];   // most-recent first, capped at 5
  previewCapturing?: boolean;               // preview_capture in flight
  previewCaptures?: PreviewCaptureRecord[]; // completed screenshot/report captures

  // C3 LSP diagnostics on write, keyed by file
  diagnosticsByFile?: Record<string, DiagnosticItem[]>;

  // Genesis (the Creative-mode integration) - seed + readiness + assist + scaffold result + Creative-mode arm
  genesisSeed?: GenesisSeed; genesisReadiness?: GenesisReadiness; genesisNextPrompt?: string;
  genesisAssist?: { ... }; genesisScaffold?: { cwd; written; planId?; repoUrl?; ... };
  genesisCreativeArmed?: boolean; genesisCodebase?: GenesisCodebaseInfo;

  // Activity
  activity: ActivityEntry[];         // capped at MAX_ACTIVITY_ENTRIES = 500
  primaryBackgroundJobs?: PrimaryBackgroundJob[];
  contextUsage?: ContextUsageState; // byte-count context fill estimate (context-robustness)

  // Composer queue
  queue?: { steering: Array<{ content; clientMessageId? }>; followUp: Array<{ content; clientMessageId? }> };

  // Plan attached to this workflow, if any. Populated from `plan_attached`,
  // cleared by `plan_detached`. Body is fetched lazily via `/api/plans/body`.
  plan?: { id: string; title: string; updatedAt: number } | null;

  // PLAN composer button flow. `pendingPlanCapture` is set when the operator
  // clicks Draft -> I'll review or Draft & auto-save in the modal; the next
  // primary_complete grabs the assistant's reply and stashes it in
  // `planCandidate`. Banner above the composer either offers SAVE & ATTACH /
  // DISCARD (review mode) or self-fires the save (autosave mode).
  pendingPlanCapture?: 'review' | 'autosave' | null;
  planCandidate?: { body: string; mode: 'review' | 'autosave'; capturedAt: number } | null;

  // Cancel state
  lastTurnCancelledAt?: number;

  // Resolved model badge
  resolvedPrimaryModel?: string;

  // Ultracode fleet - live background-subagent telemetry for a sticky-ultracode
  // turn. Transient (fed by `ultracode_fleet_progress`, snapshot-replaced, not
  // persisted); drives the ACTIVITY FLEET section + composer pill.
  ultracodeFleet?: UltracodeFleetSnapshot | null;

  // tool posture - session-local mirror of the Native worker's
  // WorkflowState.toolPosture (full/coding/review/chat). Set by `tool_posture_set`,
  // not persisted; reverts to 'full' on reload. Drives the composer posture pill.
  toolPosture?: ToolPosture;

  // DD7 project-trust - set by `project_trust_prompt` when an untrusted repo's
  // AGENTS.md / skills / settings were suppressed; cleared by `project_trust_set`.
  // Drives the composer UNTRUSTED PROJECT banner.
  projectTrustPrompt?: { cwd: string; resources: string[] };

  // Fold / COMPACT - in-flight lock + last summary; drives the composer ⊟ COMPACTED banner.
  compacting?: boolean;
  compactingFoldedTurns?: number;
  compactedResume?: { foldedTurns?: number; at: number } | null;

  // DEBAG operator's standing "approve all like this" review-gate
  // approvals; pushed via `gate_standing`, rendered+revocable in ConfigTab.
  standingGateApprovals?: GateStandingApprovalView[];
}
```

Per-tab composer state used to live on `JobState`; attachments were lifted into a top-level `Record<workflowId, ...>` map on `AppState` (narrower selector), and drafts further out into `draftStore` (keystroke fan-out). Semantics are unchanged.

### Action shape

Actions are split into thematic groups inside `appStore.ts`:

- Connection: `setConnected`, `setConnectionState`, `bumpPrimaryEvent` / `clearRecovered`, `setShutdown`, `setAuthStatus`, `setCapabilities`, `setUsage` / `setCodexUsage`, `setLocalRuntimeStatus` / `setOllamaLive` / `setLlamacppLive`, `setClaudeNativeCatalog` / `setCodexCatalog` / `setCursorCatalog` / `setCodexCatalogForAccount`, `setCursorUsage`, `setSettings`, `setQuotaState`, `setCliChanges`, `acknowledgeCliChange`
- Workflow lifecycle: `createJob`, `removeJob`, `setActiveJob`, `showJobCreator`, `applyWorkflowSnapshot`, `changeWorkflowSession`, `updateJobPrimary` (provider / model / effort / autoHandoff / claudeTransport / codexTransport / efficiency flags / outputStyle / goal / pinnedSkills / ultracode / webSearchMaxUses / claudeNativeThinkingDisplay), `setWorkflowName`, `setWorkflowGoal` (on `goal_set` -> syncs the north-star + a GOAL activity row), `setGoalRun`, `setCodebaseMemoryState`, `setSessionMetadata`, genesis (`setGenesisSeed` / `setWorkflowCwd` / `setGenesisScaffold` / `setGenesisAssist*` / `clearGenesisAssist` / `setGenesisCreative`)
- Cluster lifecycle: `setClusterState`, `clearCluster`, `setActiveCluster`, `setClusterFocusedMember`, `setClusterGridSplit`, `setClusterCardLayout`, `setHandoffLocks`
- Bake-offs / ledger / MCP: `setBakeoffs` / `upsertBakeoff`, `setTaskLedger`, `setMcpRegistry` / `setMcpProbeResult` / `setMcpAllow` / `setMcpMalwareWarning`
- Chat: `addMessage`, `removeMessage`, `updateMessage`, `prependMessages`, `appendToStreamingMessage`, `finalizeMessage`, `upsertSessionChat`, `setEarlierState`
- Turn state: `beginPrimaryTurn`, `endPrimaryTurn`, `recordTurnCancelled`, `addCost`, `addTokens`, `setLastTurnTokens`, `setLastGenSpeed`, `appendTurnTokenUsage`, `clearTurnUsageState`, `setContextUsage`, `setModelContextWindow`, `setPrimaryModel`, `setClaudeSessionId`, `beginCompacting` / `endCompacting` / `clearCompacting`, `setDiagnostics`
- EFFICIENCY signals: `bumpToolCallsSinceHandoff` / `resetToolCallsSinceHandoff`, `setToolCallsSinceCompact`, `bumpSandboxChunkCount` / `resetSandboxChunkCount` / `setSandboxChunkCount`, `recordToolFiltered`
- Workers: `spawnWorker`, `appendWorkerOutput`, `appendWorkerThinking`, `recordWorkerToolCall`, `setWorkerActivity`, `completeWorker`, `failWorker`, `setWorkerModel`, `setDetailWorker`
- Reviews / Research / Handoffs: `upsertReview`, `upsertResearch`, `upsertHandoff`
- Activity: `appendActivity`, `clearActivity`, `setPrimaryBackgroundJobs`, `setUltracodeFleet`
- Task children: `recordTaskStarted`, `recordTaskStatus`, `promoteTaskChild` (idempotent - safe under rehydrate replay)
- History: `appendHistoryEvent`, `flashChatMessage`
- Preview: `setPreview`, `setPreviewHistory`, `markPreviewSeen`, `setPreviewCapturing` / `addPreviewCapture`
- Plan: `setPlan` (clears with `null`), `setPendingPlanCapture`, `setPlanCandidate`
- Replay: `updateLastSeq`, `markSnapshotReceived`
- Composer: `setDraft`, `clearDraft`, `addAttachment`, `removeAttachment`, `clearAttachments`
- Artifacts: `enqueueArtifact`, `dequeueArtifact`
- Theme / display: `setThemeId` (optimistic; reverts on `/api/settings` failure), `setFontPackOverride`, `setFrostedOverride` / `setFrostedOpacity`, `setBgBrightness` / `setTextBrightness` (+ `preview*` live-drag variants), `setCrispText`, `setPhosphorPreference`, `setTabOrder`
- Notifications + raw send: `pushNotification`, `dismissNotification`, `setWsSendRaw`
- Help / views: `setHelpMode`, `setActiveHelpPopover`, `setActiveHelpCard`, `setActiveDocRef`, `setShowSettings` / `setShowGithub` / `setShowManual` / `setShowRecall`, `setFocusMode`, `setMediaStudio`
- Memory: `trimMemory` (also fired every 30 s by a module-level timer), `getRetentionStats`
- DEBAG gate / posture / trust: `resolveGate` (flips a parked gate's status in-place on `gate_resolved`), `setStandingGateApprovals` (on `gate_standing`), `setToolPosture` (on `tool_posture_set`), `setProjectTrustPrompt` (on `project_trust_prompt` / cleared by `project_trust_set`)

### Persistence (localStorage)

The store uses Zustand's `persist` middleware over `debouncedJSONStorage` (`stores/persistence.ts`): it holds the partialized state *object* and stringifies exactly once at flush (1 Hz max, `PERSIST_DEBOUNCE_MS`), plus a synchronous flush on `visibilitychange->hidden` / `pagehide`. Why: the stock `createJSONStorage` stringified the whole multi-MB `jobs` slice on **every** `set`; a cluster-snapshot restore compounded that into a minutes-long freeze that let the server's zombie-socket heartbeat kill the client mid-replay (2026-06-12).

**Persisted via the Zustand `partialize`:**
- `jobs` - **incognito jobs filtered out entirely**; the rest slimmed per-tab: identity, config, last 200 messages, totals, `lastSeq`, last 40 reviews / research / handoffs, `resolvedPrimaryModel`, `taskChildren`, `parentWorkflowId`, `promoted`, `taskView`, `taskTodos`, last 500 `historyEvents`. Workers are stripped entirely (the server resends them on rehydrate and the payload stays bounded).
- `activeJobId` (nulled when it points at an incognito job), `activeClusterId`
- `clusters` - restores the cluster tab's `[N]` badge before WS reconnect; overwritten by the authoritative `cluster_state` push on subscribe.
- `clusterGridSplit`, `clusterCardLayout`
- `clusterFocusedMember` - the member in view per cluster, saved only while that member is in the saved cluster and dropped again on load when it is not; `setClusterState` falls back to the director when the member has left.
- `showCreator` (forced true when the active tab is incognito, so a reload lands on the creator)
- `showHome` (when nothing was saved, Home shows if there is no active tab or cluster)

**Persisted directly to localStorage (outside the Zustand store):**
- `themeId` (cached for the synchronous pre-mount bootstrap) and `arco_font_pack_override`
- `arco.sidePanelTab.byWorkflow` - per-workflow active right tab
- `arco.preview.aspect` - preview pane aspect ratio (global)
- `arco.gitDialog.prefs.${cwd}` - per-repo GIT dialog choices
- `arco.historyFilter.byWorkflow` - HISTORY tab filter strip
- `arco.clusterRightPanelWidth` - outer cluster right-panel splitter (Standard layout; Narrow and Compact keep their own saved widths, see [Layout ranges](#layout-ranges))
- Compact member grid splitter (saved beside the Standard grid split)
- `arco.sidePanelWidth` - single-tab right-panel splitter, with the same range suffixes
- `arco.layoutMode` - Settings > Appearance > Layout (`auto`, `standard`, `compact` or `narrow`)
- `arco.focusMode` - I3 focus-mode flag (`'1'`/`'0'`); read into the store's `focusMode` at init, written by `setFocusMode`
- splitter widths (single-tab and cluster) through `readRangeFraction` / `writeRangeFraction` in `client/src/layout/layoutRange.ts`, one key per layout range

**NOT persisted** (rebuilt on reconnect or kept only for the current browser session):
- `sessionChat` - server is the source of truth via `session_entry` stream
- `workers` (always empty on restore - server resends)
- `connected`, `sessionId` - WS state
- `connectionState`, `quotaState`, `capabilities`, `authStatus`, usage snapshots, `cliChanges`, model catalogs, `ollamaLive`, `llamacppLive`, `taskLedger`, `mcp*`, `bakeoffsByWorkflow` - fetched or re-pushed on connect
- `snapshotReceived`, `busy`, `turnStartedAt`, `lastTurnEndedAt`, `activity`, `primaryBackgroundJobs`, `turnTokenUsage` - reset on connect; the authoritative snapshot arrives within seconds
- `attachments`, `attachmentUploads`, `notifications`, `flashTarget`, `wsSendRaw`, `detailWorker` - session-only UI state

On rehydrate, `onRehydrateStorage` also strips persisted streaming flags, drops queued optimistic entries older than 30 s, and dedupes any `peer-sent-<msgId>` / `peer-recv-<msgId>` rows that earlier builds (pre-intake-dedup) accidentally duplicated.

**Hard caps** to prevent memory regressions:
- `MAX_CHAT_MESSAGES = 500` per job. System rows and tool cards are preferred when trimming but take at most half the window (`MAX_PREFERRED_SHARE`), so user and assistant messages survive on long-running tabs; do not remove the cap. A persisted chat that holds only system rows and tool cards (100 or more) is emptied on rehydrate and its `lastSeq` reset, so the server sends its recent tail.
- `MAX_WORKER_OUTPUT_BYTES_CLIENT = 256 KB` per worker
- `MAX_ACTIVITY_ENTRIES = 500` per job (raised from 80 - tool-heavy turns were truncating the live feed before settle)

These caps prevent a large worker response from exhausting browser memory. The server-side `MAX_WORKER_OUTPUT_BYTES` cap (50 MB by default, `ARCO_MAX_WORKER_OUTPUT_BYTES`) bounds output before it reaches the client.

**Store-as-cache model + the MemoryHud ( A1).** The store is a *bounded cache over the server's `events.jsonl`*, not the source of truth: every hot array is capped on its append path (`capMessages`/`capActivityEntry`/`capWorkers`/`trimJobMemory` in `memoryTrim.ts`), `removeJob` drops the whole `JobState` and revokes attachment blob URLs on tab close, and the persist `partialize` strips workers entirely (server re-pushes on reconnect). Because all of that was already in place, an A1 audit of every component interval/observer/listener and the `useWebSocket` reconnect path found **no leak** - so the residual "memory runs away after a while" can only be diagnosed live. `getRetentionStats` (store helper) returns the live footprint - per-tab `messages/sessionChat/activity/historyEvents/workers/toolFiltered/turnTokenUsage` counts, total attachment blob-URL count, and (Chrome only) JS heap. The dev-only `MemoryHud` (`components/dev/MemoryHud.tsx`, enable with `?memhud=1` or `localStorage['arco:memhud']='1'`) polls it every 2 s. Reading the result: **heap climbs while counts stay flat ⇒ non-store leak** (detached DOM, highlight cache, blob URLs, an iframe/webview); **a per-tab count climbs unbounded ⇒ a cap isn't firing on some append path.** Invariants guarded by `client/src/stores/retentionStats.test.ts` (`npm run smoke:mem-retention`).

---

## WebSocket hook

`client/src/hooks/useWebSocket.ts` - ~1500 lines (connection lifecycle + the outbound action helpers); the inbound dispatch lives in `client/src/ws/handleServerMessage.ts` (~2600 lines).

### Connection lifecycle

- **Open URL** - derived from `window.location` (`ws://` or `wss://` matching protocol). Single endpoint at `/ws`.
- **Backoff** - exponential, 500 ms -> 2 s cap on the next attempt. Resets to 500 on successful open.
- **Teardown** - on component unmount, set `teardownRef.current = true`, clear timers, detach handlers, close the socket. Detaching handlers prevents a trailing `onclose` from scheduling another reconnect after teardown (was a leak source).

### `onopen`

1. Reset backoff to initial.
2. Update reconnect state for the UI; `setConnectionState('online')`.

Rehydration is **not** sent from `onopen` - it waits for the server's `connected` message (fresh per-connection session), whose handler clears a stale `shutdown`, sends `rehydrate_workflows` listing every persisted job with its `config` + `lastSeq` (server replays missed events), and one `cluster_subscribe` per persisted cluster.

### `onmessage`

Parses JSON, advances `lastSeq` via `Math.max` (robust to out-of-order delivery during replay), then delegates to **`client/src/ws/handleServerMessage.ts`** - the per-message dispatch was extracted out of the inline `ws.onmessage` body (a sibling `ws/` module dir holds it alongside `streamState.ts`). That switch handles about 180 server message cases, each routing to one or more store actions. See [`PROTOCOL.md`](PROTOCOL.md) for the full message list.

Module-level streaming state (`streamingMsgs: Map<workflowId, StreamRef>`, in `ws/streamState.ts`) tracks the in-flight streaming message ID per phase. Survives React re-renders within a tab. Pruned via Zustand subscribe when a workflow is removed from the store, and cleared on `onclose`, so long-lived sessions don't leak entries.

**Chat-tab delta batching.** For `kind:'chat'` workflows `handleServerMessage` coalesces `primary_text` deltas into one `appendToStreamingMessage` per animation frame (`queueChatDelta` / `flushChatDelta`, keyed `workflowId:phase`; flushed before finalize). Chat providers stream tiny deltas and Markdown re-layout was tracking token rate; agent tabs keep immediate per-delta semantics.

### `onclose` / `onerror`

`onclose` marks disconnected, clears `streamingMsgs`, and schedules a reconnect with current backoff; the reconnect path probes `/healthz` so `connectionState` can escalate `disconnected` -> `server-down` (RECONNECT won't help until the process is back). `onerror` only closes - `onclose` owns the retry. Focus, visibility and network recovery can wake a disconnected socket without closing a handshake already in progress. `reconnectState` drives UI hints ("reconnecting in 2s...").

---

## Component tree

Top-level structure rooted at `App.tsx`. `FirstRun` can replace the workspace during welcome/setup. The main view otherwise branches: `GitHubPanel`, `HomeView` (default when `showHome`), `ClusterTab`, `WorkflowCreator`, `ChatModeView` (`kind:'chat'`), or `WorkflowView`.

```text
App
├── SystemHeader            (title, Providers popover, provider-throttling warning, grouped action rows, UsageBar provider letters)
├── TabBar                  (job tabs + cluster tabs; "+" for new; two-row layout when a cluster is active)
├── GitHubPanel | HomeView | ClusterTab | WorkflowCreator | ChatModeView | WorkflowView   (inside an ErrorBoundary)
│   └── WorkflowView (agent workflow tab)
│       ├── ContextMeter    (worker header: provider-aware CTX, OUT and local generation speed)
│       ├── ChatPanel       (left 2/3 - virtualized chat log)
│       │   └── ChatRow (one of:)
│       │       ├── ChatMessage      (operator / assistant / system bubble)
│       │       ├── HandoffSeedPill
│       │       ├── SpawnSeedPill
│       │       ├── ToolCallPill
│       │       ├── ArtifactPill
│       │       ├── PriorSessionsSection (collapsed history)
│       │       ├── LongUserMessage (auto-collapsed wall of text)
│       │       ├── GateApprovalNotice (DEBAG inline approve/reject card for a parked sensitive Native tool call)
│       │       └── AuthReloginNotice
│       ├── TerminalInput   (composer + REVIEW/HANDOFF/SPAWN/DOCS/GIT/SECOND OPINION/RESEARCH/TUNEUP/REMOTE/COMPACT buttons + inline PLAN FIRST button + FOLD/posture/project-trust pills)
│       │   ├── NorthStarBar   (inline-editable north-star chip; GOAL_MAX_BYTES=2048)
│       ├── PrimaryStatus   (current step in the conversation header)
│       │   ├── QueuedMessagesIndicator
│       │   ├── DragOverlay     (file drop hint)
│       │   ├── ToolboxMenu     (slash-command picker)
│       │   ├── PlanCandidateBanner   (renders between chat and composer when job.planCandidate is set)
│       │   ├── ReviewDialog
│       │   ├── HandoffDialog
│       │   ├── SpawnDialog
│       │   ├── DocsUpdateDialog
│       │   ├── GitDialog
│       │   ├── PlanComposerDialog
│       │   ├── PlanReviewPicker
│       │   ├── MdTuneupDialog        (✎ TUNEUP - agent-instruction-file tune-up; backed by mdTuneupStore)
│       │   ├── ResearchDialog        (RESEARCH - deep-research run)
│       │   └── TranscriptSendDialog  (cluster-member tabs only)
│       └── RightPanel      (right 1/3 - `RightPanel/index.tsx`; two-level grouped tabs: Workspace/Agent/Memory/Runtime)
│           ├── FileExplorer       (FILES tab - LIVE / CHANGES / SOURCE / REMOTE / ...; OUTPUTS sub-tab mounts `OutputsPanel`)
│           ├── GenesisTab         (GENESIS tab - Creative-mode integration; scratch ideation workflows, any real-cwd workflow (to arm Creative mode), or once Creative is armed)
│           ├── ActivityTab        (ACTIVITY tab - inline in RightPanel)
│           ├── ReviewTab          (REVIEW tab - inline)
│           ├── ResearchTab        (RESEARCH tab - deep-research runs; expandable cited report)
│           ├── HandoffsTab        (HANDOFFS tab - inline)
│           ├── PlanTab            (PLAN tab - inline; renders the per-cwd plan + plan-scoped review surfaces)
│           ├── BakeoffTab         (BAKE-OFF tab - operator-armed worktree bake-offs)
│           ├── KnowledgeTab       (KNOWLEDGE tab - per-cwd operator-owned knowledge base; + KnowledgeWizard)
│           ├── TasksPanel (TASKS tab; gated on non-empty job.taskChildren)
│           ├── LedgerTab          (MEMORY > LEDGER - single-worker/chat; cwd-scoped durable project task ledger)
│           ├── HistoryTab (MEMORY > HISTORY; read-only timeline + LABEL / REVIEW-FROM-HERE / SPAWN-FROM-HERE)
│           ├── UsageTab           (MEMORY > USAGE - single-worker, chat and cluster; token trends + MEASURE STORAGE; ARTIFACTS > STORAGE from anywhere)
│           ├── PreviewTab         (PREVIEW tab - per-workflow dev-server iframe with auto-detect + aspect toggle)
│           ├── ConfigTab          (CONFIG tab - `RightPanel/ConfigTab.tsx`: transport sections (Claude + sticky ULTRACODE / Codex + MAX/STANDARD context), auto-compaction, auto-handoff + auto-fold, Claude Native knobs (compact, auto-continue, thinking display, interleaved beta, tool filter, web budget, fact-force, config protection, review safe-mode, sandbox), OUTPUT STYLE, NORTH STAR + goal-run control, PROJECT TRUST, Ollama lifecycle/params/VRAM/compaction session, then CodebaseMemorySection + McpRegistrySection)
│           └── GitHubPanel        (GITHUB tab)
└── Modals & overlays
    ├── SettingsPanel
    │   ├── SkillEditorDialog (stacked modal at z=9300; opened from the SKILLS section)
    │   ├── HandoffPromptsEditor (HANDOFF PROMPTS section)
    │   └── LlamacppCatalogEditor (when llama.cpp is enabled)
    ├── UserManual          (full operator-facing manual; opened from the header MANUAL button)
    ├── RecallView          (Workbench; top-level cross-session search overlay; appStore.showRecall)
    ├── NotificationToasts  (top-right transient toasts; fed by appStore.notifications)
    ├── CommandPalette      (Cmd/Ctrl+P, App-local state) · ShortcutCheatSheet (Cmd/Ctrl+?)
    ├── CompareDialogHost + CompareOverlay (compareStore)
    ├── MediaModalHost      (appStore.mediaStudio.open)
    ├── MemoryHud           (dev-only, ?memhud=1)
    ├── FileViewerModal
    ├── WorkerDetailModal
    ├── ArtifactModal
    ├── TabContextMenu      (right-click on a Claude, Codex, Ollama or llama.cpp tab)
    ├── ProviderReleasesModal (in-app Ollama/Strata releases and Xolotl source history)
    ├── FloatingTerminalWindow (Workbench/; renders N operator-PTY windows, each a draggable/resizable overlay)
    ├── SyncingOverlay
    ├── AuthOverlay
    ├── ShutdownOverlay
    ├── DuplicateTabOverlay
    ├── ThemedBackgroundShader (the shader canvas)
    └── Help system (z=9300+)
        ├── HelpButton      (floating bottom-right "?" toggle on the pre-workbench gate screens; in the workbench, POINT AT THINGS in the header HELP menu (HelpMenu) toggles help mode)
        ├── HelpBanner      (top strip while help mode is active)
        ├── HelpPopover     (per-target help content, anchored to the clicked element)
        ├── HelpCard        (movable scoped-snippet card raised by a tool modal's ModalHelpButton)
        └── DocViewer       (file-content modal stacked above Manual; reached via DocRef chips)
```

The 2/3 - 1/3 splitter width and active right-tab key persist to localStorage independently of the Zustand store.

### Component responsibilities (highlights)

- **`ChatModeView`** - the separate `kind:'chat'` route. It renders a centered,
  wide conversation and its own composer (grows to 200 px then scrolls; send/stop;
  attachments via ＋ / paste / app-wide drop, hidden in Incognito to match the
  server's upload fence); there is no cwd, right panel, project primitive toolbar,
  north-star bar, or agent status scaffolding. The header carries a same-provider
  **model + effort picker** (applies next message, via `update_primary_config`)
  and the per-tab **web toggle** (`chatWebAccess`; default on for saved chats, off
  for Incognito; providers without a web tool show `○ NO WEB`). Rows get hover
  **COPY / EDIT / RETRY** - RETRY re-sends the last prompt as a new turn, not a
  rewind. Chat deltas are rAF-batched (see WebSocket hook). The status line
  explicitly shows SAVED versus INCOGNITO · NOT SAVED. The creator's Chat mode
  mounts `PastChatsList` (`GET /api/chats`) for one-click closed-conversation
  reopen and an Incognito checkbox. `appStore.partialize` filters incognito jobs
  entirely and does not persist their active-tab selection. The provider picker
  removes Cursor and llama.cpp while strict incognito is armed because neither
  can meet its no-local-log contract.

- **`SystemHeader`** (I1 - information architecture) - a single Row 1, left to right: the ARCO wordmark, the layout switch (`header.layout`; cycles Automatic, Standard, Compact, Narrow through `setLayoutMode`), `HubLinkChip`, `WorkflowStatusChip` (provider throttling), the provider dots (`UsageBar`, remote provider letters plus one LOCAL indicator; hover/focus for usage; remote dots link to usage pages; an enabled provider that is not ready keeps its letter, says what it needs (`providerIndicator`) and opens its Connections entry; the adjacent VERSIONS button opens `ProvidersPopover`, which shares the `providerShown` rule), then two `HeaderDropdown` menus separated by `GroupDivider` rules: **KNOWLEDGE** (RECALL, PLANS, ARTIFACTS - the last two call `openArchive`, a same-browser popup falling back to `POST /api/explorer/open` for the standalone explorer window) and **TOOLS** (TERMINAL, GITHUB, MEDIA). After them come `VoiceMenu`, the connection light (with RECONNECT/RESTART when offline), `NotificationCenter` (BELL), `◳ FOCUS`, `HelpMenu`, `⚙ SETTINGS`, `HeaderVersionBox` and `⏻` power (`SystemModal`). The header groups wrap as soon as their controls need more room, independently of the layout mode. **Focus mode:** `◳ FOCUS` flips `appStore.focusMode`; when armed the provider dots, both menus, HELP and SETTINGS are hidden, while the wordmark, layout switch, VERSIONS button, throttling chip, VOICE, connection light, BELL, `◳ EXIT FOCUS`, the version box and power stay. Also reachable from the command palette (`Enter/Exit focus mode`). Reversible + persisted (`arco.focusMode`). Diagnostics and Model Health reject failed or invalid reads and keep the refresh control available for retry.
- **Provider letters** - one letter per provider wherever a provider is marked: `A` Claude (Anthropic), `C` Codex, `X` Cursor, `G` Antigravity CLI, `O` Ollama, `L` llama.cpp. Remote letters appear in `UsageBar`; LOCAL groups local runtimes without changing individual provider letters. Letters also appear in `WorkerCard` badges (shown for providers other than Claude) and the `TerminalSessions` list. Hover titles and aria labels name the provider in full (`Claude usage page`, `Codex status details`).
  - **LOCAL status** - one dot groups enabled Ollama, llama.cpp, Strata and Xolotl; LM Studio is excluded. Strata and Xolotl appear only with an installed-version signal, and llama.cpp requires its binary. Ollama retains unload times and daemon-start guidance. Hover, keyboard focus or tap lists each runtime. Confirmed faults are red and take precedence; otherwise a loaded model is green, unknown state is neutral, and ready/idle or deliberately stopped programs use a hollow dot. Managed inactive services and idle llama.cpp say `stopped - starts on demand`. Registered catalog entries do not prove a model is loaded. Escape/outside clicks close the card. VERSIONS suppresses it and exposes the same LOCAL STATUS list, including in focus mode and Settings. Metadata reads never start, stop, load, unload or reconfigure a runtime.
  - **`ProvidersPopover`** - folds the former inline per-provider version-chip strip behind one `VERSIONS` trigger (also in Settings > CLI VERSIONS) (click-outside to close). The trigger carries a health dot (warning-color when any provider is outdated); the popover lists the chips. Chips are gated on `settings.enabledProviders` (disabled providers don't show) and un-installed CLIs, include an Ollama/llama.cpp row when reachable, and paint warning-color when the installed version is older than `capabilities.latestVersions.<p>`. Click on Claude/Codex runs the upstream installer via `POST /api/check-updates`; Ollama, Strata and Xolotl open `ProviderReleasesModal`, which receives keyboard focus on entry so Escape dismisses it. Closing returns focus to the opening chip when it remains mounted; closing VERSIONS returns focus to its button. llama.cpp opens GitHub releases. Strata remains visible while stopped using the prepared engine's `BUILD.json`; update comparison uses engine package metadata, separately from the 0.2 app/Terminal release tag. Xolotl displays checkout HEAD as a single-line `XOLOTL` row. Its modal uses recent commits when upstream has no tagged releases, displays matching HEADs as UP TO DATE without a self-comparison request, and compares distinct revisions for source changes. External GitHub links are explicit; these three rows never open a browser or install an update themselves. LOCAL STATUS labels follow the selected theme foreground while runtime state colors retain their meaning. The viewport-clamped panel is portaled below the entire wrapped header; it suppresses dot hover cards, closes on Escape/outside click, and returns focus. llama.cpp displays both semantic version and build/commit identities, using build numbers whenever latest build metadata is available; semantic versions are never substituted for missing builds. Self-contained - owns the update-check + modal state that used to live in `SystemHeader`.
  - **`WorkflowStatusChip`** - a provider-throttling warning shown only when quota state reports a throttle. Click for affected providers, known reset times, a per-provider Clear control and Codex/Claude Recheck usage. A row stays while its recheck is pending; a recheck that shows headroom clears the notice, keeping its row and result for four seconds; exhausted or unavailable usage leaves it. Focus moves back to the chip or layout control only when it was inside the panel and its control disappeared, never while the user is typing elsewhere. Clear restores future eligibility without re-arming a stopped goal run. Known resets expire without a page refresh; a one-second client tick hides expired rows after two seconds of clock grace. Context usage remains in the worker header.
  - **`NotificationCenter`** - the header bell (`◔ BELL`) with an unread badge. Dropdown shows the workbench-notice history + a per-category MUTE grid (checkbox -> `set_notification_mutes` via `onSetNotificationMutes`, threaded App -> SystemHeader -> `useWebSocket`). Backed by the standalone `notificationStore` (notices history + server-authoritative `muted` set + `lastSeenTs` unread marker). Always visible - even in I3 focus mode - since notices are the "agent finished / something broke" signal. Incoming `workbench_notice` also raises a transient toast via the existing top-right strip (`NotificationToasts` / `appStore.pushNotification`), not a second stack. See [`NOTIFICATIONS.md`](NOTIFICATIONS.md).
- **`TabBar`** - horizontal job list; `TabScrollRow` maps vertical wheel motion to local horizontal scrolling, preserves native horizontal gestures and zoom, reveals active tabs and keyboard-focused controls without moving mouse targets during a click, and uses ResizeObserver plus scroll events to show accessible edge buttons while overflow remains; each workflow and cluster tab carries a compact `TabStatusChip` dot (Needs you, Working, New reply; no dot for Idle, with the status available on hover and to assistive technology) from `utils/tabStatus.ts`: a pending question or idle member with mail wins, then a running turn, then New reply. A Needs you dot pulses and its label says it is still working when a turn also runs. New reply comes from `stores/tabStatusStore.ts`, which marks a tab when a turn ends while another tab or Home is showing and clears it when the tab opens (in memory only; a cluster's members mark the cluster tab). Home Continue cards use the same chip. Click a tab -> `setActiveJob`. The "+" button shows `WorkflowCreator`.
- **`WorkflowView`** - owns the splitter and renders `ChatPanel` + `RightPanel`. Splitter width persists per-workflow. Forwards send/cancel/review/handoff/spawn callbacks to the children. **Focus mode:** when `appStore.focusMode` is true the left (chat) column goes `flex: 1 1 100%` and the splitter + `RightPanel` are unmounted, giving the chat the full width; toggling off restores the persisted split fraction. The chat column `Panel` carries `className="no-frost"` so `html[data-frosted="1"].arco-panel.no-frost { backdrop-filter: none }` (more specific than the generic frosted-blur rule) keeps the transcript crisp over the shader - matching the cluster transcript, which is never a `Panel`.
- **`NorthStarBar`** - inline-editable north-star chip in the composer status line (empty -> "set a north-star..."; soft-warn 1536 / cap 2048 bytes). Mirrors `job.config.goal`; edits go through `onUpdatePrimary({ goal })`.
- **`ChatPanel`** - virtualized chat log. The render-side `displayMessages` memo merges sources and dedupes (see "Chat rendering pipeline" below).
- **`ToolCallPill`** - compact tool-call row.  Tool-result filtering adds an inline `FilteredChip` ([filtered: 12.3 KB -> 1.4 KB, sample output]) when the `tool_filtered` WS event reports a non-zero byte delta for the matching `toolUseId`. Click on the chip copies the workspace-relative `rawArtifactPath` (`.arco/workflows/<wfId>/artifacts/raw-tools/<turnId>-<toolUseId>.txt.gz`) to the clipboard so the operator can `zcat` the pre-filter raw bytes - recovery preserves the cache and reversibility boundary. The connector lives in `ChatMessage.tsx` (`ToolCallPillWithFilter`) which subscribes to `appStore.jobs[jobId].toolFiltered[toolUseId]` with a narrow selector so unrelated filter events don't re-render the row.
- **`TerminalInput`** - the composer. Auto-grows up to 240 px. Auto-focus on idle / busy transition. The `b·w·s` diagnostic chip and the CANCEL button surface when `isBusy`.
- **`RightPanel`** (`components/RightPanel/index.tsx`) - **two-level grouped** tab strip + content area. The 16 tabs (files, genesis, activity, review, research, handoffs, plan, bakeoff, knowledge, tasks, ledger, history, usage, preview, config, github) are grouped by purpose into four families - **WORKSPACE** (files, genesis) · **AGENT** (activity, review, research, handoffs, plan, bakeoff, tasks) · **MEMORY** (knowledge, ledger, history, usage) · **RUNTIME** (preview, config, github) - declared in the `GROUPS` const. Level 1 is the group selector; level 2 is the active group's tabs. The **active group is derived** from the active tab (`groupOf`), so no separate group state is persisted; clicking a group lands on its first visible tab. On a **narrow split** (`< 360px`, measured by a `ResizeObserver` on the panel root) level 2 collapses to a single grouped `<select>` with one `<optgroup>` per family - every tab stays reachable without a 3-row wrap. Tab selection is **per-workflow**, persisted to `localStorage['arco.sidePanelTab.byWorkflow']` as a `Record<workflowId, RightTab>` map - switching workflows respects each workflow's last tab (and thus its group); fresh workflows default to `'files'`. The CONFIG **`cliChanges`** red dot shows on CONFIG's level-2 tab AND on the RUNTIME **group header** when CONFIG isn't the active group (in the narrow `<select>`, a `●` is appended to the CONFIG option), so the "CLI changes" signal never hides behind a collapsed group. Group help: dynamic `rightpanel.group.{workspace,agent,memory,runtime}`. Auto-switches to PREVIEW once per `freshlyBound` signal: `previewUnread` flips true on `preview_set` only when `freshlyBound: true && !manual && wasPort !== isPort`, and a `useEffect` watching `job.previewUnread` flips that workflow's tab and calls `markPreviewSeen` to clear the flag - so the auto-flip fires once per real bind, not on every hydration replay or stale port re-broadcast, and never bleeds across workflows.
- **`ConfigTab`** - model/effort and per-provider runtime controls. Transport rows are provider-specific: Claude `cli`/`native` and Codex `exec`/`appserver`. Codex also shows a per-tab MAX/STANDARD context-window row backed by the selected account's live model catalog; MAX is the default. For **Cursor**, the MODEL row renders `CursorModelSelect` (family×effort×flags -> exact catalog id) and the EFFORT row shows `(set via the model picker above)`. Additional sections: `NorthStarSection` (NORTH STAR), `ClaudeNativeThinkingDisplaySection` (THINKING VISIBILITY - omitted/summarized/updates; `updates` requests progress notes on Fable 5 / 5.1 / 5.2 and Mythos 5.1 / 5.2, and degrades to omitted elsewhere), `ClaudeNativeWebBudgetSection` (WEB LOOKUPS/TURN), and the sticky ULTRACODE ON/OFF toggle inside `ClaudeTransportSection`. `OutputStyleSection` (not shown for Antigravity CLI) sets `outputStyle` with NORMAL / PLAIN / TERSE buttons; an unset value shows PLAIN (`resolveOutputStyle`), and the hint text is `OUTPUT_STYLE_HINT` (`utils/outputStyleText.ts`), shared with the creator. A REVIEW-SAFE-MODE toggle (`ClaudeNativeReviewSafeModeSection`, Native-only) flips `WorkflowConfig.reviewSafeMode` (default `off`) - when on, sensitive Native tool calls park behind the DEBAG HITL gate - and renders the operator's standing "approve all like this" approvals (`job.standingGateApprovals`) with a per-row REVOKE (`gate_revoke`). An **auto-fold** block under `AutoHandoffSection` (`data-help="rightpanel.config.auto-fold"`) sets `WorkflowConfig.autoFold` `{ enabled, foldAt, tailBudget }` through `update_primary_config` - Native-only deterministic in-place transcript trim that fires when the budget meter crosses **FOLD AT**; a Fold is not counted toward auto-handoff; default OFF. Auto-handoff itself is after N compactions (`afterCompactions`), not a context percentage.
- **`PreviewTab`** - iframe rendering of the workflow's dev server, fed by a separate listener obtained from `POST /api/preview/lease/<workflowId>`. Each mounted view holds and renews its own lease, releases it on close, and ignores late acquisition results after a member switch. The address appears in the panel; remote access forwards the preview range. PORT input + BIND/UNBIND/RELOAD/OPEN button row + 4:3/16:10/16:9 aspect-ratio segmented control (persists to localStorage `arco.preview.aspect` - global across workflows). A "RECENT" pill row below the controls surfaces this workflow's history of bound ports (most-recent-first, capped at 5; fed by `preview_history` WS message; persisted under `meta.previewHistory`). Click a pill to rebind: the client first hits `GET /api/preview/probe?port=N`; if alive, behaves like a manual BIND; if dead, opens a modal that lists currently-listening services on the box (via `GET /api/preview/listening`, Linux-only; macOS shows empty list with the same explanatory copy) so the operator can pick one to bind to. The listing excludes Arco's own server PID; workflow-spawned dev servers still appear. Iframe is given a fixed logical viewport - width 1920, height per chosen aspect (1440 / 1200 / 1080) - and CSS-scaled (`transform: scale(...)`, computed via `ResizeObserver` on the wrapper) to the largest box-of-that-ratio that fits the pane, then centered both axes. Width-constrained when the pane is wider than tall, height-constrained when taller, never clipped in either axis. The `useLayoutEffect` that drives the scaling depends on `[logicalH, src]` - `src` is in the deps so the effect re-fires when the wrapper div mounts on first BIND (object refs don't notify effects on attach; without that dep `boxStyle` stays null and the iframe never renders until something else remounts the component). `iframeReactKey` includes `preview.port` so a rebind to a different port forces a remount (the proxy URL doesn't encode the port). Sandbox `allow-same-origin allow-scripts allow-forms allow-popups allow-modals`; `allow-top-navigation` is intentionally omitted so a misbehaving page can't hijack the Arco shell.
- **`WorkflowCreator`** - new-tab / Resume picker. Lists Claude/Codex native sessions per cwd via `GET /api/sessions?path=<cwd>`. Claimed sessions show `★` and reuse the workflowId; unclaimed get a fresh wfid pinned to the native session UUID. The top-of-form MODE toggle switches between SINGLE (one primary agent), CLUSTER (N members), and **GENESIS** (idea -> scaffold, no folder yet - Creative-mode integration). CLUSTER mode shows the **`ClusterPresetsRow`** (labelled SAVED CLUSTER PRESETS); SINGLE mode shows the **`TemplatePickerRow`** (SAVED TEMPLATES, Workbench "recipes"). Both are PRESETS-style pill rows placed after the required steps, just before SAVE AS DEFAULTS and launch. Controls appear only in the modes whose create payload carries them: Ultracode, CONVERSATION (resume) and ADVANCED OPTIONS are single-workflow only (ADVANCED for Claude and Codex, its fallback model for Claude only); chat hides Claude fast mode and the tool-result filter. In CLUSTER mode the order is shared project folder, `ClusterTemplatePicker` (START FROM A TEMPLATE: built-in Pair, Small team, Research, Medium team, Full team, Parallel build and Large team from `clusterTemplates.ts`, plus Build my own; a review lists each member's role, recommended model, effort and reason in words, plus an editable work-size choice for repeated roles (Research unset, two builders recommended Heavy and Standard), asks for provider and model from `availableMemberProviders` with no automatic model choice, pre-fills effort through `capDefaultEffort`, and replaces the members only on USE THESE MEMBERS), `ClusterMembersSection`, a collapsed DEFAULTS FOR NEW MEMBERS frame (`creator-member-defaults`, wrapping the AGENT and tuning bands; it seeds only `+ ADD MEMBER` and says existing members do not change), a collapsed COORDINATION SETTINGS frame (efficiency, message guard, task board, Keep current, note, with a one-line summary when collapsed), then saved presets, existing clusters and snapshots. `ClusterMembersSection` rows read in words (`Role not set`, `<effort> effort`, and work size only when selected); its provider buttons list only enabled, connected member providers (`memberProviders.ts`), keep a saved but unavailable provider visible as `(NOT CONNECTED)`, link to Connections, and show the shared AUTO/SAFE note (`permissionNotes.ts`) and a per-member tuning heading. The PRIMARY AGENT picker uses the same rule (`primaryProviderOptions` in `memberProviders.ts`): enabled, connected providers plus the current one marked `(not connected)`; with no saved default the creator moves to `firstAvailablePrimaryProvider` once Settings and auth status arrive, and `primaryProviderProblem` disables single, chat and Genesis launch with a reason and an Open Connections link. Repeated role names use `numberedName` (`Builder #2`) in both the template review and `deriveDisplayNames`. GENESIS mode hides the working-directory cell + tree and shows a SPARK textarea instead; it launches a cwd-less workflow with `config.genesisSeed` set (title + spark), gated on those two fields rather than a cwd. The rest of the seed is filled in the **`GenesisTab`** (right panel, see below). **Layout (I5, banded):** the centered heading is the selected cwd's folder name (`headingText`, I4) over a `NEW WORKFLOW`/`NEW CLUSTER` subtitle; below the MODE toggle the form is three bordered band cards - **WHERE & SESSION** (dir input + name as a balanced top row; the BROWSE tree and CONVERSATION picker span both columns), **AGENT** (a symmetric 2×2 of provider | model dropdowns over effort | permissions), and **AGENT TUNING** (Claude: fast / tool-result-filter / output-style; other providers: output-style only; Antigravity CLI omits it). ADVANCED OPTIONS is a standalone full-width collapsible below the bands. Band titles use `glow-text-bright` + a divider to outrank the 11px field labels; each band's inner grid is `1fr 1fr` at ≥1200px, single-column below.
  - **`TemplatePickerRow`** - the single-tab analogue of cluster presets, backed by `useTemplates` (CRUD over `GET/POST/DELETE /api/templates` -> `~/.arco/templates.json`). Pills apply a saved `WorkflowConfig` snapshot (provider/model/effort/permissions + native knobs + **optional** cwd); `+ SAVE AS TEMPLATE` POSTs the current creator config. **Apply pre-fills, never auto-sends:** cwd pre-fills only for project-pinned recipes; portable templates leave it unset; an optional `seedPrompt`/`plan` is stashed in `pendingTemplateApply` and threaded onto the new tab via a one-shot `WorkflowConfig.templateSpawnToken`. The `workflow_created` handler drains it - seeding the composer draft (`setDraft`) and POSTing the plan to `/api/plans` (`attach:true`) - so neither is auto-sent. The operator initiates either action. Model is applied as-is and validated against the live catalog at apply time (survives renames). The save row in the creator captures config + cwd only; seedPrompt/plan are supported on apply for templates authored elsewhere.
- **`SettingsPanel`** - global settings modal. Collapsible theme picker (default closed; header reads `▶ THEME - <active name>`) with hover-preview pills, per-provider login chips, enabled-providers toggles (both now include `cursor` - a `CURSOR (ACP)` `ProviderRow` whose login chip runs `startLogin('cursor')`), model catalog edit, CLI VERSIONS block (Claude/Codex CLIs + Ollama daemon). The **SKILLS** section is `SkillsSettings` (IMPORT, UPDATE, TURN OFF/ON, MOVE, DUPLICATE, SHARE WITH REPOSITORY; see below). Project skill operations need an active tab's cwd; with no tab open, new skills default to global.
- **Cursor (ACP) UI** - Cursor is a first-class provider (`ProviderName` includes `'cursor'`). Because Cursor bakes reasoning effort into the model id, its picker is `CursorModelSelect.tsx` (family × effort × fast/think chips; never concatenates an id - parses the current id, moves coordinates, then looks up the exact catalog id via `resolveCursorModelId`, degrading via `pickCursorId`). Usage is dashboard-polled, not live (ACP has no per-turn tokens): `UsageTab`'s `CursorUsageCard` + `CursorIncludedGauge` ("Included in Pro" bar driven by Cursor's blended `totalPercentUsed`, **not** used/limit). The compact X-dot hover also renders Cursor's separate **Other Models** bar from `apiPercentUsed`; it does not derive that quota from event totals. `WorkerCard` badge is **X** / `#6cc6d6` / "Cursor (ACP · ~153 models)"; `PrimaryStatus` parses effort **out of the id** (never `config.primaryEffort`). `App.tsx` polls `/api/cursor/catalog` (30-min) -> `setCursorCatalog` and `/api/cursor-usage` (`USAGE_POLL_MS`) -> `setCursorUsage`. Version chip is display-only in `ProvidersPopover` (self-updating; click -> cursor.com/changelog; never flagged outdated).
- **`SystemHeader`** owns the bonus `SystemModal` for global ops. Tabs: **Actions** (restart/shutdown), **Diagnostics** (`DiagnosticsTab` - Ops-A4 status checks), **Models** (`ModelHealthPanel`  -; per-backend health rows. When llama.cpp fails to serve, a DD13 `DiagnosisBox` (`data-help="model-health.llamacpp-diagnosis"`) surfaces the likely cause plus one-click set-ctx-size / set-ngl / add-extra-arg fixes (`model-health.llamacpp-fix`) that wholesale-replace the catalog via `GET`/`POST /api/llamacpp/catalog` and reload the alias), **Services** (`ServicesTab` - Ops; **machine-wide** local web/dev service browser: compact rows, open/copy/kill/pin, ~5s auto-poll). Services lives here, not the per-workflow right panel, because it's project-agnostic (the same list regardless of focused workflow). Diagnostics and Model Health reject failed or invalid reads and keep the refresh control available for retry.
- **`UserManual`** - comprehensive operator-facing manual, opened from the header `MANUAL` button. Two-column layout (left TOC with grouped sections + live search; right scrolling content). Listens for `arco:manual-jump` window events so the contextual help popover's "READ MORE IN MANUAL ->" button can deep-link to a section.
- **`RecallView`** (Workbench, `components/Recall/`) - the **top-level Recall search overlay**: a portal modal (like `UserManual`, Escape / backdrop to dismiss) over `GET /api/recall/search`, gated on `appStore.showRecall`. Search box + project/provider/date filters + a transcript-full-text toggle (default OFF, disabled when `rg` is absent), and a ranked result list (`RecallResultRow`) with highlighted FTS5 snippets. Search state (hits + filters + `runSearch`) lives in the standalone `recallStore` (not `appStore`), debounced 180ms on filter change. **Entry points:** the command-palette command "Recall: search conversations" and **RECALL** in the header KNOWLEDGE menu. **Not** a per-tab RightPanel sub-tab - it spans every conversation Arco has run. Result actions: Jump-to-transcript/Resume (switches to the tab if it's open) is live; Open-summary is a graceful "no summary yet" stub until F2; Reference-in-current-tab is a disabled stub deferred to D1. See `docs/RECALL.md`.
- **Help system** - contextual help mode. State lives in `appStore` (`helpMode`, `activeHelpPopover`, `activeDocRef`). `useHelpMode` (in `client/src/help/useHelpMode.ts`) installs the body-class toggle, the capture-phase click handler that intercepts `[data-help]` clicks while help mode is on, and the Escape exit. Help-system widgets carry the `help-system-ui` class so the body-level `pointer-events: none` rule (in `styles/contextual-help.css`) doesn't disable them. Per-element content keys live in the `HELP_CONTENT` registry (`client/src/help/content/`, re-exported from `helpContent.tsx`); about 730 distinct static keys are used in `data-help="<key>"` attributes (about 990 usages - many added in the 2026-06 refactor: `composer.fold` / `composer.posture` / `composer.project-trust`, `cluster.board-add-task` / `cluster.board-columns` / `cluster.board-automation-toggle` / `cluster.task-edit`, `model-health.llamacpp-diagnosis` / `-fix`, `rightpanel.config.auto-fold`, ...). `npm run docs:check` keeps the registry, the `data-help` usages, and the manual `manualSection` links in sync - see "Help-system doc-sync checker" below.
- **`DocRef`** - clickable in-app file-path chip used by the manual + help popovers. On click, sets `activeDocRef` so `DocViewer` opens. Replace-in-place semantics: clicking another `DocRef` from inside `DocViewer` swaps content, no nested stack.
- **`DocViewer`** - modal stacked above the manual (z=9520) that reads from `GET /api/docs?file=<repo-relative path>` and renders markdown via the same ReactMarkdown + rehype-highlight pipeline as `FileViewerModal`. Source files (`.ts`/`.tsx`/`.js`/`.json`/etc.) are wrapped in a fenced code block so syntax highlighting reuses the existing pipeline.
- **`HandoffPromptsEditor`** - mounted inside `SettingsPanel`. Two cards (FRESH-SUMMARIZER / ORIGINAL-WORKER) showing the effective handoff seed prompt with project / global / default scope pills (`ScopePill`). Click a scope to override at that level; commit via `POST /api/handoff-prompts`. Active cwd is read from `useAppStore.getActiveJob.config.workingDirectory`.
- **`SkillsSettings`** (`components/SkillsSettings.tsx`) - the Settings > SKILLS section: rows with OFF, usage, extra files, import source and missing referenced skills (`GET /api/skills/details`), and EDIT, TURN OFF/ON, MOVE, DUPLICATE, UPDATE, SHARE WITH REPOSITORY and delete. `SkillImportDialog` (also opened from the composer SKILLS menu), `SkillUpdateDialog` (per-file diff with `diff`) and `SkillShareDialog` use `DialogShell`. See [HTTP API](HTTP_API.md) for `/api/skills/import/*`, `/update/*`, `/state`, `/move`, `/duplicate`, `/share`.
- **`SkillEditorDialog`** - stacked above `SettingsPanel`. Name / Description / Body fields, scope toggle on create (fixed on edit). `POST /api/skills`; edits propagate to the next primary turn (server re-scans `<cwd>/.arco/skills/` + `~/.arco/skills/` per turn and prepends an XML manifest to the system prompt). An **AUDIT** button (`POST /api/skills/audit`) runs an operator-triggered security scan of the current body - diagnostic-only, surfaced inline, never blocks Save.
- **`RunAsPicker`** - shared provider / model / effort picker used by `GitDialog` and `DocsUpdateDialog`. Exports `spawnConfigFromRunAs(parentConfig, selection, nameSuffix)` which inherits the parent config but overrides primary fields, suffixes the workflow name, and clears `resumeSessionId/resumeWorkflowId` so the new tab is fresh. When the picker selection matches the parent's current primary the dialog dispatches in-tab via `onConfirm(prompt)`; when changed it calls `onSpawn(newConfig, prompt, false)`. `ReviewDialog` and `SpawnDialog` have their own embedded pickers and could adopt this shared component to dedupe ~80 LOC each.
- **`NotificationToasts`** - top-right toast stack subscribed to `appStore.notifications`. Auto-dismisses 6 s after `createdAt`; backed by `pushNotification` / `dismissNotification` actions. The WS `error` handler is the primary producer so cluster-action rejections (Native fence, sandbox 503, etc.) surface regardless of which tab is focused.
- **`PlanBodyRenderer`** (2026-05-11; top-level `components/PlanBodyRenderer.tsx`) - shared rich plan renderer extracted from the former inline `PlanBody`. Renders H1/H2/H3 styling, clickable `- [ ]` / `- [x]` checkboxes (optimistic toggle), per-H3 action pill rows, and exports `CHECKBOX_RE` for host components. Used by both the per-worker PLAN tab (`RightPanel/PlanTab.tsx`) and `ClusterPlanTab.tsx` so the two surfaces stay visually identical. Action-pill set varies per host (worker plan: DETACH / PROMOTE / MOVE / DONE; cluster plan: none - the cluster plan IS the cluster plan). On a cluster-member plan whose board is attached it also renders a `-> TASK` pill next to each unchecked item (`onPromoteTask`) that promotes the item text into a durable board task (`task_ledger_create`).
- **`PlanCandidateBanner`** - REFINE (shown when the host passes `onSend`) opens a note field and `beginPlanRefine` (`terminalInput/planDraft.ts`) sends a `plan-review` turn carrying the current draft and the note; the reply replaces `planCandidate`, the old draft stays until then, the buttons are disabled while `pendingPlanCapture` is set, and nothing is saved until attach. Mounts between chat and composer when `job.planCandidate` is set. Captures from the latest finalized assistant message at `primary_complete` time; `turn_cancelled` clears `pendingPlanCapture` so a stale flag doesn't capture an unrelated later reply. Cluster-member tabs offer `ATTACH TO CLUSTER` as the only save button, with `REFINE` and `DISCARD` (resolved by `App.tsx` from the member's `clusterId`). A detection-based fallback in `ws/handleServerMessage.ts` (`looksLikePlan` from `ws/streamState.ts`: H1 + ≥3 checkbox lines) surfaces the banner in `review` mode even when the operator didn't click PLAN before sending.
- **`PublicProjectBox`, `ProjectStateNotice`, INSERT GUARDRAILS** - the public-project guardrails. `PublicProjectBox` (`utils/publicProject.ts`) is the "This project is public (or will be)" checkbox in the cluster creator, beside DRAFT A PLAN, in plan editors, draft review, Genesis and the plans library; the choice is stored per project in the Arco home and cached in the browser; `effectivePublic` feeds `planDraftPrompt`/`beginPlanReview`, which append the shared template request from `@arco/shared` (`publicGuardrails.ts`) only when true. A confirmed-public GitHub remote (`GET /api/public-project/remote`) pre-ticks the box with a visible reason; an explicit choice wins. INSERT GUARDRAILS in plan tabs, the draft banner and the plans library calls `insertGuardrails` and leaves an unsaved edit; it is disabled when `hasGuardrails` is true. `ProjectStateNotice` (in `ClusterTab` and `WorkflowView`, skipped for isolated members) reads `GET /api/public-project/state` and offers RESTORE IGNORE FILE and STOP TRACKING; dismissal is stored per folder (`arco.projectStateNotice.<folder>`).
- **`AskUserQuestionNotice`** - inline reply form rendered by `ChatMessage` when it detects the `[ASK:claude-native:<questionId>]` sentinel a Native worker emits via `system_notice`. Parses an `[ASK_OPTIONS:opt1 | opt2]` line into option chips; otherwise renders a text input. Submits `ask_user_question_reply { workflowId, questionId, reply }` via `wsSendRaw`; the worker resolves the awaiting tool-result Promise.
- **`GateApprovalNotice`** (Native-only v1; see [PRIMITIVES.md](PRIMITIVES.md)) - the inline edit-then-approve card `ChatMessage` renders when it sees a synthetic `gate::<gateId>` row (`message.toolUse.tool === 'Gate'`) that the `gate_required` broadcast anchored into chat. Shows the parked sensitive tool call (Bash command line, or pretty-JSON for other tools) with an editable textarea (edit-then-approve), APPROVE / REJECT (sends `gate_reply` via `wsSendRaw`), and an "approve all like this" checkbox. `gate_resolved` flips the row's status in-place (`resolveGate`); standing approvals arrive via `gate_standing` -> `setStandingGateApprovals` and render + revoke (per-row `gate_revoke`) inside `ClaudeNativeReviewSafeModeSection` in CONFIG. Arg helpers live in `client/src/utils/gateArgs.ts` (`buildGateFinalArgs` / `renderGateArgs`). Gated behind the per-tab `reviewSafeMode` flag (default off).
- **`HistoryTab`** - covered in detail under the right-panel section below.

- **`UsageTab`** (Workbench, `components/RightPanel/UsageTab.tsx`) - the **USAGE** right-panel tab. Fetches `GET /api/usage-stats?path=<cwd>` (read-only, deterministic aggregation of the existing `primary_turn_token_usage` events under this workflow's cwd - **no new capture, no LLM**) and renders **per-provider, per-day token-volume + cache-hit-ratio trends**, framed as **quota-pressure / token-volume insight** ("which tab/model is eating my rolling window") - there is deliberately **no USD / cost framing** anywhere (subscriptions). Charts are **hand-rolled inline SVG** - a `<polyline>` sparkline of daily prompt volume per provider (single-day series renders as a dot) plus a `<rect>` cache-hit-ratio bar - so there's **no chart-library dependency**. The cache-hit ratio is computed server-side with the provider-correct denominator (Claude's input/cache fields are disjoint; Codex's `cacheRead` is a subset of `input`), so the tab just displays it. A ↻ refresh button re-fetches; an empty/missing-cwd/zero-turn state degrades to an `EmptyState`. When Cursor is logged in, a `CursorUsageCard` (framed "· polled · not live") renders above the aggregation - embedding `CursorIncludedGauge`, MTD tokens/events, per-kind chips, a ↻ re-poll (`/api/cursor-usage?force=1`), and a dashboard link - even on Cursor-only projects that have no per-turn events. Failed or invalid usage reads show an error; reopen USAGE to retry.
- **`TasksPanel`** + **`TaskCard`** - covered under the right-panel section.
- **`MemberCard` mail mark** - `pendingMail` (from `cluster.mailboxDepth`) renders a mail mark with the count; muted while the member is busy, warning-colored button while idle that calls `onNudge` (the `ClusterTab` `nudgeMembers` path, no toast). `clusterHasIdleMail` in `utils/tabStatus.ts` feeds an idle member with mail into the cluster tab and Home card Needs you status.
- **Cluster components** (`ClusterTab` / `ClusterRightPanel` / `ClusterPlanTab` / `ClusterActivityTab` / `ClusterMemberPicker` / `MemberCard` / `MemberPane` / `TabContextMenu`) - covered in the cluster-tab section below.
- **Terminal components** (Workbench/, `components/Terminal/`) - the operator PTY surface, state in a standalone `stores/terminalStore.ts` (kept out of `appStore` because the byte stream is off the seq'd protocol and the windows are non-persisted overlays):
  - **`FloatingWindow`** - reusable draggable / resizable overlay shell. `position: fixed`, no backdrop, z-order bumps on focus (module-level counter) so it never reflows the two-column layout and several can tile. Drag by the title bar; resize from the bottom-right grip.
  - **`XtermView`** - the `xterm.js` view bound to one session over the dedicated `/terminal` WS path (raw bytes, separate from `/ws`). Fit addon drives resize->PTY resize. Captures Enter-submitted command lines client-side for `terminal_command` logging. Unmount closes the socket = server detach (the shell lives on). **:** two `XtermView`s on the same `sessionId` both render live output - the server fans the stream to a `Set` of listeners.
  - **`FloatingTerminalWindow`** - orchestrator mounted once at `App.tsx`. **: renders N windows** - `terminalStore.windows.map(...)` -> one `TerminalWindowInstance` each. Each instance spawns a session on demand (`terminal_open`), renders the window + xterm, asks `terminal_list` on mount, and offers a **session switcher** (`<select>` over `sessionsByWorkflow`), a **`+ NEW`** button (always spawns a fresh session in a new window), and per-session **KILL**. **Entry points:** the header `>_ TERMINAL` launcher (`SystemHeader`, active-workflow root) and the Files-tab "open terminal here" (`FileExplorer` - a `>_` header icon at the Files root + right-click any directory for that dir's cwd) both route through `useTerminalStore.openTerminal` (reuse-or-open a window for the workflow); `+ NEW` calls `newSession` (forces a fresh spawn). **Session ≠ connection:** closing a window detaches (disposes only that window's listener); only KILL ends the shell. See [`TERMINAL.md`](TERMINAL.md).
  - **`terminalStore` shape :** `windows: TerminalWindow[]` (`{ windowId, workflowId, sessionId|null, pendingCwd?, pendingPrefill? }`) + `sessionsByWorkflow: Record<string, TerminalSession[]>`. The session list is driven by the WS dispatch (`terminal_opened` -> `addSession` + `bindSpawnedSession`; `terminal_killed` -> `removeSession`; `terminal_sessions` -> `setSessions`, sent on `terminal_list` and re-emitted on rehydrate). `setSessions`/`removeSession` reconcile open windows: a window whose session no longer exists (e.g. after a server restart) drops its `sessionId` to null and shows the switcher/empty state.

### Help-system doc-sync checker (`scripts/docs-check.ts`)

The three help pieces - `data-help="key"` attributes on elements, the `HELP_CONTENT` registry (`client/src/help/content/`, assembled in `helpContent.tsx`), and the manual sections (`client/src/help/manualSections/`, each a `{ id, title, group, body }`) - have no compile-time link. `npm run docs:check` is a deterministic static validator that keeps them in sync. It runs as text/regex scans (the house style of `scripts/size-check.ts`), exits non-zero on a real orphan, and is wired into the per-change checklist in [`CONTRIBUTING.md`](../CONTRIBUTING.md).

What it validates:

- **`data-help` key -> entry (hard error).** Every static `data-help` key used in a component must have a `HELP_CONTENT` entry. A clicked element with no help text is the dangerous direction, so this hard-fails.
- **`manualSection` -> section id (hard error).** Every `manualSection` referenced from an entry must resolve to a real manual section id. Dangling link hard-fails.
- **Entry -> usage (warning).** An entry no element references is a *warning*, not an error - that's the normal state when a phase pre-authors help before wiring the element. It also covers parent-prefix entries (e.g. `chat.seed-pill` is covered by `chat.seed-pill.handoff`).
- **Coverage % (informational).** Fraction of interactive elements (`<button>`/`<input>`/`<select>`/`<textarea>` + any `onClick=` tag, plus a ~200-char wrapper window for the common `<span data-help><button>` idiom) that carry help. Never fails the build.

**Dynamic-key / forwarded-prop handling** - the load-bearing reason the checker is trustworthy enough to gate every phase (false positives would erode that):

- A `data-help={`...${x}...`}` template (the `rightpanel.tab.${id}` / `github.tab.${t}` patterns) is treated as a *dynamic prefix*: not hard-checked against the registry, but any entry sharing that prefix counts as referenced.
- Forwarded-prop helpers are recognized so their keys aren't lost: `helpKey="..."` and `dataHelp="..."` props (the `Field` / `CheckpointActions` indirection), `help: '...'` object properties (FilesTab tab descriptors, guarded by a key-shape regex), the `'data-help': key` object-property spread, and `const helpKey = cond ? 'a' : 'b'` local-variable chains (ClusterRightPanel). New forwarder names need adding to the script - documented in its header comment.

`npm run docs:check -- --self-test` runs a fixture-based self-test (injects a missing-entry key, a dangling section, and an unreferenced entry into temp files, asserts the checker classifies each correctly) - proves the gate fails loudly without touching real files.

### In-modal scoped Help (`openManualSection` + `ModalHelpButton`)

The "full tool" modals (Media studio, ...) carry their own in-place **Help** affordance so the operator gets a scoped guide without hunting the global TOC. Three pieces:

- **`client/src/help/openManualSection.ts`** - `openManualSection(sectionId: string): void`. The single bridge: opens the manual via `useAppStore.getState.setShowManual(true)`, then (next tick, so the modal's listener is mounted) dispatches `window` CustomEvent `arco:manual-jump { detail: { sectionId } }`, which `UserManual` listens for and scrolls to `#manual-<id>`. `HelpPopover`'s "READ MORE IN MANUAL ->" link also routes through this helper (DRY - no inline dispatch anymore).
- **`client/src/components/help/ModalHelpButton.tsx`** - props `{ section: string; title?: string; label?: string }`. A small "HELP" button styled like the modal-header buttons; click -> `setActiveHelpCard({ section, title })`. It used to call `openManualSection` directly, but that opened the whole manual *behind* the modal (greyed out, unreadable). This is **not** the global floating `HelpButton` (which toggles help-*mode* for the whole app). Each tool passes its own section id (`media-studio`), which doubles as the snippet filter.
- **`client/src/components/help/HelpCard.tsx`** - the movable, filterable card rendered from `appStore.activeHelpCard`, floating **above** the modal with the tool's scoped snippets; its "open full manual" link is the escape hatch through `openManualSection`.

Consumer today: **`MediaModalHost.tsx`** (`section="media-studio"`, in the header). Later tools reuse the same mechanism per Appendix D.

---

## Chat rendering pipeline

Ordinary application JSON stays visible when it uses keys such as workers, stateMutations or qualityVerdicts. Only validated legacy envelopes are collapsed. Complete and streaming `arco-artifact` fences use artifact placeholders. Windows drive and UNC filenames can be opened from chat references. When a bare filename is missing from the conversation and its own artifacts, a cluster conversation also searches the artifact folders of its members. The viewer names the owner, offers a choice for multiple matches, or lists the folders searched.

`ChatPanel.tsx`'s `displayMessages` memoization is the linchpin. It runs only when `job.sessionChat` or `job.messages` change - the composer auto-grow on keystrokes does NOT invalidate this memo, so the virtualizer doesn't recalc and the chat doesn't jitter.

### Two render paths

**Early-return path** - when `job.sessionChat` is empty (non-Claude provider, or fresh workflow before JSONL is populated):

```ts
if (sessionChat.length === 0) {
  return orderConversation(job.messages
    .filter((m) => !(m.role === 'user' && m.queued)));
}
```

`orderConversation` keeps rows with `eventSeq` in server order and places unsequenced legacy rows by timestamp. System notices and context dividers retain the server's sequence and `eventTs` on live delivery and replay, with receive time as the fallback when an event has none. A fresh page therefore places compaction notices and later context updates between the same conversation rows, at their saved times.

**Merged path** - when `sessionChat` is populated (Claude with JSONL):

1. Build a content-prefix -> timestamp[] map from sessionChat user entries.
2. Compute `sessionAssistantConcat` (concat all sessionChat assistant text blocks).
3. For each `job.messages` entry, decide its fate:
   - **System notice** - keep as-is.
   - **Streaming bubble** - try to trim the prefix that sessionChat has already materialized. If the suffix is empty after trim, drop the bubble. If trim fails but normalized whitespace matches, drop. If the streaming content has genuinely diverged from sessionChat, keep but pin to bottom (`timestamp = lastSessionTs + 1`).
   - **Queued user message** - drop (surfaces in the composer status line as **PENDING**; open it to inspect, preview, edit or cancel. Source of truth is `job.queue`, kept in sync via the `queue_update` WS event).
   - **Operator user message** - keep if there's no sessionChat echo within 5s (proximity-based dedup).
4. Build `optimisticUserMetaByKey` to merge optimistic-add metadata (timestamp + attachments) onto the matching sessionChat echo. Only merge if within `DEDUP_WINDOW_MS = 5000`.
5. Concat `enrichedSession + extras`, sort by timestamp.

### Handoff/Spawn seed collapse

Scan `displayMessages` for `[HANDOFF U+2014` and spawn-suffix prefixes. If found, the most recent seed becomes the threshold; everything ≤ that index collapses into a single `PRIOR SESSIONS · click to expand` pill. Expanding inline re-renders the full history (intermediate seeds still render as pills inside).

### Peer message rows + role display (2026-05-11)

Cluster conversation rows keep their queue-cancel callback stable across background updates. The member pane binds it to the workflow it displays. Only handoff and spawn seed rows subscribe to the latest seed lookup, so ordinary messages avoid scanning the saved transcript.

`ChatMessage` carries `targetWorkflowId?: string` on `peer-sent` rows - the full recipient workflowId, set in the `peer_message_sent` WS handler (now in `ws/handleServerMessage.ts`). `PeerMessageBlock` in `ChatMessage.tsx` looks up the relevant peer in the cluster store (recipient for sent rows via `targetWorkflowId`; sender for received rows via `senderWorkflowId`) and renders `displayName (role)` instead of an 8-char wfid prefix. The lookup is reactive on rename / re-role. ** peer->task bridge:** `PeerMessageBlock` accepts an `onMakeTask(content, fromWorkflowId)` prop so a delivered peer message in the transcript can be promoted to a board task; `ChatPanel` supplies the callback (`onMakeTaskFromPeer`) only when the member's cluster board is attached (`taskBoardMode !== 'none'`), anchoring the task at the first member's cwd.

Implementation note: the selector reads the full `clusters` map (`useAppStore((s) => s.clusters)`) and the derivation runs through `useMemo` keyed on `[clusters, lookupWfid]`. Selecting a fresh-object literal each render (`s => ({ name, role })`) re-runs the memo every commit and triggers an infinite update loop - keep the selector pointing at the referentially-stable map.

Row identity uses deterministic ids (`peer-sent-<msgId>` / `peer-recv-<msgId>`) so rehydrate-on-subscribe + tsx-watch restarts are idempotent. Three-layer dedupe: WS handler intake check, `appStore.addMessage` defense-in-depth, `onRehydrateStorage` strips historical duplicates on load. See [Gotchas](GOTCHAS.md).

### "Run in terminal" chat chip (Workbench Expansion)

Fenced code blocks render through `CopyablePre` in `ChatMessage.tsx` (the `pre` override in `markdownComponents`). On each block it runs the **pure detector `client/src/components/Terminal/detectCommand.ts`** - which classifies the block's info-string / `language-xxx` className (`bash`/`sh`/`shell`/`console`/`zsh`, case-insensitive) and extracts the command text - and, when it qualifies **and** a `workflowId` (`jobId`) is in scope, renders a `▶ RUN IN TERMINAL` chip next to `COPY`. Clicking it calls `terminalStore.prefillInTerminal(workflowId, command)`, which raises/opens the floating terminal and stages the command; `FloatingTerminalWindow` drains it into `XtermView`, which sends a `prefill` frame over `/terminal`. **Pre-fill never auto-runs** - no newline is sent (see `docs/TERMINAL.md ` + `docs/GOTCHAS.md`). The detector lives next to the terminal components (not in `ChatMessage.tsx`) so the smoke (`npm run smoke:terminal-prefill`) can unit-test it directly.

### Why dedup is content-prefix-based

The optimistic add uses client `Date.now`; the sessionChat echo uses Claude's JSONL wall-clock. They can differ by milliseconds to seconds. Sorting purely by timestamp would visually swap them sometimes. The dedup uses the first 120 chars of content (whitespace normalized) as the join key, only merges within 5s, and pins the optimistic timestamp onto the echo so the message stays in its visual slot.

---

## Hands-free voice

Computer also has `ComputerAgentPicker`: provider/model/effort/history from
the shared live model catalog resolver, applied by `voice/computerControl.ts`
and `ComputerConversation`. Separate workflows hold each selection's context;
no history is copied across providers or privacy boundaries. Preferences alone
persist in `arco.computer.selection.v1`. `computerTurnActive` waits for the
server's complete-turn `settled:true` notice, including queued work, and a
snapshot rebases it on reconnect. A private clear discards browser messages;
leaving private mode removes the private job. `arco_computer` uses the same
controller as the panel, with strict catalog/effort/privacy validation.

The header's COMPUTER button opens `ComputerPanel`, a dedicated transcript,
tool-call and usage viewer backed by `stores/computerStore.ts` (transient open
state). It uses the existing saved `voiceOperator` job and `ChatPanel`, with
no project selection change or microphone access. The flag excludes Computer
from `TabBar`, command-palette tabs and PAST CHATS; selecting it through a history
link opens the panel. Creation keeps the workbench selection; hydration migrates
an older active Computer tab back to a project or cluster while retaining the
thread. An ordinary chat named Computer is unaffected.
`ComputerComposer` adds text requests through the existing `sendMessage`
path, using memory-only `draftStore` drafts. It works with the microphone off;
`toolBridge.allowComputerTextTools` scopes browser-tool permission to an
explicit typed request, revoking on full settlement, STOP, disconnect or
owner change. Merely opening the panel grants no tool access. The fixed header
and voice strip show STOP REQUEST using the shared `computerRequestActive`
selector (busy, streaming, queue and Computer's full-turn boundary).
`computerVoiceStatus` replaces stale working text with an idle/read-response
message, independently of speech playback or readback delivery.
The panel displays provider-reported current input/window/fullness separately
from accumulated usage, the last native compaction notice in retained history,
and fresh-context controls (OFF/25/50/75%, KEEP CONTEXT, CLEAR CONTEXT / CLEAR
AFTER TURN). Policy and reset state mirror `config.computerContext` from the
server's `computer_context_updated`; a fresh event clears the previous input
count; saved history retains rows, while a private clear discards them. `headerActionStyle`
is shared by the normal header actions and the VOICE button, including font,
padding and radius.
Contextual help on the header, agent picker, context controls and voice strip
links to the Computer manual and covers provider/history selection, 50%/75%
defaults, CLEAR CONTEXT, and Codex stall recovery. `ComputerConversation`
speaks scoped server errors after a failed turn instead of its partial reply.
The shared `voiceText` helper keeps screen labels/readings, prompt and reply
caps well-formed across emoji boundaries; the server repairs tool results too.

The header's VOICE control opens `VoiceControl`, mounted once in App below the
workflow tabs; its strip reserves layout space and never overlays worker
panes. `voice/runtime.ts` owns the microphone, the AudioWorklet, the wake /
audio / diag requests and the capture buffer; microphone/capture state is
transient and nothing auto-enables. Everything captured goes to the Computer chat (`voice/converse`
path) and comes back as tool calls: `voice/toolBridge.ts` answers
`voice_tool_call` for the owning window, `voice/executor.ts` runs the named
tools over the app store (select, panels, send/steer/follow-up via
`sendMessage`, nudge, cancel, read), `voice/dialogs.ts` raises the
`arco:voice-dialog` DOM event that `ClusterTab` / `TerminalInput` turn into
their dialog state, and `voice/screen.ts` is the generic layer (`readScreen`,
`actOnScreen`, `readText`) over the live DOM. `buildCheck.ts` +
`StaleBuildBanner` flag a tab left on an older bundle after a rebuild.
Audio is memory-only; Computer offers saved or strict memory-only history (Strata is saved-only). See [VOICE.md](VOICE.md) for the Computer voice workflow.

Capture acknowledgement uses the bundled quiet 230 ms Soft double pulse from
`/api/voice/ready-sound`, with unity gain and no normalization. It plays only
after verified wake, independently of speech output, without blocking capture.

`VoiceOutputPicker` in the expanded controls offers the 24 shared
`VOICE_OUTPUT_OPTIONS` plus the configured server default. `voice/store.ts`
saves only `outputVoice` under `arco.voice.output.v1`; it never persists
arming or capture state. `runtime.speak` freezes a voice for all sentences of
one reply; selection changes apply to the next reply without cancelling the
current reply/capture. LISTEN uses the normal runtime while enabled/idle
(including echo/barge-in guards), or an independent bounded
`POST /api/voice/preview` plus cancellable audio playback with the mic off.
An off-mic sample stops before enabling capture. Strip buttons and the picker
explicitly use `var(--font-display)` so browser form defaults cannot ignore
the active theme/font pack. `smoke:computer-panel` covers preview, persistence,
capture preservation and two display-font overrides.

## Composer state

CATCH ME UP resets its running state when switching workflows or clusters and cancels the old scope request. A late result cannot block summarization in the new scope.

In Chat, EDIT replaces both the draft text and its attachments. Editing a text-only message clears unrelated staged files. Claude Native question options preserve escaped pipe characters and original backslashes as part of the same answer.

`TerminalInput.tsx` decides between idle and queue mode based on:

```ts
const isBusy = (job.busy === true) || hasActiveWorkers || hasStreaming;
```

Where:

- `job.busy` - server-authoritative, mirrors `primary_turn_started`/`_ended`. Stays true across tool roundtrips.
- `hasActiveWorkers` - local heuristic: any spawned worker still in `running` or `spawning` status.
- `hasStreaming` - local heuristic: any chat message with `isStreaming: true`.

When `isBusy`:

- Claude/Codex Agent placeholders include `Ctrl/Cmd+Enter` for interrupt and send. Other providers retain the cancel hint.
- Glyph flips from `>` to `...`
- Diagnostic chip `b{0|1}·w{N}·s{0|1}` appears next to CANCEL - helps diagnose stuck composer
- Hint reads `↵ STEER · ⌥↵ FOLLOW-UP` instead of `ENTER TO SEND`
- **SEND** remains visible beside **INTERRUPT & SEND**. It follows Enter: starts normally when idle, steers when busy. Send choices wrap below the draft on narrow layouts.
- Composer routes to a structured queue:
  - `Enter` -> enqueue as **steer** (do this now / change direction)
  - `Alt+Enter` -> enqueue as **follow-up** (after the current task lands)
  - `Ctrl/Cmd+Enter` or **INTERRUPT & SEND** -> cancel the Claude/Codex primary, await teardown, then run the draft before older queued instructions. The button is hidden for other providers and Computer, and disabled while uploading/compacting or with an empty draft.
  - `Alt+↑` -> recall most recently queued message into the editor (replaces draft; takes the last follow-up if any, otherwise the last steer)
  - `Esc` -> cancel the in-flight turn; if the queue is non-empty the client confirms via `window.confirm("Drop N queued messages?")` first
  - `Shift+Esc` -> force-cancel without the prompt
- Steering drains at provider boundaries on Codex app-server, Claude Native and local tool loops; single-shot transports deliver it after completion. Interrupt uses a separate cancellation path. Its queue entry carries `interrupt:true`, and the PENDING list labels it **INTERRUPT & SEND**.

The send hook (`useWebSocket.sendMessage`) takes an optional `kind` argument. Explicit `interrupt` survives a stale client busy flag; the server starts normally if already idle. Other idle sends bypass the queue. The optimistic add's `queueKind` field drives the per-message [steer] / [follow-up] label in the PENDING list.

`Esc` in an empty composer (idle) still cancels the most-recent queued message via `onCancelQueued` for muscle-memory parity, but with the busy-path Esc cancelling the whole turn this is rare.

Drafts (`draftStore`) and attachments (`appStore`) are keyed by `workflowId` so they survive tab switches. A pasted image is shown locally with Uploading status. SEND waits until its upload finishes. Remove a pending attachment to leave it out of the draft. Refused uploads disappear from the draft and show an error.

**`/goal` command** - `/goal <objective>` sets, bare `/goal` queries, `/goal clear|none` clears the standing north-star (regex won't match `/goalkeeper`); pushes a local system row, never sends a turn.

While a turn is busy, `TURN` at the right of the NORTH STAR row shows elapsed turn time in single tabs and cluster member panes. The conversation header continues to show the current step time. After a browser reload during a turn, the server restores the original start when known; an older server or a turn with no known start uses the reconnect time. Idle tabs hide it. Single-tab ACTIVITY rows show local clock times, matching the cluster feed.

### PLAN FIRST (Claude Native only)

`PLAN FIRST (next turn)` sits beside NORTH STAR above the composer. It arms the next Native Claude turn to plan before editing and is separate from the attached project plan. It is hidden for director, coordinator, reviewer, researcher, documenter and advisor cluster members, for members whose role text prohibits code changes, and for other providers or transports. The local-only toggle clears after sending or leaving the tab. When armed, the placeholder reads `Type your task: plan mode armed for next turn`.

Sending while armed dispatches `enter_plan_mode_request` before the normal message. The server gates Write and Edit until the worker exits plan mode. Bash is not gated.

### Fold / posture / project-trust pills (Claude Native)

The composer status row gained three Native-only operator surfaces (all gated on `provider === 'claude'` && resolved transport `'native'`), plus a few extra primitive buttons:

- **`⊞ FOLD` pill** (`data-help="composer.fold"`) - manual deterministic in-place transcript trim ( Fold). Click dispatches `fold_workflow` via `onFold` -> `useWebSocket`. A companion **`⊟ COMPACTED`** banner (`data-help="composer.compact-continue"`) renders when `job.compactedResume` is set, reporting `folded N turns into a summary` and offering a one-click Continue prompt.
- **Posture cycle pill** (`data-help="composer.posture"`) - cycles `POSTURE_CYCLE = full -> coding -> review -> chat` via `onSetToolPosture` (sends `set_tool_posture`). It mirrors `job.toolPosture` (set by the server's `tool_posture_set` push), is **session-local** (not persisted; reverts to `full` on reload), and takes effect next turn - narrowing the exposed Native toolset (coding = no web research; review = read/inspect/run only; chat = read-only lookup) to cut tool-def tokens + attention.
- **DD7 project-trust banner** (`data-help="composer.project-trust"`) - renders when `job.projectTrustPrompt` is set (an untrusted repo's `AGENTS.md` / skills / settings were suppressed from the turn). Shows `UNTRUSTED PROJECT` + the suppressed resources with TRUST / DON'T-TRUST buttons calling `onSetProjectTrust(cwd, 'always' | 'never')` (sends `set_project_trust`); the server's `project_trust_set` push clears the prompt.
- **`⚡ ULTRACODE` pill** - always shown when `job.config.ultracode` is set (read-only here; the toggle lives in CONFIG -> TRANSPORT); while a turn is fanning out it shows live `done/total agents · N running` from `job.ultracodeFleet`.

The composer button row also carries **SECOND OPINION** (`composer.compare` -> `CompareDialog`, formerly COMPARE), **RESEARCH** (`composer.research` -> `ResearchDialog`), **✎ TUNEUP** (`composer.tuneup` -> `MdTuneupDialog`), **REMOTE** (per-workflow hub opt-in), **SKILLS**, a single menu with Arco-managed playbooks and, for Claude CLI or Codex, a separate provider-native section. NEW SKILL opens the editor; unsupported transports do not show a native section. Each Arco-managed skill row has **APPLY ONCE** (stages `pickedSkills`, full body inlined into the next user turn) and **PIN TO TAB** (whole-set `update_primary_config { pinnedSkills }`; durable refs in meta, current bodies injected as standing system instructions every turn). Pinned chips stay visible above the composer with × unpin; `pinned_skills_set` synchronizes observers and adds a SKILLS activity row. Both modes include `operatorOnly` skills hidden from automatic discovery. **⊟ COMPACT** sits alongside the documented REVIEW / HANDOFF / SPAWN / DOCS / GIT; on Cursor it dispatches native `/compress` without normal prompt prefixes, and the worker header reads `CTX: Cursor-managed` because ACP supplies no retained-context count.

TUNE MD discovery skips Git-ignored directories and nested Git checkouts or worktrees. Individually ignored instruction files and an explicitly selected ignored folder remain searchable. Useful hidden guidance remains discoverable. The scan stops at entry, time or depth limits and shows Results truncated instead of claiming its list is complete. Opening a smaller project folder narrows discovery. File metrics, linked-file reporting, proposal review, ACCEPT and UNDO keep their existing behavior.

### Context refs (`@file:` / `@diff` / `@staged` / `@git:N` / `@url:`)

Inline composer expansion. The operator types an `@`-ref in the draft and Arco expands it into the turn's context at send time - killing the "paste this file/diff in" friction.

**Parse -> chip -> server-expand -> log:**

- **Parse (client, pure).** `client/src/components/composer/contextRefs.ts` exports `parseContextRefs(text): ContextRef[]` - a pure, DOM-free parser (no React imports, so the headless smoke imports it directly). The grammar, one regex anchored on `@` at a word boundary (so an email `a@b.com` or npm scope `@scope/pkg` mid-token isn't matched): `@file:<path>` (path to next whitespace), `@diff`, `@staged` (bare keywords with a `\b` so `@diffstat` doesn't match), `@git:<digits>` (digits only - `@git:abc` is left as plain text), `@url:<url>`. Each `ContextRef` carries `kind` / `raw` / `arg` / `count` / `start` / `end`.
- **Chip (client).** `TerminalInput.tsx` memoizes `parseContextRefs(draft)` and renders a chip bar above the attachments bar - one chip per ref, with a `×` that strips the ref's exact span from the draft (`removeContextRef(start, end)`). The chips are purely a visual affordance; the server is the source of truth (it re-parses + expands). `@url:` chips render dimmed with a "not yet supported" tooltip. `data-help="composer.context-refs"`.
- **Server-expand.** `server/src/contextRefs.ts` `expandContextRefs(cwd, content)` runs once in `turnEngine.handleUserMessage`, before the busy/queue split. `@file:` confines the path to the project and passes supported documents and notebook cells through the shared decoder. It limits expanded text to 64 KiB per reference and carries media through the provider attachment path. SVG references carry source text; image-capable models also receive a fitted preview when rendering succeeds, while text-only models receive an image-omission note. Both count toward the aggregate context budget. Binary files produce a note.

  `@diff` and `@staged` use `gitDiff`; `@git:N` caps N at 50. Failures become readable notices. `@url:` remains unsupported.

  Expanded text is sent with the prompt while the chat echo stays compact. Queued messages retain the expansion and any media until delivery.
- **Log.** When any ref expands, the server emits a `system_notice` summarizing the per-ref outcome (expanded / truncated / refused / deferred), which `send` seq-stamps into `events.jsonl` - visible + reviewable per the four-question test, like attachments.

Smoke: `npm run smoke:context-refs` (`scripts/smoke/context-refs.ts`) - unit-tests the parser and exercises the real expander against this checkout (real `@file:package.json`, `@diff`, `@git:2`, plus path-traversal refusal and oversized-file truncation). No WS, no server boot.

---

## Theme + shader system

`client/src/themes/`. Classic themes: 42 named palettes (one `definitions/<id>.ts` file each), plus the `provider-auto` sentinel. Phosphor palettes are registered beside them. The shipped default is Phosphor Electric Blue (`phosphor:arco:electric`).

### Theme structure

Each theme is a TypeScript file under `definitions/<id>.ts` that exports a `Theme` object:

```ts
{
  id: string;
  name: string;
  tokens: {
    'color-bg': string,
    'color-fg': string,
    'color-fg-muted': string,
    'color-accent-primary': string,
    'color-accent-secondary': string,
    'color-warning': string,
    'color-error': string,
    'color-border-hairline': string,
    // ...30+ role-based vars
  };
  density: { spacing-unit, border-width, radius-* };
  fonts: { display, body, code, googleFontsUrl? };
  animations: { scan?: bool, pulseHalo?: bool, flicker?: bool };
  shaderPreset: ShaderPreset;        // 'matrix-rain', 'cherenkov', 'sonar', etc., or 'none'
  borderRenderer: 'css' | 'rough';
  terminal?: {                       // optional exact xterm Core + ANSI palette
    background, foreground, cursor, cursorAccent,
    selectionBackground, selectionForeground,
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack, brightRed, brightGreen, brightYellow,
    brightBlue, brightMagenta, brightCyan, brightWhite
  };
  background?: { image: string; scrim?: number };   // opt-in fixed background image (arco-default) - painted on document.body under a --color-bg scrim
}
```

**Never hard-code hex literals in components.** Always reference `var(--color-...)`.

### Apply

`client/src/themes/apply.ts` - idempotent. Signature: `applyTheme(theme, fontPackOverrideId?, frostedOverride?, frostedOpacity?, brightness?)`. Mutates CSS vars on `:root`, sets `data-theme` attribute on `<html>`, lazy-loads any required Google Fonts (one-shot per session, theme link tagged `theme-font-<id>` and pack link tagged `font-pack-<id>` so they coexist), fires `arco:theme-changed` custom event. The `fontPackOverrideId` argument substitutes `--font-display` / `--font-body` / `--font-code` with the curated pack's stacks before applying.

Two display tweaks post-process the color tokens before they hit `:root`:
- **`frostedOpacity`** - panel-surface alpha for frosted glass (via `withAlpha`); see the frosted-glass section below.
- **`brightness`** (`{ bg, text }`) - two independent signed shifts (`settings.bgBrightness` / `settings.textBrightness`, -30...+30, 0 = stock). The caller routes `color-bg*` tokens through `bg` and everything else (text, accents, borders, status, shadows) through `text`, but they use **different colour models on purpose**: `bg` shifts **HSL lightness** (`liftLightness`) - the intuitive "how light is this surface" dimmer for near-black panels; `text` shifts **HSV value** (`shiftValue`) - brightens a coloured ink toward its most *vivid* form while keeping hue **and** saturation, so it never washes out to white (white needs saturation 0, which this leaves alone). Both clamp to [0,100], preserve alpha, and short-circuit at 0 (byte-identical to stock). Clamped server-side to -30...30. `setBgBrightness` / `setTextBrightness` (+ `previewBg/TextBrightness`) share one `commitBrightness` helper with the frosted-opacity optimistic-apply + persist + live-drag shape.
- **Fixed background image** - when `theme.background` is set, `applyTheme` paints `linear-gradient(scrim, scrim), url(image)` (cover/fixed) onto `document.body` via `root.dataset.bgImage`, and resets it to the flat `--color-bg` on themes without one. Only `arco-default` uses it today (`/backgrounds/odytty-dark-waves.webp`, scrim 0.8).

**Crisp text** is deliberately *not* an `applyTheme` param - it's a root attribute, independent of theme tokens, so it survives theme swaps. `applyCrispText(on)` sets `data-crisp` on `<html>`; `global.css` keys a `text-shadow: none !important` kill-switch off it, neutralizing the phosphor text-glow that softens small text on glow-heavy themes (Matrix, Cicada, Oscilloscope...). The ARCO header wordmark (`.arco-wordmark` on the `SystemHeader` `<h1>`) is **exempted** so it always keeps its glow; structural box-shadow glow on borders/LEDs is untouched. Backed by `settings.crispText`; `setCrispText` in the store is optimistic + persists to `/api/settings`.

### Bootstrap

`client/src/themes/bootstrap.ts` - synchronous, runs before React mount. Reads `themeId` *and* `arco_font_pack_override` from localStorage, looks up the theme in `registry.ts`, applies tokens + override fonts directly to `:root`. This avoids the flash of default colors / fonts during initial paint.

### Registry

`client/src/themes/registry.ts` exports `THEME_REGISTRY: Record<ThemeId, Theme>` and `DEFAULT_THEME_ID = 'phosphor:arco:electric'`. Adding a theme requires updating this file.

### Font pack overrides

Native buttons and selects default to `var(--font-display)` in `global.css`;
inputs and textareas inherit the surrounding font, as do options and optgroups.
These `:where(...)` rules set only the family, with zero specificity, so explicit
component/code typography still wins. Native controls otherwise fall back to
browser fonts even though the body follows the selected theme/font pack.

`client/src/themes/fontPacks.ts` - registry of font stacks (display + body + code triples). Operator picks one in Settings to substitute typography on every theme without changing colors / shader. `setFontPackOverride(id | null)` in the store is optimistic + persists to `/api/settings` (sanitized server-side against `VALID_FONT_PACK_IDS`). 29 packs: the original 14 curated from fonts a theme already pulls - JetBrains/Space Mono/IBM Plex Mono uniform sets, Share Tech, Courier Prime, Cinzel+Lora, Cormorant+Plex, EB Garamond+Lora, Fraunces+Lora, Inter+JetBrains, Inter Tight, Syncopate+Inter, Space Grotesk+JetBrains, Cinzel+JetBrains - plus two **Legibility packs** blocks (2026-06-16) chosen for small-size clarity, which deliberately introduce typefaces no theme uses (loaded on demand): Atkinson Hyperlegible+JetBrains, Lexend+JetBrains, IBM Plex Sans+Mono, Source Sans 3+Source Code, Public Sans+JetBrains, Inter+Source Code, a large-x-height grotesque set (Hanken Grotesk, Onest, Figtree, Geist, Readex Pro - each + JetBrains Mono), and monospace-everywhere packs (Geist Mono, Martian Mono, Victor Mono uniform; Geist + Geist Mono split). New packs must be registered in both `fontPacks.ts` and `VALID_FONT_PACK_IDS` (shared/protocol/themes.ts).

### Shaders

The following legacy shader rules concern Classic. Phosphor uses its own
single-pass, dithered ambient renderer plus static CSS glass/raster and text
emission, gated by family. It never stacks with Classic Three.js. See
Lifecycle and accessibility behavior is implemented by the theme components.

**Classic:** `client/src/themes/shaders/` - 29 fragment shaders (`.frag.glsl` files imported as strings; plus a shared `util.ts` of GLSL helpers). Themes reference one via `shaderPreset: 'cherenkov'` etc. `ThemedBackgroundShader.tsx` lazy-loads `ThemedBackgroundShaderImpl.tsx`, which renders the active shader to a fullscreen canvas behind the UI. Canvas opacity is `opacityForPreset(preset)` - the 0.32 default with per-preset overrides (`PRESET_OPACITY`, e.g. `matrix-rain` at 0.6). The bloom-overlay companion canvas (a second WebGL pipeline that ran the same shader through a CSS blur + screen-blend) was removed because its full-screen compositor read-back was the dominant per-frame cost, while the visual change was haze rather than identity. Per-element glow on text/borders/LEDs is pure CSS `text-shadow` / `box-shadow` and continues to work as before.

**Classic shader rule (2026-04-27):** background shaders avoid soft-glow / radial-gradient / breathing-blob layers. 8-bit alpha compositing produces visible posterization rings on smooth low-amplitude gradients against near-black. Use structural elements only - particles, streaks, grids, dots, vein lines, scanlines, hard-edged cells. Vignettes / atmospheric noise washes / orb halos were stripped from every dark-mood shader in the 2026-04-27 pass.

CSS animations are gated by data attributes set in apply: `data-anim-scan` / `data-anim-pulse-halo` / `data-anim-flicker`. Each theme opts in.

### Theme switching

Switching palettes removes optional tokens supplied only by the previous theme, including classic link colors. Independent preferences remain unchanged.

`store.setThemeId(id)` is optimistic: applies locally first, then PATCHes `/api/settings`. On failure, reverts.

`store.setFontPackOverride(id | null)` follows the same pattern; passing `null` clears the override.

### Available themes

The picker separates **Arco Classic** (the existing 43 selections including
provider-auto) from **Arco Phosphor** (68 namespaced Phosphor palettes).
Phosphor shares one paint-only CRT treatment, with category/search selection,
independent effects and glow-softness controls, and existing font/brightness/
crisp/frost preferences. No workbench layout or content is rearranged. See
Theme switching and display preferences are implemented by `client/src/themes/` and the Settings appearance controls.

The 42 named theme IDs are: abyssal, amber-crt, arch, arrakis, aurora, bloodmoon, blueprint, braun, cassette-futurism, cherenkov, cicada, concrete, copper, cute, dark-academia, dsky, everforest, forest, frutiger-aero, holographic, infrared, kintsugi, lavender, matrix, midnight-tokyo, nebula, night-city, noir, ocean, arco-default, arco-jungle, oscilloscope, red-planet, seismograph, sentinel, solar-paper, sonar, stealth, tarkovsky, ume, unfinished-works, voyager. (`registry.ts` is the live source; it also wires the dynamic `provider-auto` sentinel separately from these named themes.) Red Planet and Everforest provide optional exact xterm Core + ANSI palettes; other themes retain xterm's default ANSI colors while inheriting the app background, foreground, and cursor.

---

## Performance

### Virtualization

`ChatPanel.tsx` uses TanStack `useVirtualizer` to only render visible rows. Resize observer on the inner wrapper auto-scrolls when content grows. Scroll handler uses `pinnedToBottom` ref to avoid per-render effect fires.

### Memoization

- `displayMessages` - gated on `job.sessionChat` and `job.messages` only.
- `visibleRows` / `priorMessageCount` / `handoffCount` - separate memo so the seed-scan doesn't re-run on every message append.
- Module-level streaming state in `ws/streamState.ts` - survives React re-renders within a tab (no per-render Map allocation).
- Empty-attachments singleton (`EMPTY_ATTS = []`) - TerminalInput doesn't re-render when no files are staged.

### Re-render gating

- `TabBar` doesn't remount on per-job state changes; React diffs the `job` prop.
- RightPanel tabs are simple state switches; the active panel re-renders only when its own data changes.
- localStorage writes are debounced to 1 Hz max so worker_activity polls don't thrash.

---

## Right panel tabs

The GitHub Code view decodes README and file contents as UTF-8. Tree, README and file reads are cancelled and ignored after selection changes. Relative document links separate decoded repository paths from URL fragments; opening the file scrolls to its section.

In AGENT > ACTIVITY, each tool name takes the width of its text up to 45% of the row. Longer names and statuses wrap. The command and output share the remaining space with the timestamp.

In CONFIG, the codebase memory index draft resets when the member changes. Expanded review rows load their report when completion arrives and clear a previous read error on success.

| Tab | Component | Data source |
|---|---|---|
| FILES | `FileExplorer` + a `LIVE` sub-tab (`LiveChangesPanel`, live working-tree subscription via `liveChangesStore`) + a `CHANGES` sub-tab (`ChangesPanel`, A3 whole-tree diff) + a `SOURCE` sub-tab (`WorkingChangesPanel`, I1 per-file grouped changes) + a `REMOTE` sub-tab (`CompareRemotePanel`, I2 local↔upstream ahead/behind + fetch); `BlastRadiusTab` sub-tab when codebase memory attached | `GET /api/files?path=` lazy on expand; `GET /api/workflows/diff` for CHANGES; `GET /api/git/diff` for SOURCE; `GET /api/git/compare` + `POST /api/git/fetch` for REMOTE; `job.config.codebaseMemory` for the BLAST RADIUS nav |
| ACTIVITY | embedded in `RightPanel` | `job.activity` + `job.primaryBackgroundJobs` + `job.turnTokenUsage` ( sticky session-total header + per-turn rows above the live event feed; capped at TURN_TOKEN_USAGE_CAP=200; CLI/Codex render tools as " - " since they don't expose tool_result bytes) + `job.ultracodeFleet` (Ultracode `FleetSection` renders atop the feed when `total > 0` - `⚡ FLEET done/total · N running` + per-agent rows with `lastTool` badges) |
| GENESIS | `GenesisTab` (Creative-mode integration) | `job.genesisSeed` / `genesisReadiness` / `genesisNextPrompt` / `genesisAssist` / `genesisScaffold`. Visible for a from-nothing genesis workflow still in its scratch ideation dir (`/.arco/genesis/`), for **any** real-cwd workflow (to arm Creative mode, `genesis_creative_arm`), and while Creative mode is armed (`genesisCreativeArmed`). Only the scratch case auto-opens it. Seed editor debounces `genesis_seed_update`; field-assist buttons send `genesis_assist_request` and apply proposals through the same seed update path. Working-name assist renders multiple candidate cards and persists shortlist/reject/use history on `genesisSeed.nameWorkbench`. CREATE & SCAFFOLD (operator-confirmed) sends `genesis_scaffold`. GitHub visibility is shown inline (private default, public optional). A fresh genesis workflow with no explicit tab pick defaults to this tab. |
| REVIEW | `ReviewTab` | `job.reviews` + `GET /api/workflows/artifact` for body |
| RESEARCH | `ResearchTab` | `job.research` + `GET /api/workflows/artifact` for the cited report body |
| HANDOFFS | `HandoffsTab` | `job.handoffs` + `GET /api/workflows/handoff` for body |
| PLAN | `PlanTab` (in `RightPanel/`) | `job.plan` + `GET /api/plans` (list with attachments) + `GET /api/plans/body` |
| BAKE-OFF | `BakeoffTab` (in `RightPanel/`) | `bakeoffsByWorkflow[job.id]` via `bakeoff_list` / `bakeoff_state`; candidate patches via `GET /api/git/bakeoffs/diff` |
| KNOWLEDGE | `KnowledgeTab` (+ `KnowledgeWizard`) | per-cwd operator-owned knowledge base; CRUD over `GET/POST/PATCH/DELETE /api/knowledge` |
| TASKS | `TasksPanel` | `job.taskChildren` (only visible when the workflow has Native Task fan-out) |
| LEDGER | `LedgerTab` | cwd-scoped durable project task ledger; mirrors the server's `task_ledger_snapshot` |
| HISTORY | `HistoryTab` | `job.historyEvents` (narrative events derived from the WS stream) |
| USAGE | `UsageTab` | `GET /api/usage-stats?path=<cwd>` (per-provider/per-day token + cache-ratio trends) |
| PREVIEW | `PreviewTab` | `job.preview` + `job.previewHistory` |
| CONFIG | `ConfigTab` (with `CodebaseMemorySection` + `McpRegistrySection` mounted at the end) | `job.config` (incl. `autoHandoff`, `codexTransport`, `codebaseMemory`), `cliChanges`, `settings.codex.appserverWarningSeen` |
| GITHUB | `GitHubPanel` | `GET /api/github/*` proxied via `gh` CLI. Failed or invalid detail reads show an error; return to the list and reopen the item to retry. |

**BAKE-OFF tab.** The form owns a 2-5-row array of shared `RunAsPicker`
selections and sends one `bakeoff_start`. Attempt workflows arrive as normal
jobs, but `workflow_created.backgroundCreated` prevents a batch from changing
the active tab for every leg. `BakeoffTab` can open a leg, fetch its unified
patch into the shared `DiffView`, explicitly promote it, or clean selected
worktrees. `appStore.bakeoffsByWorkflow` is a server-rehydrated projection;
durable truth remains the out-of-repo manifest.

**New cluster members.** A `workflow_created` with `clusterMemberPending` sets
`JobState.pendingClusterMember`: `standaloneTabJobs` (TabBar) and `openWork`
(Home) leave the job out and `createJob` keeps the current focus, until
`setClusterState` lists the member (the flag is cleared) or a `cluster_*` error
calls `releasePendingClusterMembers`. The flag is not kept across a reload.

**FILES tab - worktree picker (Workbench I / `WorktreeInfo`).** `useWorktreeSelection` + `WorktreePicker` (shared by `FilesTabBody` + `ClusterFilesTabBody`) resolve which git worktree a worker is editing - AUTO = the worker's active-task worktree from the store `taskLedger` (in_progress preferred; cluster keys by `baseCwd::boardKey`), plus enumerated linked worktrees via `GET /api/git/worktrees` (4s poll). The resolved `effectiveCwd` (`selectedWorktree || autoWorktreePath || baseCwd`) is passed to `LiveChangesPanel` / `ChangesPanel` / `WorkingChangesPanel` / `CompareRemotePanel` (was always `cwd`). The header picker shows when >1 worktree or an auto target exists; main is labelled "tab root" / "cluster root".

**FILES tab - CHANGES sub-tab + the diff renderer (Workbench Expansion A3).** `client/src/components/diff/DiffView.tsx` is a **source-agnostic** unified-diff renderer (`react-diff-view`, themed to CSS vars via `diff-view.css`, unified/split toggle, collapsible per-file): it takes a `patch` string (or pre-parsed `files`) and nothing else - it never imports the endpoint or any "source" concept, so A4 revert, A6/A7 file-edit diffs, D5 inline comments, and all of Part I (Git/GitHub workbench) reuse it unchanged. All data-fetching/source selection lives outside it: `ChangesPanel` (client) calls `GET /api/workflows/diff?wfid&path&from&to`, and `server/src/gitDiff.ts` (via `server/src/http/diffRoutes.ts`) runs the right `git diff` (two shadow `refs/arco/*` refs, or working-tree vs HEAD). The CHANGES sub-tab shows working-tree-vs-HEAD; `GitDialog` shows the same working-tree diff (collapsible) before the commit prompt. The endpoint always answers 200 with `{ patch, isRepo, from, to, missingRef? }` - non-git dirs / missing refs degrade gracefully, never 500.

**FILES tab - SOURCE sub-tab (Workbench Expansion I1).** `client/src/components/diff/WorkingChangesPanel.tsx` is a Source-Control-style file list beside the A3 `CHANGES` tab. It calls `GET /api/git/diff?wfid&path` (no `file`) to list the working tree's changed files grouped **staged / unstaged / untracked**, then on click calls `GET /api/git/diff?wfid&path&file&staged` for that one file's diff and renders it in the **same** source-agnostic `DiffView` (its interface is untouched - still just a `patch` string). Untracked files render as an all-added new-file diff; binary/oversized files show a hint (`binary:true`). Server logic is `server/src/gitWorking.ts` (`getWorkingChanges` parses `git status --porcelain=v2 -z`; `getFileDiff` runs `git diff [--cached] -- <path>` or `git diff --no-index` for untracked) via `server/src/http/gitDiffRoutes.ts`. See `docs/GIT_WORKBENCH.md` for the Part I workbench detail.

**FILES tab - REMOTE sub-tab (Workbench Expansion I2).** `client/src/components/diff/CompareRemotePanel.tsx` sits beside the SOURCE tab and compares the cwd's current branch against its upstream. It calls `GET /api/git/compare?wfid&path` for the **↑N to push / ↓M to pull** summary with an expandable commit list each direction (plus a per-direction diffstat), and `GET /api/git/compare/diff?wfid&direction` for the per-direction patch rendered in the **same** A3 `DiffView` (interface untouched). A **FETCH** button POSTs `/api/git/fetch` (remote-tracking refs only - never merges/moves HEAD) then re-reads the comparison. Non-fatal states (no upstream, detached HEAD, in sync, non-git) each render a plain explanation. Server logic is `server/src/gitWorking.ts` (`getUpstreamComparison`, `getComparisonDiff`, `fetchRemote`) via `server/src/http/gitCompareRoutes.ts`. Read-only except the fetch; the mutating push/pull lands in I3. See `docs/GIT_WORKBENCH.md`.

**FILES tab - Blast Radius sub-tab (Codebase-memory integration).** When `job.config.codebaseMemory?.attached === true`, a `FILES | BLAST RADIUS` sub-tab nav appears at the top of the FILES body (rendered by `FilesTabBody` in `RightPanel/FilesTab.tsx`). `BlastRadiusTab` (`client/src/components/RightPanel/BlastRadiusTab.tsx`) shows the index status. It does not display tool output: the model calls `detect_changes` through the attached MCP server, which Claude CLI and Codex Agent launches receive in their MCP configuration. Without attached memory it shows "Attach codebase memory in CONFIG to enable Blast Radius."

**CONFIG tab - `INDEXES & MEMORY` section (Codebase-memory integration).** `CodebaseMemorySection` (`client/src/components/RightPanel/CodebaseMemorySection.tsx`) is mounted at the bottom of `ConfigTab` for every provider (Claude / Codex / etc.) since the MCP is provider-agnostic. Operator toggles attach, types an index path (default = cwd), clicks "Re-index now." The Re-index button POSTs `/api/workflows/:wfId/codebase-memory/reindex` - on 503 (`binary_not_installed`) the existing top-right `NotificationToasts` surface gets a push pointing at `docs/OPERATIONS.md`. The attach toggle dispatches `attach_codebase_memory` / `detach_codebase_memory`; the server's `codebase_memory_state` push mirrors onto `job.config.codebaseMemory` via the `setCodebaseMemoryState` store action.

CONFIG carries a red dot when `cliChanges.length > 0`. The PLAN tab supports attach/detach (`plan_attach` / `plan_detach` WS), inline create/edit (REST `POST` / `PATCH`), mark-complete + reopen + hard-delete (REST `PATCH { completedAt }` / `DELETE`). The shared chooser lists open plans first and keeps finished plans under Show finished. Each row shows age, task count, preview, attachment, and active-use information. The list scrolls within half the window height. One list request supplies task counts; bodies load only on PREVIEW. Switching window focus does not reload it. The plan detail shows active and past workflow attachments.

`PlanBodyRenderer` renders the body as preformatted markdown but parses `- [ ]` / `- [x]` lines into clickable checkboxes. Click -> optimistic body update + `PATCH /api/plans { body }` to persist; the server's plan_attached re-broadcast confirms the change. The body fetch only clears the visible body when `plan.id` changes (operator switched plans); on a same-plan refetch (after the agent edited the file -> watcher reconcile -> `updatedAt` bumped) the prior body stays on screen until the new content lands, so the panel doesn't flicker through "loading..." on every agent edit. Tracked via a `lastPlanIdRef` ref.

**Plan-scoped review surfaces (PlanTab).** The Plan tab dispatches plan-scoped reviews via `ReviewDialog` (with `prefilledPlanRef + prefilledScopeLabel`). REVIEW and VERIFY are paired buttons at both plan and phase granularity - REVIEW defaults to `critique` mode (audit the plan itself), VERIFY defaults to `verify` mode with INCLUDE GIT DIFF pre-ticked (audit the claimed-done work against the changes). The dialog's MODE row stays editable for either, and `initialIncludeGitDiff` (a new prop on `ReviewDialog`) lets VERIFY buttons preset the toggle without changing the default for REVIEW buttons.

- `REVIEW PLAN` (top toolbar) -> `kind: 'plan-whole'`, `mode: 'critique'`.
- `VERIFY WORK` (top toolbar, next to REVIEW PLAN) -> `kind: 'plan-whole'`, `mode: 'verify'`, `initialIncludeGitDiff: true`.
- `▷ REVIEW PHASE PLAN` pill (under each `### Phase` heading) -> `kind: 'plan-phase'`, `heading: <H3 text>`, `mode: 'critique'`.
- `▷ VERIFY PHASE WORK` pill (next pill under the heading) -> same `plan-phase` ref but `mode: 'verify'`, `initialIncludeGitDiff: true`.
- `▷ SPAWN PHASE` pill (next pill) -> dispatches `spawn_from_here_request` with `initialDirection = planPhaseSpawnDirection(phaseBlock)`. Not a review; see `docs/PRIMITIVES.md-tab spawn surfaces`.
- `CUSTOM REVIEW` -> opens `PlanReviewPicker`; on confirm, dispatches `kind: 'plan-items'`, `itemIds: string[]` (`${phaseIdx}/${taskIdx}`), `mode: 'verify'`.

H3 heading rows render with the heading on its own line and the three pills stacked below it (REVIEW PHASE PLAN / VERIFY PHASE WORK / SPAWN PHASE) - three pills inline crowded the heading down to one character per line in narrow panels.

The `RightPanel` component threads an `onReview` prop into `PlanTab` so plan-scoped review requests share the same dispatcher as transcript reviews. The dialog renders a second `ReviewDialog` instance keyed to the `reviewPrefill` state, kept separate from the toolbox-button-triggered ReviewDialog. `reviewPrefill` carries `{ ref, label, initialIncludeGitDiff? }` so VERIFY buttons round-trip their git-diff hint into the dialog.

**HISTORY tab.** `HistoryTab` renders a vertical timeline of narrative events derived from the workflow's WS stream. The store builds `job.historyEvents` in `ws/handleServerMessage.ts` via `narrativeEventFromMessage` - a single helper that maps the small set of seq-stamped messages we surface (`user_message_echo`, `primary_complete`, `worker_tool_use[completed|failed]`, `task_started`, `task_status[done|error|cancelled]`, `handoff_artifact_ready`, `review_artifact_ready`, `operator_label`, `checkpoint_created` (-> `checkpoint` row), `leaf_move` (-> `fork` row, carrying `rewindTargetSeq`)) to a `HistoryEventEntry`. Dedup is by `seq` so a snapshot replay that re-emits a line we already received live doesn't double-render. `appendHistoryEvent` caps the buffer at 1000 entries; persistence keeps the last 500 across reloads (replay only resends events with `seq > clientLastSeq`, so a quiet workflow would otherwise come up with an empty timeline).

The tab itself runs these operator actions, and LOAD EARLIER HISTORY at the end of the list pages in older events from the server:

- **LABEL THIS** - inline composer + button. Dispatches `create_label_request` via `wsSendRaw`. Server validates (≤ 200 chars, `targetEventSeq` ≤ head) and broadcasts `operator_label`, which lands back in `historyEvents` like any other event.
- **REVIEW FROM HERE** - opens `ReviewDialog` with `prefilledSinceEventRef`. The locked-scope rendering shows a label like `FROM 07:39:02 - research checkpoint` (or the bare event tag when the anchor isn't a label). Dispatches `review_request` via `wsSendRaw`.
- **SPAWN FROM HERE** - opens the existing `SpawnDialog`; on confirm, dispatches `spawn_from_here_request` via `wsSendRaw` with `cutoffEventSeq` baked in.
- **PURGE CONVERSATION** - opens a confirmation, then deletes the conversation's whole stored tree through `DELETE /api/workflows/:wfid` (see [PERSISTENCE.md](PERSISTENCE.md)); shown when the tab has a working directory, and on a phone it is a `...` action.
- **REWIND CONVERSATION** (see [CHECKPOINTS.md](CHECKPOINTS.md)) - two-click inline confirm (`rewindConfirm` state, no modal; reversible - undo-the-undo is just another rewind). Dispatches `revert_to_point_request { targetSeq }` via `wsSendRaw`, moving the live head back to the selected point and keeping the current branch as a returnable fork. Works for Claude Native; for other providers and the Claude CLI the button stays visible, disabled, with the reason beside it (`rewindUnavailableReason`); also disabled while `job.busy`. The resulting `leaf_move` lands as a `fork`-category `HistoryEventEntry` (carrying `rewindTargetSeq`), surfaced under the new REWINDS filter preset.

The filter strip (`FILTERS`, persisted per workflow under `arco.historyFilter.byWorkflow`) presets are: ALL · TURNS ONLY · TOOL CALLS · LABELS · HANDOFFS · REVIEWS · CHECKPOINTS (`checkpoint`) · REWINDS (`fork`).

Selection state is local to `HistoryTab`. When the selected event has a `chatMessageId` (today: `user_message_echo` via `clientMessageId` and `primary_complete` via the streamRef-captured passthrough id), `HistoryTab` calls `store.flashChatMessage(jobId, messageId)`. `ChatPanel` subscribes to the top-level `flashTarget` state, finds the matching row in `visibleRows`, calls `virtualizer.scrollToIndex(idx, { align: 'center' })`, and applies a 2 s outline to the row wrapper. Filter-strip selection persists per workflow under `arco.historyFilter.byWorkflow`.

**Label rows** carry `anchorSeq` (the event the operator pinned to) and `pinnedAt` (wall-clock when the label was created). The store's `appendHistoryEvent` sorts entries by `anchorSeq ?? seq` with a tie-break that places labels after their anchor, so a label slots in beside the row it points to instead of at the bottom by its own (high) seq. The label's `at` is resolved from the anchor row's timestamp at append time; the timeline row renders a `(pinned HH:MM:SS)` sub-line when `pinnedAt !== at` so both timestamps are visible.

**Review rows** carry `reviewArtifactName` when the artifact was written (failed reviews don't). Clicking a `REVIEW <verdict>` row opens `FileViewerModal` with `path = <cwd>/.arco/workflows/<wfid>/artifacts/<artifactName>` and `fallback={cwd, workflowId}` (the artifact-dir retry handles edge cases where the literal path 404s).

**Chat-row injection.** `ws/handleServerMessage.ts` injects two system rows into chat for each review (mirroring the existing Handoff pattern): `[REVIEW] Running review (...)...` on `review_started` and `[REVIEW <verdict>] <artifactName>` (or `[REVIEW] Failed - ...`) on `review_artifact_ready`. Without this, the dialog would close silently and the verdict only appeared in the REVIEW + HISTORY tabs - easy to miss.

---

## Dialogs

Rendered Markdown and plain-text file viewers default to their reading column plus padding, clamped to the window, and keep most of its height. RAW, code, overflowing tables, images and other media retain the larger viewer size. Saved dimensions for the dialog kind take priority. Reset size returns to the current view's natural default; Maximize and Restore retain the previous dimensions. File and folder pickers keep their larger share of the window.

The diagonal grip in the bottom-right corner resizes every work-surface dialog by dragging. Focus the grip and use arrow keys, or Shift with arrow keys for larger steps. Home and Reset size restore the default. The grip's tooltip reads "Drag to resize" with keyboard instructions.

- **`DialogShell`** (`components/DialogShell.tsx`) - the shared layout for operator dialogs opened from the composer and the top bar. Portals into `document.body` so no composer or chat ancestor can clip or cover it; renders the opaque dialog surface, a header with the title and a close button (x), a scrolling body, an optional status line (result or error) that stays visible, and actions at the bottom right with space beside them for the resize grip. Escape and the header close button dismiss it; backdrop clicks close only when `closeOnBackdrop` is set. Used by TIDY, CATCH ME UP, BRIEF, FORWARD, SEND TRANSCRIPT and the composer's GIT, SPAWN, HANDOFF (ROTATE SESSION), REVIEW, PLAN, DOCS, TUNE UP, DEEP RESEARCH and SKILL editor dialogs, so all of them share the header close button, status line and bottom-right actions. `bodyRef` and `onBodyScroll` let a dialog (GIT) remember its scroll position. Dialogs that use `WorkSurfaceControls` (`components/workSurface/WorkSurfaceControls.tsx`) open at a size suited to their kind (`pickerSurfaceSize`, `contentSurfaceSize`, `formSurfaceSize`, or `confirmationSurfaceSize`), offer Maximize / Restore, Reset size and a bottom-right diagonal resize grip (drag or arrow keys; Home resets), and remember width, height and maximized state in this browser under `arco.dialog-size.<kind>` (a stable kind key only; no project names or paths).
- **`PlanComposerDialog`** - opens from PLAN button in the composer. Two paths, both inject the same synthesize-from-context prompt: "Draft -> I'll review" arms `pendingPlanCapture: 'review'` (banner offers SAVE & ATTACH / DISCARD on the next primary_complete); "Draft & auto-save" arms `'autosave'` (banner self-fires the save and clears). Cluster member review drafts and detected plan-shaped replies show the same banner in the member pane, with ATTACH TO CLUSTER in place of SAVE & ATTACH; nothing attaches without that click. A cluster member's auto-save request is turned into a review draft, so it shows the same banner. Title is extracted from the captured body via `# Heading` -> first non-empty line -> `Plan from <date>` fallback.
- **`PlanCandidateBanner`** (between chat and composer) - renders only when `job.planCandidate` is set. Captures from the latest finalized assistant message in `job.messages` at `primary_complete` time. `turn_cancelled` clears `pendingPlanCapture` so a stale flag doesn't capture an unrelated later reply.
- **`ReviewDialog`** - opens from REVIEW button. Picks reviewer (provider/model/effort, including `llamacpp`), scope (`last-turn` / `last-n` / `current-session` / `full` / `git-diff`), include-git-diff. Sends `review_request`. **Plan-scoped variant:** when `prefilledPlanRef + prefilledScopeLabel` props are set (from `PlanTab`), the SCOPE row collapses to a locked label ("PLAN: ...") and a MODE row (VERIFY / CRITIQUE) appears. **Since-event variant:** when `prefilledSinceEventRef` is set (from `HistoryTab`), the SCOPE row collapses to a locked `FROM hh:mm:ss - <label>` chip and the plan-mode picker is hidden. The Claude model row reads the live polled `claudeNativeCatalog` when present (with display names + per-model effort gating), falling back to the static `CLAUDE_MODELS` aliases when no Native auth has fetched a catalog yet - same pattern as `WorkflowCreator`. A useEffect clamps the model state to a value in the current pill set (catches the dialog opening before catalog arrives, then reconciling once it lands). VERIFY WORK / VERIFY PHASE WORK pass `initialIncludeGitDiff: true` so the toggle pre-ticks; default-undefined leaves it off for plain reviews.
- **`PlanReviewPicker`** - tree-with-checkboxes modal opened by `CUSTOM REVIEW` in the Plan tab. Tri-state per-section checkboxes, SELECT ALL / ALL CHECKED / CLEAR shortcuts. Mirrors the server's task-detection rules (CHECKBOX_TASK_RE, NUMBERED_TASK_RE, H2 reset) so what the picker shows is exactly what the reviewer will receive. Returns `${phaseIdx}/${taskIdx}` IDs to the parent.
- **`HandoffDialog`** - opens from HANDOFF button. Picks mode (`quick` / `original-worker` / `fresh-summarizer`), optional writer effort and newPrimary swap. Sends `handoff_request`.
- **`SpawnDialog`** - opens from SPAWN button. Pre-fills parent config, lets operator override + add a `new direction:` prompt. Sends `spawn_from_here_request`. New tab auto-activates on completion.
- **`DocsUpdateDialog`** - opens from `✎ DOCS` composer button. Sends a structured prompt to update repo markdown docs (README / DEVLOG / AGENTS.md / `docs/**/*.md`). Hard-coded constraint: agent must not modify anything under `.arco/plans/`. Optional operator note. Embeds `RunAsPicker`; routes via `onConfirm` (in-tab) or `onSpawn` (new tab) based on the picker selection.
- **`GitOtherWork`** (`components/GitOtherWork.tsx`) - collapsed "Other work" section inside `GitDialog`; reads `GET /api/git/other-work` when first opened and lists other worktrees and branches (tab match by workflow cwd or assigned task worktree, ahead/behind, uncommitted count, open PR). Read-only; VIEW CHANGES calls `requestWorktreeView` (`utils/worktreeNavigation.ts`), which opens the FILES CHANGES view and selects that worktree in `useWorktreeSelection`. The open/closed state is controlled by `GitDialog` so it survives the close that VIEW CHANGES triggers.
- **`GitDialog`** - opens from `⎇ GIT` composer button. Live git status (current branch, ahead/behind, dirty count) fetched on open via `GET /api/git/status`. Branch dropdown + inline `+ NEW BRANCH` form (server-side dirty-tree refusal on switch via `POST /api/git/checkout`). Action picker (commit / commit-push / commit-push-pr); PR auto-disabled with no GitHub remote; smart default `inferDefaultAction(status)`. Protected-branch warnings via `/^(main|master|release\/.*|prod|production)$/i`. Per-repo localStorage prefs at `arco.gitDialog.prefs.${cwd}`. Closing without sending (including through VIEW CHANGES) keeps the dialog's state in `utils/gitDialogMemory.ts` (in memory, per workflow: run-as choice, SHOW OTHER WORK, scroll position, branch, new-branch form, action, commit subject and scope notes), restored on the next open in that tab until a request is sent or the tab closes. Builds a structured prompt with branch context, action steps, pause-and-ask rules, expected deliverables. Embeds `RunAsPicker` for in-tab vs new-tab routing.
- **`RunAsPicker`** - shared provider/model/effort picker used by `GitDialog` and `DocsUpdateDialog`. Compares its selection against the parent's current primary; if matched, dialog dispatches in-tab via `onConfirm(prompt)`; if changed, dialog calls `onSpawn(spawnConfigFromRunAs(parentConfig, runAs, suffix), prompt, false)`. The `spawnConfigFromRunAs` helper inherits the parent config but overrides primary fields, suffixes the workflow name, and clears `resumeSessionId/resumeWorkflowId` so the new tab is fresh. Reset arrow snaps back to the current primary. ReviewDialog and SpawnDialog have their own embedded pickers and could adopt this shared component to dedupe ~80 LOC each.
- **`LlamacppCatalogEditor`** - embedded in `SettingsPanel` when llama.cpp is enabled. Wholesale-replace pattern (fetch full catalog, edit in-place, POST entire new catalog) - same as `models.md` editor. Exposes per-row alias / ggufPath / mmprojPath / ctxSize / ngl / capability flags. Per-row Load / Unload buttons hit the lifecycle manager (`POST /api/llamacpp-load`, `POST /api/llamacpp-unload`); "Load now" pre-warms the binary so the next workflow turn doesn't pay the 20-30s cold-start. Preserves `chatTemplate` and `extraArgs` across edits even though the form doesn't expose them.
- **`FileViewerModal`** - opens from clicking a file path in a tool-call pill or the file explorer. Portaled to `document.body` via `createPortal` so `position: fixed` escapes the chat virtualizer's transformed ancestor. Hosts the A6 editor (`editor/CodeEditor.tsx`, a CodeMirror 6 wrapper) under EDIT/LOCK + SAVE, and - when opened with an `editContext.workflowId` - the **A7 AI-edit affordance** (below). Filenames in replies open it too: inline code, links, headings, images and a filename alone on a line always link; a filename inside a sentence links only when it matches a file the agent wrote or one in the workflow's artifacts folder (`utils/chatFileLinks.ts`). Relative names are sent as written and the server (`GET /api/file-content`) resolves them against the project folder, then the artifacts folder, and returns `resolvedPath`; the viewer header shows that path, and a missing file is reported as `File not found: <name>`. Windows drive and UNC paths are used as given. SAVE acknowledges the submitted text; newer edits remain visible and unsaved. Text and image replacements are staged before publication, so a failed replacement leaves the saved file intact.
- **`editor/AiEditAffordance.tsx`** (Workbench Expansion) - AI-collaborative document editing, mounted as an overlay inside `FileViewerModal`'s edit body (kept OUT of `FileViewerModal` per the spec's file-size note). On a non-empty editor selection (or **SELECT ALL** for a whole-doc edit), **✦ ASK AI** opens an instruction box + the **reused `RunAsPicker`**; **PROPOSE EDIT** fires `doc_edit_request` (in-tab only - the proposal must round-trip to THIS buffer). The `doc_edit_proposed` event lands in the standalone **`docEditStore`** (`stores/docEditStore.ts`, kept out of appStore like recallStore/terminalStore; `useWebSocket` registers a module-level sender so the deep-nested modal needn't thread the callback through every call site). The proposal previews as an A3 **`DiffView`** (`selectionBefore` vs `replacement`, built into a unified diff via `diff`'s `createTwoFilesPatch`). **ACCEPT** calls `CodeEditor`'s imperative `spliceSelection(from, to, replacement)` to splice into `[from,to)` of the **buffer only** - the existing **SAVE** is the one disk write, through the `resolveWithinCwd`-guarded `/api/files/write`. **REJECT** discards. The selection is surfaced by a new `CodeEditor` `onSelectionChange` prop; the splice/select-all/doc-length ops via a `forwardRef` `CodeEditorHandle`. Fence: the agent has no Write tool and never touches disk - operator approves twice (Accept into buffer, Save to disk). The editor keeps a stable request key while the server assigns its proposal id. Unsent requests and pending requests interrupted by disconnect become retryable errors.
- **`media/MediaModalHost.tsx`** (Workbench Expansion+) - the Media studio modal: the shared shell hosting the image , audio , and video  editors, all of which now exist. Mounted in `App.tsx` on the `appStore.mediaStudio.open` flag (companion state `{ open, path?, mode? }` + `setMediaStudio`). Two entry points: **standalone** (**MEDIA** in the header TOOLS menu + the `Open Media studio[...]` command-palette entries -> opens empty in a mode) and **contextual** (FileExplorer right-click -> opens with an on-disk path routed to the matching mode). Both go through **`media/launchers.ts`** - `openMediaStudio(mode?)`, `openMediaFile(path)`, and `classifyMediaExt(filename)` (image/audio/video by extension). **Image mode** mounts **`media/ImageEditor`** (a React wrapper around the vendored Odysseus raster editor at `client/src/vendor/odysseus-editor/`, bridging LOAD + SAVE to guarded endpoints). **Audio mode** renders **`media/AudioEditor`** (waveform + region select; see below) with the ffmpeg-backed clip/convert ops in **`AudioOpsPanel`**. **Video mode** renders **`media/VideoEditor`** (HTML5 `<video>` preview + scrub + in/out markers) with **`VideoOpsPanel`** for clip/convert/extract-audio. On-disk media (audio/video) streams through the guarded **`/api/media/raw`** Range route so the browser can seek; imported files use a browser object URL (revoked on unmount/replace), and on-disk images still load via the same `GET /api/file-content` fetch `FileViewerModal` uses. Honest-scope notes live in each component's header comment + the manual section. Shared op-posting helpers live in `media/postMediaOp.ts`; advanced/stems controls in `MediaAdvancedOps.tsx` / `MediaStemsControls.tsx` / `MediaSaveControls.tsx`.

Image paste adds a layer only while the image editor is open and visible. Returning to VIEW or closing Media studio releases its paste and keyboard shortcuts, so clipboard images attach to chat message boxes again. Closing retains the existing SAVE behavior; unsaved edits are discarded.

- **`media/AudioEditor/AudioEditor.tsx`** (Workbench Expansion) - the audio editor that replaces the bare `<audio>` for imported audio. Props `{ src; filename?; onRegionChange?(start, end) }` where `src` is the **same object URL** the host already owns (no second URL; the host still owns revocation). Built on **`wavesurfer.js`** (v7, **BSD-3-Clause**; client workspace only) - waveform + transport from core `WaveSurfer`, region select from its regions plugin (`wavesurfer.js/dist/plugins/regions.esm.js`). The `waveColor`/`progressColor`/`cursorColor` are resolved from the `--color-*` CSS vars at init (canvas can't read CSS vars live). Transport = play/pause + `mm:ss.mmm` time readout; click the waveform to seek. One region with draggable in/out handles + editable `IN`/`OUT` numeric fields that two-way-bind to it; every in/out change fires `onRegionChange` - the **clip seam H6 reads** (the host stashes the latest value in `audioRegionRef`). **React lifecycle:** the `WaveSurfer` instance is created in a `src`-keyed `useEffect` and `destroy`-ed in cleanup, with a `disposed` flag aborting late async handlers so StrictMode's double-mount can't leak an instance or double-init the container. Clip/convert (FFmpeg) is H6 - the editor records the selection but performs no edit yet.
- **`WorkerDetailModal`** - opens from clicking a `WorkerCard` chip in the right-pane Activity / Reviews / Handoffs tabs. Shows full output, tokens, status, errors. `WorkerCard` itself is a compact summary chip (model/effort/elapsed/verdict) that's rendered in those tabs.
- **`ArtifactModal`** - for inline artifacts (confirm / choice / image). Has a response composer that sends a `[artifact:<id>] <answer>` follow-up to the primary.
- **`AskUserQuestionNotice`** - inline reply form rendered by `ChatMessage` when it detects the `[ASK:claude-native:<questionId>]` sentinel a Native worker emits via `system_notice`. Renders a text input or option chips based on the `[ASK_OPTIONS:opt1 | opt2]` line; submits `ask_user_question_reply { workflowId, questionId, reply }` and the worker resolves the awaiting tool-result Promise.
- **`TaskCard`** - compact card rendered inline on the parent's `Task` tool_use chat row when `job.taskChildren[taskId]` exists. Shows status (`running` / `done` / `error` / `cancelled`), elapsed time, child workflow id, an optional BACKGROUND label for `run_in_background` children, and a `VIEW IN TAB` button to open the same child in the top tab strip. Closing that view hides it without stopping the child; `CANCEL` stops the task. Native injects a synthetic message at the tool_use position because Native has no JSONL; CLI tabs use the existing tool_use entry from `sessionChat`.
- **`TasksPanel`** - the TASKS right-panel tab. Reads `job.taskChildren` keyed by `taskId` and renders one row per child workflow with status glyph + colour, child wfid, description, and elapsed time. A `background` child shows a BACKGROUND label; STOP, CANCEL and closing the parent tab end it, while a new message leaves it running. Visible only when the map is non-empty (depth-1 cap; child workflows have no Task children of their own).
- **`AttachmentPill`** + **`TokenBadge`** - small inline chips. AttachmentPill (composer + chat) opens an uploaded file in `FileViewerModal`. TokenBadge shows per-worker `ctx / out` token counts. (Throttle state from `quota_status` renders in `WorkflowStatusChip`; the standalone `QuotaBadge` is gone.)
- **`TranscriptSendDialog`** (2026-05-11) - opens from the `-> TRANSCRIPT` composer button on any cluster member tab (gated on cluster membership + ≥1 peer). Lets the operator pick one or more recipient peers, an optional note, include switches (operator messages, agent replies, mail lines, shortened sent-mail copies) + scope (`Last turn` / `Last N turns` / `Full transcript`) and fires a single `operator_peer_send` WS message. Scope slicer walks back through `messages` by `role === 'user'` boundaries; `formatRow` strips `ctx-divider` rows, tool pills, and pure-metadata system pills (single-line `[TAG] short text` shape) but keeps substantive multi-line system content (inlined review bodies, AUTH detail with detail). 32 KB cap (matches server-side `OPERATOR_PEER_SEND_MAX_BYTES`); preview pane shows live byte count + warns at cap. Server bypasses budget + dedupe (operator intent is explicit) - see `PRIMITIVES.md transcript-send`.
- **`MailboxModal`** (2026-05-11, `client/src/components/ClusterRightPanel/MailboxModal.tsx`) - opens from the MAILBOX sub-tab row click. Lists pending peer messages addressed to the picked member, with a per-row EDIT button (an editable box; SAVE sends `PUT /api/clusters/:id/mailbox/:wfid/:msgId`, refused once the message is delivered) and a CANCEL button that hits `DELETE /api/clusters/:id/mailbox/:wfid/:msgId` to discard before the recipient drains. Server fires `notifyClusterStateForWorkflow` post-delete so the depth chip drops without a refetch. Delivered messages live in `events.jsonl` and aren't reachable here - modal only mutates the transient mailbox file layer. **** each pending message carries a `TASK` button (`onMakeTask`, mounted only when the cluster's `taskBoardMode !== 'none'`) promoting it to a board task. (`ClusterRightPanel` is now a **directory** - `index.tsx` is the panel; sub-tabs / modals split into sibling files: `MailboxModal.tsx`, `ClusterReviewsList.tsx`, `MemberRow.tsx`, `AddWorkerSection.tsx`, `ClusterHandoffsTab.tsx`, `EfficiencyControl.tsx`, `types.ts`.)
- **`ClusterReviewRow`** (2026-05-11, the `ClusterReviewRow` component in `client/src/components/ClusterRightPanel/ClusterReviewsList.tsx`, used by the `ClusterReviewsList` list) - replaces the old expand-only Reviews row. Status pill + reviewer header; CANCEL button on in-flight rows (wires `onCancelReview(workflowId, reviewId)`); click anywhere on the row to fetch the artifact body via `/api/workflows/artifact` and inline it. Refetches on every open + on the completion transition (`completedAt` keys the effect) so a streaming snapshot is replaced by the final body when the reviewer settles.

---

## Overlays

The comparison results header shows CANCEL while either drafting or synthesis is active and requests cancellation before dismissal. Once work finishes it shows CLOSE. The runtime banner keeps its clock advancing while a worker is busy and online so silence can reach the stuck threshold without another event.

These are full-screen gates that block UI when something critical is happening:

- **`SyncingOverlay`** - fires when WS is up but persisted jobs haven't received their snapshot.
- **`AuthOverlay`** - fires when no primary-capable provider is authed.
- **`ShutdownOverlay`** - fires on `shutdown` message until reconnect.
- **`DuplicateTabOverlay`** - fires when another Arco tab is already alive.
- **`DragOverlay`** - fires during file drag-over (composer attachment hint).

**Command palette (`CommandPalette.tsx`, Workbench Expansion A5).** A `Cmd/Ctrl+P` fuzzy palette mounted in `App.tsx` (the hotkey `preventDefault`s so it doesn't trigger the browser Print dialog; Esc closes, arrows/Enter navigate). Four live sources: (a) active-workflow transcript rows - activating one switches tab + calls the existing `flashChatMessage` which drives `ChatPanel`'s virtualizer `scrollToIndex`; (b) top-level files under cwd (`GET /api/files`); (c) open workflows/tabs; (d) commands (new tab / Settings / Manual / GitHub). Fuzzy matching is a hand-rolled subsequence scorer (no `fuse.js` dep). **Content search** is a separate server path: the palette can query `GET /api/search/content?wfid&q` -> `server/src/contentSearch.ts` `searchContent` (a reusable `rg --json` engine, decoupled from HTTP; Recall uses the same ripgrep matcher through a canonical-history stream; respects `SKIP_DIRS`, degrades to `{available:false}` when `rg` isn't on PATH); content hits follow the file browser private-path rules and open in `FileViewerModal`. (Deferred niceties: recursive file walk, line-anchored viewer scroll.)

**Compare primitive (`components/compare/`,).** A bounded fan-out-and-vote surface: now **SECOND OPINION**: the operator types a question (or selects chat messages) and picks N models (each a `{provider, model, effort}` via the shared `RunAsPicker`); each drafts, independently and read-only, the reply the operator could send to the worker, with recent turns by default when no messages are selected, optional read-only file access off by default, and a summary of the context. The operator votes, optionally SYNTHESIZEs, and **USE THIS REPLY** puts the draft in the worker's composer (nothing is sent). Per-model picks are tallied locally. State lives in the standalone **`stores/compareStore.ts`** (kept out of `appStore`, like `docEditStore`/`recallStore`), driving two globally-mounted App.tsx surfaces: **`CompareDialogHost`** (wraps `CompareDialog` - the prompt + per-leg `RunAsPicker` rows + a `blind` flag that hides leg identities until the vote) and **`CompareOverlay`** (the live run - **`CompareGrid`** of side-by-side answer panes cloned from `MemberPane`'s structure, plus **`CompareVote`** which reveals the winner and offers a synthesize step). Launched from the **SECOND OPINION** button in `TerminalInput` (wiring in `components/terminalInput/compare.ts`); `COMPARE_MIN_LEGS`/`COMPARE_MAX_LEGS` from `@arco/shared` bound the leg count. See `docs/PRIMITIVES.md` / `docs/PROTOCOL_PRIMITIVES.md`.
---

## Hooks

`client/src/hooks/`:

- `useWebSocket` - the persistent WS connection (covered above).
- `useTabSingleton` - BroadcastChannel coordination to prevent duplicate tabs.
- `useTension` - a single scalar in `[0, 1]` derived from app state (disconnect / failed-worker / busy load), used to drive ambient UI intensity; `useTensionDriver` is the App-level writer.
- `useCodexCatalog(accountRef?)` - resolves the per-account Codex catalog from `codexCatalogByAccount`, falling back to `codexCatalog` (entitlements differ per HOME/WORK profile).
- `useProjectTrust` - DD7 client over `GET/POST /api/project-trust`; backs the Settings PROJECT TRUST section, the per-tab CONFIG row, and the cluster header chip (trust is keyed by cwd, so one decision covers every tab on that repo).
- `useTemplates` - CRUD over `GET/POST/DELETE /api/templates` (`~/.arco/templates.json`); backs `TemplatePickerRow` in the single-tab creator.
- `useClusterPresets` - CRUD over `GET/POST/DELETE /api/cluster-presets` (`~/.arco/cluster-presets.json`); backs `ClusterPresetsRow`.
- `useClaudeNativeLogin` - the Claude Native sign-in flow for one owner (pending and exchanging states, credential binding).
- `useTerminalTarget` - the workflow and root the header TERMINAL button opens in.
- Other hooks live beside their feature: `useHelpMode` in `client/src/help/`, and `usePhoneLayout`, `usePhonePageChrome` and the other phone hooks in `client/src/layout/`.

The 2/3 - 1/3 split-width persistence and the composer file-drop handler are **inline in their owning components** (`WorkflowView.tsx` reads/writes the split fraction directly to localStorage; drag-over hint state lives in the composer + `DragOverlay`), not extracted into hooks.

---

## Utilities

`client/src/utils/`:

- `chatText.ts` - `cleanPrimaryText` strips internal JSON blocks (worker specs, state mutations, verdicts, arco-artifact frames) from rendered chat. The original text stays in `--resume` context.
- `linkify.tsx` - bare URLs in text become clickable. Used for operator + system messages (assistant content goes through markdown which handles its own linking).
- `modelCatalog.ts` - the one provider -> model-list resolver for every dialog picker (RUN AS, Review, Handoff, Spawn, cluster fresh-spawn, tab context menu): live catalog first, static fallback second. Replaced per-dialog `modelsFor` copies that drifted (Review/Handoff rendered an empty MODEL row for Cursor).
- `gateArgs.ts` - DEBAG gate arg helpers (`buildGateFinalArgs` / `renderGateArgs`).
- `displayMessages.ts` - the merge and de-duplication that `ChatPanel`'s `displayMessages` memo runs (see Chat rendering pipeline); `tabStatus.ts` - the tab status dot rules; `queuedMessageEdit.ts` - restoring a pending message into the draft; `longPress.ts` - the phone long-press used to select messages.
- Also here: `format.ts` (effort/model helpers incl. `effortsForModel` / `clampEffortForModel`), `historyEvents.ts` (`narrativeEventFromMessage` helper for the HISTORY tab), `operatorLabel.ts`, `rafThrottle.ts`, `themeScramble.ts`; `codexEfforts.test.ts` pins the Codex effort allowlist.

---

## Adding a new component

1. Create the file under `client/src/components/`.
2. Use role-based CSS vars for all colors (`var(--color-accent-primary)`, etc.). Never hard-code hex.
3. Use `var(--font-display)` for terminal/UI labels (small caps, letter-spaced) and `var(--font-body)` for prose.
4. If the component needs job state, take the active job from the store via `useAppStore((s) => s.jobs[s.activeJobId!])` or pass as prop.
5. If the component fires WS messages, accept them as callback props from `WorkflowView` rather than calling `wsRef.current.send` directly. Keeps the dispatcher consolidated.

See [`CONTRIBUTING.md`](../CONTRIBUTING.md) for the full dev workflow.

---

## Cluster tab rendering

Member status shows WORKING when a turn is accepted, including when its first activity is a tool call, and returns to IDLE when the turn settles. The header shares its row with the current step and CTX / OUT counters; each step stays visible briefly. Member cards keep the last settled reply or tool step without displaying reasoning fragments.

Automatic nudges and pickup reminders appear as folded mailbox lines in chat, pending PREVIEW and HISTORY. Use + to read the full text and - to fold it. The member receives the full message; typed messages are not folded by their wording.


A new connection retries missing member rehydrate requests whose replies were lost on the previous socket. Duplicate requests on one socket are still suppressed.

Disconnected broadcasts retain the draft, attachments and chosen recipients for retry.

Cluster tabs are a third top-level view alongside `WorkflowView` and `WorkflowCreator`. App.tsx routes between them via mutually-exclusive store fields: setting `activeJobId` clears `activeClusterId` and vice-versa. The cluster mirror lives at `appStore.clusters: Record<clusterId, ClusterStatePayload>`, populated on `cluster_state` / `cluster_created` push and persisted alongside `jobs` so a reload survives.

**Composition:**

```text
ClusterTab (App.tsx routes here when activeClusterId set)
├── MemberCard grid (left; compact cards, one per cluster.members[i])
├── splitter (4 px; clusterGridSplit, default 0.35)
├── MemberPane (the one focused member, clusterFocusedMember)
│   ├── identity strip (display name + busy/idle pill + ContextMeter + tab name)
│   ├── ChatPanel  (existing component, reused as-is)
│   └── TerminalInput  (member composer + per-member primitives)
├── ClusterRightPanel (right; width persisted, fraction clamped to [0.18, 0.5], default 0.28)
│   ├── WORKSPACE group - RESULTS (research projects only; every other cluster hides it), MEMBERS (rows + role/tier/focus/rename/add-worker) and FILES (cluster.cwd)
│   ├── AGENT group - ACTIVITY, REVIEWS, HANDOFFS, PLAN, BOARD, MAILBOX
│   ├── MEMORY group - HISTORY (the member in view: clusterFocusedMember, else the director, else members[0]; header picker sets the focus) and USAGE (ProjectUsageTab on cluster.cwd: token usage of every member plus MEASURE STORAGE / MEASURE ARCO FOLDER)
│   └── RUNTIME group - PREVIEW (the member in view, same picker), CONFIG (member selector + ConfigTab), GITHUB (cluster.cwd)
└── Recipient chooser dialog (opened from the composer's TO chip)
    └── on send to several: cluster_broadcast WS message + local toast
```

**Why ClusterRightPanel replaces RightPanel.** Per-member RightPanel toggles (FILES / ACTIVITY / REVIEW / HANDOFFS / PLAN / TASKS / HISTORY / PREVIEW / CONFIG / GITHUB) are scoped to a single workflow; in a cluster they multiply confusingly across panes. The cluster's single right-pane focuses on cluster-level state - members, the shared mailbox, the shared plan, interleaved activity, cluster-wide reviews - plus a few cluster-scoped reuses of single-workflow tabs (GitHub / Files keyed to `cluster.cwd`; History / Preview follow the focused member, then the director, then the first member where the underlying wire is workflow-scoped). CONFIG is intentionally **member-scoped** inside the cluster panel: the operator picks a member, then the existing `ConfigTab` edits that workflow through the normal `update_primary_config`, codebase-memory, and MCP registry paths. There is no hidden "cluster config" write that mutates all members.

**Peer-message rendering.** The store extends `ChatMessage.role` with `'peer-sent' | 'peer-received'` synthetic variants. `ws/handleServerMessage.ts` injects a synthetic ChatMessage entry on every `peer_message_sent` / `peer_message_received` event; `peer_send_rejected` becomes a `[PEER] Send rejected -> <to> (<reason>)` system row. `ChatMessage.tsx` renders these via a `PeerMessageBlock` early-return branch - colored left-border + sender label, color via stable djb2 hash of `senderWorkflowId` over an 8-color palette. Same sender = same color across the cluster. The rendering branch sits before the system-notice / handoff-seed / spawn-seed branches; ordering is load-bearing.

Peer cards show a short preview. Selecting a sent or received card opens a read-only `DialogShell` with the full available text, sender, recipient and original time. The dialog preserves line breaks, scrolls long messages, and returns focus to the card on close. The selection checkbox and incoming message task action remain separate controls.

New `peer_message_sent` events carry their full body on the sender's workflow channel, alongside the preview. The WebSocket handler keeps it as `peerFullContent` on the synthetic `peer-sent` row; replay and pending-mail rehydration use the same workflow-scoped event. The recipient's `peer-received` row already carries its delivered body in `content`. Older sent records may contain only a preview; their dialog shows that preview and says the full body was not saved. No other workflow is read to populate the dialog.

**One typing surface.** The cluster tab has no bottom broadcast composer. It opens with the director focused (the first member whose role starts with director or coordinator, else the first member) and lists the director first until the operator drags a card (a per-cluster flag in `localStorage`, `arco.clusterReordered.<id>`). The focused member's own message box is where the operator types. The empty composer's placeholder names the target: "Message the director, your main contact..." for the director, "Message <member name>..." for another member. Focus never changes on its own: the director card shows a quiet `NEW REPLY` mark when a finished reply has not been looked at, and a question toast from another member offers `GO TO DIRECTOR`. Helpers live in `components/clusterSurface.helpers.ts`.

**Cluster composer controls (TO, NUDGE, BRIEF).** The bottom row of the focused member's message box carries the cluster controls (`ClusterComposerButtons`, props passed `ClusterTab` -> `MemberPane` -> `TerminalInput` as `clusterControls`; single-workflow tabs have none). `TO: <NAME>` is the recipient chip; it starts as the member in view and opens a dialog with a per-member checkbox list and an EVERYONE button. Several recipients make the next send a `cluster_broadcast` (server unchanged) with `recipientWorkflowIds` omitted when every member is picked, plus the same local toast (`Sent to all M members`, `Sent to K of M members`, or `Queued for K of M members`); the chip then returns to the member in view, and also resets when focus moves. State is `ClusterTab`-local (`composerRecipients`, `recipientDraft`). BRIEF in the same row opens a two-item menu, THIS WORKER or WHOLE CLUSTER (`BriefControl` with `clusterId`). The header keeps only the LAYOUT row, the attention badge and the plan line. `NeedsYouBadge` groups WAITING, BLOCKED and ASKED with stopped groups first; only the first two use the theme warning colour. With the narrow member list closed, one compact badge appears below its opener: `! <count>` counts only WAITING and BLOCKED, while optional-only ASKED items show a plain muted number; opening the list moves the same summary into its header. Choosing a task reveals BOARD and closes the member list; "Members" in the plan line opens WORKSPACE > MEMBERS in the right panel.

**NUDGE button + modal (2026-05-11).** Separate from the TO chip. NUDGE is a larger button in the composer's bottom row beside the send area (highlighted and counting, for example `NUDGE 2`, while any member has undelivered mail); click opens a per-cluster modal with a checkbox list of every member (default selection is **empty** - operator must pick recipients explicitly; this is intentional so reflex-clicking can't fan out to everyone). Each row shows the member's role chip, busy badge, and current mailbox depth (`3 MAIL`). The SEND NUDGE button is disabled until ≥1 member is picked; on submit, the modal sends a steer message to each picked member with the canned prompt `"(nudge) Check your mailbox for any pending peer messages and continue with your assignment."` and the picked `recipientWorkflowIds`. **NUDGE ALL WITH MAIL (n)** beside SEND NUDGE runs the same per-member send for every member whose `mailboxDepth` is above zero (`membersWithMail` in `client/src/utils/clusterNudge.ts`), idle or busy, without touching the checkboxes; busy members get the active reminder through steering. Disabled with the reason when n is 0. The command palette entry `Cluster: nudge all with mail` (shown while a cluster tab is active) asks the owning `ClusterTab` through `requestNudgeAll`. After SEND NUDGE or NUDGE ALL WITH MAIL, a toast reads `Nudged N members` and, when any recipients were busy, appends `(M busy: reminded to read mail when convenient)`. Esc / clicking outside closes without sending. Modal state lives in `ClusterTab`-local `nudgeSelection: Set<string> | null` (null ≡ closed).

**AUTO-PICKUP control.** Operator-armed per-cluster chip in `ClusterRightPanel`'s header, next to the MAIL ALERTS chip. Default Off. The dialog sets a mode through `cluster_auto_pickup_set`: Off, Rule-based (recommended), Smart: Observe-only, or Smart: Automatic. Rule-based uses the detector in `server/src/clusterAutoTurn.ts` with acknowledgement filtering and adjustable wake-budget guards. Smart modes ask an operator-chosen evaluator (Claude Native, Cursor, Codex, Ollama, LM Studio, llama.cpp, Strata, or DeepSeek through Xolotl) through `server/src/smartPickup*.ts`. Older clients and the remote console still send `cluster_auto_turn_toggle`; `enabled: true` maps to Rule-based and `false` to Off. Distinct from the idle nudger: the nudger is toast-only and never sends prompts to workers; AUTO-PICKUP can dispatch turns when Rule-based or Smart Automatic is armed. See [PROTOCOL_CLUSTER.md](PROTOCOL_CLUSTER.md) and [SETTINGS.md](SETTINGS.md#auto-pickup).

**Tab strip.** `TabBar.tsx` renders cluster tabs after all workflow tabs with a `[N]` member-count badge. Right-click on a Claude, Codex, Ollama or llama.cpp tab (`isClusterMemberProvider` less Cursor) opens `TabContextMenu` on CREATE WITH FRESH (1 worker card; each card is the `FreshMemberForm` that + ADD FRESH also uses), with CREATE WITH EXISTING (a multi-select list of other such tabs in the same cwd) and ADD TO EXISTING one click away. An open Cursor tab is refused like in ADD EXISTING: its ACP session was opened without the peer-tools MCP, so Cursor members are added fresh (+ ADD FRESH). Other providers get a refusal naming the accepted ones. Confirm dispatches `cluster_create`. × on a cluster tab confirms tear-down via `cluster_delete`.

### Tab bar layout (slice 6a)

**Two rows.** Top row mixes clusters + standalone workflow tabs (member workflows hidden - they live in the bottom row). Bottom row renders only when a cluster is the active tab; lists that cluster's members, indented 24 px under the cluster tab, with a dimmer style. Bottom row collapses to nothing when a standalone tab is active.

**Cluster naming.** `clusterDisplayName(cluster)` (exported from `TabBar.tsx`) returns the operator-set `cluster.name` when present, else derives `<basename(cwd)> · <short-id>` (e.g. `Falcon · 82e46640`). The default is computed at render time, never persisted. Operator-set names live on `ClusterStatePayload.name` / persisted to `~/.arco/clusters/<id>/meta.json`. The rename UI lives in `ClusterRightPanel`'s Members tab header - pencil button toggles an inline editor; ↵ commits via `cluster_rename` WS, Esc cancels, empty string clears back to the derived default.

**Drag-reorder.** `@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities`. Top row only this slice (bottom-row member ordering is fixed at cluster-meta order; reorder there is polish). `DndContext` with a `PointerSensor` (4 px activation distance - under that threshold, click-to-activate still wins over drag start). `SortableContext` with `horizontalListSortingStrategy` wraps the top row. Each tab is a `useSortable` consumer; the whole tab is the drag handle. Close × and activate buttons stop pointer-down propagation so they still receive clicks. On `onDragEnd`, `arrayMove` produces the new order; `setTabOrder` (in `appStore`) optimistically writes the local store and POSTs `/api/settings`. On client load, `applyTabOrder(items, settings.tabOrder)` sorts known IDs first; unknown IDs (newly-created tabs not yet in `tabOrder`) append in their original creation order.

**Bottom-row mechanics + grid card click.** Click a member tab in the bottom row OR click any `MemberCard` in the grid -> both call `setClusterFocusedMember(clusterId, workflowId)` updating `appStore.clusterFocusedMember[clusterId]`. The cluster tab stays the active top-row tab; only the focused detail MemberPane changes. Three visual surfaces subscribe to the same key so they stay in sync: bottom-row tab (accent border-bottom + bg tint), the corresponding `MemberCard` in the grid (accent outline at the same border thickness as unfocused so swapping focus never shifts neighbouring cards), and the single detail `MemberPane` (accent header + outline). First-render default in `ClusterTab` picks `cluster.members[0]`; `setClusterState`'s reducer carries focus across membership changes (re-pinning to the first member when the previously-focused workflow is removed).

**Grid splitter.** The `ClusterTab` body splits horizontally between the `MemberCard` grid (left) and the focused detail `MemberPane` (right) via a 4 px col-resize divider. Drag fraction reads from `appStore.clusterGridSplit` (default 0.35; persisted via the existing zustand-persist `partialize`) in the Standard layout; Compact and Narrow keep their own value (see [Layout ranges](#layout-ranges)). The drag handler mirrors `WorkflowView.tsx`'s splitter cleanup contract - `mousemove` updates a local live-value, `mouseup` (+ capture-phase pointerup + pointercancel + blur + visibilitychange) commits to the store and clears `body.style.userSelect / cursor`. Min widths: 240 px grid, 360 px detail. Cards-per-row is `clamp(ceil(sqrt(N)), 1, 4)` so 2 -> 2, 3-4 -> 2×2, 5-6 -> 3×2, 7-9 -> 3×3, 10+ -> 4 cols max with vertical scroll. See [PROTOCOL_CLUSTER.md](PROTOCOL_CLUSTER.md) for the cluster message details.

**Member-remove ×.** Bottom-row × on a member tab confirms then dispatches `cluster_member_remove`. Server-side: detach + tear down workflow in one operation (single click = "I'm done with this member"). If detaching drops the cluster below 2 members, `clusterStore.removeMember` collapses the cluster - server fans out `cluster_deleted`, and the now-orphan member's workflow is also torn down. The other member(s) become standalone workflows on their next turn (peer tools disappear from their tool list the invariant).

**Per-member primitive bar.** `MemberPane.tsx` now renders `TerminalInput` with `onReview / onHandoff / onSpawn / onUpdatePrimary / onArmPlanMode` threaded App -> ClusterTab -> MemberPane. The header ContextMeter receives `onRecalibrate`; each handler closes over the member's `workflowId` at the App level (mirrors how `WorkflowView` keys primitives on `activeJob.id`). Behavior is unchanged from the standalone primitive bar - the cluster-aware shape (HANDOFF preserves cluster membership, SPAWN-into-this-cluster as a default option, REVIEW understands peer rows) is described in the cluster primitive reference and now shipped.

**`MemberCard` two-line header.** Line 1 = busy/idle dot + friendly name + `IDLE` / `WORKING` tag. Line 2 = wfid 8-char prefix + optional role chip. Friendly name resolves to `wf.config.name?.trim || workflowId.slice(0, 8)` - operator-renamed members surface the rename here, the rest fall back to the wfid prefix. The role chip uses `presetForText` from [`shared/src/clusterRolePresets.ts`](../shared/src/clusterRolePresets.ts) to label known preset bodies (DIRECTOR / BUILDER / REVIEWER / RESEARCHER / TESTER / DOCUMENTER / ADVISOR / DESIGNER); free-form text labels as `CUSTOM`; an empty role hides the chip entirely. Auto-scroll-to-bottom on `bodyText` change is unchanged from the cluster grid pass.

**MEMBERS sub-tab - role preset popover.** Replaces the inline role editor that used to mount under each `MemberRow`. The popover is anchored to the row's `SET` button; renders the eight preset rows (DIRECTOR, BUILDER, REVIEWER, RESEARCHER, TESTER, DOCUMENTER, ADVISOR, DESIGNER) + `CLEAR` + `Custom...`. ADVISOR gives a second opinion without changing files, assigning work or landing; DESIGNER designs screens, states, wording and accessibility, prototypes and reviews UI; builders implement it. The Custom... branch falls back to the inline editor (same textarea + commit semantics as before). Click-outside + Esc close the popover; both listeners attach only while open (no global leak). On commit the row shows `ROLE <preset.label>` for a preset or truncated text for custom; the button flips to `EDIT`. `EDIT` reopens the popover with the matching preset highlighted via `presetForText` (returns undefined for free-form text -> Custom... is highlighted instead).

**MEMBERS sub-tab - rename pencil.** Pencil affordance next to each member's name opens an inline editor. Commit fires `rename_workflow` via the new `renameWorkflow` helper on `useWebSocket`; empty commit clears the name (member reverts to its wfid 8-char prefix on the next `cluster_state` push). The 64-char cap is enforced server-side - see [`PROTOCOL.md_workflow`](PROTOCOL.md).

**MEMBERS sub-tab - replacement and access posture.** Each `MemberRow` has a
REPLACE control that opens provider/model/effort/account selectors, STANDARD /
BLIND / ISOLATED posture pills, and independent prior-history / active-task
transfer checkboxes. The dialog states that every replacement gets a new
workflow/provider session. ISOLATED forces Claude Native and disables both
transfer checkboxes. `AddWorkerSection` exposes the same posture picker for
fresh members; roster rows badge non-standard modes.

**`PlanCandidateBanner` cluster surface.** When the active workflow is a cluster member, the banner offers `ATTACH TO CLUSTER` as its only save button (standalone tabs get `SAVE & ATTACH`). `App.tsx` resolves the member's `clusterId` once and only threads the prop on cluster-member tabs; the button is absent on standalone workflows. Click -> persists the plan record per-cwd, then routes the body to the cluster's shared PLAN via `cluster_plan_set` (skipping the per-worker attach). Operator-side semantics in [`PRIMITIVES.md-attached plan + role hints`](PRIMITIVES.md).

**`TerminalInput` - BACK TO CLUSTER button.** Status row, immediately left of `SKILLS`. Only mounts when the active workflow is a cluster member. Click -> `setActiveCluster(clusterId)` (switches the top-level view back to the parent cluster tab).

**Shared cluster plan cap.** `ClusterPlanTab.tsx` enforces `PLAN_MAX_BYTES = 32768` (hard) / `PLAN_SOFT_WARN_BYTES = 28672` (soft). Mirrors the server limit in `clusterPlanStore.ts`.

**`PlanBodyRenderer.tsx` - shared rich plan renderer (2026-05-11).** Extracted from the former inline `PlanBody`. Renders the markdown plan body with H1/H2/H3 styling, clickable `- [ ]` / `- [x]` checkboxes (optimistic toggle), per-H3 action pill rows, and a `CHECKBOX_RE` export the host components reuse for line parsing. Used by both the per-worker PLAN tab (`RightPanel/PlanTab.tsx`) and `ClusterPlanTab.tsx` so the two surfaces stay visually identical. Action-pill set varies per host: worker plan exposes DETACH / PROMOTE / MOVE / DONE, cluster plan omits all four (cluster plan IS the cluster plan - no detach target, no promote destination).

**`ClusterPlanTab.tsx` - VIEW / EDIT modes (2026-05-11).** Two modes toggled by the header `EDIT` pill. VIEW renders the body through `PlanBodyRenderer`; H3 section blocks expose `▷ REVIEW PHASE PLAN` / `▷ VERIFY PHASE WORK` / `▷ SPAWN PHASE`. EDIT drops to the textarea with byte counter + dirty marker; SAVE writes via `cluster_plan_set` and flips back to VIEW. Auto-opens in EDIT when the body is empty; auto-flips back to EDIT if a remote update drops the body to empty. Header pill bar in VIEW: `EDIT` / `CLEAR PLAN` / `REVIEW PLAN` / `VERIFY WORK` / `CUSTOM REVIEW`. REVIEW/VERIFY pop a `ClusterMemberPicker` first (review needs a worker to run on); CUSTOM REVIEW reuses the existing `PlanReviewPicker` against the picked member's promoted plan.

**Outer cluster right-panel splitter (2026-05-11).** A 4 px col-resize divider sits between the cluster main area (member grid + detail pane) and `ClusterRightPanel`. Width persisted to `localStorage` under `arco.clusterRightPanelWidth` (per layout, see [Layout ranges](#layout-ranges)). Fraction clamped to `[0.18, 0.5]` with default `0.28`. Same cleanup contract as `WorkflowView`'s splitter (mousemove updates a live-value, mouseup + capture-phase pointerup + pointercancel + blur + visibilitychange commit + clear `body.style.userSelect/cursor`).

**`PlanCandidateBanner` - detection-based fallback (2026-05-11).** Previously the banner only appeared when the operator clicked PLAN (DRAFT / DRAFT & AUTO-SAVE) before sending. Fallback in the `ws/handleServerMessage.ts` `primary_complete` handler (`phase: 'passthrough'`): when `pendingPlanCapture` is absent AND the assistant's latest reply matches `looksLikePlan` (H1 title on first non-empty line + ≥3 markdown checkbox lines), the banner surfaces in `review` mode automatically. Catches the cases where the operator asked for a plan via free-form prompt without clicking PLAN, or where the pre-arm flag was dropped before `primary_complete` (page reload mid-turn). Operator can DISCARD if it's a false positive - the heuristic is conservative enough to avoid surprising normal replies.

In a cluster member pane the banner offers ATTACH TO CLUSTER, REFINE and
DISCARD. Review capture never saves a cluster plan automatically. A new
cluster can start a tool-free director draft from an operator-supplied purpose;
an existing cluster without a plan offers DRAFT A PLAN, ATTACH EXISTING, and a
per-cluster browser dismissal. The composer's PLAN button explains in its hover text that a plan keeps the next steps in one place; the composer shows no inline hint line.

**`ClusterActivityTab.tsx` - interleaved feed + sort flip (2026-05-11).** Pill row `[ALL · MEMBER1 · MEMBER2 · ...]` filters the feed; `ALL` interleaves cluster-scoped events (peer messages, role/plan/member edits, idle-nudger toasts, AUTO-PICKUP audit rows) with per-member `job.activity[]` tool calls (`READ`, `BASH`, `TodoWrite`, etc.). Per-member colour-tagged chip uses `hash(wfid) mod 6` over a fixed palette so the same member lands on the same colour every session. **Sort flipped to oldest-at-top / newest-at-bottom** (chat convention) - earlier the feed was newest-first; the live readout now reads downward and auto-scroll snaps to `scrollHeight` whenever the operator is within 80 px of the bottom. Compact-runs collapse: ≥3 identical `(memberId, tool)` rows within 30 s render as a single `TOOL × N` row that click-expands. Adjacent thinking deltas from the same member also coalesce after the global time sort (preserving raw separator chunks), so providers such as Cursor/Kimi that stream word-sized `agent_thought_chunk` updates render one growing reasoning row; a tool, cluster event, or another member remains a run boundary. The per-member `activity[]` buffer is the same sliding window the workflow ACTIVITY tab reads - resets per turn - so this feed mirrors the live tool stream, not a durable log (which lives in each member's `events.jsonl`).

**BLIND member task handback (2026-07-30).** ADD FRESH / REPLACE access-mode copy now states the operational consequence of mailbox-only cluster access: BLIND members have no plan/board/task tools, so a task can remain assigned to them for operator tracking but its status transition must be performed by a STANDARD member/operator after the BLIND member mails its completion report. The manual also tells operators not to instruct a BLIND lane to mutate the board directly.

**Reconnect handling.** `handleServerMessage`'s `connected` case re-subscribes to every persisted cluster (one `cluster_subscribe` per id). The server's reply is a fresh `cluster_state`; the existing entry is overwritten in-place. If the cluster was torn down while disconnected the server sends an `error` (which we ignore - the persisted entry stays stale until the operator closes the tab manually).

Cluster creation sends its request immediately after the form checks pass. CREATE CLUSTER shows Starting... and prevents another submission until the server creates the cluster, rejects the request or disconnects. A failed send unlocks CREATE CLUSTER. If no response arrives, the wait ends with a notice; check saved clusters before retrying. A director plan draft refreshes the public-project choice after creation and before its model turn. A failed refresh leaves the cluster available and offers DRAFT A PLAN for retry. Attaching an existing plan needs no remote suggestion lookup.

The MEMBERS panel starts SAVED CLUSTERS with snapshots from the cluster's exact folder. Folder matching resolves links on the server and preserves spaces in folder names. Show all projects lists every available copy; the number is the total in LOCAL or CLOUD. This project only restores the filter. The creator keeps its full list. List filtering uses a separate scope from the existing restore destination, so RESTORE is unchanged. Cloud copies without a matching local folder summary appear under Show all projects; folder paths remain absent from cloud metadata.

### BOARD tab - `ClusterTaskBoardTab.tsx`

Cluster BOARD sub-tab (`client/src/components/ClusterTaskBoardTab.tsx`). Renders the cwd-scoped task ledger as a Kanban-style board shared across all cluster members. **Task-ledger integration** (see [TASK_LEDGER.md](TASK_LEDGER.md)).

**Board mode + default-attach.** A cluster's board mode is `cluster.taskBoardMode` (`none` | `project` | `cluster`); new clusters start with their own **cluster board** (`clusterStore.createCluster` seeds `taskBoardMode: 'cluster'`, the creator's starting choice too). `cluster_state` carries `taskBoardMode` / `taskBoardKey` / `taskBoardAttached`; the operator flips it via `cluster_task_board_attach_set` / `cluster_task_board_mode_set`. The plan->task / peer->task bridges (above) mount only when the board is attached (`!== 'none'`).

**Kanban columns + drag.** Eight status columns in order: `triage / todo / ready / in_progress / blocked / review / done / archived`. Column definitions live in `BOARD_COLUMNS` (exported helper). Cards show task title, assignee (if any), open-run count, and dependency indicators. The board is a horizontal kanban with `@dnd-kit` drag-to-restatus (`data-help="cluster.board-columns"`): a `PointerSensor` with a 4px activation distance (so a plain click still opens the drawer instead of starting a drag) plus a `TouchSensor` (delay 180ms / tolerance 8) for touch-drag. A drop fires `task_ledger_update { status }`; drops onto `done` / `archived` confirm first. A create-on-board composer (`data-help="cluster.board-add-task"`) authors a new `todo` task via `task_ledger_create`.

**Task detail drawer.** Clicking a card opens a right-side drawer backed by `GET /api/clusters/:id/peer/task-show?workflowId=<wfid>&id=<taskId>`. The drawer has three main sections:
- **Overview** - now **editable** (`data-help="cluster.task-edit"`): title / notes / priority commit together as one `task_ledger_update` (`onEditTask`); dependency add/remove and DELETE (`task_ledger_delete`, `onDeleteTask`) are discrete actions. Also shows the comments thread.
- **Runs** - run history with heartbeat age, stale indicator, and per-run RECLAIM / TERMINATE controls (`task_run_recover` WS message). Open runs are listed first.
- **Dependency graph** - `taskGraphSummary` helper computes parent/child counts and blocked-parent / open-child summary. Displayed as a plain-text graph summary.

**Collapsed AUTOMATION header.** The dispatcher and SWARM controls live behind a collapsed **AUTOMATION** disclosure (`automationOpen`, default false; `data-help="cluster.board-automation-toggle"`). Expanded, it exposes:
- `DISPATCH ONCE` - fires `cluster_dispatch_once`; one deterministic explicit-assignee sweep.
- Armed-daemon toggle (DISPATCHER) - `cluster_dispatch_toggle`; persisted in cluster meta; status shown as `Armed` / `Disarmed` tooltip.
- Per-cap settings (max open runs cluster-wide, per-member cap) - fires `cluster_dispatch_settings_update`.
- Run concurrency pill showing `RUNS N/cap` - visual throttle indicator.
- CREATE SWARM - creates the selected task structure.

**Orchestration assist.** DRAFT ASSIST is hidden in this version. Existing proposal storage and acceptance paths remain in place.

`orchestrationAssistStore` (`client/src/stores/orchestrationAssistStore.ts`) is a standalone Zustand store (not in `appStore`). Shape:
```ts
{
  byCluster: Record<string, OrchestrationProposal[]>;   // proposals per cluster, newest-first
  selectedProposalId: Record<string, string | null>;     // per-cluster selection
  dispatch(args): string;                                // fires the request, returns requestId
  upsertProposal(proposal): void;
  replaceClusterProposals(clusterId, proposals): void;
  markRejected(clusterId, proposalId): void;
  markApplied(clusterId, proposalId, itemIds): void;
  selectProposal(clusterId, proposalId | null): void;
}
```
State is not persisted (proposals are fetched from the server on subscribe). The store is kept out of `appStore` because proposals are cluster-scoped, not per-workflow, and the panel can be independently mounted.

---

## Layout ranges

`client/src/layout/layoutRange.ts` turns the window width and Settings > Appearance > Layout into the layout to draw. The width is `innerWidth` divided by the interface scale (`--ui-scale`, set by `applyUiScale`, which dispatches `arco:ui-scale`), so 1920 px at 150% counts as 1280.

Automatic picks by window width: Narrow under 1200, Compact from 1200, Standard from 1380 (interface pixels: browser viewport width divided by the Arco text scale). At default browser zoom, a maximized 1920 by 1080 display window uses Standard at 100% or 125% OS scaling with 100% or 110% Arco text size. Standard, Compact and Narrow stay fixed at every width. The top-bar layout switch cycles all four choices and shows the active layout and current interface width.

`useLayout()` re-reads on `resize`, `arco:ui-scale`, `arco:layout-mode` (fired by `setLayoutMode`) and the `storage` event. The mode is kept in `localStorage` (`arco.layoutMode`), never per project.

- **Standard:** the original layout and original splitter keys.
- **Compact:** one-row member cards and fixed starting side widths of 250 px for the member grid and 320 px for the cluster right panel (360 px for a single tab). Cluster settings fold into a summary, the plan hint is one line, and optional composer tools move into MORE as needed.
- **Narrow:** the member grid becomes a rail of initials and the right panel a strip of buttons. Each opens its panel over the chat. Esc, CLOSE or the backdrop closes a panel.

The cluster panel root has `minHeight: 0` so it can shrink inside the Narrow slide-out's flex column. Its existing body owns vertical scrolling, including the full REPLACE form; the slide-out header stays outside that scroll area. The side panel and member list keep their own bounded scroll areas.

Dragged splitter positions are saved separately for each layout. Positions from the retired width band that no longer exists are ignored.

## Mobile view

The mobile view offers a first New step for the kind and project folder, with recent folders first; Chat starts without a second step. Notices opens as a page with CLEAR ALL under its actions. Manual presents POINT AT THINGS, search and a chapter list, then one chapter with next and previous controls. POINT AT THINGS (`onPointAtThings` on `MobileManualContent`) closes the manual and turns on help mode; `HelpBanner` then reads HELP: TAP A CONTROL in a 48 px bar with a 44 px EXIT (`help-banner-phone`; `contextual-help.css` pads the body and the phone layout for it through `body.help-mode:has(.help-banner-phone)`), and READ MORE IN MANUAL in `HelpPopover` ends help mode as it opens the manual page. System opens on diagnostics and asks before restarting or quitting. The terminal offers ESC, TAB, CTRL, arrows, pipe and tilde in a touch row. The Home getting-started guide folds after a conversation starts.

In the mobile view, Recall places project, time, pinned and transcript filters in one row. Its summarize-on-close control is in Settings under Utility agent. Shared confirmation dialogs appear as bottom sheets, and CATCH ME UP keeps its range actions at the bottom.

In the mobile view, UPLOAD FROM PHONE opens the device's own file and photo picker and adds its selection to the current conversation draft. On the workbench the same control continues to offer the QR upload window. Media uses "Choose a file" in the mobile view.

The mobile view is the `/mobile` address of the same client (`isMobilePath` in `client/src/layout/layoutRange.ts`). The server already answers unmatched paths with `index.html`, so nothing new reaches the server. `useLayout()` reports `phone` on `/mobile` and draws the Narrow range underneath; `/` never switches by itself. Below `PHONE_BELOW` (600 CSS pixels of width, or of the shorter side on a touch-only screen) `useLayout()` reports `phoneSized`, and the desktop workbench shows an "Open mobile view" link (`OpenMobileViewLink`) above the chat and is otherwise unchanged. A shortcut added to a phone's home screen from `/mobile` opens `/mobile`: `main.tsx` points the manifest link at `/manifest-mobile.webmanifest` (`start_url` `/mobile`, chosen by `manifestHrefFor`), and every other address keeps `/manifest.webmanifest`, which starts at `/`. A shortcut added from the workbench address still opens the workbench.

`App.tsx` replaces the top bar and tab strip with `MobileHeader` and draws `MobileScreenHost` over the conversation area (both in `client/src/components/MobileShell.tsx`; view state in `client/src/stores/phoneStore.ts`). There are two screens. The directory (`MobileDirectory`) opens straight on the tabs, with no separate NEEDS YOU list above them: clusters (with working and needs-you counts, and one mark per member; the row opens the cluster on the member last in view, else its Director, as a research project's row does, and a separate MEMBERS control folds the member list open), research projects, agents, chats and Home, in the saved tab order. Each row carries its own state (NEEDS YOU, WORKING or IDLE); a decision is answered from the bar above the message box in that conversation (`MobileQuestionBar`). Quick research appears with Chats. Choosing a row calls the same store actions as the tab strip (`setActiveCluster`, `setClusterFocusedMember`, `setActiveJob`, `focusNoticeWorkflow`) and shows the conversation screen. The open clusters and the scroll position are kept in `phoneStore` for the return. A decision is a pending Arco question, a pending Claude Native question (including a sub-agent batch approval) or a parked review gate: `pendingDecisions(..., all)` in `PendingQuestionsButton.tsx`; the desktop PENDING QUESTIONS list keeps Arco questions and batches only.

The conversation screen is the desktop `WorkflowView` or `ClusterTab` with its own transcript, composer, SEND, steer, queue and NUDGE. Its header has a back button (with the needs-you count), the cluster or kind with the state word (NEEDS YOU, WORKING, IDLE, or NEEDS YOU and WORKING), the name on its own line, PANELS and, in a cluster, a scrolling member strip that keeps the current member in view and names a working or waiting member's state in words. The strip is the one member switcher: a chip sets `clusterFocusedMember` and closes whatever sits over the conversation under the header (a sheet, a full-width panel, the terminal window; `showConversation`), so the member's conversation, composer target and state show at once. While the strip is on screen the name is a plain label (`phone-title` is a `div`). In the one-row header, where the strip is folded away, the name carries a down arrow and is a button that opens the members sheet; a row there switches the member and closes the sheet. The idle conversation line above the transcript (`conversation-header`, the member pane header) is hidden; while a turn runs it shows only the activity. The composer (`TerminalInput`) on a phone has one row: the draft, a message options button and SEND (`PhoneSendButtons`; while a turn runs see the STOP and STEER paragraph below). A cluster member pane drops its desktop minimum width, so SEND and STOP stay whole at 320 px and 120% text. In a cluster, recipients other than the member shown appear above the draft as SENDING TO with the recipient picker, whether or not the options are open (`customRecipients` in `ClusterComposerControls`). Every other composer row carries `data-phone-option` and shows only while the options are open (`data-phone-options-open`); the toolbar then wraps instead of folding into MORE, and the composer becomes the MESSAGE TOOLS sheet: a title row with CLOSE, the draft, and the toolbar's buttons in two equal columns, within 72% of the visible height over a dimmed conversation. The options button reads `+`. Every button, select, summary and tab in the mobile view is at least 44 by 44 CSS pixels (`global.css`). PANELS opens a bottom sheet (`Sheet`: at most 88% of the area, over a dimmed conversation): the shown tab's side-panel buttons (registered by `ClusterTab` and `WorkflowView` without the Narrow strip's MORE, whose last-used tab the named entries and the panel's own tabs already reach, and opened through `usePhonePanelRequests` as the Narrow slide-out at full width), ALL PANELS, TERMINAL, CATCH ME UP (moved here from above the chat), SETTINGS, NOTICES, MANUAL, RECALL, MEDIA (the media studio, full screen with a wrapping header), SYSTEM (the `SystemModal`, opened through `phoneStore.systemOpen`, full screen with wrapping tabs), ALL PLANS and ARTIFACTS (the explorer window, a new browser tab on a phone). The tab's panel tiles share their rows (flex), so an odd count leaves no empty cell. A dialog drawn outside the app root carries `data-phone-dialog` (`DialogShell`, which CATCH ME UP uses, and `RecallView`): it fills the visible area like the other phone panels, except a confirmation (`size="confirm"`), which keeps its box; its buttons, selects, fields and checkbox labels are at least 44 px (`global.css`). `WorkSurfaceControls` renders nothing in the mobile view, so no dialog there has Maximize, Reset size or a resize handle, and no saved desktop size is applied. Text links on Home get a 44 px target. A full-width slide-out (`SlideOut` with `full`) is a page: it has no bar of its own, `MobileHeader` shows `phoneStore.pageTitle` with a back arrow (`data-phone-header-mode="page"`), and it scrolls as one surface. `PhonePage` (`client/src/layout/PhonePage.tsx`) is the same page for content no view hosts: it sets `openPanel` and `pageTitle`, and calls `onClose` on the back arrow, the phone's Back, Escape or another overlay. A page body can add to the header through `usePhonePageChrome` (`phoneStore`): a line under the name (`pageSubtitle`, cut at its start so the end of a path stays readable), a `+` (`pagePrimary`) and a `...` that lists `pageActions` in a bottom sheet. When both show, the row tightens and the name is set at 15 px; on a header under 340 px wide PANELS is not drawn beside them, so the first word of the name stays whole. A page with levels of its own (a chapter under a list) gives a step back (`pageBack`; `onBack` on `PhonePage`, `back` in the chrome): the back arrow, the phone's Back and Escape ask it first, and the page stays open when it returns true; another overlay taking the screen closes the page without asking. `PhoneBottomSheet` (`client/src/layout/PhoneBottomSheet.tsx`) is the sheet PANELS uses; with `local` it is drawn over the open page (in the `data-phone-sheet-host` element of `SlideOut` and `PhonePage`) without closing it, and registers as the top layer for the phone's Back. While the terminal window is open the header is in the same page mode, named TERMINAL, without the member strip; its back arrow closes the window and keeps the session. In the cluster panel the two tab rows and the settings rows are not drawn; ALL PANELS (`phoneStore.panelIndex`) lists every tab in 52 px rows plus SETTINGS, which shows the cluster settings as a page, and the back arrow of a page opened from the list returns to the list (`panelFromIndex`). The page body (`data-phone-panel-body`) has no height of its own, so lists inside it grow instead of scrolling in a box (`global.css` lifts the height limit of a `div` with its own limit there; `pre` blocks keep theirs). There is no pinned back bar: the header's back arrow, the phone's Back or a member chip returns to the conversation. The board lists its groups in the order blocked, review, in progress, to do, and leaves out empty groups. A single tab's side panel (`RightPanel`) is the same page: its two tab rows are not drawn, PANELS offers ALL PANELS for every tab, and the list puts Genesis, Bake-off, Ledger, Preview and GitHub under MORE (the cluster list puts Preview and GitHub there). A page body publishes its own header parts through `usePhonePageActions` (`client/src/layout/phonePageActions.ts`, over `usePhonePageChrome` in `phoneStore`): a line under the page name (`pageSubtitle`), the `...` actions (`pageActions`, listed in a sheet over the page) and a `+` main action (`pagePrimary`). A panel that hides a page body while ALL PANELS or the settings page shows wraps it in `PhonePageVisible` with `false`, so only the page in view sets the header. The plan (`PlanTab`, `ClusterPlanTab`) reads as a checklist (`PhonePlanView`, parsed by `phonePlanChecklist` in `client/src/components/plans/`): one section per `###` phase with its count, a finished phase folded, the text before the first phase under ABOUT THIS PLAN, and 44 px tick targets that flip the same body line as the workbench's checkbox; edit as text, choose, guardrails, the public-project box, reviews, move, done, detach and delete are `...` actions, the plan's title is the subtitle, and with no cluster plan the page offers NEW PLAN and ATTACH A PLAN. FILES has one wrapping chip row (`phoneChip` in `client/src/layout/phoneChip.ts`; LIVE shows under OUTPUTS) and `FileExplorer` shows one folder at a time in 52 px rows with UP TO for its parent (the header's back arrow also steps up a folder first, through the chrome's `back`), the folder as the subtitle, and terminal, refresh and a single tab's rename as `...` actions. MEMBERS (`PhoneMemberList`) is one row per member with role and state; a row opens a sheet over the page with OPEN CONVERSATION, MODEL, EFFORT AND WEB ACCESS (CONFIG on that member) and the workbench's `MemberRow`; `+` shows the add-member or add-researcher form, and `...` holds rename, SAVE STATE and SAVED CLUSTERS. Inside the sheet (`data-phone-member-manage`) `global.css` lays that row out for touch: one full-width control per row (RENAME, REPLACE, DETACH, the role's EDIT), each label above its control, WORK SIZE as one wrapping row of chips, the role choices in place under ROLE instead of floating, and no second line with the tab name, which the sheet's title already shows. The empty FOCUS reads "tap to edit". HISTORY and ACTIVITY filters are one chip row, the history member picker is a full-width select, a tapped event opens its actions in a sheet, and PURGE CONVERSATION is a `...` action. The mailbox's help sentence is folded under ABOUT THE MAILBOX. While the cluster panel is open, the Gemini members notice above the conversation is hidden, because the panel's Auto-compaction note names the same members. On the board an open task fills the panel instead of sharing it with the list (`data-board-phone-task`); its CLOSE returns to the list. Settings (`SettingsLayout` with `settings-phone`) fills the visible area in one column: the search and the category list first, then one category with ALL SETTINGS to go back (`phoneStore.settingsPage`); the search field does not take focus on open, so the keyboard stays closed.

Only one overlay covers the conversation at a time: a sheet, a side panel or the terminal window. Opening one closes the others through `claim` in `phoneStore` (closing the terminal window keeps its session running). The mobile view draws only the newest terminal window (`visibleTerminalWindows` in `terminalStore`); the others and their shells stay open. While the directory or an overlay is shown, `usePhoneOverlay` (`client/src/layout/phoneOverlay.ts`) marks everything it covers `inert`, so Tab and touch reach only it and the header; on close focus returns to the opener. Each open layer (conversation, panel, terminal, Settings, a Settings category, a dialog opened from PANELS (manual, Recall, Media, System), sheet) adds one browser history entry, so the phone's Back closes the top layer (`mobileBackStep`, `mobileDepth`); a layer closed in the page drops its entry.

The conversation and its composer stay mounted under the directory, sheets and panels, so the draft is kept. The browser notice (`BrowserNotice`) is not drawn in the mobile view: it concerns the desktop app window. `usePhoneViewport` sets `--phone-vh` and `--phone-vt` from `visualViewport`, and the app root is fixed to that box, so the composer stays above the on-screen keyboard. It reports `keyboard` (an input has focus and the visible height dropped below 85% of the tallest seen at that width) and `compact` (keyboard, or under 500 px of height). When compact the header is one row: the member strip folds into the name (which opens the members sheet), the decision line becomes one button in the row, PANELS is hidden while typing and the root carries `data-phone-short`. The floating terminal window fills the screen below the header (`--phone-header-h`) on the opaque dialog surface and does not drag or resize. The media studio's header wraps and its controls are touch-sized (`data-media-phone`). The viewport meta adds `viewport-fit=cover` and `interactive-widget=resizes-content`; the header, sheets, transcript and composer pad by the safe-area insets.

A waiting question, batch approval or review gate shows as one bar above the draft (`MobileQuestionBar`); ANSWER opens the questions sheet (`PendingQuestionsList` with `all`). Messages carry no selection box in the mobile view. A press held for 500 ms without moving more than 10 px selects the message (`useLongPressSelect` in `client/src/utils/longPress.ts`, touch and pen only); while the tab has a selection a tap on a message adds or removes it, and a selected message is outlined (`data-message-selected`). `MessageSelectionBar` then offers FORWARD, SECOND OPINION and CLEAR as on the workbench, plus QUOTE (the selection as quoted lines appended to the draft) and COPY. Member chips are square like the workbench's tabs.

While a turn runs, STOP takes SEND's place in the thumb row (`PhoneSendButtons`); with a draft the row has STEER and a square STOP beside it, and QUEUE FOR AFTER and INTERRUPT & SEND are a row of the message tools (`PhoneBusyButtons`, a `data-phone-option` row), not a second row under the draft. In the directory a NEEDS YOU row (`NeedsRow`) shows the first words of the waiting question (`firstQuestionText`) and an ANSWER tag; clusters start folded; New tab is a `+ NEW` button fixed over the list at the bottom right (the directory is an outer box with the scrolling list and the button inside, so the button is not inert). In a research project the member strip names its chips Director and the researcher letters, ends with RESULTS (which requests the `results` panel), and the header's state line adds the newest round as ROUND n RUNNING or RELEASED. The text size control is `MobileTextSize`, drawn by `SettingsLayout` under THIS PHONE after the category list; PANELS no longer has it.

Colours come from the active theme's tokens, so a theme change in either view changes both; there is no phone palette. The phone view uses the theme's text colours without text brightness (`applyTheme` skips the text lift on `/mobile`), because a positive lift lowers contrast on light themes; the workbench keeps the setting. Conversation text (`data-message-body`), question cards and their question text (`data-question-prose`) and the message box use the system font at 16 px (`global.css`), which also keeps iPhone Safari from zooming into the message box; controls and status keep the theme font. The text size is kept per browser in `arco_mobile_text_size` (100, 110 or 120 percent; `readMobileTextSize` in `client/src/themes/bootstrap.ts`) and replaces the workbench-wide scale on `/mobile` only.

## Menus and popovers inside the window

`client/src/layout/keepInWindow.ts` is the one placement rule for every dropdown, popover, menu, hover card and corner notice. Each panel keeps its own CSS position (below or above its trigger, at a pointer, in a corner); `useKeepInWindow()` returns a callback ref that, after the panel is drawn, measures it and only where it would leave the window: caps its width to the window less an 8 px margin on each side, flips it to the other side of its trigger when that side has more room, caps its height to the room on the chosen side and scrolls inside, and shifts it along the edge so the whole box is inside with the margin. It moves the panel with the CSS `translate` property, so a panel's own `transform` still applies. The trigger defaults to the panel's positioned parent (`offsetParent`) for absolute panels; fixed panels pass `anchor` (NeedsYouBadge passes its button; pointer menus and notices pass none and are only shifted and capped). It runs again on window `resize`, `arco:ui-scale`, page scroll, a size change of the panel or its trigger (`ResizeObserver`), the end of an animation and the `toggle` of an enclosing `<details>`. Lengths written back are divided by the interface scale. Every managed panel carries `data-window-placement` (`below`, `above` or `free`). `planPlacement` is the pure part, unit-tested in `keepInWindow.test.ts`; the `popover-placement` browser suite opens each panel where the layout puts it and with its trigger pinned near each window corner at 1280x800, 900x700 and 480x800, at 100% and 150%, and checks the box is inside the window.

## ARTIFACTS explorer (`?app=explorer`)

Artifact listings omit protected file paths. If workflow metadata is linked or unavailable, the listing uses the workflow identifier instead of a title.

TREE starts at the first readable location: the configured working folder, Projects in the home folder, then the home folder. Startup, directory listings and previews share that read-only root. This fallback does not register a project or grant writes.

In save pickers, Go or Enter in the path field loads the destination. SAVE HERE and Enter in the filename field choose the loaded folder only. Both refuse submission during loading, after a listing error, or while the path is being edited.

In LIVE WORKTREE, STAGED renders the index patch against HEAD, including staged deletions. CHANGING and NEW FILES retain the current-file preview. An unstaged edit cannot change the text or line positions shown in a staged patch.

CHANGED FILES extracts filenames from slash-separated and native Windows paths. ARTIFACTS and CHANGED FILES omit OPEN IN TREE for any path inside the Arco state folder; the viewer remains available.

A standalone chromeless window, mounted by `main.tsx` on `?app=explorer`, sharing the same root/theme bootstrap but no app store or `/ws`. `explorer/ExplorerApp.tsx` is the shell - `LensId = 'artifacts' | 'recents' | 'plans' | 'storage' | 'tree'` (ARTIFACTS is the landing home; PLANS and STORAGE are described below), left-nav lens switcher, poll-on-focus + manual ↻, an A-/A+ window-zoom control (`document.documentElement.style.zoom`, persisted `arco_explorer_zoom3`, default 0.85), a transparent root so the theme's body background shows through, and a reused `FileExplorer` for the TREE lens. `ArtifactsLens.tsx` (HOME recent-across-projects strip + per-project drill-down over `/api/explorer/artifacts` + `/docs`; a refocus or REFRESH keeps the shown lists until the new ones arrive, and failed refreshes, however many in a row, keep the last successful rows beside the error), `RecentsLens.tsx` (CHANGED FILES scan, filter chips ALL/DOCS/IMAGES, `/api/explorer/changed` with current attribution from `/recents`), `types.ts` (client mirrors of the server read-models), and `launch.ts` (`openArchive` - same-browser `window.open` popup, falling back to `POST /api/explorer/open`, last-resort plain tab). `/api/explorer/*` (6 routes) lives in `server/src/http/explorerRoutes.ts`. Zero model authority. Every lens is read-only except PLANS (plan edits and MARK DONE, through the plan routes) and STORAGE, whose actions each ask for a confirmation first.

`StorageLens.tsx` is the **STORAGE** lens (`?app=explorer&lens=storage`). It lists every known project and Arco's own folder, largest first, with each row's headings and biggest item, from `GET /api/storage-report?scope=all`; **MEASURE AGAIN** measures again. A project row opens its conversations and archives from `GET /api/storage-report?path=`, each with its total size, its scratch size when it has scratch files, its state (Working, Open or Closed (idle)) and KEEP state. **Inspect scratch** lists the largest items directly inside that conversation's `scratch/` folder with their sizes. A row whose scratch holds a Git repository or worktree carries a warning, and the EMPTY SCRATCH confirmation repeats it. The list states what EMPTY SCRATCH removes and what it leaves. Opened with `&cwd=<project>` (OPEN STORAGE in MEMORY > USAGE), the lens opens that project's row. **KEEP** protects the whole conversation after confirmation and refreshes the report. The other actions are **COMPRESS OLD LOGS** and **EMPTY CLOSED SCRATCH** per project and **ARCHIVE**, **RESTORE**, **DELETE** and **EMPTY SCRATCH** per conversation. Each asks for a confirmation, posts to `/api/storage/*` and reports the result. EMPTY CLOSED SCRATCH shows when the measurement's `closedScratch.eligible` is above zero; its confirmation states the conversation count, the size, what stays and how many KEEP or Git-holding conversations are skipped, and its result lists freed bytes, skipped counts and partial failures; ARCHIVE and DELETE are off while a conversation is open or working, or wholly kept. **STORAGE SETTINGS** holds auto-archive (off by default), the disk budget and the per-conversation scratch warning limit (1 GiB by default), through `/api/storage/policy`; the disk budget notice shows above the list when the last measurement passes it. `StorageBudgetNotice.tsx` shows the same notice in the workbench, with **OPEN STORAGE** and **DISMISS** (hidden for 24 hours in that browser). It reads `GET /api/storage/budget` on load, on window focus and every 15 minutes, and never starts a measurement. Worktrees, caches and Arco's folder have no clean-up action.

When a tab closes, a member detaches or is replaced, or a cluster is deleted, the scratch choice shows measured sizes, measurement time and KEEP marks. KEEP SCRATCH is the default. A cluster offers one list with individually selected members. EMPTY SCRATCH AND CLOSE uses the same storage action, refuses a working conversation and leaves the tab open on failure. A successful empty leaves a conversation notice and tells the next agent turn. The USAGE panel offers an explicit scratch measurement and refresh; neither the warning nor measurement deletes files. A measurement that could not read every entry shows the size it read and the number of read errors. A failed request shows the server's message. Once scratch is measured and not empty, **EMPTY SCRATCH** asks for confirmation and removes the unkept files.

---

## Cross-references

- WS protocol: [`PROTOCOL.md`](PROTOCOL.md)
- The state shape: `client/src/stores/appStore.ts`
- The connection + outbound helpers: `client/src/hooks/useWebSocket.ts`; inbound dispatch: `client/src/ws/handleServerMessage.ts`
- Theme system: `client/src/themes/`
- "Don't regress X" client-side invariants: [`GOTCHAS.md`](GOTCHAS.md)

Codex app-server clarification requests render through `OperatorQuestionNotice`.
`PendingQuestionsButton` beside the Agent/Chat composer opens all pending cards
without finding a virtualized transcript row. Options retain descriptions;
freeform inputs and masked secret inputs require explicit SEND ANSWERS. DISMISS closes a pending question without an answer. When it closes, its matching bell entry and desktop notification are removed; phone pushes already sent cannot be recalled. Pending
cards remain hot within the normal message cap. `ws/operatorQuestions.ts`
upserts by request ID and reconciles against `workflow_state_snapshot.operatorQuestions`;
connection/snapshot gates disable forms during reconnect, and stale cards close.
Secret values stay in component state until sent and are cleared on resolution.
The store/transcript receives only the server's redacted answered state.

Computer also projects completion watches through `voice/watches.ts` into the
Computer panel. VoiceControl refreshes authenticated state on transient
`computer_activity_changed` events, initial selection/context boundary and reconnect; one terminal announcement claim per watch prevents multiple
windows speaking it. Runtime announcements queue behind capture/playback and
remain interruptible. The `computer-watch` notification category gates speech
and ordinary notices. Private watch projections are scoped to their Computer
owner and cleared at a context boundary. `voice.sensitivity` controls the saved
minimum onset threshold (default .0035); changing it posts to the current
AudioWorklet immediately, while the adaptive room floor remains authoritative.

Computer's MAILBOX CONDITIONS section uses the memory-only `useComputerMailRules`
projection (`voice/mailRules.ts`), refreshed alongside completion watches on
WebSocket invalidations without a refresh interval. Full state stays in the panel; compact replies fit the voice relay
budget. Cancel is an authenticated HTTP action. New terminal states claim speech
once server-side and queue `runtime.announce` behind capture/playback; the
`computer-watch` mute applies. Context-epoch changes discard private projections.

`ComputerScriptsPanel` shows general CONDITIONAL SCRIPTS: exact JSON declaration,
pinned members, current hold/reason, total/per-worker counts and optional
limits, cooldown, observation usage, expiry and pause/resume/cancel. Null budgets
show "no limit"; null expiry shows "No expiry". Existing numeric scripts keep
their settings; voice can update/remove limits without resetting counts or
resending handled mail. `voice/conditions.ts` keeps the projection in memory and
compacts model replies inside the relay budget. VoiceControl coalesces its read
with activity, watches and legacy rules on the existing push invalidation,
initial selection and reconnect. Owner/context-epoch checks discard private
late replies. Notification announcements share the one-claim queued voice path.
`arco_compact` direct voice calls wait for an actual busy acknowledgement;
scripted compact instead runs server-side with the guarded ordinary handler.

`ComputerAutomationSection` separates active/paused counts and visible armed
items from terminal records in a closed History disclosure. Scripts and the
watch/legacy panels (`ComputerMonitoringPanels`) use the same presentation;
only status `watching` is armed, even if a terminal record retains a paused
flag. The activity master switch marks armed scripts/legacy rules paused;
completion watches remain active. Private records are filtered before counting.
Active script reasons and actions remain visible; definitions, receipts and
explanations are expandable. Terminal history never includes action buttons.
Empty legacy state renders no section. There is no backend status mutation,
history deletion, polling or automatic re-arming in this presentation change.
Agent/activity/automation/context settings share one scrollable region capped
at 45% of the Computer panel; expanded details cannot consume the transcript.

`ComputerActivityPanel` shows the per-owner automation switch, optional agent
feed, bounded recent ledger, inbox states and clear-queued action. Technical
batch/cost explanations sit inside the activity disclosure; disconnected,
paused and rate-limited states remain visible. The
`voice/activity.ts` memory store receives transient invalidations, coalesces
refresh requests and guards late replies by owner/context epoch. Private
projections clear with the context. The server persists public state; the browser
never puts the private ledger/inbox in localStorage. Computer readback waits for
`computer_context_updated settled` so background acknowledgements and partial
queue ends cannot swallow an operator answer. Switching agents disables the old
feed before opening the new context; it does not copy events or preferences.

## Workspace Outputs

`RightPanel/OutputsPanel.tsx` is shared by individual and cluster Files views.
It uses the workflow/cluster-scoped `/api/outputs` API rather than the global
Archive listing. Rows preserve producing workflow context for existing file and
media viewers. The durable projection and copy/move metadata are maintained by
`server/src/outputs.ts` and `outputStore.ts`; editor writes emit `output_saved`
and media result events include exact exported paths. A background refresh merges
into the shown list with `outputsReconcile.ts`, so rows keep their place and an
open preview reports a changed or removed file (`FileViewerModal` `notice`,
`onReload`, `reloadToken`). Public behavior, limits and
recovery are described in [Workspace Outputs](OUTPUTS.md).

The creator and member role editor limit new director assignments to one per cluster, including custom role text beginning with Director or Coordinator. Existing clusters with multiple directors remain intact, show a warning on MEMBERS rows, and still allow REPLACE that preserves both directors' roles. Work size guides the director when assigning work and does not change a model or effort; template review offers it only for repeated roles.

## Related links

- [Architecture](ARCHITECTURE.md)
- [WebSocket protocol](PROTOCOL.md)
- [Documentation style](STYLE.md)

### Storage report

In a single-worker, chat or cluster tab, open **MEMORY > USAGE** in the right panel (a cluster tab reports its shared project folder and every member's conversations). MEASURE STORAGE reads the current project state. Every byte is listed under one heading: conversation logs, artifacts, handoffs, checkpoints, scratch files, other conversation files, plans, task boards, worktrees and isolated copies, archived conversations, or other. Each conversation shows its log bytes by event type, activity and open status. Large files are marked. MEASURE AGAIN refreshes the cached result; the measurement time and read errors are shown. Shared checkpoint storage is listed separately. The report states the project's scratch total, split between open conversations and closed or orphaned ones, and each conversation with scratch files has **EMPTY SCRATCH**. **EMPTY CLOSED SCRATCH** beside OPEN STORAGE empties every closed, idle conversation's scratch after one confirmation; it shows when the report has at least one such conversation that is not kept and holds no Git repository (`closedScratchSummary` in `storageShared.ts`). **OPEN STORAGE** opens ARTIFACTS > STORAGE on this project. The folder of an open tab can be measured even when it is not a saved project. The Cursor account card appears only in a project where a conversation ran a Cursor turn; the header provider indicator shows the account everywhere. From anywhere, ARTIFACTS > STORAGE also offers MEASURE AGAIN.

MEASURE ARCO FOLDER measures Arco's own folder under the same rules, with headings for voice and media models, caches and browser profiles, provider account data, saved clusters and server logs. A file with several hard links is counted once. Chat and Genesis project folders inside Arco's folder are skipped and counted with their own projects. Measuring deletes and changes nothing.

## Plans library

ARTIFACTS loads workflow artifacts independently from project documents. Documents include readable files at the project root and under folders such as `docs/` and `Reports/`. The overview skips hidden folders, build and dependency folders, and nested Git checkouts. Open a project card to include its Git-confirmed worktrees and see each document's branch or detached commit. Worktree documents open in the read-only viewer. A file link in a conversation can also open files in a worktree of that tab's repository. Arco checks Git again on open. Protected paths and worktree links that leave the checkout are refused.

The document scan visits at most 20,000 entries or 250 milliseconds per project, shared across its checkouts, and at most 50,000 entries or 650 milliseconds across known projects in the overview. An incomplete list keeps the documents found so far. Workflow artifacts under `.arco/workflows/<id>/artifacts` remain listed separately without a result-count cap. Each list has its own loading and empty state. A failed list shows a notice while the other results remain usable. Switch away from the window and return to retry.

ARTIFACTS > PLANS groups plans by project, remembers expanded projects and opens search matches. The current project opens by default. Repeated titles expand into versions. A group with an attached version stays in the normal list, where its unattached versions offer MARK DONE. In-use labels name attached tabs or clusters. Unattached plans with all checkboxes checked or no edits for 30 days appear under Probably finished; MARK DONE moves a selected plan to Completed. Nothing is marked done automatically. The counts follow the current filter.

When ALL PLANS opens from a PLAN tab, the library remembers the tab or cluster. ATTACH TO connects a selected plan from the same project to that target. A plan from another project cannot be attached. Opening the library from the header has no target.

## Artifact copy review

OUTPUTS > MOVE TO PROJECT reviews Git ignore status, public visibility, size and text findings before copying. Files not fully scanned are listed by name; a public copy outside Git ignore requires a second confirmation for them. Binary files other than images and recordings are scanned for runs of four or more printable characters only, and short colon runs there do not count as IPv6 addresses. Past 1,000 findings in a file or 2,000 in a copy, the rest is listed as not fully scanned (with the reason) instead of refusing the review. Images and recordings need manual inspection. KEEP IT PRIVATE retains and protects the artifact instead. ADD TO .GITIGNORE adds a destination rule. Copies do not overwrite, stage or commit, and the original stays in Arco. A failed copy can leave partial files at the destination. The temporary folder must be outside the project and Git repositories. Large artifact warnings offer KEEP to protect the item or DISMISS without protecting it.

The composer status line groups the north star, pending messages, compaction continuation, selected skills and active transport notices. PENDING opens the message list and cancellation controls. Project trust and plan decisions stay prominent.

Rough-theme panels attach the generated SVG border and replace it on size or active-state changes. The active border follows the theme accent.


### Recent-file scan and accepted reruns

CHANGED FILES searches through depth eight within entry and time budgets,
keeping up to 500 newest matches from visited folders. The result-count cap
alone does not stop traversal; the traversal budgets can stop it first. Ledger append and retention cleanup share one
lock so accepted recent records survive concurrent notifications.

RERUN in the GitHub Actions run view accepts a successful response with no JSON
body and shows `Rerun requested.` It sends one request per click.

When CREATE AND ATTACH is pending in the plan chooser, later title or body edits stay in the form. Cancelling and opening a new form also keeps that new draft. The submitted version is saved, but attachment waits for another choice when the form has changed.

CHANGED FILES scans every authorized project root and the default projects folder, including registered projects outside the home folder. Duplicate roots are combined; registered descendants are scanned separately and omitted from ancestor walks. The 650-millisecond request deadline includes root preparation. Preparation has an early cutoff, leaving time to scan healthy roots when another root is unavailable. Remaining time and the 20,000-entry budget are divided among the prepared roots, through depth eight. A root that times out during preparation is omitted and marks the page incomplete. A large or stalled root cannot consume another root's scan share. It skips Git-ignored directories and nested checkouts or worktrees, while keeping useful hidden project folders and the Arco workflow-artifact carve-out. A project collection can still contain its own first-level repositories. Results truncated identifies a partial sample or a list capped at the newest 500 matches. The newest ledger entry adds a tab and provider only when its timestamp is no more than two seconds older than the file modification time.

Project-discovery budgets also bound pending directory operations. A stalled open or read returns partial results at the deadline; late directory handles are closed and late rejections are handled. Root resolution and document metadata reads share the same document-scan deadline.

### Background jobs in ACTIVITY

The BACKGROUND list receives server-attributed agent shell commands and their known children. It keeps jobs across turns and briefly shows completion after exit. Arco helpers, configured MCP servers and provider programs are excluded. Linux process discovery identifies these jobs; the browser does not classify command text.

OPEN IN TREE is offered only for project files inside the current TREE root; files outside it remain available in the viewer.
