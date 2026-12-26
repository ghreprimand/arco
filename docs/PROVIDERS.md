# Providers

Native and local-model file tools read inside the project folder and refuse links that leave it, including links used as search folders. Links to files inside the same folder remain usable. New nested files can still be created. Files outside the project folder are attached to the message instead of opened through the file tool.

**Status:** Guided first-run Connections setup and recovery remain in progress. See [Development status](DEVELOPMENT_STATUS.md).

Per-provider deep dive. The generally available providers are **Claude**, **Codex**, **Ollama**, **LM Studio**, **llama.cpp**, **Cursor**, and **Gemini through Antigravity CLI**. Two optional integrations, **Strata** and **DeepSeek through Xolotl**, require separately installed external services that Arco does not distribute. Antigravity CLI is available for primary conversations and cluster members, but not reviewers. They differ in spawn mechanism, session resume, auth, and capability detection; this doc tracks each one's particulars. Two providers run multiple transports side-by-side, picked per-tab from the CONFIG tab: **Claude** has `cli` (per-turn `claude` subprocess) and `native` (long-lived in-process Anthropic-API worker via `@anthropic-ai/sdk`); **Codex** has `exec` (per-turn `codex exec` subprocess) and `appserver` (long-lived `codex app-server` child). **Cursor** also has two - `acp` (long-lived) and `print` (stateless one-shot) - but the choice is routed automatically (`sandbox: 'read-only'` -> `print`), not toggled.

Chat tabs support Claude, Codex, Cursor, Antigravity CLI, Ollama, llama.cpp, and LM Studio; Optional Strata and DeepSeek integrations are available when their external services are installed. See the contract below and [`CHAT.md`](CHAT.md).

For the abstract interface, see `server/src/providers/types.ts`. For when these are invoked in the broader lifecycle, see [`PRIMITIVES.md`](PRIMITIVES.md). For protocol-level message shapes, see [`PROTOCOL.md`](PROTOCOL.md).

---

## Child process input failures

If a provider CLI, sign-in process, language server or MCP server closes its input early, Arco handles the input-stream error and stays running. Existing exit reporting and request timeouts still apply; failed requests are not automatically resent. A revoked Claude CLI OAuth token can also arrive inside a successful-looking result; Arco shows the sign-in recovery notice instead of treating that message as an answer.

## Diagnostic executable lookup

Diagnostics uses platform PATH lookup, including Windows PATHEXT suffixes, to find optional tools and language servers. Model Health uses the runtime's `ARCO_LLAMACPP_BIN` override when configured; otherwise it searches PATH. An invalid configured override is reported missing. These checks do not launch a model.

A missing workflow `meta.json` is repaired from the current configuration and any known live provider session id. If that id was already lost, Codex, Cursor and Claude CLI start a new provider conversation on the next message and say so once. Earlier messages stay visible, but are not a promise that the provider received the full earlier transcript. `CTX: -` explains the unavailable conversation or the replacement's pending reading. COMPACT on a lost Codex or Cursor conversation explains that the next message starts a new conversation. Claude Native and local replay-based history do not depend on an external id. See [Persistence](PERSISTENCE.md#metajson).

Claude configuration updates accept only `low`, `medium`, `high`, `xhigh` or
`max` effort. A malformed value is rejected before any fields in the update
change live state or saved metadata, so it cannot reach the CLI's `--effort`
argument. The model picker still offers the selected model's supported subset;
other providers retain their own effort values.

## Topics

