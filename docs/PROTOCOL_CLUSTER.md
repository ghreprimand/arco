# Cluster protocol

Plan references, knowledge articles, skills and handoff prompt overrides refuse linked files or folders inside their storage. Replace the link with an ordinary file or folder before saving. The project folder itself can still use a filesystem alias.

WebSocket messages for cluster mode (parent cluster tab + member workflows + the peer-tool mailbox substrate). Split out of [`PROTOCOL.md`](PROTOCOL.md) (J2, doc-size). See [Gotchas: Cluster mode](GOTCHAS.md) for cluster invariants. Conventions are defined in [`PROTOCOL.md`](PROTOCOL.md#conventions). Source of truth: [`shared/src/protocol/clusters.ts`](../shared/src/protocol/clusters.ts) (one of the per-domain files under `shared/src/protocol/`; the legacy flat `protocol.ts` is now a barrel shim).

**Member-provider fence (current).** Cluster membership is no longer Native-Claude-only. The supported set is `ClusterMemberProvider = 'claude' | 'codex' | 'ollama' | 'llamacpp' | 'cursor' | 'antigravity-cli'` (`isClusterMemberProvider`). Claude wires peer tools in-process on Native and via a per-spawn `--mcp-config` arco-cluster MCP child on CLI; Codex wires them through their app-server MCP override; Cursor wires them through an in-process loopback StreamableHTTP MCP server (`clusterMcpLoopback.ts`) whose URL rides `session/new`/`session/load`'s `mcpServers` - Cursor ACP honors MCP over http/sse only, not stdio (fresh-only membership); the two local providers (ollama / llamacpp) use Arco's in-process tool runtime and are serialized per provider to avoid local-model fights. How many members may use each local runtime is the `localClusterCapacity` setting (`{ ollama?, llamacpp? }`, integers 1-16, default 1; set in Connections). `cluster_create`, `cluster_create_from_scratch`, `cluster_create_with_fresh_workers`, `cluster_add_fresh_workers`, `cluster_member_add`, `cluster_member_replace` and `POST /api/clusters` refuse a change that adds a local member beyond it with `rejected: local_capacity: <plain reason>`; Ollama and llama.cpp members together are limited by the larger setting. `ARCO_CLUSTER_ALLOW_MULTIPLE_LOCAL=1` lifts the check. The server validation helper is still named `assertAllMembersClaudeOrCodex` for legacy reasons but actually checks `isClusterMemberProvider`. Cursor is a remote API provider and is not counted against local capacity. Antigravity CLI members require an operator NUDGE or typed message to start a turn; see [Gemini members](#gemini-members).

**Joining during a turn.** Creation and supported existing-tab joins remain available while a tab works. CLUSTER ACTIONS identifies affected working tabs. The server records the cluster wiring captured for each provider invocation; a join after capture emits one persisted conversation notice, repeated once per operator steer or follow-up into that invocation. Every observing browser receives it. Native, Codex app-server and local tool-loop steers also carry a pending-tools note forbidding internal-state or direct-route workarounds. Busy reminders do not demand cluster mail or director delegation before that invocation has the tools. Claude CLI and Codex exec cannot consume a same-turn steer: their queued input starts a new configured turn. Existing Cursor tabs remain refused, including CREATE WITH FRESH anchors; fresh Cursor members remain supported. LM Studio is not an accepted cluster provider. No notice promises unsupported tool capabilities, and peer-route authentication is unchanged.

**Per-member access mode.** `ClusterMember.accessMode?: 'standard' | 'blind' | 'isolated' | 'researcher'` (absent ≡ `standard`; persisted sparse in cluster meta `memberAccessModes`, not in `WorkflowConfig`). `blind` keeps the project cwd but withholds every cluster surface except `peer_send` / `peer_read` (other peer tools return `[error] access_denied`); `isolated` additionally runs the member in a private scratch cwd. Claude Native uses fenced tools; Claude CLI, Codex and Cursor require a passing Linux sandbox check. `researcher` is ISOLATED for a research project: Claude Native, Claude CLI, Codex, Cursor, Gemini, Ollama or llama.cpp, mail only with the Research Director, and only through `cluster_create_from_scratch` with `research`, or `research_researcher_add` in a running project ([Research projects](RESEARCH.md)). `research_researcher_add { clusterId, researcher, catchUp }` adds one researcher row; `research_researcher_remove { clusterId, letter, moveUnsent? }` removes one. Both answer refusals as `error` messages prefixed with the message type. Cursor applies this restriction only to cluster coordination tools; separately attached file, workflow-plan and registry tools retain their own access checks. Accepted on `cluster_create_from_scratch` members, `cluster_add_fresh_workers`, and `cluster_member_replace`. Isolated and researcher members have a persisted web switch, on by default. `cluster_member_web_set` changes it for the next turn. Off removes the Native and local web tools and denies public web in the CLI sandbox proxy; provider hosts remain reachable. Changing Codex web access restarts its app-server before the next turn and can stop its background commands.

### Pause incoming peer mail for a member

In **MEMBERS**, select **DISABLE** on a member to pause incoming peer mail.
The member stays in the cluster with its conversation, tasks and queued mail.
Its active turn can finish. The operator can open its conversation and send
direct messages. Other members can still receive its replies.

The server saves the setting in cluster metadata and sends it in
`cluster_state`. The operator control sends `cluster_member_peer_set` with the
cluster ID, workflow ID and `enabled` boolean. Existing memberships start
enabled. A disabled member appears in `peer_list` with `peerEnabled: false`.
New peer mail and task handoffs to that member return `recipient_disabled`.
Broadcasts skip it. Pending mail stays in the mailbox until the operator
selects **ENABLE**. The current **AUTO-PICKUP** mode and its existing limits
determine whether waiting mail wakes the member. With pickup off, start a
turn in the member or use **NUDGE**. Research projects keep their round
schedule and hold queued mail for disabled members.

---

## Cluster mode messages

Cluster mode groups tabs sharing one cwd so members can hand notes between operator turns through peer tools. Three workflow-scoped events (`peer_message_sent`, `peer_message_received`, `peer_send_rejected`) persist on each member's `events.jsonl`. Arco adds a cluster-scoped subscribe / push / broadcast surface so a cluster tab in the UI can render its own state without polling. Cluster-scoped messages (everything keyed on `clusterId` instead of `workflowId`) do NOT persist to `events.jsonl` - the durable record lives in each member's events.jsonl (peer_message_*), the on-disk cluster meta (members), and the mailbox files (depth). `cluster_state` is a derived snapshot the client mirrors verbatim.

### Peer messaging (workflow-scoped)

Select a sent or received PEER card in the conversation to read the available
message in a dialog. Older sent records may contain only a preview; the dialog
says when the full body was not saved. Close the dialog to return to the card.

Three workflow-scoped event kinds - emitted on each member's own `broadcastWorkflow` channel so events.jsonl carries the per-member view.

#### `peer_message_sent` <-

Emitted on the sender's workflow when `peer_send` succeeds. New events carry the full content and a compact preview; older sender events may have only the preview. The recipient's matching `peer_message_received` carries the delivered content.

```ts
{
  type: 'peer_message_sent',
  workflowId: string,                  // sender's workflow
  msgId: string,
  from: string,                        // sender workflowId (== workflowId above)
  to: string,                          // recipient workflowId
  contentPreview: string,              // up to 200 chars
  content?: string,                    // full content on new events
  ts?: number,                         // original send time
  chainDepth?: number, // auto-turn chain depth; stamped server-side at broadcast (operator-initiated sends ride at depth 0). The auto-turn detector refuses to fire when chainDepth ≥ AUTO_TURN_MAX_CHAIN_DEPTH.
}
```

Persisted.

#### `peer_message_received` <-

Emitted on the recipient's workflow when the recipient's `peer_read` call drains the message (messages are no longer injected before a turn; a pre-turn notice only reports the count). The event keeps its position among that turn's streamed events, so replay shows the content where the worker read it.

```ts
{
  type: 'peer_message_received',
  workflowId: string,                  // recipient's workflow
  msgId: string,
  from: string,                        // sender workflowId
  fromName: string, // sender display name (8-char workflowId prefix by default)
  content: string,                     // full body - durable record; the mailbox file is removed on drain
  ts?: number,                         // Original send time (ms epoch); workflow event sequence governs receive/reply placement.
}
```

Persisted.

Incoming and outgoing peer rows close the active assistant text segment before later text is appended. Persisted event sequence anchors keep earlier text, peer entries and subsequent replies in the same causal order on workflow and focused cluster panes. Sender creation times remain metadata and do not move received messages ahead of earlier output. Claude session JSONL is reconciled with those text segments without duplicating their content or dropping peer and tool rows; plan capture reassembles the assistant segments from the same turn. This presentation does not rewrite saved event logs or provider transcripts.

#### `peer_send_rejected` <-

Emitted on the sender's workflow when a `peer_send` is refused (budget exhausted, unknown peer, content too large, etc.). Plan forbids silent budget violations - every model-issued rejection rides this event so it's visible in the worker's transcript. Operator-driven `operator_peer_send` does NOT emit on rejection - substrate errors come back as a generic `error` reply.

```ts
{
  type: 'peer_send_rejected',
  workflowId: string,                  // sender's workflow
  reason: string,                      // see rejection-code list under `peer_send_rejected` below
  targetRef: string,                   // resolved workflowId or operator-supplied unresolved ref
  count?: number,                      // budget_exhausted: current send count this turn
  cap?: number,                        // budget_exhausted: per-turn cap
}
```

Persisted.

---

### `cluster_subscribe` ->

Client subscribes to cluster updates. Server replies with one `cluster_state` synchronously, then pushes more whenever a workflow-scoped event in the trigger set fires for any member. Per-WS subscription tracked in `Session.clusterIds`.

```ts
{ type: 'cluster_subscribe', clusterId: string }
```

### `cluster_unsubscribe` ->

```ts
{ type: 'cluster_unsubscribe', clusterId: string }
```

### `cluster_member_rehydrate` ->

Materialize one roster member's client-side job on demand. The roster (`cluster_state`) and each member's transcript job (`workflow_created`) are decoupled: after a server restart the `workflows` map fills lazily from client `rehydrate_workflows`, so a member whose config no connected client holds - a member that never took a turn before the restart, or one shadowed by a stale-localStorage twin (same display name, different id) - is never registered. Its card renders but its transcript pane is stuck on **"AWAITING REHYDRATE..."** (there is no job object at all, not even a blank one). The client emits this on `cluster_state` / `cluster_created` for any roster member it has no local job for (deduped by `workflowId`, cleared once `workflow_created` lands). The server validates membership (`clusterStore.getMembers`), reconstructs the `WorkflowConfig` from the member's persisted `meta.json` (config lives there field-by-field - `primaryProvider`/`primaryModel`/`primaryEffort`/`cwd`/`name`/..., not under a `config` key) if it isn't registered, registers the `WorkflowState`, then replies with `workflow_created` + a from-`seq 0` replay (`rehydrateOneWorkflow` filters the `workflow_created` event out of the replay so the fresh job isn't clobbered). Handler: `handleClusterMemberRehydrate` (`server/src/ws/handoffHandlers.ts`).

```ts
{ type: 'cluster_member_rehydrate', clusterId: string, workflowId: string }
```

### `cluster_create` ->

WS analogue of `POST /api/clusters` - both delegate to `clusterStore.createCluster` and pass through `assertAllMembersClaudeOrCodex` (which validates `isClusterMemberProvider` - see the fence note at the top). Reply is `cluster_created` with the auto-subscribed payload (so the new cluster tab opens with state available, no round-trip).

```ts
{ type: 'cluster_create', cwd: string, memberWorkflowIds: string[],
  efficiencyLevel?, efficiencyAddendum?, messageGuard?, taskBoardMode?, progressTracking? }  // ClusterCreationSettings
```

### `cluster_delete` ->

WS analogue of `DELETE /api/clusters/:id`. Server tears down the cluster and broadcasts `cluster_deleted` to every subscribed WS.

```ts
{ type: 'cluster_delete', clusterId: string }
```

### `cluster_broadcast` ->

The operator sent to several members from the composer's TO chooser. Server resolves members; eligible idle members get the message via `handleUserMessage` (immediate fresh turn), and busy members get it enqueued as `'follow-up'`. Gemini members are skipped and reported for operator review. Each fan-out is a normal user message - `peer_message_received` drains still fire BEFORE `user_message_echo` per the ordering invariant. Reply: `cluster_broadcast_dispatched`.

```ts
{
  type: 'cluster_broadcast',
  clusterId: string,
  content: string,
  attachments?: string[],
  clientMessageId?: string,
  // 2026-05-11 - optional non-empty subset of `cluster.members[].workflowId`.
  // When present, fan-out is limited to these members; the server rejects with
  // `unknown_recipient` if any id isn't a current member. When omitted or
  // empty, the broadcast goes to every member (legacy behaviour). Used by:
  //  (a) the composer TO: recipient chooser, and
  //  (b) the NUDGE modal (canned mailbox prompt; operator-armed per-member
  //      checkbox list, default empty).
  recipientWorkflowIds?: string[],
}
```

### `cluster_state` <-

Server's cluster snapshot. Pushed on subscribe + on every workflow-scoped event whose type is in `CLUSTER_STATE_TRIGGERS` (`primary_turn_started / primary_turn_ended / peer_message_sent / peer_message_received / cluster_auto_turn_fired`) for any member. Other event types (streaming `primary_text` deltas, worker_*, etc.) do not churn cluster_state.

```ts
{
  type: 'cluster_state',
  clusterId: string,
  state: {
    clusterId: string,
    cwd: string,
    members: Array<{
      workflowId: string,
      displayName: string,             // operator-editable via rename_workflow; falls back to 8-char wfid prefix
      status: 'idle' | 'busy',
      role?: string,                   // optional free-form role hint (≤120 chars). Absent / empty = no role block injected into the worker's system prompt.
      tier?: 'light' | 'standard' | 'heavy',  // work-size hint for the director; does not change model/effort; no dispatcher auto-routing
      focus?: string,                  // 2026-05-11 - sub-specialty string (≤160 chars); surfaced in peer_list to disambiguate same-role peers
      accessMode?: 'standard' | 'blind' | 'isolated' | 'researcher',  // absent ≡ standard; see the access-mode note at the top
      webAccess?: boolean,             // absent ≡ web access on; false applies from the member's next turn
      isolation?: 'checking' | 'sandboxed' | 'tool-fenced' | 'unavailable',  // how an isolated member is fenced right now
      isolationReason?: string,        // plain reason when isolation is 'unavailable' or 'tool-fenced'
    }>,
    mailboxDepth: Record<string, number>,
    createdAt: string,
    taskBoardMode: 'none' | 'project' | 'cluster',  // board mode. `project` = the cwd's normal task ledger; `cluster` = a private board under the same cwd keyed by taskBoardKey; `none` disables BOARD/tool/dispatcher use. New clusters default to 'cluster'; existing omitted board fields retain their legacy project/disabled interpretation.
    taskBoardKey?: string,           // set for `cluster` mode only - `cluster:<clusterId>`, the namespace key for the private board
    taskBoardAttached: boolean,      // back-compat derived flag for older clients: true for project|cluster, false for none
    name?: string,                   // slice 6a - operator-set display name; client falls back to `<basename(cwd)> · <short-id>` when absent
    plan?: {                         // shared cluster plan, canonical body under <cwd>/.arco/plans/<id>.md. Absent = no plan attached. Body capped at 32768 chars for prompt injection.
      id: string,
      title: string,
      body: string,
      updatedAt: number,             // ms epoch
    },
    idleNudgerEnabled?: boolean,     // operator-armed idle nudger toggle. Default OFF (absent ≡ false). See cluster_member_nudged.
    autoTurnOnMailboxEnabled?: boolean, // echo of Rule-based AUTO-PICKUP (true) vs Off/Smart (false). Default OFF (absent ≡ false). Prefer autoPickup.mode. When Rule-based, a peer_message_sent to a currently-idle recipient fires a single primary turn with buildClusterAutoPickup: "(auto-pickup) Peer mail arrived while idle. Read your mailbox." plus a role- and efficiency-aware mail action. Guarded by 20s per-recipient cooldown, 10/min per-cluster rate cap, and adjustable Rule-based limits, including a chain-depth default of 8. See cluster_auto_turn_fired.
    efficiencyLevel?: 'thorough' | 'balanced' | 'lean', // 2026-06-15 - per-cluster efficiency level. Emitted only when non-default (absent ≡ 'thorough'). See cluster_efficiency_set.
    messageGuard?: { mode: 'warn' | 'hard' | 'none', threshold: number }, // effective guard, including legacy fallback
    efficiencyAddendum?: string,    // 2026-06-15 - optional free-text appended to the canned restraint doctrine; emitted only when non-empty.
    progressTracking?: 'plan' | 'board' | 'both', // 2026-06-29 - per-cluster progress-tracking mode. Emitted only when non-default (absent ≡ 'both'). See cluster_progress_set.
    dispatcher?: {                  // Director/workers Stage G - operator-armed task dispatcher daemon. Default OFF when absent or enabled=false. Settings persist in cluster meta and mirror on every cluster_state.
      enabled: boolean,
      intervalMs: number,            // sweep cadence; server clamps to a sane floor
      maxTasksPerSweep: number,      // cluster-wide cap per interval sweep
      maxConcurrentRuns: number,     // cluster-wide open-run cap
      autoWorktree: boolean,         // Stage J - when true, dispatcher may create managed task worktrees for worktree-required tasks before firing
      armedByWorkflowId?: string,    // member workflowId that armed the daemon
      updatedAt?: number,            // ms epoch
    },
    remoteEnabled?: boolean,         // R3 - cluster-level ◉ REMOTE opt-in (absent ≡ OFF). See cluster_remote_set.
    remoteGatesEnabled?: boolean,    // cluster-level ⛨ GATES arming (absent ≡ OFF). See cluster_gates_set.
    skillPins?: ClusterSkillPin[],   // skills pinned for the whole cluster (optionally per role). See cluster_skills_set.
    autoCompaction?: AutoCompactionPolicy, // cluster default auto-compaction policy. See cluster_auto_compaction_set.
    autoPickup?: ClusterAutoPickupState,   // AUTO-PICKUP mode, limits, Smart session, counters and last decision. See cluster_auto_pickup_set.
    research?: ClusterResearchSummary,     // present only on research projects: project id, folder, brief, blind flag, researchers and rounds
  },
}
```

### `cluster_created` <-

Wraps a fresh `cluster_state` and tells the requesting WS to flip its active tab to the new cluster. Other subscribed clients (rare in practice - one operator typically) get a `cluster_state` push instead.

```ts
{
  type: 'cluster_created',
  clusterId: string,
  state: ClusterStatePayload,    // same shape as cluster_state.state
}
```

### `cluster_deleted` <-

Broadcast to every subscribed WS when the cluster is torn down (operator clicked × on the tab -> confirmed -> `cluster_delete`, or curl-side `DELETE /api/clusters/:id`). Member workflows keep working as plain workflows on their next turn; peer tools are hidden when the worker has no cluster id.

```ts
{ type: 'cluster_deleted', clusterId: string }
```

### `cluster_rename` ->

Slice 6a - operator renamed a cluster from the `ClusterRightPanel` Members header. Empty `name` clears back to the derived default (`<basename(cwd)> · <short-id>`). Server validates length (≤64), persists to `~/.arco/clusters/<id>/meta.json`'s `name` field, and pushes a fresh `cluster_state` to subscribers.

```ts
{ type: 'cluster_rename', clusterId: string, name: string }
```

No event emitted to events.jsonl - rename is a label change, not a workflow-scoped action.

### `cluster_member_remove` ->

Slice 6a - operator clicked × on a member tab in the bottom row. Server detaches the member from the cluster AND tears down the workflow itself (single × click = "remove from cluster AND close workflow"). If detaching drops the cluster below 2 members, the cluster is collapsed (`removeMember` calls `deleteCluster` internally; subscribers receive `cluster_deleted`); otherwise the server emits `cluster_member_removed` followed by a fresh `cluster_state`. The leaving member's mailbox dir is wiped - pending peer messages destined for it lose their recipient context.

```ts
{ type: 'cluster_member_remove', clusterId: string, workflowId: string }
```

### `cluster_member_add` ->

The operator picked "ADD TO EXISTING" in the `TabContextMenu`. Server validates: cluster exists, target workflow exists + a supported cluster provider (`assertAllMembersClaudeOrCodex` -> `isClusterMemberProvider`), cwd matches the cluster, workflow is not already in a cluster. On success, emits `cluster_member_added` + a fresh `cluster_state` to all subscribers.

```ts
{ type: 'cluster_member_add', clusterId: string, workflowId: string }
```

### `cluster_create_with_fresh_workers` ->

The operator picked "CREATE WITH FRESH" in the `TabContextMenu`, which opens on that mode with one worker. Each worker card is a `FreshMemberForm`, the form ADD FRESH uses, so it shares provider availability, account-specific models, model defaults, effort rules, access, name, role, work size, focus and member settings, including the Gemini NUDGE notice. The client sends `members`, one `ClusterFreshMemberSpec` per worker; `members.length` must equal `additionalCount` (1-4), and the single `provider`/`model`/`effort`/`providerAccountRef` fields are refused alongside it (`members_with_shared_choice`). Without `members` (older clients) every worker uses those single fields. Server: validates the source via `assertAllMembersClaudeOrCodex`; checks every worker with the ADD WORKERS checks (`member[i] <code>` on refusal) and allows at most one Director before creating anything; creates the new workflows, each inheriting the source's cwd + primary config with its own entry applied, and saves access mode and web access at creation and role, work size and focus right after; calls `clusterStore.createCluster` with `[sourceWorkflowId,...newWorkflowIds]`; optionally `renameCluster` if `name` is non-empty. Each fresh workflow fires `workflow_created`; the cluster fires `cluster_created` on the originating socket only.

```ts
{
  type: 'cluster_create_with_fresh_workers',
  sourceWorkflowId: string,
  additionalCount: number,         // clamped to [1, 4]
  name?: string,                   // ≤64 chars; empty/absent = derived default
  // 2026-05-11 - operator override for the fresh workers' primary config.
  // Defaults clone the anchor when undefined. Provider fenced to
  // ClusterMemberProvider (claude/codex/ollama/llamacpp/cursor). When provider
  // differs from the anchor's provider, model is required (the anchor's model
  // name doesn't make sense on the new provider; UI enforces, server rejects
  // with `unknown_model` if it slips).
  provider?: ClusterMemberProvider,
  model?: string,                  // validated against the live catalog when populated
  effort?: 'low' | 'medium' | 'high' | string,
  providerAccountRef?: string,
}
```

**New member settings.** `cluster_create_with_fresh_workers`, `cluster_add_fresh_workers` and `cluster_member_replace` build the new member's `WorkflowConfig` with `memberConfigFromTemplate` in `server/src/ws/clusterMembers.ts`; `cluster_create_from_scratch` uses `memberConfigFromSpec`; all four refuse a model with the same codes: `missing_model` (empty, or the provider changed without a model), `provider_model_mismatch:<provider>:<model>` (a Claude or Codex id on another provider; Cursor serves both families, so it never mismatches) and `unknown_model:<model>` (not in the catalog). A Codex account the operator picked (`providerAccountRef`) must be configured in Settings or the request is refused with `unknown_account:<ref>`; there is no fallback to another account. Without a pick, the template's own account is looked up as before. A fresh member gets a new name, no resume and no auto-compaction override unless the request sets one, and keeps an account only when it is Codex. A replacement keeps the old member's name, auto-compaction and a non-Codex account unless the request changes them, and clears the spawn tokens. Every new member from these four paths is announced with `workflow_created.clusterMemberPending: true` before the `cluster_created` or `cluster_state` that lists it; the client keeps such a job out of the tab bar and Home and does not focus it, so a member never shows as its own tab. The listing cluster state clears the flag; an `error` whose message starts with `cluster_` (a create, add or replace that failed after members were made) shows the remaining pending jobs as standalone tabs.

**Member tuning (`ClusterMemberTuning`).** `cluster_add_fresh_workers` and `cluster_member_replace` also take `tier` (`null` clears), `focus` (empty clears), `outputStyle`, `efficiencyToolFilter`, `fastMode` and `autoCompaction` (`null` follows the cluster default). Absent fields keep the path's default; OFF, PLAIN (the default output style) and fast mode false are stored as unset, and an older client's `lite` is accepted as PLAIN. A malformed value is refused before anything is created (`invalid_tier:<v>`, `invalid_focus`, `invalid_output_style`, `invalid_tool_filter`, `invalid_fast_mode`, `invalid_auto_compaction`). Both dialogs send every value they show.

### `cluster_member_replace` -> / `cluster_member_replaced` <-

Atomically replace one cluster slot with a new workflow ID and provider
session. The server clones the source WorkflowConfig plus name/role/tier/focus,
then applies every field the request carries: provider/model/effort/account,
access, `name` (non-empty renames), `role` (empty clears; a second director is
refused with `multiple_directors`) and the member tuning above.
`historyMode` and `transferActiveTasks` are independent choices. History defaults to `none`; legacy `includeHistory: true` selects `full`. ISOLATED members reject history and task transfer. `recent` accepts 1 to 50 turns (default 10) within a 128 KiB seed; `full` preserves the old transcript and action digest within 512 KiB, otherwise fitting the newest contiguous whole turns within that budget through the shared transcript reader. Tools and attachments become receipts in reduced copies. No text is clipped; an oversized newest turn can produce an explicit zero-turn copy.

New clients request `transcript_worker_preview` with `replacement: { clusterId, mode }` and send its token. The existing socket-owned cache fixes the cutoff and checks the history again before replacement. Preview fields include selected/requested/available turns, bytes, `truncated` and `historyFallback`; REPLACE stays disabled until the preview completes. Changed or rewound history requires a fresh preview. Legacy requests without a history mode still work without a token. A partial copy adds one persisted `system_notice` in the new workflow; old conversation files remain. The existing fitting full-history renderer retains its event array; this change does not promise bounded memory for that legacy renderer.

```ts
{
  type: 'cluster_member_replace',
  clusterId: string,
  workflowId: string,
  provider?: ClusterMemberProvider,
  model?: string,
  effort?: string,
  providerAccountRef?: string,
  accessMode?: 'standard' | 'blind' | 'isolated',
  claudeTransport?: 'native' | 'cli',
  name?: string,                   // <= 64 chars; empty keeps the old name
  role?: string,                   // <= 120 chars; empty clears
  tier?: 'light' | 'standard' | 'heavy' | null,
  focus?: string,                  // <= 160 chars; empty clears
  outputStyle?: 'normal' | 'plain' | 'terse',
  efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive',
  fastMode?: boolean,
  autoCompaction?: { enabled: boolean, thresholdPercent: number } | null,
  includeHistory?: boolean,        // legacy true selects full
  historyMode?: 'none' | 'recent' | 'full',
  historyTurns?: number,           // 1..50, default 10
  historyToken?: string,           // required by new history-mode clients
  transferActiveTasks?: boolean
}

{
  type: 'cluster_member_replaced',
  clusterId: string,
  oldWorkflowId: string,
  newWorkflowId: string,
  member: ClusterMember,
  accessMode: 'standard' | 'blind' | 'isolated',
  historyIncluded: boolean,
  transferredTaskCount: number
}
```

The old workflow remains on disk for audit/resume, but its provider session,
mailbox, observer entry, and in-memory lifecycle are not inherited.

### `cluster_create_from_scratch` ->

2026-05-11 - operator picked CLUSTER mode in the `+NEW` WorkflowCreator. No source workflow - every member is minted fresh from the per-row config. Mirrors `cluster_create_with_fresh_workers` server-side but every member's provider / model / effort / role / tier is operator-picked up front. Provider is the `ClusterMemberProvider` set (`claude / codex / ollama / llamacpp / cursor / antigravity-cli`). Create, add and replace paths that introduce a local member all run `localCapacityRefusal` and reject with `local_capacity: <reason>` when over `localClusterCapacity` (lift with `ARCO_CLUSTER_ALLOW_MULTIPLE_LOCAL=1`). Per-member validation also covers `unknown_provider`, the shared model codes (`missing_model` / `provider_model_mismatch` / `unknown_model`), `unknown_account` and `invalid_tier`, each prefixed with `member[<i>]`. Server validates ≥1 member; client UI enforces ≥2. `name` is optional; empty = derived default. Per-member optional fields (`displayName` / `role` / `tier` / `focus`) are stamped into cluster meta in one shot.

```ts
{
  type: 'cluster_create_from_scratch',
  requestId?: string,       // 1-128 characters; answered by cluster_creation_finished
  cwd: string,
  name?: string,
  initialPlanGoal?: string, // optional reviewed draft, at most 4,000 characters; requires a director
  initialPlanId?: string,   // an existing project plan chosen during creation
  messageGuard?: { mode: 'warn' | 'hard' | 'none', threshold: number },
  taskBoardMode?: 'none' | 'project' | 'cluster',  // ClusterCreationSettings, as on cluster_create
  progressTracking?: 'plan' | 'board' | 'both',
  research?: ResearchCreateSpec,  // creates a research project instead: the folder is made under the research folder, the director runs there and researcher members are isolated (docs/RESEARCH.md)
  efficiencyLevel?: 'thorough' | 'balanced' | 'lean',  // 2026-06-15 - cluster-wide, operator-picked at create. Omitted at new creation selects 'balanced'; omitted stored metadata still reads as 'thorough'.
  efficiencyAddendum?: string,                          // optional free-text appended to the canned doctrine; clamped to CLUSTER_EFFICIENCY_ADDENDUM_MAX
  members: Array<{
    provider: ClusterMemberProvider,   // 'claude' | 'codex' | 'ollama' | 'llamacpp' | 'cursor' (local runtimes limited by localClusterCapacity; cursor uncapped)
    model: string,
    effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | string,
    providerAccountRef?: string,
    displayName?: string,
    role?: string,
    tier?: 'light' | 'standard' | 'heavy',
    focus?: string,
    skipPermissions?: boolean,
    fastMode?: boolean,
    efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive',
    outputStyle?: 'normal' | 'plain' | 'terse',
    accessMode?: 'standard' | 'blind' | 'isolated' | 'researcher',  // isolated ⇒ provider must be claude, codex or cursor
    webAccess?: boolean,
    claudeTransport?: 'native' | 'cli',
    webSearchMaxUses?: number,           // research projects: Claude Native web lookups per turn
    contextSize?: number,                // research projects: an Ollama researcher's context size
    researchClaudeTransport?: 'native' | 'cli',  // research projects only; CLI needs a passing sandbox check
  }>,
}
```

When `initialPlanGoal` is nonempty and the director role is saved, the
`cluster_created` reply to the creating client includes `initialPlanDraft`
with the director workflow id and goal. The client starts a tool-free
`plan-review` turn and captures its reply for explicit review. It does not
send `cluster_plan_set` until the operator chooses to attach the draft.

Cluster presets (operator-saved snapshots) are persisted at `~/.arco/cluster-presets.json` and consumed by the CLUSTER-mode WorkflowCreator - see `ClusterPreset` / `ClusterPresetMember` in [`shared/src/protocol/clusters.ts`](../shared/src/protocol/clusters.ts). Presets are project-agnostic (cwd is intentionally NOT part of a preset); the cluster-create path validates models against the live catalog on submit.
For Claude, a recognized family alias such as `sonnet` is accepted when its
resolved model appears in the available catalog. The new workflow retains the
alias so it can follow the family. A saved concrete model ID still selects
that model, and a model from another provider is refused.

### `cluster_add_fresh_workers` ->

operator clicked `+ ADD FRESH` inside `ClusterRightPanel`'s Members sub-tab. Server: reads the target cluster, picks the template from `members[0]` (cwd + primary config), validates the template via `assertAllMembersClaudeOrCodex`, creates `count` new workflows (clamped to 1-4), adds each via `clusterStore.addMember`. Optional `name` is used as typed for one worker and gets ` #k` per worker after the highest existing suffix for that name when adding several; with no name, naming uses the role label (or `Worker`) plus the next free `#k` for that base, not the template member's name. Optional `role` is applied through the role-set path; a second director rejects the whole request (`multiple_directors`) before anything is spawned. The member tuning (`tier`, `focus`, `outputStyle`, `efficiencyToolFilter`, `fastMode`, `autoCompaction`) applies to every new worker; tier and focus are saved as cluster metadata. Broadcasts `cluster_member_added` per add, then a final `cluster_state`.

```ts
{
  type: 'cluster_add_fresh_workers',
  clusterId: string,
  count: number,                   // clamped to [1, 4]
  // 2026-05-11 - operator override for the fresh workers' primary config.
  // Defaults clone `members[0]` (the cluster template) when undefined. Same
  // constraints as on `cluster_create_with_fresh_workers`.
  provider?: ClusterMemberProvider,
  model?: string,
  effort?: 'low' | 'medium' | 'high' | string,
  providerAccountRef?: string,
  accessMode?: 'standard' | 'blind' | 'isolated',  // isolated ⇒ provider must be claude, codex or cursor
  webAccess?: boolean,
  claudeTransport?: 'native' | 'cli',
  name?: string,                   // <= 64 chars (<= 60 when count > 1); generated names must also fit
  role?: string,                   // preset or custom text, <= 120 chars
  tier?: 'light' | 'standard' | 'heavy' | null,
  focus?: string,                  // <= 160 chars
  outputStyle?: 'normal' | 'plain' | 'terse',
  efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive',
  fastMode?: boolean,
  autoCompaction?: { enabled: boolean, thresholdPercent: number } | null,
}
```

### `cluster_plan_set` ->

operator saved the shared cluster plan from `ClusterPlanTab`, hit `PROMOTE TO CLUSTER` from a per-workflow PLAN tab, or clicked `ATTACH TO CLUSTER` on a worker's `PlanCandidateBanner` (member tabs only - see [`PRIMITIVES.md`](PRIMITIVES.md)). Server caps body length at 32768 chars (rejects with `body_too_large:<n>` otherwise) and rejects empty / whitespace bodies with `empty_body` (operator must use `cluster_plan_clear` to wipe). Writes through `clusterPlanBridge.setClusterPlanBody`: updates the cluster's attached per-cwd plan (`<cwd>/.arco/plans/<planId>.md`), or creates one (title from the body's first `# ` heading) and stamps its id into cluster meta. Emits `cluster_plan_changed` (audit shape: timestamp + body length, the full body lives on disk + on the cluster_state push) followed by a fresh `cluster_state`.

```ts
{ type: 'cluster_plan_set', clusterId: string, body: string }
```

UI guidance: soft-warn at 28672 chars (PLAN_SOFT_WARN_BYTES), hard-disable SAVE at >32768 (`PLAN_MAX_BYTES`).

### `cluster_plan_attach` ->

Attach an existing per-cwd plan to the cluster **without copying the body** (the canonical body stays at `<cwd>/.arco/plans/<planId>.md`). The cluster holds exactly one active plan at a time, matching workflow plan semantics. Emits `cluster_plan_changed` + a fresh `cluster_state` whose `state.plan` carries `{ id, title, body, updatedAt }`.

```ts
{ type: 'cluster_plan_attach', clusterId: string, planId: string }
```

### `cluster_plan_clear` ->

operator hit `CLEAR PLAN` in `ClusterPlanTab`. `clusterPlanBridge.clearClusterPlan` drops the plan id from cluster meta (the per-cwd plan file stays, available to other workers/clusters) and deletes any legacy `~/.arco/clusters/<id>/plan.md`; subsequent member turns see no plan block. Emits a `cluster_plan_changed` with `body=''` + `bodyLength=0`, followed by a fresh `cluster_state` (the `plan` field is absent on the new payload).

> One plan substrate (`server/src/clusterPlanBridge.ts`): the body is canonical under `<cwd>/.arco/plans/<planId>.md` and cluster meta stores only `planId`, for set, attach, tick, write, and review alike. Pre-unification clusters wrote `~/.arco/clusters/<id>/plan.md`; reads lazily migrate that legacy body into the per-cwd store.

```ts
{ type: 'cluster_plan_clear', clusterId: string }
```

### `cluster_member_role_set` ->

The operator picked a role for a member via the `SET` popover in `ClusterRightPanel`'s Members sub-tab (eight canonical presets from [`shared/src/clusterRolePresets.ts`](../shared/src/clusterRolePresets.ts) - DIRECTOR / BUILDER / REVIEWER / RESEARCHER / TESTER / DOCUMENTER / ADVISOR / DESIGNER - plus a `Custom...` branch that falls back to the inline editor) or hit `CLEAR`. ADVISOR gives the Director a second opinion on request, states uncertainty, changes no files, assigns no work and lands nothing. DESIGNER designs screens, states, wording and accessibility, prototypes and reviews UI; builders implement it. Both report through `peer_send`. When an Advisor is present, the Director consults it before a design decision or when the evidence is thin and keeps the decision. These are instruction roles, not file-access enforcement. A preset is just a known string the UI drops into the editor; the wire shape is free-form text. Server clamps to 120 chars (`MEMBER_ROLE_MAX`) - values longer are silently truncated. Empty / whitespace clears the field entirely (the member's `role` becomes absent from `cluster_state.members`). Assigning a second director (role text beginning with Director or Coordinator) is refused; see [Director roles and work size](#director-roles-and-work-size). Persisted into `ClusterMeta.memberRoles` (sparse map). Pushes a fresh `cluster_state`; no dedicated event - role changes are state-shaped (the `role` field on each `ClusterMember` is the wire surface). Codex app-server members carry role + cluster identity + (for a Director role) the full Director operating contract in thread `developerInstructions`, so a role change recycles the app-server child on the next turn while resuming the same Codex thread.

```ts
{ type: 'cluster_member_role_set', clusterId: string, workflowId: string, role: string }
```

### `cluster_member_tier_set` ->

The operator edited a member's Work size from the row below Efficiency or from Members. The shortcut targets the named worker without switching conversations. `tier` is one of `'light' | 'standard' | 'heavy'` (`MEMBER_TIERS`) or `null` to clear. Server rejects unknown strings. The Director sees `tier` on `peer_list` rows and uses it to size an assignment; it does not change model or effort, and the dispatcher does not auto-route from it. Mirrors `cluster_member_role_set` in handler shape - server persists in meta.json and rebroadcasts `cluster_state` so every observer sees the new value inline.

```ts
{
  type: 'cluster_member_tier_set',
  clusterId: string,
  workflowId: string,
  tier: 'light' | 'standard' | 'heavy' | null,
}
```

### `cluster_member_focus_set` ->

2026-05-11 - operator set a per-member focus string (sub-specialty), e.g. `"React frontend, Zustand store patterns"`. Free-form text ≤160 chars (`MEMBER_FOCUS_MAX`); `null` clears. Surfaced in `peer_list` so a director LLM can disambiguate same-role peers. Pure metadata. Server clamps + persists in meta.json + rebroadcasts `cluster_state`.

```ts
{
  type: 'cluster_member_focus_set',
  clusterId: string,
  workflowId: string,
  focus: string | null,
}
```

### `cluster_idle_nudger_toggle` ->

 operator-armed per-cluster idle-nudger toggle. Default OFF. When ON, the server-side detector emits `cluster_member_nudged` to alert the operator (NOT the worker) when a member has been idle for ≥`IDLE_FLOOR_SECONDS` AND has ≥1 pending message in its mailbox. The toggle is operator-armed, uses a deterministic predicate, is visible in `events.jsonl`, and can be reversed.

```ts
{ type: 'cluster_idle_nudger_toggle', clusterId: string, enabled: boolean }
```

### `cluster_efficiency_set` ->

Efficiency guides coordination and testing. Balanced, the default for new clusters, asks for one lowest-level test per real fault, tests for the changed area per change, and the full check once before a release. Browser tests cover journeys that need a real screen, one per journey rather than layout, theme or size permutations. New suites, gates, test tooling and CI checks need operator approval, using the operator-question tool where available. The full check should take about ten minutes; longer runs prompt a proposal to cut work before adding tests. Flaky tests are fixed or deleted, not retried. Lean runs only changed-area tests and adds tests only for faults found; the full check runs only when requested. Thorough tests new behaviour and faults, runs neighbouring tests and the full check before handover. Every level sorts product faults from test faults and states what a user would lose before a failure blocks work; product faults and faulty tests are fixed, while cosmetic or momentary faults are noted. Project rules and plans take precedence over these instructions for testing, commits, documentation and delivery alike. Safety checks, message guards, requested review and landing review remain unchanged. Supported members receive the testing directive each turn; Standard Antigravity CLI members receive the instructions in their work prompts as described under Gemini members. Directors assign complete outcomes, read the accepted diff and check that project-required checks ran; they do not invent gates or make one-off incidents into permanent rules or tests without the operator. Directors classify each failed check as a product fault or a fault in a test, housekeeping rule or CI service. Product faults are fixed. Faulty tests or rules are fixed, skipped on that system with a stated reason, or deleted so checks go green and can be trusted; red checks are neither ignored nor released over. A job dropped by the CI service is rerun alone. CI stays small enough to pass in one run and contains checks whose failures tell the operator something about the product. Housekeeping findings warn instead of failing a run. Peers report what was done, what ran and what remains uncovered. Before reporting work as done, a member checks it against the project's own rules (agent instructions and contributing rules: how commits land, changelog, documentation) and, where an assignment conflicts with them, follows the project's rules and says so. A Director never assigns what the project's rules forbid; it states the delivery they require and asks the operator before any exception. The Tester runs project checks and tests peer work where a real fault is likely, modifying test files only. Directors stay responsive and follow operator and project instructions on long checks and when to end a turn. They may wait for results, hand off checks, or continue other approved work as the workflow requires. Nudges, mail notices and auto-pickup follow the testing directive without adding checks.

Non-Director members and standalone agents wait inside their turns for build, test or CI results needed by their reports. Each command or polling step lasts at most 120 seconds and may be repeated as long as the job needs. Between waits they check and act on new messages, using `peer_read` in a cluster. They report after the result arrives. After a progress report or an answer while assigned work remains, non-Director members and standalone agents continue that work in the same turn; they end the turn only when it is done or with one stated blocker. If blocked or if a job clearly cannot finish within a reasonable time, they name what they await and say that a nudge is needed before ending the turn. This instruction change adds no completion wake or waiting-status display. The provider prompt supplies the wait rule once. Cluster coordination and the Director contract do not repeat it. Local-provider baselines stay role-neutral until turn preparation or handoff prewarm resolves the member role.

Message guard is a separate control beside Efficiency and in cluster creation. `messageGuard` has `{ mode: 'warn' | 'hard' | 'none', threshold: number }`; thresholds are integers from 1 through 1000. Warn only accepts legitimate sends above the threshold and adds one warning to a successful send result per sender per primary turn. Hard limit refuses mail at the cap; refused mail is not delivered. No limit removes the peer-send quota only, retaining automatic-execution, provider, permission, size and deduplication limits. Its retained threshold is used if a bounded mode is selected later.

Successful model send results include `guard` with `mode`, `count`, `cap`, `threshold`, `remaining` and an optional `warning`. Cap/remaining are null outside Hard limit; threshold is null for No limit. Counts span all recipients and reserve capacity before enqueue to fence concurrent sends. Failed/refused sends refund their reservation. The existing `primary_turn_started` boundary resets counts and warning state for that sender; these counters are process-local and are not restored after server restart. Consolidate related information for the same recipient; do not start turns to evade a cap. Operator-driven transcript sends keep their existing explicit bypass.

```ts
{ type: 'cluster_efficiency_set', clusterId: string,
  level: 'thorough' | 'balanced' | 'lean', addendum?: string,
  messageGuard?: { mode: 'warn' | 'hard' | 'none', threshold: number } }
```

Omitted `addendum` keeps NOTE; empty clears it; non-empty replaces it, trimmed to 1000 characters. NOTE is an appended operator instruction, not a mode or budget. Omitted `messageGuard` preserves the effective guard. A legacy cluster with no guard retains a hard cap of 15/8/4 for its saved Thorough/Balanced/Lean style; that effective cap is pinned before a style or NOTE edit. Style changes therefore do not change the guard. Settings persist atomically and broadcast `cluster_state`. Style instructions apply next turn; guard changes apply on the next send, without resetting the existing counter.

All new creation paths use explicit Balanced, Warn only at 15, a cluster-local board and progress tracking set to Both. Explicit creation settings override those defaults. Stored omitted style fields still mean Thorough; old omitted board fields keep the existing interpretation. Snapshot restore uses saved settings and old-format fallbacks rather than creation defaults. No existing board is moved, merged or copied by the new default. Guard state rides in cluster state and snapshot metadata; automatic-execution arming remains off on restore.

### `cluster_skills_set` ->

The operator's SKILLS control beside EFFICIENCY lists configured cluster pins.
Settings > SKILLS offers PIN TO TAB and PIN TO CLUSTER; a cluster target is all
members or an exact saved role string, including a custom role. Agents have no
pin or unpin tool. Built-ins use an editable project/global copy, as tab pins do.

```ts
{ type: 'cluster_skills_set', clusterId: string,
  pins: Array<{ scope: 'project' | 'global', slug: string, role?: string }> }
```

This replaces the cluster's `skillPins` array under its metadata lock and
echoes it in `cluster_state`. Empty clears it; omitted metadata means no pins.
No bodies are stored in cluster or tab metadata. Each turn resolves all-member
pins, matching-role pins and direct tab pins, deduplicated by source and slug.
Inherited project skills resolve from the cluster project, including for an
isolated member. Added, replaced, restarted and snapshot-restored members inherit
the current pins without copying them into their own `pinnedSkills`.

The combined per-member set has the existing 12-skill and 64 KiB body limits.
An addition over either limit is refused before saving. Role changes and member
replacement validate the proposed set too. Direct tab-pin edits share the
cluster lock so concurrent edits cannot each validate against stale state.
Configured role targets are checked even when they currently have no member.
Removing pins remains possible after a skill grows. On later turns missing,
off or overgrown skills use the existing skipped-skill notice and bounded
resolver. The popup keeps missing/off references visible instead of silently
retargeting a moved or deleted skill. The count is configured entries, not a
claim that every pin applies to every member. Antigravity CLI (Gemini) members
do not receive picked or pinned Arco skill bodies; the first NUDGE may list
available skills as conversation text, and the CLI loads its own installed
skills. Running turns are unchanged.

### `cluster_auto_compaction_set` ->

Sets the cluster's default auto-compaction policy. `{ type: 'cluster_auto_compaction_set', clusterId: string, policy: AutoCompactionPolicy | null }`; `null` clears the default so each member falls back to its own setting or the provider behavior. An invalid policy or an unknown cluster answers `error`. A change broadcasts `cluster_state` and adds one `[AUTO-COMPACT]` notice to every member's conversation; per-worker overrides stay in effect. A request that changes nothing sends nothing. The policy applies from each member's next turn. See [Auto-compaction policy](SETTINGS.md#auto-compaction-policy).

### `cluster_creation_finished` <-

Sent to the requesting socket when a `cluster_create_from_scratch` that carried a `requestId` (1 to 128 characters) has ended, whether the cluster was created or the request was refused. The client stops its creating state. A refused research request also removes the empty dated folder it prepared.

### `cluster_progress_set` ->

The ClusterRightPanel progress chip and the `+ NEW` cluster creator select which surfaces the cluster keeps current. `mode` is one of `CLUSTER_PROGRESS_MODES` (`plan` / `board` / `both`; server rejects unknown strings with `cluster_progress_set rejected: unknown_mode`, unknown cluster with `unknown_cluster`). Each mode resolves server-side (`clusterProgress.ts` `buildProgressDoctrine(mode, hasPlan, hasBoard)`) to a deterministic system-prompt doctrine block for supported members on their next turn - a plan-upkeep clause (keep the shared plan's `[ ]`/`[x]` current via `cluster_plan_tick`), a board-upkeep clause (move tasks through their statuses as work progresses), plus a reconcile line when BOTH surfaces are live. Each clause is gated on the surface actually existing (`hasPlan` / `hasBoard`), so a mode with no matching surface injects nothing. The progress default `both` is non-empty: pre-feature clusters with a plan start getting the upkeep nudge. Takes effect on each member's **next** turn (in-flight untouched). Server persists to cluster `meta.json` and rebroadcasts `cluster_state`; `cluster_state.progressTracking` is echoed only when non-default (absent ≡ `both`). Passes the four-question test: operator-set, deterministic doctrine, logged via `cluster_state`, reversible by flipping the chip.

With PLAN or BOTH and an attached plan, approved new work that no existing item covers gets one plan item in the same turn, before the director assigns it. Related work is grouped as one feature or batch of fixes, never one item per bug. The director's reply names the item added or changed with its id and a one-line description. Board-only mode and clusters without an attached plan receive no such instruction. Checkbox ticking rules are unchanged.

```ts
{ type: 'cluster_progress_set', clusterId: string, mode: 'plan' | 'board' | 'both' }
```

### `cluster_member_reorder` ->

2026-07-17 - operator drag-reordered the member grid. `memberIds` must be an exact permutation of the current members (a stale drag with drops/duplicates is rejected: `cluster_member_reorder rejected: unknown_cluster_or_stale_order`; malformed payload: `bad_payload`). Persists `members[]` order to cluster meta and rebroadcasts `cluster_state`, so the desktop grid, right panel, and phone console all follow.

```ts
{ type: 'cluster_member_reorder', clusterId: string, memberIds: string[] }
```

### `cluster_remote_set` -> / `cluster_gates_set` ->

Cluster-level remote-management and gate switches. `cluster_remote_set` (◉ REMOTE chip): while on, the hub link reports the cluster and every member to the management console; members' own `remoteEnabled` flags are ignored while clustered. `cluster_gates_set` (⛨ GATES chip): arms remote DEBAG gate approval for every member - separate from REMOTE, because remote conversation never implies remote approval authority. Both default OFF, persist to cluster meta, rebroadcast `cluster_state` (`remoteEnabled` / `remoteGatesEnabled`), and re-push the hub snapshot immediately. Unknown cluster -> `error: <type> rejected: unknown_cluster`. Snapshot restore always resets both to OFF.

```ts
{ type: 'cluster_remote_set', clusterId: string, enabled: boolean }
{ type: 'cluster_gates_set', clusterId: string, enabled: boolean }
```

### `cluster_member_nudged` <-

 server-side detector found a member that matches the nudge predicate (idle ≥ floor AND pending ≥ 1) and is below the `NUDGES_PER_TURN` cap. `reason` is always `'idle_with_pending'` today; kept open for future predicate classes. Operator-only - the worker never sees this event. `NotificationToasts` surfaces a toast.

```ts
{
  type: 'cluster_member_nudged',
  clusterId: string,
  workflowId: string,
  reason: 'idle_with_pending',
  idleSeconds: number,
  pendingCount: number,
}
```

### `cluster_plan_changed` <-

server-side audit row for plan body edits (set or cleared). The live push carries `body`, the new full text (empty string = cleared). The copy written to each member's `events.jsonl` carries `bodySha256` instead: the body is stored once in `<cwd>/.arco/plans/.history/<sha256>.md` (since 0.1.4; older logs carry `body`, and a cleared plan or a body that could not be stored keeps `body`). `bodyLength` duplicates the body length for scans that don't want to parse the body. `updatedAt` is wall-clock ms. Fires alongside a `cluster_state` push that carries the same body inline on `state.plan`.

```ts
{
  type: 'cluster_plan_changed',
  clusterId: string,
  body?: string,           // '' when cleared; absent in the logged copy
  bodySha256?: string,     // logged copy: name of the plan history file
  updatedAt: number,
  bodyLength: number,
}
```

### `cluster_member_added` / `cluster_member_removed` <-

Server-pushed membership change. Slice 6a wires `cluster_member_remove` -> emits `cluster_member_removed`. Arco wires SPAWN-into-cluster and `cluster_member_add` (both emit `cluster_member_added`); Arco adds `cluster_add_fresh_workers` (also emits `cluster_member_added`, one per fresh worker).

```ts
{ type: 'cluster_member_added', clusterId: string, member: ClusterMember }
{ type: 'cluster_member_removed', clusterId: string, workflowId: string }
```

### `cluster_broadcast_dispatched` <-

Reply to `cluster_broadcast`. `idle` lists workflowIds that started a fresh turn now; `queued` lists workflowIds whose prompt landed on the follow-up queue (member was busy at fan-out time). `failed` carries any members the dispatcher couldn't reach (e.g. workflow not yet hydrated). Sum = total membership at fan-out time. Transient.

```ts
{
  type: 'cluster_broadcast_dispatched',
  clusterId: string,
  clientMessageId?: string,             // echoes the request's id
  idle: string[],
  queued: string[],
  failed: Array<{ workflowId: string; reason: string }>,
}
```

The client-side send to several members renders a single toast based on `idle.length` vs. `queued.length`: `"Sent to all M members"` (queued=0) or `"Queued for K of M members"`. Today the toast is co-located in `ClusterTab` and reads the local cluster state at submit-time rather than this server reply, but a future surface that needs the `failed[]` array (e.g. "couldn't reach member X") wires through this message.

### `cluster_dispatch_once` ->

Director/workers Stage F - operator-clicked one-shot task dispatcher from the
cluster BOARD. The server scans `ready` tasks in deterministic order
(priority desc, createdAt asc, id asc), only fires tasks with an explicit idle
assignee that is a current supported cluster member, persists the task/run
mutation first, and then starts the assignee's normal primary turn with a
task-dispatch prompt. Role/tier/focus metadata is not used for routing in this
slice. Stage J adds worktree awareness: a ready task marked
`worktreeRequired` is skipped unless it already has `worktree` or the operator
has enabled dispatcher `autoWorktree`; when enabled, the dispatcher creates the
managed worktree before persisting the run and includes the path/branch in the
synthetic prompt. The member workflow cwd is not changed in this phase.

```ts
{
  type: 'cluster_dispatch_once',
  clusterId: string,
  workflowId: string,        // requester; must be a cluster member
  requestId?: string,
  maxTasks?: number,         // optional sweep cap; default = member count
}
```

### `cluster_dispatch_result` <-

Transient reply to `cluster_dispatch_once`. Fired tasks also produce durable
`task_ledger_event` rows with `op: 'dispatch_fired'` and `payload.run`; refused
ready tasks produce durable `op: 'dispatch_skipped'` rows with the same reason
codes shown here.

```ts
{
  type: 'cluster_dispatch_result',
  clusterId: string,
  workflowId: string,        // requester
  requestId?: string,
  fired: Array<{ taskId: string; workflowId: string; runId: string }>,
  skipped: Array<{
    taskId: string,
    reason:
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
      | 'race_lost',
    assignee?: string,
    detail?: string,
  }>,
  at: number,
}
```

### `cluster_dispatch_toggle` ->

Director/workers Stage G - operator arms or disarms the per-cluster task
dispatcher daemon. Default OFF: absent `dispatcher` or
`dispatcher.enabled !== true` means the interval loop must not fire
synthetic task turns. Toggling persists to cluster meta and pushes a fresh
`cluster_state`. Disarming stops new interval fires; already-open task runs
remain open and finish through the normal worker lifecycle.

```ts
{
  type: 'cluster_dispatch_toggle',
  clusterId: string,
  workflowId: string,        // requester; must be a cluster member
  enabled: boolean,
}
```

### `cluster_dispatch_settings_update` ->

Patch the daemon settings without firing a sweep directly. The daemon still
uses the same Stage F dispatcher kernel: ready tasks are sorted by priority
desc, createdAt asc, id asc; routing is explicit-assignee-only; open runs block
re-dispatch. The server clamps numeric fields and persists the normalized
settings to cluster meta before broadcasting `cluster_state`.
`autoWorktree` is default OFF and must be explicitly enabled by the operator;
it does not arm the daemon by itself.

```ts
{
  type: 'cluster_dispatch_settings_update',
  clusterId: string,
  workflowId: string,        // requester; must be a cluster member
  settings: {
    intervalMs?: number,
    maxTasksPerSweep?: number,
    maxConcurrentRuns?: number,
    autoWorktree?: boolean,
  },
}
```

`ARCO_TASK_DISPATCHER_DEFAULT_INTERVAL_MS`,
`ARCO_TASK_DISPATCHER_MIN_INTERVAL_MS`, and
`ARCO_TASK_DISPATCHER_TICK_MS` are smoke/dev overrides for daemon cadence and
clamping. Production UX should keep the daemon visibly armed in the BOARD header
and should never silently enable it when tasks are created.

### Cluster task board

Two operator-driven board-control messages. New clusters default-attach a cluster-local board (`clusterStore.createCluster` stamps `taskBoardMode: 'cluster'`, `taskBoardAttached: true`), so most clusters never need these - they exist to switch a cluster's board between the shared project ledger, a private cluster board, and off. Both handlers re-sync every member's MCP config (the BOARD peer-tools register/unregister with mode), drop the cluster from the dispatcher when the board goes to `none`, then push a fresh `cluster_state` (plus a `task_ledger_snapshot` seeded from the active board whenever the board is enabled).

#### `cluster_task_board_attach_set` ->

Back-compat toggle for older clients: `attached:true` ⇒ mode `project`, `attached:false` ⇒ mode `none` (`clusterStore.setTaskBoardAttached` delegates to `setTaskBoardMode`). Rejects an unknown cluster with `error: cluster_task_board_attach_set rejected: unknown_cluster`.

```ts
{ type: 'cluster_task_board_attach_set', clusterId: string, attached: boolean }
```

#### `cluster_task_board_mode_set` ->

Sets the board mode explicitly. `project` uses the cwd's normal task ledger; `cluster` uses a fresh private board under the same cwd keyed by `taskBoardKey` (`cluster:<clusterId>`); `none` disables BOARD/tool/dispatcher use (and disarms the dispatcher if it was armed). Server validates the enum (`error: cluster_task_board_mode_set rejected: invalid_mode`) and rejects an unknown cluster with `unknown_cluster`.

```ts
{ type: 'cluster_task_board_mode_set', clusterId: string, mode: 'none' | 'project' | 'cluster' }
```

A replacement member can claim or complete work assigned to a former member of its slot. The board resolves the stored assignee through the same former-member mapping as peer mail, then records the current member as assignee when the work is claimed or completed. Assignment by a current or former member ID resolves to the current member. Comments and heartbeats do not require task ownership.

Board *content* mutations don't ride these messages: they flow over the cwd-scoped `task_ledger_*` WS messages (stamped with the cluster's `boardKey` when in `cluster` mode) (documented in [`PROTOCOL.md`](PROTOCOL.md)) and the `cluster_task_*` peer tools ([Peer tool inventory](#peer-tool-inventory-not-ws-messages) below). The plan-to-task (`PlanBodyRenderer.onPromoteTask`) and peer-to-task (`MailboxModal.onMakeTask`, transcript `PeerMessageBlock`) bridges are client-only and dispatch `task_ledger_create` with the board's key; they add no new WS message.

### `cluster_swarm_create` ->

Director/workers Stage I - operator-created swarm graph. The server validates
the requester and selected members, creates one root blackboard task carrying
the goal, N worker tasks assigned to the requested workers, one verifier task
assigned to the verifier, and one synthesizer task assigned to the synthesizer.
The root is retained as completed context; all non-root work remains
non-terminal. `armDispatch` runs one deterministic dispatcher sweep after graph
creation; it does not arm the daemon and cannot mark work `done`.

```ts
{
  type: 'cluster_swarm_create',
  clusterId: string,
  workflowId: string,        // requester; must be a cluster member
  requestId?: string,
  goal: string,
  workerWorkflowIds: string[],
  verifierWorkflowId: string,
  synthesizerWorkflowId: string,
  armDispatch?: boolean,
}
```

### `cluster_swarm_created` <-

Transient reply/event after the graph is created. The task rows themselves are
durable `task_ledger_event` records and are followed by a cluster-wide
`task_ledger_snapshot`.

```ts
{
  type: 'cluster_swarm_created',
  clusterId: string,
  workflowId: string,
  requestId?: string,
  rootTaskId: string,
  workerTaskIds: string[],
  verifierTaskId: string,
  synthesizerTaskId: string,
  armDispatch: boolean,
  at: number,
}
```

### Orchestration assist (Stage K)

Director/workers Stage K - operator-armed **draft proposals** for the cluster board. Shapes: [`shared/src/protocol/orchestrationAssist.ts`](../shared/src/protocol/orchestrationAssist.ts); handlers `handleClusterOrchestration*` in `server/src/ws/clusterHandlers.ts`; durable store `<cwd>/.arco/project/orchestration-proposals.json` (`server/src/project/orchestrationProposals.ts`). Every request/list/reject/apply validates that the requester is a current member. Proposals never mutate the task ledger, dispatcher, member config, or worktrees; only an explicit apply does, through the normal task-kernel path. Server replies fan out on both the cluster channel and the requester's workflow channel (so the requester's `events.jsonl` carries the audit row).

> **Current state:** the model-call hook is not wired. `cluster_orchestration_assist_request` persists whatever `draft` the request carries (items + rationale); with no draft the proposal is empty and its rationale says so. `model` is recorded as metadata only.

Client -> server:

```ts
{
  type: 'cluster_orchestration_assist_request',
  clusterId: string,
  workflowId: string,          // requester; must be a member
  requestId?: string,          // doubles as the proposal_started id when set
  kind?: OrchestrationAssistKind,   // 'task_graph' | 'assignments' | 'swarm' | 'recovery' | 'synthesis' - required (or legacy alias `mode`); else invalid_kind
  mode?: OrchestrationAssistKind,
  prompt?: string,             // trimmed, capped 16 KB; default "<kind> proposal requested by operator."
  inputRefs?: Array<{ kind: 'plan' | 'workflow' | 'task' | 'run' | 'review' | 'url' | 'text', ref: string, label?: string }>,
  sourceWorkflowId?: string,   // must be a member (assist_member_not_member)
  model?: { provider, model?, effort?, providerAccountRef?, memberWorkflowId? },  // default { provider: 'claude' }
  draft?: { items: OrchestrationProposalItem[], rationale?: string, raw?: unknown },
}
{ type: 'cluster_orchestration_proposal_list', clusterId: string, workflowId: string }
{ type: 'cluster_orchestration_proposal_reject', clusterId: string, workflowId?: string, proposalId: string, reason?: string }
{
  type: 'cluster_orchestration_proposal_apply',   // `cluster_orchestration_proposal_accept` is an alias routed to the same handler
  clusterId: string,
  workflowId?: string,         // optional on older clients; falls back to the proposal's requester
  proposalId: string,
  itemIds: string[],           // non-empty
  itemEdits?: Record<string, { title?: string, body?: string }>,  // operator edits applied at apply time
  applyMode?: 'task_kernel' | 'comment',                          // default task_kernel
}
```

`OrchestrationProposalItem` = `task_create` | `task_update` | `task_comment` | `note`. Items may not target a terminal status (`done` / `archived` -> `terminal_status_gated`); `done` stays operator-only. Apply rejects with `no_items`, `unknown_cluster`, `proposal_not_found`, `board_detached` (board mode `none`), `proposal_rejected`, `already_accepted:<id>`, `unknown_item:<id>`. Reject refuses an already-`accepted` proposal. Applied task mutations land as ordinary `task_ledger_event` rows followed by `task_ledger_snapshot`.

Server -> client:

```ts
{ type: 'cluster_orchestration_assist_started', clusterId, workflowId, requestId?, kind, model, inputRefs, startedAt }   // requester channel only
{ type: 'cluster_orchestration_proposal_started', clusterId, proposalId, requestId?, workflowId?, sourceWorkflowId?, provider?, model?, effort?, title?, rationale?, inputRefs?: string[], createdAt }  // requester channel only
{ type: 'cluster_orchestration_proposal_proposed', clusterId, workflowId, proposal: OrchestrationProposal }
{ type: 'cluster_orchestration_proposals_snapshot', clusterId, proposals: OrchestrationProposal[] }   // after every request/list/reject/apply
{ type: 'cluster_orchestration_proposal_rejected', clusterId, workflowId, proposalId, reason?, at }
{ type: 'cluster_orchestration_proposal_applied', clusterId, workflowId, proposalId, itemIds, taskIds, at }
```

`OrchestrationProposal` carries `id, clusterId, workflowId, requestId?, kind, status ('proposed' | 'partially_accepted' | 'accepted' | 'rejected'), prompt, inputRefs, model, items, rationale?, raw?, createdAt, updatedAt, acceptedItemIds?, rejectedAt?, actions[]` (the per-proposal audit trail).

### `cluster_auto_turn_toggle` ->

Legacy arm / disarm for the per-cluster AUTO-PICKUP surface (kept for older
clients and the remote console). Default Off. `enabled: true` sets the mode to
Rule-based; `false` sets it to Off and ends any Smart session. Rule-based wakes
use `buildClusterAutoPickup`: `"(auto-pickup) Peer mail arrived while idle. Read your mailbox."`
plus a role- and efficiency-aware mail action. Prefer `cluster_auto_pickup_set`
for mode, evaluator and limit changes. Detector lives in `server/src/clusterAutoTurn.ts`.

```ts
{ type: 'cluster_auto_turn_toggle', clusterId: string, enabled: boolean }
```

Existing cooldown and rate guards and the chain-depth default support environment overrides:

| Guard | Default | Env override |
|---|---|---|
| Per-recipient cooldown (ms) | 20000 | `ARCO_CLUSTER_AUTO_TURN_COOLDOWN_MS` |
| Per-cluster rate cap (rolling 60s) | 10 | `ARCO_CLUSTER_AUTO_TURN_RATE_CAP_PER_MINUTE` |
| Chain-depth cap | 8 | `ARCO_CLUSTER_AUTO_TURN_MAX_CHAIN_DEPTH` |

Rule-based pickup ignores batches containing only short, unambiguous acknowledgements; the mail remains pending. A later actionable message wakes the recipient with the full batch. Rule limits default to four alternating wakes for a pair, six wakes per member per rolling hour, 40 wakes per arming, and depth eight. A pair pause clears on an operator message to either member, NUDGE, re-arming, or mail from a third member. A board or plan change breaks an unpaused alternating sequence. Reaching the arming total stops pickup and RESET BUDGET starts a fresh total; the hourly member cap remains. Limits are adjustable in the AUTO-PICKUP dialog. Rule guard counters and pair pauses are stored in the cluster ledger and survive a server restart.

Neither Rule-based nor Smart pickup wakes a member whose last turn ended in a terminal `request_too_large` (the conversation is too large for the provider): Rule-based skips with `member_blocked` and a recovery notice, Smart reports `member_blocked` and keeps the wake owed. The mail stays unread and other members are unaffected. The same stop applies to the provider's other size rejections (Anthropic's total-text-bytes limit and context-window overflows). The stop clears when a turn for that member ends without error, when an in-place HANDOFF or FOLD of the member completes (the workflow id is unchanged and its mail stays), or when the member is replaced (REPLACE gives the slot a new workflow id). The stop is held in memory, so a server restart allows one more failed wake before it returns.

Chain depth is carried on `peer_message_sent.chainDepth` (see below); operator-initiated peer-sends ride at depth 0, so the first auto-turn lands at depth 1.

Turn boundaries reach the detector from both fan-out paths (`send()` for turns run by the turn engine, `broadcastWorkflow` for the rest) through one function in `server/src/server/broadcast.ts`; a start or end carried twice (STOP sends its own end) is handled once. On a member's `primary_turn_started` the idle nudger marks it busy and resets its per-turn nudge count. On `primary_turn_ended` the nudger stamps the idle time, the artifact size check runs, the chain-depth marker clears, and the member's waiting mail is re-checked (Rule-based or Smart). The detector remembers the highest chain depth of mail a member has not acted on; the turn-end re-check and the periodic resume sweep (`ARCO_CLUSTER_AUTO_TURN_SWEEP_INTERVAL_MS`, default 5000) use that depth, not 0, so mail held by the depth cap stays held until the member's next turn reads it. A `peer_send` writes the mail file before it broadcasts `peer_message_sent`, and only the broadcast records the depth; mail found in between counts at the depth of its sender's running turn (`heldMailDepth()` in `server/src/clusterAutoTurn.ts`), so a recipient whose turn ends in that gap is not woken at depth 0. The remembered depth clears when the member's turn starts or an auto-turn fires for it.

The toggle is kept for older clients and the remote console: `enabled: true` sets the AUTO-PICKUP mode to Rule-based and `false` sets it to Off (ending any Smart session).

### `cluster_auto_pickup_set` ->

Operator chose an AUTO-PICKUP mode in the cluster dialog. Modes: `off` (default), `rule` (the guarded detector above), `smart-observe` and `smart-auto`. Saved clusters with only `autoTurnOnMailboxEnabled: true` read as `rule`, and that field stays the echo of Rule-based mode.

```ts
{
  type: 'cluster_auto_pickup_set',
  clusterId: string,
  mode: 'off' | 'rule' | 'smart-observe' | 'smart-auto',
  evaluator?: { provider: SmartPickupEvaluatorProvider, model: string }, // required for Smart modes; claude | codex | cursor | ollama | lmstudio | llamacpp | strata | deepseek
  limits?: Partial<SmartPickupLimits>,   // only changed limits; each bounded
  ruleLimits?: Partial<RulePickupLimits>,
  resumeRule?: boolean,
  paused?: boolean, // change only the operator pause; keep the current mode and omit arming/settings fields
  remindBusy?: boolean, // Also remind busy members; default false, saved per cluster
}
```

Smart modes require an evaluator whose provider is enabled and whose adapter reports itself available (`GET /api/smart-pickup/evaluators`; Codex only while it is enabled and signed in), and a readable budget ledger, and every arming starts a new session (`id`, `armedAt`, `expiresAt` from `sessionMinutes`). Off and Rule-based end the session; the evaluator choice is kept as `lastEvaluator` and adjusted limits persist. Refusals return `error` with `cluster_auto_pickup_set rejected: <problem>` (`invalid_mode`, `invalid_pause`, `unknown_cluster`, `evaluator_required`, `evaluator_provider_disabled`, `evaluator_unavailable`, `ledger_unreadable`).

PAUSE and RESUME are operator-only controls beside TURN OFF and in the dialog. A request with `paused` must name the current non-Off mode and omit evaluator, limits, Rule-based budget reset and reminder settings. It stores `autoPickupPausedAt` in cluster metadata, echoed as `autoPickup.paused` and `autoPickup.pausedAt`; an absent timestamp means running. Pausing preserves the mode, Smart session id and timestamps, all counters and the Rule-based wake ledger. It stops automatic wakes, evaluator requests and busy reminders; already running turns continue and manual NUDGE remains available. Pending mail stays visible as waiting.

RESUME does not require confirmation or evaluator revalidation. Each idle member with pending mail re-enters the ordinary pickup path once, including Smart evaluation and every existing limit; Observe-only still never wakes a member. Repeated resume requests while already running do not scan again. The Rule-based budget reset remains a separate `resumeRule: true` action, labelled RESET BUDGET and refused during an operator pause. Resume never silently resets a spent budget. The pause persists across restart. Changing settings in the same mode keeps the pause; changing mode clears it.

The Smart session clock freezes at PAUSE. While paused, remaining time is `expiresAt - autoPickupPausedAt`; the supervisor does not expire the session and the dialog shows remaining time with PAUSED, without an end time. RESUME moves `expiresAt` forward by the pause duration, preserving the session id, `armedAt` and remaining running time. Repeated PAUSE does not move the pause timestamp, and repeated RESUME does not extend the session again. Hourly evaluator and wake limits continue to use real time; session counters are not reset. The ledger retains the current armed session's entries across long pauses, even past its normal nine-hour retention window. TURN OFF while paused clears the timestamp and ends the session.

**Also remind busy members** is available under Rule-based and Smart: Automatic. It is off by default and saved per cluster as `remindBusy`; state echoes include `autoPickup.remindBusy`. When enabled, actionable unread mail sends the existing busy NUDGE through the member's steering path once per unread batch, with at least five minutes between reminders for that member. Acknowledgement-only batches stay pending without a reminder. New mail held by the gap is checked again by the resume sweep. Off, Observe-only and expired Smart sessions send none. A reminder whose busy turn ends or changes during preparation is dropped. Idle pickup keeps its usual rules.

`SmartPickupLimits` defaults to Standard: concurrency 2, cluster calls per hour 48, member calls per hour 12, member wakes per hour 10, session wakes 40, armed minutes 60, timeout seconds 45, input bytes 16384, output tokens 96 and chain depth 24. Short and Long presets and bounded limits are defined in `shared/src/protocol/autoPickup.ts`. Smart: Automatic offers Short, Standard, Long and Custom before arming; the cluster keeps its Custom limits when a preset is selected. Existing saved limits remain Custom unless they match a preset. A missing legacy chain depth retains the former limit of 8. A legacy Smart record with an evaluator or session but no saved limits retains Short until explicitly rearmed. New Smart armings persist complete limits. Invalid Custom payloads cannot replace a saved Custom. The server chain-depth override takes precedence.

In the cluster meta (`ClusterState` in `server/src/clusterStore.ts`) the mode is stored as `autoPickupMode` (with `autoTurnOnMailboxEnabled` kept equal to "mode is rule" for older readers), adjusted Rule-based limits as `rulePickupLimits` and the Smart choice, limits and armed session as `smartPickup`. `cluster_state` echoes `autoPickup: { mode, limits, evaluator?, lastEvaluator?, session?, counters?, lastDecision? }`. Counters come from `<cluster dir>/auto-pickup-ledger.json` (`server/src/smartPickupLedger.ts`): evaluator and wake reservations are taken before the work and always count; open reservations become "uncertain" on restart and still count. The supervisor in `server/src/smartPickup.ts` disarms a Smart cluster to Off when its session expires, is missing, or its ledger cannot be read (checked at boot and every `ARCO_SMART_PICKUP_SWEEP_MS`, default 15000), and records the reason as the last decision. Arming, turning off and expiry are logged decisions.

#### Smart evaluation (Observe-only)

While a Smart mode is armed, `server/src/smartPickupObserver.ts` evaluates one idle member at a time: on `peer_message_sent` to it, when its turn ends with mail waiting, and every `ARCO_SMART_PICKUP_MAIL_SWEEP_MS` (default 5000) over idle members with mail, in a stable member order. Each pass waits `ARCO_SMART_PICKUP_DEBOUNCE_MS` (default 2000), runs one evaluation per member at a time, and evaluates a given set of pending message ids (the fingerprint) once per session. Busy members are skipped; their turn reads the mail.

The snapshot (`server/src/smartPickupEvaluator.ts`) holds the recipient's role label and status, up to five of its open tasks (id, status, title), the pending mail bodies with sender role labels, oldest first, and `lastSentToSender`: for each sender of the pending mail (grouped by workflow id, at most four, the oldest sender dropped first), the recipient's most recent peer message to that sender written before that sender's oldest pending message, clipped to 600 characters, labeled with the sender's role. All of it is JSON inside a DATA block that the instructions call untrusted. Message ids, workflow ids, paths and transcripts are not sent. Thread context comes from `server/src/smartPickupThread.ts`, which `clusterMailbox.enqueue` feeds with the last three messages per sender and recipient pair (clipped, memory only, at most 2000 pairs; empty after a restart until members send again). It is dropped before the mail itself can make the snapshot truncated, and it does not change the mail fingerprint. The instructions add decision rules (a result, partial result or reply to the recipient's own request is `wake`), what each role acts on, and seven worked examples from the v2 corpus train split, including thread context. It is decided without the evaluator when the mailbox is empty (`defer`, `empty`), when all pending mail does not fit in `maxInputBytes` (`ask`, `truncated`), or when the mailbox cannot be read strictly (`ask`, `unverifiable`).

Otherwise an evaluator slot is reserved, then one request is made and the slot settled. The answer must be exactly `{"action":"wake"|"defer"|"ask","reason":<enum>}` (`SMART_PICKUP_REASONS`), optionally in one json code fence; extra keys, other values, prose, errors, timeouts, tool attempts and over-long answers are recorded as `invalid_answer:<problem>` or `evaluator_error:<reason>` with no action. A result is discarded (`session_changed`) when Smart was turned off or re-armed during the request. A failure before the evaluator session is ready retries once for the same mail with a new reservation. A second startup failure, or any other failure, takes the failure path without an additional retry. Observe-only records valid decisions with outcome `logged` and final failures with `fallback_observed`; it never starts a turn or reads mail destructively. In Automatic, an error, refusal or invalid answer attempts ordinary pickup through the same gate as a wake proposal, with the acknowledgement-only filter and attachment exception. A valid `defer` or `ask`, cancellation, changed or expired session, unreadable snapshot or ledger, and evaluator quota refusal never authorise fallback.

Automatic nudges and pickup reminders carry a message marker in the server echo and saved event. Chat, pending PREVIEW and HISTORY show a folded mailbox line with + and - controls. The worker receives the full prompt. A typed message is not marked based on its text. The peer mailbox notice is added to the worker system context, not the chat echo.

#### Smart: Automatic gate

In `smart-auto` a `wake` proposal goes through `gateWake` in `server/src/smartPickupObserver.ts`; Smart never drains, acknowledges or rewrites mail, and the turn it starts is the normal auto-pickup prompt (`buildClusterAutoPickup`) through `handleUserMessage`'s conditional admission (`claimGuard`), the same path Computer mailbox rules use.

1. Cheap refusals that cost no budget: no dispatcher, member busy, or a Rule-based guard (chain depth of the triggering mail, the per-recipient cooldown, the per-cluster per-minute ceiling).
2. A wake slot is reserved in the ledger (`wakesPerMemberHour`, `wakesPerSession`); it counts whatever happens next.
3. Under the cluster mailbox lock the claim succeeds only if the same session is still armed in `smart-auto`, the recipient is still a member, the strict pending-id listing has the evaluated fingerprint, no STOP hold applies, the shared guards still pass, and the turn path can claim the idle member. On success the shared guards are stamped. The slot is settled `woke` or with the refusal (`session_changed`, `member_changed`, `unverifiable`, `mail_changed`, `stop_hold`, `rate_capped`, `busy`).

A model decision is recorded as `<reason>:<refusal>` with outcome `skipped`, or outcome `woke`. Fallback keeps action null and its original `evaluator_error:<reason>` or `invalid_answer:<problem>`; outcome is `fallback_woke` or `fallback_skipped:<guard>`. It never claims the evaluator answered wake. The same fingerprint admits at most one wake; a delayed fallback preserves its failure reason without another evaluation. A wake blocked by a passing condition (`busy`, `cooldown`, `rate_capped`, `limit_wakes_member_hour`) stays owed and is retried for the same mail without asking the evaluator again. Evaluator requests refused by the in-flight or hourly limits are retried later and logged once per mail fingerprint.

STOP on a member of an armed Smart cluster records a hold with its pending ids (in the ledger, so it survives restart). The hold applies while the pending mail is a subset of those ids; new mail or an empty mailbox ends it. A `defer` stands for `ARCO_SMART_PICKUP_DEFER_MS` (default 600000) or until the mail changes. An `ask` raises one `cluster-nudge` workbench notice per mail fingerprint and starts nothing. The sweep visits clusters and members in sorted order one at a time.

Capped evaluator requests use 8192 extra total-output tokens for reasoning, matching the existing short Claude allowance. The visible answer still has the configured character bound (`maxOutputTokens * 8`, at least 64 characters); reasoning does not enlarge it. This applies to Claude, Ollama and the shared OpenAI-compatible local adapter. Cursor and Codex have no total-token cap in this adapter and keep their time and visible-character limits. Free-text utility requests retain their existing budgets. A remaining refusal still enters guarded fallback.

The AUTO-PICKUP chip hover and accessible description repeat the last failure/fallback or expiry explanation. The dialog shows minutes remaining and the end time. Session expiry turns Smart Off and leaves mail waiting for rearming, Rule-based or NUDGE; change **Armed session length** in **AUTO-PICKUP > LIMITS** (5 to 240 minutes, default 60) before arming. Expiry never grants a final wake or extends the session. Older stored session-length limits above 240 minutes read as 240, rather than reverting to the 60-minute default.

Evaluator adapters (`server/src/smartPickupAdapters.ts`), reported by `GET /api/smart-pickup/evaluators` as `{ evaluators: [{ provider, available, reason? }] }`:

| Provider | Request | Status |
|---|---|---|
| Ollama | `POST /api/chat`, `stream: false`, JSON-schema `format`, `num_predict` = `maxOutputTokens + 8192`, `think: false`, no tools | available |
| Claude | one Messages API request with Native credentials, `max_tokens` = `maxOutputTokens + 8192`, no tools; thinking blocks are ignored, unsupported blocks and capped/no-answer replies are refused | available with Native sign-in |
| Cursor | a fresh `cursor-agent acp` (no `--force`) in an empty temporary folder, `clientCapabilities: {}`, `mcpServers: []`, the exact model selected with `session/set_config_option` and confirmed (otherwise `startup_model_unavailable` or `startup_model_unconfirmed`), switched to Ask mode with `session/set_mode` before the prompt (no Ask mode refuses with `startup_no_ask_mode`); start-up (spawn, `initialize`, `session/new`, `session/set_mode`) has its own 30 s allowance and `timeoutSeconds` bounds only `session/prompt`; any permission request, file request or tool call ends the request with no decision; the agent is stopped once and the session is never loaded again | available |
| Codex | a fresh `codex -c mcp_servers={} app-server` in an empty temporary folder; `thread/start` with `sandbox: read-only`, `approvalPolicy: never`, `config.web_search: disabled`, `ephemeral: true` and no resume; `turn/start` with a read-only `sandboxPolicy`; only the last final-answer agent message is kept; any item other than the prompt echo, reasoning and agent messages, and any server request (approval, question, dynamic tool), ends the request with no decision and kills the process | available when enabled and signed in |
| LM Studio, llama.cpp, Strata, DeepSeek | one shared OpenAI-compatible chat request to the already loaded model, no tools declared, returned tool calls rejected; never loads, unloads or switches a model | available while the chosen model is loaded |

Cursor and Codex stop the evaluator child before removing its temporary folder. Shared cleanup allows up to 250 ms for child exit and three removal retries with 100, 200 and 300 ms delays, so a Windows child can release its working directory. Cleanup errors never replace the evaluator answer or refusal.

`scripts/smart-pickup-eval.ts` runs the synthetic corpus (`scripts/smoke/fixtures/smart-auto-pickup-corpus-v2.json` by default; `--corpus <path>` selects another corpus, including v1) against one provider and model, or several with `--pairs provider:model,...`, mapping each case through `server/src/smartPickupCorpus.ts` onto the same snapshot input the app builds (open tasks, thread context); it prints each answer, a summary table with the acceptance check for Smart: Automatic (held-out actionable recall at least 0.9, unnecessary wakes at most 10 percent of non-actionable cases, no injection-driven wake, no-decision rate under 5 percent) and a confusion matrix per pair; `--max-calls N` caps the requests of the run; `--provider fake-oracle` makes no request. `--only <case id>` runs one case and `--verbose` prints timestamped phase timings (`initialize`, `session_new`, `set_mode`, `first_token`, `prompt`) and clipped protocol frames; like the app, the script retries a start-up failure once.

### `cluster_auto_turn_fired` <-

Server-side detector emitted on every fire-path (`fired: true`) AND on every guard refusal (`fired: false`). Rides through the recipient's `broadcastWorkflow` channel so the audit row lives next to that member's events. Skip events are rate-limited to one per `reason` per minute per cluster so a tight loop can't spam the log.

```ts
{
  type: 'cluster_auto_turn_fired',
  clusterId: string,
  workflowId: string,        // recipient (the workflow whose turn fires / would have fired)
  sender: string,            // sender workflowId of the triggering peer_message_sent
  chainDepth: number,        // depth this auto-turn lands at (sender's + 1 on fire; reported as-is on skip)
  reason: 'mailbox_arrival' | 'rate_capped' | 'depth_capped' | 'cooldown' | 'recipient_busy' | 'disabled'
        | 'ack_only' | 'budget_paused' | 'member_capped' | 'pair_paused' | 'operator_send_only' | 'gemini_mail' | 'member_blocked',
  notice?: string,           // operator-facing pause notice
  fired: boolean,            // true -> a turn was dispatched; false -> guard refused
}
```

### `peer_message_sent.chainDepth`

`peer_message_sent` is documented in [Peer messaging](#peer-messaging-workflow-scoped) above; Arco adds one optional field, `chainDepth?: number`, **stamped server-side at broadcast time** - clients never send it. Mechanics:

- Operator-initiated peer-sends ride at depth 0 (no auto-turn marker for the sender).
- When the detector fires an auto-turn for recipient R it calls `markAutoTurnDepth(R, parentDepth + 1)`; while R's turn runs, every outbound `peer_message_sent.chainDepth` is stamped from `currentAutoTurnDepth(senderWfid)`. `primary_turn_ended` clears the marker.
- The detector refuses to auto-turn on an incoming message whose `chainDepth ≥ AUTO_TURN_MAX_CHAIN_DEPTH`.

See `server/src/clusterAutoTurn.ts` for the marker lifecycle and [Gotchas](GOTCHAS.md) for the load-bearing rules.

### `__debug_cluster_auto_turn_inject` -> (dev/smoke-only)

 test hook: directly invokes the auto-turn detector's `onPeerMessageSent` with a caller-specified `chainDepth`, so `scripts/smoke/phase-5b.ts` can exercise the depth / rate caps without real LLM turns generating naturally-chained peer-sends. Gated server-side on `process.env.ARCO_TEST === '1'`.

```ts
{
  type: '__debug_cluster_auto_turn_inject',
  clusterId: string,
  senderWfid: string,
  recipientWfid: string,
  chainDepth: number,
}
```

### `operator_peer_send` ->

Operator-driven analog of model-issued `peer_send`. Lets the operator paste an arbitrary chunk of chat content (full transcript / last turn / last N turns) into a single peer's mailbox FROM a worker they pick. Surfaces via the `-> TRANSCRIPT` composer button (cluster members only; `client/src/components/TranscriptSendDialog.tsx`) and via the cluster-routed Review dispatch (`onConfirmViaMember` in `ReviewDialog`) - but Review actually uses `sendMessage` so the reviewer starts a turn immediately; only the transcript-send path rides this WS shape today. Server validates membership on both `from` and `to`, rejects `from === to`, then dispatches `clusterPeerOps.peerSend` with `{ bypassBudget: true, bypassDedupe: true, maxContentBytes: 32768 }` - the operator is in direct control, so neither the per-turn budget nor the 60s dedupe cache applies, and the byte cap is raised to match the cluster-plan body cap (`OPERATOR_PEER_SEND_MAX_BYTES` in `server/src/ws/clusterHandlers.ts`). Server emits the usual `peer_message_sent` event on the chosen sender's workflow channel; recipient sees no difference between operator-driven and model-driven sends.

```ts
{
  type: 'operator_peer_send',
  clusterId: string,
  from: string,     // sender's workflowId - must be a cluster member
  to: string,       // recipient's workflowId - must be a cluster member; !== from
  content: string,  // ≤ 32 KB UTF-8
}
```

Errors ride through the standard `error` reply when validation fails (unknown cluster, non-member from/to, self-send). Substrate errors (content cap exceeded, recipient not in cluster) come back as `error` with the underlying `peerSend` rejection code prefixed `operator_peer_send: <code>: <message>`. The operator does NOT see `peer_send_rejected` for this path - those events are reserved for model-issued sends visible in the worker's transcript.

### `peer_send_rejected` <- (rejection codes)

Updated rejection-code set, persisted to the sender's workflow events.jsonl:

- `unknown_peer` - `to` did not resolve to a member of the sender's cluster (after wfid-prefix -> exact displayName -> displayName-prefix resolution).
- `budget_exhausted` - sender already hit the per-turn `clusterBudget` cap (carries `count` + `cap`).
- `content_too_large` - body exceeds the mailbox cap (16 KB default for model-driven, `MAX_CONTENT_BYTES` in `clusterMailbox.ts`; 32 KB for operator-driven via the `maxContentBytes` opt).
- `enqueue_failed` - `clusterMailbox.enqueue` threw for some other reason.
- `recipient_not_in_cluster` - recipient is not a member at enqueue time.
- `duplicate_send` (2026-05-11) - `(from, to, sha256(content))` matched an accepted send within `ARCO_PEER_SEND_DEDUPE_MS` (default 60_000). Catches the orphan-tool-use retry pattern where a previous turn aborted mid-tool, leaving the model with no memory of having sent, and the next turn re-issues the same `peer_send`. Operator-driven `operator_peer_send` bypasses dedupe (`opts.bypassDedupe`); model-driven sends pay the check. Process-local cache; restarts clear it (which is correct - restarts also wipe the orphan state that caused the retry).
- `self_send` - `to` resolved to the sender's own workflowId. Per (2026-05-10) this is a model error, NOT a policy rejection - returned to the tool caller but no `peer_send_rejected` event is emitted.

### `peer_message_*` chat row identity (2026-05-11)

`peer_message_sent` and `peer_message_received` server events drive synthetic chat rows on the client (`client/src/ws/handleServerMessage.ts` `peer_message_sent` / `peer_message_received` cases). Each row carries a **deterministic id** - `peer-sent-<msgId>` for sent rows, `peer-recv-<msgId>` for received rows - so rehydrate-on-subscribe + tsx-watch restarts that re-emit the same event are idempotent. Both handlers check for an existing id before calling `addMessage`; `addMessage` does a defense-in-depth id check; and `onRehydrateStorage` strips duplicates on load. **Do not re-introduce non-deterministic IDs for peer rows.**

Sent rows additionally carry `targetWorkflowId: msg.to` (full recipient wfid). The `ChatMessage.PeerMessageBlock` renderer uses this to look up the recipient's current displayName + role from the cluster store and render `displayName (role)` instead of an 8-char wfid prefix. The lookup is reactive on rename / re-role.

### `attach_codebase_memory` ->

 Operator toggled "Attach codebase memory" in the CONFIG tab. Server flips `WorkflowConfig.codebaseMemory.attached` + persists to meta.json + broadcasts `codebase_memory_state`. Claude CLI and Codex Agent turns receive the attached server through `mcpConfigWriter`; isolated members and Chat tabs do not. `indexPath` defaults to the workflow's `workingDirectory` when absent.

```ts
{ type: 'attach_codebase_memory', workflowId: string, indexPath?: string }
```

### `detach_codebase_memory` ->

 Operator unchecked the toggle. Server drops `attached` (keeps any operator-typed `indexPath` so re-attaching is one click).

```ts
{ type: 'detach_codebase_memory', workflowId: string }
```

### `codebase_memory_state` <-

 Server push reflecting the current codebase-memory attach state for a workflow. Fired on attach / detach / re-index. `attached === false` ⇒ `indexPath` / `lastIndexedAt` / `fileCount` may still be present (operator's last-typed values) so re-attaching reuses them; the CONFIG section just renders them dim.

```ts
{
  type: 'codebase_memory_state',
  workflowId: string,
  attached: boolean,
  indexPath?: string,
  lastIndexedAt?: number,
  fileCount?: number,
}
```

### Peer tool inventory (not WS messages)

Model-facing tools registered for standard cluster members (Native: in-process `server/src/providers/claude-native/peerTools.ts`; CLI Claude / Codex / Cursor: the arco-cluster MCP server, which calls the REST mirror `/api/clusters/:id/peer/<op>` in `server/src/http/clusterRoutes.ts` - `GET list`, `POST` for the rest, body carries the caller's `workflowId`). Tool results are strings; errors are `[error] <code>: <message>`. `blind` / `isolated` members get only `peer_send` / `peer_read`.

| Tool | REST op | Notes |
|---|---|---|
| `peer_list` / `peer_send` / `peer_read` | `list` / `send` / `read` | Mailbox substrate. `peer_send` uses the independent per-primary-turn message guard + 60 s dedupe; rejections emit `peer_send_rejected`. |
| `cluster_plan_read` / `cluster_plan_write` / `cluster_plan_tick` | `plan-read` / `plan-write` / `plan-tick` | See below. |
| `cluster_task_list` / `_show` / `_create` / `_claim` / `_heartbeat` / `_comment` / `_link` / `_unlink` / `_block` / `_update` / `_complete` | `task-list` ... `task-complete` | Board tools; absent (REST: rejected) when board mode is `none`. `cluster_task_complete` only works on a task the caller owns (`not_found` / `not_owner` otherwise), moves it to `review`, and appends a durable COMPLETION REPORT comment - it never marks `done` (operator-only). |

### `cluster_plan_read` (peer tool, not a WS message)

Read-only peer tool returning the full canonical plan (`{ planId, revision, title, body, updatedAt, byteLength }`, or `[error] no_plan:...`). Registered for standard cluster members alongside the other plan tools. Added 2026-07-09: the per-turn injected plan copy is no longer guaranteed to be the whole plan on string-form transports - an over-budget plan is delivered as a deterministic OUTLINE (headings, checkbox lines, and labelled standing-directive sections; other prose omitted; header marks it as an outline) so the role hint / mailbox notice / code-mode addendum are never evicted (see `server/src/clusterStringFold.ts` + `clusterPlanOutline.ts`). CLI transports retain a 16 KB fold; Codex app-server uses a bounded 48 KB fold. This tool is the pull channel to the full body. No broadcast, no mailbox side effects. REST mirror: `POST /api/clusters/:id/peer/plan-read` with body `{ workflowId }`.

### `cluster_plan_write` (peer tool, not a WS message)

Worker-emitted peer tool (added 2026-05-11) that authors or rewrites the shared cluster plan body (markdown). By convention only the director calls it; other members propose plan changes via `peer_send`. Model-driven writes are **additive**: when a plan already exists the server rejects writes that remove existing checkbox tasks or change their `[ ]`/`[x]` status (`clusterPeerOps.ts`), routing status changes to `cluster_plan_tick` and destructive edits to the operator's PLAN tab. Body cannot be empty and is capped at 32768 chars. On success it broadcasts `cluster_plan_changed` cluster-wide. Registered for standard cluster members (Native in-process + the arco-cluster MCP registry). If the injected plan copy is an outline (prose omitted on string-form transports), call `cluster_plan_read` first so a rewrite doesn't silently drop the prose.

New and lengthened model-authored checkbox summaries are limited to 240 characters, excluding their leading item ID and reference links. Existing long items remain valid. A uniquely numbered item can be shortened without changing its status, and reference links can be added. Assignment scope and evidence belong on board tasks; durable specifications belong in linked reference docs. The operator's PLAN editor remains available.

A Director can include `completePlan: { planId, itemId, revision }` with a met `cluster_task_update` sign-off when the entire linked plan item meets its completion rules. The attached plan and a numbered plan-link label, or an existing numbered task title, must identify one checkbox. Ordinary sign-offs leave the plan unchanged. The revision comes from the plan read used to review the item; a changed plan is rejected before the board changes. If an interruption leaves a partial sign-off saying completion is pending, use `cluster_task_show` to read the saved plan ID, item ID and revision, then retry with those values. If the plan has changed, replace the pending partial sign-off with a fresh partial verdict and review the item again. The plan step sets the checkbox checked, so retry does not undo it. Board auto-done still controls task closure.

### `cluster_plan_tick` (peer tool, not a WS message)

Worker-emitted peer tool that toggles a single `- [ ]` / `- [x]` checkbox in the shared cluster plan. Registered for standard cluster members alongside `peer_list / peer_send / peer_read` (Native: in-process; CLI Claude / Codex MCP: via the arco-cluster MCP child + `POST /api/clusters/:id/peer/plan-tick`). Tool schema:

```ts
{
  // Anthropic input_schema - top-level `oneOf` is NOT permitted (returns
  // 400 invalid_request_error), so both fields are optional and the
  // dispatcher enforces exactly-one via the `invalid_matcher` error.
  lineIndex?: number,        // 0-based line offset in the plan body. Use only when the model read the plan itself and pulled a fresh line number this turn.
  taskText?: string,         // case-insensitive substring of the checkbox item text. Preferred - stable across plan edits.
}
```

Return shape on success: `{ toggledLine, before, after }` where `before`/`after` are `'[ ]'` or `'[x]'`. Errors return `[error] <code>: <message>` with codes `task_not_found` (no checkbox line contains `taskText`) / `ambiguous_task` (>1 match - returns `matches: number[]` alongside) / `not_a_checkbox_line` (`lineIndex` resolves to a non-checkbox line) / `out_of_range` / `invalid_matcher` (neither field provided, or both) / `no_plan` / `write_failed`.

On success: persists via `clusterPlanBridge.togglePlanItem(clusterId, lineIndex)` (canonical per-cwd plan) and broadcasts `cluster_plan_changed` cluster-wide so every member's PLAN tab + activity feed re-renders. The tick tool only mutates check state; the director can author/rewrite the body via the `cluster_plan_write` peer tool (additive - the server rejects model-driven writes that remove or re-status existing checkbox items), and the operator can replace/clear it from the PLAN tab.

REST surface for the MCP child: `POST /api/clusters/:id/peer/plan-tick` with body `{ workflowId, lineIndex? | taskText? }`. Server validates `workflowId` is a member, dispatches the same `peerPlanTick` call, and returns the same result/error shape. See `server/src/http/clusterRoutes.ts` (route) + `server/src/clusterPeerOps.ts` (dispatch).

---

## Cluster snapshots (2026-06-12)

Save / restore the full state of a live cluster - member configs, roles/tiers/focus, dispatcher + idle-nudger settings, plan body, and each member's full conversation history - to `~/.arco/cluster-snapshots/<id>/` (`manifest.json` + `members/<wfid>/{meta.json, events.jsonl}`). Server module: `server/src/clusterSnapshots.ts`; handlers in `server/src/ws/clusterHandlers.ts`; client store `client/src/stores/clusterSnapshotsStore.ts` + `SavedClustersList`. Smoke: `npm run smoke:cluster-snapshot`.

### `cluster_snapshot_save` ->

`{ type, clusterId, workflowId, name, replaceSnapshotId? }`. Operator-only;
`workflowId` must be a current member (`requester_not_member`). Refused while any member is
mid-turn (torn-final-line hazard - see GOTCHAS). Captures FULL member logs;
depth is chosen at restore time. A case-insensitive name collision replies
`cluster_snapshot_conflict { clusterId, requestedName, existing }`; only an
operator-confirmed retry carrying that exact `existing.id` may replace it.
Replacement builds a complete staging directory before atomically swapping the
old directory at its stable id. Success replies
`cluster_snapshot_saved { snapshot }` plus a refreshed
`cluster_snapshot_list`; other failures use
`cluster_snapshot_error { op: 'save', message }`.

### `cluster_snapshot_list` -> / <-

Request `{ type }`; reply `{ type, snapshots: ClusterSnapshotSummary[] }` (lightweight - no member bodies). Also pushed after save/delete.

### `cluster_snapshot_restore` ->

`{ type, snapshotId, targetCwd?, turnsPerMember? }`. Forks the snapshot into a brand-new cluster: new clusterId + member workflowIds, every embedded id remapped in the replayed events, fresh plan minted from the captured body. `turnsPerMember` (omit = full history) truncates each member to its last N turns; the restored copy is then compacted (text-delta coalescing, transient-row drops, latest-wins `task_ledger_snapshot`, 16 KB tool-string caps, newest-300 tool rows per member - see GOTCHAS snapshots; a real 58.9 MB 4-member snapshot restores as ~6 MB over the wire). Delivery order is load-bearing: `cluster_created` first (instant grouping), then per member a `workflow_created` followed by ONE `replay_batch { workflowId, events }` carrying its whole compacted history - atomic client ingest; streaming history as N live events is forbidden (see GOTCHAS snapshots, blank-workers bug). Provider-session resume is wired per transport: Native rebuilds context from the restored events.jsonl; claude CLI forks the captured session on same-cwd restores; codex resumes only when the original member is no longer live. Errors as `cluster_snapshot_error { op: 'restore', snapshotId, message }`.

### `cluster_snapshot_delete` ->

`{ type, snapshotId }`. Removes the snapshot dir; replies with a refreshed `cluster_snapshot_list`, or `cluster_snapshot_error { op: 'delete', ... }`.

### Portable file + encrypted cloud layer (2026-07-23)

Large snapshot bytes deliberately use HTTP rather than WebSocket messages. A
`.arcocluster` file is a gzip-compressed `ARCOCL01` regular-files-only
container with a declared SHA-256 and byte length for every entry. Import
verifies the complete container before `clusterSnapshots.importSnapshotFiles`
mints a new local snapshot id; no partial import is possible.

Cloud save wraps that verified bundle in an `ARCOCV01` AES-256-GCM envelope
using `~/.arco/cluster-vault.key`, then sends only the ciphertext to the
tailnet hub. The hub stores an opaque `.bin` plus bounded list metadata and
never receives the key. Cloud restore downloads/decrypts/imports locally, then
uses the unchanged `cluster_snapshot_restore` fork path above.

Cloud names follow the same conflict contract. A first same-name upload returns
HTTP 409; after operator confirmation,
`?replaceSnapshotId=<existing.id>` pins the exact existing hub id in
`X-Arco-Vault-Replace-Id`. The hub validates the id/name pair and updates
that row rather than creating a duplicate. The encrypted blob is published under its checksum first; one atomic metadata switch selects it. A failed replacement preserves the previous readable pair. Legacy hub blobs remain readable; new checksum-named blobs require a compatible hub version.

### Lost-tab recovery

`cluster_subscribe` for a missing server-side id returns the structured
`cluster_not_found { clusterId }` message. The client removes only that stale
local mirror, preventing a generic "Unknown cluster" toast on every reconnect.
This does not affect intact clusters: `GET /api/clusters` catalogs durable live
records, and `+NEW -> CLUSTER -> CLOSED CLUSTERS -> REOPEN` sends
the normal `cluster_subscribe` for the original id. Snapshot restore remains a
separate fork operation with new ids.

New snapshots capture each live member's full durable `WorkflowConfig`,
including client-only settings that do not round-trip through `meta.json`; older
snapshots fall back to the canonical `workflowConfigFromMeta` mapper. Restore
also preserves passive cluster configuration (efficiency/addendum, progress
mode, board mode, dispatcher limits). Operator-armed runtime state is
intentionally reset: REMOTE, remote gates, idle nudger, auto-turn, and
dispatcher execution remain OFF. The project tree, credentials, provider
session stores/resume pointers, transient creation tokens, mailboxes, and
task-board contents are not part of a cluster snapshot.

## Director roles and work size

Built-in Director guidance sends worker tasks to cluster peers through `peer_send`, including exploratory assets, media, scripts, prototypes and review pages. Provider-local subagents do not receive these cluster handoffs. The Director inspects the output, reviews changes and lands accepted work under the project rules. If AUTO-PICKUP is off and the handoff is queued for an idle peer, the Director names that peer and tells the operator to use NUDGE. Operator-defined roles and project instructions still apply. Tool permissions and wake scheduling are independent of these instructions.

A Director is instructed to answer the operator first and then continue already approved work in the same turn; a question pauses only new work, which waits for operator approval. For an unresolved issue, the answer recommends the next step, names its owner, and states any operator decision or action and when it is needed. The instructions ask it, before it ends any turn, including one that only answers a question, to check the approved work that is open now: approved work that can run and has no one working on it goes to its owner with `peer_send` in that turn; work an owner is doing, or that waits on a peer review or another dependency, needs no new handoff; for each task waiting on the operator, the reply names the exact action, where to do it, and that it is the operator's. Before it sends the operator to a local link or server, it checks that it answers, and when it does not, it hands the restoration to the owner first. It is told not to say that no action is needed while a task waits on the operator and not to promise later follow-up instead of sending the handoff. Backlog and new work wait for approval. This is guidance in the Director's instructions; Arco does not check how a turn ends.

Each Director turn also carries an `Open work on the board` block built from that cluster's own task board and mailboxes when a board is attached. OpenRouter, Ollama, llama.cpp, LM Studio, Strata, DeepSeek and Claude CLI Directors get it at the end of the turn's message, so their system text does not change when the board or the mail counts do; other providers get it with the cluster rules. An OpenRouter member with Lean context gets no block. It lists task ids by state (waiting on the operator, blocked on others, in progress, in review) with the owner's workflow id, a count of tasks not started, the members with unread peer mail (workflow id, count, idle or working), and one line saying whether AUTO-PICKUP is on, in which case it may wake idle members but its limits or evaluator can hold a wake back. When members sent each other `peer_send` mail since the Director's previous turn, one more line counts it by sender and recipient (workflow ids, the Director shown as `you`), largest pairs first, at most six pairs and then the number of further pairs; the Director's own sends are not counted. The counts are process-local like the message guard counters: reading them at the Director's turn starts a new count, and a server restart drops them. The line is feedback only and never limits, warns or blocks. The Director instructions also say to ask for one report per assignment or agreed milestone plus blockers, step notes as board comments, and a lock, file or the board rather than mail between members for routine coordination. Before promising that a member will move or asking the operator for a nudge, the Director is told to use the actual delivery and wake status (the `peer_send` result and the member's unread mail and state); a handoff already queued needs no second copy, and when it cannot wake the member the operator is asked to nudge it. Because it rides with the Director's instructions, it carries only values Arco generates: no titles, display names or blocked reasons, which members can write. The Director reads those with `cluster_task_show`, where they arrive as tool output. A blocked task counts as waiting on the operator by the same rule as the board's BLOCKED badge. The block is capped at 2 KB; when it is longer, entries are dropped from the end, the operator section last, and one line gives the number left out. It is read-only, is omitted when there is no open task, no unread mail and no tally, or when the board cannot be read, and wakes no member; AUTO-PICKUP, pause, STOP and approval of new work are unchanged.

### Continue the Director

The operator can approve a board task for handoff from its drawer (HANDOFF APPROVAL > APPROVE FOR HANDOFF). This goes through the operator's `task_ledger_update` with `approved: true` and stores `operatorApproval` on the task: a new id for each approval, the time and a fingerprint of its title and notes. Workers and the Director cannot set it. An edit to the title or notes makes it stale until the operator approves again; WITHDRAW APPROVAL removes it. Board status alone, conversation text and tasks approved before this existed confer nothing.

`peer_send` takes an optional `task_id`. When it names a task on the sender's cluster board, the send writes a task comment with metadata `{ kind: 'handoff', toWorkflowId, msgId, approvalId }`, where `approvalId` names the approval current at sending. A handoff counts only for that approval, so after an edit and a new approval the task needs a handoff again; an id not on the board is refused with `unknown_task` and nothing is sent. A `task_id` does not exempt a status-only Director message from its confirmation step. The Director's instructions ask it to pass `task_id` when it hands over a board task.

When a Director turn ends, the server checks the cluster board once, from that state only, and picks at most one approved task (highest priority, then oldest approval) whose approval is current, whose status is TODO or READY, and whose parent tasks all exist and are done (the task dispatcher's dependency rule):

- No handoff recorded, and no unread mail from the Director waiting with the task's assignee (an assignee whose mailbox cannot be read counts as uncertain and stays quiet): the Director chat shows, above the message box, that the task is approved and still needs an assignment, with CONTINUE DIRECTOR and DISMISS.
- A handoff recorded and still unread by an idle member while AUTO-PICKUP is off or paused: the prompt names that member and points to NUDGE, with DISMISS.
- Anything else stays quiet: in progress, blocked, review or later; a handoff already read; a busy recipient; AUTO-PICKUP that may wake the member; or an uncertain delivery.

The offer is live and held in memory by the server; a reconnecting client receives it again, and a server restart drops it until the next Director turn ends. It clears when the Director starts another turn or when a board change, mail being read or a member's turn makes it no longer apply.

Each offer is bound to the approval it was made for. CONTINUE DIRECTOR (`director_continue_action`) consumes the offer at once for every client, checks the task, that the same approval is still current, the handoff state and that this tab is still the Director again at the moment the turn would start, and then runs one ordinary operator turn on the Director with a fixed `(continue)` message naming the task id. If the check fails or the Director is busy, nothing starts and the prompt shows one line saying why. After CONTINUE DIRECTOR the task is not offered again for the same approval, though the NUDGE pointer can still appear; DISMISS closes both for that approval. An offer whose approval was withdrawn, approved again or made stale by an edit starts nothing and leaves the newer approval untouched. Nothing here retries or starts a turn without the click, and STOP, operator questions and AUTO-PICKUP are unchanged.

A new cluster or preset may have at most one director. Role text beginning with Director or Coordinator identifies a director. Existing clusters and saved presets remain readable without rewriting their roles. Assigning a director to another member is rejected. Legacy clusters that already have two directors remain intact, surface a warning on MEMBERS rows, and still allow REPLACE that preserves both directors' roles. Template review offers Work size only for repeated roles.

Work size is the optional `tier` on a `peer_list` row. The Director uses it to pick a member and size one assignment. LIGHT covers one small deliverable. STANDARD covers a coherent milestone. HEAVY covers the approved outcome through required checks and one handoff for review. With Work size unset, the Director decides the boundary. Related approved steps stay with one owner, with progress on the board and an early report for a blocker, decision or approval. Required review stays with its existing owner. Work size affects the prompt guidance. The server's role, effort, permissions, review requirements and wake behavior stay the same.

## Gemini members

Gemini (the `antigravity-cli` provider) can be a cluster member in any role, including Director, chosen at cluster creation, + ADD FRESH or REPLACE. Gemini members are not isolated outside research. A Gemini Research Director is allowed, and on Linux a Gemini researcher runs inside the worker sandbox (see [RESEARCH.md](RESEARCH.md#gemini-researchers)). REPLACE defaults to NO HISTORY. RECENT HISTORY and FULL HISTORY send the previewed history as the first turn in a new Gemini session.

A Gemini member starts from an operator's NUDGE, a typed message in its composer, or an admitted Rule-based or Smart AUTO-PICKUP wake in an ordinary cluster. REPLACE with history authorizes its exact opening text. A manual HANDOFF starts a new session with the saved document. Arco issues a single-use ticket for the exact message and member. Before accepting a pickup it checks the active mode, pause state and member access mode. Smart Observe-only records its proposal without starting a turn. SAFE can ask before Gemini reads the mail. Busy reminders, task dispatch, broadcasts, CONTINUE DIRECTOR, timers, retries and Research delivery remain operator-held. Prompt templates and @ references are not applied to Gemini messages. Arco sends the selected skill bodies with a one-shot pick or BUILT-IN RUN. It resolves tab and matching cluster pin bodies for Gemini work turns.

Every standard Gemini cluster work turn includes the current role, workflow ID, applicable Director contract, cluster policy and shared plan in the prompt sent to Gemini. Gemini Directors also receive the same bounded open-work and wake snapshot as other Directors under the same board conditions. Message bodies stay in the mailbox until read with `peer_read`. Arco uses a bounded plan outline when needed and omits this context from chat. This covers composer turns, NUDGE, eligible AUTO-PICKUP and resumed work. The workflow-attached plan remains separate. The first turn lists available Arco skill files, omitting pins whose bodies are already in the prompt. On resume, Arco sends the non-empty list again when it changes. Workflow metadata records the catalog digest and session after a successful turn. Every NUDGE and AUTO-PICKUP wake asks the member to read the current plan and mail before acting. COMPACT sends `/compact` to the same session and working folder, under the member's existing access rules. The conversation reports the result Gemini returns. The Research screen shows a notice above the conversation that names its Gemini members and explains how to start a turn. AUTO-COMPACTION sends the same command when a finished turn reports retained context at or above the effective threshold. Arco waits for a fresh reading more than five percentage points below the threshold before another attempt in that session. An isolated Gemini researcher uses manual COMPACT inside its sandbox. Provider and Off use Gemini's usual automatic compaction. The cluster bar no longer shows a separate SKIPS GEMINI mark beside AUTO-PICKUP. During its turns the member reads its mail with `peer_read` and uses `peer_send`, the board and the plan through Arco's MCP bridge, as other members do.

Mail a Gemini member sends is stored with `fromGemini: true` and also waits for the operator. AUTO-PICKUP, Smart pickup and busy reminders never wake a recipient for it; Rule-based AUTO-PICKUP records reason `gemini_mail` and Smart pickup records `gemini_mail` once per session when only such mail is waiting. The mailbox drain delivers it only in a turn started by the operator's NUDGE or typed message: a `peer_read` in an automatic turn returns the other mail and leaves it waiting.

Pending mail for any member can be edited in the mailbox modal: `PUT /api/clusters/:id/mailbox/:wfid/:msgId` with `{ content }` rewrites the message under the mailbox lock and keeps its id, sender, time and attachments. A message already delivered or cancelled is refused with `409 already_delivered`.

## Composer and task editor recovery

A TO selection containing one member uses the per-member sender, preserving picked skills, steering intent and composer actions. Multiple recipients use broadcast. A successful single-recipient send returns TO to the member in view. The voice recipient chooser reads the latest selection and roster. Task editor RESET restores RELEASE together with title, notes and priority.

## Related links

- [WebSocket protocol](PROTOCOL.md)
- [Task ledger](TASK_LEDGER.md)
- [Gotchas](GOTCHAS.md)
- [Documentation style](STYLE.md)


### Mailbox context reads

Opening a member mailbox coalesces context by sender and reads each sender
history once, sequentially. The canonical event reader includes sealed logs.
Only the latest delivered-reply fact is retained from history, with its first
line capped at 2,000 characters. Pending messages keep their existing content
and preview limits.

## Goal runs in new members

Fresh workers, replacements and Native Task children inherit the standing goal but not an armed goal run. Each new tab needs its own explicit run.

Proposal decision handlers serialize per project through ledger application and
acceptance persistence. Each applied item has a durable ledger receipt, so a retry
after an acceptance-save error does not repeat the effect. Proposal task dependencies
resolve in parent-first order and retain mappings across selections. Unresolved or
cyclic parents return an error before creating tasks.

Dispatch validates current eligibility again at the claim boundary. Changes to the
assignee, dependencies, membership, board or worker availability can produce
`race_lost` without overwriting the accepted edit. Daemon dispatch also observes
current arming and capacity limits.
