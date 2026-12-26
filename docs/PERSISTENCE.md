# Persistence

The agent-writes ledger serializes append and compaction under one file lock.
A write arriving during retention cleanup remains in the newest retained rows.
Native session tailing consumes complete newline-delimited records only, keeps
a partial byte tail for the next read and suppresses callbacks after disposal.

Where every byte goes. This doc tracks what's on disk, why, and how it's read back. Source files: `server/src/workflowStore.ts` (events.jsonl), `server/src/workflowMeta.ts` (meta.json), `server/src/planStore.ts` (plans), `server/src/crashRecovery.ts` (boot recovery).

For the higher-level lifecycle context, see [`ARCHITECTURE.md`](ARCHITECTURE.md). For replay and snapshot semantics, see [`PROTOCOL.md`](PROTOCOL.md).

---

## Topics

| Topic |
| --- |
| [Two roots](#two-roots) |
| [Per-workflow layout](#per-workflow-layout) |
| [events.jsonl](#eventsjsonl) |
| [meta.json](#metajson) |
| [sandbox.db](#sandboxdb) |
| [gate-approvals.json (DEBAG)](#gate-approvalsjson-debag) |
| [Artifacts](#artifacts) |
| [Handoffs](#handoffs) |
| [Plan store](#plan-store) |
| [Knowledge base (per-cwd)](#knowledge-base-per-cwd) |
| [Project task ledger (per-cwd)](#project-task-ledger-per-cwd) |
| [Orchestration proposals (per-cwd)](#orchestration-proposals-per-cwd) |
| [Managed task worktrees](#managed-task-worktrees) |
| [Home project registry](#home-project-registry) |
| [Operator-global state (`~/.arco/`)](#operator-global-state-arco) |
| [Project `.arco/.gitignore`](#project-arcogitignore) |
| [Crash recovery](#crash-recovery) |
| [Client-side localStorage](#client-side-localstorage) |
| [Cleanup / GC](#cleanup--gc) |
| [Cross-references](#cross-references) |

## Two roots

`ARCO_HOME` relocates global state; per-project state lives under `.arco`. To migrate data from another installation, copy its home and per-project state folders into the corresponding Arco locations. Arco does not discover other state roots automatically.

Arco writes to two places:

1. **Per-workflow** under `<cwd>/.arco/workflows/<wfid>/` - tied to the workflow's working directory. Survives `git clone` only if you commit `.arco/` (Arco `.gitignore`s it by default). **Chat tabs** (`kind:'chat'`) are projectless: their synthetic persistence cwd is `~/.arco/chats/<wfid>`, so the same layout lands at `~/.arco/chats/<wfid>/.arco/workflows/<wfid>/`.
2. **Operator-global** under `~/.arco/` - tied to the user, not the project. Settings, model catalog, crash-recovery registry, isolated browser profiles, and managed bake-off worktrees/manifests.

**Incognito writes neither.** `WorkflowConfig.incognito` workflows never register a persistence cwd, never init the workflow store, never write `meta.json` / `events.jsonl` / recall / session-index rows / operational logs / PID entries, and the browser excludes them from localStorage. Transcript continuity is memory-only; an observerless incognito workflow is dropped after a 10 s reconnect grace. See `docs/CHAT.md`.

Computer supports this same Incognito boundary on Codex/Claude/Ollama. Its
full context clear also empties `incognitoEvents` and browser message arrays;
leaving a private model/history selection removes the workflow. A reconnect
after server restart discards obsolete private browser rows; no old context is
reconstructed from the page. Saved Computer
contexts retain transcript history but record a reset boundary that all provider
replays obey. The browser stores only non-content agent preferences in
`arco.computer.selection.v1` (provider/model/effort/history), never private
workflow IDs or messages. Voice diagnostic/recognition text is suppressed for
private captures. Strata's service logs/cache still exclude it from Incognito.

Conversation records are append-only as a rule - Arco never auto-deletes `events.jsonl`, `meta.json`, artifacts or handoffs. What *is* bounded or reaped: checkpoint refs beyond the per-workflow cap, `recent-files.jsonl` self-compaction, `media-scratch/` (24 h TTL + 16 GiB cap), the rotated structured log, drained mailbox files, and a tab's `sandbox.db` on close. Operator-requested deletion is explicit: PURGE (below) and bake-off worktree cleanup (which preserves branches + manifest).

---

## Per-workflow layout

```text
<cwd>/.arco/
├── .gitignore                      # ignores all project state by default
├── settings.json                    # per-project settings overrides
├── storage-actions.jsonl            # one line per storage action (EMPTY SCRATCH, archive, restore, delete, auto-archive)
├── archive/<wfid>.arcoarchive       # an archived conversation: Brotli-compressed files with their hashes (storageArchive.ts)
├── session-index.json               # session-index projection (workflows/sessionIndex.ts; rebuildable, skipped for chats)
├── title-events.jsonl               # session-index title history (same module; rebuildable)
├── <workflowId>/                    # per-workflow CLI/Codex MCP config (mcp/mcpConfigWriter.ts) - cluster peer tools / codebase-memory / registry servers
│   └── mcp-config.json              # unlinked on tab close
├── workflows/
│   └── <wfid>/                      # one directory per workflow
│       ├── events.jsonl             # append-only NDJSON event log (the live part)
│       ├── events.<first>-<last>.jsonl.br  # sealed, compressed older records (see Sealed segments)
│       ├── log-format.json          # { "format": 2 } once a segment exists
│       ├── scratch/                 # large intermediate files; emptied only at the operator's request (storageActions.ts)
│       ├── keep.json                # KEEP marks: items skipped by EMPTY SCRATCH, archive, delete and size warnings (keepStore.ts); never archived or removed by them
│       ├── storage-warnings.json    # artifact sizes already warned about (storageWarnings.ts)
│       ├── meta.json                # workflow identity + session ledger
│       ├── resume-summary.json      # Native resume-summary cache (claude-native/resumeSummary.ts)
│       ├── pending-subagent-approval.json  # marks a Native sub-agent batch waiting for approval (claude-native/worker.ts); removed once answered, a leftover after a restart cancels it with a notice
│       ├── ollama-compact-boundary.json    # Ollama compaction summary boundary (providers/ollamaBoundaryStore.ts)
│       ├── file-context/            # fitted images and decoded text snapshots for local-provider file context (providers/localFileMedia.ts)
│       ├── gate-approvals.json      # DEBAG gate sidecar (gateStore.ts) - only when reviewSafeMode='on'
│       ├── artifacts/               # review and worker outputs
│       │   ├── review-<ts>.md
│       │   ├── raw-tools/            # gzipped pre-filter & pre-eviction raw output
│       │   │   └── <turnId>-<toolUseId>.txt.gz
│       │   └──...
│       ├── handoffs/                # session rotation documents
│       │   ├── handoff-<ts>.md
│       │   └──...
│       ├── sandbox.db               # per-tab SQLite + FTS5
│       ├── sandbox.db-wal           # WAL sidecar (live)
│       ├── sandbox.db-shm           # WAL sidecar (live)
│       └── sandbox-tmp/             # per-call exec workdirs
│           └── run-XXXX/            # script + stdout buffer; cleaned on finalize
├── plans/                           # per-cwd plan briefs (see Plan store)
│   ├── index.json
│   ├── <planId>.md
│   └── .history/<sha256>.md         # each distinct cluster plan body, written once (planHistory.ts); permanent like the plans
├── knowledge/                       # per-cwd operator knowledge base (knowledge/store.ts)
│   ├── index.json                   # { articles: [{ id, title, tags, alwaysInclude,... }] }
│   └── <id>.md                      # article body
├── project/
│   ├── tasks.json                   # versioned task-kernel snapshot (project/taskLedger.ts)
│   └── orchestration-proposals.json # pending orchestration-assist proposals (project/orchestrationProposals.ts)
├── skills/                          # project-scoped operator skills
│   └── <slug>/
│       └── SKILL.md                 # frontmatter (name, description) + body
├── prompts/                         # DD10 /prompt templates (project; gated behind DD7 trust)
│   └── <name>.md
├── handoff.prompt.md                # optional original-worker handoff prompt override
└── handoff.summarizer.prompt.md     # optional fresh-summarizer handoff prompt override
```

The `.gitignore` excludes all project state by default; an unedited legacy default is upgraded and customized files are preserved. See [Per-workflow layout](#per-workflow-layout).

`<wfid>` is a UUID matching `^[a-zA-Z0-9-]{1,64}$` - that pattern is enforced as a path-traversal defense in `workflowStore.ts` and `workflowMeta.ts`.

### Purge (irreversible)

Closing a tab (`remove_workflow`) does **not** delete this tree - it tears down in-memory state, unlinks `sandbox.db` + `mcp-config.json`, and closes open plan spans; the workflow stays resumable. The HISTORY-tab **PURGE CONVERSATION** action (-> `DELETE /api/workflows/:wfid`, `server/src/workflows/purgeWorkflow.ts`) deletes this whole tree plus the out-of-tree artifacts keyed by `<wfid>`: git checkpoints (`refs/arco/<wfid>/*` - in the cwd repo and the shadow store), skipped-path sidecars and legacy tar checkpoints (`~/.arco/checkpoints/<cwd-hash>/<wfid>.*`), the recall row (`recall.db` entries + FTS), and the cluster mailbox (`~/.arco/clusters/<cid>/mailbox/<wfid>/`). The `nuclear` tier additionally removes the bound provider session files (`~/.claude/projects/...`, Codex rollout). There is no undo - the recall row is dropped immediately rather than waiting for the projection GC. The storage DELETE action (`POST /api/storage/delete`) runs the same purge but leaves KEEP items in the folder and also removes the conversation's archive; ARCHIVE (`POST /api/storage/archive`) is the restorable alternative.

---

## events.jsonl

Per-workflow append-only NDJSON log of every server message broadcast to observers. The single source of truth for replay on reconnect.

### Format

Each line is a JSON object: `{seq, ts, parentEventSeq?,...message}` where `message` is any `ServerMessage` that has a `workflowId`.

```json
{"seq":1,"ts":1776548525945,"type":"workflow_created","workflowId":"abc-...","config":{"primaryProvider":"claude",...}}
{"seq":2,"ts":1776548526012,"parentEventSeq":1,"type":"user_message_echo","workflowId":"abc-...","content":"hello","timestamp":1776548526010,"clientMessageId":"opt-1"}
{"seq":3,"ts":1776548526100,"parentEventSeq":2,"type":"primary_turn_started","workflowId":"abc-...","startedAt":1776548526099}
{"seq":4,"ts":1776548526340,"parentEventSeq":3,"type":"primary_text","workflowId":"abc-...","text":"Hello! ","phase":"passthrough"}...
```

`seq` is a per-workflow monotonic counter, assigned by the log; a `seq` or `parentEventSeq` inside the message is dropped (checkpoint events carry their checkpoint's number as `checkpointSeq` / `restoredSeq`). `ts` is `Date.now` at the moment of stamping (slightly after the underlying message was created). The wire-message itself may also carry a `timestamp` field - that's the message's logical timestamp; `ts` is the persistence timestamp.

### Sealed segments

Since 0.1.4 a live `events.jsonl` that passes 16 MiB (`ARCO_EVENT_SEGMENT_BYTES` overrides it) is sealed into compressed segments next to it. Nothing is deleted. `server/src/eventLog.ts` holds the format and every reader.

| File | Meaning |
| --- | --- |
| `events.jsonl` | The live log, appended as before |
| `events.<firstSeq>-<lastSeq>.jsonl.br` | Brotli-compressed records (quality 5, 16 MiB window), at most 16 MiB of text each; sequence numbers zero-padded to 12 digits so name order is sequence order |
| `log-format.json` | `{ "format": 2 }`, written with the first segment |

- Sealing runs in the conversation's flush chain (`workflowStore.flushBuffer`), so nothing appends meanwhile. Each segment is written to a temporary file, flushed and read back before it is renamed into place. Then the live file is replaced, through a rename, by one holding only the newest sealed record.
- On Windows a rename over a live file that a reader holds open fails, even after the retries. The seal then keeps its new segments and the complete live file, removes the temporary file, reports it, and returns `liveReplaced: false`. Readers skip what is sealed. Seal-on-write tries again after a quarter of the threshold more growth; the append itself is never affected. Renaming a damaged segment aside works while a reader holds it, because Node opens files with delete sharing; replacing an open file does not.
- A segment's name is never trusted on its own. Before a seal drops a live record as already sealed, the segments that could hold it are decompressed and checked: every line parses, the first record carries the name's first number and the highest number is the name's last. A live record is dropped only when it is a copy of a record in a sound segment: the same line, each sealed copy used once, among the leading live records (the copied newest record, or all of them after an interrupted seal), matched against the segments whose names reach the live file's first record (`SealedCopies` in `server/src/eventLog.ts`). A live record with an old number that a release before 0.1.5 wrote after a seal (REVERT TO HERE, or a restart right after a checkpoint) is a different line, so it is sealed like any new record. A new segment starts only at a record numbered higher than every one before it, so names keep file order. When such an older record would start a segment that sorts before an existing one, the seal stops without changing anything and the log stays a plain file (seal-on-write tries again after another threshold of growth). A segment that fails the check is renamed `<name>.damaged-<time>` (kept, never deleted, no longer read) and its records are sealed again from the live file. Checked segments are remembered per process by path, size and modification time.
- Readers see segments in order, then the live file, and leave out the same leading live copies of sealed records as the seal (above); every other live record is shown in file order, older numbers included. A live record whose number lies in a segment that could not be read (`readLogLines`, `readLogTextSync`, `readLogHeadSync`) or failed the check (`readLogTail`, `readLogTailSync`; they skip a damaged segment, report it and continue with older sound ones) is kept, unless the reader read a higher number from a later segment. That covers the copied record and a seal interrupted before the live file was replaced, and a damaged segment never hides live records after it. The next seal continues where it stopped and removes leftover `.tmp` files.
- Sequence recovery uses the last effective number of the whole history (below), the live tail (`readLatestSeq`) and the highest sequence number any segment name has claimed, `*.damaged-*` names included (`highestNamedSeq`), so a number is never reused, even after a damaged segment is moved aside or across a restart. A release that reads only `events.jsonl` still finds the copied record, so its sequence continues without duplicates; it just shows the unsealed part of the history.
- Effective sequence numbers: releases before 0.1.5 wrote a checkpoint record with its checkpoint's number, so a log can repeat a number (each checkpoint) or go back to an older one (REVERT TO HERE), and a restart right after such a record continued from it, reusing numbers. Nothing on disk is rewritten. The `workflowStore` readers (`replayEvents`, `replayEventsWithTs`, `replayTailEvents`, `scanEventsOfTypes`, `readEventsPageBefore`) give each record, in file order, the number max(own, previous + 1), and set `parentEventSeq` to the previous one where the number changed; a log in order keeps its numbers. When numbers drift past records the log already held, the tail and from-seq readers read the whole history so every reader agrees. On first use (`initWorkflowStore`) the whole history is scanned once, and new records continue after the last effective number.
- An unreadable segment is reported and skipped by readers; the history shows a gap unless the live file still holds those records, and nothing is deleted. This includes a segment removed or replaced between listing and opening it (ARCHIVE or DELETE running while a reader reads the history): the open error goes to the reader, not to the process. `arco storage unseal` stops for that conversation and keeps its segments.
- A log whose `log-format.json` names a newer format is not written to; events still reach open tabs.
- Asynchronous record readers use 64 KiB input chunks for the live file and stream Brotli decompression for sealed files. Only the current record is assembled before decoding, preserving UTF-8 split across chunks, CRLF and an unfinished last line. Records above 16 MiB are still read in full, with one warning per source file per process; this is not a refusal or a fixed memory cap on unusually large records. Reading does not rewrite, move or convert any log. Full-history callers still determine how many decoded records they retain.
- Native resume reads a byte-addressed source through `openLogByteSource`: raw bytes for plain logs, or newline-normalized, overlap-filtered bytes for sealed history. Size counting and range reads stream; no whole-history string or sealed-history buffer is created. The existing summary boundary, delivery projection, branch walk, max-sequence cutoff and cache format are unchanged. Replay still retains the event arrays required by those algorithms, so this is not a fixed memory bound for reconstruction.
- Native reconstruction refuses an uncached range above 1 GiB (1,073,741,824 bytes) before parsing it into an event array. This covers whole-log exact/rewind reconstruction and the older prefix when no valid summary cache exists. `NativeReconstructionLimitError` reaches the existing one-line conversation notice; the agent continues without rebuilt context and the earlier transcript remains. A valid summary cache and small tail can still resume a larger history without parsing its old prefix. This is a fixed product guard, not a setting, heap flag or projection change. In cold synthetic runs with the ordinary 4,288 MiB Node heap, a near-768 MiB history used 2,844,948 KiB peak RSS and about 2,430 MiB sampled heap; a near-1 GiB history used 3,691,200 KiB peak RSS and about 3,035 MiB heap, leaving about 1,253 MiB (29 percent) of measured heap margin. The bound follows the larger completed run; retained event shapes and other server activity still affect memory. Claude CLI loading completed the separate 2 GB fixture and does not use this Native reconstruction guard.
- Every reader goes through `eventLog.ts`: `readLogLines`, `readLogText`, `readLogTail`, `readLogHeadSync`, `readLogTailSync`. Do not open `events.jsonl` directly in new code.
- Closed conversations are not written to, so they are sealed only on request: COMPRESS OLD LOGS (`POST /api/storage/compress-logs`) seals a project's closed conversations whose live log is at least 1 MiB (`workflowStore.sealWorkflowLogNow`).
- `arco storage unseal` (`npm run storage:unseal` in a checkout) writes each sealed history back to one plain `events.jsonl`, checks it, then removes the segments and the marker. It leaves out only the live copies of sealed records (the same rule as the readers) and keeps every other live record in its place, older numbers included; the server's `unsealLog` and `scripts/packaging/storage.mjs` follow the same rule and are tested on the same fixtures. It refuses while Arco is running and skips a linked `.arco`, `.arco/workflows` or conversation folder.

`parentEventSeq` links each event back to its predecessor in the workflow's events.jsonl. For linear workflows this equals `seq - 1`, so it's redundant; the field exists so forks can express a non-linear parent (the new branch's first event points back to the fork point, not the immediately previous seq) without a second schema bump. Absent on the very first event in a workflow and on every event in older (`schemaVersion: 1`) workflows. Readers treat absent as "previous event in seq order" - both wire (`WorkflowEvent`) and disk readers should handle the absent case.

Persisted event kinds introduced with the schema bump (no emitters at the time they were added):

- `operator_label` - operator-attached note targeting a prior event by its seq. Surfaces in HISTORY.
- `queue_update` - snapshot of the visible message queue (`steering[]`, `followUp[]`). Arco emits on every queue mutation so replay reconstructs the PENDING list.
- `branch_summary` - declared but still reserved/unemitted; forks/rewind instead shipped via `leaf_move` (below).
- `leaf_move` (Native-first) - durable head move over the immutable log, emitted by HISTORY's REWIND CONVERSATION action. Persisted to events.jsonl **and** sets `meta.leafSeq` via atomic `writeMeta`. The branch-aware replay pre-pass treats it as a REDIRECT node - walking ancestry from the leaf jumps to its `targetSeq`, pruning the abandoned span - while the abandoned branch stays byte-identical on disk. Carries `source` (`BranchSource`; v1 only emits `'revert'`) and optional `reconstructed: true` (set when the pre-`targetSeq` events had rotated off the size-capped log, so the branch was summary-reconstructed rather than byte-replayed - hygiene-B: surface lossy rewinds, never silent).

### Write path

`workflowStore.ts` `persistAndStampSeq(cwd, wfid, message)`:

1. Look up the per-workflow buffer (a `Map<key, WorkflowBuffer>` where `key = '<cwd>::<wfid>'`).
2. Allocate `seq = ++buf.seq` synchronously.
3. Build the envelope: `JSON.stringify({seq, ts: Date.now,...message}) + '\n'`.
4. Push to `buf.pending` and add the byte length to `buf.pendingBytes`.
5. Return the stamped message to the caller (so the wire send can include `seq`).
6. `scheduleFlush`:
   - If `pendingBytes >= FLUSH_BYTES_THRESHOLD (64 KB)` -> flush immediately.
   - Else if no flush timer is set -> set a 100ms timer that flushes on fire.

### Flush

`flushBuffer(buf)`:

1. Take pending lines as one UTF-8 buffer. If a previous append failed, resume its saved byte offset first.
2. Open the log for append and advance the offset by the bytes each write reports.
3. Clear the completed buffer and loop for events queued during the write.
4. Release the per-workflow flush when the append finishes or fails.

A failed append keeps its unwritten bytes and queued events in memory. The next
flush writes them in order. Readers can still read the saved log, and a move
that requires an explicit flush stops on failure so the original log stays in
place.

### Crash semantics

Worst case: SIGKILL during the 100ms debounce window loses up to 100ms of events. A torn final line is possible on a crash mid-append; readers skip unparseable lines. Before the first append after a restart, `initWorkflowStore` checks that the live file ends with a newline (`repairLiveTail`). A complete last record only gets its newline. An incomplete one is copied to `events.jsonl.partial-<time>` beside the log (flushed, never deleted) and cut from the live file, so the next event starts on its own line instead of being glued to the torn record and skipped with it. A log written by a newer release is left alone. Then the tail read (`INIT_TAIL_READ_BYTES` = last 1 MB, ~2500 events) scans backward for the highest valid seq, seeds the buffer's `seq` counter, and operations resume.

The client notices the gap on next reconnect: it sent `lastSeq = X`, the server's head is `Y`, but events between were lost. The client gets a `workflow_state_snapshot` with `snapshotOnly: true` and `snapshotReason: 'events-rotated'` (technically misnamed in this case - it's "lost on disk" rather than "rotated off") and force-sets its `lastSeq` to the server's head.

### Replay

Explicit saved-conversation resume and reconnect use the same bounded recent-tail replay batch. The client receives the retained messages together before its snapshot cursor advances. Active-plan and live-terminal snapshots are independent echoes; an empty terminal list clears sessions that did not survive a restart.

Input echoes remain at enqueue time in the audit log. Optional `deliveryTracked` and `primary_turn_started.inputClientMessageIds` identify actual dispatched input. Confirmed steering uses `deliveryId` on the drain and delivery records, so a delayed acknowledgement stays at its original boundary. Readers combine queued batches in dispatch order and retain the original request when steering arrives before a visible reply. Legacy recordings retain their completed-turn fallback.

Native resume-summary cache version 3 adds only the input and delivery records needed across the summary/tail boundary. Earlier derived caches rebuild from the unchanged event log. Ollama execution projections retain accepted steering within the same completed execution and its eligible compaction cut.

`scanEventsOfTypes` supports a synchronous visitor for bounded projections.
With a visitor it returns an empty array, streams only matching event types to
the callback and retains no matching-event history. Existing array callers keep
their behavior. Computer's input checker uses this to restore one capped latest
reply even when large later board/activity records fill a fixed byte tail;
the read flushes the existing pending append buffer and never rewrites history.

`replayEvents(cwd, wfid, fromSeq)`:

1. Open the file for reading.
2. Stream line-by-line (newline-delimited).
3. Parse each line; emit each event with `seq > fromSeq` to the caller.
4. On reaching the end, return.

Used by `handleRehydrateWorkflows` to fill the gap between client `lastSeq` and server head.

**Branch-aware pre-pass (Native).** When `meta.leafSeq` is set, the Claude Native resume path (`resumeSummary.ts`) does *not* replay flat seq order: `walkBranchSeqs` / `filterEventsToBranch` walk the lineage from the physical tail, with `leafSeq` enabling branch mode and supplying a fallback, treating each `leaf_move` they land on as a redirect to that event's `targetSeq`, and filter the event stream to just the live branch's seqs. `leafSeq` ABSENT ⇒ identity (events returned unchanged) ⇒ byte-identical to flat replay behavior - the load-bearing no-regression invariant. The branch is then bounded like any other resume: recent turns within 1 MiB of replayed text stay exact and older ones become the 128 KiB digest. A log holding board copies from releases through 0.2.13 takes the same streamed path, which skips them for the budget and keeps their seqs in the parent chain. The log is never rewritten. This feeds the Native worker's `messages[]` cold-rebuild only; CLI/Codex (session-id / rollout resume) ignore `leafSeq`, which is why REWIND CONVERSATION is gated Native-only in v1.

REWIND CONVERSATION reserves primary admission before asynchronous validation. Branch mode is saved before the head move is published; failed metadata writes leave the head unchanged. The final ownership check, head publication and cached-worker disposal run together. Revoked work cannot dispose a newer turn.

### First-seq detection (snapshot-only fallback)

`readFirstSeq(cwd, wfid)`:

1. Read the first 4 KB of the file.
2. Parse the first complete line.
3. Return its `seq` (or 0 if file is empty / unparseable).

Called when deciding between replay and snapshot-only. If `clientLastSeq + 1 < firstSeq`, events have been lost (on-disk file was rotated or trimmed manually) and replay can't fill the gap; fall back to snapshot-only.

### Init

`initWorkflowStore(cwd, wfid)`:

1. Validate the wfid shape.
2. Look up or create the buffer.
3. If new buffer: ensure `.arco/.gitignore`, then create `workflows/<wfid>/artifacts/`.
4. Read latest seq from disk to seed `buf.seq`.
5. Mark `initialized = true`.

**GOTCHA - must `await initWorkflowStore` before the first broadcast.** If `persistAndStampSeq` is called before init resolves, seq stamping silently no-ops (the message goes live but doesn't persist). `handleCreateWorkflow` and `handleRehydrateWorkflows` both await before any broadcast.

### Shutdown

`flushAll` walks every buffer, cancels pending timers, awaits in-flight flushes, performs a final flush of any pending. Called from the SIGTERM/SIGINT handler before `process.exit`.

### What's persisted vs transient

See [`PROTOCOL.md`](PROTOCOL.md) for the full breakdown. Briefly:

- **Persisted** (workflowId-scoped): `user_message_echo`, `primary_*`, `worker_*` (except `worker_activity`), `review_*`, `handoff_*`, `spawn_from_here_*` (most), `system_notice`, `queued_message_cancelled`, `plan_attached/detached`, `conversation_changed`, and `workflow_created`. Other persisted events support specific durable features: `operator_label` and `queue_update` support HISTORY and queue replay; `branch_summary` remains reserved; `task_started`, `task_status`, `plan_set`, and `plan_exited` are written to the parent workflow; `hook_rewrote_input`, `tool_gate_triggered`, and `ctx_action` record Native tool changes; `tool_filtered` records filtered output and stores recoverable raw output when filtering changes the bytes; `context_folded` and `tool_evicted` reset Native replay state and retain raw tool output; `gate_required`, `gate_resolved`, and `gate_standing` form the approval audit; `leaf_move` records conversation rewinds; `tool_posture_set` records the session-local tool posture; `peer_message_sent`, `peer_message_received`, `peer_send_rejected`, and `cluster_auto_turn_fired` record cluster messaging; `native_compacted` is a replay marker for Native compaction; `task_ledger_event` rebuilds task state and comments; and `goal_set` records the North Star value after it is durable. Raw filtered and evicted outputs are compressed under `artifacts/raw-tools/` and referenced by their events.
- **Transient** (broadcast but not persisted): `connected`, `quota_status`, `context_usage`, `session_entry` (the JSONL is the source of truth elsewhere), `session_history_status`, `worker_activity`, `primary_activity`, `workflow_state_snapshot`, `shutdown`, `error`, `capabilities_*`, `spawn_from_here_complete`, `queued_messages_drained` (drain confirmation), `codex_token_snapshot` (derived from the on-disk rollout), `todos_updated` (Native worker holds canonical state), `context_budget` (token-budget meter - derived each turn from the persisted `lastPromptTokens`, never persisted itself), `ultracode_fleet_progress` (- live per-turn snapshot of the background subagent fleet; like `context_usage` a snapshot replaces the prior in place, never landed in events.jsonl), `task_ledger_snapshot` (since 0.1.4; the full board copy is sent through `sendWorkflowLive`; `task_ledger_event` stays persisted and the board lives in `project/tasks.json`).

The transient set is derived state; if the client disconnects and reconnects, the snapshot reconstructs them.

**Queue replay is not queue recovery.** `user_message_echo` and `queue_update` are buffered event-log records, not an acknowledgment that the event reached durable storage. Queue items and their expanded context, attachments and picked skills live in workflow memory. A browser reconnect to the same server process can reattach to that queue; a cold server restart creates a new workflow state with an empty executable queue. Historical replay can still show a queue snapshot from before the restart. A displayed pending item therefore may not be executable, while an absent completion event does not prove that a provider or tool had no effect. See [Operations](OPERATIONS.md#recovering-a-submitted-turn) and the [WebSocket protocol](PROTOCOL.md).

### Task children (special replay rule)

Task lifecycle events are persisted on the parent workflow but the **client-side `taskChildren` map is rebuilt from those events**, not loaded from disk. To make refresh-after-settle work, the server re-broadcasts `task_started` and `task_status` events on rehydrate **regardless of `clientLastSeq`** (and, for a start with no recorded final status whose child is not running, sends that browser an unpersisted `cancelled` status) - without that, a workflow whose only Task fan-out happened pre-refresh would come up showing `0s · RUNNING` forever (the lifecycle events sit below the seq cutoff). The client's `recordTaskStarted` / `recordTaskStatus` actions are idempotent so re-broadcast is safe; the same `taskChildren` map is also added to the Zustand store's `partialize` allow-list so settled state survives reload without depending on the replay path.

---

## meta.json

Missing metadata is recreated from the authoritative workflow configuration at creation, reconnect, before a turn, and when a provider session id is discovered. A known live id and its account binding are saved; existing metadata and concurrent updates are preserved under the metadata lock. Incognito writes no metadata. A write failure produces a notice that a restart may lose the resume id.

Recreating a file cannot recover an id already lost before restart. Arco does not guess from the session index or provider rollouts. Codex, Cursor and Claude CLI tabs with earlier replies but no saved external conversation show `CTX: -`; old usage remains historical. A new provider conversation produces one durable notice, then waits for its own context reading. Claude Native and local providers can replay their retained history without an external id. Missing authored state still needs its originals or a backup.

A missing live log can mean that a workflow has no saved turns. A live log path that opens but is not a regular file counts as a reconstruction failure even if its reported size is zero. A Native reconstruction failure adds one persisted `system_notice` through the existing conversation-notice path: "Earlier context could not be rebuilt for this conversation, so the agent continues without it. Earlier messages remain in this tab." For a refused oversized parse, the same line names the 1024 MiB reconstruction limit. It does not delete or rewrite history. A CLI initial-history read failure similarly says that the saved conversation is intact and future messages will appear when readable. These notices describe different failures from a lost external conversation id; they do not claim that the provider lost its saved conversation.

Per-workflow identity file. Atomic writes via `atomicFile.ts`. The type is `WorkflowMeta` in `server/src/workflowMeta.ts` (exhaustive list there); `workflowConfigFromMeta` is the single meta -> `WorkflowConfig` projection used on rehydrate and Past Chats reopen - a new persisted per-tab field must be added to **both** or it silently resets on restart.

```ts
interface WorkflowMeta {
  workflowId: string;
  scratchEmptiedPending?: { keptItems: number; at: number }; // an explicit close emptied scratch; the next agent turn is told, then it is cleared
  schemaVersion?: number; // 2 = current schema; absent / 1 = older events.jsonl files without parentEventSeq
  name: string;
  cwd: string;
  kind?: 'workflow' | 'chat';            // 'chat' ⇒ projectless Chat tab (cwd = ~/.arco/chats/<wfid>)
  createdAt: number;
  lastActiveAt: number;
  lastUserPreview?: string;              // flattened newest operator turn - Past Chats subtitle without reading JSONL
  primaryProvider: ProviderName;
  primaryModel: ModelName;
  primaryEffort: EffortLevel;
  antigravitySkipPermissions?: boolean;  // Antigravity CLI tabs only: the saved skip-permissions choice (other providers always run with it)
  providerAccountRef?: string;           // bound provider-account profile (providerAccounts.ts)
  resolvedModelId?: string;              // concrete id served behind an alias tab (capability gating on turn 1 after restart)
  cliSessions: WorkflowCliSession[];     // session ledger; Computer fresh starts retire Codex entries
  providerConversationPendingReading?: boolean; // a replacement external conversation has not reported its own context reading yet (CTX: -)
  history?: SessionHistoryEntry[];       // archived sessions (Handoff / Computer fresh context)
  handoffHistory?: HandoffHistorySource[]; // frozen handoff ancestry granted to this conversation (handoffHistory.ts), separate from Task parentage
  computerContext?: ComputerContextState; // saved Computer policy + reset boundary metadata
  operator: string;
  lastEventSeq: number | null;           // bookmark
  lastTranscriptSeq: number | null;
  compactedAt: number | null;
  autoHandoff?: { enabled, afterCompactions?, warnAt?, autoAt?, mode?: 'quick' | 'original-worker' | 'fresh-summarizer', summarizer?: { provider, model?, effort? } };
  autoHandoffCount?: { session?, count };
  claudeTransport?: 'cli' | 'native';
  codexTransport?: 'exec' | 'appserver';
  codexContextPolicy?: 'max' | 'standard';  // absent ⇒ MAX (dynamic from the account's models_cache.json)
  chatWebAccess?: boolean;               // chat-only; absent ⇒ chatWebArmed default (on for saved chats)
  voiceOperator?: boolean;               // this Chat is the Computer voice operator (docs/VOICE.md)
  autoCompaction?: AutoCompactionPolicy; // per-worker auto-compaction override; absent ⇒ inherit cluster or Provider
  autoFold?: { enabled: boolean; foldAt: number; tailBudget?: number };  // per-tab auto-fold (Native)
  reviewSafeMode?: 'off' | 'on';         // DEBAG per-tab durable review gate; absent on rehydrate ⇒ OFF
  leafSeq?: number; // fork head pointer; absent ⇒ head is physical tail
  calibration?: { ratio, overhead, lastGroundTruth };
  planId?: string;
  planLastSeenUpdatedAt?: number;
  disableRssGuard?: boolean;
  preview?: { port: number; framework?: string; manual: boolean };
  // Older efficiencyAutoCompact values are read only for migration.
  efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive';
  efficiencyFactForce?: 'on' | 'off';
  efficiencySandbox?: 'off' | 'on';
  outputStyle?: 'normal' | 'plain' | 'terse' | 'lite' | 'caveman';   // unset = plain; legacy 'lite' read as 'plain', 'caveman' as 'terse'
  goal?: string;                                           // operator-set north-star; absent ⇒ none; ≤ 2048 B
  pinnedSkills?: Array<{ scope: 'project' | 'global'; slug: string }>; // standing SKILLS pins; bodies remain in SKILL.md
  ultracode?: boolean;                                     // sticky ultracode mode; default off; claude-only
  webSearchMaxUses?: number;                               // per-tab Native web_search/web_fetch and separate read_url per-turn budgets; absent = 15
  claudeNativeThinkingDisplay?: 'omitted' | 'summarized' | 'updates';  // adaptive-thinking display; default 'omitted'; Native-only
  nativeSubagents?: { maxRunning?: number; maxStarts?: number; model?: string; background?: boolean };  // Claude Native Task limits, model and Background sub-agents; absent ⇒ Settings/defaults
  claudeNativeTaskDisabled?: boolean;    // server-set marker kept when a Task child is restored, so the child cannot start its own Task children
  claudeNativeForceInterleavedThinkingBeta?: boolean;
  claudeNativeCompact?: boolean;         // Anthropic server-side compaction opt-in
  claudeNativeCompactUserSetAt?: number; // marks an explicit re-opt-in after the default flipped off
  nativeCompactAutoContinue?: boolean;
  efficiencyConfigProtection?: 'on' | 'off';
  remoteEnabled?: boolean;               // management-hub opt-in
  remoteGatesEnabled?: boolean;          // second arming: resolve DEBAG gates from the phone console
  managedWorktreeSourceCwd?: string;     // bake-off attempt -> inherit SOURCE checkout's DD7 trust
  genesisSeed?: GenesisSeed;
  ollamaParams?: Record<string, unknown>;
  codebaseMemory?: { attached: boolean; indexPath?: string; lastIndexedAt?: number; fileCount?: number };
  mcpAllow?: McpWorkflowAllow[];                            // per-server allow-list, keyed by serverId
  previewHistory?: PreviewHistoryEntry[];
  parentWorkflowId?: string;                               // set when minted by a Native Task call
}

interface WorkflowCliSession {
  provider: ProviderName;
  sessionId: string;
  createdAt: number;
  providerAccountRef?: string;            // bound provider-account id (providerAccounts.ts)
}

interface SessionHistoryEntry {
  sessionId: string;
  provider: ProviderName;
  startedAt: number;
  endedAt: number;
  turnCount: number;
  archivedReason: 'handoff' | 'fresh-cascade-reset' | 'computer-fresh-context';
  handoffArtifactName?: string;
}
```

### Atomic write pattern

**One primitive: `server/src/atomicFile.ts`.** Every JSON/text store in the server writes through it. Do not hand-roll `tmp + rename` in a new store.

```ts
import { atomicWriteFile } from './atomicFile.js';
await atomicWriteFile(path, JSON.stringify(next, null, 2) + '\n');
```

The sequence is `mkdir -p` -> write temp -> **fsync** -> `rename` -> `rm` temp in `finally`. Options: `{ durability: 'durable' | 'advisory', mode, skipMkdir }`. `atomicWriteFileSync` is the sync twin, used only by the PID registries (which write from the shutdown path, where an async write would not finish before exit).

Why each part:

- **`rename` within one filesystem is atomic per POSIX**, so a reader never sees a half-written file. This is why the temp MUST live in the target's own directory - a temp in `os.tmpdir` can land on a different mount, where `rename` silently degrades to a copy.
- **fsync before the rename.** `rename` only orders the *directory entry*; the bytes can still be in the page cache. Without the fsync a crash can leave a **zero-length file where a good one used to be** - the actual data-loss mode, and the reason `meta.json` / `trust.json` / `settings.json` pay for it. Pass `durability: 'advisory'` for best-effort telemetry whose loss is harmless (`recent-files.jsonl`, `skill-usage.json`); those callers already swallow write failures.
- **`randomUUID` in the temp name.** The old per-store copies keyed the temp on `${pid}` (or `${pid}.${Date.now}`), so two writes to one target inside the same millisecond of this long-lived process collided. A UUID removes the window instead of narrowing it.
- **`finally` cleanup.** A failed serialize / write / rename used to orphan the temp file next to the target forever. (An earlier revision of this doc claimed `crashRecovery.ts` swept those - it never did; that module only rebuilds workflow state from `known-cwds.json`. The `finally` covers every in-process failure path; only a hard `SIGKILL` mid-write can still orphan a temp.)

**Deliberately NOT fsyncing the parent directory.** That would only make the *rename itself* crash-durable. Without it a crash can lose the update, but the previous good file survives intact - losing an update is safe, a truncated file is not.

**Read-modify-write needs more than an atomic write.** Unique temp names stop two writers colliding on the rename; they do **not** stop two readers loading the same old state and last-writer-wins dropping one mutation. Any store that reads-then-writes wraps the whole critical section in `withFileLock(key, fn)` (same module - an in-process promise chain keyed per file). Currently applied to `patchSettings`, `writeTrustDecision` / `removeTrustDecision`, `rememberCwd`, `recordSkillRead`, the cluster mailbox (enqueue / drain / discard / member-replace all lock `clusterMailboxRoot(clusterId)`), cluster `meta.json` setters (`clusterStore.ts`  `withClusterMetaLock`, order meta -> mailbox), the cluster plan bridge (`cluster-plan:<id>`), `planStore.ts` index mutators, `session-index.json`, and task-ledger comment appends (`appendLedgerComment`, same per-board lock as `persistLedgerMutation`). **`meta.json` read-modify-write goes through `updateMeta(cwd, wfid, mutate)`** (`workflowMeta.ts`), which holds the lock on the meta path; every helper there (`touchLastActive`, `appendCliSession`, `setResolvedModelId`, `reconcileLatestCliSession`, ...) is built on it. A bare `readMeta` -> `writeMeta` pair is still unserialized - convert it to `updateMeta`. `withFileLock` is not re-entrant: never call `updateMeta` (or a helper built on it) from inside a `mutate` for the same workflow.

**Not for `events.jsonl`.** That log is append-only through `workflowStore.ts` and must never be rewritten through this primitive.

### Field-by-field

- **`workflowId`** - UUID matching `^[a-zA-Z0-9-]{1,64}$`. Stable across server restarts.
- **`schemaVersion`** - current value `2`. Absent or `1` on older metas. Migration is **lazy-on-read**: a v1 meta loads as-is and is rewritten as v2 the next time `writeMeta` runs against it (any meta-mutating handler - `touchLastActive`, `appendCliSession`, etc.). No events.jsonl rewrite - replay infers `parentEventSeq` from seq order on v1 events.
- **`name`** - operator-provided display name. Editable.
- **`cwd`** - absolute path to the working directory. Used for everything path-scoped.
- **`createdAt` / `lastActiveAt`** - epoch ms. `lastActiveAt` updates on every primary turn (via `touchLastActive`).
- **`primaryProvider/Model/Effort`** - current primary config. renamed these from `orchestrator*`; `readMeta` has a back-compat shim that maps the old keys -> new keys, so older meta files still load.
- **`cliSessions[]`** - ledger of CLI sessions bound to this workflow. Newest last. Entries are added on session mint; for Codex, the placeholder UUID is reconciled in place once the real thread_id arrives (`reconcileLatestCliSession`). Computer fresh-context boundaries retire Codex entries after archiving the active session; this prevents restart from resuming an archived thread.
- **`history[]`** - archived sessions from Handoff or Computer fresh starts (`archivedReason: 'computer-fresh-context'`). Handoff sessions can appear in both `cliSessions[]` and `history[]` (live, then later rotated). Carries timestamps and a turnCount snapshot; Handoff entries also carry their artifact link.
- **`computerContext`** - Computer-only reset policy and boundary state: `resetAtPercent` (undefined selects 50% subscription / 75% local; null means OFF), `keepContext` (default false), `resets`, optional `pendingFresh`, `pendingFreshReason`, `lastResetAt`, `lastResetSeq`, `lastResetReason` and `previousSessionId`. `voice/computerContext.ts` serializes controls/reset checks and uses `updateMeta` for atomic archive + active-ledger retirement before broadcasting `computer_context_updated`. Saved transcript/rollout remain intact; no old messages or summary reach the next model thread. Incognito state stays memory-only; losing its ephemeral Codex connection clears it visibly with reason `recovery`. Ordinary manual/threshold resets wait for a settled turn/queue; the stall watchdog only stops work and cancels queued requests, never executes a command on a timer.
- **`operator`** - currently always `'operator'`; multi-user support is unimplemented.
- **`lastEventSeq` / `lastTranscriptSeq`** - bookmarks; rarely read in Lite. Vestigial from earlier autonomous version's recovery flows.
- **`compactedAt`** - null in Lite. Vestigial.
- **`autoHandoff`** - `{ enabled: bool, afterCompactions: 1-20 }` plus optional `mode` and `summarizer`. Persisted from the CONFIG tab. Read by `maybeAutoHandoff` at each turn boundary. Files from before 0.1.5 carry `warnAt` / `autoAt` instead; they are read as the same `enabled` with 5 compactions. Every write keeps `warnAt` / `autoAt` (the saved pair, else 75 and 90, within 0.1.4's ranges of 60-85 and 75-95) and 0.1.5 ignores them: Arco 0.1.4 hands off only when both are present, so a tab that is on keeps handing off at 90% after going back.
- **`autoHandoffCount`** - `{ session?, count }`, the compactions counted in the conversation `session` (the primary session id), so a restart keeps the count. A different session reads as 0; a completed handoff resets it. Arco 0.1.4 ignores it.
- **`autoFold`** - `{ enabled, foldAt, tailBudget? }`. Per-tab arming of the deterministic in-place Fold auto-trigger (Claude Native). Persisted so arming survives restart; default OFF.
- **`reviewSafeMode`** - `'off' | 'on'` (DEBAG). Arms the durable edit-before-approve gate. Default OFF; **absent on rehydrate ⇒ OFF** (opting in is always explicit). Native-only. Drives whether `gate-approvals.json` is written.
- **`leafSeq`** - fork head. Absent ⇒ head is the physical file tail (byte-identical, no-regression invariant). When set, the Native branch-aware replay walks lineage following `leaf_move` redirects so a rewound head replays only its own branch.
- **`calibration`** - `{ ratio, overhead, lastGroundTruth }`. The persisted ground-truth context-fill ratio for the current CLI session. Seeded into `WorkflowState.calibration` on rehydrate so a server restart doesn't drop back to the default heuristic. `zonesCalibrated` (in-memory) is **not** persisted - restart re-enters zones fresh so calibration refreshes against current session state.
- **`planId` / `planLastSeenUpdatedAt`** - attached plan and the plan's `updatedAt` at last injection. If the plan body is edited between turns, the next turn detects the difference and injects a refresh notice so the agent picks up the change.
- **`disableRssGuard`** - opt-out for the 32 GB tree-RSS kill. Set only for workflows running legitimate high-memory workloads (kernel compiles, big LTO links). Honored only for primary turns; reviewers and handoff reflections always run under the global cap.
- **`preview`** - `{ port, framework?, manual }`. Currently bound dev-server port for the Preview tab. `manual: true` means the operator typed the port and hit BIND; `manual: false` means `previewAutoDetect` resolved it. The auto-detector never overwrites a `manual: true` entry. On rehydrate the server broadcasts `preview_set` with `freshlyBound: false` so the UI restores the iframe without auto-flipping the active tab.
- **`previewHistory`** - most-recent-first list of bound dev-server ports for this workflow (capped at 5). Append on every successful `set_preview_port`; consecutive same-port events dedupe to a timestamp refresh. Replayed via `preview_history` on rehydrate alongside `preview_set` so reconnect doesn't lose the chain.
- **`claudeTransport`** - `'cli' | 'native' | undefined`. Per-tab override of the global `claude.transport` setting. Persisted so tab reload picks up the choice without consulting cascade. **Meta-reconcile is gated on `claudeTransport !== 'native'`** - Native sessions write no CLI rollout, so the dispatcher must not pin a phantom CLI session UUID on `wf.primarySessionId` (it would auto-degrade an original-worker Spawn into a `claude --resume <phantom>` against a missing rollout, killing the handoff silently). **Session storage note:** the CLI writes `~/.claude/projects/<cwd-hash>/<sessionId>.jsonl` (or the configured Claude home). Arco's `sessionJsonl.ts` watcher reads only bytes after its last complete newline, using 64 KiB chunks and leaving a partial record for the next notification. It watches the parent directory so replacing the file does not strand the watcher on the old inode; a changed file identity or a size below the saved offset resets reading to byte zero. The watcher never writes the session file. Native history is rebuilt from Arco's event log and does not start this CLI watcher. Initial CLI loading uses the same 64 KiB chunks, decodes one complete LF-terminated record at a time, and returns the complete byte boundary for the watcher. It still retains the entries required by the existing history API; paging is unchanged. A missing file is empty history; other read failures produce one session-history notice. The watcher is still installed and anchors at the first readable complete boundary, preventing historical terminal rows from becoming false concurrent-session warnings.
- **`codexTransport`** - `'exec' | 'appserver' | undefined`. Per-tab override of the global `codex.transport` setting; same persistence semantics.
- **`claudeNativeCompact`** / **`autoHandoff`** - per-tab toggles for Native server-side compaction and Arco-managed handoff. See PROVIDERS.md Native management.
- **Legacy `efficiencyAutoCompact`** - read only for migration: conservative becomes On at 80%, aggressive becomes On at 70%, and off leaves Provider. A saved explicit policy wins.
- **`efficiencyToolFilter`** - `'off' | 'conservative' | 'aggressive' | undefined` .  Per-tab Native tool-result filter mode. Honored only on Claude Native turns.
- **`outputStyle`** - `'normal' | 'plain' | 'terse' | undefined`. Per-tab output-style picker. Unset means the default, `'plain'` (`DEFAULT_OUTPUT_STYLE`), which is never written. Persists across server restart; not offered for Antigravity CLI. Review / Handoff seed / DOCS / GIT primitives hard-code `'normal'` regardless of the persisted value. Legacy values are aliased on read: `'lite'` (before 0.1.5) to `'plain'`, `'caveman'` (before 2026-05-10) to `'terse'`. See PROVIDERS.md.
- **`goal`** - `string | undefined`. Per-tab operator-set persistent **north-star**: a short free-text objective injected as a stable system block on supported turns (Native, CLI Claude, both Codex, Cursor (ACP + print), Ollama/llama.cpp/LM Studio); Antigravity CLI does not receive it. Zero model authority - pure steering context, never a controller; there is no model tool that mutates it. Persists across server restart; absent/blank on rehydrate ⇒ no block (byte-identical to pre-feature behavior). Capped at `GOAL_MAX_BYTES = 2048` (trimmed on write by `capGoal`). Set/edit/clear via `update_primary_config`, which emits a `goal_set { goal, byteLen }` event to `events.jsonl`. **Unlike `outputStyle`**, Review / Handoff / DOCS / GIT / Spawn / Task-child seeds INHERIT it. See [TASK_LEDGER.md](TASK_LEDGER.md).
- **`ultracode`** - `boolean | undefined`. Sticky ultracode mode; default OFF. Survives restart so a tab left in ultracode resumes there. Claude-only.
- **`webSearchMaxUses`** - `number | undefined`. Per-tab Native `web_search`/`web_fetch` per-turn budget (server-tool `max_uses`) and separate `read_url` attempt cap. Absent uses the Arco default (15). Native-only.
- **`claudeNativeThinkingDisplay`** - `'omitted' | 'summarized' | 'updates' | undefined`. Adaptive-thinking display; default `'omitted'` when absent; `'summarized'` streams thinking into the Activity tab; `'updates'` only on models with `supportsThinkingDisplayUpdates`. Native-only.
- **`nativeSubagents`** - `{ maxRunning?, maxStarts?, model?, background? } | undefined`. Per-tab Claude Native Task policy. Absent fields inherit Settings, then defaults (4 running, 8 starts per turn, Agent's choice, Background Allowed). `background: false` makes every `Task` call wait. See [Background sub-agents](PROVIDERS.md#background-sub-agents).
- **`kind` / `lastUserPreview` / `chatWebAccess`** - Chat-mode fields. `kind:'chat'` routes the meta to `~/.arco/chats/`, skips the project session-index upsert, and is what `GET /api/chats` filters on; `lastUserPreview` is capped + flattened on write so Past Chats never reads JSONL; `chatWebAccess` is written only for chat metas.
- **`codexContextPolicy`** - `'max' | 'standard' | undefined`. Absent ⇒ MAX, resolved at spawn from the account's `$CODEX_HOME/models_cache.json`. Part of the app-server bootstrap signature, so a change recycles the child and resumes the same thread.
- **`resolvedModelId`** - the concrete id the API served behind an alias (`opus` -> `claude-opus-5-5`), written fire-and-forget by the Native worker so turn 1 after a restart gates capabilities correctly. The alias stays in `primaryModel` so auto-tracking is preserved.
- **`parentWorkflowId`** - set when this workflow was minted by a Native `Task` tool call. Both `meta.json` and the broadcast `workflow_created` carry it; the client uses it to suppress tab creation + active-tab switch while the workflow is parented + unpromoted (TabBar filters parented children where `!promoted`).

### Read / write helpers

- `readMeta(cwd, wfid)` - load + validate. Includes the `orchestrator*` -> `primary*` back-compat shim. Returns `null` if missing.
- `ensureMeta(cwd, seed)` - read or create-from-seed. Used on rehydrate for metas that predate meta.json.
- `writeMeta(cwd, meta)` - atomic full-file write; stamps `schemaVersion`, then fires (never awaits) the Recall upsert and, for non-chat metas, the session-index upsert - both are rebuildable projections, so their failure never fails the meta write.
- `workflowConfigFromMeta(meta, cwd)` - meta -> `WorkflowConfig` projection (rehydrate, Past Chats).
- `setResolvedModelId`, `clearProviderCliSessions`, `setMcpAllow`, `setMcpProbedTools` - single-field mutators.
- `appendCliSession(cwd, wfid, session)` - append to `cliSessions[]`.
- `reconcileLatestCliSession(cwd, wfid, realSessionId)` - replace the latest entry's `sessionId` (Codex placeholder reconciliation).
- `appendHistoryEntry(cwd, wfid, entry)` - append to `history[]`.
- `touchLastActive(cwd, wfid)` - update `lastActiveAt` only.
- `listWorkflowMetas(cwd)` - list all workflows under a cwd (tooling helper).

---

## sandbox.db

`<cwd>/.arco/workflows/<wfid>/sandbox.db` - per-tab SQLite database opened by `server/src/providers/claude-native/sandboxStore.ts` (via `better-sqlite3`). Holds chunks produced by `ctx_execute` for later retrieval via `ctx_search` (BM25 over FTS5) / `ctx_fetch` (by chunkId). Only created when the operator flips `efficiencySandbox = 'on'` on a Claude Native tab; tabs that never opt in have no file on disk.

Schema (one `chunks` table + one FTS5 virtual table + two triggers keeping the mirror in sync):

```sql
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  language TEXT NOT NULL,
  content TEXT NOT NULL,
  byte_len INTEGER NOT NULL,
  created_at INTEGER NOT NULL);
CREATE VIRTUAL TABLE chunks_fts USING fts5(content, content='chunks', content_rowid='id');
```

`journal_mode=WAL`, so the file pair `sandbox.db-wal` + `sandbox.db-shm` lives alongside while the database is open. Best-effort-unlinked together with the main file on `remove_workflow` / `destroySandbox`. The `sandbox-tmp/run-XXXX/` directories are per-call subprocess workdirs (script + cwd-writes) and are `rmSync`-cleaned when the call settles; a process-kill (SIGTERM / SIGKILL escalation on the executor's 10 s timeout) may leave one behind which the next workflow tear-down won't sweep (they're harmless but visible - a `find` reaper is a possible future cleanup task).

**Lifecycle:**

- Created lazily on first `ctx_execute` insert (or operator click on the Files-tab SANDBOX sub-section's stats endpoint, which triggers a `getSandboxStore` that opens the file with `CREATE TABLE IF NOT EXISTS`).
- Operator CLEAR DB (`POST /api/workflows/:wfId/sandbox/clear`) truncates the table and rebuilds the FTS5 index - file stays on disk, ready for new chunks.
- Tab close (`remove_workflow`) closes the cached handle and unlinks the file + WAL sidecars.
- Server restart with workflow still alive: rehydrate restores `WorkflowConfig.efficiencySandbox` from meta.json; the next ctx_execute call re-opens the file (chunks preserved).

**Not persisted via the standard event ledger.** Chunks live in SQLite, not events.jsonl. The events.jsonl ledger records `sandbox_chunk_added` / `sandbox_db_cleared` events for transcript-review attribution, but the chunk *content* is in the sandbox.db only - the rationale being that ctx_execute output may be large enough that NDJSON-stamping every byte through `persistAndStampSeq` would balloon events.jsonl pathologically. The SQLite file is per-tab and unlinked on tab close, so there's no aggregate-storage concern; if the operator wants a chunk preserved across tab closes they should ctx_fetch it and have the model commit it to a file via `Write`.

---

## gate-approvals.json (DEBAG)

`<cwd>/.arco/workflows/<wfid>/gate-approvals.json` - per-workflow, session-scoped sidecar written by `server/src/providers/claude-native/gateStore.ts` (atomic tmp+rename). Shape `{ schemaVersion: 1, pending: PendingGateRecord[], standing: StandingApproval[] }`. `pending[]` holds any unresolved gate so a system restart can re-surface the approval card (`rehydrateGatesOnce`); `standing[]` holds "approve all like this" approvals keyed by the gate's non-lossy `signature` (a changed signature means a fresh gate, never silently re-approved). **events.jsonl stays the durable gate audit source of truth** (`gate_required` / `gate_resolved` / `gate_standing`); this sidecar is only the fast rehydrate lookup. Per-workflow (never cross-member on a shared cwd) and Native tool dispatch is sequential, so the read-modify-write needs no lock. Only written when the operator arms `reviewSafeMode='on'` on a Claude Native tab; tabs that never opt in have no file on disk.

---

## Artifacts

The per-workflow `artifacts/` folder holds conversation deliverables Arco
surfaces in chat and in ARTIFACTS or Outputs: reviews, handoff-related
outputs, report files and other finished work for that tab. Put files the
operator wants kept in the project (documentation, a README, notes to commit)
in the project tree, for example `docs/`, not only under
`.arco/workflows/<wfid>/artifacts/`. Large intermediate files belong in the
sibling `scratch/` folder. `.arco/` itself is local state and is not committed,
except a skill shared through SHARE WITH REPOSITORY (see
[Project `.arco/.gitignore`](#project-arcogitignore)).

`<cwd>/.arco/workflows/<wfid>/artifacts/review-<ts>.md` - Review primitive outputs. YAML frontmatter + body:

```markdown
---
reviewId: review-1719999999-abc
createdAt: 2026-04-26T10:30:00.000Z
verdict: MINOR
contextRef: { kind: 'last-turn' }
reviewer: { provider: codex, model: high, effort: high }
primary: { provider: claude, model: opus, effort: high }
---

## Summary
The change correctly addresses the reported bug...

## Concerns
- The `recordTurnCancelled` clear path skips...

Verdict: MINOR
```

Other artifact paths (worker-written outputs from a primary turn) live in the same `artifacts/` directory but use whatever name the primary chose.

Served by `GET /api/workflows/artifact?path=<cwd>&workflowId=<wfid>&name=<filename>`.

---

## Handoffs

`<cwd>/.arco/workflows/<wfid>/handoffs/handoff-<ts>.md` - Handoff primitive outputs.

The three modes produce different content:

- **`quick`** - the default. Arco assembles recent conversation, the prior-turn action digest and Git state without a writer model, within a conservative 20% budget of the target model window (4,096 tokens when unknown).

- **`original-worker`** - the primary's self-reflection. Open-ended structure: the primary reflects without project tools and Arco saves its reply. Git facts are supplied by Arco. Written modes default to medium effort unless an effort was chosen.
- **`fresh-summarizer`** - an ephemeral worker's structured summary based on the rendered transcript. Lower fidelity; doesn't see git state or project files.

Served by `GET /api/workflows/handoff?path=<cwd>&workflowId=<wfid>&name=<filename>`. Separate endpoint from `/artifact` so the path-traversal guard stays tight on each.

---

## Plan store

`server/src/planStore.ts` manages long-form markdown briefs scoped per cwd. Plans live at `<cwd>/.arco/plans/`:

```text
plans/
├── index.json                       # [{ id, title, createdAt, updatedAt, attachments, completedAt }]
├── <planId>.md                      # markdown body
├── <planId>.refs/                   # reference docs, directory-listed (no index entry)
│   ├── <slug>.md                    # one reference doc (max 256 KB)
│   └── <slug>.files/                # sources copied with a research report sent to the plan (research/sendToProject.ts); removed with the doc
└── .history/<sha256>.md             # each distinct cluster plan body, written once (planHistory.ts)
```

List summaries also carry `taskCount` (the number of checklist items, cached per file); it is computed on read and not stored in `index.json`.

`index.json` entry shape:

```ts
{
  id: string,
  title: string,
  createdAt: number,
  updatedAt: number,
  attachments?: Array<{                // every attach/detach span (open + closed)
    workflowId: string,
    workflowName: string,              // snapshotted at attach time
    attachedAt: number,
    detachedAt: number | null,         // null = currently attached
  }>,
  completedAt?: number | null,         // null/undefined = active; timestamp = archived
}
```

Constraints:

- Title: max 200 chars
- Body: max 256 KB
- Per-cwd, not per-workflow - same plan can be attached to multiple workflows simultaneously.
- Multiple plans per cwd.
- No auto-binding by cwd; explicit attachment via `plan_attach` WS message or by clicking a plan in the Plan tab list.

### Helpers

- `listPlans(cwd)` - return summaries sorted by `updatedAt` desc.
- `readPlan(cwd, planId)` - return `PlanFull` `{ id, title, body, createdAt, updatedAt, attachments?, completedAt? }`. Returns `null` on missing.
- `readPlanSummary(cwd, planId)` - same shape minus `body`. Used by attach handlers that don't need the body.
- `createPlan(cwd, { title, body })` - mint a new planId, write `index.json` + `<id>.md`. Initializes `attachments: []` and `completedAt: null`.
- `updatePlan(cwd, planId, { title?, body?, completedAt? })` - partial update; bumps `updatedAt`. Body writes hit disk via atomic tmp+rename.
- `movePlan(sourceCwd, planId, targetCwd)` - write the plan and its reference documents to the target, then remove the source under its index lock only while the source still matches the copy (text, title, done state, reference documents). `updatePlan`, `writePlanRef` and `deletePlanRef` take the same lock, so an edit saved during a move is copied to the target and checked again rather than deleted with the source. After three changing rounds the move stops, the source keeps everything and the target copy is removed. Reference files an agent writes with plain file tools bypass the lock.
- `deletePlan(cwd, planId)` - remove the entry from index and unlink the body file. Caller is responsible for detaching workflows beforehand and setting the watcher skip-flag.
- `recordAttachment(cwd, planId, workflowId, workflowName)` - append an open attachment span (idempotent: no-op if an open span for the pair already exists, so rehydrate-replay doesn't double-add).
- `recordDetachment(cwd, planId, workflowId)` - flip the open span's `detachedAt` to now.
- `closeOpenSpansForWorkflow(cwd, workflowId)` - bulk close every open span referencing a workflow. Called from `handleRemoveWorkflow` so closing a tab marks all of its open spans complete (the spans persist in "previously attached" history rather than being deleted).
- `reconcilePlanFile(cwd, planId)` - watcher-driven re-read: if the file exists, bump `updatedAt` (and seed an entry from the H1 if the agent created the file directly); if it's gone, drop the entry and signal `kind: 'deleted'`.

### Filesystem watcher

`acquirePlansWatcher(cwd)` / `releasePlansWatcher(cwd)` (in `server/src/server/broadcast.ts`) ref-count an `fs.watch` on `<cwd>/.arco/plans/`. Acquired on `plan_attach` (and on rehydrate when meta.planId resurfaces); released on `plan_detach`, mark-complete (auto-detach path), tab close, and plan delete.

The watcher debounces 200ms and filters to `*.md`. On fire it calls `reconcilePlanFile` and:

- `kind: 'updated'` -> broadcasts a fresh `plan_attached` (carrying the new `updatedAt`) to every workflow attached to the plan. Clients see `plan?.updatedAt` change -> refetch body via `GET /api/plans/body` -> render the new content (including any new `- [ ]` checklist lines).
- `kind: 'deleted'` -> emulates `plan_detach` for every attached workflow: clears `wf.planId`, scrubs `meta.json`, broadcasts `plan_detached`, releases the watcher.

**Skip-flag dedup.** REST `PATCH` (when it touches the body) and `DELETE` both write the file themselves and broadcast directly; before doing so they push the planId onto `watcherState.skipNext` so the inevitable subsequent watcher fire on that file is consumed silently. Without this the operator UI would receive two `plan_attached` (or detached) messages per edit.

### Per-turn injection

When `wf.planId` is set, `buildPlanPrefix` prepends a one-line `[Active project plan: ...]` header to the user's prompt. The header is always a one-liner - the full body is **never** injected. Three variants based on `meta.planLastSeenUpdatedAt`:

| State | Variant |
|---|---|
| `lastSeen === 0` (first turn after attach) | `"...newly attached. Read the brief at.arco/plans/<id>.md to orient. <livingDocNote>"` |
| `plan.updatedAt > lastSeen` (edited since last turn) | `"...edited since last turn. Re-read.arco/plans/<id>.md if you need the current state. <livingDocNote>"` |
| stable | `"...file:.arco/plans/<id>.md. <livingDocNote>"` |

`<livingDocNote>` is the directive to keep the plan current as work progresses: tick `- [ ]` -> `- [x]`, add findings, update open questions, append sections.

After the turn, `meta.planLastSeenUpdatedAt = plan.updatedAt` so the next turn falls back to the stable form unless another edit lands in between.

**Why one-liner only.** Earlier behavior injected the full body on first attach AND on every edit. Two problems: (a) the agent's own edits (tick-offs etc.) bumped `updatedAt`, which re-injected the body the very next turn - a feedback loop where every working turn re-injected ~1.5-5KB of plan prose; (b) Claude's session JSONL records the full prompt verbatim, so the prefix surfaced as a duplicate user bubble in chat (the clean copy comes from `user_message_echo`). One-liner only avoids both.

**`stripPlanPrefix` in `toSessionEntries`.** Even with the one-liner, the prefix would still echo into chat via the session JSONL. The session_entry emitter strips it via `PLAN_PREFIX_RE = /^\[(?:Active project plan|No project plan is attached)[^\n]*\]\n(?:<plan>\n[\s\S]*?\n<\/plan>\n)?\n/` (it also strips the no-plan authoring note) (the optional `<plan>...</plan>` branch is kept so any historical entries written under the old behavior also strip cleanly). Anchored at message start so user-typed content that mentions plans later is untouched.

Plans survive across workflows, server restarts, and Handoffs. `wf.planId` persists in `meta.json`; rehydrate re-acquires the watcher and idempotently re-records the open attachment span.

### Plan continuity across Handoff and Spawn

- **Handoff** preserves the attachment in-place. The same workflowId and meta.json carry forward; `wf.planId` doesn't move. To make sure the post-handoff session realizes there's a plan attached (its agent has zero context of the prior session), `handleHandoffRequest` resets `meta.planLastSeenUpdatedAt = 0` so the seed turn's `buildPlanPrefix` emits the *newly-attached* form ("Read the brief at.arco/plans/<id>.md to orient") rather than the stable one-liner.
- **Spawn** is plan-free by default. A new workflowId + fresh `meta.json` means `planId` isn't carried over. The SpawnDialog exposes an "Include plan from parent" checkbox (only when the parent has one attached); checking it sets `SpawnFromHereRequestMessage.includePlan: true`. Server-side, `handleSpawnFromHere` then mirrors `handlePlanAttach` for the new workflow: writes `planId` to its meta, runs `recordAttachment` (so the plan's `attachments[]` shows the spawn under "Active in"), acquires the plans-watcher, and broadcasts `plan_attached` to the new tab. The seed turn's prefix is "newly attached" because the new meta starts with `planLastSeenUpdatedAt = 0`.

### Lifecycle: complete vs. delete

- **Mark complete** (`PATCH { completedAt: <ts> }`) - server auto-detaches every workflow currently attached (closes spans, broadcasts `plan_detached`, releases watcher refs), then sets the timestamp. The plan moves into the Plan tab's collapsed "Completed" section.
- **Reopen** (`PATCH { completedAt: null }`) - just clears the timestamp; does NOT auto-attach. The plan returns to the active list; operator clicks to re-attach.
- **Delete** (`DELETE`) - detaches all workflows first, then removes the index entry and the body file. Confirmation is required client-side; this is destructive.

### Coupling

- A deleted plan file leaves the attachment dangling (briefly) - next turn's `buildPlanPrefix` returns empty AND clears `wf.planId` + broadcasts `plan_detached`. The watcher reconcile path independently handles the same case for external deletes.
- `meta.planId` clears on Handoff only if the operator explicitly detaches; otherwise it persists. The Handoff seed prompt acknowledges the attachment so the new session knows what's pinned.

---

## Knowledge base (per-cwd)

`server/src/knowledge/store.ts` manages an operator-owned, per-cwd knowledge base at `<cwd>/.arco/knowledge/` - `index.json` (`{ articles: [{ id, title, tags, alwaysInclude,... }] }`, with each article's summary + byte length mirrored so list/query stay O(N)) plus `<id>.md` bodies. Atomic tmp+rename, cloned from `planStore.ts` / `workflowMeta.ts`. THE FENCE: this store is pure operator-curated state - never LLM-mutated. `alwaysInclude` articles are folded into the primary turn's system prompt up to a KB budget.

---

## Project task ledger (per-cwd)

`server/src/project/taskLedger.ts` writes `<cwd>/.arco/project/tasks.json` - a versioned task-kernel snapshot. The full shape is `{ version, tasks, comments?, runs? }` where `comments` and `runs` are omitted when empty. Legacy `{ tasks }` snapshots (no `version`) still load and are upgraded on the next save. Atomic tmp+rename.

`comments` are durable per-task notes (appended via `cluster_task_comment` / `peerTaskComment`); `runs` are per-task attempt records (opened by dispatch, closed by heartbeat timeout or recovery). Both are rebuilt from `events.jsonl` on cache miss via `rebuildCommentsFromEvents` / `rebuildRunsFromEvents`, so the file is a rebuildable projection - deleting it forces a rebuild from the event log, losing nothing permanent.

The durable record is the `task_ledger_event` stream in the cwd's workflow `events.jsonl` files. Each mutation appends one event (`op` ∈ `create | update | delete | archive | link | unlink | comment | claim | heartbeat | run_started | run_completed | run_failed | run_reclaimed | run_terminated | promote | dispatch_fired | dispatch_skipped`) with a `task?` snapshot and optional `payload.comment` / `payload.run` for comment/run-only lifecycle events.

Full field-level documentation: [`TASK_LEDGER.md`](TASK_LEDGER.md).

## Orchestration proposals (per-cwd)

`server/src/project/orchestrationProposals.ts` writes `<cwd>/.arco/project/orchestration-proposals.json` - the persisted proposal cache for Stage K operator-armed orchestration assist. Shape: `{ version, proposals: OrchestrationProposal[] }`. Atomic write via the shared `atomicFile.ts` primitive.

Proposals are stored only while they are pending operator action (accept / apply / reject). An applied proposal executes through the normal task-kernel APIs (emitting ordinary `task_ledger_event`s) and is then removed from the store; a rejected proposal is removed without mutation. The file is ephemeral by design - deleting it loses any pending proposals but nothing in the task kernel. Full shape and lifecycle: [`TASK_LEDGER.md proposals`](TASK_LEDGER.md).

## Managed task worktrees

`~/.arco/worktrees/<cwd-hash>/` - isolated git worktrees pinned to individual tasks (one per task when `worktreeRequired` or `autoWorktree` is set). Created by the `task_worktree_create` WS message via `server/src/project/taskWorktree.ts`. Removed by `task_worktree_remove` or when the task is archived. These are standard git worktrees (`git worktree add`) and survive server restarts; the path is stored in `LedgerTask.worktree` (task-kernel field, not a separate file). Worktrees for tasks in different cwds are isolated by the `<cwd-hash>` prefix.

---

## Home project registry

`projects.json` in the Arco home stores stable project identities, display names, pins, archive state, and previous paths for Home.

## Operator-global state (`~/.arco/`)

```text
~/.arco/
├── settings.json                    # operator preferences (global layer)
├── chats/<wfid>/.arco/workflows/<wfid>/ # saved projectless Chat meta + events (never incognito)
├── chat-workspaces/<id>/            # private working folder of a tool-using Antigravity Chat, and the folder of a Quick research project (research/researchCreate.ts, chatMode.ts)
├── research/                        # research member workflow folders (research/researchCreate.ts)
│   ├── <projectId>/.arco/workflows/<wfid>/ # each researcher's conversation, outside the research folder
│   └── closed-promotions/<id>.json  # a Quick research promotion interrupted by close, finished or rolled back at the next start (research/savedQuickPromotion.ts)
├── antigravity-research/            # the separate GEMINI FOR RESEARCH sign-in home, copied into each Gemini researcher's private home per turn (providers/antigravity/researchSignIn.ts)
├── cursor-chat-turns/turn-*/        # temporary working folders for Cursor Chat turns, removed after each turn (providers/cursor/chatSandbox.ts)
├── projects.json                    # Home project registry: identities, names, pins, archive state, previous paths (projectRecords.ts)
├── public-project-choices.json      # explicit public/private project choices, keyed by a hash of the canonical path (publicProjectChoice.ts)
├── notification-channels.json       # attention alert channels and preferences (attention.ts)
├── strata-profiles.json             # Strata connection profiles (providers/strataProfiles.ts; ARCO_STRATA_PROFILES overrides)
├── deepseek-profiles.json           # DeepSeek through Xolotl profiles (providers/deepseekProfiles.ts; ARCO_DEEPSEEK_PROFILES overrides)
├── provider-secrets.json            # only on homes from releases with the retired Z.ai provider; no longer read or changed
├── builtin-skills/<version>/<slug>/SKILL.md # built-in skills unpacked for this Arco version (skills.ts)
├── builtin-skill-state/<slug>/      # per-built-in-skill sidecar, for example turned off (skills.ts)
├── voice/                           # local voice runtime and models (voice/; ARCO_VOICE_HOME overrides)
├── phone-upload-routes.json         # last successful phone upload per private address and port, no phone data (http/phoneUploadRouteHistory.ts)
├── .phone-upload-drafts/<fileId>.json # phone uploads waiting to be placed in a conversation draft (http/phoneUploadDrafts.ts)
├── update-result.json               # outcome of the last in-app update, read after the restart (updateManager.ts)
├── auth.json                        # Claude Native OAuth token (claude.native namespace, 0600)
├── models.md                        # vestigial model catalog (Settings-editable, unconsumed - see below)
├── llamacpp.json                    # GGUF catalog (alias -> ggufPath + options)
├── known-cwds.json                  # crash-recovery registry
├── storage-policy.json              # { autoArchiveClosedDays, budgetGiB, budgetNotice, scratchWarningGiB } (storageOverview.ts); auto-archive off by default, scratch warning 1 GiB
├── workspace.json                   # server-authoritative open tabs: { version, workflows: {wfid -> {config, parentWorkflowId?, openedAt, reopened?}}, clusters: [id] } (workspace.ts; workspace-<port>.json off 3001)
├── worker-pids.json                 # live worker PIDs + start times for orphan reaping
├── terminal-pids.json               # same shape, terminal PTYs (terminal/ptyPidRegistry.ts)
├── logs/arco.log[.1-.5]           # structured JSONL log, size-rotated (server/logger.ts; ARCO_LOG_MAX_BYTES, default 5 MB)
├── llamacpp.log                     # shared llama-server daemon log (why llama.cpp is refused for incognito)
├── media-scratch/<uuid>/            # imported media staged for ffmpeg/demucs (media/scratch.ts; 24 h TTL, 16 GiB cap)
├── camoufox-chatgpt-profile/        # headless-browser profile for the Codex usage scrape (codexUsage.ts)
├── genesis/<wfid>/                  # Genesis scaffold roots (genesis/scaffold.ts)
├── instance-id / instance-name      # management-hub identity (management/identity.ts)
├── calibration.md                   # vestigial pre-Lite calibration log (nothing writes it now)
├── notification-mutes.json          # muted notification categories (notifications.ts)
├── cluster-presets.json             # saved cluster presets (clusterPresets.ts)
├── cluster-snapshots/               # local full cluster snapshots; portable export source
├── cluster-vault.key                # local-only 256-bit cloud-envelope key (0600; never uploaded)
├── templates.json                   # workflow templates (templates/store.ts)
├── skill-usage.json                 # skill-usage telemetry (skillUsage.ts)
├── recent-files.jsonl              # agent file-writes ledger (recentFilesLedger.ts) - adds attribution to ARTIFACTS CHANGED FILES
├── trust.json                       # DD7 project-trust decisions (projectTrust.ts)
├── prompts/                          # DD10 /prompt templates (global, ungated)
│   └── <name>.md
├── handoff.prompt.md                # optional global original-worker handoff prompt override
├── handoff.summarizer.prompt.md     # optional global fresh-summarizer handoff prompt override
├── recall/                          # Workbench - Recall session index
│   ├── recall.db                    # SQLite projection of every workflow (rebuildable)
│   └── <wfid>/summary.md            # F2 operator-triggered conversation summary (recall/summarize.ts)
├── mcp/                             # operator-registered MCP server defs (mcp/registry.ts)
│   └── registry.json                # { servers: [...] }
├── provider-accounts/               # per-account isolated provider homes (providerAccounts.ts)
│   └── codex-<id>/                  # CODEX_HOME for a configured Codex account (config.toml)
├── checkpoints/                     # non-git checkpoint store (gitSnapshots.ts)
│   └── <cwd-hash>/
│       ├── git/                     # bare shadow repo - refs/arco/<wfid>/<seq>
│       ├── <wfid>.<seq>.skipped.json
│       └── <wfid>.<seq>.tar         # LEGACY only - read, never created
├── bakeoffs/                        # operator-armed implementation races
│   └── <cwd-hash>/
│       ├── manifests/
│       │   └── <bakeoffId>.json     # durable attempts/status/winner record
│       └── worktrees/
│           └── <bakeoffId>/<attemptId>/ # managed linked git checkout
├── worktrees/                       # optional per-task git worktrees (project/taskWorktree.ts)
│   └── <cwd-hash>/
├── skills/                          # global operator skills
│   └── <slug>/
│       └── SKILL.md
├── cli-snapshots/                   # provider CLI version snapshots
│   ├── <provider>.txt               # raw --version/--help capture
│   ├── <provider>.meta.json
│   └── <diff file>                  # written when a change is detected; served by GET /api/cli-snapshot?name=
├── clusters/
│   └── <clusterId>/
│       ├── meta.json                # ClusterState (members[], cwd, createdAt ISO, taskBoardMode, efficiencyLevel, dispatcher, memberRoles/Tiers/Focuses, memberAccessModes, research, progressTracking, ...)
│       ├── plan.md                  # legacy cluster plan body, read once and migrated to <cwd>/.arco/plans/
│       ├── plan.meta.json           # legacy { updatedAt } sidecar for plan.md
│       ├── research.json            # research project state: rounds, researchers and letters, deadlines, retries (research/researchState.ts)
│       ├── isolates/<wfid>/workspace/ # private workspace of an ISOLATED or RESEARCHER member (clusterStore.ts isolatedWorkspaceFor)
│       └── mailbox/
│           └── <recipientWfId>/
│               └── <msgId>.json     # one file per pending peer message
```

### bakeoffs/

`server/src/bakeoffStore.ts` + `server/src/gitBakeoff.ts`. The cwd hash
partitions manifests and managed linked worktrees; every manifest read also
validates the exact source cwd and source workflow id. Worktrees are created
only from a clean recorded `HEAD`. Operator cleanup force-removes only a path
proven to be beneath this managed root and registered by git, while preserving
the attempt branch and manifest. Project workflow journals created inside an
attempt checkout are excluded from candidate diffs and promotion.

### clusters/

Per-cluster directory tree, created by `POST /api/clusters` or the WS create path (`server/src/clusterStore.ts`). `meta.json` is written under `proper-lockfile` (cross-process writer serialization) **and** through `atomicFile.ts` (crash-safe body) - complementary, neither substitutes for the other. The cluster plan is attached by `planId` and its body lives in the per-cwd plan store (`<cwd>/.arco/plans/<planId>.md`, through `server/src/clusterPlanBridge.ts`); an older `plan.md` with its `plan.meta.json` sidecar beside `meta.json` (`server/src/clusterPlanStore.ts`) is read once and migrated.

Arco's board surface introduces **no new persistence**: `taskBoardMode` in cluster `meta.json` selects the board: `'cluster'` for new clusters (a private board keyed `cluster:<clusterId>`, stored at `<cwd>/.arco/project/boards/cluster~<clusterId>/tasks.json`, the `:` replaced for Windows), `'project'` (the per-cwd project task ledger `<cwd>/.arco/project/tasks.json`) or `'none'`. Both board kinds use the `task_ledger_event` stream covered above. Cluster `meta.json` also carries `efficiencyLevel`/`efficiencyAddendum`, `messageGuard`, `dispatcher`, `memberRoles`/`memberTiers`/`memberFocuses`, `memberAccessModes`/`memberWebAccess` (ISOLATED and RESEARCHER access, web switch), `formerMembers` (a replaced member's id mapped to the id now in its slot, so old mail and board references still arrive), `memberCwds` (members whose workflow folder lives outside `cwd`, such as researchers), `research` (`{ projectId }` on research projects; the rest is in `research.json`), `skillPins`, `autoCompaction`, `idleNudgerEnabled`, `autoTurnOnMailboxEnabled`, the AUTO-PICKUP state (`autoPickupMode`, `autoPickupPausedAt`, `remindBusy`, `rulePickupLimits`, `smartPickup`), `remoteEnabled`, `planId`, and `progressTracking` (`'plan'|'board'|'both'`, set via the `cluster_progress_set` client message; persisted **only when non-default** - default `'both'` writes nothing, so pre-feature cluster meta stays byte-identical).

**Mailbox** - one file per pending peer message under `mailbox/<recipientWfId>/<msgId>.json`. `peer_send` writes atomically so a reader never sees an in-progress record. The recipient's `peer_read` tool calls `clusterMailbox.drain`, which reads the complete batch and writes all attachments before unlinking delivered files. Delivered messages remain in the recipient's `events.jsonl` as `peer_message_received` events.

Temporary read or attachment-write errors such as EIO, EACCES or ENOSPC leave every pending message untouched and abort that read. Bad JSON, an invalid record shape or malformed attachment metadata is renamed to `<msgId>.json.bad-<time>-<uuid>` in the same folder, preserving its bytes. The rename is logged once; mailbox readers skip preserved bad records and continue with valid messages. Member replacement carries preserved bad records into the replacement mailbox without rewriting their bytes.

Attachments are written beneath the recipient's peer-artifact folder in a reserved delivery directory, with a separate numbered folder for each file. Matching basenames and names that match after sanitization remain separate. Writes use exclusive creation; a new delivery never overwrites files from an earlier attempt. A failed batch removes only its own prepared copies, leaving the mailbox payloads available for retry. The returned paths are reused when the caller records delivery.

The operator can cancel a pending message through `DELETE /api/clusters/:id/mailbox/:wfid/:msgId` (`clusterMailbox.discard`), which unlinks it without emitting an event, or edit its text through `PUT` on the same path (`clusterMailbox.editPending`), which rewrites the file under the mailbox lock. Messages a Gemini member sends carry `fromGemini: true`. Message ids use `<epochMs>-<8-char-uuid>`; the timestamp prefix gives lexicographic chronological order without `stat`.


**Mailbox write path invariant:** workers are NOT pre-injected with peer message content before their turn. `handleUserMessage` calls `clusterMailbox.depthFor` and folds a notice into `appendSystemPrompt` ("You have N pending peer messages. Call `peer_read` to drain them.") so the worker knows to act; the actual content arrives only when `peer_read` fires. This avoids the false-negative where the model saw "no new peer messages" because a pre-turn drain had already consumed the files.

`DELETE /api/clusters/<id>` removes the cluster directory entirely. Members keep working as plain workflows on their next turn - peer tools simply disappear from the worker's tool list because `clusterStore.getClusterIdForWorkflow` returns undefined.

**Per-cwd handoff serialization** - Two cluster members sharing a cwd can both trigger handoffs simultaneously. `handleHandoffRequest` installs each handoff onto a `Map<cwd, Promise>` chain (`cwdHandoffChain` in `server/src/server/state.ts`, driven from `ws/handoffHandlers.ts`). A queued handoff awaits the prior one before reading repo state (git status and the chosen handoff). Slot releases via `try/finally` regardless of outcome. The operator sees a `system_notice` "[HANDOFF QUEUED]..." in chat when their handoff must wait. Standalone tabs in unrelated cwds run in parallel; only same-cwd handoffs serialize. See `docs/GOTCHAS.md serialize per-cwd`.

New events on workflow `events.jsonl` (one or more, depending on activity): `peer_message_sent` (sender), `peer_message_received` (recipient - fires on `peer_read`, not pre-turn), `peer_send_rejected` (sender, on policy refusal). All workflow-scoped, persisted via the standard broadcast path.

### recall/recall.db (Workbench)

`server/src/recall/index.ts`. A **machine-global, cross-cwd SQLite index** of every workflow ever run - one row per workflow: `{ wfid, cwd, project, provider, title, createdAt, lastActiveAt, turnCount, summaryRef?, tags[] }` plus the F4 `pinned` flag and KB/task links, with an FTS5 table alongside for F3 search (`better-sqlite3`, as is the per-tab `sandbox.db`). F2 summaries live beside it as `~/.arco/recall/<wfid>/summary.md` (linked by `summaryRef`) - unlike the index they are operator-produced content, not a projection. Purge drops the row immediately.

**Rebuildable projection - delete-safe.** `recall.db` holds nothing authoritative; it is a deterministic projection of each workflow's `meta.json` + `events.jsonl`. Delete `recall.db` and the next server boot's backfill reconstructs it from disk (tags / pins / links are operator state stored only in the DB, so deleting it loses those; don't delete the whole `recall/` dir - it also holds the summaries). `RecallIndex.rebuild` does the same on demand (drop + re-backfill). The index is populated three ways: (1) on boot, `getRecallIndex.backfill` walks every cwd in `known-cwds.json`; (2) `writeMeta` fires a single failure-isolated upsert per write so live workflows stay current; (3) `rebuild` for an explicit from-scratch reconstruction. All three upsert by `wfid` (idempotent - re-running never duplicates). See `docs/RECALL.md`.

### recent-files.jsonl

`server/src/recentFilesLedger.ts`. A machine-global, append-only NDJSON ledger of agent (and manual) file writes, newest-appended-last, at `~/.arco/recent-files.jsonl` (override `ARCO_RECENT_FILES_LEDGER` for tests). Record shape `LedgerRecord { ts, path (absolute), op:'created'|'modified', workflowId, tabTitle, provider, tool, project? }` (`project` = basename of cwd, optional for back-compat). Self-compacts: once the file exceeds `MAX_LINES = 1000` lines it is rewritten (tmp+rename) to the newest `KEEP_LINES = 500`.

**Fed from the persisting broadcast chokepoints, best-effort.** `recordFilesLedger` (`server/src/server/broadcast.ts`) runs a pure `matchFileEvent` over each broadcast in both `send` and `broadcastWorkflow` - v1 matches completed `primary_tool_use` Write/Edit/NotebookEdit (-> `modified`, cwd-scoped), `review_artifact_ready` (-> `created`), and media results. The manual `POST /api/files/write` handler also appends (`fileWriteRoutes.ts`). Every append is fire-and-forget `void appendRecord(...)`; `appendRecord` swallows its own errors so a ledger write can never break a broadcast. Read side: `readRecent(limit=100)` (newest-first, skips malformed) consumed by `GET /api/explorer/recents` (`explorerRoutes.ts`).

### settings.json

`server/src/settings.ts`. Three-layer cascade: built-in defaults -> `~/.arco/settings.json` (global) -> `<cwd>/.arco/settings.json` (project). Deep-merge for nested objects; arrays replace. Project-level file overrides specific keys without touching the rest - useful for per-repo default provider or model.

Global shape (representative subset):

```ts
// ArcoSettings (shared/src/protocol/settings.ts)
{
  enabledProviders: Record<ProviderName, boolean>,
  workflowDefaults?: { primaryProvider?, primaryModel?, primaryEffort?, providerAccountRef?,... },
  providerAccounts?: ProviderAccountsConfig,
  themeId?: string, fontPackOverride?: string, /* + Phosphor / frost / brightness display prefs */
  claude?: { transport? }, codex?: { transport? },
  ollama?: { baseUrl?, backends?, modelHostMap?,... }, lmstudio?: { baseUrl? },
  fallbackChains?, autoHandoffDefaults?, handoffSummarizer?, defaultProjectTrust?, mediaUnconfined?, mediaAllowedRoots?, pinnedServices?, tabOrder?,
  onboardingComplete?, providerConfirmed?,   // first-run setup finished or skipped; a provider check succeeded
  autoMarkDoneOnMetSignoff?,                  // Board auto-done; absent means on
  nativeSubagents?,                           // Claude Native Task defaults incl. background Allowed/Off
  //...
}
```

`GET /api/settings[?cwd=]` returns the merged cascade result. `POST /api/settings` partial-updates the **global** file with an atomic write, serialized through `withFileLock` (two concurrent patches would otherwise last-writer-wins away one another's mutation). Both layers are watched via `fs.watch` on the parent dir (atomic renames replace the inode) with a 200ms debounce; changes broadcast a body-less `settings_updated { scope, cwd? }` and clients re-fetch with their own cwd. The machine-local file is ungitted - check it first when a bug reproduces on one machine only.

### models.md

`server/src/catalog.ts`. Markdown model catalog (128 KB cap), editable from SettingsPanel via `/api/catalog`. **Vestigial** - it was the pre-Lite orchestrator's routing brain (`buildCatalogInjection`, now uncalled, with `calibration.md`); model pickers are driven by the live per-provider catalogs, not this file.

A `.bak-phase1` file may be present from earlier migrations.

### llamacpp.json

Operator-maintained GGUF catalog at `~/.arco/llamacpp.json`: `{ models: LlamacppModelDef[] }` (each `{ alias, ggufPath, ctxSize?, ngl?, extraArgs?,... }` plus optional capability flags; the first entry is the default; 64 KB cap; a commented stub is seeded on first read). Managed by `server/src/llamacppCatalog.ts`. Editable via the CONFIG tab's llama.cpp section or by hand. Arco reads it at boot and on capabilities refresh; each alias becomes a selectable model in the llama.cpp provider's model dropdown. Version-mtime cache in `llamacppManager` skips re-probing the binary when its mtime hasn't changed.

Catalog GET responses include a content revision; a replacement must send that reviewed revision. The server checks it under the catalog mutation lock and refuses stale writes or duplicate aliases. The `llamacpp.json` file format remains `{ models: [...] }`; the revision is not stored in that file.

### notification-mutes.json / cluster-presets.json / templates.json / mcp/registry.json

Small global JSON stores, each written through `atomicFile.ts` (`notification-mutes.json` uses the `advisory` tier - the in-memory set is authoritative for the session):

- **`notification-mutes.json`** (`server/src/notifications.ts`) - JSON array of muted notification category strings. Path is mutable for tests via the module-level `mutesPath`.
- **`cluster-presets.json`** (`server/src/clusterPresets.ts`) - saved cluster presets (`{ version, presets: [...] }`).
- **`cluster-snapshots/`** (`server/src/clusterSnapshots.ts`) - named full-cluster captures (`manifest.json` plus each member's `meta.json` / `events.jsonl`). `clusterSnapshotBundle.ts` exports/imports the same regular files as verified `.arcocluster` containers. Confirmed same-name replacement builds a hidden complete staging directory, atomically swaps it at the stable snapshot id, then removes the hidden backup; an unconfirmed conflict or failed build leaves the old directory untouched.
- **`cluster-vault.key`** (`server/src/clusterVaultCrypto.ts`) - base64url 32-byte AES-GCM key, mode 0600. Generated on first cloud save or explicitly installed from another computer. It is never included in a snapshot bundle or hub request and must not be committed to source control.
- **`templates.json`** (`server/src/templates/store.ts`) - workflow templates (`{ version: 1, templates: [...] }`), the single-tab analogue of cluster presets; carries optional seedPrompt + plan body.
- **`mcp/registry.json`** (`server/src/mcp/registry.ts`) - operator-registered MCP server defs (`{ servers: [...] }`). Per-workflow allow-lists live in `meta.json` (`mcpAllow`), keyed by serverId. Honors `ARCO_HOME` env override.

### Management-hub cloud snapshot publication

The hub stores encrypted blobs as `<id>.<sha256>.bin`. The existing `<id>.json` metadata selects the active blob through its checksum. A complete, flushed blob is published without replacement before the metadata is atomically switched. Same-name saves, reads and deletions serialize; failed metadata publication leaves the previous pair readable. Previous blob cleanup follows successful publication, so an interrupted cleanup can leave an unused blob but cannot break the active snapshot.

Readers also accept legacy `<id>.bin` plus `<id>.json` pairs. Client downloads and encryption envelopes are unchanged. Older hub versions do not understand the checksum-named layout: keep a compatible hub when restoring new cloud uploads after a downgrade. Local snapshot and exported bundle formats are unchanged.

### skill-usage.json

`server/src/skillUsage.ts`. Flat versioned map `{ version: 1, entries: { <canonical abs SKILL.md path>: { count, lastUsed } } }`. Incremented deterministically on a `Read` tool_use whose `file_path` resolves to a `.arco/skills/<slug>/SKILL.md` (project or global) - there is no `skill_view` tool, so the Read of the manifest path *is* the use signal. Purely diagnostic (counts render in the Skills UI; nothing is auto-archived - archiving is an operator decision). Fail-safe: a malformed/absent file reads as empty and write errors are swallowed (telemetry must never break a turn). Atomic write (`durability: 'advisory'` - telemetry); the read-modify-write is serialized through `withFileLock` so concurrent tabs don't clobber.

### trust.json

`server/src/projectTrust.ts`. Flat versioned map `{ version: 1, entries: { <canonical abs cwd>: { decision: 'always' | 'never', at } } }`. Gates the three project-local injection surfaces (`CLAUDE.md`, project skills, project `.arco/settings.json`) behind an explicit operator trust decision; nearest-ancestor wins (a `never` on a subdir overrides an `always` on its parent). The fallback default lives in global `settings.json` under `defaultProjectTrust` (`'ask' | 'always' | 'never'`, default `'ask'`) - resolved from USER/GLOBAL scope ONLY before any project-local file is read, so a cloned repo cannot self-grant trust via a checked-in `.arco/settings.json`. A recorded decision is one line the operator can flip or delete by hand.

### prompts/

Operator-authored `<name>.md` markdown templates expanded by the `/prompt <name> args...` composer command (`server/src/prompts.ts`); bash-positional args (`$1`..`$9` / `${N}`) interpolate into the body. Two scopes: `~/.arco/prompts/` (global - the operator's own, ungated) and `<cwd>/.arco/prompts/` (project - only expanded when the repo is DD7-trusted, since a cloned repo could ship a hostile template). Project wins over global on a name clash. Optional `--- description: ... ---` frontmatter; everything after is the template.

### provider-accounts/

`server/src/providerAccounts.ts`. Per-account isolated provider home directories under `~/.arco/provider-accounts/`. For Codex, `codex-<id>/` is the `CODEX_HOME` for a configured account; `ensureCodexAccountHome` `mkdir`s it and seeds a `config.toml` with `cli_auth_credentials_store = "file"`. Native profile stores use `claude-<id>/auth.json` with a separate refresh lock per store. The account list itself (labels, refs, custom homes) lives in `settings.json` under `providerAccounts`, not here.

### checkpoints/

`server/src/gitSnapshots.ts`. Non-git cwds use a bare shadow repo at `~/.arco/checkpoints/<cwd-hash>/git`, with the same `refs/arco/<wfid>/<seq>` namespace as project repos. A `<wfid>.<seq>.skipped.json` sidecar records paths excluded by the per-file cap so rewind preserves them even if their size changes. Oldest refs and sidecars beyond the per-workflow cap are pruned together; workflow purge removes both. Legacy `<wfid>.<seq>.tar` files remain readable but are no longer created. Project-repo capture uses a unique transient scratch index under `$TMPDIR` (outside the worktree); shadow capture uses the same per-operation naming inside its bare repo.

### auth.json

`server/src/providers/claude-native/auth.ts`. Claude Native OAuth token under the `claude.native` namespace. Atomic write with `mode: 0o600` (the primitive re-chmods after rename, since some filesystems lose the mode on a cross-device move). Read/refresh/write guarded by `proper-lockfile`.

### Skills

Operator-defined playbooks live in two scopes:

- **Project**: `<cwd>/.arco/skills/<slug>/SKILL.md`
- **Global**: `~/.arco/skills/<slug>/SKILL.md`
- **Built-in**: shipped with Arco and written to `~/.arco/builtin-skills/<version>/<slug>/` so agents can read them by path. Each catalog read checks the files and restores a removed or edited one before the next turn. Turning a built-in skill off writes `{"off":true}` to `~/.arco/builtin-skill-state/<slug>/`.

Each `SKILL.md` has YAML frontmatter (`name`, `description`) followed by the body. The slug is the directory name and is the stable identifier - renaming the skill doesn't require renaming the directory. Managed by `server/src/skills.ts`. The manifest injected into every primary turn's system prompt contains name + description + absolute path only; the agent reads the full body on demand via its `Read` tool.

### Handoff prompts

Custom handoff prompt bodies live at:

- `<cwd>/.arco/handoff.prompt.md` - project original-worker override
- `<cwd>/.arco/handoff.summarizer.prompt.md` - project fresh-summarizer override
- `~/.arco/handoff.prompt.md` - global original-worker override
- `~/.arco/handoff.summarizer.prompt.md` - global fresh-summarizer override
- `ollama.compaction.prompt.md` - `ollama-compaction` override, same two scopes

Project scope takes precedence over global; both fall back to built-in templates. Managed by `server/src/handoffPrompts.ts`. Body max 64 KB. The editor warns (advisory, non-blocking) when an `original-worker` body omits `[HANDOFF_COMPLETE]`.

### known-cwds.json

`server/src/crashRecovery.ts`. Registry of every cwd that hosts a workflow:

```json
[
  "/home/user/projects/example-app",
  "/home/user/projects/sample-app"
]
```

A plain JSON array. Appended (under `withFileLock`) on workflow create / rehydrate; **never pruned** - a deleted cwd just scans empty. Chat cwds are deliberately never registered. Also the root set for Recall backfill and the ARTIFACTS explorer.

### worker-pids.json

`server/src/workers/pidRegistry.ts`. Live worker PIDs for orphan reaping, each paired with its process start time, written atomically via `atomicWriteFileSync` (sync because shutdown reaping runs after the event loop has stopped). The format is unchanged since 0.1.4:

```json
{ "procs": [{ "pid": 12345, "startTime": "..." }, { "pid": 23456, "startTime": null }] }
```

Updated on each worker spawn / settle; on macOS and Windows the start time is filled in when the asynchronous query answers (null until then). On boot, `reapOrphanWorkers` (`index.ts`) kills listed pids that are still alive **and** whose start time still matches - a recycled pid now owned by an unrelated process is spared; an unknown start time leaves the process untouched and retains the record for a later check. A legacy `{ "pids": [...] }` file is still read (start time unknown, so a live PID cannot be verified). Incognito workers are never registered. Without this, a server crash mid-turn would leave detached workers running. (A sibling `server/src/terminal/ptyPidRegistry.ts` keeps the same shape for terminal PTY pids.)

### cli-snapshots/

`server/src/capabilities.ts` writes `~/.arco/cli-snapshots/<provider>.txt` (raw `--version`/help capture) plus `<provider>.meta.json` per provider, and a diff file when a change is detected. Used to detect CLI upgrades between boots and emit `capabilities_changed` events. The CONFIG tab's red-dot indicator fires on any change.

## Project `.arco/.gitignore`

Arco creates `<cwd>/.arco/.gitignore` before writing project state. Its default
is `*`, so Git ignores all contents of `.arco/`, including the ignore file
itself. Treat `.arco/` as local state that stays out of Git by default. Agents
do not commit, force-add or add ignore exceptions for it. The one route Arco
itself offers is **SHARE WITH REPOSITORY** in Settings > SKILLS for a project
skill: that adds ignore exceptions for that skill only and does not stage or
commit for you. An operator who decides to share an individual file by hand can
still add a negation, as described next.

To share an individual file by hand, add a negation such as `!settings.json`
to that file. Sharing a nested file also requires unignoring its parent
directories. A repository-level ignore rule can still exclude `.arco/`.
Already tracked files stay tracked; remove them from the Git index explicitly
if they should stop being tracked.

An existing file matching the earlier unedited default is upgraded. Any edited
file is kept unchanged. The default does not prevent an explicit force-add.

## Crash recovery

On boot, `recoverWorkflowsFromDisk` (`server/src/crashRecovery.ts`):

1. Loads `~/.arco/known-cwds.json`.
2. For each cwd, lists `<cwd>/.arco/workflows/*/meta.json` (`listWorkflowMetas`; a missing dir yields nothing - the registry is not pruned).
3. Keeps only workflows active in the last **24 h** (`RECOVERY_WINDOW_MS`); older ones stay on disk and come back via client `rehydrate_workflows` / RESUME.
4. `await initWorkflowStore` for each survivor **before** any broadcast (else seqs restart at 0 and duplicate on disk), and hands them back for in-memory cwd registration.

Separately `index.ts` runs `reapOrphanWorkers` / `reapOrphanTerminals`. Nothing sweeps orphaned atomic-write temp files (see Atomic write pattern). The `stores` readiness component (`/readyz`) flips when recovery settles.

The client side does its own crash-recovery via `useWebSocket.ts` - on connect, persisted jobs in localStorage send `rehydrate_workflows` and the server replays from `events.jsonl`.

Saved Chat conversations use the same `meta.json` + `events.jsonl` contract,
but their synthetic cwd is `~/.arco/chats/<wfid>` and they are intentionally
absent from `known-cwds.json` and project `session-index.json`. `GET /api/chats`
scans those metas for the Past Chats picker.

Operator usage, the exact nested disk layout, provider admission and Incognito
limits are collected in [CHAT.md](CHAT.md).

---

## Client-side localStorage

The Zustand store (`client/src/stores/appStore.ts`) persists a slim subset of state to `localStorage` under the key **`arco-jobs`** via `zustand/middleware/persist` with a custom `debouncedJSONStorage` (`client/src/stores/persistence.ts` - stringifies once per debounced flush, flushes on `visibilitychange`/`pagehide`; do not swap back to `createJSONStorage`, which re-serializes the whole slice on every `set`). The `partialize` function explicitly includes:

Since the server-authoritative workspace (`~/.arco/workspace.json`), this slice is a **cache**: on every connect the client reconciles `jobs` / `clusters` to the server's open set (dropping tabs closed elsewhere, materializing tabs opened elsewhere). `arco.workspaceAdopted` (separate key) records that this browser's local tabs were merged into the server set once.

- **`jobs`** - per-workflow entries: `id`, `currentSessionId`, `config`, the last 200 `messages`, cost/token totals, `resolvedPrimaryModel`, the last 40 `reviews` / `research` / `handoffs`, `lastSeq`, `taskChildren` / `parentWorkflowId` / `promoted`, and the last 500 `historyEvents`. `workers` is persisted as `{}` - the server re-pushes live state on reconnect.
- **`activeJobId`** - the focused tab (nulled when it is incognito).
- **`clusters`** / **`activeClusterId`** / **`clusterGridSplit`** / **`clusterCardLayout`** / **`clusterFocusedMember`** - cluster mirror, layout and the member in view (kept only for current members); the server's `cluster_state` overwrites the mirror after subscribe.
- **`showCreator`**.

Incognito Chat jobs are filtered out of this entire persisted slice. Their
messages/config/active selection stay only in browser memory. Server-side they
also skip workflow-store/meta initialization and are removed from memory after
the last observer disconnects (10-second reconnect grace). This guarantees
Arco has no durable transcript to restore. Strict incognito also suppresses
Arco's structured log and journald output for the create/turn async tree and
registered workflow/worker ids, skips the durable worker-PID registry, disables
notifications and remote reporting, and keeps Claude framing off argv/temp
files. llama.cpp is unavailable because its shared daemon log is not separable
per request. External API retention is outside Arco's storage boundary.

**Other browser keys** - Separate `arco.*` and `arco_*` keys hold per-browser preferences only: theme, fonts, brightness and Phosphor display settings, UI scale, layout mode, focus mode, panel widths and tabs, dialog sizes, collapsed sections, dismissed notices, preview options, the research window's last panel and the mobile view's text size (`arco_mobile_text_size`, Settings > THIS PHONE). None holds conversation content; clearing them resets the display.

**`taskChildren`** - Settled Task-child records are included in the partialize allow-list so the TASKS sub-tab and TaskCard renders correctly after a page reload without waiting for the replay path to re-deliver lifecycle events. The server also re-broadcasts `task_started` / `task_status` on rehydrate regardless of `clientLastSeq` as a belt-and-suspenders; the idempotent client-side actions make the two paths safe to combine.

**HISTORY tab filter strip** - Per-workflow filter selection is stored under `arco.historyFilter.byWorkflow.<workflowId>` in `localStorage` (separate from the main Zustand key) by `client/src/components/HistoryTab.tsx`. No server-side persistence; resets to default on first load for any given workflow.

**Computer reply voice** - `arco.voice.output.v1` stores only a validated
output-voice ID for this browser. Missing/invalid values use the server default;
choosing System default removes the key. `voice/store.ts` never persists voice
arming, a session ID, captured speech or sample audio. Reload remains mic-off.

**`operator_label` (pinned labels)** - Persisted in `events.jsonl` (standard broadcast path), not in localStorage. Labels survive server restart and are replayed to reconnecting clients like any other event. The client reconstructs them from the event stream; `anchorSeq` links each label to its anchor event.

---

## Cleanup / GC

Nothing removes conversation records automatically - Arco is append-only by design:

- `events.jsonl` is append-only; from 16 MiB its older records are sealed into compressed segments (see [Sealed segments](#sealed-segments)), which keeps every record. Do not trim logs by hand; use the STORAGE actions (ARCHIVE, DELETE) for whole closed conversations.
- `cliSessions[]` normally grows forever; Computer fresh-context boundaries retire its Codex entries into `history[]`.
- `history[]` grows forever (one entry per Handoff or Computer fresh start).
- Artifacts and handoffs accumulate forever.

Deletion is operator-only: PURGE CONVERSATION (`DELETE /api/workflows/:wfid`, see Purge above), ARCHIVE or DELETE in the ARTIFACTS STORAGE lens, or by hand on disk. Closing a tab (`remove_workflow`) keeps the directory. The bounded/reaped stores are listed under [Two roots](#two-roots).

---

## Cross-references

- Where the seq is allocated and stamped: `server/src/workflowStore.ts:persistAndStampSeq`
- Where the meta is read on boot: `server/src/crashRecovery.ts` + `server/src/ws/handoffHandlers.ts:handleRehydrateWorkflows`
- Where atomic writes are performed: `server/src/atomicFile.ts` (`atomicWriteFile` / `atomicWriteFileSync` / `withFileLock`) - the single primitive every store uses
- Where files are served back to the client: `GET /api/workflows/{artifact|artifact-raw|handoff}` in `server/src/http/workflowDataRoutes.ts`
- Plans on the wire: [`PROTOCOL.md`](PROTOCOL.md) (`plan_attach`, `plan_attached`, etc.)
- "Don't regress X" invariants: [`GOTCHAS.md`](GOTCHAS.md)

### Computer completion watches

`~/.arco/computer-watches.json` holds up to 100 saved watch records, at most
32 active. `voice/watches.ts` serializes snapshots through `withFileLock` and
`atomicWriteFile` (durable, mode 0600); arm acknowledgment waits for persistence.
IDs plus busy generations bind current runs in memory. Pending saved watches
are marked interrupted on first load after restart, since killed work cannot
be inferred successful. Saved lifecycle notices also enter the Computer
transcript. Incognito watches are filtered out before every disk write and
never emit global/external notices; a private full clear/removal drops them.

### Computer conditional mailbox rules

`~/.arco/computer-mail-rules.json` holds up to 100 saved rule records (≤16
active, one per cluster). `voice/mailRules.ts` uses the shared locked durable
atomic writer, mode 0600. Arming and dispatch preflight require successful
persistence; I/O failure stops active saved rules. Exact cluster membership,
selected worker IDs/counts, final recipient, finite limits, state/reason and
announcement claims persist. Pending message-ID batches are memory-only; every
active saved rule becomes interrupted on load, so restart never replays a
nudge. Graceful shutdown interrupts rules before worker teardown. Cancellation
stops future dispatch, with lifecycle and dispatch notices in saved transcripts.
Private rules are excluded from every disk write, lifecycle audit and external
notice, stay owner-scoped, and clear with a private context/removal. A requested
standard reminder still enters its normal destination worker's transcript.

### Computer conditional scripts

Execution-key capacity follows the declaration: eight clauses, four actions per
clause and 32 worker targets allow up to 1,024 distinct keys. A valid script
with more than 128 keys remains readable after restart. This structural bound
does not impose an action-count or recurrence limit.

General scripts use a separate `~/.arco/computer-conditions.json` (locked
durable atomic writes, mode 0600, ≤100 retained/16 active). Records include
validated definitions/pinned scope, clause/action state, deduplication hashes
and mail IDs, worker-turn counts, expiry, status/reason and notification claims.
New definitions default `ttl_minutes`, `max_actions`, `max_worker_turns` to
null (no operator-imposed limit), with nullable `expiresAt`. Old numeric
definitions/deadlines retain their limits; no automatic migration broadens a
saved script. Counters, dispatch signatures and announcements can exceed the
old 8/128 ceilings and still validate on load. In-place edits retain spend and
deduplication; unchanged TTL retains its absolute deadline, an explicit numeric
change starts from the update and null removes expiry. Cooldown remains 30s by
default but can be operator-set to any nonnegative supported whole seconds.
Omitted budget/cooldown fields on update inherit the existing definition;
only explicit null removes a budget.
No worker reply text is copied into this file. Saved lifecycle/actions use
ordinary `system_notice` audit events; matched notices reuse `computer-watch`.
Restart marks active scripts interrupted, never replays an action. A persistence
failure refuses arming or stops saved dispatch. Private definitions, execution
state, notifications and observation budgets are memory-only and cleared with
the owning private context; asynchronous replies are identity/version fenced.
Input-observation source text/cache stays volatile and is bounded; semantic
observer turns are ephemeral, tool-free and do not write a provider session.
Observation-run counts are process-local (24 batches/owner/rolling hour);
restart also requires explicit script re-arming. Saved observer usage is visible
as metadata audits, never a second worker transcript. The legacy mailbox-rule
file is unchanged; it cannot coexist with general scripts in the same scope.

### Computer activity and agent inbox

`~/.arco/computer-activity.json` (`voice/activity.ts`/`activityStore.ts`) stores
200 public metadata facts, per-owner settings (100 max), bounded public delivery
records and rolling-hour batch counters. The shared locked durable atomic writer
uses mode 0600 and coalesces concurrent event writes. Original workflow events
remain the full saved history; this is a recent projection, never a transcript
copy. A saved config or dispatch preflight must save successfully; I/O failure
stops automatic dispatch with an operator-visible warning. Queued/in-flight
updates become interrupted on restart, never replayed. Private policy, inbox,
condition facts and usage counters are excluded before every write; private
clear/removal drops them and fences pending creation/dispatch/HTTP replies.
Private-owner updates run under operational-log suppression. Public worker
metadata remains public even when a private Computer subscribes. Paused mailbox
rules retain their fixed expiry; saved rules survive context/provider changes
independently of the optional model-update inbox.

### In-turn compaction narration

For `native_compacted` markers with `inTurn: true`, the saved `summary` also carries the verbatim assistant narration from the round retained raw by the live worker. Replay therefore retains those facts once after the marker resets earlier rows. The live history keeps its original summary plus the raw round and does not append the narration twice. This uses the existing summary string and does not add structured tool replay or change older marker parsing.

## Local provider file snapshots

Local primary turns append additive `file_context` events containing receipts and validated source references, never base64 payloads. Fitted image files and bounded decoded-text snapshots are stored under `.arco/workflows/<workflowId>/file-context/`. Repeated reads reuse snapshots with identical saved content. Older snapshots remain readable. The browser advances the event sequence without adding a chat row. Delivery tracking excludes metadata attached to pending or withdrawn inputs, and a completed handoff starts a fresh file-context window.

Old logs without metadata retain named attachment references from their message echoes. New readers can decode those existing sources; unavailable files produce a notice. Older readers ignore the new event and folder and continue reading ordinary messages. Downgrading loses automatic snapshot restoration while leaving the saved files intact. Native summary caches use a new derived-cache version and rebuild from the unchanged append-only history. No event-log format migration is required.

Snapshots are immutable conversation data. No automatic cleanup removes them. Storage measurement counts their bytes as Conversation files; operator archive, restore and purge include the entire conversation folder. Incognito records references in its in-memory history and stores media in bounded process memory, never on disk. Closing or resetting that conversation clears its memory snapshots.

## Related links

- [Architecture](ARCHITECTURE.md)
- [Backup](BACKUP.md)
- [Documentation style](STYLE.md)
