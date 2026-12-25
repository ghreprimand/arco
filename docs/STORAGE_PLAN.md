# Storage and scratch

How to see where Arco's disk space goes, empty scratch folders, archive or delete closed conversations, and keep what matters. It is for operators managing disk use and for contributors changing storage code. Nothing described here deletes anything without an operator click.

## Controls at a glance

| Control | Where | What it does |
| --- | --- | --- |
| **MEASURE STORAGE** | MEMORY > USAGE in a single-worker, chat or cluster tab | Measures the project's saved state and lists every byte under one heading. |
| **MEASURE ARCO FOLDER** | MEMORY > USAGE | Measures Arco's own folder the same way. |
| **MEASURE AGAIN** | MEMORY > USAGE, ARTIFACTS > STORAGE | Refreshes a cached measurement. |
| **MEASURE SCRATCH** | MEMORY > USAGE | Measures the scratch folder of the tab or of a cluster member. |
| **Inspect scratch** | ARTIFACTS > STORAGE, conversation row | Lists the largest items in that conversation's scratch folder. |
| **EMPTY SCRATCH** | MEMORY > USAGE, ARTIFACTS > STORAGE, the close dialog | Removes the unkept files from one conversation's scratch folder. |
| **EMPTY CLOSED SCRATCH** | ARTIFACTS > STORAGE project row, MEMORY > USAGE | Empties the scratch of every closed, idle conversation in a project. |
| **OPEN STORAGE** | MEMORY > USAGE, disk budget notice | Opens ARTIFACTS > STORAGE on the project. |
| **KEEP** / **UNKEEP** | ARTIFACTS > STORAGE, OUTPUTS | Protects a conversation or item from scratch clean-up, archive, delete and size warnings, or removes that protection. |
| **ARCHIVE** / **RESTORE** / **DELETE** | ARTIFACTS > STORAGE, conversation row | Packs, restores or removes a closed conversation. |
| **COMPRESS OLD LOGS** | ARTIFACTS > STORAGE project row | Seals the logs of a project's closed conversations; nothing is deleted. |
| **STORAGE SETTINGS** | ARTIFACTS > STORAGE | Auto-archive, the disk budget and the scratch warning limit. |

Every action that changes files asks for a confirmation first. Plans and kept items always stay.

## Measure disk use

In a single-worker, chat or cluster tab, open **MEMORY > USAGE** in the right panel. A cluster tab covers every member's conversations in the shared project folder. **MEASURE STORAGE** reads the project's state; **MEASURE ARCO FOLDER** reads Arco's own folder. The folder of an open tab can be measured even when it is not a saved project.

From anywhere, the **STORAGE** lens in the ARTIFACTS window lists every known project and Arco's own folder, largest first, with logs, artifacts, scratch, worktrees and the biggest item. It reads the same report as USAGE. Open a project row to list its conversations and archives. Each conversation shows its total size, its scratch size, whether it is working, open or closed, and its KEEP state.

A measurement walks a state folder in a background worker and puts every file into exactly one bucket:

- Sizes are logical file sizes. The allocated size on disk is reported beside them.
- A file with several hard links is counted once. The extra links are reported separately.
- A project state folder inside another state folder (chat and Genesis projects inside Arco's own folder) is skipped there and measured as its own project.
- Links to other places are never followed. Nothing is written.

Worktrees, caches and Arco's own folder are shown for information only. They have no clean-up action in STORAGE; worktrees also show whether they have uncommitted changes.

## Scratch folders

Each conversation has a `scratch/` folder beside `artifacts/`, not inside it. Agent guidance tells agents to put large intermediate files there, such as build output, downloads and test homes. Arco empties scratch only on an operator click.

### Measure and inspect scratch

- In MEMORY > USAGE, **MEASURE SCRATCH** measures the scratch folder of the tab or of a cluster member; **REFRESH** measures again.
- When some entries cannot be read, the size that was read is shown with the number of read errors. A failed request shows the server's message.
- The project report gives the project's scratch total, split between open conversations and closed or orphaned ones.
- In ARTIFACTS > STORAGE, **Inspect scratch** lists the largest items directly inside a conversation's scratch folder with their sizes.

### Empty one conversation's scratch

**EMPTY SCRATCH** removes the unkept files from one conversation's scratch folder after a confirmation. It is offered in three places:

- MEMORY > USAGE, for the tab and for each cluster member once scratch is measured and not empty, and for each conversation with scratch files in the project report.
- ARTIFACTS > STORAGE, on each conversation row.
- The close dialog. Closing a tab, detaching or replacing a member, or deleting a cluster offers the same action with measured sizes, the measurement time and KEEP marks. **KEEP SCRATCH** is the default. A cluster offers one list with individually selected members. **EMPTY SCRATCH AND CLOSE** refuses a working conversation and leaves the tab open on failure.

EMPTY SCRATCH is refused while the conversation is working. After a successful empty, the conversation shows a notice and its next agent turn is told that intermediate files may need to be recreated.

### Empty the scratch of all closed conversations

**EMPTY CLOSED SCRATCH** empties the scratch of every closed, idle conversation in a project after one confirmation. It appears on the project row in ARTIFACTS > STORAGE beside COMPRESS OLD LOGS, and in MEMORY > USAGE beside OPEN STORAGE, when at least one closed conversation qualifies.

- The confirmation states how many conversations and how much space.
- Open or working conversations, wholly kept conversations and scratch holding a Git repository or worktree are skipped and counted.
- The result lists the space freed, the skipped counts and any conversation that could not be emptied completely, without stopping the rest.

### What scratch clean-up never removes

- Items under a KEEP mark.
- Artifacts, plans, task boards, conversation history and project files.
- Scratch that holds a Git repository or worktree is marked with a warning in STORAGE, and the EMPTY SCRATCH confirmation repeats it. Check that its work is merged or pushed first. EMPTY CLOSED SCRATCH skips such scratch.

### Scratch warning limit

STORAGE SETTINGS sets a per-conversation scratch warning, 1 GiB by default. Neither the warning nor a measurement deletes files.

## Artifact size warnings

Arco warns when one artifact file reaches 1 GiB, or a conversation's artifacts reach 5 GiB. Approving a warning sets **KEEP** on that file or folder, and it never warns again. Files under the thresholds never warn, even when many of them add up; the per-conversation total covers most of that.

Sizes are checked every 30 seconds while a turn runs and again when it ends (`server/src/storageTurnWatch.ts`); each item still warns once. `ARCO_ARTIFACT_WARN_FILE_BYTES` and `ARCO_ARTIFACT_WARN_CONVERSATION_BYTES` override the thresholds and `ARCO_ARTIFACT_WARN_INTERVAL_MS` the interval.

## Archive, restore and delete

- **ARCHIVE** packs a closed conversation folder into one compressed file, `<project>/.arco/archive/<id>.arcoarchive`. The archive holds each file with its SHA-256 and is read back against them before any file is removed. Kept items and links stay in the conversation folder.
- **RESTORE** checks the whole archive first and never overwrites a file.
- **DELETE** removes a closed conversation or an archive after a confirmation. It uses the existing purge and leaves kept items.

ARCHIVE and DELETE are off while a conversation is open or working, or wholly kept. Archiving keeps the bytes of artifacts that are already compressed (disk images, archives), so it frees little for them. Delete is the only way to reclaim those.

ARCHIVE rechecks the live files after writing and verifying the compressed copy. Reopening the conversation, queuing events, writing metadata or changing captured file contents cancels source removal. The refused archive is removed so another attempt remains possible. KEEP items and plans stay untouched. Metadata writes, event writes and log initialization report activity to the archive check. File hashes use bounded reads. Final activity and file-identity checks run with source removal before another server admission can interleave.

## Disk budget notice and auto-archive

STORAGE SETTINGS holds both rules; they live in Arco's `storage-policy.json`.

- **Disk budget:** a notice appears when all state folders and Arco's own folder together pass 100 GiB. The number is adjustable and the notice can be turned off. A daily read-only run measures again for the notice. The measurement covers saved projects, chat storage, the folders of open tabs and cluster members, and Arco's own folder.
- **The notice** appears at the top of the workbench and in STORAGE. **OPEN STORAGE** opens STORAGE; **DISMISS** hides the workbench notice in that browser for 24 hours. The notice only reports; it removes nothing.
- **Auto-archive:** the optional rule archives conversations closed more than 30 days. It is off by default and never deletes. The daily run applies it.

## KEEP marks

**KEEP** in STORAGE protects a whole conversation after confirmation. In OUTPUTS, a kept artifact shows Kept. **UNKEEP** removes the mark; no file is changed. Archive, delete, EMPTY SCRATCH, EMPTY CLOSED SCRATCH and size warnings all skip kept items.

One file per conversation, `<project>/.arco/workflows/<id>/keep.json`, is written through a temporary file and a rename:

```json
{ "version": 1, "items": [ { "path": "artifacts/disk.qcow2", "reason": "operator", "at": 1700000000000 } ] }
```

- `path` is relative to the conversation folder, uses `/`, and never contains `..`. `"."` keeps the whole conversation.
- `reason` is `operator` (the KEEP button) or `size-warning` (an approved warning).
- A kept path also covers everything below it.
- A missing or unreadable file means nothing is kept, and archive, delete and scratch clean-up then stop and ask instead of acting.

## Plans are permanent

Plans (`<project>/.arco/plans/<id>.md`, their `.refs/` folders and the plan history in `plans/.history/`) are stored apart from conversation folders. No sealing, archive, delete, scratch clean-up, size warning or disk-budget action touches them, and plans need no KEEP mark. Tests assert that sealing a log, and later archiving or deleting a conversation, leaves every plan and reference doc in place.

## Compressed conversation logs

- A live log is sealed into Brotli-compressed segments once it passes 16 MiB. Nothing is deleted and every reader still sees the full history.
- A log is sealed when it is written to, so closed conversations keep their plain logs until **COMPRESS OLD LOGS** is clicked on the STORAGE page. It seals the closed conversations of one project and skips open or working ones; there is no background sweep.
- Releases from 0.1.4 on write a format marker in each sealed conversation and refuse to write to a log with a newer format than they know.
- Releases before 0.1.4 cannot refuse. Run `arco storage unseal` with Arco stopped before installing one; it writes every sealed log back into one plain `events.jsonl`. A downgrade without the export shows only the unsealed part of each history. It does not corrupt anything, and upgrading again shows the full history.

The [log segment format](#log-segment-format) section below has the file layout, crash safety and reader contract.

## Where the space goes

### How it was measured

Two state-folder samples were measured read-only with the storage report. The first was a small installation. The second was a large, long-used installation with the same folder layout, written by an earlier version of Arco. The figures below are rounded and describe storage patterns, not limits.

### Totals

| | Small installation | Large, long-used installation |
| --- | --- | --- |
| Project state folders | about 50 | about 140 |
| Project state, logical | about 5 MB | about 120 GB |
| Extra hard links (not counted again) | 0 | about 8 GB |
| Arco's own folder | about 2 GB | about 60 GB |
| Nested project state folders skipped in Arco's own folder | 1 | about 30 |

Hard links and the chat projects inside Arco's own folder are each counted once.

### Project state by bucket (large installation)

| Bucket | Bytes | Share |
| --- | --- | --- |
| Worktrees and isolated copies | about 60 GB | about 50% |
| Artifacts | about 45 GB | about 40% |
| Conversation logs | about 8 GB | about 7% |
| Other files | about 2 GB | about 2% |
| Scratch files and other conversation data | under 1 GB | under 1% each |
| Task boards and plans | under 1 GB each | under 1% each |

### The largest project (large installation)

| Bucket | Bytes |
| --- | --- |
| Worktrees and isolated copies | about 60 GB |
| Artifacts | about 35 GB |
| Conversation logs | about 5 GB |
| Other | about 2 GB |
| Total | about 100 GB |

Most of the space was worktrees inside project state folders, along with other files and hard links. The largest project has no nested state folder.

### Arco's own folder

| Bucket | Small installation | Large, long-used installation |
| --- | --- | --- |
| Caches and browser profiles | about 0.3 GB | about 30 GB |
| Voice and media models | about 1 GB | about 20 GB |
| Provider account data | 0 | about 10 GB |
| Checkpoints | about 0.03 GB | about 1 GB |
| Saved clusters | under 0.1 GB | under 1 GB |
| Server logs and other | under 0.1 GB | under 1 GB each |

### Conversation logs (large installation)

- About 1,900 logs were measured. Board snapshots made up about half of the log bytes; tool calls made up about a quarter. Arco no longer writes repeated board snapshots and keeps the individual task changes.
- Some logs exceeded 30 MiB, and the largest was several hundred MiB. Logs are therefore rotated and compressed losslessly instead of relying on a single log size.

### Artifacts (large installation)

- About one third of conversations had artifacts. A small number of files reached hundreds of MiB or more, which the per-file and per-conversation warnings cover.

### Compression of logs

Measured on real logs with Node's built-in `zlib`, without writing anything:

| Sample | Uncompressed | gzip | Brotli (quality 5, 16 MiB window) |
| --- | --- | --- | --- |
| About a dozen logs, a few to several dozen MB each | about 80 MB | about 4x smaller | about 14x smaller |
| A log over 100 MB without board copies | about 120 MB | about 4x | about 150x |
| A large board-copy log | about 460 MB | about 3x | over 3,000x |

gzip only finds repeats within 32 KB, so repeated board copies and long tool outputs do not shrink much. Brotli with a 16 MiB window finds them. Brotli is part of `node:zlib`; it needs no new dependency. Fewer outside tools read Brotli than gzip; `arco storage unseal` turns any log back into one plain file.

### Limits of these numbers

- They are one point-in-time scan of the folders found in each sample. Files can change during a scan.
- Logical sizes can exceed the space used on disk (sparse disk images) or fall below it (small files).
- Git objects shared with a project's own history cannot be assigned to single conversations.
- Compression ratios come from a sample of real logs; they are not guarantees.

## Implementation reference

The rest of this page records the storage contracts for contributors changing the event log, board or plan storage.

### Code facts behind the storage design

| Claim | Result |
| --- | --- |
| The log is append-only with no rotation | Before log segments, yes. `workflowStore.ts` `persistAndStampSeq` queues records and `flushBuffer` appends. The 100 MB figure in the `INIT_TAIL_READ_BYTES` comment is not enforced. |
| Board copies are needed in the log | Not needed. The board lives in the ledger store (`taskLedger.ts` `load`). Reconnecting tabs get a fresh copy from `sendTaskLedgerSnapshot` and cluster subscriptions (`clusterHandlers.ts`). Recovery uses `task_ledger_event` mutations (`taskLedger.ts` `rebuildFromEvents`). The cluster board copies sent by `clusterPeerOps.ts` go out live only (`broadcastCluster`). |
| Plan bodies are needed in the log | Not needed for state. The client handler ignores `cluster_plan_changed` (`handleServerMessage.ts`). No server code reads the body back. |
| Streamed text can be merged | Not safe. Each delta has its own sequence number and parent link; merging changes reconnect and HISTORY behavior. Sealed segments compress it instead, so the live file is larger until it is sealed. |
| Reads are bounded | Not always. `replayEvents`, `replayEventsWithTs` and `readEventsPageBefore` read the whole file. `resumeSummary.ts` `replayMessagesWithResumePolicy` reads the whole file for branch history. Log segments keep the same memory profile and read compressed pieces as a stream. |
| Nothing is ever reclaimed | Too broad. `gitSnapshots.ts` `pruneOldCheckpoints` prunes older checkpoint refs. Closing a conversation keeps its folder; `purgeWorkflow` deletes only on an explicit request. |

### Board copies are sent live only

1. `sendWorkflowLive(workflowId, message)` in `server/src/server/broadcast.ts` sends to the conversation's open tabs without a sequence number and without writing to the log.
2. `taskLedgerHandlers.ts` `broadcastSnapshot` uses it. This covers every caller: the LEDGER mutations, `handleTaskLedgerList`, `sendTaskLedgerSnapshot`, member replacement in `clusterHandlers.ts` and `taskWorktreeHandlers.ts`.
3. `emitEvent` keeps writing `task_ledger_event` through `broadcastWorkflow`, unchanged.
4. Cluster board copies go out live only.

A log no longer shows the whole board at a past moment; the board at any point can still be rebuilt from the change records, and old logs keep their copies. A tab that is closed when the board changes gets the current board when it reconnects (`sendTaskLedgerSnapshot`), or when it opens the board (`task_ledger_list`).

### Plan history

1. `server/src/planHistory.ts` `rememberPlanBody(cwd, body)` writes `<cwd>/.arco/plans/.history/<sha256>.md` once, through a temporary file and a rename, and returns the hash. An empty body (plan cleared) writes nothing.
2. In `broadcastCluster`, the copy written to each member's log replaces `body` with `bodySha256`. `bodyLength` and `updatedAt` stay. Live cluster subscribers still receive the full message.
3. `ClusterPlanChangedMessage` in `shared/src/protocol/clusters.ts` makes `body` optional and adds `bodySha256`.
4. Plan readers that list `plans/` read only top-level `.md` files, so `.history/` does not appear as plans. A test pins that.

Reading an old plan version needs the history file, not just the log. The history folder sits inside the plans folder, so it is permanent like the plans.

| Case | Expected |
| --- | --- |
| Old log with board copies, replayed by new code | The client applies them as before. Cluster restore still keeps only the last copy (`compactRestoredEvents`). |
| New log, reconnect | The board arrives from the live copy sent on reconnect. |
| New log, ledger recovery (`rebuildFromEvents`) | Same board as before, from the change records. |
| New log, saved cluster save and restore | Restores with no board copy in the log; the board comes from the ledger store. |
| Plan change | One history file per distinct body; the logged event has hash and length; the history file equals the body. |
| Old log with plan bodies | Read unchanged. |
| Downgrade to 0.1.3 | Compatible. 0.1.3 sends live board copies itself and ignores the plan event. |

### Log segment format

In each conversation folder:

| File | Meaning |
| --- | --- |
| `events.jsonl` | The live log. Plain text, appended as today. |
| `events.<firstSeq>-<lastSeq>.jsonl.br` | A sealed segment. Brotli-compressed records with sequence numbers `firstSeq` to `lastSeq`, each zero-padded to 12 digits so that name order is sequence order. |
| `log-format.json` | Written when the first segment is sealed: `{ "format": 2 }`. |
| `*.tmp` | An unfinished write. Ignored by readers; removed by the next seal. |

Segments hold at most 16 MiB of records each and use Brotli from `node:zlib` (quality 5, 16 MiB window).

### Sealing

Sealing runs in the conversation's existing flush chain (`flushBuffer`), after an append that leaves the live file at 16 MiB or more. Events keep getting sequence numbers and wait in memory while it runs; nothing waits on the server's event loop.

1. Read the live file as a stream, up to its last complete line.
2. Skip a record only when an existing segment's name covers its sequence number and that segment passes the content check: it decompresses, every line parses, sequence numbers rise, and the first and last match the name (left over from an interrupted seal, or the copied record). A segment that fails is renamed `<name>.damaged-<time>`, kept on disk and no longer read; its records are sealed again from the live file.
3. Write the other records into segments of at most 16 MiB of records each, never spanning an existing segment: compress into a `.tmp` file, flush it to disk, read it back and compare, then rename it to its final name and flush the folder.
4. Write `log-format.json` if it is missing.
5. Replace the live file with a new one that holds only the newest sealed record, through a temporary file and a rename.

The copied last record keeps sequence numbers continuous for a release that reads only `events.jsonl`. New readers skip a live record only up to the newest sequence number they read from a segment, or that a checked segment holds, so it is never seen twice and a damaged segment never hides live records.

### Crash safety

| Interrupted | On disk | Result |
| --- | --- | --- |
| Before a segment's rename | A `.tmp` file and the full live file | Readers ignore the `.tmp`; the next seal removes it and starts again. A segment that failed its read-back is never renamed into place. |
| After some segments, before the live file is replaced | Segments and the full live file | Readers skip the live records already read from a segment; the next seal checks those segments and continues after them. |
| A segment whose content does not match its name (disk damage, or a release before this check) | That segment and the full live file | The next seal moves the segment aside and seals its records again from the live file. |
| During the live file replacement | The old or the new live file, never half of one | Both are valid. |
| Live file replacement refused (Windows, a reader holds it open) | Segments and the full live file; the temporary file removed | Reported; readers skip what is sealed; the next seal replaces the live file. |

Sequence numbers come from `readLatestSeq`, which reads the live file's tail, and from the highest `lastSeq` in any segment name, including segments moved aside as damaged. They stay monotonic across seals, crashes, restarts and damaged segments.

### Readers

`server/src/eventLog.ts` gives every reader the same view: segments in order, then the live file, each record once. Its functions: `listSegments`, `readLogLines` (an async stream from a sequence number), `readLogText`, `readLogTail`, and for the synchronous readers `readLogTailSync` and `readLogHeadSync`.

| Reader | File and function | Change |
| --- | --- | --- |
| Sequence recovery | `workflowStore.ts` `readLatestSeq` | Falls back to the newest segment name. |
| First sequence (gap fallback) | `workflowStore.ts` `readFirstSeq` | Oldest segment name; else the live file's first record. |
| Full replay | `workflowStore.ts` `replayEvents`, `replayEventsWithTs` | `readLogLines`. |
| HISTORY pages | `workflowStore.ts` `readEventsPageBefore` | `readLogLines`. |
| Tail replay | `workflowStore.ts` `replayTailEvents` | `readLogTail`: the live tail, plus the newest segments when the live file is shorter than the limit. |
| Typed scan | `workflowStore.ts` `scanEventsOfTypes` | `readLogLines` with the same text filter. |
| Resume and REWIND | `resumeSummary.ts` `replayMessagesWithResumePolicy` | The whole history (`readLogText`) when segments exist, as one byte-addressed text; the plain-log path is unchanged. |
| Saved cluster save | `clusterSnapshots.ts` `saveSnapshot` | `readLogText`. The snapshot stays one plain log per member; the 512 MiB cap applies to the uncompressed text. |
| Saved cluster restore | `clusterSnapshots.ts` `restoreSnapshot` | No change: it writes a new plain log. |
| CATCH ME UP | `catchUp.ts` `readCatchUpEvents` | `readLogTail`. |
| Session index | `workflows/sessionIndex.ts` `scanOperatorMessages` | `readLogLines`. |
| Session titles | `workflows/sessionDiscovery.ts` `readFirstUserText` | `readLogHeadSync`. |
| Recall | `recall/index.ts` `scanEvents` | `readLogLines`. |
| Hub link | `management/initHubLink.ts` `readLastMessage`, `readFullTranscript` | `readLogTailSync`. |
| Cluster activity | `management/clusterActivity.ts` `readMemberActivity` | `readLogTailSync`. |
| Outputs | `outputs.ts` `reconcile` | Its byte offset into `events.jsonl` becomes a sequence cursor, because sealing replaces the live file. |
| Usage | `http/usageStatsRoutes.ts` `collectWorkflowUsage` | `readLogLines`. |
| Storage report | `storageReport.ts` | Already counts segments by type. |
| Genesis move | `ws/genesisHandlers.ts` `moveWorkflowStoreDir` | No change: it moves the whole folder. |
| Delete | `http/workflowDataRoutes.ts` `purgeWorkflow` | No change: it removes the whole folder. |
| Diagnostics | `diagnostics/checks.ts` `checkEventsLogRoundTrip` | No change: it uses its own temporary log. |

The callers of the `workflowStore.ts` readers need no change: `handoffHandlers.ts`, `turnEngine.ts`, `workflowHandlers.ts`, `clusterHandlers.ts`, `knowledgeHandlers.ts`, `taskLedger.ts` (`rebuildFromEvents`), `voice/computerContext.ts`, `voice/conditionContext.ts`, `voice/conditionReply.ts`, `peerRecipientContext.ts`, `recall/summarize.ts` and Claude Native's `worker.ts`.

A segment that cannot be read is reported and skipped; the reader continues with the next one and the history shows a gap. Nothing is deleted or rewritten.

### Downgrade and export

- `log-format.json` lets releases from 0.1.4 on recognize a newer format and refuse to write to it.
- `arco storage unseal` (and `npm run storage:unseal` in a source checkout) writes every sealed conversation back to one plain `events.jsonl`: all segments, then the live records, checked for order and count before it replaces the live file. Only then are the segments and the marker removed. It refuses to run while Arco is running.

### Compatibility tests

| Log shape | Tests |
| --- | --- |
| Plain log only | Every reader above returns the same result as before. |
| Segments and a live file | Full replay, HISTORY pages, typed scan, resume and REWIND across a segment boundary, gap fallback, tail replay, CATCH ME UP, usage, recall, session index, session titles, hub link, cluster activity, outputs, ledger rebuild, saved cluster save and restore. |
| Live file holding only the copied record | Sequence recovery, reconnect, the next append continues the sequence. |
| Interrupted seal (each row of the crash table) | No record lost or seen twice; the next seal finishes the job. |
| A record larger than 1 MiB at the end | Sequence recovery and tail replay. |
| Several segments, including a long plain log sealed in one go | Order and sequence continuity; reading streams one segment at a time. |
| An unreadable segment | Reported, skipped, the rest readable, nothing deleted. |
| Concurrent appends during a seal | All records present, in order. |
| `arco storage unseal` | Produces one plain log equal to the full history; a plain-log reader (the 0.1.3 behavior) then sees everything. |
| Downgrade without export | The plain-log reader sees the live part and continues the sequence without duplicates. |
| Plans | Sealing, archive and delete never touch `plans/` or `plans/.history/`. |

### Storage endpoints

The STORAGE lens and USAGE call `/api/storage-report?scope=all` (cached, bounded) for the all-projects list, `/api/storage-report?path=` for one project and `/api/storage/*` for the actions and `/api/storage/policy`. See [HTTP API](HTTP_API.md).

### Local provider file context compatibility

The additive `file_context` event holds names and references; fitted images and decoded text live in each conversation's `file-context/` folder. Each saved result keeps at most two images and 32 KiB of text. Requests restore up to two recent images and 8 KiB of text from up to 64 references, without deleting older snapshots. Repeated reads reuse snapshots with identical saved content. Older snapshots remain readable. The storage report counts the folder under Conversation files. Operator archive, restore and purge include it; plans remain outside that folder.

Older logs remain readable through their attachment references. Older application versions ignore the new metadata and leave the files intact; a downgrade loses automatic snapshot restoration but preserves ordinary history. Missing sources produce a notice. Synthetic tests cover event-log replay, unchanged snapshots after source edits, missing files, exact-file access, bounded request restoration, storage accounting and operator archive/restore. Incognito uses bounded memory only, cleared on close or reset.

## Related

- [Persistence](PERSISTENCE.md)
- [Operations](OPERATIONS.md)
- [Workspace Outputs](OUTPUTS.md)
- [HTTP API](HTTP_API.md)
- [Client](CLIENT.md#storage-report)