| Topic |
| --- |
| [Provider comparison](#provider-comparison) |
| [The provider abstraction](#the-provider-abstraction) |
| [Interrupt and send](#interrupt-and-send) |
| [Claude](#claude) |
| [Codex](#codex) |
| [Cursor](#cursor) |
| [Antigravity CLI](#antigravity-cli) |
| [Ollama](#ollama) |
| [LM Studio](#lm-studio) |
| [Strata](#strata) |
| [DeepSeek (Xolotl)](#deepseek-xolotl) |
| [llama.cpp](#llamacpp) |
| [OpenRouter](#openrouter) |
| [ALLMODELS](#allmodels) |
| [External MCP integrations](#external-mcp-integrations) |
| [Comparison matrix](#comparison-matrix) |
| [Error-classifier taxonomy](#error-classifier-taxonomy) |
| [Provider fallback chains](#provider-fallback-chains) |
| [Cross-references](#cross-references) |
| [Retired provider history](#retired-provider-history) |

## Provider comparison

| Provider | Transport | Effort levels | Native resume | Notes |
|---|---|---|---|---|
| Claude | `cli` (alternate; also reviewers and handoff seeds) | low / medium / high / xhigh / max | UUID-based (`--session-id` / `--resume`) | Picker: `opus` / `sonnet` family aliases plus pinned ids (Opus 5.5, Fable 5.2 / 5.1, Sonnet 5, Opus 5, Opus 4.8, ...). Per-turn `claude` CLI spawn. Full two-way interop with terminal `claude`. Chat renders from `~/.claude/projects/<cwd-hash>/<sessionId>.jsonl`. Auto-handoff supported. |
| Claude | `native` (new-home default) | low / medium / high / xhigh / max | Replay from `events.jsonl` (Arco-internal; no terminal resume) | Long-lived in-process `@anthropic-ai/sdk` worker, no CLI spawn. OAuth subscription auth + pinned Claude Code wire fingerprint. Append-only request prefix with preserved thinking (required by Fable 5.2 / 5.1 and Mythos 5.2 / 5.1 / Opus 5.5). Ships its own Bash / Read / Edit / Grep / Glob / Task tools, Claude-Code-compatible hooks runner, server-side `compact` + auto-handoff + deterministic Fold, operator-armed plan-mode, parallel `Task` subagent fan-out (depth-1 cap), output-style picker (normal / plain / terse), and posture-based toolsets (operator cycles a full / coding / review / chat posture that scopes exposed tools).
| Codex | `exec` (alternate; also reviewers and handoff seeds) | model/catalog-driven; Astra / Sol: low through ultra, Luna: through max | UUID-based (`codex exec resume`) | The cold-catalog fallback defaults to GPT-6.2 Sol; the live `model/list` catalog supplies its own default and availability. MAX context by default. Per-turn `codex exec` spawn. Full two-way interop with terminal `codex`. Supported effort values pass through; older models are not widened to Astra-only levels. Reviewer runs `-s read-only`. Transcript hydration on Resume for unclaimed rollouts. |
| Codex | `app-server` (new-home default) | model/catalog-driven (same as `exec`) | UUID-based (rollouts in `~/.codex/sessions/`) | Long-lived `codex app-server` per tab. Structured `turn/interrupt` cancel + non-destructive `turn/steer` mid-turn input + `localImage` attachments + crash-recovery circuit breaker + output-style picker + native compact with context-signal reset. Reviewers / handoff seeds always run on `exec`. |
| Cursor | `acp` (default) + `print` | baked into the model id (`-low` / `-high` / `-xhigh` / `-max`) | `session/load` (loadSession capability) | Long-lived `cursor-agent acp` ACP worker; models come from Cursor. Steer / cancel / session resume / live model-swap via `session/set_model`. No per-turn token signal (the Usage tab is dashboard-polled). Cluster member via an in-process loopback HTTP MCP server. Read-only reviewer / primitives run a stateless `cursor-agent -p --mode ask` one-shot. |
| Antigravity CLI | `agy acp` | low / medium / high / xhigh | `session/load` | Gemini Agent tabs, saved Chats and cluster members; ordinary cluster AUTO-PICKUP is available. See [Antigravity CLI](#antigravity-cli). |
| Ollama | (single) | per model - graded thinking: `low` = thinking off (`think:false` + `/no_think`) plus the model's own levels from `/api/show` `thinking.values` (e.g. supported levels from `/api/show`); boolean-only models keep low / high | None | No native session concept; each turn is a fresh context. Tool use + large context + image attachments + web tools (SearXNG search, guarded direct fetch). Mid-turn steer supported. Override base URL with `OLLAMA_URL_BASE` (default `http://localhost:11434`). |
| llama.cpp | (single) | low / high (`low` = `/no_think`) | None | Operator-managed GGUF catalog at `~/.arco/llamacpp.json`. Singleton `llama-server` process owned by Arco (`llamacppManager`); switching aliases SIGTERMs the old server and warms the new one. OpenAI-compatible chat-completions + SSE streaming. Same tool-loop runtime as Ollama, with in-place auto-recovery (reasoning runaway / stream stall / tool-cap / context fill). Override binary with `ARCO_LLAMACPP_BIN`. |
| LM Studio | (single) | low / high (`low` = `/no_think`) | None | LM Studio reached via its **OpenAI-compatible** HTTP API (`/v1/chat/completions`, `/v1/models`) - not the native SDK. Joins ollama / llama.cpp on the serial local queue, same tool-loop runtime + recovery. Whatever model is loaded in the LM Studio app is the active model. Override base URL with `LMSTUDIO_URL_BASE` (default `http://localhost:1234`). |
| OpenRouter | HTTPS API with a stored key | none / low / medium / high / xhigh, sent only to models that advertise reasoning | Transcript replay | Hosted models from many vendors. Runs in parallel, never on the local queue. Append-only prompt prefix with cache breakpoints, durable compaction, per-tab sampling options and a text-only mode; see [OpenRouter](#openrouter). |
| ALLMODELS | HTTPS API with a stored key | none / low / medium / high / max, sent as `reasoning_effort` | Transcript replay | Hosted OpenAI-compatible API at allmodels.io. Same worker, options, replay and compaction as OpenRouter; plain OpenAI requests with a bearer key and a model name passed through as typed; see [ALLMODELS](#allmodels). |
| DeepSeek / Xolotl | HTTP + guarded user services | none / low / medium / high | Transcript replay | Configured profiles with model-specific context, image, and tool capabilities, guarded loading and unloading, and source-version tracking; see [`docs/DEEPSEEK.md`](DEEPSEEK.md). |
| Strata | (single HTTP worker + optional registered user services) | none / low / medium / high (`none`, `low` and `medium` pass through; any higher effort is sent as `high`) | Transcript replay | Standalone OpenAI-compatible service at `http://127.0.0.1:8081/v1`. The service reports installed model IDs, context and capabilities; one profile is resident at a time. Streaming reasoning, tools, image input, Chat web-only toggle, native tok/s, FREE VRAM and release notices. [Runbook](STRATA.md). |

Antigravity CLI is unavailable for reviewers. Local reviewers (Ollama, llama.cpp, LM Studio, Strata and DeepSeek) get a prompt addendum reminding them to use their read-only tools to verify diff claims against the live tree. Cross-family reviewer pairings are the most useful.

The utility agent and the Smart AUTO-PICKUP evaluator are narrower: only Claude
with Native sign-in, Cursor, Codex, Ollama, LM Studio, llama.cpp, Strata and DeepSeek through Xolotl can serve. Claude CLI alone cannot
make a tool-less one-shot. Codex runs as a locked-down one-shot app-server
(read-only sandbox, no MCP servers, web search off, any tool item ends it).
See [Settings: Utility agent](SETTINGS.md#utility-agent) and
[SECURITY.md](../SECURITY.md#utility-agent-and-smart-auto-pickup-evaluator-requests).

Auth is per-service: browser OAuth for Claude (CLI login, plus a separate OAuth flow for Native); in-app device sign-in for Codex; `gh auth token` for GitHub; Ollama / LM Studio / Strata probe their HTTP endpoints (prepared local Strata profiles can also start on demand); llama.cpp probes for the binary + reads `~/.arco/llamacpp.json`; Cursor uses its own `cursor-agent login`. The auth overlay blocks app use only when no primary-capable provider is authed.

### Background programs

ACTIVITY > BACKGROUND lists programs the agent started through a shell tool and left running, such as a dev server or long build. Arco helpers, configured MCP servers and provider programs are excluded. Jobs remain visible across turns and briefly show completion after exiting. Process discovery currently requires Linux.

The tracker matches shell-tool commands to process arguments and follows their known children. Claude CLI, Codex exec and app-server, and Cursor ACP supply these events. Providers without a discoverable child-process id do not feed this process tracker. Native and local tool execution keep their existing task reporting.


When a Codex app-server turn ends with a shell command still running, the Arco
turn is not over. The tab and cluster member card stay WORKING and name the
command. When the command ends, Arco starts the next Codex turn on the same
thread with the command, its run time, exit code and the last 4,000 characters
of output. Chat shows one short count when Codex continues; ACTIVITY keeps each
command, known exit code and elapsed time, with output shortened to 240 characters.
To the operator it is one turn.
This does not depend on AUTO-PICKUP and is never charged as a wake.

- One continuation when the last waited-on command ends, or at once when one
  fails. Ends within two seconds of each other go into the same continuation;
  a result that arrives while a Codex turn is running is added to that turn.
- Limits per Arco turn: 30 minutes of waiting in total and 20 continuations.
  At either limit the turn ends with one line naming what still runs.
- STOP ends the wait at once and nothing continues afterwards. The command is
  left running; its row in ACTIVITY still records how it ends.
- A message the operator sends during the wait, or an explicit nudge, ends the
  wait: a steering message becomes the next Codex turn at once, a queued
  follow-up runs next as its own turn and that turn receives the result.
  Peer mail stays in the mailbox as during any turn; AUTO-PICKUP considers it
  once the turn has ended.
- A program meant to keep running is not waited on: one the shell puts in the
  background (`&`, `nohup`) ends its shell at once, and a known server or
  watcher started in the foreground (`npm run dev`, `vite`, `uvicorn`,
  `python -m http.server`, `--watch`, `tail -f`, `docker compose up` without
  `-d`) is shown as running without holding the turn. Codex is told to start
  such programs in the background.
- Losing the Codex connection, or Codex closing the thread, ends the wait with
  the existing lost-result line.

A command that is not waited on keeps the "still running" line for up to five
minutes after the turn; ACTIVITY keeps its later exit on the original command.
The wait applies only to the app-server transport; `codex exec` ends its
process with the turn.

## The provider abstraction

Every provider implements `ProviderProcess` from `server/src/providers/types.ts`:

```ts
interface ProviderProcess {
  id: string;
  status: 'spawning' | 'running' | 'completed' | 'failed';
  output: string;        // accumulated text, capped at MAX_WORKER_OUTPUT_BYTES (50 MB; ARCO_MAX_WORKER_OUTPUT_BYTES env override)
  pid?: number;          // undefined for HTTP/RPC providers (Ollama, LM Studio)
  spawn(prompt: string): void;
  kill(): void;
  // (extends EventEmitter - `on(event, handler)` comes from there)
}
```

`ProviderEvents` is a unified set every provider emits:

- `init`: `{ model, sessionId? }` indicates that the provider has started; Codex reports its `thread_id` here.
- `text`: `{ text }` is an incremental assistant-text fragment.
- `thinking`: `{ text }` is an incremental reasoning fragment when the transport exposes it.
- `tool_use`: carries the tool name and serialized input, with optional status and provider item identifiers for progress updates.
- `result`: closes the turn with final text, cost and duration, plus optional usage, context, and byte telemetry.
- `error`: carries the fatal error text.
- `system_notice`: reports transient status such as rate limits or retry backoff outside the assistant transcript.

`server/src/providers/index.ts` is a thin factory:

```ts
createProviderProcess(id, config) → ProviderProcess
```

It dispatches on `config.provider` and returns the right concrete class. Higher-level code (`WorkerManager`, `seedWorker`) consumes the unified event stream and never branches on provider type once the process is running.

**Stuck-worker breaker (3.1).** Independently of provider, the seed/tool-loop layer feeds each terminal tool result to a deterministic error-persistence detector (`server/src/workers/stuckBreaker.ts`, signatures from `server/src/providers/outputSignature.ts`): the same failing command recurring with an UNCHANGED result across turns trips a visible `worker_stuck` event (+ `system_notice`) so a looping worker is caught rather than burning turns silently. The verdict clears when a previously-failing tool finally succeeds. The detector is deterministic and operator-readable - no model judgment about "is this stuck."

---

## Interrupt and send

Claude (`cli`, `native`) and Codex (`exec`, `appserver`) support the Agent composer's
**INTERRUPT & SEND** and **Ctrl/Cmd+Enter** action (`user_message.kind:'interrupt'`).
The user-message loop retains its busy claim, interrupts only its primary worker,
and waits before dispatching the correction in the existing conversation. It never
uses CANCEL's queue-clearing handler. Reviewers and other busy holders are not
interrupted; unavailable requests visibly queue as follow-ups.

- CLI workers settle STOP synthetically before OS exit. Their separate `interrupt()`
  waits for the actual child `exit` (10-second ceiling) before session resume.
- Claude Native cancels its stream/tools and awaits the actual `runTurn` promise.
  If another correction cancels startup before its prompt entered history,
  `turnInputAccepted:false` carries that unsubmitted correction into the next prompt. This also applies while Native startup loads handoff history and sub-agent settings.
- Codex app-server uses `turn/interrupt` and waits for matching interrupted
  completion. Concurrent STOP/interrupt requests share one cancellation waiter.

Interrupts pending cancellation merge FIFO into one priority turn. Other queued
messages run afterward; provider steer drains are suspended during the correction.
Cancellation failure preserves the queue and surfaces a notice without another
turn. Existing edits remain in place; this action disarms an armed Goal Run.
Tests: `npm run test:interrupt-send`, `npm run smoke:interrupt-send` (isolated fake
CLIs plus real Native loop over mocked Anthropic streaming; zero model spend).

### Local file context across turns

In Agent tabs, Ollama, llama.cpp, LM Studio, Strata and DeepSeek keep named attachment and tool-file receipts across turns and reload. Each request restores up to two recent fitted images and 8 KiB of decoded text. Current attachments take priority in the request's media budget. Text-only models receive descriptions instead of image inputs. Older receipts name saved files or the original tool and input so the agent can use Read or request another range. Missing files produce an explicit notice.

Ollama, llama.cpp and LM Studio replay saved file records as separate chronological messages labelled `Arco historical file context`. These records come from Arco events, not assistant prose, and are not new user requests. Receipt-like assistant text stays assistant text. For a file not listed in the records, the agent must call Read before describing its contents; a saved reference alone does not supply its contents. Existing saved conversations use the same event projection without migration. Receipt text keeps its existing 16 KiB replay budget, with short labels added. New turns append records rather than rebuilding a growing leading system block. Ollama compaction uses the same labelled replay. The prior-turn auto-summary and Strata/DeepSeek replay format are unchanged. This separation does not guarantee model accuracy.

Snapshots live in the conversation's `file-context/` folder, outside ARTIFACTS. Each saved result retains at most two images and 32 KiB of decoded text; request preparation considers up to 64 references. Repeated reads reuse snapshots with identical saved content. Older snapshots remain readable. Disk snapshots are immutable and are not automatically deleted. Storage measurement includes them in Conversation files, and operator ARCHIVE, RESTORE and DELETE include the folder. Incognito keeps tool-file context in bounded memory only and clears it on close or reset. Switching to Native retains readable receipts; it does not restore local snapshots as native image blocks.

## Claude

### Native file reads and attachments

Claude Native Read, Task helpers and operator attachments use Arco's portable file decoder. Initial, queued, follow-up and steered attachments use the same preparation. Tool cards show the file name, type, dimensions or selected document range instead of binary bytes. After reload, Native retains MCP media receipts with the original tool name and input for requesting the result again. Text reads retain the 256 KiB cap and line controls. UTF-8 and byte-order-marked UTF-16 text are recognized. Non-UTF-8 text without NUL bytes and with fewer than 1% unexpected control bytes per 16 KiB chunk is decoded as Windows-1252 and marked. Line ranges apply to the decoded text. A selected text range containing NUL bytes receives a binary-file note, including when those bytes occur after the initial header.

PNG, JPEG, GIF, WebP, AVIF, HEIC, TIFF, BMP and ICO are fitted with bundled codecs. No image converter installation is required. Available ImageMagick or macOS sips can accelerate decoding. Images fit within 2,000 pixels per side and 5 MB base64. The entire image is scaled without cropping; animated or multipage images use their first frame. ICO uses its largest embedded PNG or bitmap. SVG supplies bounded source text and a fitted preview. Its isolated WebAssembly renderer executes no scripts and resolves no external resources or system fonts. Text requiring a font may be absent from the preview; the source remains available.

Read accepts `pages`, such as `"1-3,5"`. PDFs provide extracted text and scanned-page images by default. Use `pdf_mode: "visual"` with `pages` to request selected PDF pages for layout, charts or figures. Word (`.doc`, `.docx`), Excel (`.xls`, `.xlsx`), PowerPoint (`.ppt`, `.pptx`), OpenDocument and RTF become text with headings, table rows, sheet names or slide labels. Notebook cells retain source and outputs, including images. Files ending in `.ipynb` retain cell selection even when metadata precedes the cell list. SVG outputs include source and a fitted image; other unsupported rich outputs leave a cell-numbered receipt naming their media type.

For spreadsheets, presentations and notebooks, `pages` selects sheets, slides or cells. Word-processing ranges select explicit page breaks and bounded sections, not printed-layout pages. Embedded images follow supported document relationships; legacy images without section mappings are available when reading the whole document. Macros, external links and notebook code are never executed.

Sources can be up to 512 MB. PNG scanline decoding supports 512 megapixels; other raster decoders allow 250 megapixels. Oversized or malformed files produce a note explaining how to supply a smaller file or range. Claude Native uses independent request image and PDF-page caps from the selected context window: 100 images at 200k, 600 above it; 100 PDF pages below 1M, 600 at 1M or above. Unknown windows use 100 for each. Encoded media is capped at 128 MiB for the first-party API and conservatively at 20 MiB for custom or unknown endpoints, whose upstream request limits may be smaller. Text, tools and other request fields still contribute to the provider's total request size.

Native context and media limits use 200,000 tokens for Sonnet 4, Sonnet 4.5,
Opus 4, Opus 4.1 and Opus 4.5, including their dated IDs. Sonnet 4.5 therefore
shows 50% context fill at 100,000 retained prompt tokens and admits 100 images
and 100 visual PDF pages. Its former 1M beta is retired. Sonnet 4.6 and newer
1M families retain their larger windows; Haiku 5.5 also uses 1M. Haiku 4.5
remains at 200K. See [Anthropic's context-window reference](https://platform.claude.com/docs/en/build-with-claude/context-windows).

Only real image blocks and base64 PDF documents consume media counts. Fetched text and ordinary text documents do not; a fetched base64 PDF counts its real pages. Tool input JSON is not media. Missing PDF page counts are measured from the bytes. Above 20 images, Arco retains its 2,000-pixel per-side rule.

Between API requests, older media becomes text receipts when needed to admit new media. One notice at the end of the turn totals the old images and PDF documents replaced, omitting empty categories; attach or request a file again to bring it back. Tool pairing remains intact; older signed reasoning is omitted and prompt-prefix bookkeeping restarts. An in-progress assistant/tool-result round keeps its original signed thinking and tool identifiers, matching in-turn compaction. Unaffected histories stay unchanged. If the new media alone exceeds the guard, a notice names the limit and image, page and encoded-size totals. Use COMPACT or HANDOFF, then attach or request the file again. A managed upload path does not grant Read access outside the workflow.

See the provider's [vision limits](https://platform.claude.com/docs/en/build-with-claude/vision) and [PDF limits](https://platform.claude.com/docs/en/build-with-claude/pdf-support).

MCP image and embedded document results use the same decoder. Linked resources are described rather than fetched automatically. Native `read_url` uses the shared public URL decoder for file links. Anthropic's server-side `web_fetch` remains available for web pages and citations. Utility jobs remain bounded text-only tasks without file tools.

Live requests and token counting receive typed media. Saved events and text summaries keep receipts and attachment references, never base64 payloads. Use Read again after reload or compaction for exact detail. Evicted raw results remain recoverable in local artifacts. Saved replay drops reasoning signatures when replacing their media with receipts.

[Anthropic's vision limits](https://platform.claude.com/docs/en/build-with-claude/vision) and [PDF limits](https://platform.claude.com/docs/en/build-with-claude/pdf-support) vary by endpoint and model. Arco deliberately uses stricter limits.

Native shell results carry exit, signal, timeout and cancellation status separately from output text. Failed commands show failed activity, run PostToolUseFailure hooks and select failure filters. Compiler, configuration and test-collection diagnostics remain visible when a test-result filter cannot safely summarize them.

Native Task model overrides are applied to the child workflow configuration before deriving its primary. The live child, emitted tab configuration and saved metadata therefore name the same requested model, including after promotion or reopen.

### Claude Native sub-agent controls

Settings - Agents and clusters supplies `nativeSubagents` defaults; a tab's CONFIG values override individual fields. `maxRunning` defaults to 4 (range 1-32), `maxStarts` to 8 per parent turn (range 1-128), and `model` to Agent's choice. Both finite limits apply to existing installs on the next parent turn. Blank limits inherit Settings in a tab or the defaults in Settings. Settings changes apply next turn.

Agent's choice uses the parent's model unless the agent names another. A selected catalog model overrides the agent's request. Before a batch crosses four starts in one turn, or uses a model whose relative cost is unknown, the parent asks once. ALLOW uses the proposed models; ALLOW ON ANOTHER MODEL uses the selected model for this batch only; DENY starts none. Arco compares the request and effective model with the parent's model. Different models currently require approval because their relative cost is not known to Arco. Model availability is checked again before the batch starts; an unavailable model is refused instead of substituted. This does not bound token use or spending.

The question waits until answered or the turn is cancelled. All open pages share one decision. STOP cancels the pending batch. After a restart an unfinished approval closes, and the next resumed Native turn reports that no child was started from it. A hook or review gate that changes a Task after the batch decision causes that Task to be refused. The running and start limits remain separate from the approval threshold.

Each parent has a FIFO running limit and a cumulative start budget across all tool rounds. Admitted extra Tasks wait with a QUEUED row and no child workflow yet. Queued tasks reserve budget places; cancellation before start refunds the reservation. A started child counts even if it fails or is cancelled. Calls beyond the budget return a plain refusal telling the agent not to retry unless requested. A new parent turn resets the budget. Queued and running tasks can be cancelled individually; parent cancellation (STOP) stops both, background children included. Individual CANCEL tells the parent that the operator cancelled that sub-agent, asks it not to start a replacement unless the operator requests one, and asks it to count the task as cancelled. These are model instructions, not an additional admission limit. Chat, cluster members and depth-capped Task children are refused at dispatch and again before child creation.

The SUB-AGENTS row above the parent message box opens a list of Task children. VIEW IN TAB opens the same child; closing that view hides it and returns to the parent. CANCEL stops one child and CANCEL ALL stops the pending children. A running Native child can receive a text steer that may change its result. A draft stays in the child view until the server confirms receipt. Receipt clears the draft but does not confirm delivery to the child. If delivery is unconfirmed, check the conversation before sending again; Arco does not resend it automatically. A steer not delivered before completion, or whose delivery could not be confirmed, is reported in the child conversation; completed children are read-only. The parent remains responsible for every child.

Inline and TASKS rows retain the effective model through event replay, including the concrete model when reported by the child. Older rows use saved child metadata or show Model not recorded. The silence strip says Waiting for N sub-agents while Tasks remain pending. A `Task` call without `run_in_background` waits for the child's final reply.

### Background sub-agents

`Task` takes `run_in_background` (default false). With it, the call returns at once with the task id, and the parent keeps working. `TaskOutput` reads the child's progress; a child still waiting for a running place reads `[queued]`. The SUB-AGENTS row labels the child BACKGROUND.

- **Lifetime:** a background child belongs to the parent tab, not the turn. A new parent turn, a notice turn and INTERRUPT & SEND leave it running. STOP on the parent, the row's CANCEL or CANCEL ALL, and closing the tab end it. A server restart ends it, and after a reload its row reads `Stopped by restart.` The parent's next turn records that status once and carries one notice per restart (several stopped children share it) saying the result was not received; the notice does not start a turn by itself.
- **Notice:** when a background child finishes, fails or is cancelled from its row, its final text (up to 16 KB, with a pointer to `TaskOutput` and the child tab for the rest) reaches the parent as an automatic message of kind `subagent`. While a parent turn runs, the notice is a steer read at the next tool round; an idle parent starts one turn for it. Children settling within two seconds of each other, or while a notice still waits in the queue, share one notice. A STOP or a tab close sends none.
- **Limits:** the batch question and the start budget apply to background calls as to any `Task` call, in the turn that starts them. A background child holds its running place until it ends, so it counts against `maxRunning` in later turns as well.
- **Setting:** `nativeSubagents.background` (Settings - Agents and clusters - Claude Native sub-agents - Background sub-agents: Allowed, the default, or Off; a tab can override it). Off makes every call wait for its result, and the result says so.

| Provider | Start | Limit and model choice | Cancel | Progress |
| --- | --- | --- | --- | --- |
| Claude Native | Arco's Task tool in ordinary Agent tabs outside clusters | Arco enforces the batch decision, running and per-turn start limits, and selected model. | Individual or all Tasks; parent STOP cancels pending Tasks. | SUB-AGENTS rows and child conversations. |
| Claude CLI | Provider-owned Agent and ultracode Workflow calls | Provider controls; Native limits and model override do not apply. Existing `--tools`/`--disallowedTools` remove tools but do not impose these limits. | Parent STOP; child-specific control is not established. | Reported tool activity; ultracode also has a fleet view. |
| Codex exec and app-server | Provider-owned harness | Provider controls; Native limits and model override do not apply. Installed `multi_agent` and `multi_agent_v2` switches alone do not prove all code-mode spawning routes absent. | Parent STOP; child-specific control is not established. | Provider tool activity; child activity rows are not guaranteed. |
| Cursor ACP/print | Provider-owned Agent tools | Child count and model controls are not established by installed help. | Parent STOP; child-specific control is not established. | Provider-reported tool activity. |
| Antigravity CLI | Provider-owned `invoke_subagent`. | Model and child-count controls are not established. | Parent STOP; child-specific control is not established. | Provider-reported tool activity. Antigravity CLI 1.5.15 or later keeps the turn open while sub-agents finish. Earlier versions can end before results arrive; update from the Versions menu. |
| Local providers | No built-in Arco Task/spawn tool; peer mail addresses existing members. | These limits do not cover shell-launched programs or third-party MCP tools. | Parent STOP. | Provider-reported tool activity. |

Missing CLI, Codex or Cursor child-specific settings remain unconfirmed, not established as unsupported. Provider-owned children are not converted into Native task rows by these controls.

On Antigravity CLI 1.5.15 or later, the parent turn stays open while sub-agents finish. Earlier versions can end before results arrive; update from the Versions menu. A sub-agent's own tool calls are not shown over ACP and are not gated by SAFE permission requests.


Spawn from a HISTORY point reads the selected earlier prefix even when it is outside the recent replay tail. Cancelled handoffs leave prior Native context intact, including the older-history summary. A cancellation or failure during pre-warm revokes an earlier prepared artifact for replay; a successful fallback after a failed reflection remains valid. Derived summary caches from the earlier replay rule are rebuilt automatically; original events remain unchanged.

Context `@file:` references expand supported documents and notebook cells as text, and send supported media through the provider attachment path. Unsupported binary content becomes a note. Text is limited to 64 KiB per reference; the aggregate context budget also applies to media.

Native Read and local Read keep their 256 KiB and 32 KiB output caps while reading in chunks; `offset` and `limit` still select later lines. Special files are refused.

Grep skips binary files and searches UTF-8, UTF-16 and Windows-1252 text. A legacy text chunk with at least one percent disallowed control characters is treated as binary. JavaScript search reports shortened long lines. Native ripgrep decodes legacy text output and also checks legacy text for non-ASCII search terms.

Native `read_url`, local WebFetch and the read-only CLI `fetch_file` tool use `fileFetch.ts`. Text downloads stop at 128 KiB; recognized images and documents have the shared 512 MiB source budget before decoding and provider limits apply. The reader checks public HTTP(S) hosts, resolved addresses and every direct HTTP redirect. Source-size and deadline refusals return a note. Native server web tools run on the provider service.

Native Read keeps the partial-read warning when its output is capped, until a later complete read covers the file. Native Grep reports invalid patterns and search failures as errors; a successful search with no matches remains empty. Native Bash keeps its newest output tail even if saving the full output fails, and reports that full output is unavailable. Native and local-model Write create nested parent directories on Windows.

Registry MCP schemas keep their definitions and validation metadata, including local references. Unsupported top-level `oneOf`, `allOf` and `anyOf` are still removed before Native requests.

### Chat-mode execution contract

Most Chat transports enforce a restricted tool boundary. `chatWebArmed()` in
`server/src/chatMode.ts` selects the per-tab web tools where supported.
Antigravity CLI is an exception: it uses its own tools and Arco file and plan
tools in a separate working folder, which is not a security fence.

- **Claude Native** - empty `tools`, or `buildChatWebTools()` (server
  `web_search` + `web_fetch` and portable `read_url`, deliberately no `code_execution`) when armed;
  only the chat system block.
- **Claude CLI** - `--tools ""`, or `--tools WebSearch,WebFetch` when armed, WEB grants permission for exactly `WebSearch` and `WebFetch` with `--allowedTools`, so the non-interactive CLI can run the enabled pair.
  plus `--strict-mcp-config`.
- **Codex** - ordinary Chat always runs on `exec`, including saved tabs configured for app-server. Saved app-server conversations resume the same Codex session ID on exec, preserving provider history. Start and resume disable command execution, local image reading, apps, plugins, remote plugins, subagents, image generation, memories and hooks, plus skills and project documents. `--ignore-user-config --ignore-rules` keep user tools and rules out. Chat additionally disables agents and goals and excludes the host's builtin functions namespace, which contains patch tools. Strict startup validation refuses unsupported controls before a model turn. The lowest tested compatible Codex version is `0.167.0`; its strict startup check accepts both WEB policies. WEB keeps the exec host enabled for live web tools while command execution, local image readers and extension restrictions stay in force; WEB off disables that host. A cached installed-capability probe refuses unsupported versions before a model turn. Optional features reported as deprecated or removed pass only when the probe sees them disabled and strict configuration still passes. The same checks apply when a Codex original-worker handoff runs its tool-free reflection. The read-only sandbox is additional protection, not a disk-read boundary. Documents arrive as inline text and images through explicit `-i` inputs; `web_search="live"|"disabled"` follows WEB. The header shows EXEC. There is no mid-turn steering; send the next message after the reply. Native compaction and structured questions remain Agent app-server features. Computer mode keeps its separate privileged transport.
- **Ollama** - no tools, or exactly `WebSearch` / `WebFetch` (local SearXNG +
  fetch) when armed, re-checked at dispatch by `ollamaToolCallAllowed()` so a
  hallucinated known tool name cannot cross the boundary.
- **Strata** - the shared OpenAI HTTP worker advertises and dispatches only
  `WebSearch` / `WebFetch` when Chat web access is armed. Standalone logs/image
  caches mean it is unavailable in strict Incognito.
- **llama.cpp, LM Studio** - tool schemas omitted; no web option. Both still
  re-check `ollamaToolCallAllowed()` at dispatch, so a tool call the model
  writes as text (llama.cpp's `<tool_call>` fallback) is refused in Chat and
  in plan-review turns, even with AUTO on.
- **Cursor** - each Chat turn runs `-p --mode ask` in a private folder under
  the selected Arco home, removed when the turn ends. Startup removes abandoned
  turn folders without following links. WEB arms Cursor's search and fetch;
  WEB OFF uses an empty tool allowlist. When WEB is armed, `--force` applies
  only with the two web tool families allowed. It receives no project plugin
  or additional read folders. Explicit permissions deny all reads, writes,
  shell and MCP tools, including previously approved servers; WEB OFF also
  denies web fetches. The allowlist excludes all other built-in tool families;
  indexing, semantic search and lint context are disabled. Workspace context
  comes from the private turn folder; the restricted workspace-exclusion flag
  is not used. Account, team or model refusals appear as one plain sentence
  naming Cursor, without the retry dump.
  Documents arrive as extracted text. Only fitted copies of the current
  message's images go through `--image`, never through a Read fallback.
  Arco checks required flags with a deliberate parser error before starting a turn.
  Missing required isolation controls refuse Chat; an unsupported image input
  refuses images with a plain message. These Cursor flags are internal and may
  change between versions. Agent ACP sessions and read-only reviews retain
  their existing project access and argument builder.

**Computer voice exception.** A `voiceOperator` Chat receives only the
bounded `arco_*` tools from `server/src/voice/toolDefinitions.ts`, with
`VOICE_OPERATOR_PROMPT`. Codex saved uses app-server and its sole approved
`arco-voice` MCP; Incognito Computer uses app-server `thread/start {ephemeral:true}`, never
resume; a response must confirm ephemeral with no rollout path before any
request is sent. Ordinary Incognito Chat still uses `exec --ephemeral`. Claude uses
Native, whose tool dispatch returns early to the browser relay. Ollama/Strata
use their existing native tool loops, again with an independent voice allowlist;
project/web/registry tools stay absent. Ollama skips heuristic tool subsetting
and automatic compaction for Computer. Local Computer replay uses structured
tool calls/results (`voice/history.ts`), preserving the actions behind Done.
Native/local cold replay obeys the last full-reset boundary. Defaults are 50%
subscription / 75% local, based on measured configured windows and applied only
after the complete turn/queue. Strata remains unavailable in strict Incognito.
See [VOICE.md](VOICE.md) for the current contract and provider smoke commands.
Codex Computer alone has a 90-second silent-start / 60-second no-progress /
five-minute total watchdog. It retires a stalled child, fences outstanding tools
and fails the request without replaying it; the next operator request resumes
saved history on a new process. Private context loss triggers a visible clear.
Normal Chat/Agent lifecycles are unchanged. Tool results are repaired to valid
Unicode before MCP serialization; a truncated emoji previously wedged this path.

`chatSystemPrompt(armed)` swaps the system prompt with the toolset.

`WorkerConfig.incognito:true` strengthens that boundary into Arco-side
non-persistence. Claude CLI receives no session id and therefore emits
`--no-session-persistence`; Codex is forced off app-server onto one-shot
`exec --ephemeral` (Computer alone uses a verified ephemeral app-server thread). Stateless turns receive a deterministic transcript
from `WorkflowState.incognitoEvents`. Cursor and Antigravity CLI are excluded from incognito because
their CLIs retain session history. llama.cpp is
also excluded because the shared Arco-managed `llama-server` writes an
unavoidable `~/.arco/llamacpp.log`. Claude's incognito system/history prefix
rides stdin rather than argv or an append-system-prompt temp file; direct CLI
stderr, Arco operational logs, notifications, remote reporting, and durable
PID registration are suppressed. Native and eligible local HTTP providers
retain conversation state in process only; retention by a remote API service
remains governed by that service, not Arco's disk policy.

Two transports ship side-by-side, selected per-tab via `claude.transport`. New Arco homes use `native`; the home and project settings cascade can select either transport, and a per-tab choice takes precedence. Existing cascade and per-tab choices remain unchanged. Per-tab override lives on `WorkflowConfig.claudeTransport` and is editable from the CONFIG tab without a server restart.

Authentication status distinguishes Native credentials, CLI login and usage limits availability. Stored
Native credentials remain visible when the CLI is signed out. The Native indicator reports local
presence, refresh needs, read failures or an authentication problem; an unexpired local grant is
explicitly unverified for execution. CLI warnings name the CLI and use its sign-in command. Native
warnings open the Claude sign-in group in Settings. Neither status recovery nor a usage-limits failure switches
the selected transport. An unavailable usage limits meter does not invalidate execution credentials.
Open Connections > Claude or Settings > Providers and models > Sign-in, accounts and local endpoints.
The Default Native sign-in keeps the existing credentials. Use ADD NATIVE ACCOUNT, enter a name, then
use LOGIN for that row in a browser signed into the intended Claude account. RENAME ACCOUNT keeps the
same account selected in existing tabs. LOGOUT clears only the selected row's stored credentials.
The Claude CLI has its own sign-in.

Choose CLAUDE NATIVE ACCOUNT when creating a tab or cluster member. The selection stays with the
workflow on reopen. CONFIG changes it for an idle tab. Arco checks any accompanying model and effort
against the selected account and applies the accepted settings together before the next turn. Existing
Native tabs with no account selection keep Default. An old label or an unavailable account requires
a selection in CONFIG. A signed-out account offers sign-in for that account before Arco sends a
Native request. The model catalog, usage limits where available, compaction, Native handoff,
Genesis Assist and Native Task children use the workflow's selected account. A Native leg in
SECOND OPINION keeps its selected account for drafting and synthesis when file access is off. The general Claude usage view keeps
its attributed CLI fallback when no account has been selected.

Native's original Default credentials remain in the Arco auth store. Additional credentials use
separate protected stores. Workflow metadata and settings keep the profile ID and display name.
Connection checks read local status. A short turn checks that the selected sign-in can execute.

After `handoff_complete`, the dispatcher disposes the cached Native worker so the next turn
rebuilds its messages from the post-handoff transcript. CLI-only review paths keep the CLI sign-in.

### Native transport - append-only prefix (2026-09-01)

Append-only prefix delivery is a current Native transport invariant. The in-process worker freezes `system` + `tools` on its first request and delivers every later config change (north-star, output style, cluster plan, CLAUDE.md re-read, posture, plan mode, MCP attach) as an appended `role:'system'` message with text and/or `tool_addition` / `tool_removal` blocks, so Claude Fable 5.2 / 5.1's preserved-thinking check never sees an edited prefix and the prompt cache survives config changes. Thinking blocks persist across turns (they used to be pruned at turn end). Every prefix mutation is a `ctx_action` in `events.jsonl`; `input_transformations` from Anthropic are logged per round. Pure helpers: `server/src/providers/claude-native/appendOnlyPrefix.ts` (`npm run test:append-only -w server`). Invariants: [Gotchas: Claude Native transport](GOTCHAS.md#claude-native-transport).

### CLI transport

`server/src/providers/claude.ts`. Subprocess via `spawn('claude', args)`.

### Spawn

`spawn('claude', args, { detached: true, env: { ...process.env } })` (through `commandArgs`, so Windows resolves the command shim). The concurrent-writer guard reads the `entrypoint` field the Claude CLI writes on each session JSONL row: `sdk-cli` for turns Arco started, any other value for a `claude --resume` terminal writing to the same JSONL (`server/src/ws/turnEngine.ts`).

### Argv (primary)

```text
claude
  -p
  --output-format stream-json
  --verbose
  --include-partial-messages
  --model <m>
  --effort <e>                        # forced xhigh under ultracode
  [--input-format stream-json]        # when image or PDF blocks are present
  [--session-id <uuid>]               # first turn (Arco pre-mints)
  [--resume <uuid>]                   # subsequent turns
  [--no-session-persistence]          # neither id set (workers, incognito)
  [--dangerously-skip-permissions]    # AUTO mode (not for isolated members, whose launcher adds its own sandbox)
  [--allowedTools <rules>]            # SAFE mode: the built-in skills read rule; Chat with web access: WebSearch WebFetch
  [--system-prompt <p>]
  [--append-system-prompt <s>]        # small values (inline string)
  [--append-system-prompt-file <fp>]  # large values switch to this separate flag; see GOTCHA
  [--tools <csv>]                     # absent = full CLI toolset; Chat passes "" or WebSearch,WebFetch
  [--strict-mcp-config]               # Chat only
  [--settings '{"disableAllHooks":true}']  # Chat with provider hooks disabled
  [--fallback-model <m>]
  [--add-dir <paths>]
  [--mcp-config <fp>]                 # cluster / registry MCP
  [--disallowedTools <csv>]           # registry denylist + per-tab disabled tools
```

Incognito omits `--system-prompt` / `--append-system-prompt*`; the private framing rides stdin instead.

### Argv (workers - reviewer / handoff summarizer)

Same base + `--no-session-persistence` (don't write a session JSONL) + optional `--dangerously-skip-permissions` (only in trusted reviewer contexts) + `--tools <csv>` allowlist + `--add-dir <paths>` for cross-directory reads.

### Stdin

Text-only prompts use plain stdin. When prepared attachments contain images, stdin carries a single `stream-json` user envelope with media before the request text. Documents provide decoded text, with scanned PDF pages sent as images.

**GOTCHA - ARG_MAX overflow** (large-prompt handling): when an inline `--append-system-prompt` value would push the argv past Linux's `MAX_ARG_STRLEN` (~128 KB/arg), `execve` kills the spawn with `E2BIG`. Arco's mitigation: above that threshold it writes the appendSystemPrompt to a tmpfile (`append-sp-{id}-{pid}.txt`) and passes it via the **separate** `--append-system-prompt-file` flag (a documented peer of `--append-system-prompt` in the CLI's bare help) - not the same flag with a path. If the tmpfile write fails it falls back to the inline `--append-system-prompt` argv (which may then E2BIG, but the operator sees a real spawn error rather than a silently-dropped prompt). Tmpfiles are cleaned up on settle and on server exit.

### Event parsing

Stdout is NDJSON. `StreamParser` consumes line-by-line and dispatches:

- `system.init` → `init` with `model`, `sessionId`
- `assistant.message.delta.text` → `text`
- `assistant.message.delta.thinking` → `thinking`
- `assistant.tool_use` → `tool_use` (Bash, Read, Grep, Glob, WebFetch, etc.)
- `result` → `result` with `total_cost_usd`, `duration_ms`, `usage`
- `system.api_error` / `system.notice` → `system_notice`

Unknown event types are logged and ignored (Claude CLI updates may add new shapes).

### Session resume

UUID-based. Every Claude session is identified by a UUID stored in the file `~/.claude/projects/<cwd-hash>/<sessionId>.jsonl`. The cwd-hash is a deterministic transformation of the absolute working directory.

- **First turn** - Arco pre-mints a UUID and passes `--session-id <uuid>`. Claude creates the JSONL with that name. Arco stores the UUID in `meta.cliSessions[]` immediately.
- **Resume** - `--resume <uuid>` continues the session. Arco's `wf.primarySessionId` carries the active UUID.
- **Terminal interop** - `claude --resume <uuid>` from any terminal continues the same session, and Arco picks up the new entries via the JSONL watcher (context robustness).

### Auth

Subscription-based via Anthropic. `claude auth status --json` returns `{ loggedIn, email, subscriptionType, orgName, plan }`. `POST /api/auth-login?provider=claude` shells `claude auth login` (browser OAuth flow).

API-key fallback: if `ANTHROPIC_API_KEY` is set in the spawned process env, the CLI uses it; otherwise it falls back to subscription auth from `~/.claude/.credentials.json`.

### Capability detection

`claude --version` → version string. `capabilities.ts` parses this and the help output to detect supported efforts (low/medium/high/xhigh/max), available models, and tool flags. Re-probed every 4 hours.

### Quirks

- **API overload retry loop** - `overloaded_error` and `{"type":"error"}` envelopes from the CLI are caught, surfaced as `system_notice`, and retried with 15s/30s/60s backoff up to 3 attempts. Same session id, so retries are idempotent. Implemented in the result path inside `claude.ts`.
- **Throttle detection** - stderr regexes catch "usage limit reached", "try again at HH:MM", "resets at <ISO>". Translated to `quota.markThrottled('claude', errorText, resetsAt)`.
- **Output cap** - accumulated text is capped at `MAX_WORKER_OUTPUT_BYTES = 50 MB` (override via `ARCO_MAX_WORKER_OUTPUT_BYTES` env). Beyond that, Arco emits a truncation notice and forces the worker to settle. The 32 GB tree-RSS guard handles actual memory runaways; the text cap is the secondary safety net for "model went berserk printing forever."
- **Attachments** - fitted images use stream-json `content` blocks. Documents and notebooks provide decoded text, while other binaries provide a note. Agent labels identify the source path alongside its decoded content; Chat labels use the attachment name.
- **Concurrent-writer guard** - the JSONL watcher inspects new entries' `entrypoint` field. If a foreign (`!= 'sdk-cli'`) entrypoint appears, Arco shows a `[CONCURRENT NATIVE SESSION]` notice and refuses new turns with `[TURN BLOCKED]` until 60 seconds after the last foreign write (`FOREIGN_WRITE_BLOCK_MS`); closing the terminal clears it on its own. Handoff remains the clean escape.

### Ultracode (sticky, CLI-only)

A per-tab sticky mode (`WorkflowConfig.ultracode`, default off) that puts the tab in the same deep multi-agent mode as `ultracode` in the Claude CLI. The harness `WorkflowTool` and the `ultracode` keyword-trigger live **only inside the `claude` binary** (confirmed by disassembly: `WorkflowTool`, `workflowKeywordTriggerEnabled`, `WorkflowsDir`); Native's raw `@anthropic-ai/sdk` has no Workflow executor. So ultracode is a property of the **CLI transport** - Arco routes the turn through the real binary rather than reimplementing the fan-out.

- **Forcing.** `turnEngine` resolves `ultracode` from `wf.config` and, when on, forces `claudeTransport='cli'` **at turn time without overwriting** the stored `claudeTransport` - so the operator's base transport (e.g. `native`) is preserved and restores itself when ultracode is turned off. `claude.ts` then: prepends the `ultracode:` keyword to the prompt (`_launch`), forces `--effort xhigh`, and ensures `Workflow` survives any restricted `--tools` allowlist (`buildArgs`). Internally ultracode = `xhigh` + a separate `ultracode:true` flag; `--effort` itself only accepts `low|medium|high|xhigh|max`.
- **The two-result wrinkle (load-bearing).** An ultracode turn runs the WorkflowTool's subagent fleet in the **background**, so one `claude -p` process emits **two `result` events**: an early "workflow launched" ack, then the real synthesis when the fleet finishes (the process waits and exits 0 only after the last). The naive integration settles the turn on the first result (the `settled` flag in `WorkerManager.ts`, fed by `ClaudeWorker` emitting `result` per parser event) → the operator sees the ack as the answer and the synthesis is dropped. **Fix, gated on `config.ultracode`:** in `claude.ts`, `parser.on('result')` HOLDS each result (`_heldResult`) instead of emitting and surfaces a superseded prior as a progress `system_notice`; the `exit` handler FLUSHES the last held result as the canonical turn result. Normal (non-ultracode) turns are byte-identical. See [Gotchas: Provider / worker plumbing](GOTCHAS.md#provider--worker-plumbing).
- **Round-trip to Native is safe by construction.** Native replay skips all tool_use/tool_result events and rebuilds from clean USER/ASSISTANT text pairs, so flipping back to Native after an ultracode turn never tries to reconstruct the `Workflow` blocks - it sees only the final synthesis (which is a clean text turn).
- **Transparency / safety.** Ultracode runs unattended with full access (it needs AUTO - headless `-p` can't answer permission prompts) and spends heavily (a fleet per turn). The full Workflow script is captured in the `Workflow` tool_use (surfaced in the Activity tab); per-subagent detail lives in the harness workflow journal. The DEBAG review gate is Native-only and does **not** cover CLI ultracode turns. UI: CONFIG → TRANSPORT toggle, a `⚡ ULTRACODE` creation-form box, and an always-visible composer pill. Acceptance smoke: `npm run smoke:ultracode` (manual; spends real quota).

### Cluster mode

When a CLI tab is a cluster member (`clusterStore.getClusterIdForWorkflow(workflowId) !== undefined`), every `claude` spawn picks up four extra inputs:

1. **`--mcp-config <abs-path>`.** `mcpConfigWriter.writeFor(cwd, workflowId, clusterId, port)` writes a per-workflow `.arco/<wfid>/mcp-config.json` containing one `mcpServers.arco-cluster` entry. The CLI spawns a per-spawn stdio MCP child from that entry - one child per `claude` invocation, NOT per-cluster by design.
2. **Plan block** appended to `--append-system-prompt`. The cluster's shared plan (up to 32 KB, outlined when the transport budget requires it) rendered as `--- Shared cluster plan ---\n<body>`.
3. **Role block** appended after the plan. `Your role in this cluster: <role>` when this member's role hint is set in `clusterStore.memberRoles`.
4. **Peer-mailbox notice** prepended ahead of plan + role when mail is pending. It reports only the count and tells the worker to call `peer_read`; the mail is not drained at turn start, and `peer_message_received` is recorded when `peer_read` takes the messages (same path Native uses).

Order is **peer notice → plan → role → operator's existing appendSystemPrompt content** so the model reads urgent peer context first, reference plan second, framing role third (parity with Native's `buildSystemBlocks`). Combined `finalAppend` is soft-capped at 16 KB for the CLI path; the existing 64 KB tmpfile fallback (`--append-system-prompt-file`) handles overflow either way.

`mcp-config.json` shape (verified against Claude CLI 2.1.138 in the smoke environment):

```json
{
  "mcpServers": {
    "arco-cluster": {
      "command": "npx",
      "args": [
        "tsx",
        "<abs>/server/src/mcp/clusterMcpServer.ts",
        "<clusterId>",
        "<workflowId>",
        "<arcoPort>"
      ]
    }
  }
}
```

A compiled server selects the JavaScript MCP child; a source server uses `tsx` with the TypeScript child. Selection follows the running build rather than `NODE_ENV`.

**Why stdio, not SSE.** Anthropic's Claude CLI accepts both stdio and SSE MCP transports via `mcp-config.json`. Stdio is simpler (no port allocation, no auth, no lifecycle management beyond claude's own child-process supervision) and the per-spawn child is short-lived so the SSE benefits (one long-lived server) don't apply. The CLI handles all child-process lifecycle: spawn at claude start, kill at claude exit.

**Tool names on the wire.** Claude CLI surfaces all cluster tools namespaced `mcp__arco-cluster__<tool>` (Anthropic's convention is `mcp__<server-name>__<tool-name>`) - the 3 peer-messaging tools (`peer_list` / `peer_send` / `peer_read`), the 3 shared-plan tools (`cluster_plan_read` / `cluster_plan_tick` / `cluster_plan_write`), and 11 task-board tools (`cluster_task_*`) that are filtered out when no board is attached. Function signatures match Native's bare `peer_list` / `peer_send` / `peer_read` / ... so the model treats them identically regardless of transport.

**MCP child lifecycle.** The child reads stdin (MCP wire), writes stdout (MCP wire), and writes stderr (logging). Each tool call → one `fetch` against `http://127.0.0.1:<arcoPort>/api/clusters/<clusterId>/peer/<op>` → translated back to the MCP result shape. Policy rejections from the REST surface (`unknown_peer`, `budget_exhausted`, `content_too_large`) become `isError: true` MCP results so the model sees a tool error rather than a silent success. The child has no persistent state - it dies cleanly when claude exits.

**`mcp-config.json` cleanup.** When a workflow leaves a cluster (`handleClusterDelete` / `handleClusterMemberRemove`), the server best-effort `rm`s the file via `mcpConfigWriter.cleanupFor`. The next CLI spawn on a member with no clusterId would otherwise still see the stale config and try to launch an MCP child for a cluster that no longer exists - the child would 404 on every tool call (the REST surface checks the cluster exists before dispatching to `clusterPeerOps`), but the operator-visible churn is wasted work.

### Registry MCP

Beyond the built-in `arco-cluster` + `codebase-memory` entries, CLI Claude also gets the operator-curated **MCP registry** servers a tab has enabled. They are merged into the same `.arco/<wfid>/mcp-config.json` (via `McpConfigOptions.registryServers`, namespaced `reg-<id8>` so they can't collide with the built-ins). The **dangerous-tool denylist is ENFORCED here**: dangerous-and-unticked tools of enabled servers are appended as `--disallowedTools "mcp__<key>__<tool>,..."`. `--disallowedTools` combines with `--dangerously-skip-permissions`: the named tool is removed from the available set, while non-listed tools of the same server remain available. The operator's per-tab `disabledTools` (DD11b) ride the same `--disallowedTools` flag - a disabled tool the operator never probed (so it's not in the cached tool list) is still added by name so it can't slip through. Full model + storage + protocol detail: `docs/MCP_REGISTRY.md`.

### Native transport

**Steering during server tools.** A response can mix a local `tool_use` with server calls such as web search or web fetch. With `stop_reason: tool_use`, server calls may have no result until a later assistant response. The continuation must contain only the local `tool_result` blocks while those calls remain pending. Arco pairs server calls and results by ID across the active turn, keeps steering queued and defers in-turn compaction until every call is answered. Each held message adds one conversation notice, such as `Message held until web search finishes.` The existing queue still shows it as queued. It is delivered at the next safe local-tool boundary, or as the next turn if the current turn finishes first. No evidence or thinking is stripped to make that delivery possible; actual-abort recovery is unchanged.

`server/src/providers/claude-native/` - long-lived per-workflow worker that talks directly to Anthropic's Messages API via `@anthropic-ai/sdk@^0.91.1` (Pi-pinned). The agent loop runs in Arco's process so the mid-turn steer hook fires between tool-result append and the next API round-trip.

**File layout.** `worker.ts` holds the `ClaudeNativeWorker` class and the turn/stream/error loop. It is longer than 2,000 lines. The stateless leaf helpers live in siblings and are re-exported from `worker.ts` so existing `from './worker.js'` import paths still resolve:
- `modelParams.ts` - token ceilings (`adaptiveMaxTokensForModel`, `chooseMaxTokens`), thinking/effort params (`buildThinkingParams`, `shouldSendInterleavedThinkingBeta`), context-window lookup (`lookupCtx`).
- `contentBlocks.ts` - content-block types (`AnyContentBlock`, `ToolUseBlock`, `MessageParam`, ...), image/user-message assembly (`buildUserMessageContent`), server-tool defs (`CLAUDE_CODE_SERVER_TOOLS`), context-management edits (`buildContextManagementEditsForRequest`), the tool-loop predicate (`shouldContinueNativeToolLoop`), and the trailing-thinking stripper (`stripTrailingThinkingFromContent`).
- `workerHelpers.ts` - `replayMessagesFromEvents`, `mergeUsage`, `truncateOutput`, `planParserAdvisories`, `sleepWithSignal`.
These moves are pure (no behavior change); `workerParity.test.ts` / `stripTrailingThinking.test.ts` still import the same names from `worker.js`.

#### Auth

OAuth subscription flow adapted from `earendil-works/pi`:

- `CLIENT_ID = 9d1c250a-e61b-44d9-88ed-5944d1962f5e` (stored as base64 + `atob` at module load - minor protection against repo scrapes; not a security boundary).
- OAuth state and the PKCE verifier are independent random values. The authorization URL carries state and the S256 challenge; the callback carries code and state; the verifier stays server-side until the token exchange. Callback `127.0.0.1:53692/callback` (overridable via `ARCO_OAUTH_CALLBACK_HOST`). On `EADDRINUSE` we fall back to manual-paste mode automatically.
- Default tokens use `~/.arco/auth.json` under `claude.native`. Additional Native accounts use `provider-accounts/claude-<id>/auth.json` under the Arco data folder. Each store uses mode 0600, parent mode 0700, atomic writes and a separate lock for refresh. Model requests run after release of the lock.
- Refresh runs 30s ahead of expiry. On `400 invalid_grant`, the loop emits `[AUTH:claude]` system_notice and fails the turn; after three consecutive auth failures within the workflow the notice escalates and auto-retry stops until the operator re-logs in.
- Re-login goes through `POST /api/auth/claude-native/login` (returns the authorize URL + a `manualFallback` flag); the callback is captured by the local server or accepted via `POST /api/auth/claude-native/callback` (`{ url }` body) for headless / port-blocked operators.

Saved Native login tokens use `https://api.anthropic.com` for both workflow requests and the Native evaluator. An inherited `ANTHROPIC_BASE_URL` alone cannot redirect them. An explicit `claudeNative.baseUrl` in the global settings file selects a custom endpoint; project settings cannot select that destination. The next turn or evaluation reads the setting, and an existing worker rebuilds its SDK client when the endpoint changes. Remove the setting to restore the provider default.

Saved-login worker and evaluator clients explicitly disable SDK API-key inheritance. Their requests carry the saved OAuth Authorization header without an unrelated environment X-Api-Key header. API-key-only SDK clients keep their environment key and endpoint.

A configured custom endpoint receives the saved Native login token. Configure only a trusted destination. This setting does not add API-key-only Native sign-in or change the SDK's environment endpoint behavior for API-key-only callers.

#### Headers (wire fingerprint)

| Header | Value | Notes |
|---|---|---|
| `anthropic-beta` | `claude-code-20250219,oauth-2025-04-20` | `+,interleaved-thinking-2025-05-14` is appended only for non-adaptive Anthropic thinking paths by default. Current Pi skips it for adaptive-thinking models because those models have interleaving built in. CONFIG has a Native-only debug override (`claudeNativeForceInterleavedThinkingBeta`) to force it for A/B testing. |
| `user-agent` | `claude-cli/2.1.319` | Pinned in `wireFingerprint.ts`, **not** tracked from `claude --version`. Anthropic gates new models on it (Fable 5.2 requires 2.1.290 or newer). Bump only on an observed rejection. |
| `x-app` | `cli` | Constant. |
| `anthropic-dangerous-direct-browser-access` | `true` | Current Pi sends it on the SDK `authToken` path; Arco mirrors that wire fingerprint. |

Fable 5.2 and Mythos 5.2 use a 1M context window and five effort levels: low, medium, high, xhigh and max. Native keeps their thinking and request prefix intact. A date suffix on bare Fable 5 or Mythos 5 keeps the original model behavior. Switching a tab from 5.2 to another model drops its earlier reasoning; the request still works.

Short utility jobs (including BRIEF, CATCH ME UP, TIDY and Smart AUTO-PICKUP) and text compaction summaries use low effort on Fable/Mythos 5.2 and later 5.x point releases. Their response caps reserve another 8,192 tokens for reasoning. Utility answers keep the original visible-size limit. Compaction input splitting reserves this extra output space too. Normal worker turns keep the selected effort and 128K response cap.

Adaptive-thinking `max_tokens` follows current Pi model metadata: Fable/Mythos 5, Opus 5 / 5.5, Opus 4.6/4.7/4.8, Sonnet 5, and the `opus`/`opus[1m]` family aliases use 128K output; Sonnet 4.6 uses 64K. Effort still rides through `output_config.effort`; the cap is headroom, not a request to spend it. Capability decisions (thinking params, max_tokens, ctx window, catalog ctx-management gating) key on `capModel()` - the concrete id Anthropic echoed for an alias tab (persisted as `meta.resolvedModelId`, announced via the `model_resolved` event). The request `model:` field is **always a concrete id**: the Messages API does not resolve family aliases (`model: "opus"` → `not_found_error: model: opus` - only the Claude Code CLI resolves them, client-side), so `requestModel()` maps an alias through `resolveClaudeAliasFromCatalog()` to the newest in-family catalog id before dispatch. The tab's configured model stays the alias, so auto-tracking lives in the resolution rather than on the wire. A turn ending `stop_reason: 'refusal'` (HTTP 200) surfaces as a `system_notice` + durable `primary_refusal` event instead of a blank turn. See [Gotchas: Claude Native transport](GOTCHAS.md#claude-native-transport) for both invariants.

The first system block is hardcoded to `"You are Claude Code, Anthropic's official CLI for Claude."` and marked `cache_control: { type: 'ephemeral', ttl: '1h' }` so all Native tabs on a machine share the cached prefix. The appendSystemPrompt block (rendered transcript / skills / CLAUDE.md) carries the standard ephemeral marker.

**Turn-discipline block.** A standing, cache-stable block sits in `buildSystemBlocks` after the env note and *before* the operator's appendSystemPrompt/systemPrompt (so operator instructions still win): the operator is not watching and cannot answer mid-turn; keep working until the request is complete or genuinely blocked; never end a turn on a status update / plan / promise of future work; and if a delegated `Task` child fails or returns nonsense, say so explicitly and adapt rather than silently working around it. The real Claude Code CLI ships this doctrine; Native's forced-first block is only the one-line identity, so without it adaptive models checkpoint mid-task ("Continuing now." → `end_turn` → idle).

#### Thinking visibility (adaptive-thinking display)

Per-tab `WorkflowConfig.claudeNativeThinkingDisplay` (`'omitted'` default | `'summarized'` | `'updates'`, Native-only). `buildThinkingParams(model, effort, display)` stamps `thinking: { type: 'adaptive', display }` on adaptive-thinking models. `omitted` is Claude-Code parity, but a multi-minute Opus/Fable adaptive think then streams only `ping` events - nothing bumps `lastPrimaryEventAt`, so the client's 30s stuck banner fires on a healthy worker (even while the provider is working). The CONFIG-tab **THINKING VISIBILITY** picker flips to `summarized`, streaming thinking deltas into the Activity tab (which also refresh the stuck clock). The round-trip stderr label reads `adaptive(effort,display)`. Primitives leave it unset ⇒ `omitted`; **Task children inherit** the parent's value.

**Thinking display is not retention.** `updates` requests short progress notes on
supported models (Fable 5 / 5.1 / 5.2, Mythos 5.1 / 5.2, Opus 5.5) but cannot guarantee them:
a request can return none. On Opus 5.5 the notes Opus 5
returned as `text` arrive as thinking blocks, so `omitted` hides them - prefer
`summarized` there. Binding-enforcing Fable/Mythos 5.2 / 5.1 and Opus 5.5 keep thinking
and an append-only prefix regardless of display mode. See `FABLE_51_APPEND_ONLY_PLAN.md`.

#### Tool surface (7a)

Read / Write / Edit / Bash / Grep / Glob / KillShell / TodoWrite. Path validation reuses `resolveWithinCwd`. Per-tool output cap 64 KB; Read gets 256 KB (looser than Ollama's 32 KB - Claude windows are larger). Edit refuses if the target file wasn't Read in this turn (Claude Code parity). Bash registers each spawned shell against the worker's per-turn shell map so KillShell + cancel can target it; `run_in_background:true` returns a `shellId` immediately. Closing or handing off the tab ends background shells still running (SIGTERM, then SIGKILL after 2 s; `taskkill` on Windows), and the worker waits for their shell processes. If a background process keeps output open after the shell exits, the result warns that it was left running.

CLI version and help probes stop after five seconds and cap output at 2 MB. Unanswered Codex app-server RPC requests expire after 30 seconds; interrupt and compaction deadlines also cover the initial acknowledgement.

**Edit apply.** `replace_all` selects non-overlapping matches from left to right, including when whitespace normalization is needed; unmatched lines remain unchanged. When the exact `old_string` match fails, `Edit` (`editApply.ts`) falls through an ordered set of fuzzy strategies - `escape-drift` → `trailing-ws` → `indent` - each of which must resolve to exactly one location unless `replace_all`; an ambiguous fuzzy match is refused with a `closestLinesHint` rather than guessed. **Bash output** is bounded-tail: the model sees the last ~64 KB of combined chronological stdout+stderr through one accumulator, while the COMPLETE output spills to a per-run tempfile so a noisy command can't evict context. **File mutations** are serialized through a module-level per-realpath queue (`file-mutation-queue.ts`, keyed by `realpath` so symlink aliases share one queue) - this closes the silent edit-loss window when two Native workers on one cwd (e.g. cluster members) write the same file; a write that actually had to wait emits `file_mutation_queued`.

Native also advertises Anthropic server-side `web_search_20260209` and `web_fetch_20260309` tools as `web_search` / `web_fetch`, plus `code_execution_20260120` so Anthropic's 2026 server-tool dynamic filtering path is available. These are not Arco-local tools: Anthropic executes them server-side and returns `server_tool_use` plus `web_search_tool_result` / `web_fetch_tool_result` content blocks. The Native worker surfaces the invocation in activity, but never routes it through `executeNativeTool()`. After the final answer, eligible Native histories are pruned of completed server-tool evidence and citation metadata; retained thinking is kept. The latest assistant message and its matching calls stay intact, and binding-enforcing models skip this prune.

**Per-turn web budget (`max_uses`).** Each turn `buildClaudeServerTools()` (`contentBlocks.ts`) stamps a `max_uses` on the `web_search` / `web_fetch` defs - an **Arco-set per-turn ceiling, not an Anthropic account limit**. When a turn exhausts it the model reports web access ran out; it resets next turn. The default is `DEFAULT_WEB_TOOL_MAX_USES = 15`; operators raise/lower it per-tab via CONFIG → **WEB LOOKUPS / TURN** (`WorkflowConfig.webSearchMaxUses`, clamped server-side to `[1, 50]`, persisted in `meta.json`). Deep Research overrides the same field per-spawn with the run's `maxRounds`. CLI transport ignores all this - it routes web tooling through the `claude` binary, which budgets itself.

`LS` is intentionally absent - Glob covers it (Pi parity). Skipped in v1: `NotebookEdit`, the Skill tool, plugins, Claude-Code's agents system. Operators who need any of these stay on CLI transport for those tabs. (Registry **MCP servers** are now supported in-process - see "Registry MCP tools" below.)

#### Tool posture (4.1)

A per-tab posture pill scopes the *exposed* toolset without changing what any tool does. Four postures (`toolPosture.ts`, the single source of truth): `full` (default - no filtering; the tool array stays byte-identical for the prefix cache), `coding`, `chat`, `review`. Each non-`full` posture keeps a curated CORE set and scrubs the rest; dynamic opt-in tools (`mcp__*` / `peer_*` / `ctx_*`) are NEVER stripped by a posture - the operator added them explicitly. Set via `set_tool_posture` (client→server), acked with `tool_posture_set`. **Session-local**: the server sets `WorkflowState.toolPosture` (never `meta.json`) and logs the change to `events.jsonl` for transcript review, so it does not survive a server restart. Takes effect on the next turn; flipping posture re-breaks the prefix cache once, then re-warms. Native-only.

#### Registry MCP tools

The Native worker is a first-class MCP host for the operator's enabled-and-allowed registry servers (`docs/MCP_REGISTRY.md`). It opens a long-lived `McpSession` (`server/src/mcp/client.ts connectServer`) per allowed server, keyed by `reg-<id8>`, reconciled at the top of every `runTurn` (`reconcileMcpSessions` - open newly-allowed, close newly-removed; sessions persist across turns). Each session's tools are appended to `buildToolDefs()` as `mcp__<key>__<tool>` defs via `registryTools.ts registryToolDefs`, which is the **authoritative denylist gate**: a dangerous-and-unticked tool is **omitted entirely** (the model never sees it - no runtime reject). `dispatchTool` routes `mcp__reg-...` calls to the matching session's `callTool`; a missing/closed/errored session returns a clean `[error] ...` and never throws into the turn loop. **MCP sessions are force-closed on `dispose()`** (tab close + after `handoff_complete`) - a leaked stdio child would otherwise outlive the worker (load-bearing; `docs/GOTCHAS.md`). `cancel()` deliberately does not touch sessions (they survive an operator CANCEL by design). A server's `inputSchema` with a top-level `oneOf`/`allOf`/`anyOf` (Anthropic 400s on those) is defensively flattened before the def is emitted.

**Env allowlist.** Each spawned MCP child's environment is built by `buildSafeEnv` (`server/src/mcp/client.ts`) - only a small allowlisted base (plus the `LC_*` / `XDG_*` families) and the server's declared `def.env` survive; the Arco host's full environment (Claude OAuth token, GitHub PAT, provider API keys) is NEVER inherited. **Per-server tool disable-list (DD11b).** A tab's per-server `disabledTools` (bare tool names) is honored at def-build time - `registryToolDefs` omits a disabled tool entirely, so the Native model never sees it (the in-process parity of the CLI `--disallowedTools` path).

#### Post-write LSP diagnostics (C3)

After a successful `Write`/`Edit`, the tool calls a **fire-and-forget** `ctx.onFileWritten?.(abs)` hook (wrapped in `try/catch` - a diagnostics failure must NEVER break the write; the write path is P0). The worker wires it to the `lspManager` subsystem (`server/src/lsp/`), which lazy-spawns the project's language server (`typescript-language-server` / `pyright` / `gopls` / `rust-analyzer`, whichever is on PATH), opens the changed file, and forwards the server's `publishDiagnostics` to the client as a workflow-scoped `diagnostics {file, items[]}` message (rendered as a count badge + list on the Activity tab). Absent server ⇒ silent no-op (operator installs the LSP server themselves - bring-your-own-upstream). Lifecycle mirrors `llamacppManager` (one server per `(cwd, languageId)`, dedup, idle-reap, shutdown-kill). **Full detail: `docs/LSP.md`.**

**WebFetch / WebSearch - server-side.** Native authenticates as Claude Code and advertises Anthropic's server-side web tools. Anthropic executes those calls. The separate `read_url` companion uses Arco's public URL reader for file links.

#### Tool surface (7b - Arco-integrated)

| Tool | Behavior | Edge cases |
|---|---|---|
| `EnterPlanMode` | In a standalone workflow, records the plan body to a real plan file under `.arco/plans/` (title = first non-empty line, fallback "Native plan"), attaches it to the workflow (the PLAN tab renders it via the existing plan-attach pipeline), broadcasts `plan_set { workflowId, plan, source: 'native-tool', planId }`, and sets `worker.planMode = true`. While plan mode is active, `Write` and `Edit` short-circuit with `[error] write tools disabled until ExitPlanMode`. The plan body is dry-run through the same `parsePlan` invariants ([Gotchas: Plan-review parsing invariants](GOTCHAS.md#plan-review-parsing-invariants)) and any advisories return as part of the tool result so the model can correct on the next turn - never rejected. A second `EnterPlanMode` while already in plan mode replaces the body. For a cluster member, the draft is offered for review and does not attach without operator action. |
| `ExitPlanMode` | Clears `worker.planMode`. Broadcasts `plan_exited { workflowId, summary? }`. The plan stays attached to the workflow. |
| `AskUserQuestion` | Emits a `system_notice` with `[ASK:claude-native:<questionId>] <question>` (and `[ASK_OPTIONS:opt1 \| opt2]` line when `options` is set). The `AskUserQuestionNotice` component detects the sentinel and renders an inline reply form (text input or option chips). The operator's reply rides the `ask_user_question_reply` WS message; the worker resolves the awaiting Promise and the agent loop continues. **One open question per worker** - a second call while one is pending returns `[error] another question is awaiting response`. **No timeout** - the question stays open until answered or the turn is cancelled. Cancel rejects the awaiting Promise cleanly. |
| `Task` | Mints a child workflow (viewable in a tab on request), seeds with `prompt`, runs one primary turn, and returns the child's final assistant text as the tool result. Transport, output style, and thinking-visibility inherited (Native parent → Native child). The child config **unconditionally** pins `claudeTransport: 'native'` - the Task tool only exists on Native, and the old `=== 'native'` gate missed tabs riding the settings cascade, dropping their children onto the per-turn CLI where they failed closed with `Not logged in`. H30 also fixed a prior drop where the child ignored the parent's output-style pick. The tool description carries the **self-report doctrine** - the child is instructed to END with a concise, verifiable report (what it changed, what it ran to verify, what's left uncertain) so the parent can trust the result without re-deriving it. **Depth-1 only** - the child carries `claudeNativeTaskDisabled` so its tool registry drops `Task`; a recursive call returns `[error] Task is depth-capped at 1`. Cancel of the parent cascades into `childManager.killAll` and rejects the awaiting Promise with an AbortError-style result. SubagentStop hook fires from the worker on settle (success or error). |
| `TaskOutput` | Reads the in-flight or final accumulated text of a Task-spawned child. Result is prefixed with `[in-flight]` or `[settled]` so the model can decide whether to keep waiting. Output is tail-capped at 64 KB. **Only the spawning parent can read its children** - the `tasksByTaskId` map is per-worker; cross-tab `TaskOutput` requests return `[error] no such task`. The map entry is dropped on parent dispose. |

Plan-mode write gating applies to `Write`, `Edit`, and - via **DD11a** - registry MCP tools: while `planMode` is on, `registryToolDefs(..., planMode: true)` OMITS every non-read-only MCP tool from the toolset entirely, so the model can't mutate state through an MCP server during a plan turn (closing the gap where a model could route a write around the local write-tool short-circuit). **`Bash` is not gated** - detecting write-intent in arbitrary shell commands generically isn't worth the false-positive cost; operators relying on plan mode as a hard write barrier should rely on the surrounding sandbox / CI contract instead.

The new WS messages are minimal: `plan_set`, `plan_exited`, and `ask_user_question_reply` (the AskUserQuestion reply path; client → server). `plan_attached` is reused from the existing PLAN-tab pipeline so the body renders without a new endpoint.

#### Cluster peer tools (in-process)

When the Native worker is a cluster member (`config.clusterId` set), `getPeerToolDefinitions()` (`server/src/providers/claude-native/peerTools.ts`) registers up to 17 additional tool descriptors directly into the in-process `tools[]` array - no MCP child, no `--mcp-config` - the 11 `cluster_task_*` board tools are filtered out unless a task board is attached (`ctx.taskBoardAttached`):

- `peer_list` - return roster of cluster peers with displayName + role.
- `peer_send` - `{to, content}` (≤16 KB; the configurable guard defaults to Warn only at 15 sends per sender per turn). The message waits in the recipient's mailbox; the recipient's next turn starts with a notice of the pending count and the recipient reads it with `peer_read` (or, with operator-armed AUTO-PICKUP on, a turn starts on the idle recipient).
- `peer_read` - drain own mailbox; this is the only way mail is delivered, and `peer_message_received` is recorded at the call.
- `cluster_plan_read` - return the full canonical shared-plan body (`{title, body, updatedAt, byteLength}`). Read-only pull channel: the per-turn injected copy may be a truncated outline for oversize plans.
- `cluster_plan_tick` - flip a single `[ ]` ↔ `[x]` checkbox in the shared cluster plan by `taskText` substring or `lineIndex`. Returns before/after state.
- `cluster_plan_write` - write the shared cluster plan body (≤32 KB markdown). Convention: only the cluster director calls this. Model-driven writes are additive once a plan exists: the server rejects writes that remove existing checkbox tasks or change their `[ ]` / `[x]` status. Use `cluster_plan_tick` for status changes; destructive replace/clear remains operator-only through the PLAN tab.

Plus 11 board-gated `cluster_task_*` task-board tools (list / show / create / claim / update / heartbeat / link / unlink / comment / block / complete) when a board is attached.

**Restricted cluster members.** A BLIND member keeps its project cwd but the
turn engine withholds the normal cluster plan/board/roster/role/focus/
efficiency/progress context and registers only `peer_send` / `peer_read` from
the cluster surface. llama.cpp and LM Studio advertise only those cluster tools to BLIND members. ISOLATED uses a private workspace with Claude Native, or a checked Linux sandbox with Claude CLI, Codex or Cursor. The
worker cwd becomes
`~/.arco/clusters/<clusterId>/isolates/<wfid>/workspace`; Native omits shell tools and CLI providers keep a sandboxed shell. Task, project prompt/resource discovery, attachments, hooks, skills,
knowledge/goal/codebase memory, and registry MCPs are omitted. The worker can
export bounded scratch files only through `peer_send artifact_paths`, which
copies them across the boundary on mailbox drain. Because a previously
informed session cannot be made blind retroactively, entering ISOLATED always
creates a fresh or replacement workflow and rejects history/task transfer.

CLI Claude and both Codex transports get the same peer surface via a stdio MCP child (`server/src/mcp/clusterMcpServer.ts`); Cursor and Antigravity CLI get it via an in-process loopback StreamableHTTP MCP server (`server/src/mcp/clusterMcpLoopback.ts`, ACP honors http/sse only) - see [Cluster mode](#cluster-mode) below and the [Cursor](#cursor) section. Wire-name parity: Native sees bare `peer_list`/`peer_send`/`peer_read`/etc.; CLI Claude sees the MCP-namespaced `mcp__arco-cluster__peer_list` shape. Function signatures match so the model treats them identically.

#### Hooks

`.claude/settings.json` discovery walks up from `cfg.cwd` collecting project hooks; user hooks at `~/.claude/settings.json` are read last. Project precedence per Claude Code's documented behavior. Cached on the worker; refreshed on `ensureStarted` (re-edits picked up by closing/reopening the tab).

**Project-trust gate.** Project-local agent surfaces that the worker would otherwise honor - the repo's `CLAUDE.md` (`claudeMdDiscovery.ts`), its `.claude/skills`, and its `.claude/settings.json` hooks - are suppressed until the operator vouches for the repo. `projectTrust.ts` resolves an effective trust for the cwd from a USER/GLOBAL-scope `~/.arco/trust.json` (deepest recorded ancestor wins) in a two-pass bootstrap, so a cloned repo can't self-grant trust by shipping its own trust file. Decision values are `always` / `never` (`ask` until the operator chooses); the gate logs its decision plus the suppressed-resource summary, and a recorded decision is one reversible line in `trust.json`. This closes the cloned-repo prompt-injection vector.

Native runs command hooks as Claude Code's public hooks reference describes (`fireHooks()` and `evaluateHooks()` in `hooks.ts`). The events it fires:

| Event | When | Exit 2, or a blocking JSON decision |
|---|---|---|
| `UserPromptSubmit` | At the top of `runTurn`, before the first request. Matcher ignored. | Rejects the prompt: no request is made, the operator sees the reason and the original prompt (`suppressOriginalPrompt` leaves it out). `additionalContext` and plain-text stdout ride with the prompt. |
| `PreToolUse` | Before each tool call, matched against the tool name. | Refuses the call; the model gets `PreToolUse:<tool> hook error: [<command>]: <reason>`. `permissionDecision` `deny` refuses with its reason, `ask` parks the call on the approval card (category `hook-ask`), `allow` skips no Arco check, `defer` is ignored (non-interactive mode only). `updatedInput` replaces the whole input. `additionalContext` rides with the result. |
| `PostToolUse` | After a tool that succeeded. | The tool already ran: exit 2 stderr and the `reason` of `decision: "block"` are added next to the result. `updatedToolOutput` (a string, or `{ stdout, stderr }` for the shell tool) replaces what the model sees. `additionalContext` follows the result. |
| `PostToolUseFailure` | After a tool that failed (`error` holds its text). | As PostToolUse. |
| `Stop` | When the model finished responding (not after a cancel, truncation or refusal). Matcher ignored. | Keeps the model working: the reason (or `additionalContext`) becomes its next instruction. `stop_hook_active` is true on the continuation; after `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` (default 8) continuations in a row, counted from the last tool call, the turn ends. |
| `SubagentStop` | Instead of Stop on a Task child's first turn, matched against the agent type the parent asked for (`subagent_type`, default `general-purpose`). Input adds `agent_id`, `agent_type` and `agent_transcript_path`. | As Stop, for the child. |
| `PreCompact` | Before COMPACT, FOLD and SERVER FOLD, matched against `manual` (a button) or `auto` (auto-compaction, including a compaction inside a long turn, or auto-fold). Input: `trigger`, `custom_instructions` (null). | Skips the compaction; the notice gives the reason. `systemMessage` and `continue` are discarded. Not fired for the API's own server-side compaction, which happens inside a request. |
| `Notification` | `permission_prompt` when an approval card (review gate or hook `ask`) has waited 6 s; `idle_prompt` 60 s after a turn finished with no new message since (not after a cancel, not for a Task child). Matched against the type. Input: `message`, `title`, `notification_type`. | Cannot block. Runs in the background; exit code, stdout and stderr are ignored. |

Reading a hook's result, as in the reference: exit 0 applies the JSON object on stdout (plain text is success, and context on UserPromptSubmit); exit 2 is a blocking error where the event can block, with stderr as the reason unless the JSON makes a blocking decision with its own; any other exit is a non-blocking error the operator sees as a `[HOOKS] <event>:<tool> hook error` notice with the first line of stderr, unless stdout is a valid JSON object, whose fields then decide. `continue: false` stops processing (the call is refused and the turn ends after the round; on Stop it lets the turn end), with `stopReason` shown to the operator. `systemMessage` is shown to the operator. Matching handlers run in parallel; an identical handler defined in more than one settings file runs once. Matchers: `*`, empty or none match everything; letters, digits, `_`, `-`, spaces, `,` and `|` only is an exact name or list of names; anything else is an unanchored regular expression.

`onFailure`: a failure (cannot start, exit other than 0 or 2, timeout, invalid JSON) lets the action go ahead unless `onFailure` is `"block"`, which then does what exit 2 does (no effect on Stop and SubagentStop). On Windows without Git Bash, a shell-form PreToolUse hook with `onFailure` unset also blocks on failure, as in Claude Code. `async: true` starts the hook in the background with no timeout; its `additionalContext` and `systemMessage` reach the model with the next request. `asyncRewake: true` also runs in the background (with its timeout); exit 2 wakes the model with its stderr (or stdout): during a turn with the next request, on an idle tab as a queued follow-up that starts a turn. Closing the tab or handing it off ends every background hook still running, with its child processes, and the worker waits until they have ended.

Hook input carries Claude Code's common fields plus Arco's `workflow_id`: `session_id` (the workflow id), `transcript_path` (the tab's event log, `<project>/.arco/workflows/<id>/events.jsonl`, JSON lines in Arco's own format, written in the background so it can lag the current turn), `cwd`, `permission_mode`, `hook_event_name`, and `tool_use_id` on tool events. File paths in `tool_input` (`file_path`, `notebook_path`) are absolute. During a Task child's first turn every hook also gets `agent_id` (the child's workflow id) and `agent_type`, and `session_id` and `transcript_path` name the parent. Not sent: `prompt_id`, `scratchpad_dir`, `effort`. Plugin placeholders are only rewritten in PowerShell commands.

**`if`** (`hookIf.ts`): one permission rule per handler, as in Claude Code, read on tool events only; on any other event a handler with `if` never runs. `Bash(git *)` and `PowerShell(Remove-Item *)` check each subcommand (split on `&&`, `||`, `;`, `|`, `&` and newlines, plus the bodies of `$()`, backticks, subshells and loops; leading `VAR=value`, `timeout`, `nice`, `nohup` and similar wrappers and bare `xargs` are skipped; PowerShell aliases become the cmdlet and case is ignored). A pattern naming more than the program also matches a command holding `$()`, backticks or `$VAR`. `Edit(path)` covers Edit and Write, `Read(path)` covers Read, Grep and Glob, in gitignore syntax: `//` absolute, `~/` home, `/` the settings file's project (or `~/.claude` for user settings), else the project folder, with a bare name matching at any depth. Also `WebFetch(domain:host)`, `Agent(type)` or `Task(type)`, `mcp__server`, and `Tool(param:value)`. A command it cannot take apart (an unclosed quote, a here-document, a trailing operator) or a rule it cannot read runs the hook.

Command hooks follow Claude Code's exec form and shell form (`hookLaunch()` in `hooks.ts`):

- **Exec form** (`args` set): `command` is the program, resolved on `PATH`, started with `args` as its argument list and no shell, on every system. `${CLAUDE_PROJECT_DIR}` in `command` and in each argument is replaced by the project folder as plain text. On Windows `command` must be a real program such as `node.exe`; a `.cmd` or `.bat` file needs shell form. `shell` is ignored.
- **Shell form** (no `args`): the hook's `shell` field (`"bash"` or `"powershell"`) when set, else `commandShell()` (`server/src/commandShell.ts`): `/bin/sh -c` on Linux and macOS; Git Bash on Windows (`CLAUDE_CODE_GIT_BASH_PATH`, then the Git install of `git` on `PATH`, then the standard install folders; never the WSL `bash.exe` in the Windows system folder); PowerShell on Windows without Git Bash (`pwsh.exe`, then Windows PowerShell 5.1). PowerShell gets the command base64-encoded (`-EncodedCommand`, or a temporary `.ps1` when too long for a command line) with UTF-8 input and output, and `${CLAUDE_PROJECT_DIR}`, `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}` rewritten to `${env:NAME}`. `"shell": "powershell"` uses `pwsh` on Linux and macOS when it is installed.

A hook that runs in PowerShell only because Git Bash is missing carries `shellNotice`, and the worker emits it once as a `[HOOKS]` system notice (information). A hook that cannot start (no shell at all, the shell it asks for is missing, or a spawn error such as a missing program or working folder) carries `notRun`; unless that failure blocks (above), the action goes ahead and the worker emits one `[HOOKS]` notice per reason.

**The shell tool on Windows without Git Bash.** As in Claude Code, the model then gets a `PowerShell` tool instead of `Bash` (`shellToolName()`), so hooks matching `PowerShell` fire for it and `Bash` matchers do not. The other name is an unknown tool, refused before any hook. Every check keyed on Bash treats it the same (`isShellToolName()` in `shared/src/shellTool.ts`): the hardline floor (which also knows the PowerShell and cmd forms of its hazards), the review gate, tool postures, isolated members, the output filter, eviction, Fold and resume digests, the tool-call counter and the tool cards. The local-model Bash tool keeps its name.

Default hook timeout 600 s (30 s on UserPromptSubmit); per-hook `timeout` field overrides. Timed-out hooks get SIGTERM then SIGKILL after 2s grace; the output is discarded. On Windows `taskkill /T /F` ends the tree at once; with Git Bash the child also carries `ARCO_PROCESS_TREE` in its environment, and the kill first lists every MSYS process holding it through Git Bash's `/proc`, because a background job (`cmd &`) can lose its Windows parent and `/T` alone can miss it (`spawnShellChild()` and `signalChildTree()` in `server/src/workers/processKill.ts`, used by hooks, both Bash tools and sandbox shell scripts). Git Bash commands are passed in MSYS quoting on a verbatim command line, so backslashes (a JSON hook output with a Windows path) arrive unchanged. `CLAUDE_PROJECT_DIR=cfg.cwd` is set on the subprocess env; the per-event JSON payload is written to stdin. Inherited env minus any `ARCO_*` debug flags. Hook subprocesses register against the per-turn shell map so cancel + KillShell tear them down; background hooks end when the worker is disposed.

The Git Bash scan handles failed process entries separately. It keeps matching descendants found before and after the failed entry, and sends only Windows process IDs to taskkill. The scan records failed lookups by process ID and exit status. If the scan stops early, the last probes show which file was being read. Environment values are never logged.

Reading `updatedInput` is the load-bearing piece for using rtk (`rtk-ai/rtk`) on Native: drop rtk into `~/.claude/settings.json` once and Native + CLI both apply its tool_input rewrites; each rewrite emits a `hook_rewrote_input` event so transcript review can attribute it.

**Pre-tool-use guards.** `pretoolGuards.ts` runs after the PreToolUse hook fold and before `executeNativeTool`. Today: `checkConfigProtection` blocks `Edit`/`Write`/`MultiEdit` against lint/format/type-check config (`.eslintrc*`, `.prettierrc*`, `tsconfig.json`, `tsconfig.*.json`, `.editorconfig`, `.ruff.toml`, etc.) by basename match on the resolved absolute path. Returns a synthetic `[blocked by config-protection]` tool_result that nudges the model to fix the code instead of weakening the gate. Emits `tool_gate_triggered` with `gate: "config-protection"`. Default ON; per-tab CONFIG-tab toggle deferred.

Three more deterministic floors run in the same dispatcher pre-flight (all static rules, no model judgment; their order is the `PRE_TOOL_GUARDS` list in `claude-native/toolChecks.ts`): **H17 hardline-command floor** (`detectHardlineCommand` / `checkHardlineCommand`) refuses a Bash command that would restart or kill the Arco service (`systemctl ... arco...`) or `rm -rf` the repo / cwd / `$HOME` / `/` / `*` - returns `[blocked by hardline-command-floor]`. It's a coarse always-on floor, not a sandbox: nothing the model does from a turn needs to restart Arco or wipe the repo. **H47 sensitive-path write floor** (`gateSensitiveWrite`, `tools.ts`) gates a `Write` / `Edit` whose resolved path is a `.env*` file or sits under a `.git` / `.ssh` segment behind an explicit operator allow via the AskUserQuestion machinery - fail-closed (refused outright when no approval channel is wired). **H62 partial-read→full-write warning** (`checkPartialReadFullWrite`) flags a full-file `Write` to a file only partially `Read` this turn, so the model doesn't clobber the untouched tail.

**In-turn tool-loop guardrail.** `toolLoopGuard.ts` watches for the same `(tool, args)` repeating within one operator turn - the in-turn sibling of 3.1's cross-turn stuck-worker breaker. Default posture is warnings-only: a `tool_loop_warning` event + `system_notice`. The hard-stop (abort the loop) is opt-in via `ARCO_TOOL_LOOP_GUARD=stop`.

**Tool-result filtering.** `filterToolResult.ts` is a pure-TS staged pipeline applied to a single tool_result before it enters `messages[]`. Plugged into `dispatchTool` between `executeNativeToolResult` and the PostToolUse hook fold so operator-curated hook stderr / `additionalContext` stays unfiltered. Stages, all optional per pack:

1. `strip_ansi` - removes CSI / OSC / single-byte ESC sequences.
2. `replace[]` - `{ pattern: RegExp, replacement: string }[]` substitutions.
3. `skip[]` / `keep[]` - line-level drop (`keep` overrides `skip`).
4. `dedup` - collapses runs of ≥3 identical lines into `... (xN)`.
5. `parse` - optional structured parser (cargo-test, jest, pytest).
6. `head_cap` / `tail_cap` - byte caps with truncation marker.
7. `branch_on_exit` - flips a `head_cap` configuration to `tail_cap` when `exitCode !== 0` (errors land at the end of compiler / test output).

Per-pack configs live under `claude-native/filterConfigs/`. Conservative ship-day list (resolved by `resolveFilterPack(toolName, input, mode)`):

| File | Targets | Behavior |
|---|---|---|
| `bash-cargo-test.ts` | `cargo test` | green: drop `... ok` rows; red: every FAILED line + first 5 lines per `---- ... stdout ----` block |
| `bash-jest-vitest.ts` | `jest`, `vitest`, `npx jest`, `npx vitest` | green: drop `✓ / PASS` rows; red: keep `✗` markers + summary |
| `bash-pytest.ts` | `pytest`, `python -m pytest` | green: drop `PASSED`; red: preserve `FAILURES` section verbatim |
| `bash-git-status.ts` | `git status` | strip `(use "git ...")` hints + branch banner; dedup blank runs |
| `bash-find.ts` | `find` | head_cap 16 KB; tail_cap on non-zero exit |
| `bash-grep.ts` | `grep`, `rg`, `egrep`, `fgrep` | head_cap 16 KB; tail_cap on non-zero exit |
| `bash-ls.ts` | `ls`, `la`, `ll` | head_cap 8 KB |

Modes: `off` (default) → no pack runs. `conservative` → ship-day list above. `aggressive` → reserved for measured-and-promoted packs (npm install / cargo build / docker build / git push were named-deferred in DEVLOG until conservative defaults have a week of operator data).

When the filter actually shrinks output, the worker writes the pre-filter raw bytes to `<cwd>/.arco/workflows/<wfId>/artifacts/raw-tools/<turnId>-<toolUseId>.txt.gz` and stamps the workspace-relative path on the emitted `tool_filtered` event. Recovery is one `zcat` away - reversibility is required. The chat-side `FilteredChip` (`ToolCallPill`) renders `[filtered: 12.3 KB → 1.4 KB · cargo-test-drop-passing]` and copies the path to clipboard on click.

**Adding a new filter pack.** (1) Drop a file under `filterConfigs/` returning a `FilterPack`. (2) Wire its classifier into `filterConfigs/index.ts`'s `classifyBashCommand`. (3) Add a round-trip test to `filterToolResult.test.ts` (golden green input → expected line count drop; golden red input → asserted preserved markers). (4) Ship as `conservative` only after a week of operator data; promote to `aggressive` in a follow-up phase.

**Auto-compaction.** Provider uses Arco compaction near 90% for Claude Native and Ollama, reserving 10% headroom; Claude CLI and Codex retain their own behavior. Explicit per-worker and cluster policies win. Older Native `efficiencyAutoCompact` values migrate from conservative to On at 80%, aggressive to On at 70%, and off to Provider. Claude API compaction is an optional per-tab beta under ADVANCED, off for new tabs. When it is on, the Provider default does not start a second Native compaction.

**In-turn auto-compaction (Claude Native).** A single long turn (hundreds of tool calls) can fill the window before the turn ends, and the between-turn policy never gets a turn boundary. Arco runs the Native request loop itself, so the worker also checks after each tool round: when the round's measured prompt size (see "Context size from usage" below; never the summed usage of a round that ran web search, web fetch or code execution) is at least the threshold of the model's context window, it compacts before the next request and continues the same turn. A round whose size cannot be measured is skipped, never compacted. The threshold is the tab's or cluster's AUTO-COMPACTION threshold when one is set, 70% under Provider; Off means off; with Claude API compaction (beta) on, Arco does not compact in the turn. The check runs at a clean boundary: every `tool_use` of the round has its `tool_result` and no request is in flight. The history before that round is summarized with the same summarizer and projection as COMPACT (recent user and assistant text kept verbatim through `projectKeptTail`); the round itself is kept raw (the assistant message with its thinking and `tool_use` blocks, and the user message with every `tool_result`), after a user note saying the compaction was automatic and to continue the task. The request that started the turn is always kept word for word: its text and attachment references are placed before the automatic note unless a kept-tail message already carries that text; a request over `KEPT_REQUEST_MAX_BYTES` (128,000 UTF-8 bytes) is never cut, the in-turn compaction is deferred for that turn and one notice says why; `native_compacted` persists it as `keptRequest` and replay rebuilds the same user text from it. The kept tail alone does not guarantee this: in a long turn it holds tool rounds, and when the model wrote no text between tool calls a later steer or mail message collapses the opening request out of the tail. If the summary request would not fit the window, the prefix is summarized in parts, oldest first. Every part stays within its estimated input budget, including the carried summary and any leading context note; a single message larger than a part is cut into consecutive slices, so nothing is dropped. At most one in-turn compaction runs per threshold crossing: if the next request is still at or above the threshold, one notice says so and Arco does not compact again until a request falls below it. A failed summary leaves the history unchanged, posts a notice and the turn continues. CANCEL during the summary ends the turn the usual way with the history unchanged. Cancellation is latched for the whole compaction, including between summary parts and before a new summary request; later parts are not started. A later explicit compaction starts a fresh operation. A steer that arrives meanwhile is delivered after the compacted history. Events: `native_compacting` and `native_compacted` carry `trigger: 'auto-in-turn'`, `percent` and `thresholdPercent`; `native_compacted` also carries `inTurn`, the `continueNote` (replay rebuilds it so the rest of the turn pairs with it) and, when `count_tokens` answers, `promptTokensAfter` with `contextWindow`, which refresh CTX at once. Chat shows `Compacting automatically (context N%)` and then `Compacted, continuing`; there is no takeover and no COMPACTED: CONTINUE. The compaction counts for auto-handoff like any other.

**Request size check (Claude Native).** `fitNextRequest` in `worker.ts` runs before every request, on the pure rules in `requestFit.ts`. It measures what will be sent: the last accepted prompt size plus everything added since, or the whole request when there is no such figure. A deliberately high local estimate decides small requests; `count_tokens` is called only when that estimate passes 98% of the window. When the request does not fit:

- Older history is compacted with the in-turn compaction, only where the AUTO-COMPACTION policy has it on for the turn. Before the turn's first request the operator's message stays in place and everything before it is summarized. A compaction keeps fewer verbatim messages when the usual six would take more than a fifth of the window.
- The largest results of the unsent round are replaced with receipts, also with compaction off. A receipt says the call ran, not to repeat a call that changes something, and how to read the content in smaller parts. Every `tool_use` keeps its `tool_result` and no tool runs again. Text from tools other than Read is saved under `artifacts/raw-tools/` only when the agent has Read and can open that folder; otherwise nothing is saved and the receipt names no path. Chat has no Read tool, and Incognito never writes a raw tool artifact. A `tool_evicted` event records each one.
- The step that can free enough by itself goes first. The operator's text is never cut. If the request still does not fit it is not sent, and a notice explains COMPACT.

A request between 98% and 100% of the window is still sent when it cannot be made smaller, and so is one whose size could only be estimated because `count_tokens` failed. An estimate is not proof either way.

When the provider rejects a request as too long, the same steps run on its figures and the request is sent once more, at most once in a turn, only if it became smaller and the model had written nothing. A second rejection ends the turn with a notice.

**Web tools and the size check.** `web_search`, `web_fetch` and `code_execution` run at the provider. When the model calls one together with a local tool, the API returns before the web call runs, and runs it inside the next request, the one that carries the local result. Arco cannot see the size of that result before sending, so only the provider can enforce the limit there:

- `web_fetch` is sent with `max_content_tokens`: an eighth of the window, at most 100,000. The provider applies it approximately, to text only. A fetched PDF is not limited by it.
- After a rejection, `dropPendingServerCalls` takes the unanswered web calls out of the unsent round, keeps every local call with its result, and adds a receipt naming the URLs and queries. The request without them goes out once. Result blocks of those calls that streamed before the rejection do not count as model output.
- A paused reply (`pause_turn`) that ends with a fetched page is different: that page is in the next request, so it is counted, and replaced in place when it does not fit. A fetched PDF has no page count, so it always leads to a count, never to an assumption that it fits.
- When the provider's own loop overflows after the model has written something, nothing is resent. The notice asks for fewer or smaller sources, and the next message works because unanswered web calls are removed from the history. The check is skipped with Claude API compaction (beta), where the provider drops history itself.

**Context size from usage (Claude Native).** A response that ran server tools (web search, web fetch, code execution) is sampled several times inside one request, and its top-level `usage` fields are the sum over those passes: right for billing, wrong as a prompt size. Summing multiple passes can overstate the retained prompt size. `server/src/providers/claude-native/usageContext.ts` holds the rule every context decision uses: the last `message` entry of `usage.iterations` when the API sends it (its `input_tokens` plus cache read and cache creation); otherwise the top-level usage, but only for a round with no `server_tool_use` block or server tool result; otherwise no figure. The in-turn check measures an unmeasured round with `count_tokens` on the history as it stands and skips the decision when that fails. `count_tokens` leaves out the server-tool definitions (web search, web fetch, code execution: a few hundred tokens together, under 0.5% of any window), so the count sits marginally under the next request's size; the threshold is unaffected. The end-of-turn `lastPromptTokens` (which drives `context_usage`, `context_budget`, the between-turn auto-compaction and auto-handoff readings and the CTX meter) is `count_tokens` first and the single-pass usage second; a final round that ran server tools without `usage.iterations` and without a count reports no context figure for that turn rather than an inflated one. USAGE totals keep summing every pass; when `usage.iterations` lists a `compaction` pass, which the top-level fields leave out, the billed round is the sum over all entries. Displays follow the same rule: the CTX meter and the ACTIVITY session line show the measured context size or `-`, and Claude helper usage totals are not context readings; the worker context badge remains `-` until a separate measurement is available. Turn usage is never labelled as context. Anthropic's documentation states that `usage.iterations` is present when a compaction ran during the request; whether it is also sent for plain server-tool rounds is not documented, so the fallbacks above are the normal path and the console records which one measured a round.

Saved in-turn summaries also include the verbatim assistant narration of the retained round. The live worker keeps that round raw instead, so each representation retains the narration once. Rebuilt workers recover that text through the existing text-only replay; tool protocol blocks are not added to replay. The marker schema is unchanged.

**Auto-continue.** COMPACTION AUTO-CONTINUE applies only to automatic compactions between turns. The manual COMPACT button never sends a continue message; the composer offers COMPACTED: CONTINUE instead. An in-turn compaction needs no continue message, because the turn itself goes on.

**Output style.** A per-tab picker on the CONFIG tab, in the New workflow and cluster creator, and in the cluster member settings (ADD WORKERS, REPLACE). It is not offered for Antigravity. Three levels:

- `normal`: no addendum.
- `plain` (the default): full sentences with articles, short where possible (long ones are split, with no word limit), the answer first, one name per thing, no filler or hedging, and no repeating of earlier messages. The final reply of every turn is complete: what was done, what was checked and how, what was found with exact numbers, assumptions, risks, what is left with the next step, and anything that needs the operator.
- `terse`: full sentences with articles, at most about 20 words each, the answer first, no filler, hedging or recap, and one short line per tool phase with no chatter between routine calls.

Both addenda keep every negation (not, never, no, only, except), number and unit, keep code, commands, paths, identifiers and error text verbatim, and say that text which persists outside the chat (code, comments, commits, docs, plans, board tasks and comments, mail to other agents, skills, memory files) follows the project's conventions and is never compressed. Both also keep the operator's language (or the one asked for; quoted text never switches it), show a code change as the changed lines with one or two lines of context unless the whole file is asked for, new or mostly changed, and quote only the shortest decisive error line. During tool runs both ask for one short line per phase; Plain also asks for the reason when the approach changes. No saving is claimed: current models already answer concisely, so the levels are about readability.

`DEFAULT_OUTPUT_STYLE` (`shared/src/outputStyle.ts`) is the one default. A tab, member, preset or template with no saved style uses it; an explicit `normal` stays `normal`. A saved `lite` (before 0.1.5) reads as `plain` and `caveman` (before 2026-05-10) as `terse`, on every read path (`normalizeOutputStyle`). The default is stored as unset. `outputStyleAddendum(level)` (`server/src/providers/outputStyle.ts`) returns the fixed text; it is a constant, so the prompt prefix stays byte-identical from turn to turn. Switching takes effect on the next turn. OUTPUT STYLE is not offered for Antigravity CLI.

Where each provider puts it:

| Provider | Applied | How |
|---|---|---|
| Claude Native | yes | Last system block, after `appendSystemPrompt` and `systemPrompt`; a later change is an appended system message (append-only prefix). |
| Claude CLI | yes | End of `--append-system-prompt`, after the north star and the appended prompt. |
| Codex app-server | yes | End of the stable prompt prefix, before the `---` separator. |
| Codex exec | yes | End of the prompt prefix on stdin, before the `---` separator. |
| Cursor (ACP and print) | yes | End of the prompt prefix, after the north star, before the `---` separator. |
| Antigravity CLI | no | OUTPUT STYLE is not offered. |
| Ollama, llama.cpp | yes | End of the system message; `/no_think` stays first on low effort. |
| LM Studio, Strata, DeepSeek | yes | End of the system message (the shared OpenAI-compatible worker). |

**Adding a level** needs the operator's decision first. Its text keeps the negation, number, verbatim and persisted-text rules above.

**Output-style scope for primitives.** Review / Handoff seed / DOCS / GIT spawn paths force `outputStyle: 'normal'` regardless of the source tab's pick. Hard-coded at: `runReviewer.ts` (reviewer WorkerConfig), `exportContext.ts` (CLI handoff path, Native handoff path, fresh-summarizer path), `runResearch.ts`, `runCompare.ts` and `compareHandlers.ts`, `runDocEdit.ts`, `runMdTuneup.ts`, `recall/summarize.ts`, `knowledge/distill.ts`, `genesisHandlers.ts`, and `handleUserMessage` (overrides outputStyle when `UserMessage.primitive === 'docs' | 'git'`, set by the in-tab DOCS / GIT composer dialogs, and on the first turn of a plan review). DOCS / GIT new-tab spawn forces normal client-side via `spawnConfigFromRunAs`. Any other worker spawned without a level gets no addendum: only a tab's own turns resolve the default (`resolveTurnSettings`). Spawn-from-here and Task children DO inherit the tab's level - operator flips in the child tab if needed. `outputStyle.test.ts` checks the hard-coded sites.

#### Review safe-mode - edit-before-approve gate (DEBAG)

Native-only operator-armed review safe-mode gate. Per-tab `WorkflowConfig.reviewSafeMode` (`'off'` default; persists to `meta.json`). When armed, `dispatchTool` consults a STATIC sensitivity allowlist (`gateReview.ts evaluateGate`) BEFORE running each tool - categories `bash`, `git-destructive` (push / `reset --hard` / `clean -fd`), `write-outside-cwd`, `kill-shell`. A sensitive call is not executed: it parks as a `pendingGates` entry (durable in `<cwd>/.arco/workflows/<wfid>/gate-approvals.json` via `gateStore.ts`, rehydrated after a server restart) and emits `gate_required`. The operator resolves through `gate_reply` (approve, or edit-the-tool-input-then-approve) or `gate_revoke`; the server emits `gate_resolved`. "Approve all like this" emits `gate_standing` - a scoped standing approval keyed by the call's non-lossy signature, re-evaluated against later calls so an identical-shape action auto-passes. The allowlist carries NO model judgment (deterministic, operator-readable): the server pauses on a fixed rule, it never *decides* a call is safe to run. Safe-mode off ⇒ the classifier is never consulted (hot path untouched). Client surface: the `GateApprovalNotice` card.

#### Session interop

Native sessions are Arco-internal - there's no `~/.claude/projects/<sid>.jsonl` rollout file because the Anthropic Messages API is stateless and Native owns the conversation in memory + replays from `events.jsonl`. Consequence: `claude --resume <uuid>` from a terminal does **not** continue a Native session. Operators who need terminal interop run that tab in CLI transport.

#### Replay on restart

On `ensureStarted`, if the workflow's `events.jsonl` has prior `user_message_echo` + `primary_text` entries, the worker reconstructs `this.messages` from them so a server restart picks up where it left off (replay-only - periodic snapshot deferred per 14 Q7). The reconstructed shape is logged to stderr under `[claude-native:<wfid>]` for forensic comparison; tool_use / tool_result events are not replayed (the next turn sees a clean USER/ASSISTANT history).

For histories using summary-and-tail replay, the older-turn resume digest is capped at 128 KiB (the same shared byte budget as replacement RECENT HISTORY). Existing compaction context and its kept-tail digest have priority; oldest whole turn notes are left out first. The same plain sentence tells the agent and the tab how many earlier turn notes were omitted. If compacted context alone exceeds the budget, it is shortened at a UTF-8 boundary, preserving its tail first, and that line says so. Histories and recent exact replay are unchanged; fitting digests remain byte-identical. Fitting existing summary caches stay valid; an oversized cached digest is rebuilt under the cap. A rewound conversation, and a log holding board copies saved by releases through 0.2.13, use the same limits through `replayStreamed`: only the active branch counts, and only text that is replayed uses the 1 MiB recent-turn budget.

**Restore points / forks (Native-first).** A `revert_to_point_request` (HistoryTab "REWIND CONVERSATION" action) makes the server append a `leaf_move` event and set `meta.leafSeq`; a branch-aware replay pre-pass (`filterEventsToBranch` in `resumeSummary.ts`, driven by `replayMessagesWithResumePolicy`) then reconstructs `messages` along the active leaf only (absent `leafSeq` ⇒ byte-identical to the old linear replay). The rewind is reversible - "undo the undo" is just another `leaf_move`. Native-first: the button stays visible for every provider, disabled with the reason beside it when the worker is not Claude Native, and the server refuses those requests. `branch_summary` is RESERVED and unemitted - forks ship via `leaf_move`, not `branch_summary`. This is the active-branch behavior used when resuming the conversation.

#### Context management

Anthropic's `/v1/models` exposes three context-management capabilities. Arco keeps Anthropic's server-side context edits off by default and uses Arco-managed COMPACT / Handoff as the visible pressure valves. Current behavior:

| Layer | Default | Operator control |
|---|---|---|
| `clear_thinking` (strip stale thinking blocks server-side) | off | none today; keep off unless an explicit operator surface is added |
| `clear_tool_uses` (strip stale tool i/o server-side) | off | none today; keep off unless an explicit operator surface is added |
| `compact_20260112` (server-managed summarization at threshold) | off for Native | CONFIG > ADVANCED "Claude API compaction (beta)" toggle (`WorkflowConfig.claudeNativeCompact`; explicit `true` enables) |
| Auto-handoff (Arco starts a fresh session after N compactions, default 5) | opt-in (default `false` for new tabs) | CONFIG-tab "AUTO-HANDOFF" Hand off after N compactions (`WorkflowConfig.autoHandoff.enabled`, `afterCompactions`) |

`clear_thinking` and `clear_tool_uses` ship behind `anthropic-beta: context-management-2025-06-27` if they are ever used, but Native deliberately does not send that beta or those edits by default. `clear_tool_uses` can replace live web-search evidence with `Search result was cleared`, so later requests may lack that evidence. Compact rides on `compact-2026-01-12` and is emitted only when the operator has explicitly enabled the per-tab toggle and the active model's cached `/v1/models` catalog entry advertises `compact_20260112`. An unrecognized model conservatively skips all betas rather than risk a 400. Compaction is `{ type: 'compact_20260112' }` in `context_management.edits`, not a sibling `context_management.compact` object. Per-request beta-header override is set on the SDK call so a live model swap mid-tab re-evaluates capabilities cleanly. The `Claude API compaction (beta)` toggle is only rendered when `transport === 'native'` and the active model's catalog entry has `compact_20260112: { supported: true }`; missing `WorkflowConfig.claudeNativeCompact` means disabled, and explicit `true` is the durable enable.

#### Arco-side context tools (Fold / eviction / budget meter)

Distinct from the Anthropic server-side edits above - these are Arco-owned, deterministic, and run in-process:

- **Token-budget meter (2.3).** `contextBudget.ts` emits a `context_budget` event (`{ usedTokens, effectiveWindow, pct, thresholds: { foldAt? }, crossed: { fold } }`) each turn - `pct` is measured against the *effective* window (raw window minus reserved output tokens), so it's the signal the Fold / auto-fold gate reads rather than the raw-window `context_usage` that drives the CTX bar. Transient (derived from persisted `lastPromptTokens`), not persisted itself.
- **Fold + auto-fold (2.1).** A deterministic in-place transcript trim (`foldDigest.ts`) - keeps recent turns verbatim and digests the older middle, no LLM call. Manual via the composer FOLD button (`fold_workflow` WS message); armed per-tab via the CONFIG `autoFold` toggle - an `autoFold { enabled, foldAt }` field on the per-tab config-update message (default OFF; `foldAt` is **FOLD AT**, the budget-meter pct that triggers the in-place Fold; persists to `meta.json` + `WorkflowConfig.autoFold`). A Fold is not counted toward auto-handoff. Emits `context_folded`. Cheaper than Handoff or compact - same worker, no summarizer round-trip, no fresh spawn.
- **Tool-result eviction (2.2).** `toolResultEviction.ts` is the aggregate largest-first spill that fires only when a batch of tool results' summed cost exceeds the turn budget; the raw output is gzipped to a workspace-relative `rawArtifactPath` (same convention as `tool_filtered`, fully reversible) and a `tool_evicted` event (`{ toolUseId, toolName, originalBytes, filteredBytes, rawArtifactPath }`) records what was spilled.
- **Retained-history server-tool prune (`retainedContext.ts`).** After a settled turn, `pruneServerToolEvidenceAfterTurn` drops that turn's `server_tool_use` / `*_tool_result` / citation blocks (the final answer already absorbed the findings) - thinking is always kept, and the whole prune is skipped on binding-enforcing models (`enforcesPreservedThinking()`: `fable-5-2` / `fable-5-1` / `mythos-5-2` / `mythos-5-1` / `opus-5-5`). Two pairing invariants make it safe, and breaking either one wedges the tab permanently with a 400 that every later request replays: it never edits the **latest assistant message**, and it keeps any `server_tool_use` whose result lives *in* that protected message (the `pause_turn` shape, where call and result straddle two assistant messages). `stripDanglingServerToolResults` runs at the top of each turn as the mirror of `pruneOrphanToolUse` - one detector per direction. Both failure shapes and the exact 400 wordings: [Gotchas: Claude Native transport](GOTCHAS.md#claude-native-transport).
- **Workspace facts.** `workspaceFacts.ts` auto-detects the project's ecosystem / package manager / verify commands / git branch once at session start and folds a short `--- Workspace facts ---` block into the system prompt (omitted entirely when nothing is detected ⇒ zero input-token cost), so the model and any verify-loop agree on the single "did I break it?" command.
- **Aggregate `@`-ref budget gate.** Beyond the per-ref 64 KB cap, `contextRefs.ts` tracks the aggregate of all `@`-file expansions in one message: soft-warn past ~25% of the model's window, hard-refuse any ref that would push the aggregate past ~50% (with a clear "drop a ref or send fewer files" reason) so a big paste can't silently crowd out the operator's instruction.

#### Live model catalog

`server/src/providers/claude-native/catalog.ts` polls `https://api.anthropic.com/v1/models` (using the worker's OAuth tokens + standard wire fingerprint), distills the wire shape to the picker's camelCase form via `distillCatalogModel()`, and caches the result for one hour (`REFRESH_INTERVAL_MS = 60 * 60 * 1000`). Refresh is lazy - the next request after expiry triggers it; `?force=1` on `GET /api/claude-native/catalog` bypasses the cache. Capability flags (`clearThinking`, `clearToolUses`, `compact`) are derived from the catalog entry's `supportedFeatures`, but only `compact` is consumed by the worker by default. The CONFIG-tab model picker uses `compact` to gate the CONFIG > ADVANCED Claude API compaction (beta) toggle, and `getCachedModelCapabilities(modelId)` is called per Native request to decide whether to send `compact-2026-01-12` + `{ type: 'compact_20260112' }`. Cold-start, fetch failure, or an unrecognized id (operator typo, picker out of sync) all return `null` and the worker conservatively skips the beta - the `[claude-native:<wfid>] → messages.create ... ctx_mgmt=compact` log line shows what actually went out. Static fallbacks still need to be updated when a new family ships: `supportsClaudeAdaptiveThinking()` / `CLAUDE_MODEL_EFFORTS` control effort semantics, `adaptiveMaxTokensForModel()` controls output cap, and `contextEstimator.ts` controls the CTX denominator before the live catalog can help.

Compaction handles context fill; auto-handoff counts compactions (`native_compacted`, automatic and COMPACT) and starts a fresh session after N of them in one conversation. On Claude Native it needs Arco's auto-compaction on; Claude API compaction (`compact_20260112`) is not counted.

#### Operator in-place compact (`⊟ COMPACT` / `native_compacted`)

Distinct from the Anthropic `compact_20260112` server-side edit above (which is passive + Anthropic-thresholded). This is the operator's on-demand `/compact`, the in-Arco equivalent of Claude Code CLI's slash command: `worker.compactInPlace()` (reached via `compactClaudeNativeWorker(workflowId, config)` from the `compact_workflow` WS message and the between-turn auto path) runs ONE summarization round against a clean projection of the worker's `messages[]` - its live OAuth client, current model, `FORCED_FIRST_BLOCK` leading the system, no tools, no context-management edits. The projection strips raw `tool_use` / `tool_result` protocol blocks before the summarizer request; a trailing orphan `tool_use` from a cancelled/interrupted tool loop is pruned first and logged as `ctx_action`. On success compact REPLACES `messages[]` with `compactSummarySeed(summary)` and emits a persisted `native_compacted { summary }` marker. If the cached Native worker is absent after restart/rehydrate/disposal, the compact path cold-acquires it and replays `events.jsonl` before summarizing. The next operator turn continues from the summary in the same tab; the CTX bar drops on that turn (driven by the SDK prompt count, no synthetic snapshot needed). Far cheaper than a Handoff: same worker, no portable doc, no fresh-worker spawn, no transcript re-render.

The marker is **load-bearing on replay**: `buildMessagesFromReplayEvents` and `summarizeClaudeNativePriorTurns` reset at it (same as `handoff_artifact_ready`) and re-seed via the same `compactSummarySeed`, so the compaction survives a restart byte-for-byte. Native transport only - CLI Claude has no in-process history to replace (the WS handler rejects it; use Handoff). Operator-initiated + context-REPLACING, so it sits in Handoff's eligibility class under the four-question test, not the rejected "second-LLM summarizer in the agent loop" fence. Smoke: `npm run smoke:native-compact` (replay invariant; the live summarization round is UI-acceptance). See [Gotchas: Claude Native transport](GOTCHAS.md#claude-native-transport).

#### Server Fold (`⊞ S-FOLD` / on-demand compaction)

The third context valve between the deterministic Fold (free, lossy digest) and COMPACT/Handoff. `worker.serverFoldInPlace()` (`serverFold.ts`, reached via `fold_workflow {engine:'server'}` → `serverFoldClaudeNativeWorker`) sends ONE request with Anthropic's on-demand compaction beta - header `compact-2026-09-04`, body `compaction: {type:'summarize'}` ([docs](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand)) - using the worker's live OAuth client, the **frozen** system + tools, and the tab's thinking params (no `context_management`, `tool_choice`, `stop_sequences`, `output_config.format`; `max_tokens` `SERVER_FOLD_MAX_TOKENS` = 32K because thinking counts). Only the messages before the cut are sent: the cut (`chooseServerFoldCut`) sits between a finished assistant reply and the next operator user message, keeping the last `SERVER_FOLD_KEEP_TURNS` (2) turns verbatim, shrinking toward zero while the raw tail exceeds `SERVER_FOLD_TAIL_MAX_BYTES` (256 KB). On `stop_reason:'compaction'` the history becomes `[assistant{compaction block}, ...kept turns]` and a persisted `context_folded {engine:'server', compactionBlock, keptMessages, compactionUsage, originalBytes, foldedBytes, byteDelta}` lands in `events.jsonl`. Spend comes from `usage.iterations` (top-level usage is 0) and is shown in the notice + added to the client's tab tokens.

Capability + fallback: the model must be on the documented list (`supportsServerFold`; Haiku isn't). Any failure - a 4xx naming the beta/parameter (`unsupported`), a missing summary (`max_tokens` / `tool_use` / `refusal` / empty), 429/5xx/network (`failed`) - leaves history untouched and runs the deterministic Fold in the same request; the notice names which ran and why.

After the swap the beta rides every request that carries the block (`hasLeadingServerFoldBlock` - position-based: an on-demand block is always `messages[0]`, a threshold block never is), the `compact_20260112` edit is suppressed (the API won't combine it with a signed block), and a later COMPACT / deterministic Fold first demotes the block to plain summary text (`demoteLeadingServerFoldBlock`). Undo: HISTORY rewind (`leaf_move`) to a seq before the marker; the pre-fold transcript is untouched in `events.jsonl`. Unit: `serverFold.test.ts`.

#### Throttle / errors

Anthropic returns structured `{type:'error', error:{type, message}}` envelopes. Native maps:

- 401 / `authentication_error` → `[AUTH:claude]` system_notice + fail (refresh already attempted in `ensureLiveTokens`).
- 429 / `rate_limit_error`, 529 / `overloaded_error`, 500 / `api_error` → retry × 3. **Header-aware backoff:** `resolveRateLimitWait` (`rateLimit.ts`) reads the response's `retry-after` (delta-seconds or HTTP-date) first, then falls back to the soonest `anthropic-ratelimit-*-reset` RFC-3339 timestamp; the fixed 15s/30s/60s ladder is the fallback only when no usable header is present. The SDK's own retries are disabled (`maxRetries: 0`) so this header-aware ladder is the only backoff. The CLI transport's `parseClaudeReset` text-regex sniffer is gone - Native sees the parsed JSON plus the rate-limit headers.
- HTTP 502, 503, 504 and 520 through 524, SDK connection failures/timeouts, and recognized dropped-socket errors use that same ladder and three-attempt limit. Operator cancellation is not retried. Exhaustion produces one plain notice that the conversation is intact and a short error, without the gateway's raw response body. Send another message to continue. HTTP 501, 505 and other existing non-retryable statuses keep their behavior.
- A retry preserves the request prefix and retracts partial streamed text before regenerating it. Native Task children use the same worker loop. End-of-turn `count_tokens` is best effort with no retry; COMPACT summary generation and Server Fold use their own failure/fallback paths.
- 400 "prompt is too long" → made smaller and sent once more at most (see Request size check above); otherwise a notice explains COMPACT.
- 413 / `request_too_large` → fail with a Handoff-recommendation system_notice. Don't retry.
- 400 / `invalid_request_error`, 403 / `permission_error`, 400 / `billing_error`, 404 / `not_found_error` → fail; don't retry.

#### SDK upgrade recipe

The `^0.91.1` pin is intentionally stale. When bumping:

1. Confirm `Anthropic({ authToken })` still accepts the field name (read the SDK's exported `ClientOptions` type).
2. Confirm `messages.create({ stream: true })` still emits the `content_block_*` / `message_delta` / `message_stop` SSE event shape `worker.ts:consumeStream` consumes.
3. Smoke a 10-turn run on a Ledger-shaped task and check `usage.cache_read_input_tokens` against the previous baseline (cache hit rate is the regression risk).
4. Bump the `CLAUDE_CLI_VERSION` pin in `wireFingerprint.ts` only if Anthropic's edge rejects it (a new model saying "version ... or newer is required" is the usual trigger) - otherwise leave it.

The `[claude-native:<workflowId>]` log prefix is grep-stable for forensic runs; bootstrap, replay, and dispose all log under it.

### Per-tab sandbox tools

Operator-opt-in extra tool surface gated on `WorkflowConfig.efficiencySandbox === 'on'`. Per-tab CONFIG-tab toggle; default `'off'`. Native-only - CLI / Codex / Ollama / llama.cpp ignore the field (the tools are registered into the in-process Anthropic `tools[]` array which only Native controls). Inspired by `mksglu/context-mode` (the substitution-at-call-site idea) but stripped of context-mode's silent `Read` redirection + self-heal config mutation - both rejected by the operator-autonomy contract.

**Three tools register when the toggle is on:**

| Tool | Args | Result |
|---|---|---|
| `ctx_execute` | `{ language: 'node'\|'python'\|'shell', code: string }` | Runs the script in a sandboxed subprocess; returns only what the script wrote to stdout (less any `[chunk] ...` lines, which are siphoned into the FTS5 index). Aliases accepted: `js`/`javascript` → node; `py`/`python3` → python; `sh`/`bash` → shell. |
| `ctx_search` | `{ query: string, limit?: number }` | BM25 query over the per-tab chunk index. Returns top-N rows with chunkId + language + bytes + score + snippet. FTS5 MATCH syntax. |
| `ctx_fetch` | `{ chunkId: number }` | Returns the full content of a stored chunk by ID. |

**Wire shape (smoke-verified):**

```text
ctx_execute('shell', 'find . -name "*.ts" -newer .git/HEAD | head -20')
  → stdout slice, no `[chunk]` lines stored

ctx_execute('python', '''
import json, pathlib
for p in pathlib.Path('.').rglob('*.json')[:50]:
    print(f"[chunk] {p.name}: {p.stat().st_size}B")
''')
  → "[no stdout]\n\n[stored 50 chunk(s)] ids: 1, 2, 3, ..."

ctx_search('package.json')  →  rows of {chunkId, language, byteLen, snippet}
ctx_fetch(7)                →  full content of chunk #7
```

**System-prompt nudge.** When the toggle is on, `buildSystemBlocks()` appends a soft block AFTER `FORCED_FIRST_BLOCK` + cluster plan + cluster role and BEFORE the operator's `appendSystemPrompt` / `systemPrompt` / output-style addendum. Plain text describing what the tools are useful for (large file slices, noisy-output shell commands) and the `[chunk] ...` / `[chunk] ... [/chunk]` stash protocol. Not enforcement - the model still chooses per call. Block is omitted entirely when the toggle is `'off'` so there's zero input-token cost on tabs that haven't opted in.

**Per-tab SQLite + FTS5 store.** Lives at `<cwd>/.arco/workflows/<wfId>/sandbox.db`. Schema:

```sql
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  language TEXT NOT NULL,
  content TEXT NOT NULL,
  byte_len INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE VIRTUAL TABLE chunks_fts USING fts5(content, content='chunks', content_rowid='id');
-- + triggers chunks_ai / chunks_ad to keep the FTS5 mirror in sync
```

Default `unicode61` tokenizer (no stopwords - 'added' / 'fix' / 'the' all retained in spot-checks). Implemented via `better-sqlite3` because Node 22's bundled `node:sqlite` is compiled without FTS5. `journal_mode=WAL`; the WAL sidecars (`sandbox.db-wal` / `sandbox.db-shm`) are best-effort-unlinked alongside the main file on tab close.

**Subprocess executor.** `sandboxExecutor.ts` - `spawn(..., { detached: true })` so the child is a process-group leader. Caps: 256 KB stdout, 32 KB stderr, 10 s default timeout (`ARCO_SANDBOX_TIMEOUT_MS` override, 1-600 s). On timeout: `process.kill(-pid, 'SIGTERM')` to target the whole process group, then SIGKILL escalation after 1 s. Per-call temp directory under `<cwd>/.arco/workflows/<wfId>/sandbox-tmp/run-XXXX/` so script cwd-writes don't pollute the operator repo. No self-heal block; no retry; no second-LLM fallback.

**Lifecycle.**

- **Toggle off:** future turns rebuild `tools[]` without the descriptors; the system-prompt nudge stops appending. The SQLite file stays on disk so a re-on doesn't lose stored chunks.
- **Operator CLEAR DB:** `POST /api/workflows/:wfId/sandbox/clear` truncates the chunks table, rebuilds the FTS5 index, and broadcasts `sandbox_db_cleared` so the Files-tab sub-section drops its preview list.
- **Tab close (`remove_workflow`):** `destroySandbox(cwd, wfId)` closes the cached handle and unlinks `sandbox.db` + the WAL sidecars.
- **Server restart with workflow still alive:** rehydrate restores `efficiencySandbox` from meta.json; the next ctx_execute call re-opens the SQLite file (data preserved).

**Events.** Best-effort UI freshness via `sandbox_chunk_added { workflowId, chunkId, byteLen, language }` on every chunk insert and `sandbox_db_cleared { workflowId }` on operator clear. Both ride through `broadcastWorkflow` so they land in events.jsonl for transcript replay. The ctx_* tool calls themselves emit the standard `primary_tool_use` event surface - no special-casing.

**REST.**

| Endpoint | Body / query | Behaviour |
|---|---|---|
| `GET /api/workflows/:wfId/sandbox/stats` | - | Returns `{ chunkCount, totalBytes, dbPath, recent: [{ chunkId, language, byteLen, createdAt, preview }] }` (preview = first 200 chars). |
| `POST /api/workflows/:wfId/sandbox/clear` | - | Truncates the chunks table; emits `sandbox_db_cleared`. |
| `POST /api/workflows/:wfId/sandbox/_test_insert` | `{ language, content }` | Dev-only escape hatch for the smoke harness. Gated on `NODE_ENV !== 'production'`. |

**Trust model.** Per-tab. The sandbox is intentionally per-workflow, not per-cluster - if a cluster wants a shared knowledge graph the operator can attach the codebase-memory MCP integration instead. The model knows it's calling `ctx_execute` vs `Read` - no silent redirection. The operator can read every stored chunk's full content via the Files-tab SANDBOX sub-section.

**Smoke.** `npm run smoke:phase-e` - 9/9 steps cover the toggle's persistence + meta.json round-trip, `_test_insert` landing a chunk + firing `sandbox_chunk_added` + creating sandbox.db on disk, `/sandbox/stats` reflecting chunkCount=1, clear endpoint emptying + firing `sandbox_db_cleared`, and `remove_workflow` unlinking the DB file.

---

## Codex

The Codex indicator and sign-in settings show **Status unknown** when the CLI
check cannot finish or its reply has no verdict. Use **Connections > Codex >
Check connection** to check the default account and configured profiles again.
Each account reports its own status. **LOG IN** remains available if needed.
A confirmed sign-out and a sign-in failure during a turn still have their own
recovery instructions.

App-server ignores a late turn/start acknowledgement after that turn has ended. Generated images finish saving and emit their artifact and terminal tool status before the turn settles. Enabled registry servers are passed to app-server as well as exec; changing a launch definition recycles the app-server child before its next turn.

Context-window and code-mode metadata use the selected account home first, then `CODEX_HOME`, then the CLI default home. MAX therefore reads the same account metadata as the spawned CLI. Concurrent Native, Codex and Cursor catalog refreshes share the complete fallback result: unavailable catalogs return their last snapshot or an empty result for the normal picker fallback.

Two transports ship side-by-side, selected per-tab via `codex.transport`. New Arco homes use `appserver`; the home and project settings cascade can select either transport, and a per-tab choice takes precedence. Existing cascade and per-tab choices remain unchanged. Per-tab override lives on `WorkflowConfig.codexTransport` and is editable from the CONFIG tab without a server restart.

Reviewers and handoff seed turns always run on `exec` regardless of the tab's transport - the per-workflow appserver child is too heavy for one-shot reviewer paths and there's no reviewer feature that benefits from mid-turn steer.

The Codex CONFIG tab is sparse next to Claude Native by design, not omission. The Native-only efficiency knobs (Claude API compaction (beta) under CONFIG > ADVANCED, interleaved-thinking beta, tool-result filter, fact-force first edit, sandbox tools) all reach *inside* the in-process Anthropic request - request body, `anthropic-beta` headers, the `tools[]` array, or per-tool dispatch. Codex runs as an external subprocess, so Arco can't mutate those internals and the controls have nowhere to attach. **Output style is the exception:** Arco owns the prompt prefix on both transports (`turn/start` input on `appserver`, stdin on `exec`) and folds the style addendum into it. What Codex *does* surface besides output style - codebase-index/memory + MCP servers - are the things you configure *around* a subprocess rather than inside its request. See [Gotchas: Efficiency behavior](GOTCHAS.md#efficiency-behavior) for the fact-force-specific analysis (notably why the `appserver` approval bindings don't give a usable pre-execution gate today).

### `exec` transport

`server/src/providers/codex.ts`. Subprocess via `spawn('codex', args)`.

#### Spawn

`spawn('codex', args, { detached: true, cwd: workflowCwd })`. The `cwd` matters: Codex resume mode doesn't accept `-C`, so `cwd` rides on the spawn options.

#### Argv (primary, first turn)

```text
codex
  exec
  --json
  --color never
  --skip-git-repo-check
  -c features.view_image=<bool>       # or tools.view_image on older CLIs; false in ordinary Chat
  [--strict-config -c <chat overrides>]  # ordinary Chat only
  [--ignore-user-config --ignore-rules]  # Chat (also on resume)
  -c web_search="live|disabled"       # Agent: live; Chat and cluster web access off: disabled
  [-c model_context_window=<n>]       # MAX context policy (default)
  [--ephemeral]                       # Incognito only
  -s <sandbox>                        # 'read-only' | 'workspace-write' | 'danger-full-access'
  -m <model>
  [-i <image>]...                     # image attachments
  [-c model_reasoning_effort="<e>"]   # 1:1, catalog-clamped (see Effort mapping)
  [--add-dir <dir>]...                # additional directories
  [-C <cwd>]
  [-c mcp_servers.<key>....]          # cluster / registry MCP
```

`<sandbox>` is the Codex permissions level. Reviewers always get `read-only`. Without an explicit sandbox, primary turns use `workspace-write` in SAFE and `danger-full-access` in AUTO. `WorkerConfig.sandbox` can select a mode explicitly.

#### Argv (resume)

```text
codex
  exec
  resume
  <uuid>
  [options]
```

**GOTCHA - narrower flag surface on resume.** `codex exec resume` does **not** accept `--color`, `-s <mode>`, `-C <cwd>`, or `--add-dir`, and Arco omits `--ephemeral` there. `buildArgs` branches on `isResume` and drops them. Sandbox maps to:
- `read-only` or `workspace-write` → `-c sandbox_mode="<mode>"`
- `danger-full-access` → `--dangerously-bypass-approvals-and-sandbox`

`cwd` rides on `spawn({ cwd })` since `-C` is rejected.

#### Stdin

The full prompt, including any prepended context and decoded attachments, is written to stdin. Codex does not have a native `--system-prompt` or `--append-system-prompt` flag, so the framing is included in that input.

#### Event parsing

Stdout is NDJSON via `--json`. `CodexStreamParser` (`codex-stream.ts`) handles:

- `thread.started` → `init` with `sessionId` (the thread_id UUID)
- `message.delta` → `text`
- `reasoning.delta` → `thinking`
- `command_execution` (item.type) → `tool_use` (Codex 0.121.0's bash-call shape)
- `result` / `done` → `result`
- `error` → `error`

#### Session resume

UUID-based via thread_id. Captured from the `thread.started` init event on first turn.

- **First turn** - no UUID passed; Arco mints a placeholder UUID for `meta.cliSessions[]`, then captures the real thread_id from the init event and reconciles in place via `reconcileLatestCliSession()`.
- **Resume** - `codex exec resume <thread_id> <prompt>`. Arco's `wf.primarySessionId` carries the thread_id.
- **Terminal interop** - `codex exec resume <thread_id>` from any terminal continues the same thread.

**GOTCHA - placeholder UUID reconciliation.** Without `reconcileLatestCliSession()`, the placeholder UUID would persist in `meta.cliSessions[]` forever, and the next resume would fail with "no rollout found." The reconcile happens after the first init event, before any user-visible `primary_text`.

#### Auth

`codex login status` reports whether the default account is signed in. In SETTINGS > AUTHENTICATION, CODEX (OPENAI) offers LOG IN through an in-app device flow. MORE ACCOUNTS holds optional separate account profiles; a profile without a custom CODEX_HOME uses the Arco data folder. The terminal command remains available as a fallback.

API-key fallback: `OPENAI_API_KEY` env var.

#### Capability detection

`codex --version`. `capabilities.ts` parses for supported efforts and models. Codex's current binding includes `none|minimal|low|medium|high|xhigh|max|ultra`; Arco's picker offers only the selected model's supported operator levels. The cold fallback defaults to GPT-6.2 Sol. The GPT-6.2 Sol and Astra entries advertise low through ultra; GPT-6 Luna stops at `max`. The live catalog (`codex-appserver/catalog.ts`) is the authoritative source - see [Live model catalog](#live-model-catalog-1) below.

#### Quirks

- **30-minute throttle cooldown** - Codex's 429 response doesn't carry Retry-After; Arco defaults to a 30-minute cooldown when one fires. `quota.markThrottled('codex', errorText, Date.now() + 30 * 60_000)`.
- **Sandbox flag mapping on resume** - `-s read-only` is rejected on resume; reviewers can't run with sandbox flag. Reviewers spawn fresh (no resume), which is fine for Review's `last-turn` context model.
- **Effort mapping** - Arco's `low/medium/high/xhigh/max/ultra` values pass through on both Codex transports when supported; max is no longer unconditionally collapsed to xhigh. Catalog-aware: if a model's `supportedReasoningEfforts` doesn't include the requested effort, `mapEffort` (`codex-appserver/worker.ts`) and `mapEffortToReasoning` (`codex.ts`) downgrade to the highest *supported* effort. The `primary_model` event reports the requested effort; when catalog clamping occurs this is not proof of the effective wire value.
- **Transcript hydration on Resume** - when an unclaimed Codex rollout (one with no Arco meta.json) is picked from the Resume picker, the server reads the rollout's JSONL and emits `session_entry` events to populate the chat. Implemented in `GET /api/transcript?provider=codex`.
- **No tool restriction on reviewers** - Codex doesn't have a `--tools` allowlist; reviewers rely on the read-only sandbox to prevent writes.
- **Token tracking - Codex-specific ctx formula.** `cached_input_tokens` from `turn.completed.usage` is mapped to `TokenUsage.cacheRead`; `cacheCreate` is never populated. **OpenAI's `cached_input_tokens` is a SUBSET of `input_tokens`** (not disjoint like Anthropic's three input flavours), so `input_tokens` already IS the full prompt size. The client's `contextTokens(usage, 'codex')` returns just `input` - adding cacheRead would double-count the cached portion. The hover tooltip still shows the cacheRead breakdown for visibility ("input X - of which Y from cache"). See [`GOTCHAS.md`](GOTCHAS.md) "Codex" section for why the formula is split per provider.
- **Context-window policy + reporting.** Codex's account-scoped `models_cache.json` carries `context_window`, `max_context_window`, and `effective_context_window_percent`. Arco defaults `WorkflowConfig.codexContextPolicy` to `max` and passes the selected model/account's live `max_context_window` as `model_context_window` on both transports; `standard` omits that override. The CONFIG tab shows both effective values. Missing or malformed catalog metadata fails safe to Codex's default. Codex then emits the authoritative operational window via either `turn.completed` or `event_msg::token_count.info.model_context_window`; the ContextMeter prefers this reported value, then the account catalog estimate, then static metadata. At the 2026-09-11 catalog values, Astra's STANDARD is 258.4K effective (272K × 95%) and MAX is 828.4K effective (872K × 95%). Auto-handoff reads the latest rollout snapshot, and compact clears stale local context signals.
- **Token usage - rich Codex fields.** Beyond `input`, `output`, and `cacheRead`, Codex's `turn.completed.usage` may also carry `reasoning_output_tokens` (subset of output: hidden reasoning trace, rolls forward into next turn's prompt) and `total_tokens` (provider-reported total). Both surface on `TokenUsage.reasoningOutput` and `TokenUsage.total` and appear in the ContextMeter hover and the per-worker `tokenHoverTitle`.
- **Rollout-file tail capture (post-settle).** `codex exec --json`'s `turn.completed.usage` aggregates across internal LLM calls within one operator turn - useful for billing, misleading for context-window-fill. Server tails the workflow's rollout file (`~/.codex/sessions/<y>/<m>/<d>/rollout-*-<thread_id>.jsonl`) after each turn settles, parses the latest `event_msg::token_count.info`, and broadcasts a `codex_token_snapshot` with the per-call `last_token_usage` plus `model_context_window`. Client uses these to override `lastTurnTokens` (so the CTX bar reflects the per-call reality) and to populate `modelContextWindow` (so the dot flips ●). `totalTokens` cumulative is left alone - it stays the billing-accurate aggregated number. Code: `server/src/workflows/transcripts.ts` wrapping `server/src/codexRolloutTokens.ts`; post-turn threshold refresh lives in `server/src/ws/turnEngine.ts`.
- **No concurrent-writer guard (yet).** Arco does not provide a concurrent-writer guard for Codex. Close the other session before resuming the same conversation. Details in [`GOTCHAS.md`](GOTCHAS.md).
- **Tool verbs.** Codex emits snake_case item names (`apply_patch`, `shell_call`, `function_call`, `update_plan`, etc.); `command_execution` is normalized to `Bash` upstream in `codex-stream.ts`. The Activity tab's `TOOL_VERBS` map (`PrimaryStatus.tsx`) covers both naming conventions, so live status reads naturally on Codex tabs (`Patching`, `Running`, `Calling`, `Planning`, ...) instead of the raw snake_case fallback.

### `app-server` transport

A status update for an existing tool call updates its original Activity card
without splitting an assistant reply that is still streaming. New tool calls
still separate reply segments. The same ordering applies after reload or event
replay; tool cards keep their starting position when they complete or fail.
Cursor reasoning, Cursor tool updates and operator steering still separate reply segments. Cursor keeps those boundaries after reconnect while the tool card stays in its original position.

Settled app-server results now carry the last token-usage notification's
`lastPromptTokens` for ordinary workers as well as Incognito. Computer scripts
read that final-request prompt and the reported window directly for context
conditions; summed turn billing usage and delayed rollout files are not a
substitute. Transport lifecycle, model/effort and the single approved Computer
voice MCP configuration are unchanged.

`server/src/providers/codex-appserver/` - + 6b adds the long-lived transport alongside the per-turn `exec` worker; Arco ships the CONFIG-tab toggle. Unlocks non-destructive mid-turn steer (`turn/steer`) and structured cancel (`turn/interrupt`).

Vendored TS bindings under `server/src/providers/codex-appserver/bindings/` are regenerated via `codex app-server generate-ts --out ... --experimental`. Validate new fields against the supported CLI before use.

#### Lifecycle

One `codex app-server` child per workflow tab, kept alive across turns. Spawned lazily on the first turn (handshake: `initialize` → `thread/start` for fresh, `thread/resume` with `excludeTurns: true` + `persistExtendedHistory: true` for warm). Subsequent turns reuse the same JSON-RPC connection and the same Codex thread. Disposed via `disposeProviderResources` from `handleRemoveWorkflow` on tab close.

The saved Computer chat also retires its idle child at an operator-requested
fresh-context boundary (default 50% fullness, after the full turn/queue drain).
`voice/computerContext.ts` archives the old session and clears its active ledger
before announcing the boundary; the next request uses `thread/start` with no
summary or old transcript. KEEP CONTEXT/OFF pause automatic resets. This is
separate from Codex compaction, which remains the fallback within a long turn.

The child is long-lived, but `WorkerConfig` is per-turn. The per-turn wrapper refreshes the cached worker with the current config before `ensureStarted()` / `beginTurn()`, then `beginTurn()` converts fitted images into `localImage` input items. Documents and notebooks provide decoded text alongside `[attached file: <path>]` labels; other binaries provide a note. This is what makes images attached to a cluster member/broadcast arrive in Codex app-server as actual image inputs instead of merely persisting on the Arco chat echo.

Arco passes a minimal thread config override on both `thread/start` and `thread/resume`: `web_search: "live"` (Chat tabs send `"live"` or `"disabled"` per the web toggle). Exec and exec resume explicitly send the same search policy: Agent tabs use live search; Chat follows its web toggle. This makes web search available when the model chooses to look online, without changing approvals, sandboxing, model, profile, or MCP wiring. Do not set `tools.web_search` from the vendored 0.128 bindings without revalidating against the installed Codex CLI; Codex 0.131 rejects the stale generated shape during thread bootstrap.

Reviewers and handoff seed turns always run on `exec` regardless of the tab's transport. The dispatcher branch in `server/src/providers/index.ts` only takes the appserver path when `config.codexTransport === 'appserver'`; reviewer / seed paths leave that field unset.

#### Wire protocol

NDJSON over the child's stdio (one JSON message per line). No `jsonrpc: "2.0"` envelope:
- requests `{id, method, params}`
- responses `{id, result}` or `{id, error}`
- notifications `{method, params}` (no id)

Implemented in `jsonRpc.ts`. Message names locked in vendored bindings - methods like `thread/start`, `turn/start`, `turn/steer`, `turn/interrupt`; notifications like `item/agentMessage/delta`, `item/reasoning/textDelta`, `turn/completed`, `thread/tokenUsage/updated`, `error`.

#### Mid-turn steer

The `WorkerConfig.drainSteer` callback fires on every `item/completed` notification while a turn is in flight (any item type - `commandExecution`, `fileChange`, `mcpToolCall`, etc.). When the bucket is non-empty, the worker sends `turn/steer` with `expectedTurnId: currentTurnId` and text plus any fitted `localImage` input items. Codex's protocol enforces the precondition - if the turn ended in the round-trip window the steer fails loudly rather than landing in the next turn.

The drain is destructive (server-side `splice(0)`); the worker re-enqueues on three failure shapes via the new `WorkerConfig.requeueSteer` hook:

- `activeTurnNotSteerable {turnKind: 'review' | 'compact'}` → re-enqueue to **steer** bucket. The next operator turn picks them up as steer.
- Mismatched `expectedTurnId` (turn ended) → re-enqueue as **follow-up**. The post-turn merge path picks them up.
- Other RPC / transport errors → re-enqueue as **follow-up** *plus* a `system_notice` so the operator sees the slip.

Re-broadcasts `queue_update` after the re-enqueue (the original drain emitted a snapshot showing the bucket empty). The originator's optimistic chat row stays cleared from the prior `queued_messages_drained`; PENDING is the source of truth for "items waiting" until the next drain succeeds.

Steer attachments use the same decoder as initial attachments: fitted images become `localImage` items, documents and notebooks provide text, and other binaries provide a note. Agent path labels and Chat name labels identify attachments. Local providers likewise prepare steering attachments and check vision support before sending images.

#### Cancel

Two-step. Operator hits cancel → `turn/interrupt` RPC → wait up to 5s for `turn/completed { status: 'interrupted' }` → settle. If the ack times out or the RPC errors, fall through to SIGKILL the app-server child and emit a fatal; the next operator turn re-enters `ensureStarted()` and re-resumes the thread on disk via `thread/resume`. Different from exec mode (`killProcessTree` of a per-turn child) but the operator-visible contract is identical: cancel always settles cleanly.

#### Native compact (`⊟ COMPACT` / `thread/compact/start`)

Operator-triggered native compaction - the in-Arco equivalent of `/compact` in Codex CLI. Codex owns the thread history server-side, so this is a single `thread/compact/start` RPC against the live thread (`compactThread()` in `worker.ts`, reached via `compactCodexAppServerThread(workflowId)` in `index.ts`, dispatched from the `compact_workflow` WS message in `compactHandlers.ts`). Codex summarizes earlier history into its rollout; the next operator turn continues against the compacted thread and the CTX bar drops. Persists automatically in Codex's on-disk rollout - no fresh worker, no portable doc, no resume re-feed, so it's far cheaper than a Handoff (which stays the heavier escape hatch for a clean break or provider swap).

Codex also **auto-compacts on its own** near the window ceiling (~258k usable on gpt-5.5) - that's the `thread/compacted` notification firing mid-turn, surfaced as `[codex] Thread context was compacted internally.`, and the cause of a sudden CTX drop (e.g. 250k → 42k) that is *correct tracking*, not a bug. The manual button just lets the operator trigger the same drop on demand at an idle moment.

Isolation invariant (load-bearing): because the `Turn` binding has no `turnKind`, a compact's own internal turn is indistinguishable from an operator turn. The `compacting` flag isolates it, `compactTurnId` captures its `turn/started`, and only the matching `turn/completed` unlocks the tab. `thread/compacted` is not sufficient - it can precede actual idle - and the 10-minute hard ceiling fails + recycles the app-server instead of claiming success. See [Gotchas: Codex](GOTCHAS.md#codex). Tests: `npm run test:codex-compact-lifecycle`; smoke: `npm run smoke:codex-compact` (guards only; live compaction needs a real Codex thread).

#### Thread-item handling (`emitToolUseFromItem`)

`item/started` and `item/completed` notifications carry a `ThreadItem` (the discriminated union in `bindings/v2/ThreadItem.ts`). `emitToolUseFromItem(item, status)` is the **sync** mapper from item → Arco `tool_use` event (`commandExecution → Bash`, `fileChange → apply_patch`, `webSearch`, `mcpToolCall`, `plan → update_plan`, `imageGeneration → image_generation`-started). It must stay sync/void: the `item/completed` case calls it and then fires `tryDrainSteer()` in the same tick - making the mapper async would reorder the drain hook (a load-bearing invariant).

**`imageGeneration`.** When Codex runs an `image_generation_call`, the app-server surfaces an `imageGeneration` item (`{ status, revisedPrompt, result, savedPath? }` - `result` is base64 image bytes; `savedPath`, when present, is an absolute path the app-server already wrote). Handling:

- `emitToolUseFromItem` surfaces only a **`started`** `image_generation` tool_use (Activity-tab visibility).
- On `item/completed`, the handler kicks off `handleImageGeneration(item)` **fire-and-forget** (`void` - never awaited) *before* `tryDrainSteer()`, so the persist's async fs work runs out-of-band and **the drain hook fires synchronously, unchanged**. The persist is tracked by the turn; settlement waits for pending artifacts while the steer drain remains synchronous.
- `handleImageGeneration` calls the pure `resolveGeneratedImageTarget(cwd, item)` (`codex-appserver/imageGen.ts`): an in-cwd `savedPath` is surfaced as-is; otherwise the base64 `result` is decoded and written to `codex-image-<shortId>.png` confined with `resolveWithinCwd`. An escaping `savedPath` falls back to decoding the bytes in-cwd - it never surfaces an out-of-cwd path. Pure fs (`wx` write, suffix-bumped on collision); no subprocess. On success it emits a `primary_artifact` (`kind:'image'`, cwd-relative `path`, `openInEditor:true`) + a terminal `completed` tool_use; on any failure it emits a `failed` tool_use + a `system_notice` and never throws out of the notification handler.

**Live-shape caveat:** the `image_generation_call` RPC shape is flagged "unproven" upstream. The handler is coded against the vendored binding and **validated against a synthetic fixture** (`scripts/smoke/image-gen-codex.ts` drives `resolveGeneratedImageTarget` + an fs write), **not** a live Codex generation - live-shape validation is pending an operator running a real Codex image-gen turn. See [Media studio: H4](MEDIA_STUDIO.md#h4-image-generation-codex-only-route-shipped).

#### Throttle / auth

Protocol-level. `error.codexErrorInfo` drives `markThrottled('codex', ...)` on `usageLimitExceeded` or an explicit HTTP 429. `serverOverloaded` does **not** change provider quota state: Codex uses it for model-scoped capacity failures such as "Selected model is at capacity," which remain visible turn errors that the operator can retry or route to another model. This distinction is pinned so a single-model capacity miss is not promoted to a provider-wide 30-minute throttle. `unauthorized` surfaces as `[AUTH:codex]` system_notice (re-login UX). `contextWindowExceeded` emits a system_notice recommending Handoff. Stderr `parseCodexThrottle` regex stays as a fallback for any signal the protocol leaks differently.

#### Settings

Three layers, in priority order:

1. **Per-tab override** - `WorkflowConfig.codexTransport` (`'exec'` or `'appserver'`). Edited from the CONFIG tab's TRANSPORT row on Codex tabs. Persisted to `meta.json` (`codexTransport`) so it survives reload + server restart. Source of truth for the active tab.
2. **Cascade default** - `codex.transport` in `~/.arco/settings.json` or `<cwd>/.arco/settings.json`:

   ```json
   { "codex": { "transport": "appserver" } }
   ```

   Sanitized in `server/src/settings.ts:sanitizeCodexConfig`. Provides the default for tabs that don't carry a per-tab override.
3. **Compatibility fallback when no cascade setting exists** - `'exec'`. New Arco homes set `codex.transport` to `appserver`.

Cascade + per-tab resolution happens once per primary-turn invocation in `handleUserMessage`; an HMR-driven settings change between turns won't re-toggle the transport mid-loop. **Toggle latency**: flipping the toggle does not affect the in-flight turn or kill an already-running app-server child. The next operator turn picks up the new transport: appserver→exec leaves the existing child idle until tab close (cheap; ~100 MB RSS); exec→appserver spawns a fresh child on the next turn.

The first-time-enable warning is a global flag - `settings.codex.appserverWarningSeen` - set to `true` after dismissal, reset to `false` whenever any tab is flipped back to `exec` so a subsequent re-enable re-shows the warning.

#### Live model catalog

`server/src/providers/codex-appserver/catalog.ts` mirrors the Claude catalog pattern: spawns a short-lived `codex app-server` once an hour to call the JSON-RPC `model/list` method, distills the response into a flat picker shape (`supportedReasoningEfforts` ascending, `description`, `defaultReasoningEffort`, `supportsImageInput`, `supportsPersonality`, `additionalSpeedTiers`), and caches in-memory for `REFRESH_INTERVAL_MS = 60 * 60 * 1000`. Refresh is lazy (next request after expiry); `?force=1` on `GET /api/codex/catalog` bypasses the cache. A change to that account's `models_cache.json` also invalidates the snapshot on the next request, so a catalog refreshed by the Codex CLI does not wait for the hourly TTL. Failed refreshes retain the prior snapshot without renewing its timestamp.

Codex answers `model/list` per account and per CLI version: an older Codex CLI does not offer newer models, and a turn sent on one fails with `model_not_found` (`model_not_in_accessible_catalog`), whatever the sign-in type. A saved model can come from another install, a newer Codex or a model later withdrawn. When an app-server worker starts, it asks its own app-server for `model/list` (`chooseTurnModel` in `codex-appserver/worker.ts`, rules in `codex-appserver/modelAvailability.ts`; it waits at most 3 seconds and keeps the saved model when there is no answer or an empty list). If the list does not contain the saved model, the worker's turns run on Codex's default visible model and the chat shows one notice naming the Codex version, the missing model and the model used, with the advice to choose a model or update Codex. The saved model is not changed. When Codex still refuses a model (no list was available), the turn's error is that same sentence instead of the raw JSON.

**Per-account (multi-profile).** Codex supports account profiles, and model availability can differ by account. So the cache is a `Map` keyed by `codexHome`: each profile is fetched by spawning app-server with that `CODEX_HOME` (the same seam `probeCodexLoggedIn` and both turn transports use). `GET /api/codex/catalog?account=<profileId>` resolves via `resolveProviderAccount('codex', id)` → `codexHome` (omit → ambient `~/.codex`; unknown id → first configured account). Client-side, `App.tsx` polls each configured profile into the `codexCatalogByAccount` store map; account-aware pickers read it via the `useCodexCatalogFor(accountRef)` hook (ConfigTab, TerminalInput, SpawnDialog, WorkflowCreator, AddWorkerSection), so flipping the ACCOUNT PROFILE toggle re-filters the model list live. The plain `codexCatalog` slice remains the default-account fallback for account-less surfaces (Handoff / Review / RunAs / TabContextMenu). Model *capabilities* (efforts, image input) are account-independent, so `getCachedCodexModelCapabilities` unions across every cached snapshot.

The cold fallback includes `gpt-6.2-sol` and `gpt-6.2-astra`; Sol is the cold default, while a live account catalog supplies its own default and availability. Both currently advertise low through ultra effort and image input. The observed standard/MAX context values are 500,000/872,000 for Sol and 272,000/872,000 for Astra, with a 95% effective margin. Existing MAX policy, runtime window reporting and code-mode detection read these values without a model-name special case. The browser continues to poll every 30 minutes; reloading the page requests the catalog sooner without restarting Arco.

Two consumers:

1. **Picker** - client polls `/api/codex/catalog` (per profile, see above) every 30 minutes. WorkflowCreator, SpawnDialog, HandoffDialog, ReviewDialog, RunAsPicker, RightPanel, and the TerminalInput chip popover all read from `codexCatalog` (or the account-scoped `useCodexCatalogFor`) with the static `CODEX_MODELS` list as cold-start fallback. The catalog's `description` field surfaces as the picker subline / pill `title=` tooltip ("Frontier model for complex coding...", "Ultra-fast coding model.", etc).

2. **Effort gating** - `getCachedCodexModelCapabilities(modelId)` is consulted by `mapEffort` (`codex-appserver/worker.ts`) and `mapEffortToReasoning` (`codex.ts`). If the picker sends an effort the active model doesn't advertise, the mapper downgrades to the highest supported effort instead of letting the appserver 400.

Cold-start, fetch failure, or operator typo → `null` from the cache; mappers fall through to a safe pass-through (mapping in `baseMapEffort` / `baseMapEffortToReasoning`). The probe script at `server/scripts/probe-codex-catalog.ts` is the operator-facing "is the catalog reachable" check - `cd server && npx tsx scripts/probe-codex-catalog.ts`.

### Cluster mode

Cluster mode also supports Codex (`exec` and `app-server`) members alongside Claude. Both transports register the same `arco-cluster` MCP stdio child Claude CLI uses (`server/src/mcp/clusterMcpServer.ts`), but via Codex's `-c key=value` TOML override flag instead of a JSON config file (Codex CLI has no `--mcp-config <path>` flag). The override pair lives in `server/src/mcp/mcpConfigWriter.ts` as `buildCodexMcpOverrides(clusterId, workflowId, port)` - emits two `-c` argv entries:

```text
-c mcp_servers.arco-cluster.command="npx"
-c mcp_servers.arco-cluster.args=["tsx","<abs path to clusterMcpServer.ts>","<clusterId>","<workflowId>","<port>"]
```

Operator's `~/.codex/config.toml` is left untouched - `-c` overrides only set the specific dotted keys, every other operator-configured `[mcp_servers.*]` entry flows through unchanged. No TOML merge logic, no temp config file, no operator state mutation.

### Registry MCP

Both Codex transports register enabled MCP registry servers through `-c mcp_servers.<key>.*` overrides. Codex 0.167 and later receive `disabled_tools` for explicitly disabled tools and cached dangerous tools that were not ticked. Older or unknown versions keep server-level wiring and show a per-tool enforcement warning in CONFIG. Registry denylist changes recycle app-server before the next turn. See `docs/MCP_REGISTRY.md` for probe and compatibility limits.

#### `exec` lifecycle

Per-turn - symmetric with Claude CLI. `codex.ts buildArgs()` appends the two `-c` overrides whenever `WorkerConfig.clusterId` is set; codex spawns the MCP child for the duration of the `codex exec` invocation, both die together. The plan body + role hint + drained mailbox prologue ride through `WorkerConfig.appendSystemPrompt`, which `codex.ts` already folds into the prompt prefix at `${appendSystemPrompt}\n\n---\n\n${prompt}` shape (existing prefix-cache pattern). No new code path for that.

#### `app-server` lifecycle

Per-appserver-process - the MCP child lives for the full lifetime of the long-lived `codex app-server` child, NOT per-turn. Asymmetric with `exec` and Claude CLI. `CodexAppServerWorker.ensureStarted()` injects the `-c` overrides into the `codex app-server` argv at bootstrap; `currentMcpSignature` records the bootstrap context (cluster id, board attachment, codebase-memory index, account, Codex home, access mode, role, model, context policy and tool surface).

When the operator joins / detaches a workflow from a cluster mid-conversation, or another part of that context changes, the cached worker's `currentMcpSignature` no longer matches the signature computed from the next turn's config (`computeMcpSignature`). The dispatcher (`codex-appserver/index.ts acquireWorker`) detects the mismatch, retires the cached worker, and re-bootstraps with (or without) the MCP child wired in. Codex thread state survives via `thread/resume`, so the conversation continues unbroken - only the MCP wiring flips.

Per-turn injection (plan + role + mailbox prologue) flows through `beginTurn(prompt, appendSystemPrompt)` and lands in the `UserInput[]` payload's trailing text element. Same `${appendSystemPrompt}\n\n---\n\n${prompt}` shape as `exec`. App-server has a separate bounded 48 KB cluster fold because JSON-RPC stdin has no argv ceiling; this admits the full 32 KB maximum plan plus the small cluster blocks. The 16 KB cap remains on CLI transports. Repeating a large plan consumes thread context, so 48 KB remains a ceiling rather than becoming unlimited.

For Codex cluster members, the stable operator-assigned role, code-mode tool mapping, and derived Director operating contract also ride `developerInstructions` on `thread/start` / `thread/resume`. Role or model changes recycle the app-server child and resume the same thread so those developer instructions stay current. Mutable plan content remains per-turn input.

#### Code-mode models (gpt-5.6 and GPT-6 families) - cluster addendum

The gpt-5.6 models (sol / terra / luna) and the GPT-6 models (astra / sol / luna) run OpenAI's own multi-agent "code mode" harness: the model is `/root` in a team of agents, gets native `spawn_agent` / `send_message` tools, and its tool surface becomes a JS `exec` code cell. The arco-cluster MCP tools survive but move INSIDE the exec cell's `tools` namespace under `tools.mcp__arco_cluster__<tool>` - note **dash → underscore**, unlike Claude CLI's `mcp__arco-cluster__peer_send` wire name. A code-mode member told "use peer_send" can't find any such tool and defaults to the harness's own coordination surface. Fix: `turnEngine` folds `codexCodeModeClusterAddendum()` (`server/src/providers/codexCodeMode.ts`) into the cluster blocks for Codex members whose model the codex catalog (`$CODEX_HOME/models_cache.json` `tool_mode` / `multi_agent_version`) marks as code-mode - catalog-driven, fail-open on unknown. App-server additionally sets the role/tool mapping as developer instructions, preventing Codex's `/root` framing from outranking the Arco role. Verified prompt contract: `npm run smoke:astra-cluster-director`. See `docs/CODEX_GPT56_CLUSTER_INCOMPAT.md` for the integration contract.

#### Acceptance

- `npm run smoke:cluster-4` covers Codex `exec` cluster create + plan/role/peer round-trip; Codex `appserver` cluster create + plan/role/peer round-trip; mixed Native Claude + Codex `exec` cluster via REST.
- Real Codex CLI invocation (real Codex API spend) requires the manual recipe in DEVLOG.

---

### Interactive operator questions across transports

Claude Native Agent keeps its existing inline `AskUserQuestion` form. Codex
**app-server** captures `item/tool/requestUserInput` and async
`agentMessage { delivery: 'async', questions }` items. The installed 0.162.1
schema was inspected for these fields; older RPC requests without `isBlocking`
default to blocking. Vendored 0.128 bindings are extended narrowly at the reader.

Questions appear inline and under the composer's **? N QUESTIONS** button in
Agent and saved Chat. Multiple questions retain IDs, option descriptions,
freeform/secret flags and explicit submission (no default is automatically sent).
RPC answers return on the original request ID; async message answers enter the
normal user-message/steer queue while the original turn remains active. DISMISS closes a question without an answer. A phone push already sent cannot be recalled.
Permission/command approvals still use the existing deterministic declines.
Exec is headless and has no question/reply bridge; choose APPSERVER in CONFIG.

`codex-appserver/operatorQuestions.ts` owns bounded live handles (16 per worker)
and publishes structured `operator_question` states through a server-injected
publisher while the corresponding turn is active. Events persist through the normal workflow broadcaster; secret answers
are redacted before publishing. Incognito transport/privacy rules are unchanged.
RPC questions close on turn settlement or upstream `serverRequest/resolved`;
async message cards close when their own thread and turn settle. Explicit cancel, worker
retirement and connection death close pending handles. Dismissal returns empty answers on the original RPC before closing its card; a failed delivery leaves it pending. Late/duplicate replies
are rejected, and ordinary async replies cannot cross a changed provider/session.
Reconnect snapshots reconcile live questions and close orphaned replay cards
after a server restart. Pending cards stay hot within the existing 500-row cap.

Validation: `test:operator-questions`, `test:operator-questions-ui`, and
`smoke:operator-questions` (isolated source server + fake executable, never live
inference). Browser acceptance: `scripts/smoke/operator-questions-browser.py`
against isolated Vite with all API/WebSocket traffic stubbed.

## Antigravity CLI

Antigravity CLI runs the installed `agy acp` program for an interactive Agent tab or a saved Chat that uses tools. Enable it in Settings, then use LOG IN under Authentication or Connections. The provider owns one account-wide Google sign-in used by its tabs. The in-app flow shows the CLI's link and accepts the authorization code or return URL. A successful login command updates the sign-in status; after a server restart the status is confirmed by a successful usage check, in-app login or Gemini turn. Incognito is unavailable because the CLI retains its own conversation history.

Arco sends the submitted text and attachments. Standard cluster members also receive their current role, workflow ID, applicable Director contract, cluster policy and bounded shared plan on each work turn. Gemini Directors also receive the current open-work and wake snapshot when the shared Director path supplies it. Arco sends this context only to Gemini. When a workflow plan is attached, it adds a visible line naming the plan and its file; the line notes edits since the last successful turn. The first turn lists available Arco skills and their files in a collapsed conversation line. In Agent tabs and standard cluster members, Arco sends a fresh list on resume when the available entries change. Expand the line to read the list. The available list is recorded only after a successful turn. Each Gemini sub-agent start appears as a compact conversation line with its role and prompt. The CLI loads the project's `AGENTS.md` and `GEMINI.md` and its installed skills itself. TUNE MD defaults to `AGENTS.md`. Arco's workflow-scoped file and plan tools are available through MCP in Agent tabs, saved Chats and cluster members; members also get the cluster tools. In the Agent composer, use SKILLS to APPLY ONCE, RUN a built-in, or PIN TO TAB. Matching cluster pins also apply to Gemini. Pinned text is read on each work turn and omitted from the list of available skill files. Use the CLI to manage native skills. Native slash commands retain their provider behavior, and unattended scheduling remains unavailable.

For an optional native skill, review this example and save it as `.agents/skills/arco-cluster-tools/SKILL.md` in the project using [Antigravity's workspace skill layout](https://antigravity.google/docs/skills). It gives a member a short reference when asked to use the cluster tools.

```markdown
---
name: arco-cluster-tools
description: Use when asked to read Arco cluster mail or work with the shared plan or board.
---

Follow the role shown in the conversation. Use peer_read for assigned mail,
cluster_plan_read for shared requirements, and cluster_task_list for the
board. If a tool is unavailable, report which operation it prevented.
```

When Gemini asks a supported clarification in an Agent tab, saved Chat or regular cluster member, the question card pauses the turn. Pick or type an answer and select SEND ANSWERS to resume it. Optional fields can be left blank, including when every field is optional. DISMISS declines the question. STOP cancels the turn.

NORTH STAR and GOAL RUN are not offered for Antigravity; its turns do not use them. The /goal composer command reports that they are unavailable.

Only Gemini models advertised by the CLI are offered. Effort uses the ACP thinking level. Ordinary permission requests follow the tab's AUTO or SAFE setting. AUTO approves once. SAFE asks. Tool activity appears in the conversation. The same rules apply when a title or input describes a schedule, such as a Git commit message or peer mail.

Arco refuses the explicit `/schedule` command and permission requests that identify the built-in `schedule` tool. The refusal notice omits the arguments. The CLI can perform operations without requesting permission, so this guard covers requests sent to Arco.

After each turn, Arco records the finished filenames for that workflow and ACP session. On Linux, macOS and Windows, Outputs, ARTIFACTS and conversation links read the original on demand. Use Download in Outputs to keep a copy. Transcripts, uploads, scratch files, metadata sidecars, links and other sessions are excluded. See [Workspace Outputs](OUTPUTS.md).

For a saved Antigravity Chat, the working folder is `ARCO_HOME/chat-workspaces/<chat-id>`, separate from Chat history. OPEN FOLDER shows its files. Deleting the Chat also deletes this working folder; save wanted files elsewhere first. An Agent tab starts in its chosen working folder. The folder is a starting location, not a security boundary: with AUTO, tools can reach what the user's account can reach.

The ANTIGRAVITY row in Versions shows the installed and latest versions. Latest unavailable means the public release number could not be read. Selecting the row runs `agy update` and checks the installed version again. Hover, focus, tap or click G to open usage, including while sign-in status is unknown. A successful reading or Gemini turn updates G immediately. If usage is unavailable while sign-in status is unknown, select Open Connections to check the sign-in. Each opening reads usage again, and REFRESH also reads it. The previous reading remains visible while it updates. It shows the available model pools as percentage-used bars and reset times, or a fallback when usage is unavailable. COMPACT sends `/compact` to the current Gemini session and shows the provider's reply and any context measured during the command. Check the context meter after the next ordinary Gemini turn for retained usage. For Agent tabs, including regular cluster members, AUTO-COMPACTION sends the same command when a finished turn reports retained context at or above the selected threshold. After an attempt, Arco waits for a fresh reading more than five percentage points below the threshold before it can compact automatically in that session again. An isolated Gemini researcher uses manual COMPACT in its sandbox. Provider and Off leave the CLI's own policy in use.

If Gemini rejects an inline ICO from a tool, the warning can recur on the next text turn. If it keeps appearing, open HANDOFF, choose ORIGINAL WORKER, and select ROTATE in an Agent tab or a standard member outside Research. The same tab continues from a recap, and the earlier transcript and existing files remain available. For icon inspection, ask Gemini to use Arco's `read_file`.

Arco does not copy this sign-in or call Google for quota. ACP token and context usage are shown; remaining quota comes from the CLI usage command. A Gemini model can be a cluster member in any role; AUTO-PICKUP can wake it for eligible incoming mail in ordinary clusters. Mail from it waits for NUDGE (see [Gemini members](PROTOCOL_CLUSTER.md#gemini-members)). It can be a Research Director, and on Linux a researcher inside the worker sandbox with the separate GEMINI FOR RESEARCH sign-in, whose file Arco copies into the researcher's private home for each turn (see [Gemini researchers](RESEARCH.md#gemini-researchers)). This provider is not offered for reviewers. HANDOFF sends the saved document as the opening turn of a new Gemini ACP session. For ORIGINAL WORKER, the same Gemini model writes from the saved transcript in a fresh reply-only session. FRESH SUMMARIZER can also select Gemini. The writer runs in a temporary folder without Arco tools. The older `antigravity` provider remains retired and its saved work is not silently changed.

## Cursor

In the PROVIDERS panel, clicking CURSOR runs the existing `cursor-agent update`
command and probes that CLI again. It never runs npm or an installation script
as a fallback. The row uses the existing one-line update result and keeps a
separate CURSOR CHANGELOG link. An updater failure remains a failure even if
the old CLI still works; an unreadable version after the update is also a failure.

The update flag reads the dated version embedded in the public
[Cursor installer](https://cursor.com/install) as bounded text, without executing
it. A missing, malformed or unavailable value leaves the latest version unknown
and shows no flag; the update action still works. Date-stamped builds compare by
date. Different hashes on the same date have no known ordering, so they do not
produce an update flag. An unchanged version is called latest only when the
published version can be compared and confirms it.

ACP and print output decode UTF-8 across pipe chunks, preserving multibyte text and filenames. Cancelling native compression finishes its cancellation wait when compression settles; its fallback timer cannot kill a later turn.

`server/src/providers/cursor/` - a long-lived per-workflow ACP worker (`worker.ts`) driving
`cursor-agent acp` over the shared JSON-RPC transport (`providers/acp/acpJsonRpc.ts`), a per-turn wrapper + worker cache (`index.ts`),
a `cursor-agent models` catalog (`catalog.ts`), and a stateless `cursor-agent -p --mode ask` one-shot
for read-only primitives (`print.ts`). Cursor offers models through its own CLI. **This section covers auth recovery, usage, compression, the model picker and cluster membership.**
Chat tabs route Cursor to the `print` transport with transcript replay; Cursor is refused for
Incognito (its CLI has no ephemeral-session flag). Attachments: the ACP worker sends native `image`
content blocks when `initialize` advertises `promptCapabilities.image` (cursor-agent 2026.09 does);
`print` Chat uses fitted image copies through `--image`; documents arrive as decoded text.

### Sandboxed researchers and isolated members

Cursor applies its own sandbox only in print mode; its ACP mode ignores it. Researchers and
ISOLATED members on Cursor therefore never use the ACP worker: `providers/index.ts` routes them to
`isolated.ts`, which runs one `cursor-agent --print --output-format stream-json --trust --sandbox enabled`
process per turn inside Arco's checked Linux fence (`workers/cursorIsolatedLaunch.ts`) and continues the
conversation with `--resume <session>`. If a saved session cannot be resumed, the turn starts a new one
once and says so; a failed fence self-check never retries.

- **Settings.** The member's private home holds `CURSOR_CONFIG_DIR` (`~/.cursor`), rewritten before each
  turn with `sandbox: { mode: enabled, readBoundary: workspace, networkAccess: enabled }`, an allowlist of
  the two mailbox tools and a deny rule for `WebFetch(*)`. Cursor's sandbox keeps shell writes inside the
  workspace, and print mode rejects file-tool writes elsewhere. Cursor applies `readBoundary: workspace`
  only when one of its server-side feature flags is on and already loaded; otherwise its shell and Read
  tool can read everything the fence shows, including the member's private home with Cursor's settings
  (which name the Cursor account) and its own conversation store.
- **Approval.** No `--force`, `--yolo`, `--auto-review` or `--approve-mcps`; print mode cannot ask, so any
  tool call that is not allowed is rejected. The launcher accepts only `--model` and `--resume`.
- **Mailbox.** The scoped mailbox is a user-level `~/.cursor/mcp.json` in the private home. Cursor does
  not ask to approve user-level servers, and the sandboxed agent cannot change the file.
- **Web.** Cursor's web search runs on Cursor's servers and would bypass Arco's web filter, so
  `autoAcceptWebSearch` is on only while the member's web switch is on. Web fetch stays denied; pages are
  fetched with the shell through the filtered proxy. With web off the proxy admits only `api2.cursor.sh`
  and subdomains of `cursor.sh`.
- **Sign-in.** Cursor issues one 60-day session token, stored as both access and refresh token. The pass
  is a read-only copy of that token in a mounted directory. Cursor reads it once at start; when the agent
  reports its start, before the model can call a tool, Arco empties the pass, and a failure stops the turn.
  The token then remains only in the agent process's memory, which its tools cannot read.
- **Fence.** The fence hides `newuidmap` and `newgidmap`, which cannot work inside it and make Cursor's
  sandbox helper fail. The preflight also starts the helper with a workspace-only policy and requires it
  to deny reads outside the workspace before the agent starts; this proves the sandbox works in the fence,
  not which read boundary Cursor chooses. Cursor 2026.11.22 or later is required; because Cursor updates
  itself, the preflight before every turn is the guard that fails closed, not an exact version.
- **Sub-agents.** A `Task` sub-agent runs inside the same fence, and Cursor applies its sandbox to
  the sub-agent's shell. The sandbox permits workspace writes and restricts home writes, outer-home access
  and web access when web is off.

### Auth and stale ACP recovery

`GET /api/auth-status` reads the Cursor session fresh (`providers/cursor/authToken.ts`): the CLI's own
`auth.json` first (`$XDG_CONFIG_HOME/cursor` on Linux, `%APPDATA%\Cursor` on Windows, `~/.cursor` on
macOS), then `~/.config/cursor/auth.json`; on Linux, when that file holds only
`{"storedIn":"os-secret-store"}`, the desktop keyring through `secret-tool search` (service
`cursor-credentials`, account `cursor-user`, never unlocking, nothing cached); on macOS, the login
keychain. A locked or unreadable keyring sets `probeFailed`, so the status reads unknown, not signed
out, and the top-bar X opens Connections. Each workflow's long-lived
`cursor-agent acp` child keeps the credentials and CLI binary it started with. A successful
`cursor-agent login` or CLI update therefore does not repair an already-running ACP process by itself.
Cursor reports this condition as the ordinary assistant text `Please sign in to continue`, not as an
ACP error. `CursorAcpTurn` narrowly recognizes that exact response, withholds only its short candidate
prefix from the normal stream, emits `[AUTH:cursor]` for the shared inline re-login UI, and disposes the
cached worker. After the operator completes login and resends, `acquireWorker` starts the current CLI
with the current credentials and attempts the normal `session/load` resume. Any longer answer that only
mentions signing in falls through as normal assistant text.

Connections > Cursor, and LOG IN on the CURSOR (ACP) row in Settings, run `cursor-agent login` inside Arco (`authLoginSession.ts`, with
`NO_OPEN_BROWSER=1`) and shows the link it prints; the CLI finishes on its own once the page confirms.
When the Settings flow finishes, Arco runs the same explicit check as Connections
(`client/src/utils/providerStatusCheck.ts`) and publishes it to the shared status.
`POST /api/auth-login?provider=cursor` still returns the terminal command as a fallback; on Linux
it is `env -u DISPLAY -u WAYLAND_DISPLAY NO_OPEN_BROWSER=1 cursor-agent login`, so a desktop terminal
writes the sign-in to `auth.json` instead of the keyring. The RE-LOGIN card in a conversation requests
`inApp=1` and shows the same in-app flow (sign-in link, progress, terminal command behind a toggle). It
leaves the original conversation and its draft untouched and replays nothing.

On Linux, `cursor-agent` reads the keyring only when its process has a session bus and `DISPLAY` or
`WAYLAND_DISPLAY`; otherwise it reads `auth.json` alone and reports "Not logged in". An Arco service
usually has a bus and no display, so any `cursor-agent` use in a desktop terminal, which moves the
sign-in into the keyring, used to break Cursor in Arco. `providers/cursor/agentEnv.ts` now builds the
environment of every signed-in `cursor-agent` child (ACP workers, print turns, the catalog,
`cursor-agent status`, the Cursor Smart pickup evaluator). When `auth.json` says `storedIn`, a session
bus exists and no display is set, it adds the display of this user's own running desktop session: the
lowest `wayland-N` socket owned by the user under `XDG_RUNTIME_DIR`, else the lowest `/tmp/.X11-unix/XN`
socket owned by the user. Only a display name is passed, never a token. A sign-in kept in `auth.json`
gets no display, so Arco never makes `cursor-agent` move file tokens into the keyring. When the sign-in
is in the keyring and no desktop session is found, the Cursor status reads not signed in with a message
that offers LOG IN. Isolated members and researchers are unaffected: they receive the token through the
pass-through file and run `cursor-agent` in file mode.

A readable token is not proof of a working sign-in. `providers/cursor/authState.ts` remembers the last
rejection (`Authentication required` from `session/new`, the sign-in reply above, a `401` from the usage
API, or an authentication error from the catalog refresh) with a fingerprint of the token it was seen
with. While that token is unchanged, the Cursor status reads not signed in with `signInRejected` and
Connections offers Sign in again; a new token (a fresh login) clears it. Status polls make no network
call; the explicit Connections check also runs `cursor-agent status` once.

Sign-in failures never count toward the start-failure breaker in `index.ts` (three failed starts in a
row stop a tab from retrying until HANDOFF): they show the `[AUTH:cursor]` sign-in notice instead, so
signing in again and resending is enough. A start that fails also ends its `cursor-agent acp` child.

### Model selection

`cursor-agent acp` ignores `--model`: every `session/new` reports `currentModelId: "default[]"`,
whatever was passed (captured in `providers/cursor/fixtures/acp-models.json`). ACP advertises one id
per model, carrying the settings saved for that model in the Cursor CLI, for example
`grok-4.7[context=256k,reasoning_effort=high,fast=true]`, and `session/set_model` and
`session/set_config_option` accept only those ids. The catalog that Arco's picker shows lists every
variant separately (`grok-4.7-medium`, `grok-4.7-high-fast`).

After every `session/new` and `session/load`, and whenever the CONFIG model changes, the worker maps
the catalog id to the advertised id by model name, effort, fast and thinking (`modelMap.ts`), selects
it with `session/set_config_option` (or `session/set_model` on a CLI without it) and checks the
returned `currentValue`. When the advertised id carries other settings than the chosen variant, the
session runs that variant and a notice names both models and how to change the saved setting (choose
the variant once in the Cursor CLI with `/model`, then HANDOFF). A model Cursor does not offer, a
refused or an unconfirmed switch also produce a notice naming the model the session runs on. The model
chip shows the effective model. Selecting a model over ACP also saves it as the Cursor CLI's default
model. The print transport passes the catalog id with `--model`, `auto` included, so a chat on Auto
does not run the CLI's saved default. The Smart AUTO-PICKUP Cursor evaluator selects and confirms the
exact model the same way and refuses (`startup_model_unavailable`, `startup_model_unconfirmed`)
otherwise.

### Usage

Cursor's ACP `result` carries **no per-turn tokens**, so Cursor never emits `primary_turn_token_usage`
and never appears in the per-project Usage aggregation. Instead `server/src/cursorUsage.ts` polls the
**authed dashboard API** (`GET /api/cursor-usage`, 3-min cache; reads the session fresh each poll as in Auth above, decodes the JWT `sub`, builds the `WorkosCursorSessionToken` cookie) for month-to-date charged-$
+ token totals + per-`kind` counts + the `get-hard-limit` `hardCapped` flag. The client polls it into the
`cursorUsage` store field and renders `CursorUsageCard` at the top of the Usage tab - it shows even when
the per-project aggregation is empty (Cursor-only projects have no per-turn events). The card is labelled
"· polled · not live" so a blank in-tab live meter reads as expected, not broken. `401/403` →
`needsLogin` + a pointer to sign in from Connections.

The worker header deliberately renders **`CTX: Cursor-managed`**, not an invented percentage. Cursor's
ACP adapter currently returns only `{ stopReason }` from `session/prompt` and emits neither per-turn
usage nor the standard `usage_update { used, size }` notification, even though the ACP schema knows
those optional shapes. Dashboard events are billing totals across internal calls, not a retained
prompt snapshot, so they are not a valid substitute for context fill.

Incomplete Cursor usage pages never appear as complete monthly totals. A page cap or an early end before the reported event count makes the snapshot unavailable with an incomplete-usage message and a dashboard link.

### Context compression

Cursor automatically summarizes older history as its context fills. Arco also exposes an idle-only
**COMPACT** button (and `/compress` composer shortcut) that invokes Cursor's documented native
`/compress` command against the live ACP session. `CursorAcpWorker.compressConversation()` sends it as
the **entire single text block** in `session/prompt`: it must not pass through `beginTurn()`, because
that path prepends north-star + cluster plan/role/doctrine and Cursor would treat the resulting text as
an ordinary model prompt instead of a slash command. `available_commands_update` is cached outside an
active turn; when Cursor has supplied an authoritative snapshot, Arco refuses rather than guessing
if `compress` is absent. The underlying Cursor session persists the summary. Arco records the action
through the existing `ctx_action` + system-notice compact path; Handoff remains the clean-session escape
hatch. Cursor has no Arco auto-handoff: ACP does not report Cursor's own compressions, so Arco cannot count them.

**Included-allocation gauge.** `cursorUsage.ts` also GETs `/api/usage-summary` (the endpoint the Spending
page calls) → `CursorIncludedUsage` (`used`/`limit`/`remaining` cents, `totalPercentUsed` /
`autoPercentUsed` / `apiPercentUsed`, billing-cycle bounds, on-demand state). `CursorIncludedGauge`
(`client/src/components/CursorIncludedGauge.tsx`) renders it as an "Included in Pro - $X / $Y · resets ..."
bar in BOTH the Usage-tab card and the header-dot hover. The bar fill uses Cursor's own blended
`totalPercentUsed` (Cursor weights first-party vs API differently - it is NOT `used/limit`), so the gauge
matches cursor.com exactly rather than a synthesized percentage. The compact header-dot variant additionally
shows Cursor's **Other Models** quota as a separate bar driven directly by `apiPercentUsed`. Absent (endpoint drift) → the card falls
back to the charged-$/hard-cap line. The allocation denominator comes from `/api/usage-summary`.

### Model catalog & family × effort picker

`cursor-agent models` returns **family × effort × flag** permutations as a flat list
(e.g. `gpt-5.3-codex-high-fast`, `claude-opus-4-8-thinking-xhigh`).
The picker groups by family and offers only the efforts/flags that exist for the chosen family. The
grammar is genuinely irregular - do not "simplify" the parser without re-checking `cursor-agent models`:
effort is a trailing token OR absent (bare id = the family's default slot); `gpt-5.5` spells extra-high
as two tokens `-extra-high`; `-fast` is trailing everywhere except grok (`grok-4.5-fast-xhigh`, mid-id);
`-thinking` sits before the effort for opus-4-8 but after it for sonnet-4.6; a family name can itself end
in an effort word (`gpt-5.1-codex-max` is a family, `-max-low` = that family at low), so only ONE
trailing effort token is ever stripped; `(NO ZDR)` is a per-family display property (fable), not a
selectable variant. `minimal` counts as an effort (`muse-spark-1.3-minimal` belongs to the Muse Spark family).

**Models the text list leaves out.** `cursor-agent models` can omit models that Cursor sessions offer. Each ACP session's `availableModels` is passed to `catalog.ts` (`noteAcpModels`) and saved as `cursor-acp-models.json` in the Arco home. `getCursorCatalog` adds every advertised model with no variant in the text list as one entry: its ACP base name as the id (`glm-5p3`, which `modelMap.ts` resolves to the advertised `glm-5p3[reasoning=high]`) and a readable name (`GLM 5.3`). No ACP session is started only to read the list, so such a model appears once a Cursor session has run on the machine. When names are compared, a leading `cursor` word is ignored on both sides: the text list writes `cursor-grok-4.6-high`, ACP writes `grok-4.6[...]`.

- **Parser (`shared/src/protocol/models.ts`).** `parseCursorModelId(id) → {family, effort, fast,
  thinking}` (pure, total - unknown ids degrade, never throw); `buildCursorModelIndex(models)` groups the
  catalog into `CursorFamily[]` (label = word-common-prefix of member display names, so grok's offset
  effort labels don't corrupt it) + a `byKey` resolve map; `resolveCursorModelId` / `cursorEffortsFor`
  read it back. **The load-bearing rule: the UI never *synthesizes* an id - it looks up the exact id the
  catalog advertises.** Proven by `cursorModels.test.ts` (`npm run test:cursor-models`): parse is
  injective over the full live catalog (no two ids collide on a selection key) and every id round-trips
  (`resolve(parse(id)) === id`). So it's structurally impossible to send `xhigh` when the operator picked
  `high`.
- **UI (`client/src/components/CursorModelSelect.tsx`).** Drop-in for the old flat `<select>` - identical
  `{value: catalogId, onChange: (catalogId) => ...}` contract - rendering family `<select>` × effort
  `<select>` × FAST / THINK chips (+ NO-ZDR badge, + an "Auto picks model & effort" note when family is
  `auto`). Toggling a flag that removes the current effort snaps to the nearest real one. Wired into all
  six pickers (WorkflowCreator primary, ConfigTab live-swap, SpawnDialog, TerminalInput composer popover,
  cluster AddWorkerSection + ClusterMembersSection). `config.model` still stores/sends the exact flat id,
  so the worker + persistence are unchanged.
- **Effort chip honesty.** The Cursor worker's `resolveModelId()` ignores `config.primaryEffort` (effort
  lives only in the id), so `PrimaryStatus.tsx` reads the effort **back out of the resolved id** for
  Cursor and hides the chip for `auto` / bare-default ids - never the stored `primaryEffort`, which would
  be a lie.

### Cluster mode

Cursor is a `ClusterMemberProvider` - a Cursor member can hold any role at any model. Its peer tools
ride a mechanism unique among the providers: an **in-process loopback StreamableHTTP MCP server**, not
the stdio child Claude-CLI/Codex members spawn. Cursor ACP advertises `mcpCapabilities:{http:true,
sse:true}` and **no stdio** (spike-8; a stdio `mcpServers` entry was accepted but never called), so a
network transport is mandatory. The bridge uses streamable HTTP.

- **Shared tool factory.** The arco-cluster tool set (6 peer/plan tools + 11 board-gated task tools)
  was extracted from the stdio child into `server/src/mcp/clusterMcpTools.ts`
  (`registerClusterTools(server, ctx)`). Both the stdio child (`clusterMcpServer.ts`, for Claude-CLI /
  Codex) and the loopback manager (`clusterMcpLoopback.ts`, for Cursor) call it - one source of truth
  for the tool names + descriptions + REST wiring, so they can't drift.
- **Per-member listener.** `clusterMcpLoopback.ts` stands up one HTTP listener **per member**
  (workflowId) bound to `127.0.0.1:<ephemeral>` at an unguessable `/mcp/<random-token>` path,
  stateless-per-request (a fresh `McpServer` per request reads the current mutable ctx, so a mid-life
  task-board attach/detach is reflected on the next tool call). Not per-cluster: `peer_send` stamps
  `from: workflowId`, so each member needs its own baked identity - and N Cursor members can't share a
  URL. `cursor/worker.ts` calls `ensureClusterLoopbackMcp` at bootstrap when `config.clusterId` is set,
  injects `{type:'http', name:'arco-cluster', url, headers:[]}` into both `session/new` and
  `session/load` `mcpServers`, refreshes ctx each `beginTurn`, and `closeClusterLoopbackMcp` on dispose.
- **Plan/role/doctrine.** Folded into `appendSystemPrompt` via `turnEngine.ts` `needsStringFormCluster`
  (which already listed `'cursor'`), same as Claude-CLI / Codex - string-form, not a forced
  block. Cursor is not a local provider, so it does NOT go through `buildLocalClusterSystemPrompt`.
- **Model→provider inference** (`clusterHandlers.ts`). Bare `auto` + `grok-*` → `cursor`. Because Cursor
  **proxies** the claude-\*/gpt-\*/glm-\* families, those prefixes can't distinguish Cursor by id, so
  `resolveClusterOverrideProvider` skips the provider/model-mismatch check when the operator explicitly
  picked `cursor` (a Cursor member on a proxied model id is legit, not a mismatch).
- **Fresh-only (v1 limitation).** A Cursor member must be spawned already inside the cluster - its
  `session/new` carries the loopback URL at bootstrap, and `mcpServers` is fixed there. A standalone
  Cursor tab added via `AddWorkerSection`'s EXISTING mode is deliberately **excluded**: joining it would
  produce a mute member (session opened without the MCP). Fresh members (cluster creator + FRESH-spawn)
  work immediately.

**Smoke:** `npm run smoke:cursor-phase-6` (4/4 headless - no metered turns): resolver + inference, the
board-gated factory (6 vs 17 tools), and the loopback lifecycle (ensure → tools/list over a real
StreamableHTTP MCP client → idempotent re-ensure same URL, board-attach flips 6→17 → close tears the
listener down).

---

## Ollama

Settings > Providers and models > Sign-in, accounts and local endpoints offers an off-by-default small-context tool selection for all Ollama cluster members. It retains file, shell, mailbox, cluster plan reading and board reading. It omits WebSearch and WebFetch, board and plan changes, and other tools; the member receives a notice on each affected turn. Standalone Agent tabs and Chats keep their existing tools. The setting takes effect on the next turn.

Stateless local replay keeps the brief and later exchanges after a completed handoff, without reintroducing the archived prefix. Failed or cancelled handoffs preserve earlier context. Messages containing literal USER or AGENT role labels use a tagged JSON-string representation internally so those lines, their whitespace and their backslashes stay inside the original message. Existing plain rendered transcripts remain readable.

`server/src/providers/ollama.ts` + `server/src/providers/ollamaTools.ts`. Pure HTTP, no subprocess.

> **Operator health readout.** The System modal's **Models** tab (A3 - `docs/DIAGNOSTICS.md`  Local model health panel) surfaces the resolved base URL, reachability, installed-model count + names, and the daemon version for Ollama, reusing `probeOllama()` / `getOllamaBase()`. Read-only, operator-triggered.

### Spawn

`fetch(\`${OLLAMA_URL_BASE}/api/chat\`, { method: 'POST', body: JSON.stringify({ model, messages, stream: true, keep_alive: '10m', tools }) })`. No subprocess; the response is an NDJSON stream. Fitted image attachments ride the final user message's `images` field when the model reports vision support; otherwise the message contains an image note. Documents and notebooks provide decoded text with source-path labels in Agent tabs and name labels in Chat, while other binaries provide a note.

**Image fitting.** `providers/attachments.ts` uses the shared portable decoder
for upload copies. It fits images within 2,000 pixels per side and 5 MB base64,
including large GIFs. ImageMagick and macOS sips are optional accelerators.
Project files and their text references remain unchanged; derived model copies use
PNG or JPEG as needed. Managed JPEG and PNG uploads follow the replacement
policy below before model fitting. Path-based adapters select a copy through
`modelImagePath` or `awaitModelImage`. Claude Native prepares typed attachment
content through `readFileContent` directly. See
[Native file reads and attachments](#native-file-reads-and-attachments) for
formats, document ranges and decoder limits.

`OLLAMA_URL_BASE` defaults to `http://localhost:11434`. Override it with the env var. `settings.ollama.baseUrl` supports DD12 config-value interpolation (`!cmd ...` runs a command; `${ENV}` reads an env var) through `resolveConfigValue`, so the endpoint can be derived at resolve time. `keep_alive` is per request (`'10m'`), long enough for consecutive turns and short enough to return VRAM when a tab is idle; see Quirks.

### Multi-backend routing + resilience

`server/src/providers/ollamaResilience.ts` is the decision surface; `ollama.ts` owns the fetch/parse. The chat path can fan out across **multiple Ollama daemons** that serve overlapping model sets. The optional `modelHostMap` can pin specific models to a configured backend. Backend selection uses Arco's local resilience logic; no external router package is required.

**Config (`settings.ollama`, settings-file-only - no HTTP endpoint in v1):**

```jsonc
"ollama": {
  "baseUrl": "http://localhost:11434",          // legacy single-backend (still works)
  "backends": [                                  // multi-backend routing - supersedes baseUrl for chat when non-empty
    { "baseUrl": "http://127.0.0.1:11434", "weight": 3, "label": "primary" },
    { "baseUrl": "http://127.0.0.1:11435", "weight": 1, "label": "secondary" }
  ],
  "modelHostMap": { "qwen3-vl": ["primary"] } // optional affinity hint (model to backend labels)
}
```

Each backend: `{ baseUrl, weight?, enable?, label?, tailscaleHost? }`. **Back-compat (degenerate one-backend case):** when `backends` is empty/unset the provider synthesizes a single backend from the `baseUrl`→`OLLAMA_URL_BASE`→localhost cascade - an operator who never configures `backends` sees IDENTICAL behavior to the previous single-backend setup.

**Selection** (`selectBackend`): weighted-shuffle (cumulative-weight roll, RNG injectable for tests) over the *healthy* backends that serve the requested model. Per-backend model knowledge comes from a one-shot `/api/tags` fan-out per turn ∪ the `modelHostMap` hint (the hint only narrows). Unknown serves-model (probe failed / not fetched) is treated optimistically. The chosen host + reason land in `events.jsonl` via `system_notice`.

**Per-backend num_ctx (backend-specific probe):** the trusted num_ctx ceiling is probed on the *chosen* backend's `/api/show` - a model can be loaded with a different window per host. The result event's `modelContextWindow` reflects the host that produced the answer.

**Cooldown** (`reportFailure`): reactive, SHORT TTL - 12s remote / 6s local (a restarting local daemon recovers fast; rate-limit `Retry-After` honored up to 60s). Lazy recovery, no background prober. **Load-bearing: never cool the only/last healthy backend** (the `cooldown_skip_last` guard - see GOTCHAS).

**Retry/failover** (`backoffMs`): on a retryable error, re-select. **Instant zero backoff when a healthy peer exists**; jittered exponential (`0.5·2^n` cap 8s + ≤0.75s jitter) only when forced onto the last/only host. Retryability table (`classifyOllamaError`): conn errors (refused/timeout/reset/DNS) + 5xx/429 = retryable+cool; 4xx incl. 400 context-overflow = neither (400 is the transcript's fault - context-window fallback owns it, not a cooldown). A mid-stream drop *after bytes were emitted* does NOT fail over (would double-emit) - it surfaces as terminal.

**Connect and stream-start timeouts:** before each chat request Arco probes `GET /api/version` under `OLLAMA_CONNECT_TIMEOUT_MS` (default 3 s; `ARCO_OLLAMA_CONNECT_TIMEOUT_MS` accepts 500-30000). A dead host fails in about 3 s instead of hanging. Once the daemon answers, the `/api/chat` response headers get `OLLAMA_STREAM_START_TIMEOUT_MS` (default 180 s; `ARCO_OLLAMA_STREAM_START_TIMEOUT_MS` accepts 5000-600000), long enough for a cold model load. Decoding is not time-limited after the headers arrive. Both timeout aborts carry `CONNECT_TIMEOUT_MARKER`, so they are classified retryable and stay distinct from an operator abort.

**Tailscale fallback (BEST-EFFORT):** on a DNS failure (`ENOTFOUND`), `resolveViaTailscale` shells out (`execFile`, argv-only, no shell) to `tailscale status --json` to resolve the host to its tailnet IP and retries once against the IP. **Cross-platform:** tries `tailscale` on PATH + `/usr/bin/tailscale` (Linux) + the macOS app-bundle path; tight 2.5s timeout; **fails soft** - a missing/erroring Tailscale never breaks normal operation. Loopback hosts are never tailscale-resolved.

### Per-model param presets

`server/src/providers/ollamaParams.ts` is the typed cast/allowlist boundary every request's params flow through (ported from open-webui `apply_model_params_to_body_ollama`). A persisted `ollamaParams` blob lives on `WorkflowConfig` / `WorkerConfig` / `WorkflowMeta` and rides `UpdatePrimaryConfigMessage`, so an operator's per-tab params survive restarts and live-edit from CONFIG without a respawn. Absorbs Hardening (`num_ctx`).

- **`OLLAMA_PARAM_SPEC`** - the allowlist table. Each key carries a `placement` (`'options'` vs request `'root'`) and a fail-closed `coerce`. Allowed keys: `num_ctx, keep_alive, num_gpu, temperature, top_p, top_k, min_p, num_predict, repeat_penalty, repeat_last_n, seed, num_batch, num_thread, num_keep` (plus `stop`). Anything unmapped is **dropped** (prevents Ollama "invalid option" warnings); a value that fails to coerce is dropped, not guessed. `keep_alive` lifts to the request root; sampler/`num_ctx` keys go under `options`.
- **Trusted-only `num_ctx` (`clampNumCtx`).** The operator may type `num_ctx` in the UI, but it is **clamped to the probed Modelfile ceiling**, or the architecture maximum when no Modelfile value is available. If neither trusted ceiling is known, the override is **omitted entirely** and the daemon chooses its value. multi-backend routing re-probes this ceiling on the *chosen* backend per turn.
- **CONFIG-tab ADVANCED PARAMS.** Collapsed-by-default section exposing the `OLLAMA_PRESET_UI_KEYS` menu (`num_ctx`, `keep_alive`, `num_gpu`, `temperature`); the rest live in the raw JSON blob for power users. Each turn emits a `system_notice` of the effective keys so the applied preset is visible in `events.jsonl`.

The applied `options` envelope is the **single insertion point** and is prefix-cache-load-bearing - see GOTCHAS.

### Structured output via `format`

`server/src/primitives/reviewSchema.ts` routes the Review primitive's structured verdict through Ollama's sampler-constrained `format` field instead of regex-scraping free text - the single biggest reliability win for small models inside primitives. `OllamaChatRequest` gains a top-level `format` field (a JSON schema), **mutually exclusive with `tools` on the wire** (`format` is only sent when no tools are advertised - `format` suppresses `tool_calls`).

- **`REVIEW_FORMAT_SCHEMA`** - a deliberately small enum-locked schema: `verdict` ∈ `PASS|MINOR|BLOCKING`, finding `severity` ∈ `info|warning|error`, every property `required` so the sampler can't drop a field. `enum` on verdict + severity is what kills the single biggest source of verdict-detection misses.
- **Two-phase reviewer (open-webui pattern).** The reviewer tool-loop runs free (native tools), then ONE schema-constrained synthesis turn produces the guaranteed-valid JSON; the verdict badge / on-disk artifact / findings are reconstructed straight from it (`StructuredReview`), no re-scrape.
- **Ollama-gated.** No other provider exposes a sampler-level `format`; the free-text fallback is preserved for them. `parsePlan` is deliberately left as deterministic human-text parsing (the plan body is operator prose, not model output).

### Token accounting

`server/src/providers/ollamaTokens.ts` tracks per-workflow input-token fill so the CTX bar lights up for Ollama and gives context compaction and context-window fallback a fill signal to gate on.

- **Ground truth** is Ollama's `prompt_eval_count` on the `done:true` line (the actual prompt count the daemon saw) → carried on the result event as `lastPromptTokens`.
- **`estimatePromptTokens`** is the forward-looking pre-turn token estimate. The pre-turn notice reports tokens only. It **counts tool-call arguments** (a tool-only assistant turn has `content:null` with the whole payload in `tool_calls[].function.arguments` - naïve counting undershoots ~20-30% and the compaction gate goes blind), plus tool results and the advertised tool schemas (sent every turn).
- Compaction estimates first apply the serving model's vision support and request image budget. Admitted images use pixel dimensions through the same pure helper as Native context management. Compression size does not alter this visual estimate. Unknown or incomplete headers use a bounded conservative image cost. The daemon's later `prompt_eval_count` remains the measured context figure.
- Reuses the existing `ContextUsageMessage` → CTX bar; the denominator is the per-backend probed `num_ctx` (`OLLAMA_DEFAULT_WINDOW` = 2048 fallback). Context compaction reads `context_usage.percentOfWindow` (post-turn) + `estimatePromptTokens()` (forward-looking) to decide whether to compact.

### Auto-compaction

`server/src/providers/ollamaRecovery.ts` ports `llamacppRecovery.ts`'s auto-compaction to Ollama, adapted to the stateless-per-turn worker shape. Persists an `ollama_compacted` event (before/after byte + token counts) to `events.jsonl` so replay re-seeds correctly and transcript review shows where history was cut.

- **Saved and request-only settings.** Without a worker, cluster, or Provider policy, hard compact at **0.85** fill (`ARCO_OLLAMA_COMPACT_THRESHOLD`), early **0.75** warn-only `system_notice` (`ARCO_OLLAMA_COMPACT_WARN`) suggesting Handoff before the lossy local summary fires, max **1** auto-compaction per operator turn. Because the Ollama worker is stateless per turn, `maybeCompact` fires at the **front edge** of `run()` (before the tool-loop). (llama.cpp no longer compacts; it only warns.)
- **Request-only transform (Chat).** Keep the leading system block + current turn + last-10 messages verbatim (`ARCO_OLLAMA_COMPACT_KEEP_LAST`); summarize the older half on the utility-model summarization seam (`runUtilitySummaryJob`); deterministic structural digest (`deterministicDigest`) when the summary call returns `null` - **fails open, never closed**.
- **Tool-message invariants (load-bearing - see GOTCHAS).** `sanitizeToolMessages` repairs/drops the orphaned `role:'tool'` / dangling `tool_calls` a front-cut creates (Ollama pairs positionally - no `tool_call_id`). `truncateToolCallArgs` shrinks an oversized single tool turn to a `{_truncated_for_context: N}` placeholder, preserving name/type so pairing survives.
- Scoped **out** of utility JSON formatting one-shots; defers to context-window fallback on unknown-window or at-keep-tail-floor.

Ollama Agent tabs use durable compaction with their effective worker, cluster, Provider, or saved global policy; see [Auto-compaction policy](SETTINGS.md#auto-compaction-policy). Confirmed inputs are recovered individually from the matched execution prefix, even when multiple inputs were delivered together. A later cut preserves the prior recap and appends a recap of the new span. Operator text and historical recaps carry distinct labels in the live and replayed seed. Utility compaction reserves space for both before trimming evidence. If the retained information exceeds the budget, the cut stops before that boundary and Arco explains any deferral.

On an Ollama Agent tab, COMPACT starts on click. During a turn, one request waits for that turn to finish. The tab shows progress and, after saving a validated recap, estimated history use before and after. Estimates omit the next turn's new prompt, instructions and tools. Arco checks the selected Ollama host for the model's effective window, using the loaded window when needed. If it cannot establish the window, the notice gives a token estimate without a percentage and tells how to retry. Manual COMPACT and turn-start auto-compaction summarize the folded prefix in bounded chunks, oldest first, so a history that already exceeds the window still folds. The replay seed has a fixed budget: at most 16,000 bytes and about a quarter of the window, saved with the boundary as `continuityBudget`. Folded operator messages stay verbatim in the original order while they fit beside the recap. Past that, the newest stay verbatim, the first message (usually the task) and the newest of the rest are clipped, and older ones live only in the recap; their full text goes to the summarizer when they leave the verbatim records. When the prior and new recaps outgrow the budget, the utility model rolls them into one recap, and a deterministic fit keeps the opening and newest notes when it is unavailable. The cut keeps the last messages set by KEEP LAST while there is headroom; when the recent messages themselves hold the context, the retained tail steps down to 4, 2 and then 0 messages, always at whole executions. After a failed or ineffective automatic attempt, Arco retries once the reading drops five points below the threshold or another turn completes. Boundaries saved by earlier versions replay unchanged; one too large for the window is replaced by a bounded recap of the raw history on the next cut. The original transcript is kept. Auto-compaction Off continues to use a valid recap, including after resume. Ollama Chat still compacts within the next request.

### Context-window fallback

`server/src/providers/ollamaCtxFallback.ts` `planCtxEscalation` - on a detected overflow, re-dispatch to a larger window instead of failing. Builds on multi-backend routing. Emits a `context_window_fallback` `system_notice` (from→to). **Escalate, don't re-compact** - context compaction owns the transcript; this is the escape hatch when even compaction isn't enough or a bigger window exists.

- **Order:** (1) `numctx_bump` - same backend/model, request the **full probed ceiling**, only when it's `>` the failing window; (2) `peer_backend` - a different backend whose probed window for the same model is known-larger.
- Reuses multi-backend routing's `contextOverflow` classification (only explicit context-overflow detail in a 400 triggers widening; unrelated 400 errors remain validation failures). Bounded re-dispatch (default 2 hops, `MAX_CTX_ESCALATIONS`; `ARCO_OLLAMA_CTX_MAX_ESCALATIONS` accepts 1-4; no re-pick), with a mid-stream guard so a re-dispatch can't double-emit.

### Relevant-tool subsetting

`server/src/providers/ollamaToolSubset.ts` (pure) caps the advertised tool catalog so large schema payloads don't degrade small-model tool selection (Hardening 7 - heuristic, no embeddings).

- **`OLLAMA_CORE_TOOLS`** = `Read/Grep/Glob/Bash` (+ cluster peer/plan tools when the workflow is a member) - never trimmed. The remainder is ranked by term-overlap relevance against the **stable system-block signal** (not the volatile last message - see prefix-cache invariant in GOTCHAS), capped at **9** (`ARCO_OLLAMA_TOOL_CAP`, floored at the core size), plus a separate allowance for the advertised cluster coordination tools.
- Computed **once per turn** from a stable signal → byte-identical `tools[]` across turns = prefix-cache-safe. Passthrough below the cap; disable entirely with `ARCO_OLLAMA_TOOL_SUBSET=0`. The chosen subset is logged to `events.jsonl`.

### Capability-gated tool handling

`server/src/providers/ollamaFencedTools.ts` makes non-tool-capable models agentic via a fenced JSON-object protocol, superseding Hardening Arco's fenced fallback.

- **`resolveToolMode`** gates on the model's probed `tools` capability (`/api/show`): `'native'` (advertise `tools[]`, parse native `tool_calls` - behavior before native tool-call support for capable models), `'fenced'` (inject the protocol, parse fenced blocks), `'none'` (no tools - no cwd / one-shot / structured `format`). Override: `ARCO_OLLAMA_TOOL_MODE = auto|native|fenced`.
- **Protocol.** A ` ```tool ` / ` ~~~tool ` fenced block holding a JSON object, folded **into the system block** (prefix-cache-stable + counted by the context-fill estimator for free - the fenced-prompt text rides every request where native schemas would). `buildFencedToolPrompt` is a **pure** function of the (already-subsetted, already-stable) tool list.
- Only explicit `tool` fences or recognized tool-call shapes request an action. Ordinary code and JSON examples remain answer text; malformed explicit tool blocks still return an argument error. `cluster_plan_tick` stays callable because changing a checkbox is a mutation, while plan readers remain injected context.
- Robust parser (fence → brace-slice → key-drift → bare-JSON fallback, with `argError` feedback). Parsed calls reuse the native `dispatchToolCalls` path; results are reframed as labeled `role:'user'` messages. The action-vs-context split: context-reader tools stay prompt-injected rather than exposed as callable tools.

### Model-lifecycle console

Turns "why did my model unload / why is VRAM full" into visible operator state. Two endpoints + a CONFIG-tab section.

- **`GET /api/ollama-ps`** - on-demand poll that fans `/api/ps` across the configured backends, fail-soft per backend (a down host shows `reachable:false` + an error, never crashes the aggregation), with the router connect-timeout and a `cooling` flag mirroring the resilience cooldown Map. Each loaded-model row carries `secondsUntilExpiry` (computed server-side from the RFC3339 `expiresAt`; `null` = forever-loaded) + `sizeVram` / `size`. See `OllamaPsAggregate` / `OllamaPsBackend` / `OllamaPsModel` in `shared/src/protocol/usage.ts`.
- **`POST /api/ollama-unload`** - the `keep_alive:0` trick (open-webui's `/api/unload`) targeting the model's **specific** backend (the console knows it from the aggregation row). Reversible (next turn reloads from disk); logged to the tab's `events.jsonl` when a `workflowId` is supplied.
- **CONFIG-tab MODEL LIFECYCLE** - collapsible per-backend loaded-models list with VRAM, a live eviction countdown, and an UNLOAD button. Polls **only while open**. Reuses `ollamaParams.keep_alive` from the parameter editor read-only with a deep-link (no fork).

### VRAM budget + auto context-sizer (`ollamaVram.ts`)

`server/src/providers/ollamaVram.ts` adds hardware awareness to the CONFIG tab via two **read-only, fail-soft** probes (both wrap `probeHardware()` + `fit.ts` estimator). All numbers are framed as estimates, never guarantees; macOS / no `nvidia-smi` ⇒ `available:false`, a down daemon ⇒ `daemonUp:false`, an unprobeable model ⇒ `found:false` - never throws.

- **`GET /api/ollama/vram` (`computeVramReport`)** - the LOCAL board's GPU VRAM (`nvidia-smi` via the hardware probe) vs what the local Ollama daemon currently has resident (`/api/ps` `size_vram`). Powers the **VRAM BUDGET** readout. Local-only by design. Returns `OllamaVramReport` (`shared/src/protocol/usage.ts`).
- **`POST /api/ollama/fit` (`computeOllamaFit`)** provides a predictive estimate. It sizes the primary model's largest `num_ctx` with room for an optional local utility model. A utility pinned to a remote `baseUrl` uses no local VRAM (`utilityRemote:true`). The report powers the `set to fit` control and primary/utility coexistence warning. Writes still go through `updatePrimaryConfig` so prefix-cache invalidation is logged. `OllamaFitReport.estimateMethod` is `measured-live` when the model is loaded; otherwise it reports `sliding-window`, `needs-load`, or `unknown`.

### Utility / task model

`server/src/providers/ollamaUtility.ts` is a **separate, non-streaming, JSON-only, capped** call shape for discrete BACKGROUND jobs - distinct from the interactive `streamOneTurn`. A configurable cheap/small model (e.g. a 3B) runs the context compaction summary (its most important consumer) and, when their operator-armed triggers ship, model-titles + recall summaries - keeping the expensive primary free.

**Config (`settings.ollama.utility`; set in Settings > Providers and models > Sign-in, accounts and local endpoints, field OLLAMA COMPACTION UTILITY MODEL, or in the settings file):**

```jsonc
"ollama": {
  "utility": { "model": "qwen3:3b", "baseUrl": "http://127.0.0.1:11434" }  // baseUrl optional (pins a warm host)
}
```

**OFF by default.** When `utility` (or `utility.model`) is unset, `runUtilityJob` returns `{ ok:false, reason:'unconfigured' }` and every caller falls back to its existing behavior (no utility model ⇒ no change). `baseUrl` optionally pins the small model to a dedicated host; unset ⇒ it weighted-shuffles across the configured `backends` like a normal turn (reusing `ollamaResilience`'s selection/cooldown/failover).

**`runUtilityJob({ job, system?, prompt?|messages?, format?, maxTokens?, windowMessages?, maxInputBytes?, onNotice? })`** - one round-trip, **`stream:false`**, **`think:false`** (a thinking-capable model left to its default would burn the whole `num_predict` budget on `message.thinking`), a hard **`num_predict`** OUTPUT cap (default 512, ceiling 4096), a **windowed INPUT** (last-N messages + a total-byte cap, oldest dropped first; a leading system message is exempt), and an optional JSON-schema **`format`** (JSON-format reuse - the result is parsed and handed back as `json`). **Two-stage timeout:** a cheap **liveness probe** (`/api/version` under the short connect timeout) fast-fails a dead/hung host before committing to the generous **180 s total round-trip budget** - that budget must cover a COLD model load PLUS the full non-streaming generation (with `stream:false` Ollama sends nothing until the whole answer is ready, so the interactive 3 s connect timeout can't apply). **Fail-soft**: never throws; a down/erroring backend ⇒ `{ ok:false, reason:'error' }`. **Visible**: every invocation emits a `system_notice` (job name, model, backend, in/out token counts) → `events.jsonl`.

**Utility jobs:** operator-configured and opt-in (off by default), bounded by deterministic caps, logged per call and reversible by clearing the model. They run for named jobs, not as an automatic per-turn pass.

**utility-model summary seam:** `runUtilitySummaryJob({ messages, maxTokens?, framing?, onNotice? }) → Promise<string | null>`. Context compaction passes the **pre-sliced older-half messages** + a cap; this returns the summary text, or `null` when the utility model is unconfigured/failed. **Context compaction supplies the deterministic fallback** (a structural digest) for the `null` case - this seam never invents one, so the "never fails closed" guarantee lives in context compaction.

**Pause switch (2026-09-29):** `settings.ollama.utility.enabled: false` (Settings > Providers and models > OLLAMA COMPACTION UTILITY MODEL > ENABLED) makes `resolveUtilityConfig` return null - every job behaves as unconfigured (compaction → deterministic digest, titles skip, the fit calculator reserves nothing) while model/host/titles stay saved. Absent ⇒ enabled. The Settings save path carries `enabled`/`titles` through its whole-object replace (it used to drop them).

**Session titles (opt-in, 2026-09-29):** `settings.ollama.utility.titles: true` (default OFF - arming the utility model for compaction does NOT arm titles) makes `workflows/modelTitles.ts` generate a 5-8-word RESUME-picker title after a workflow's turns: one-shot per session, first ≤4 operator messages, 32-token cap, job `session-title` (visible `system_notice`), applied through `applyModelTitle` (logged to `title-events.jsonl`; an operator rename always outranks). Fire-and-forget after the session-index upsert in `writeMeta`; failure leaves the derived title. Tab labels (`config.name`) are operator-owned and never touched. `npm run test:model-titles`.

### Environment overrides

Read from the server's environment at start. A value outside its range is ignored and the default applies.

| Var | Default | Purpose |
|---|---|---|
| `OLLAMA_URL_BASE` | `http://localhost:11434` | Daemon endpoint when `settings.ollama` sets none |
| `ARCO_OLLAMA_CONNECT_TIMEOUT_MS` | `3000` | `/api/version` liveness probe; 500-30000 |
| `ARCO_OLLAMA_STREAM_START_TIMEOUT_MS` | `180000` | Wait for chat response headers; 5000-600000 |
| `ARCO_OLLAMA_MAX_TOOL_TURNS` | `50` | Tool-loop iterations per operator turn; 1-200 |
| `ARCO_OLLAMA_TOOL_MODE` | `auto` | `auto`, `native` or `fenced` |
| `ARCO_OLLAMA_TOOL_SUBSET` | on | `0`, `off`, `false` or `no` advertises every tool |
| `ARCO_OLLAMA_TOOL_CAP` | `9` | Advertised tool cap; from the core tool count to 50 |
| `ARCO_OLLAMA_AUTO_COMPACT` | `true` | Auto-compaction on or off |
| `ARCO_OLLAMA_COMPACT_THRESHOLD` | `0.85` | Context fill that compacts; 0.5-0.99 |
| `ARCO_OLLAMA_COMPACT_WARN` | `0.75` | Context fill that warns; 0.4-0.98 |
| `ARCO_OLLAMA_MAX_COMPACTIONS` | `1` | Auto-compactions per operator turn; 0-10 |
| `ARCO_OLLAMA_COMPACT_KEEP_LAST` | `10` | Recent messages kept verbatim; 2-100 |
| `ARCO_OLLAMA_COMPACT_MAX_ARG_CHARS` | `8000` | Largest tool-call argument kept; 500-200000 |
| `ARCO_OLLAMA_COMPACT_SUMMARY_TOKENS` | `1024` | Summary output cap; 128-4096 |
| `ARCO_OLLAMA_CTX_MAX_ESCALATIONS` | `2` | Context-window escalations per turn; 1-4 |

### Request shape

```json
{
  "model": "qwen3.6-coder",
  "messages": [
    { "role": "system",    "content": "..." },
    { "role": "user",      "content": "first turn..." },
    { "role": "assistant", "content": "<think>...</think>response" },
    { "role": "tool",      "content": "(Read result)" },
    { "role": "user",      "content": "current turn + safety footer" }
  ],
  "stream": true,
  "keep_alive": "10m",
  "options": {},
  "tools": [ { "type": "function", "function": { "name": "Read", "description": "...", "parameters": {...} } }, ... ]
}
```

`messages` is built from three sources:

1. `WorkerConfig.systemPrompt` → single `{role:'system'}`. Static across the workflow (Ollama-as-primary uses `OLLAMA_PRIMARY_SYSTEM_PROMPT` from `index.ts`).
2. `WorkerConfig.appendSystemPrompt` (the rendered `USER:`/`AGENT:` transcript) → `parseRenderedTranscript()` walks it back into structured `user`/`assistant` messages.
3. The new turn's user prompt + safety footer → final `{role:'user'}`.

Items 1 and 2 must be byte-stable across turns within a workflow - Ollama's prefix cache hits on `(1)+(2)` and only re-prefills the new tail. Per-tab sampler and `num_ctx` overrides are available through ADVANCED PARAMS; changes can invalidate the prefix cache.

### Event parsing

NDJSON response. Each line carries either `message.content` deltas or, atomically, a `message.tool_calls` array; the final line has `done: true` plus `prompt_eval_count` / `eval_count` / `total_duration`.

- `message.thinking` (native parser) maps directly to the `thinking` event. Models with `RENDERER qwen3.5` / `PARSER qwen3.5` (or `qwen3-vl-thinking`, deepseek3, gpt-oss) emit reasoning here, separate from content. Request `think` comes from `ollamaThinkParam()` (`shared/src/protocol/ollamaThinking.ts`): boolean-only models get `effort !== 'low'`; models whose `/api/show` advertises `thinking.values` get the supported level string. `low` sends `false` when the model allows it (else its lowest level); a stored `high` on a model with no `high` level sends `true` (model default) so pre-level tabs don't escalate; other missing levels step down. The picker (`effortsForModel`, then `ollamaEffortsFor`) reads the levels from `authStatus.ollama.installedModelCapabilities[model].thinkingLevels`.
- `message.content` (plain) → `text`
- `message.content` inside `<think>...</think>` → `thinking` (handled by `ThinkSplitter` - fallback for legacy non-native-parser models like heretic-tools / qwopus that still embed `<think>` tags in content. Supports paired, orphan-close, and plain text. No-op for native-parser models since their content is already think-stripped.)
- `message.tool_calls[]` → `tool_use` event per call + executed via the server-side runtime (see Tool runtime below)
- final `done: true` → `result` with token counts (`prompt_eval_count` → `input`, `eval_count` → `output`; `total_duration` ns → `durationMs`) plus `modelContextWindow` from a parallel `/api/show` probe

### Tool runtime (server-side)

Plan 5.4 / 8.1 Path A. Ollama's HTTP API is stateless: when the model emits `tool_calls`, the *caller* executes them and feeds results back as `role:'tool'` messages. `OllamaWorkerProcess.run()` is therefore a tool-loop:

1. stream one assistant message
2. if `tool_calls` is non-empty → dispatch each via `executeOllamaTool()`, append a `role:'tool'` message per call, loop
3. if the assistant produced final text with no tool_calls → run the bounded false-final / cluster-report guards, then emit `result` and exit

Capped at `MAX_TOOL_TURNS = 50` per primary turn by default (`ARCO_OLLAMA_MAX_TOOL_TURNS`, max 200) - high enough that real coding work won't trip it, low enough that a runaway loop terminates in bounded time.

The v1 allowlist (`server/src/providers/ollamaTools.ts`):

| Tool | Args | Notes |
|---|---|---|
| `Read` | `file_path`, optional `offset` (1-based start line) / `limit` (max lines) | 32 KB byte cap, refuses directories. Tighter than Claude's 256 KB because local model windows are smaller; chunk via `offset`/`limit` for larger files. |
| `Glob` | `pattern`, optional `path` | Bounded matching under the cwd or `path`: 1,000 results, 20,000 visited entries or 1,000 milliseconds. Skips ignored folders and nested checkouts; reports results truncated. Individually ignored files and explicit ignored-folder scopes remain searchable. |
| `Grep` | `pattern`, optional `path` / `case_insensitive` / `files_only` | JavaScript content search without a ripgrep dependency; supports a single-file `path`. Skips ignored folders and nested checkouts, retaining individually ignored files and explicit ignored-folder scopes. Stops at 5,000 files, 20,000 entries or 1,000 milliseconds; 64 KB output cap and truncation notices. |
| `Write` | `file_path`, `content` | mkdir -p parents, refuses to clobber a directory. |
| `Bash` | `command`, optional `description` / `timeout` | `/bin/sh -c` (Git Bash on Windows, see `commandShell.ts`; on Windows without Git Bash it is the `PowerShell` tool, as in Claude Code) in the workflow cwd. Stdin closed (no hangs). Combined stdout+stderr cap 64 KB, default 60s timeout, hard ceiling 600s. Spawned `detached:true` so timeout / abort / output-cap kills the whole process tree. Footer reminders apply. |
| `WebSearch` | `query`, optional `max_results` (1-10, default 5) | Hits the operator's local SearXNG instance (`ARCO_SEARXNG_URL`, default `http://127.0.0.1:8888`). Returns a markdown list of `title - url\n  snippet`. SearXNG bang syntax (`!g foo`) routes to specific engines. 10s timeout. |
| `WebFetch` | `url`, optional `mode` (`auto` / `fast` / `stealth`) | Uses guarded direct HTTP for every mode. Browser fallback is unavailable; sites requiring browser execution may not load. Public addresses and redirects are checked before connection. |

STOP ends the active local Bash tree. Closing or handing off its tab also ends active local shells and drains tree cleanup and pipe closure for up to 15 seconds. This runtime is shared by Ollama, llama.cpp, LM Studio, Strata and DeepSeek; it does not expose Native's `run_in_background` API. A fully redirected background job whose command has already returned is outside this active-shell tracking.

The web tools are the only network-touching ones in v1. SSRF guard is intentional - operators who genuinely need to fetch a localhost URL can use `Bash + curl` in AUTO mode (their explicit choice).

**Path validation.** Arco-managed file tools stay within the project folder and reject links that leave it. Files elsewhere are attached to the message instead of opened through the file tool. Browser file views use a separate allowed-root policy that refuses private folders. That private-folder list does not apply inside project folders, so agent file tools can read project content such as `.claude` or `.codex`. Claude Native also asks before writes to a small set of sensitive targets; that approval is not a read filter. These checks are not a shell sandbox. In AUTO, local-model Bash commands execute; SAFE returns a denial. Provider CLI tools follow their own sandbox and approval settings.

**AUTO vs SAFE.** AUTO mode (`WorkerConfig.skipPermissions = true`) executes tools server-side. SAFE mode (default) returns a denial string the model sees as the tool result, so the loop converges without a new operator-approval protocol surface - the operator can always cancel mid-turn. Per 5.4 design choice (a).

**Reviewer slot.** Two paths.

- *No-cwd spawns* (legacy single-shot, e.g. heretic-as-uncensored-text) get tools omitted from the request - preserves pre-5.4 behavior.
- *Reviewer spawns from `runReviewer`* pass `tools: READ_ONLY_OLLAMA_TOOLS = ['Read','Grep','Glob','WebSearch','WebFetch']` AND override `skipPermissions: true`. The first restricts the registry; the second forces AUTO mode so tools execute (SAFE would return denial strings, defeating a code-reading reviewer). Allowlist is the safety net - Write and Bash aren't on the menu, so AUTO/SAFE doesn't apply. The reviewer also receives `LOCAL_REVIEWER_ADDENDUM` framing - a per-provider prompt addendum that explicitly tells the local reviewer to use those tools (not just opine on the diff text). See [Primitives: Review  Local-reviewer addendum](PRIMITIVES.md#local-reviewer-addendum). The same allowlist + addendum apply to llama.cpp reviewers (`READ_ONLY_LLAMACPP_TOOLS`).

When `config.tools` is set, `ollama.ts` intersects it with the registry to determine what's advertised. When `config.tools` is undefined, the spawn gets the full kit (the primary's normal flow).

**Chat web-only path.** An armed Ollama Chat receives exactly `WebSearch` and
`WebFetch`; an offline Chat receives no tools. Because Chat has no Agent AUTO
toggle, the armed pair executes directly. `ollamaToolCallAllowed()` repeats the
allowlist at dispatch so a hallucinated known tool such as `Bash` cannot cross
the projectless Chat boundary merely by naming itself in a native or fenced
tool call. Chat replay omits preserved hidden thinking because an offline turn
can contain the former no-web instruction verbatim; an armed turn also appends
a current-capability reminder after history so old visible refusals cannot pin
the model to that obsolete state.

### Session resume

**None.** Ollama is stateless; each turn is a fresh HTTP request. Multi-turn memory comes from `appendSystemPrompt` carrying the rendered workflow transcript - the prefix cache hits cleanly and only the new turn pays prefill cost.

### Auth

None. Ollama is a local daemon - Arco just probes `${OLLAMA_URL_BASE}/api/tags` to confirm it's reachable and to list installed models.

### Capability detection

`probeOllama()` fetches `/api/tags`, returns the list of installed models. Model alias resolution is substring-based, case-insensitive. Example: requesting `"heretic"` matches the installed model `qwen3.5:35b-heretic`; `"coder"` matches `qwen3.6-coder:latest`.

### Quirks

- **Tool-loop cap.** `MAX_TOOL_TURNS = 50` by default (`ARCO_OLLAMA_MAX_TOOL_TURNS`, max 200). A workflow that needs more is suspect; split the task or open an issue.
- **False-final recovery.** Local thinking models sometimes answer with preparation text ("let me check...", "step 1...") and no tool calls. `OllamaWorkerProcess.run()` detects short preparatory-only replies and injects up to two private continuation prompts so the model actually calls tools or gives a real answer.
- **Cluster completion guard.** In cluster member turns, non-director Ollama workers get one bounded continuation if they try to finish without `peer_send`. The coaching prompt tells them to send a concise PASS/FAIL or DONE/BLOCKED report to the assigning peer before ending. This is a deterministic backstop for local models that understand the task but forget the peer-report tool.
- **Mid-turn steer.** Operator messages typed while an Ollama tool-loop is running are queued to the steering bucket and delivered at the next iteration boundary - `OllamaWorkerProcess.run` calls `WorkerConfig.drainSteer` after `messages.push(...toolResults)` and before the next `streamOneTurn`, appending each drained item as a `role:'user'` message. Drains the *whole* steering bucket per hook fire (not one-at-a-time); follow-up bucket is untouched and still drains as the merged post-turn turn. Steers landing while the worker is mid-API-call deliver on the *next* iteration - Arco does not abort in-flight calls. Persistence shape is unchanged: the `user_message_echo` with `kind: 'steer'` was emitted at enqueue time in `handleUserMessage`, so transcript replay shows the steer at its enqueue position. The drain-time broadcasts are `queue_update` (updates PENDING) + `queued_messages_drained` (clears the originator's queued optimistic).
- **Single-slot daemon.** `OLLAMA_NUM_PARALLEL=1` + `OLLAMA_MAX_LOADED_MODELS=1` are required for prefix-cache reliability; concurrent workflows hitting the same daemon will serialize.
- **Polite eviction.** `keep_alive` defaults to `'10m'` per request - long enough that consecutive turns never reload, short enough that walking away from a workflow returns VRAM to other GPU consumers (Resolve, games). Override via daemon-level `OLLAMA_KEEP_ALIVE` env if you want forever-loaded; per-request value still wins.
- **Cache invariance.** Anything that mutates the system prompt, transcript bytes, or `options` between turns flushes the prefix cache. Don't inject timestamps / random ids into system prompts.
- **Think handling, two paths.** Native-parser models (qwen3.5/3.6 with RENDERER+PARSER qwen3.5, qwen3-vl-thinking, deepseek3, gpt-oss) emit reasoning into `message.thinking`; ThinkSplitter is a fallback for legacy `<think>`-in-content models (heretic-tools, qwopus). Request body must send `think` for native-parser models - `ollama.ts` sends `ollamaThinkParam(effort, levels)` (a boolean, or a level string on level-capable models). Don't ship a hand-rolled TEMPLATE that omits the qwen3.5 RENDERER/PARSER directives or capability detection breaks (`thinking` won't be advertised) and reasoning silently disappears.
- **Max output cap.** Same `MAX_WORKER_OUTPUT_BYTES` ceiling (50 MB default). Output beyond cap aborts the stream with a truncation notice.
- **Retry / throttle.** Retryable connection errors, 5xx and 429 responses use the backend failover and cooldown policy above. A drop after streaming starts is surfaced rather than replayed.

### Endpoint auto-discovery

Instead of hand-typing a base URL for an Ollama daemon on a private network, the CONFIG tab's **DISCOVER ENDPOINTS** button probes for reachable OpenAI-compatible / Ollama model-list endpoints and surfaces them as one-click suggestions that fill `settings.ollama.baseUrl`. The prober lives in `server/src/providers/endpointDiscovery.ts` (`discoverEndpoints()`); the route is `GET /api/endpoints/discover` (`server/src/http/endpointDiscoveryRoutes.ts`, returns `{ endpoints, tailscaleAvailable, cached }`).

What it probes - a **bounded** candidate set, deliberately **not** a port scanner:

- **Hosts:** discovered Tailscale peers and `localhost` only. LAN `/24` scanning is deferred because it would probe 254 hosts at each port. Peers come from `tailscale status --json` via `execFile('tailscale', ['status', '--json'])`, using an argv array rather than a shell. Offline peers (`Online:false`) are dropped.
- **Ports:** a fixed 12-port list - `11434` (Ollama) + `8000`-`8010` (OpenAI-compatible). There is no other port set.
- **Private ranges only (the SSRF-equivalent fence):** every candidate host must pass `isPrivateHost()` - loopback, tailnet CGNAT `100.64/10`, and RFC1918 (`10/8`, `172.16/12`, `192.168/16`). A **public IP is never probed** - a peer with a routable IP is rejected before it becomes a target.
- **Probe:** each `{host,port}` races `GET /api/tags` (Ollama, `{models:[{name}]}`) then `/v1/models` (OpenAI, `{data:[{id}]}`) against a ~700 ms per-probe timeout, with ≤ 8 probes in flight and an ~8 s overall deadline. A 200 with a parseable model list is a hit (recorded with `api`, `modelCount`, sample names); anything else is "not discovered". A closed port fails fast (connection refused) and a stall is bounded by the timeout.

Fences (four-question test - operator-initiated, deterministic fixed rules, visible result, reversible suggestion):

- **Operator-triggered, not a daemon.** Discovery runs only when the operator clicks the button (the route call). There is **no `setInterval`** continuously probing the tailnet.
- **Suggestions only - never auto-switches.** A discovered endpoint just fills the base-URL draft; the operator still Saves. The route never mutates settings.
- **60s result cache + per-host dead-host cooldown.** Repeat calls inside 60 s return the cached result (`cached:true`); a host where no port answered enters a 60 s cooldown so it isn't re-probed every click.
- **`tailscale`-absent is graceful.** ENOENT / any CLI error ⇒ `tailscaleAvailable:false`, peers skipped, `localhost` still probed. Never crashes; cross-platform safe.

### RAG injection discipline

`server/src/providers/ragInjection.ts` holds **pure, retriever-agnostic** injection primitives ported from open-webui's RAG layer. It is **discipline-only**: a survey at ship time confirmed Arco has **no scored retrieval-injection path today** - recall is backward-looking FTS5 archive search (never injected), `buildKnowledgeBlock` is an unranked pinned-facts dump, and codebase-memory is an external MCP tool. So nothing currently feeds these primitives a ranked candidate list.

When a retriever lands, it calls `fuseRRF` (`Σ 1/(k+rank)`, `RRF_DEFAULT_K`=60 - for hybrid BM25+vector) → `selectTopK` (`RAG_DEFAULT_TOP_K`=3 + relevance floor + dedup) → `tagSources`/`formatSources` (`<source id=N from=...>`) + `ragSystemTemplate` (the `RAG_CITATION_TEMPLATE` - cite `[N]`, don't invent) → `buildRagBlock` (8 KB `RAG_DEFAULT_BLOCK_BUDGET` cap + an omitted-count notice, never silent truncation). The wiring site is the `turnEngine.ts` knowledge-injection point (≈ the `buildKnowledgeBlock` fold). **Don't mistake `buildKnowledgeBlock` for a ranked retriever** - it isn't, and these primitives aren't wired to it yet.

---

## LM Studio

Standard cluster members using LM Studio, Strata or DeepSeek receive the same shared plan, assigned role and coordination instructions as the other local HTTP providers, once each. Blind members keep the existing restricted context and do not receive the shared plan.

`server/src/providers/lmstudio.ts`. Pure HTTP, no subprocess - a standalone module that talks LM Studio's **OpenAI-compatible** REST API .

**Standing verdict: OpenAI-compat endpoint, NOT the SDK.** LM Studio is a *runtime* (an Ollama competitor), not a frontend; its app/engine are closed-source and only the client SDKs are public. It exposes an OpenAI-compatible API on `http://localhost:1234/v1` (`/chat/completions`, `/models`, `/embeddings`). Adding it as a configurable OpenAI-compat endpoint reuses Arco's existing HTTP plumbing for near-zero cost - adopting the native `lmstudio.js` `ws://` SDK would add a dependency tracking LM Studio's app version for features Arco already owns (its own tool-loop). It is **not** modeled on llama.cpp's lifecycle-coupled worker either; it's its own module.

### Spawn

One streaming `POST ${baseUrl}/chat/completions` per turn (SSE `data:` lines, `[DONE]` terminator). No subprocess. The module **reuses the shared Ollama runtime** - `ThinkSplitter`, `parseRenderedTranscript`, the `ollamaTools` tool runtime, and `deterministicSummary` - so the tool-loop, think-handling, and transcript reconstruction behave the same as Ollama.

### Base-URL cascade

`getLmstudioBase()` resolves `settings.lmstudio.baseUrl`, then `LMSTUDIO_URL_BASE`, then defaults to `http://localhost:1234/v1`. The configured value supports DD12 config-value interpolation (`!cmd ...` and `${ENV}`) through `resolveConfigValue` before `normalizeBase`. A bare `host:port` gets `/v1` appended; for example, `http://localhost:1234` works.

### Environment overrides

These apply to LM Studio, Strata and DeepSeek, which share the same HTTP loop.

| Var | Default | Purpose |
|---|---|---|
| `ARCO_LMSTUDIO_MAX_TOOL_TURNS` | `25` | Tool-loop iterations per operator turn; 1-200 |
| `ARCO_LMSTUDIO_STALL_TIMEOUT_MS` | `120000` | A stream that sends no event for this long is stopped and the turn fails with a plain error; minimum 1000 |
| `ARCO_LMSTUDIO_TOOL_HEAD_BYTES` | `4096` | Characters kept from the start of a long tool result for LM Studio (Strata and DeepSeek keep full runtime results) |
| `ARCO_LMSTUDIO_TOOL_TAIL_BYTES` | `2048` | Characters kept from the end of such a result |
| `ARCO_LMSTUDIO_THINKING_FLUSH_MS` | `100` | Interval at which reasoning deltas are coalesced; 0-5000 |

### Capability detection

`probeLmstudio()` hits `/v1/models` to populate the CONFIG-tab model dropdown (this also fixed a latent empty-dropdown gap on the llama.cpp path). The OpenAI `/v1/models` response supplies model IDs. When available, the native `/api/v1/models` response adds vision, trained-for-tool-use and context metadata; unknown metadata remains conservative.

### Registration

`lmstudio` is a first-class provider registered across the full stack: providers/models/settings types, dispatch, auth, `turnEngine`, and all client pickers + the SettingsPanel endpoint editor. It surfaces in `GET /api/auth-status` (`apiProvider: "lmstudio:<base>"`, `subscriptionType: "local"`, `installedModels` from the probe).

### Not a cluster member

LM Studio is not offered when creating a new cluster member. Existing standard local members can receive cluster context and board tools where available. LM Studio is supported in Chat, including Incognito.

---

## Strata

Operator setup, memory tiers, assets, provenance and recovery: [STRATA.md](STRATA.md).

`server/src/providers/strata.ts`. Standalone inference service, separate from
Ollama, LM Studio and Arco's managed llama.cpp daemon. The selectable **STRATA**
provider defaults to `http://127.0.0.1:8081/v1`; configure
`settings.strata.baseUrl` (Settings → STRATA ENDPOINT) or `STRATA_URL_BASE`.
Existing provider endpoints/defaults are preserved. Strata user services own the memory limits; Arco never resizes them.
The operator can unload its model with the header FREE VRAM button; the next
request reloads it through Strata.

**Discovery/auth.** `GET /models` supplies model IDs, `meta.n_ctx` (the configured
context), and `architecture.input_modalities` (vision only when `image` is
advertised). `GET /api/auth-status` adds `strata` with `apiProvider: strata:<base>`,
`subscriptionType: local`, installed models and capabilities. No login/API key is
required for the standalone service.

**Prepared profiles.** An optional operator registry at
`~/.arco/strata-profiles.json` (`ARCO_STRATA_PROFILES` overrides the path)
adds installed profiles even while the engine is unloaded/stopped. It contains
`baseUrl`, `launcher: { python, script }` (absolute paths), and `profiles` entries
with `id`, `model`, `label`, `unit`, `config`. Only an exactly matching loopback
HTTP endpoint is managed. Each configuration must match its model ID and have
readable engine, tokenizer, pack, native/Ple GGUF and image-encoder files.
Inactive context/vision come from those prepared configs; live `/models`
capabilities take precedence. Auth status carries `installedModelLabels` without
changing the exact IDs sent to inference.

Selection takes effect on the next message and retains the conversation. A
serial Strata turn slot (mandatory even with `ARCO_LOCAL_PROVIDER_SERIAL_QUEUE=0`)
covers loading and the entire tool loop. Before a different profile starts,
Arco refuses active other local providers or external Strata requests,
verifies the endpoint belongs to a registered active service, and runs the
launcher's read-only `check-switch <id>` (GPU-workload/Ollama guards). It then stops
only the old registered unit, starts the selected unit, and verifies its live
model ID/loaded state. The target service repeats its full RAM/VRAM/startup
preflight. FREE VRAM and new local turns are blocked during the switch.
Failures/cancellation restore the old profile (including its unloaded state)
before releasing the switch guard; notices are persisted in the transcript.
Unregistered/remote connections retain HTTP-only operation.

The registry exposes only profiles installed for the configured service.
Profile names, model IDs, context windows and vision support vary by
installation. One profile is resident at a time; alternating tabs reloads their
selected weights. Other providers remain available. The registry is local
configuration and stays outside Git.

**Transport.** Reuses `OpenAIHttpWorkerProcess` in `lmstudio.ts`: streaming SSE,
fragmented indexed tool calls, usage, image data URLs, transcript replay and a
bounded server-side tool loop. `reasoning_content` streams to thinking and is
preserved inside tool-call round trips. Arco sends `none`, `low` and `medium` as
`reasoning_effort`. Any higher effort, including `high`, is sent as `high`.
Arco does not send xhigh. `none` disables reasoning. Context and vision come
from the prepared profile. Final usage carries the discovered context and last prompt tokens.
One serial Strata slot avoids concurrent Arco requests to the single-request
engine. Cancel aborts HTTP and settles the worker; Strata remains running.
The shared loop's `ARCO_LMSTUDIO_*` turn/stall bounds apply to both HTTP
connections. Strata retains the shared runtime result (Read: 32K; other tools:
64K), matching Ollama. It skips LM Studio's extra compacting pass (6K
head/tail or 200 Read lines), so middle lines and fetched evidence survive
within those runtime caps. LM Studio keeps its existing compacting policy.

**Speed/version/lifecycle.** Native SSE `timings` supplies decode and fresh-prefill
tokens and milliseconds, summed across tool rounds. `primary_complete.genSpeed`
drives the Agent and Chat composer readout after each turn, excluding tool time.
PROVIDERS displays the installed engine from `/v1/status` and compares GitHub
releases at boot and every four hours; newer releases turn yellow and link to
upstream release notes. Opening the notes closes PROVIDERS; the release window is placed above the workspace and returns focus to the provider button when closed. FREE VRAM uses `/v1/unload` only on loopback, refuses
active local turns and reviewers, and blocks new local turns during unloading.
It also unloads local Ollama, managed llama.cpp and LM Studio LLMs, including
providers hidden in the picker. No model files or configured limits change.

**Tools/privacy.** Agent uses the existing local tool registry (including
SearXNG-backed `WebSearch` and `WebFetch`) and honors AUTO/SAFE plus primitive
allowlists. Saved Chat uses `chatWebArmed()`; armed Chat exposes and executes
exactly the web pair, and repeats the allowlist check at dispatch. Offline Chat
omits tools. No project tools, skills, shell or MCP in Chat. No Incognito:
Strata's independent request logs and encoded-image cache cannot meet the strict
boundary. Strata is not a cluster member.

**Vision depends on the configured profile.** A profile may enable an image
encoder and set its device, thread count, and token cap. Resource limits and
encoder settings belong to the Strata service; Arco does not resize them. After
a profile change, restart Strata and check its live capabilities. Arco does not
infer vision from a model name.

**Validation.** `npm run test:strata-provider` exercises discovery, SSE chunks,
reasoning, image payloads, web tool round trips and hallucinated project-tool
rejection. `test:strata-profiles` checks refusal/rollback/cancellation and prepared configs;
`smoke:strata-profiles` uses isolated fake services to verify discovery, serial
turns, same-tab switching and conversation retention. `smoke:strata-controls` boots an isolated source server with a fake
runtime and exercises capabilities, None effort, speed WS events and the HTTP
unload busy/idle paths. `test:local-model-unload` covers runtime protocols and
local-turn guards; `test:strata-ui` checks rates and effort choices. Existing
`smoke:lmstudio-provider` remains green. Opt-in
`smoke:strata-live` drives actual Chat WebSearch/WebFetch, an attached image
question, reasoning, context accounting, and Agent WebSearch over WebSocket (requires a Strata service,
SearXNG, `STRATA_SMOKE_IMAGE`, and a throwaway Arco with auth off). Live tests
must isolate `os.homedir()` too: a second server sharing the production PID
registry would reap the first server's workers.

---

## DeepSeek (Xolotl)

`server/src/providers/deepseek.ts` reuses `OpenAIHttpWorkerProcess` with its own
identity, endpoint and prepared profile manager. See [DEEPSEEK.md](DEEPSEEK.md)
for installation-specific assets, memory limits, registration and recovery.

**Transport/replay.** Streaming Chat Completions at loopback port 8150. Arco
rebuilds conversation history and owns the normal bounded tool loop; saved Chat
gets only its armed web pair. Strict Incognito, clusters and Computer selection
are not enabled. Prepared vision configs forward native OpenAI image parts;
text-only configs reject images before loading. Live modality readiness must
match the prepared profile. The native reasoning
channel and assistant reasoning for tool rounds are preserved. Arco sends
none, low and medium as `reasoning_effort`. Any higher effort, including high,
is sent as high. Each request sends `reasoning_budget_tokens` 8192 and
`max_tokens` 16384. Registration requires a 262144-token context, covering
input, history, thinking and output. The worker uses runtime timings and the final round's prompt
count for measured context and rates.

The environment overrides in the LM Studio section (`ARCO_LMSTUDIO_*`) also apply to DeepSeek.

**Discovery/auth.** `settings.deepseek.baseUrl` → `DEEPSEEK_URL_BASE` →
`http://127.0.0.1:8150/v1`. A matching validated operator registry populates
`authStatus.deepseek` and both Exact/Light labels/capabilities while stopped;
`loggedIn` means prepared availability, not loaded residency. `/api/deepseek`
reports actual service/engine state. Xolotl's `--ctx`/Engram schema is separate
from Qwen's Strata registry.

**Lifecycle.** Whole turns are always serialized. The shared local-operation
guard excludes profile switches, FREE VRAM and new local turns. Only the
registered guarded launcher may start/stop `deepseek-flash@exact/light.service`;
Arco never spawns the engine or stops other GPU workloads. Before a switch, verify service
identity and external request inactivity; check those workloads before stopping the old
profile, then let guarded start run its full asset/mount/resource checks. Verify
the selected served identity, actual context and text-only state. Failure/cancel
cleans up the target and attempts guarded restoration of the previous loaded
profile. Idle-unloaded engines restart through this guard too. Explicit unload
stops the whole service cgroup and verifies inactive state plus endpoint loss.

**Version tracking.** `runtimeVersions.ts` reads registered Xolotl checkout HEAD
without loading an engine; `capabilities.xolotlRevision` is compared to upstream
HEAD through `latestVersions.xolotl`. Strata and Xolotl version rows open
in-app release/source-history views, with GitHub only as an explicit link.
Matching Xolotl revisions show up-to-date without requesting a self-comparison. Source drift is not semver ordering or a
binary build guarantee. Strata's installed version now falls back to local
`engine/BUILD.json` while its endpoint is stopped. Neither path auto-updates.

**Verification.** `test:deepseek`, `smoke:deepseek`, existing Strata/unload/Chat
regressions and help/doc checks run without real GPU services. Live model tests
require operator coordination and leave both profiles stopped afterward.

---

## llama.cpp

A managed server exit or process error clears ready state; the next request can load a replacement.

Endpoint overrides in `extraArgs`, including the suggested `--port 8081` fix, use one host and port for listener checks, health polling, loaded state and inference. The final `--host` or `--port` flag wins; malformed port overrides are refused before launch.

`server/src/providers/llamacpp.ts` (provider) + `server/src/providers/llamacppManager.ts` (lifecycle) + `server/src/llamacppCatalog.ts` (operator-declared model registry).

Supported in Chat (tools omitted) but rejected for Incognito: the shared daemon always writes `~/.arco/llamacpp.log`.

llama.cpp supports operator-declared model and projector loadouts, independent of Ollama.

**Fit engine.** The fit engine sizes GGUF models against *detected* hardware - `server/src/hardware/fit.ts` estimates VRAM (weights + KV-cache + overhead), the max context that fits, throughput, and a fit verdict/score for a given `{params, quant, arch}` on the box's probed GPU(s)/VRAM. On Apple Silicon the engine derives the Metal GPU's bandwidth from the probed GPU-core count against published unified-memory figures and sizes against a unified-memory VRAM budget, so a Metal GPU now scores a real verdict instead of an automatic `NO`.

> **Operator health readout.** The System modal's **Models** tab (A3 - `docs/DIAGNOSTICS.md`  Local model health panel) surfaces, for llama.cpp: the `llama-server` binary path, registered loadouts, the lifecycle-manager snapshot (state / alias / port / pid), the **last launch args** (an additive `lastLaunchArgs` field on `LlamacppManagerStatus`, retained on the existing spawn path - read-only forensics, never read back by spawn/keepalive/reap) and a **last-stderr tail** of `~/.arco/llamacpp.log`. For model files it surfaces the detected hardware profile, downloaded GGUFs under `~/.arco/models`, and **fit-score mismatch warnings** - registered loadouts scored against the detected hardware with the same pure `scoreFit` used here (verdict `NO`/`TIGHT`). When a `llama-server` launch fails, `llamacppServeDiagnose.ts` classifies the failure against an ordered registry of known causes (binary-missing, port-in-use, OOM, ctx-too-large, ...) and returns a structured diagnosis - cause + human message + one-click fixes that lower `ctxSize` / `ngl` or add a `--port` / `extraArgs` escape hatch - surfaced in the same panel under `model-health.llamacpp-*` keys. It is read-only and **never spawns a model or changes lifecycle**.

Two non-obvious differences from Ollama:

1. **Operator-declared model registry, not auto-discovery.** llama-server is one model per process and needs explicit `-m` / `--mmproj` / `-c` / `-ngl` flags. The catalog at `~/.arco/llamacpp.json` names each loadout up front; the lifecycle manager spawns `llama-server` with the right flags on first use.
2. **Arco owns the daemon process.** Ollama runs as its own systemd / homebrew daemon; llama-server is spawned + babysat by Arco. Switching models is SIGTERM old → wait → spawn new. Idle eviction reclaims VRAM after `ARCO_LLAMACPP_KEEPALIVE_MS` (default 10 minutes).

Catalog edits and deletions use the version that was reviewed. Duplicate aliases are refused, including renames. If another change wins first, reload the registry and review the pending edit again. A diagnosis fix follows the same rule and does not reload a model when its catalog save conflicts.

### Spawn

`POST /v1/chat/completions` with `stream: true`. OpenAI SSE format (not Ollama NDJSON). Workers always go through `llamacppManager.ensureLoaded(alias)` first, which waits for a cold load and is a no-op once loaded.

### Lifecycle manager

Singleton in `llamacppManager.ts`:

- `ensureLoaded(alias)` - start / switch as needed. Concurrent callers requesting the same alias share one spawn (de-duped via `loadingPromise`). Different-alias-during-load waits for the in-flight load to finish before triggering the switch.
- `unload()` - operator-facing eviction (POST `/api/llamacpp-unload`). Frees VRAM without waiting for the idle timer.
- `shutdown()` - wired into the SIGTERM/SIGINT handler in `server/src/index.ts` so spawned llama-server processes don't outlive Arco.
- Idle timer - re-checks `lastUsedAt` at fire time and re-arms if the deadline moved (concurrent ensureLoaded calls bump it).
- **Stale orphan reaping** - before each load/unload cycle the manager walks `pgrep -af llama-server` for descendants of dead Arco PIDs and `kill -9`s them. Crash-recovery aside (orphan reaping at boot handles that), this catches the case where a previous `llama-server` survived a partial server-restart with its IPC channel detached; without the reap the next `ensureLoaded` would race two listeners against the same port.
- **Version cache busted on binary mtime change.** `--version` parsing is cheap but not free; the manager caches the parsed version keyed on the binary's mtime. Replacing `/usr/local/bin/llama-server` (package upgrade, manual rebuild, etc.) bumps the mtime and the next call re-probes - no need to restart Arco to pick up a fresh build.

`llama-server` stdout/stderr piped to `~/.arco/llamacpp.log` for debugging hung loads.

### Model registry

`~/.arco/llamacpp.json`. Bootstrapped on first server start with a stub:

```json
{
  "$example": {
    "alias": "qwen3.6-vl",
    "ggufPath": "/path/to/Qwen3.6-27B-UD-Q4_K_XL.gguf",
    "mmprojPath": "/path/to/mmproj-BF16.gguf",
    "ctxSize": 32768,
    "ngl": 999,
    "capabilities": { "tools": true, "vision": true, "thinking": true }
  },
  "models": []
}
```

| Field | Purpose |
|---|---|
| `alias` | Operator-chosen identifier. Shows in the model picker, used as the `model` field in the chat-completion request, displayed on the worker badge. |
| `ggufPath` | Absolute path to the GGUF. Must be readable by the Arco server process. |
| `mmprojPath` | Absolute path to the vision projector GGUF. Required for vision; declaring `capabilities.vision: true` without an mmproj silently drops images and emits a system_notice. |
| `ctxSize` | `-c` flag. Picks `llama-server`'s built-in default if unset (often 4096 - usually too small for modern models, set this explicitly). |
| `ngl` | `-ngl` flag. `999` = offload everything to GPU. Drop to a positive integer if you need to keep some layers on CPU for VRAM headroom. |
| `chatTemplate` | Override for the embedded GGUF chat template. Rare - only set when the embedded one is wrong. |
| `extraArgs` | Escape-hatch for raw `llama-server` flags (`--rope-freq-base`, `--top-k`, etc.). |
| `capabilities` | Operator-declared `{tools, vision, thinking}`. Mirrored to AuthStatus so the model picker badges match Ollama's. |

The first entry is the default model.

### Vision

OpenAI multimodal shape - `content` becomes an array:

```json
{
  "role": "user",
  "content": [
    {"type": "text", "text": "what's in this screenshot?"},
    {"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}}
  ]
}
```

Same 5 MB cap and `.png/.jpg/.jpeg/.gif/.webp` allowlist as the Ollama path.

### Tool runtime

Reused from `ollamaTools.ts` - the local-tool runtime (Bash/Read/Write/etc.) is provider-agnostic, and every local provider decides each call through `decideLocalToolCall` in `localToolDispatch.ts` with its own rules. AUTO mode executes; SAFE mode returns a denial string the model treats as the tool result so the loop converges without an operator-approval ping-pong. `isKnownOllamaTool()` is a strict allowlist gate; tools the model invents are rejected.

OpenAI fragment-assembly: tool calls arrive across multiple SSE events, partial by `index`. Reassembled in `partialToolCalls` map, emitted as a single `ToolCall[]` once `finish_reason === 'tool_calls'`.

**XML tool-call fallback.** Some Qwen builds emit `<tool_call>{...}</tool_call>` XML markup in `reasoning_content` instead of structured `delta.tool_calls[]`. The provider sniffs for this fallback and parses the XML payload as a synthetic tool call so the loop still progresses. Without this fallback the model would emit a tool-shaped reasoning block and then hang waiting on a tool result that never comes.

**Thinking coalescing.** `reasoning_content` deltas can fire many times per second; we coalesce them on an `ARCO_LLAMACPP_THINKING_FLUSH_MS` interval (default 100 ms) before emitting `primary_thinking` messages to avoid saturating the WebSocket send buffer.

**Reviewer-mode tool allowlist.** When `runReviewer.ts` dispatches a llama.cpp reviewer, it injects `READ_ONLY_LLAMACPP_TOOLS` (Read, Grep, Glob, WebSearch, WebFetch - same shape as Ollama's READ_ONLY_OLLAMA_TOOLS) instead of the full primary-mode set. Plus a `LOCAL_REVIEWER_ADDENDUM` framing addendum explicitly tells the reviewer to use those tools to verify diff claims against the live tree, not just opine on the diff text. See [Primitives: Review  Local-reviewer addendum](PRIMITIVES.md#local-reviewer-addendum).

### Auth

`probeLlamacpp()`: `llama-server` found on `PATH` (`llama-server.exe` on Windows; override via `ARCO_LLAMACPP_BIN`) AND `~/.arco/llamacpp.json` parses cleanly. No login flow - local + auth-less like Ollama.

### Capability detection

Operator-declared in the catalog; no `--show`-equivalent on llama-server. Setting `capabilities.vision: true` without an `mmprojPath` is allowed (the validator doesn't reject it) but the provider drops images and emits a system_notice - guard at the UI layer where useful.

The version check reads the newest numeric `b<build>` tag among the 20 most
recent published GitHub releases, excluding drafts. Published daily builds
marked as prereleases are included. The
existing PROVIDERS row compares that build with the installed binary's build
number and marks an older build. Semantic milestone versions are not used as
build numbers. An unavailable feed or unknown build leaves the flag unset.
Clicking the row still opens upstream releases; updates remain manual and no
binary or model is installed or loaded.

### Quirks

- **Cold-start latency.** The first turn after a switch waits for the model to load. Status is available via `GET /api/llamacpp-live`.
- **One model at a time.** Switching aliases mid-workflow forces a kill + reload. Operators who want concurrent models should run multiple Arco-external `llama-server` instances; this manager owns exactly one.
- **`--jinja` always on.** Required for OpenAI-style tool calling. Cheap on non-tool turns; mandatory on tool turns. Not configurable.
- **Effort mapping.** `low` prepends `/no_think` to the system prompt (same Qwen-family convention as Ollama). Other efforts leave native thinking on. The two-value picker (`low` / `high`) matches Ollama's.
- **CPU fallback.** If Vulkan / CUDA isn't available at runtime, `llama-server` falls back to CPU silently. Performance depends on the model and host; check `~/.arco/llamacpp.log` if a model loads but turns are slow.
- **Vision projector compatibility.** mmproj files are model-specific. The Qwen3.6 mmproj won't work with Qwen3-VL or any other model. Pull the projector from the same HuggingFace repo as the GGUF.
- **Recovery / throttle.** The local backend has no quota tracking. The bounded auto-recovery paths are described below.
- **Mid-turn steer.** Same hook shape as the Ollama path. `LlamacppWorkerProcess.run` calls `WorkerConfig.drainSteer` after `messages.push(...toolResults); toolTurn++;` and *before* the recovery checks (tool-loop coach termination, tool-cap auto-continue). Drains the whole steering bucket each fire; follow-up bucket is left alone. Recovery arms above the hook (reasoning runaway / stall / wall_clock / empty completion) `continue` from their own arms and never reach the hook within their iteration - by design; they are conversation-repair flows that own their own injected user message. Tool-cap auto-continue sits below the hook and runs on the same iteration if both fire, so the steer + recap both reach the next call. The drain is destructive (splice), so a same-iteration re-call returns `[]` - no double-deliver under any retry path.

### Auto-recovery

Local thinking models fail in three specific ways that the lifecycle alone can't handle: reasoning runaway (model emits `reasoning_content` for minutes without ever committing), tool-cap exhaustion (25-turn cap fires on legitimately long work), and context fill (a local window is small compared to Claude's). The provider runs an in-place auto-recovery system that keeps the conversation going without operator intervention.

Distinct from the heavyweight Handoff primitive (which spawns a fresh workflow with a chosen summarizer model - tuned for Claude/Codex flows). Auto-recovery operates inside the same worker on the same workflow, just intelligently resetting the in-memory message stack when something goes sideways.

Each reply has a wall-clock limit of `ARCO_LLAMACPP_TURN_BUDGET_MS` (default 120s), even while text keeps arriving, and a no-data limit of `ARCO_LLAMACPP_STALL_TIMEOUT_MS` (default 90s). Both limits also apply when `ARCO_LLAMACPP_AUTO_RECOVER=off`. With recovery off, Arco cancels the stream, attempts to free its slot and reports one plain error without retrying. The wall-clock timer includes the request and resets for each reply in a tool loop.

With automatic recovery enabled (the default), the existing shared recovery budget and final-summary attempt remain in effect. The main detection paths are:

| Trigger | Detection | Recovery |
|---|---|---|
| Reasoning runaway | `reasoning_content` exceeds `ARCO_LLAMACPP_REASONING_BUDGET` tokens (default 4000) | Abort stream, inject a fake assistant + user pair telling the model to commit to action. Continue. |
| Stream stall | No SSE event for `ARCO_LLAMACPP_STALL_TIMEOUT_MS` (default 90s) | Abort stream, build deterministic summary of progress so far, inject as user message, continue. |
| Wall-clock limit | A reply reaches `ARCO_LLAMACPP_TURN_BUDGET_MS` (default 120s), even with stream data arriving | Abort stream, inject a deterministic recap and continue within the existing recovery budget. |
| Tool-cap hit | `MAX_TOOL_TURNS` (default 25) exhausted without final answer | Build deterministic recap of tool calls + files, inject as user message asking to continue or wrap up, reset counter. |
| Context fill | `lastInputTokens / ctxSize >= ARCO_LLAMACPP_COMPACT_THRESHOLD` (default 0.85), checked at clean turn boundaries only | Warn-only `system_notice` suggesting Handoff. The old in-turn compaction was removed 2026-09-25: it replaced a local message array (the next turn rebuilt the full transcript and overflowed again), streamed its summary into the persisted answer, and paid a generation every over-threshold turn. |

The recovering paths share one budget (the context-fill row only warns and no longer spends it): `ARCO_LLAMACPP_MAX_RECOVERIES` (default 1 per operator turn). Once exhausted, the provider requests one final summary before terminating if that attempt also fails. Each recovery emits a `system_notice` so the operator sees what happened without having to dig through logs.

The deterministic-summary path (used by stall + tool-cap recovery) walks the message stack and extracts: tools used + counts, files read, files written, last 10 Bash commands, last 3 substantial assistant text snippets. No LLM call required - works even when the model is unresponsive.

The context-fill path only warns and suggests Handoff. It does not make a compaction model call or replace the conversation history.

### Environment overrides

| Var | Default | Purpose |
|---|---|---|
| `ARCO_LLAMACPP_BIN` | unset: `llama-server` (`llama-server.exe` and the other `PATHEXT` names on Windows) is looked up on `PATH` | Full path to the binary. It must be an existing file; if it is not, llama.cpp counts as not installed and `PATH` is not searched |
| `ARCO_LLAMACPP_PORT` | `8923` | Port the manager spawns llama-server on |
| `ARCO_LLAMACPP_HOST` | `127.0.0.1` | Bind host |
| `ARCO_LLAMACPP_KEEPALIVE_MS` | `600000` (10 min) | Idle eviction window. `0` = never evict. |
| `ARCO_LLAMACPP_MAX_TOOL_TURNS` | `25` | Tool-loop iterations per operator turn before recovery (or failure if recovery exhausted); 1-200 |
| `ARCO_LLAMACPP_AUTO_RECOVER` | `true` | Enable recovery attempts; `false`, `0`, `no` or `off` disables them and still enforces the time limits |
| `ARCO_LLAMACPP_REASONING_BUDGET` | `4000` | Reasoning tokens before runaway intervention; 100-100000 |
| `ARCO_LLAMACPP_COMPACT_THRESHOLD` | `0.85` | Context fill fraction that raises the suggest-Handoff notice; 0.5-0.99 |
| `ARCO_LLAMACPP_MAX_RECOVERIES` | `1` | Total auto-recovery actions per operator turn; 0-10 |
| `ARCO_LLAMACPP_TOOL_HEAD_BYTES` | `4096` | Characters kept from the start of a long tool result other than `Read` (a `Read` result over 250 lines keeps its first and last 100 lines) |
| `ARCO_LLAMACPP_TOOL_TAIL_BYTES` | `2048` | Characters kept from the end of such a result |
| `ARCO_LLAMACPP_THINKING_FLUSH_MS` | `100` | Interval at which reasoning deltas are coalesced before they are sent; 0-5000, `0` sends every delta |
| `ARCO_LLAMACPP_STALL_TIMEOUT_MS` | `90000` | No stream data limit, enforced even with recovery off; range 10000-600000 ms |
| `ARCO_LLAMACPP_TURN_BUDGET_MS` | `120000` | Wall-clock limit per reply, enforced even with recovery off; range 10000-1800000 ms |
| `ARCO_LOOP_COACH_THRESHOLD` | `2` | Identical (tool, args) calls before loop coach fires (shared with Ollama) |

---

## OpenRouter

OpenRouter is a hosted, OpenAI-compatible API in front of models from many
vendors. Arco talks to it directly with an API key; no CLI is involved. Usage
is billed by OpenRouter per request.

| Surface | Supported |
| --- | --- |
| Agent tabs (tool loop, MCP tools, attachments, images, file context) | Yes |
| Chat tabs, with the WEB switch | Yes |
| Cluster Director and workers (peer mail, plan and board tools) | Yes |
| Review, Second Opinion, Compare, Research, Handoff, Spawn | Yes |
| Utility agent, Smart AUTO-PICKUP evaluator, Voice Computer mode | No |
| ISOLATED cluster members and Research cluster researchers | No |

### Key and endpoint

- The key is saved from Settings > Providers & models > OPENROUTER, or from
  Connections. It is stored in `auth.json` in the Arco home under
  `openrouter: { apiKey, updatedAt }`. The file is owner-only (mode 0600), is
  replaced atomically, and is locked around every change, the same way the
  Claude Native sign-in is kept.
- `OPENROUTER_API_KEY` in the server environment is used when no key is saved.
  A saved key wins.
- The key is never written to `settings.json`, never sent to the browser,
  never logged, and never included in a support bundle. Status replies carry
  only `{ configured, source: 'stored' | 'env' | 'none' }`. Error text quoted
  from OpenRouter is scrubbed of the key before it is shown.
- SAVE KEY and TEST KEY call `GET <base>/key`. A gateway without that route
  is checked with `GET <base>/models` instead, which proves the endpoint
  answers but not that the key is valid.
- The base URL is `https://openrouter.ai/api/v1`. `settings.openrouter.baseUrl`
  or `OPENROUTER_BASE_URL` can replace it. An override must be `https://`, or
  `http://` on `127.0.0.1`, `localhost` or `[::1]`. Anything else is refused
  and no request is made, so the key cannot travel over plain HTTP on a network.
- Every request carries `Authorization: Bearer <key>`,
  `HTTP-Referer: https://github.com/ghreprimand/arco` and `X-Title: Arco`.

### Models

`GET <base>/models` is read and cached for five minutes. Arco keeps each
model's `id`, `name`, `context_length`, image input
(`architecture.input_modalities` includes `image`), tool support
(`supported_parameters` includes `tools`) and reasoning support
(`supported_parameters` includes `reasoning` or `include_reasoning`).

`settings.openrouter.models` is the pinned list. Model pickers list the pinned
models in order; with nothing pinned they list the whole catalog. Every picker
is a searchable field that also accepts any `author/model` slug, pinned or not.
No model is chosen by default until one is pinned.

### Requests

OpenRouter uses the shared OpenAI-compatible worker (`OpenAIHttpWorkerProcess`,
also used by LM Studio, Strata and DeepSeek) through connection hooks in
`server/src/providers/openrouter.ts`.

- It is not a local model: it is not wrapped in the local queue and is not in
  `isLocalModelProvider()`. Tabs and cluster members run at the same time, and
  FREE VRAM ignores it.
- EFFORT maps to `reasoning: { effort }` for models that advertise reasoning.
  `none` sends nothing. `max` and `ultra` are sent as `xhigh`.
- Streamed `delta.reasoning` (and `delta.reasoning_content`) is shown as
  thinking. `reasoning_details` returned with a tool call are sent back
  unchanged on the following tool rounds of the same turn.
- An error event inside an open stream ends the turn with that error.
- HTTP 401, 402, 403, 404, 408, 429 and 5xx each produce a message that says
  what to do.

Per-tab and per-member request options (`openrouterParams`, saved in the
workflow's `meta.json`, edited in the creator, CONFIG and the cluster member
forms):

| Field | Range | When unset |
| --- | --- | --- |
| `temperature` | 0 to 2 | not sent |
| `min_p` | 0 to 1 | not sent |
| `repetition_penalty` | 0 to 2 | not sent |
| `frequency_penalty` | -2 to 2 | not sent |
| `disableTools` | true | tools are offered |
| `leanContext` | true | full context is sent |

Values are clamped by `sanitizeOpenRouterParams` on every save and every
request. With `disableTools` (Text-only) no `tools` field is sent, and a tool
call the model makes anyway is refused and never run. A model whose catalog
entry does not list `tools` runs the same way without the switch, because
OpenRouter answers HTTP 404 when a tool is offered to it; the turn shows one
notice saying so and uses the text-only system prompt. A model the catalog
does not know is offered tools.

A text-only tab gets no plan note, because the note names tools and commands.

With `leanContext` (Lean context) the turn leaves out the project knowledge
base, the skills list, the plan note, the shared cluster plan and the
Director's open-work list. The role, the cluster rules, the tool contract and
the tools stay, and pinned or picked skills are still sent. The client turns
Lean context on when Text-only is turned on; each can then be changed alone.
Other providers and the STANDARD, BLIND and ISOLATED access modes are not
changed by it.

#### Text-only cluster members

A text-only member cannot call `peer_read` or `peer_send`, so Arco does both
(`server/src/ws/textOnlyPeerMail.ts`):

- **System prompt.** The tool contract, the shared cluster plan, the
  efficiency and progress rules and the turn-wait rule are left out. The
  prompt is the text-only system prompt, `Your role in this cluster: <role>`
  when a role is set, and a fixed two-line note
  (`buildTextOnlyClusterSystemPrompt`).
- **Incoming mail.** At the start of a turn the waiting mail is drained
  through `peerRead` and added to the message under
  `--- Incoming peer mail ---`, one `From <name>:` block per message. Each
  message is recorded as `peer_message_received` with `inlined: true`, and
  the unread count drops. Mail from a Gemini member is still delivered only
  in a turn the operator started.
- **Replay.** `renderTranscript` adds a message marked `inlined` to the input
  it was sent with, in the same words, so a later request repeats the earlier
  one byte for byte and the cached prefix still matches.
- **Reply.** When the turn ends without an error, the reply text is sent to
  each member whose mail was in the prompt, through `peerSend`. The message
  guard, the mail tally, `peer_message_sent` and AUTO-PICKUP apply as for any
  reply, and the message keeps the chain depth of the turn that wrote it. A
  reply over the 16 KB mail limit is cut on a character boundary and ends
  with a note naming the member's tab. The full reply is also written to
  `peer-reply-<time>.md` in the member's workflow artifacts, and the note
  gives that path. A turn with no mail in its prompt sends nothing.

### Prompt caching

A prompt cache matches only an unchanged prefix, so the request is append-only:

- the system prompt, then the saved turns in order, then the new input;
- no recomputed summary of earlier turns in front of the history;
- tool rounds append to the same message list.

`cache_control: { type: 'ephemeral' }` breakpoints are added to a copy of the
messages at send time, never to the stored history: one on the system prompt,
one on the last message of the prior history (or, in a tool round, the last
message the previous request sent), and in tool rounds one on the newest
message. That is at most three, inside the limit of four that Anthropic models
accept. Vendors that cache automatically ignore the markers.

Every request carries `session_id: arco-<workflowId>`. OpenRouter uses it as
the sticky routing key, so a tab stays on the vendor that holds its cache from
the first turn. No vendor order is set, so OpenRouter can still fall back.

Text that changes between turns is kept out of the system prompt and added to
the end of the turn's message instead: the tab's plan note, the shared cluster
plan, the Director's open-work list and the waiting-mail notice. The plan note
and the shared plan are sent only when the replayed history holds no copy of
the same text (first turn, after a change, after a compaction). What was added
is recorded as a `turn_context` event, and `renderTranscript` puts it back on
the same message, so a later request repeats earlier turns byte for byte. A
changed plan therefore adds a new copy to the history; the older copy stays
until the next compaction.

Ollama, llama.cpp, LM Studio, Strata, DeepSeek and Claude CLI also get the
Director's open-work list with the turn's message instead of the system text,
for that turn only. Their shared plan stays in the system text: llama.cpp,
LM Studio, Strata and DeepSeek recompute a summary in front of the history
each turn, so a plan placed after it would be evaluated again every turn, and
Ollama's own compaction shortens long messages. Claude Native, Codex, Cursor
and Gemini are unchanged.

Usage reads `usage.prompt_tokens_details.cached_tokens` and `usage.cost`.
Cached tokens are a subset of input tokens, as for Codex, and the context
reading is the last request's prompt size over the model's `context_length`.

### Compaction

COMPACT, and automatic compaction between turns at the threshold (90% unless
changed; Agent tabs and cluster members, not Chat tabs), make one request with no tools to the tab's own model. The summary
keeps the task, operator corrections, decisions, files and commands, state and
open work. It is saved as `openrouter-compact-boundary.json` in the workflow's
state folder (owner-only, atomic, locked; a newer summary is never replaced by
an older one, and a cancelled request saves nothing).

After that, each request is the system prompt, two fixed messages holding the
summary, and the turns after the boundary. That prefix is stable again, so
caching resumes on it. The visible transcript is not changed. A handoff starts
a new conversation and the old summary stops applying. Incognito chats keep no
history and cannot be compacted.

`ARCO_OPENROUTER_MAX_TOOL_TURNS` (default 100, at most 500) limits the tool
rounds of one turn.

## ALLMODELS

ALLMODELS (allmodels.io) is a hosted, OpenAI-compatible API. Arco talks to it
with an API key through the same code as [OpenRouter](#openrouter): the shared
HTTP worker, the key store, the per-tab options, the history replay and the
compaction. `server/src/providers/allmodels.ts` holds what differs, which is
the wire format. Usage is billed by ALLMODELS.

It is offered on the same surfaces as OpenRouter and has the same exclusions:
no Utility agent, Smart AUTO-PICKUP evaluator, Voice Computer mode, ISOLATED
cluster members or Research cluster researchers. It is not a local model:
turns run side by side and FREE VRAM does not touch it.

### Key and endpoint

- The key is saved from Settings > Providers & models > ALLMODELS, or from
  Connections. It is kept in `~/.arco/auth.json` under
  `allmodels: { apiKey, updatedAt }`, with the same owner-only mode, atomic
  write and file lock as the OpenRouter key. The two keys are separate entries
  and neither is used for the other provider.
- `ALLMODELS_API_KEY` in the server environment is used when no key is saved.
- The key is never written to `settings.json`, never sent to the browser,
  never logged and never included in a support bundle. Error text from the
  endpoint is scrubbed of the key before it is shown.
- **TEST KEY** sends one `GET <base>/models` with `Authorization: Bearer <key>`
  and no other credential header. HTTP 200 passes.
- The base URL is `https://api.allmodels.io/oai`. `settings.allmodels.baseUrl`
  or `ALLMODELS_BASE_URL` can replace it, under the same rule as OpenRouter:
  `https://`, or `http://` to `127.0.0.1`, `localhost` or `[::1]` only.

### Models

A model field takes any name with no spaces, up to 200 characters, and the
name is sent to `/chat/completions` exactly as typed. A wrong name fails when
the turn runs, with the endpoint's own message.

The model list is optional. Settings > Providers & models > ALLMODELS reads
`GET <base>/models` (bearer key only) through `GET /api/allmodels/models`,
keeps the answer for five minutes, and shows it as a searchable **MODEL
LIST** with **REFRESH**. **TEST KEY** keeps the list its own request
returned. The parser accepts a plain OpenAI list, `{ data: [{ id }] }`, and
reads these optional fields: `name`, a context size from `context_length`,
`max_model_len`, `max_context_len` or `top_provider.context_length`,
`architecture.input_modalities` and `supported_parameters`. An entry whose
`id` holds a space is skipped.

Nothing waits for the list or depends on it:

- A turn never requests `/models`. It reads the list already held, and only
  for the context size.
- The provider counts as ready whenever a key and a valid base URL are set,
  including when `/models` answers 404 or 500 or returns nothing.
- The sign-in status starts a due refresh in the background and reports the
  list already held.
- A name the list does not hold is accepted everywhere.

`settings.allmodels.models` holds saved favorite names. Model fields list
them, and a tab or member started without a choice gets the first one. With
no favorites, model fields list the reported models and nothing is chosen by
default.

Every model is offered tools and sent attached images, whatever the list says
about it. Turn on **Text-only (no tools)** for a model that cannot call
tools; nothing switches it on automatically. The context meter and automatic
compaction use the context size the list reports for the model, and 128,000
tokens (`ARCO_ALLMODELS_CONTEXT_WINDOW`) when it reports none or does not
hold the model.

### Requests

| Part | ALLMODELS | OpenRouter |
| --- | --- | --- |
| Headers | `Authorization: Bearer <key>` and `Content-Type` | Also `HTTP-Referer` and `X-Title` |
| Messages | Plain OpenAI messages with string content | `cache_control` parts on the stable prefix |
| EFFORT | `reasoning_effort`: `low`, `medium`, `high` or `max`; None sends nothing | `reasoning: { effort }`, for models that list reasoning |
| Usage | `stream_options: { include_usage: true }` | Also `usage: { include: true }` |
| Routing | Nothing | `session_id` |
| `reasoning_details` | Never sent back | Returned on tool rounds |

Temperature, Min P, Repetition penalty and Frequency penalty are sent only
when set; an unset field is absent from the request. The options are stored
in the same `openrouterParams` blob, with the same ranges.

### Shared with OpenRouter

Text-only and Lean context, mail for a Text-only cluster member, the saved
long reply, the static system prompt with the plan and open work sent beside
the turn's message, and manual and automatic compaction all work as described
under [OpenRouter](#openrouter). The summary is saved to the same
`openrouter-compact-boundary.json` file in the workflow's folder.

The context meter and automatic compaction need a context size, and ALLMODELS
reports none. Arco measures against 128,000 tokens for every model.
`ARCO_ALLMODELS_CONTEXT_WINDOW` (4,096 to 4,000,000) sets another size. With a
model whose real window is smaller, use COMPACT before the meter fills.

`ARCO_ALLMODELS_MAX_TOOL_TURNS` (default 100, at most 500) limits the tool
rounds of one turn.

## External MCP integrations

External MCP servers that Arco surfaces as operator-attachable per-tab options. CONFIG > MCP SERVERS is available on Claude Native and CLI, Codex exec and app-server, Cursor and Antigravity CLI Agent tabs, Ollama, llama.cpp, LM Studio, Strata and DeepSeek Agent tabs. The registry list is shared across tabs; enablement and tool choices belong to each tab. Standard and BLIND cluster members have the same controls. Chat tabs and isolated members do not receive configured servers and do not show this section. Unlike the in-process per-cluster MCP server (Cluster + scope), these are operator-installed binaries running on the same machine. Arco's job is the UX (toggle, status, re-index button) + persistence of intent + spawn-time wiring to inject the server entry into the worker's `--mcp-config`.

Each entry below follows the same shape: install path → operator surface → fences → persistence shape.

### `codebase-memory-mcp` (`DeusData/codebase-memory-mcp`)

Tree-sitter → SQLite knowledge graph (Cypher-ish queries + BM25 + vector). 14 MCP tools including `search_graph`, `detect_changes` (git-diff blast radius), and `manage_adr`. **Deterministic, no LLM in the server itself** - the binary's value is structural code understanding, not curated memory. The only LLM-write surface in the entire package is `manage_adr`, and it is operator-prompted only (the model writes an ADR when the operator types "make an ADR for this") - passing the no-LLM-curated-memory test.

**Install path.** Single static binary. Operator-installed once per machine; see `docs/OPERATIONS.md`. **Hard invariant**: Arco ALWAYS invokes the binary with `--skip-config` because the binary's default install/run behavior auto-edits agent config files (`~/.claude/settings.json` and similar). The flag is wired into the one-shot reindex spawn and the attached MCP server configuration.

**Operator surface.**
- **CONFIG tab → `INDEXES & MEMORY` section** (`client/src/components/RightPanel/CodebaseMemorySection.tsx`). Per-tab "Attach codebase memory" checkbox, operator-typed index-path field (defaults to the workflow's cwd), status line, "Re-index now" button.
- **FILES tab → `BLAST RADIUS` sub-tab** (`client/src/components/RightPanel/BlastRadiusTab.tsx`). Shown only when memory is attached. Shows the index status. Ask a supported agent to use `detect_changes` to inspect the current changes.

**Wire shape.** Three WS messages - `attach_codebase_memory { workflowId, indexPath? }` / `detach_codebase_memory { workflowId }` (client→server), and `codebase_memory_state { workflowId, attached, indexPath?, lastIndexedAt?, fileCount? }` (server→client, fires on attach / detach / reindex). One HTTP route: `POST /api/workflows/:wfId/codebase-memory/reindex { indexPath? }` → 200 with `{ lastIndexedAt, fileCount? }` on success, 503 `binary_not_installed` when the binary isn't on PATH.

**Persistence.** `WorkflowConfig.codebaseMemory` + `WorkflowMeta.codebaseMemory` (same shape) carry the operator's intent across server restart. Detach retains `indexPath` so re-attaching is one click.

**Spawn-site wiring.** Claude CLI and Codex Agent turns receive the attached server through `mcpConfigWriter`. Chat tabs and isolated members do not receive it. The panel shows index status rather than tool output.

**Hard fences (autonomy four-question test).** (1) Operator-initiated - every action is a click. (2) Deterministic - tree-sitter + BM25 + SQL queries; no LLM in the loop on Arco's side. (3) Visible in `events.jsonl` - `codebase_memory_state` rides `broadcastWorkflow` which seq-stamps + persists. (4) Reversible - detach toggle is one click; the on-disk index is operator-managed.

### Adding a new external MCP

Future entries (e.g. operator-installed Linear / Jira MCPs) should follow the same shape: per-tab toggle on the CONFIG tab, intent persisted to `WorkflowConfig`/`WorkflowMeta`, a single workflow-scoped `<name>_state` push, optional HTTP one-shot endpoint for operator-initiated actions, spawn-site wiring through whatever `mcpConfigWriter` exists at the time. The brief lives here; the implementation lives in its own slice.

---

## Comparison matrix

| | Claude (CLI) | Claude (Native) | Codex (exec) | Codex (appserver) | Ollama | llama.cpp | LM Studio |
|---|---|---|---|---|---|---|---|
| Spawn | subprocess per turn | in-process SDK (long-lived) | subprocess per turn | subprocess long-lived (one per tab) | HTTP | HTTP (Arco-managed daemon) | HTTP (OpenAI-compat `/v1`) |
| Stream format | NDJSON | SSE (Anthropic Messages) | NDJSON (`--json`) | NDJSON over stdio (no `jsonrpc:"2.0"` envelope) | NDJSON | OpenAI SSE | OpenAI SSE |
| Session resume | UUID `--resume` | replay-from-`events.jsonl` (Arco-internal; no rollout file; append-only prefix + preserved thinking) | thread_id `exec resume` | `thread/resume` JSON-RPC | none | none | none |
| Native session file | `~/.claude/projects/.../X.jsonl` | - | `~/.codex/sessions/.../rollout-X.jsonl` | `~/.codex/sessions/.../rollout-X.jsonl` | - | - | - |
| Tool use | yes (rich) | yes (in-process Bash/Read/Edit/Grep/Glob/KillShell/TodoWrite/Task/AskUserQuestion/EnterPlanMode) | yes | yes | yes (server-side allowlist) | yes (server-side allowlist) | yes (shared Ollama server-side runtime) |
| Reasoning blocks | yes | yes (interleaved when model supports) | yes | yes | yes (`message.thinking` native + `<think>` fallback) | yes (OpenAI `reasoning_content`) | yes (OpenAI `reasoning_content` + `<think>` fallback) |
| Effort levels | up to 5 | up to 5 | model/catalog-driven; Astra: low through ultra | model/catalog-driven; Astra: low through ultra | per model (low=off + `thinking.values` levels; else low / high) | 2 (low / high) | 2 (low / high) |
| Auth | subscription / API key | OAuth subscription (`~/.arco/auth.json`) | subscription / API key | subscription / API key | none | none | none |
| Throttle detection | yes (regex + Retry-After) | yes (structured Anthropic error envelope) | yes (30 min cooldown) | yes (`error.codexErrorInfo`) | n/a | n/a | n/a |
| Retry on transient errors | yes (15/30/60s) | yes (header-aware `retry-after`, 15/30/60s fallback) | no | no | bounded pre-stream failover | bounded recovery | bounded recovery |
| Mid-turn cancel | yes (SIGKILL) | yes (loop-abort, in-process) | yes (SIGKILL) | yes (`turn/interrupt` + 5s ack; SIGKILL fallback) | yes (abort fetch) | yes (abort fetch) | yes (abort fetch) |
| Mid-turn steer | post-turn drain | drain hook between tool-result append + next API call | post-turn drain | `turn/steer` RPC (precondition: `expectedTurnId`) | yes (between tool-loop iterations) | yes (between tool-loop iterations) | yes (between tool-loop iterations) |
| Concurrent-writer guard | yes | n/a (Arco-internal session) | no | no | n/a | n/a | n/a |
| Auto-handoff support (after N compactions) | yes (CLI `compact_boundary`) | yes (`native_compacted`; needs auto-compaction) | no (exec reports no compactions) | yes (`contextCompaction` / `thread/compacted`) | yes (durable compaction; needs auto-compaction) | no - in-place auto-recovery instead (context fill / stall / tool-cap / reasoning runaway) | no |
| Server-side context-mgmt | n/a | operator-armed (`compact` OFF by default - CONFIG ADVANCED Claude API compaction (beta) toggle, gated on catalog support; `clear_thinking` / `clear_tool_uses` intentionally off) | n/a | n/a | n/a | n/a | n/a |
| Cluster peer tools | per-spawn stdio MCP child via `--mcp-config` | registered in-process | per-turn stdio MCP child via `-c mcp_servers.*` TOML overrides | per-appserver-process stdio MCP child via `-c mcp_servers.*` TOML overrides | in-process tool registry (`localClusterCapacity`, default 1) | in-process tool registry (`localClusterCapacity`, default 1) | no |
| Chat tabs | yes (+ web) | yes (+ web) | yes (+ web) | uses exec (+ web) | yes (+ web) | yes (not Incognito) | yes |
| Single-consumer | no | no | no | no | no | one model at a time per Arco (manager-owned) | no |
| Best at | long sessions, terminal interop, reviewers, handoff destinations | low-latency tool-loop work, server-side context mgmt, plan-mode + sandbox tools, Task fan-out | second-opinion review, primary work | primary work with mid-turn steer + structured cancel | local single-shot, sub-tasks | local multimodal, architectures Ollama hasn't shipped yet | local models via the LM Studio runtime (OpenAI-compat) |

**Cursor** and **Antigravity CLI** are not matrix columns. Cursor is a long-lived per-workflow ACP worker (`server/src/providers/cursor/`) driving `cursor-agent acp` - subprocess long-lived, JSON-RPC/ACP stream, `session/load` resume, `session/set_model` live swap, `session/cancel` + 5s hard-kill, post-turn steer drain, no per-turn tokens on the wire (Usage tab is authoritative). It IS a cluster member (`cursor` ∈ `ClusterMemberProvider`) - **cluster peer tools: in-process loopback StreamableHTTP MCP server** (Cursor ACP honors http/sse only, not stdio; fresh-only membership). See the [Cursor](#cursor) and [Antigravity CLI](#antigravity-cli) sections above.

---

## Error-classifier taxonomy

`server/src/providers/errorClassifier.ts` maps a provider error to a
`FailoverReason` and a `FailoverAction`. It complements `quota.ts`: quota
tracks provider *availability*, the classifier decides the *action* the
retry/fallback layer should take. Pure and side-effect-free  -
`classifyError(provider, err)` matches on both numeric status codes
(401/402/403/404/413/422/429/5xx) and case-insensitive substrings against the
flattened error message/type/code. It handles raw strings, `Error` objects, and
nested `{ status, error: { type, message } }` / Codex `codexErrorInfo` shapes.

> **Scope:** C1 ships the classifier module + its smoke only. The first consumer
> that wires `action` into control flow is **C2 - provider fallback chains**
> (below). C1/C2 do **not** rewire the live single-provider error path: the
> existing `markThrottled` parsing in `claude.ts` / `codex.ts` and
> the live primary turn are untouched, and a live primary turn never falls back.

`classifyError(provider: ProviderName, err: unknown) → { reason, action, permanent }`.
`permanent` is true when retrying the *same* request against the *same* provider
can never succeed (C2 fails closed fast rather than burning the backoff ladder).

| Reason | Action | Permanent | Trigger examples | Providers |
|---|---|---|---|---|
| `auth` | `rotate` | no | 401, `Unauthorized`, `token expired` / `reauthenticate` | all |
| `auth_permanent` | `fail` | yes | `invalid_api_key`, `authentication_error`, `revoked`, 403 `permission_error` | Claude, Codex |
| `billing` | `rotate` | yes | 402, `insufficient_quota`, `credit balance too low`, `past_due` | Claude, Codex |
| `rate_limit` | `backoff_then_rotate` | no | 429, `rate_limit_error`, `usage limit reached`, `too many requests` | Claude, Codex |
| `overloaded` | `backoff` | no | `overloaded_error`, 503/529, `service unavailable`, `capacity` | Claude |
| `context_overflow` | `compress` | no | `prompt is too long`, `context_length_exceeded`, 413, `request too large` | Claude, Codex |
| `model_not_found` | `fallback` | no | `model_not_found`, `does not exist`, `has been deprecated`, 404 on a model route | Claude, Codex |
| `content_policy_blocked` | `no_retry` | yes | `content policy`, `safety` / `responsible ai` filter, `output_blocked` | Claude |
| `oauth_long_context_beta_forbidden` | `fail` | yes | Anthropic `oauth_long_context_beta` beta forbidden for an OAuth/subscription account | Claude (Native) |
| `invalid_request` | `no_retry` | yes | 400/422, malformed request not otherwise classified | all |
| `server_error` | `backoff` | no | generic 5xx | all |
| `network` | `backoff` | no | `ECONNRESET`, `ETIMEDOUT`, `fetch failed`, `socket hang up` | all |
| `unknown` | `backoff` | no | anything unmatched (conservative - a transient blip gets a retry, not a fatal verdict) | all |

Smoke: `npm run smoke:error-classify` (pure unit - no WS, no server boot).

---

## Provider fallback chains

HTTP provider error envelopes retain their status when passed through text results. A 429 can advance to the next configured bounded-job provider; a 413 stays on context recovery, and transient server errors retain their retry classification. Ordinary prose containing an HTTP example does not supply a status.

`server/src/providers/fallbackChain.ts` runs a **bounded job** (a reviewer or a
research leg - never a live operator conversation) across an ordered list of
provider "legs". It spawns leg 0; if that leg fails with a classified error
whose `action` says "this provider can't serve us, move on", it advances to the
next leg. The first leg that succeeds wins; if every leg is exhausted, the
**last** leg's error result is returned verbatim so the caller's existing
error-surfacing path fires unchanged.

This is a **higher-level construct than** `WorkerManager`'s per-spawn
`fallbackModel` (a same-provider model swap inside one spawn). The chain is a
sequence of full `spawn()` calls across different `{provider, model}` legs; the
two compose (each leg may carry its own `fallbackModel`).

**Which `FailoverAction`s advance the chain** (single source of truth:
`ADVANCING_ACTIONS` in `fallbackChain.ts`):

| Action | Advance? | Why |
|---|---|---|
| `fallback` | **yes** | a model/provider swap is exactly what the chain is for (`model_not_found`) |
| `rotate` | **yes** | "this provider/account can't serve us" (transient `auth`, `billing`) |
| `backoff_then_rotate` | **yes** | the binding case: a throttle (`rate_limit`). A bounded job moves on rather than sitting in an in-place backoff. |
| `backoff` | no | a *bare* backoff (`overloaded` / `server_error` / `network` / `unknown`) is a same-leg retry concern - C2 surfaces it, no in-place retry |
| `compress` | no | `context_overflow` routes to compaction/handoff, **never** fallback - a sibling provider has the same window problem with the same payload |
| `no_retry` | no | `content_policy_blocked` / `invalid_request` - a verbatim retry anywhere fails the same way |
| `fail` | no | `auth_permanent` / `oauth_long_context_beta_forbidden` - a human step; surface it |

Note the deliberate split: `backoff_then_rotate` advances (the throttle case),
but a bare `backoff` does not. Advancing is a **pure rule** - `classifyError`'s
action is in the advancing set AND another leg exists. No LLM decides anything.

**Operator config (no UI in C2).** Per-role chains live under `fallbackChains`
in `~/.arco/settings.json` (the standard defaults → global → project cascade,
sanitized in `settings.ts`). The server **reads** them and never writes them
back - the "config read, not write" fence. Shape:

```jsonc
{
  "fallbackChains": {
    "reviewer": [
      { "provider": "codex",  "model": "gpt-5",  "effort": "high" },
      { "provider": "ollama", "model": "qwen3-coder" }
    ],
    "research": [
      { "provider": "claude", "model": "sonnet" }
    ]
    // "seed" is reserved but NOT consumed in C2 (see fence below)
  }
}
```

For a job, the **effective chain** is `[primaryLeg, ...the role's configured
legs minus a leg equal to the primary]`. When the role is unset/empty the chain
is just `[primaryLeg]` - i.e. **today's behavior, no fallback, no regression**.
Each advance emits a `provider_fell_back` event (chat system-notice +
`events.jsonl`); see [`PROTOCOL.md`](PROTOCOL.md).

**Wired call sites:** the reviewer (`runReviewer.ts`, role `reviewer`) and the
deep-research leg (`runResearch.ts`, role `research`),
resolved in `workflowHandlers.ts` (`resolveFallbackLegs`, which resolves Codex
accounts per leg and drops a leg it can't authenticate).

**Fence (bounded-only + logged + no live swap):**

- The **live primary turn never falls back.** It runs through `seedWorker.ts`'s
  `runPrimaryTurn`, which is *not* routed through the chain. A live primary turn
  fails closed and surfaces to the operator. The handoff seed also runs through
  `runPrimaryTurn` (it *is* the primary-turn primitive, just with a seed prompt),
  so the `seed` chain role is **deferred** - wiring it would mean routing the
  primary path through the chain, which the fence forbids.
- Every advance is **logged** (`provider_fell_back` → `events.jsonl`).
- The chain is **operator-opted-in** (hand-configured) and **reversible**
  (remove the chain → fallback stops; a failed run still surfaces the last leg's
  error).

Smoke: `npm run smoke:fallback` (pure unit - no WS, no server boot, no live
providers; stubs a throttle on leg 0 and asserts leg 1 runs + one
`provider_fell_back` fires, plus the `compress`/single-leg negatives).

---

## Cross-references

- The provider abstraction interface: `server/src/providers/types.ts`
- Factory: `server/src/providers/index.ts`
- How providers plug into the primitive flows: [`PRIMITIVES.md`](PRIMITIVES.md)
- The protocol messages providers emit: [`PROTOCOL.md`](PROTOCOL.md) (`worker_*` and `primary_*` groups)
- Capability detection: `server/src/capabilities.ts`
- Auth flows: `server/src/auth.ts`
- Quota / throttle tracking: `server/src/quota.ts`
- Error-classifier taxonomy: `server/src/providers/errorClassifier.ts` (see the taxonomy table above)
- "Don't regress X" invariants: [`GOTCHAS.md`](GOTCHAS.md)

Strata 0.2 separates app/Terminal and engine versions. `latestVersions.strata`
tracks engine packages for the host platform (and installed backend and variant)
from the component feed (release-note/legacy fallbacks),
not the app tag; current details are in [STRATA.md](STRATA.md#engine-and-component-updates).

## Retired provider history

Z.ai, the older Antigravity provider, and the dedicated Gemini provider have been removed. Existing workflow
metadata, transcripts, artifacts and provider identity remain readable through
the normal history tools. A retired provider cannot start or resume work; choose
a supported provider explicitly for new work. Arco does not uninstall external
applications or delete their profiles or credentials.

For Antigravity and Gemini, updating unrelated settings preserves retired
defaults until they are explicitly changed. Z.ai is different: legacy Z.ai
settings, including a Z.ai default provider and its model, are ignored when
settings are read, while existing secret files are left in place. Anything that
still names Z.ai (a saved template, a create request, a login or update-check
request) gets the Z.ai removal notice rather than a generic unsupported-provider
error.

## Related links

- [Feature reference](FEATURES.md)
- [Settings](SETTINGS.md)
- [Gotchas](GOTCHAS.md)
- [Documentation style](STYLE.md)

HANDOFF starts a fresh session and can help when changing to an unrelated task, correcting a worker on a wrong track, switching provider or model, or using a provider without compaction. Compaction is lossy but has no fixed limit. Plans, board, goal, artifacts and Git remain outside the conversation. QUICK builds a deterministic seed; ORIGINAL WORKER writes a reflection; FRESH SUMMARIZER uses a separate worker.

## Request completion bounds

OpenAI-compatible generation includes waiting for response headers in its stall deadline. llama.cpp uses the smaller of the recovery stall and turn budgets while recovery is enabled. Discovery keeps its three-second deadline through model-list JSON parsing. WebSearch keeps its deadline and operator cancellation active through JSON parsing.

OpenAI-compatible streams finish at `[DONE]`; Ollama streams finish at `done: true`, even when the HTTP body remains open. Claude CLI snapshots track text by message and block so repeated snapshots do not hide later blocks or shorter final answers.

Claude Native token-count telemetry has a five-second deadline and is cancelled by STOP. A cancelled or failed count falls back to response usage so turn completion does not wait on telemetry.

Claude Native checks MCP session health and launch settings at each turn boundary. Failed or closed sessions reconnect, and a changed command, arguments or environment replaces the previous session. Healthy unchanged sessions stay open.

FOLD and S-FOLD can restore a saved Claude Native conversation after a server restart, before its next turn. Deterministic Fold replays the saved log without needing provider credentials; Server Fold retains its normal request and fallback behavior.

Deterministic Fold keeps the newest complete question and answer together, even when that exchange exceeds the tail token target or is the whole saved conversation.

Claude CLI session watching belongs to the current workflow and session generation. A delayed load from an older reconnect or handoff cannot replay rows or replace a newer watcher.

Automatic Claude CLI calibration starts only while the same session remains idle. A new primary turn or cancellation during estimation or probe admission prevents a concurrent context probe.

STOP also revokes a normal message still preparing prompt or file context. It cannot enter a queue or start a provider turn after that cancellation.

For supported providers, a busy message resolves its selected one-shot skills before entering the queue. The same skill context is delivered once whether the provider consumes it as mid-turn steering or the queue runs it after the turn. Antigravity CLI delivers queued skill text on the follow-up turn.

## Local-model recovery and cluster tools

A successful larger context window is retained for later tool requests on that backend during the same turn. Peer escalation sends the larger window explicitly. Only identified context-overflow errors trigger widening; other request validation errors retain their original explanation.

Transient backend failures receive bounded retries even with one backend. DNS lookup failures can use the configured hostname fallback. A rejected structured review synthesis keeps the completed free-text review and reports the fallback.

Cluster coordination tools have a separate allowance from action tools, so joining a cluster does not remove file-writing and web-research tools. Local-model peer messages can retry with confirm after a status-confirmation response; the first-send guard still applies.

Claude Native file guards use the same resolved file identity as Read, Write and Edit. A linked project folder or an in-project file alias preserves the partial-read warning and first-edit tracking. Configuration protection checks both the requested name and the resolved target. These checks do not expand which folders file tools may access.

### Bounded file discovery

Claude Native and local-model Glob, and JavaScript Grep when used instead of ripgrep, skip Git-ignored directories and nested Git checkouts or worktrees below the search root. Each walk has an entry and time budget; a limited response says "results truncated" and asks for a narrower path or pattern. Individually ignored files and explicitly selected ignored folders stay searchable. Useful hidden folders remain searchable, including explicit `.github/**` patterns. Grep can also target a single file. Selecting a nested checkout itself as the search root searches that checkout normally. Ripgrep keeps its existing Git-ignore behavior and execution limit.

Claude Native and local-model Glob can return a directory alias for a directory-only pattern such as `src-link/`. The alias must resolve within the project and pass the path checks. Glob does not walk through directory aliases.

## Reading files and attachments

Arco-managed file tools read inside the project folder. Files elsewhere can be attached to the message. Provider-owned CLI tools follow their own permissions and are not confined by the Arco file-tool boundary.

Arco decodes file contents before sending them to a model. Local providers use
this reader for `Read`; Claude CLI, Codex and Cursor can use the read-only
`read_file` MCP tool for files in their workflow folder. It fits images,
extracts document text and reads notebook cells without extra software.
Other binary files produce a named-file note instead of raw bytes.

The same decoding applies to operator attachments, including Chat tabs that
have no file tools. Chat labels attachments by name and restores earlier uploads
within the same limits after restart; unavailable uploads require reattachment.
Claude Native and Claude CLI send PDF text by default; scanned pages provide fitted images. Agent attachment receipts explain how to request visual pages.

Larger PDFs send a bounded range and a notice; use `read_file` with `pages` for another range. For layout, charts or figures, use `pdf_mode: "visual"` with an explicit `pages` range. Word, Excel, PowerPoint,
OpenDocument and RTF files become text. Other local and CLI transports
receive extracted PDF text and fitted scanned-page images.

Large documents are bounded; use
`pages` on `Read` or `read_file` to select PDF pages, spreadsheet sheets,
presentation slides or notebook cells, for example `1-3,5`. Text files retain
line addressing through `offset` and `limit`.

Images use the selected transport's native image input. Ollama checks the
serving model's reported vision capability for every request. llama.cpp needs
both a vision-capable catalog entry and its projector. LM Studio uses native
model metadata when available; Strata and DeepSeek use their reported model
capabilities. An unknown or text-only model receives a clear image note.
MCP image results follow the same capability checks.

Codex exec, Codex app-server and Claude CLI receive file-reading guidance only
when the workflow file server is attached. Chat omits that guidance. Cursor ACP
uses its loopback file server in solo tabs too; cluster membership alone without
a working folder does not advertise file tools.

Codex enables its local image tool on both transports. Arco inspects `codex
features list`: CLIs advertising `view_image` receive `features.view_image=true`;
older CLIs retain `tools.view_image=true`. The probe is cached for one minute. Cursor ACP exposes the
file reader in solo and cluster tabs and avoids decoding binary bytes in its
text-file callback. Cursor print Agent turns use a temporary read-only file-reader
plugin in a private nested temporary folder, which meets Cursor's minimum plugin-path depth. When a workflow identity is supplied, it also exposes only `plan_list`,
`plan_ref_list` and `plan_ref_read` through a separate plan server. It receives
no plan writers, cluster board tools or configured registry tools. Chat turns
omit the project plugin and file-tool guidance while retaining decoded operator
attachments. Agent turns keep ask mode and the original workflow folder, and
remove the temporary plugin when the subprocess ends. It does not change saved Cursor MCP configuration or
approve unrelated MCP servers.


Claude CLI streaming input uses the documented `SDKUserMessage.message`
content blocks. Images and PDFs precede the request text. See the
[Claude SDK input schema](https://code.claude.com/docs/en/agent-sdk/typescript#sdkusermessage).

### Public URL files

Native `read_url`, local `WebFetch` and the read-only `fetch_file` tool in the Claude CLI, Codex and
Cursor file servers share the public URL reader. Fetched images become fitted
image blocks. PDFs provide selected page text or scanned-page images; Native `read_url` and `fetch_file` accept `pdf_mode: "visual"` with `pages` for selected visual pages. MCP tools return fitted images for visual pages. `pages`, such as `2-4`, also selects supported document ranges.
The range selects decoded content; the downloaded source still has a byte cap.

The direct reader accepts HTTP(S), checks every resolved address and rechecks
each redirect before following it. Loopback, private and link-local targets are
refused. Text downloads have a 128 KiB budget; media and document sources have
the shared 512 MiB limit. The direct request and decoding deadline is 10,000 ms.
Cancellation releases the response reader. Local WebFetch uses direct HTTP for all mode values; pages that require a browser may not load.

Native `read_url` returns PDF text and scanned-page images by default. Use `pdf_mode: "visual"` with `pages` for selected native PDF pages. It follows
Chat web access and the agent tool posture. WEB LOOKUPS / TURN also sets its
separate per-turn call cap, including failed attempts; the default is 15.
Its image and document results share Native context media limits. Reload keeps
the source URL and a receipt so the model can call `read_url` again.

### Local cluster board tools

Ollama, llama.cpp, LM Studio, Strata and DeepSeek expose all eleven `cluster_task_*` tools to standard-access cluster members with an attached task board. These tools list, show, create, claim, update, heartbeat, comment, link, unlink, block and submit completion reports through the existing cluster board API. Completion submits to review. A Director met sign-off closes a task when Board auto-done is on; direct done and archived changes remain operator-only.

The BOARD mode takes effect on the next turn. Detached boards and BLIND members receive no board tools, and execution repeats those checks. Local execution still requires AUTO mode and a workflow folder. Explicit tool allowlists still apply. Ollama models without native tools use the existing fenced-call protocol. LM Studio history requires the selected model to report `trained_for_tool_use` in its [native model metadata](https://lmstudio.ai/docs/developer/rest/list); false or missing metadata leaves history unattached. This does not change the older server's other tools. Ollama keeps attached board tools in its coordination core, outside relevance trimming; its tool cap grows by the attached coordination-tool count. Native and local providers share the board descriptions and argument schemas.

### Workflow plan tools on Native and local providers

Claude Native, Ollama, llama.cpp, LM Studio, Strata and DeepSeek offer `plan_create`, `plan_attach`, `plan_list`, `plan_ref_write`, `plan_ref_list` and `plan_ref_read` in Agent tabs with a workflow folder and identity. These are workflow plan tools, separate from cluster shared-plan tools and Native plan mode. Ordinary Chat tabs and ISOLATED Native members do not receive them. Local execution requires AUTO mode; explicit local tool allowlists still apply.

The schemas, descriptions, structure checks, reference slug validation and REST operations live in `server/src/planTools.ts`. MCP, Native and local adapters share them. Creating a plan attaches it to the calling workflow; model-supplied arguments cannot replace that identity or its project folder. Replacing a plan body or deleting a plan remains outside this tool family. Ollama ranks these tools as ordinary relevance candidates by default. Plan-related task context or an explicit plan request keeps all six for that turn, adding their count to the normal cap.

### MCP response media accounting

The MCP reader retains up to 20 decoded image blocks per tool response; PDF resources are decoded to text and scanned-page images. Encoded text resources use the bounded text path and do not consume that media count. A PDF document block can contain several pages; provider request guards count its actual pages separately. Source decoding remains bounded to 100 response entries and the per-source byte limit.

### Uploaded image storage

Uploaded JPEG and PNG files over 1 MiB (1,048,576 bytes) or 2,000 pixels on their long edge are optimized inside Arco's managed uploads folder. A successfully written, decoded and dimension-checked smaller file replaces the larger upload at the same path. The larger uploaded copy is deleted by that replacement; messages, event logs, saved file context and handoff/replay references continue to resolve. Arco does not keep a full-size upload backup.

Source format determines encoding: JPEG photos stay JPEG at quality 90, retaining EXIF orientation metadata; PNG screenshots stay PNG. PNG pixels are reduced only above the 2,000-pixel edge limit. Images are never enlarged. Files at or below both thresholds stay byte-identical. A failed write, verification or replacement, or an encoded result that is not smaller, leaves the upload untouched.

Only regular files beneath the managed uploads folder qualify. Symlinked files, links at or inside the uploads folder, escaping realpaths and files outside that folder are refused. A linked parent of the uploads folder is supported. Project images read through Read, file references or a request to inspect a path are never rewritten, replaced or deleted, and no copy is written beside them. PDF, Word and other non-image uploads are unchanged. Other image formats retain the existing model-copy behavior without replacing their uploaded originals.

Animated and 16-bit PNG uploads remain unchanged. The smaller copy keeps the picture, but PNG text chunks and colour profiles, and JPEG metadata other than EXIF, are not carried over.

Model fitting does not enlarge images. JPEG, PNG, GIF and WebP uploads that already fit the 2,000-pixel edge and 3.75 MiB model byte limits need no model-copy sibling; optional image converters are checked against the source dimensions.

### Earlier conversations after a handoff

Successful Handoff and Spawn operations save their source conversation and the event boundary used for the transfer. The latest seed and HANDOFFS panel show **From** and earlier sources. Opening one selects or reopens that conversation in HISTORY, limited to the recorded boundary; **Show full history** removes that display filter. A source request opens the side panel from a closed narrow drawer or focus mode. Closing a tab preserves the source. Deleted or archived sources remain unavailable until a retained archive is restored through Storage.

Source links survive restart and chains of handoffs, including a handoff within the same tab. Chat, incognito, BLIND and ISOLATED conversations do not receive these links. The links contain references, not copied transcripts. Eligible agents on Claude Native, Claude CLI, Codex exec and app-server, Cursor print and ACP, and local providers can use `handoff_history` to list, search and read their earlier conversation chain. CLI and Codex expose it through the workflow MCP server; Cursor uses its reader plugin or loopback server. Local providers keep it in the advertised subset when attached. Explicit tool allowlists still apply. Ollama models without native tools use the existing fenced-call protocol. LM Studio history requires the selected model to report `trained_for_tool_use` in its [native model metadata](https://lmstudio.ai/docs/developer/rest/list); false or missing metadata leaves history unattached. This does not change the older server's other tools. The tool and its availability block are rebuilt on ordinary turns and after compaction or model changes; Chat, incognito, BLIND and ISOLATED remain excluded.

`handoff_history` accepts `sources`, `list`, `search` and `read`. Source keys come from `sources`; turn ids come from `list` or `search`. Search is literal, case-insensitive and excludes tool calls/results unless `include_tools` is true. A no-match result explains that exclusion. Returned history is labelled as earlier conversation, not instructions.

Responses contain at most 20 turns and 24 KiB of JSON. Each text chunk is at most 8 KiB; repeat the same arguments with the returned cursor to continue a long turn or page. Previews are capped at 512 bytes. Binary payloads and reasoning events are excluded. The underlying reader may buffer existing log records, including oversized ones; these limits bound returned content, not internal log-reading memory. HANDOFFS reads availability from the server even when a reload loads only recent turns and omits the seed.
