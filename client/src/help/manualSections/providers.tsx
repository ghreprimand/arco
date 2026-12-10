import { DocRef } from '../../components/help/DocRef';
import type { Section } from '../../components/UserManual/manualTypes';
import { Code, Note, Table, Sub} from '../../components/UserManual/components';

export const providers: Section[] = [
  {
  id: 'providers-overview',
  group: 'Providers',
  title: 'Choosing a provider',
  body: (
  <>
  <p>If a provider CLI, sign-in process, language server or MCP server closes its input early, Arco stays running. Existing exit reporting and request timeouts still apply; failed requests are not automatically resent.</p>
  <p>Native and local-model file tools read inside the project folder and refuse links that leave it, including links used as search folders. Links to files inside the same folder remain usable. New nested files can still be created. Files outside the project folder are attached to the message instead of opened through the file tool.</p>
  <p>
  A provider is the model service behind a workflow tab. Use this table to
  pick one by transport, session resume, tool use and reasoning controls.
  </p>
  <p>
  Nine providers are supported for Agent workflows and saved Chat. Incognito
  supports a smaller set (see Chat in Workflows &amp; sessions).
  </p>
  <Table
  headers={['Provider', 'Transport', 'Resume', 'Tool use', 'Reasoning', 'Effort levels']}
  rows={[
  ['Claude', <>cli subprocess or native <Code>@anthropic-ai/sdk</Code></>, 'UUID', 'rich', 'yes', '5'],
  ['Codex', <>exec subprocess or long-lived <Code>app-server</Code></>, 'thread_id', 'yes', 'yes', 'model-dependent; Astra up to ultra'],
  ['Antigravity CLI', <>ACP (<Code>agy acp</Code>)</>, 'session/load', 'provider-owned tools', 'yes', 'low / medium / high / xhigh'],
  ['Cursor', <>ACP (<Code>cursor-agent acp</Code>, JSON-RPC over stdio)</>, 'session/load', 'yes (fs + permission callbacks)', 'model-dependent', 'baked into model id'],
  ['Ollama', 'HTTP', 'none (transcript replay)', 'yes (server-side allowlist)', 'model-dependent', 'low plus model-advertised levels'],
  ['llama.cpp', 'HTTP (singleton llama-server)', 'none (transcript replay)', 'yes (OpenAI-format + XML fallback)', 'model-dependent', 'low / high thinking toggle'],
  ['DeepSeek / Xolotl', 'HTTP (guarded user service)', 'none (transcript replay)', 'yes (Chat web-only)', 'yes', 'none, low, medium, high'],
  ['Strata', 'HTTP (standalone OpenAI-compatible /v1)', 'none (transcript replay)', 'yes (local allowlist; Chat web-only)', 'yes', 'none, low, medium, high'],
  ['LM Studio', 'HTTP (OpenAI-compatible /v1, configurable endpoint)', 'none (transcript replay)', 'yes (reuses local allowlist)', 'model-dependent', 'low / high thinking toggle'],
  ]}
  />
  <Note>
  Z.ai, Gemini (dedicated Google paths) and the older Antigravity provider have been
  removed. Existing history that named them remains readable; new work
  must use a supported provider. Details are in{' '}
  <DocRef path="docs/PROVIDERS.md">docs/PROVIDERS.md</DocRef> under
  retired provider history.
  </Note>
  <p>Antigravity CLI uses the official <Code>agy acp</Code> program and its own account-wide Google sign-in. Settings, Providers and models offers LOG IN, and Connections offers Sign in to Antigravity CLI; both have a terminal fallback. A successful in-app login updates the sign-in status. Only Gemini models are offered. Agent tabs, saved Chats and cluster members can use provider tools.</p>
  <p>AUTO-PICKUP can wake a Gemini member for eligible incoming mail. Mail from Gemini waits for NUDGE. Gemini can be a Research Director, and on Linux a researcher with the separate GEMINI FOR RESEARCH sign-in. Incognito and reviewers are unavailable.</p>
  <p>Arco sends the submitted text and attachments, a visible attached-plan reminder, and the available Arco skill list on the first turn. In Agent tabs and standard cluster members, the list is sent again on resume when its entries change. Expand the skill line to read it. Each Gemini sub-agent start appears as a compact line with its role and prompt.</p>
  <p>The reminder names edits since the last successful turn. TUNE MD defaults to <Code>AGENTS.md</Code>. The CLI reads the project's <Code>AGENTS.md</Code> and <Code>GEMINI.md</Code> and its installed skills itself. Arco file and plan tools, and cluster tools for members, are available through MCP. Install native skills through the CLI.</p>
  <p>In the Agent composer, use SKILLS to choose APPLY ONCE, RUN a built-in or PIN TO TAB. Matching cluster pins also apply to Gemini.</p>
  <p>Gemini can pause a turn with a question card in Agent tabs, saved Chats and regular cluster members. Choose or type an answer and select SEND ANSWERS to resume the turn. Optional fields can be left blank, including when every field is optional. DISMISS declines the question. STOP cancels the turn.</p>
  <p>SAFE asks on ordinary permission requests. AUTO approves once. This applies when a Git commit message, board task or peer message describes a schedule.</p>
  <p>Arco refuses the <Code>/schedule</Code> command and permission requests for the CLI&apos;s built-in scheduling tool. The conversation shows the reason and omits the arguments. The CLI can also act without asking Arco for permission.</p>
  <p>A Chat has its own working folder with OPEN FOLDER. AUTO tools can reach any file the user&apos;s account can access. Deleting the Chat deletes its working folder and files.</p>
  <p>The ANTIGRAVITY row in Versions shows the installed and latest versions. Latest unavailable means the public release number could not be read. Select the row to run its updater and check the installed version again.</p>
  <p>Hover, focus, tap or click G to see usage bars, even when sign-in status is unknown. A successful reading or Gemini turn updates G immediately. If usage is unavailable while sign-in status is unknown, select Open Connections. Each opening and REFRESH reads usage again. The previous reading stays visible while updating.</p>
  <p>COMPACT shows any context measured during the command. Check the context meter after the next ordinary Gemini turn for retained usage.</p>
  <p>If Gemini keeps showing the inline ICO warning, open HANDOFF, choose ORIGINAL WORKER, and select ROTATE in an Agent tab or a standard member outside Research. The same tab continues from a recap, with the earlier transcript and existing files still available. For icon inspection, ask Gemini to use Arco&apos;s <Code>read_file</Code>.</p>
  <p>Token and context usage appear in Arco. G shows the quota groups returned by the CLI, with a fallback to <Code>/usage</Code> when Arco cannot read them.</p>
  <Note kind="tip">
  The most common operator pattern: <strong>Claude as primary</strong>, with
  Codex for cross-family review. Pick the family that tends to disagree most
  usefully with the primary.
  </Note>
  </>
  ),
  },
  {
  id: 'provider-claude',
  group: 'Providers',
  title: 'Claude',
  body: (
  <>
  <p>A Native Task child shows and saves the model requested by the Task call. Queued follow-ups keep their own replies in restored context and reviews. Steering before the first visible reply retains the original request as well as the new instruction.</p>
  <p>In Claude CLI Chat, WEB permits web search and fetch without an extra permission prompt. WEB off removes that pair; local project tools remain unavailable.</p>
  <p>Spawn from HISTORY keeps the selected earlier conversation even when it falls outside the recent replay tail. Cancelled handoffs preserve prior context. Older derived summary caches are rebuilt automatically.</p>
  <p>Native and local Read use bounded chunks and refuse special files. Their text output caps remain 256 KiB and 32 KiB. Native also recognizes byte-order-marked UTF-16 text. Use offset and limit for later lines.</p>
  <p>Non-UTF-8 text without NUL bytes and with fewer than 1% unexpected control bytes per 16 KiB chunk is decoded as Windows-1252 with a short notice. Line ranges apply to the decoded text. Control-heavy data remains a binary-file note.</p>
  <p>A selected range containing NUL bytes receives a binary-file note even after a text-only header. Grep skips binary files, including control-heavy legacy data, searches UTF-8, UTF-16 and Windows-1252 text, and reports shortened long lines. Native ripgrep keeps later text matches when it reports a binary file.</p>
  <p>Local WebFetch and the CLI file server&apos;s read-only <Code>fetch_file</Code>{' '}
  tool share a public HTTP(S) reader. Images are fitted; documents provide
  decoded text and scanned PDF pages provide images. Use <Code>pages</Code>{' '}
  for a selected range. Text downloads stop at 128 KiB; media sources have
  a 512 MiB cap. Private addresses and unsafe redirects are refused.</p>
  <p>MCP tool responses retain up to 20 decoded image blocks; PDF resources are decoded to text and scanned-page images. Encoded text resources do not consume that count. Provider request guards count PDF pages separately.</p>
  <p>Native request limits follow the model window: 100 images at 200k and 600 above; 100 PDF pages below 1M and 600 at 1M or above. Unknown models use 100 each. Encoded media uses 128 MiB on the first-party API and a conservative 20 MiB on custom endpoints. Fetched text and tool inputs do not count as media. Fetched base64 PDFs count their real pages.</p>
  <p>Native uses 200K for Sonnet 4/4.5 and Opus 4/4.1/4.5, including dated IDs: 100K retained prompt tokens means 50% context fill, with 100 images and 100 visual PDF pages. The retired Sonnet 1M beta does not apply. Sonnet 4.6 and newer 1M families retain their larger windows. Haiku 5.5 uses 1M; Haiku 4.5 stays at 200K.</p>
  <p>When needed, Native replaces older media with text receipts between requests. One notice totals the replaced images and PDF documents when the turn ends, leaving out empty categories. Attach or request a file again to bring it back. An in-progress tool round retains its signed reasoning.</p>
  <p>New media that alone exceeds a limit gets a notice with the limit and totals. Use COMPACT or HANDOFF, then attach or request the file again. Upload paths do not grant Read access outside the workflow. Unaffected histories stay unchanged.</p>
  <p>Claude Native Read, Task helpers and operator attachments use Arco&apos;s own file decoder. PNG, JPEG, GIF, WebP, AVIF, HEIC, TIFF, BMP and ICO are fitted without installing a converter. Images keep their full frame, within 2,000 pixels per side and 5 MB base64. ICO uses its largest embedded image.</p>
  <p>SVG provides bounded source text and a fitted preview. Rendering uses no scripts, external resources or system fonts. Text requiring a font may be absent from the preview; the source remains available.</p>
  <p>Claude Native and Claude CLI send PDF text by default. Scanned pages provide fitted images. Larger PDFs use a bounded range and a notice.</p>
  <p>Use <Code>pages</Code> to select document ranges. For PDF layout, charts or figures, use <Code>pdf_mode=visual</Code> with an explicit page range. Word, Excel, PowerPoint, OpenDocument and RTF become readable text. Notebooks retain cells and outputs.</p>
  <p>Notebook cell selection also works when metadata comes first. SVG outputs include source and a fitted image. Unsupported rich outputs leave a receipt with the cell number and media type. Macros, links and code are never executed.</p>
  <p>After reload, Native retains MCP media receipts with the original tool name and input. Re-run that tool to inspect its image or document again.</p>
  <p>Word ranges use page breaks and bounded sections, not printed-layout pages. Legacy embedded images without section mappings are available in whole-document reads. Source files have a 512 MB safety limit. Oversized or malformed files explain how to supply a smaller range or image.</p>
  <p>MCP images and embedded documents use the same decoder. Linked resources are described without fetching them. Saved events and summaries retain receipts rather than encoded media. After reload or compaction, use Read for a saved file or re-run the original MCP tool for its result. Utility jobs remain text-only and have no file tools.</p>
  <p>In Agent tabs, Ollama, llama.cpp, LM Studio, Strata and DeepSeek restore up to two recent fitted images and 8 KiB of decoded file text on later turns and reload. Current attachments take priority. Older receipts name saved files or the original tool and input. Use Read or request another range for detail; missing files produce a notice.</p>
  <p>Ollama, llama.cpp and LM Studio replay earlier file records in separate messages labelled Arco historical file context. These are records written by Arco, not new requests. Assistant text resembling a receipt remains assistant text. A file not listed needs a real Read call before its contents can be described; a listed reference may also need Read for detail. Existing saved conversations need no migration. Ollama compaction keeps the same separation.</p>
  <p>Local file snapshots belong to Conversation files, outside ARTIFACTS. Repeated reads reuse snapshots with identical saved content. Older snapshots remain readable. They are not automatically deleted. Operator ARCHIVE, RESTORE and DELETE include them. Each saved result keeps at most two images and 32 KiB of text; request preparation considers up to 64 references. Incognito keeps tool-file context in bounded memory only, cleared on close or reset.</p>
  <p>Native Read keeps the partial-read warning when output is capped. A complete later read clears it. Linked project folders and in-project file aliases refer to the same file for this warning and first-edit tracking. Configuration protection checks both the requested name and the resolved target.</p>
  <p>Native and local Glob and JavaScript Grep skip ignored directories and nested Git checkouts or worktrees below the search root. Entry and time budgets report results truncated; narrow the path or pattern to continue. Individually ignored files and explicitly selected ignored folders stay searchable. Useful hidden folders remain searchable, and Grep can target one file.</p>
  <p>Claude Native and local-model Glob can return a directory alias for a directory-only pattern such as <Code>src-link/</Code>. The alias must resolve within the project and pass the path checks. Glob does not walk through directory aliases.</p>
  <p>Grep reports invalid patterns and search failures as errors. If Bash cannot save full output, its newest tail remains available and the result explains the storage failure. Registry MCP schemas retain their referenced definitions.</p>
  <p>CLI snapshots retain every text block and the final answer without repeating streamed text. Local HTTP generation bounds waiting for response headers. Completed local streams finish at their done marker, even if the connection stays open. Model discovery and WebSearch deadlines remain active while reading JSON.</p>
  <p>
  CLI version and help checks stop after five seconds when a process stalls.
  Codex interrupt and compaction deadlines include the initial server reply.
  </p>
  <p>
  Native file edits that replace every occurrence use non-overlapping matches
  from left to right, including matches recovered through whitespace normalization.
  Lines outside those matches stay unchanged.
  </p>
  <p>
  Claude runs through one of two transports, Native or CLI. This section
  covers choosing a transport, the model list, sign-in, and the behaviors
  that differ between the two.
  </p>
  <Sub>Transports</Sub>
  <Table
  headers={['Transport', 'What it is', 'Notes']}
  rows={[
  [<Code key="n">native</Code>, <>Long-lived in-process worker using <Code>@anthropic-ai/sdk</Code> with Claude-Code-compatible OAuth headers.</>, 'Default for new homes. Arco-owned tools, mid-turn steer, hooks, plan-mode, Task fan-out and context-management controls.'],
  [<Code key="c">cli</Code>, <>Per-turn <Code>claude</Code> subprocess.</>, 'Full Claude Code feature surface and two-way terminal interop.'],
  ]}
  />
  <ul>
  <li>Saved transport choices are kept.</li>
  <li>
  The toggle is per-tab in CONFIG, with cascade defaults in Settings.
  </li>
  <li>
  Reviewers and handoff seeds always run on <Code>cli</Code>.
  </li>
  <li>
  Native workers are disposed after handoff, so the next turn rebuilds from
  the post-handoff transcript.
  </li>
  </ul>
  <Sub>Models</Sub>
  <p>
  The picker carries the family aliases (<Code>haiku</Code>,{' '}
  <Code>sonnet</Code>, <Code>opus</Code> = OPUS LATEST) plus pinned versions:
  Fable 5.2 / 5.1 / 5, Sonnet 5, Opus 5.5 / 5 / 4.8 / 4.7 / 4.6 and OPUS 1M.
  </p>
  <p>
  Opus 5.5 (1M context, five effort levels) and Fable 5.2 / 5.1 use preserved
  thinking on Native. The request prefix is frozen per worker, and config
  changes are appended as system notes rather than rebuilding it. Effort is
  always sent explicitly.
  </p>
  <p>Dated versions of bare Fable 5 and Mythos 5 keep their original model behavior.</p>
  <p>Fable 5.2 and Mythos 5.2 have 1M context and five effort levels. Switching a tab from 5.2 to another model drops its earlier reasoning; the request still works.</p>
  <p>Claude Native token-count telemetry stops after five seconds or when STOP is clicked. The context display then uses response usage, so a stalled count cannot delay turn completion.</p>
  <p>Native reconnects failed or closed MCP sessions at the next turn. Changed server commands, arguments or environment settings replace the old connection then; healthy unchanged sessions stay open.</p>
  <p>Claude CLI reconnects and handoffs retain only the current session watcher. A delayed load of an older session cannot mix its rows into the conversation.</p>
  <p>Automatic Claude CLI context calibration waits for an idle session. Starting a new turn cancels pending calibration admission, so the probe cannot run alongside that turn.</p>
  <p>STOP also cancels a message still preparing prompt or file context, before it starts a provider turn or enters a queue.</p>
  <p>Claude Native can also be cancelled while startup loads handoff history and sub-agent settings. An interrupted correction that has not entered history is kept for the next prompt.</p>
  <p>Selected one-shot skills also accompany mid-turn steering. Busy messages keep the same skill context whether consumed during the turn or delivered afterward.</p>
  <Sub>Sign-in</Sub>
  <p>If Claude CLI reports a revoked sign-in, use RE-LOGIN in the notice, then review and resend the turn.</p>
  <ul>
  <li>
  <strong>CLI transport</strong> uses <Code>claude auth login</Code>, run in
  Arco&apos;s terminal. It prints a URL and a paste-code prompt, so it works
  from any device. An API key is the fallback if{' '}
  <Code>ANTHROPIC_API_KEY</Code> is set.
  </li>
  <li>
  <strong>Native</strong> uses Arco&apos;s in-app Claude Native OAuth flow and
  keeps the existing sign-in as Default. Additional Native accounts have their own credentials.
  </li>
  <li>
  Native approval redirects to <Code>localhost:53692</Code>, which only
  resolves when the browser is on the Arco machine. From another device, copy
  the &quot;can&apos;t connect&quot; page&apos;s URL into the paste box.
  </li>
  <li>
  The Native sign-in row is under Settings &gt; Providers and models &gt;
  Sign-in, accounts and local endpoints.
  </li>
  </ul>
  <Table
  headers={['Control', 'Action']}
  rows={[
  ['LOGIN', 'Starts the Native sign-in flow.'],
  ['OPEN SIGN-IN', 'Link to the provider sign-in page while a sign-in is in progress.'],
  ['SUBMIT', 'Sends a pasted code.'],
  ['CANCEL SIGN-IN', 'Abandons the flow.'],
  ['LOGOUT', 'Removes the stored tokens.'],
  ]}
  />
  <p>In Connections &gt; Claude or the Settings sign-in group, use ADD NATIVE ACCOUNT, name it, then use LOGIN for that profile. Use RENAME ACCOUNT to change its name. LOGOUT signs out of the selected account.</p>
  <p>Choose CLAUDE NATIVE ACCOUNT when creating a tab or cluster member. CONFIG changes the account for an idle tab. The choice is kept on reopen. A tab with no saved choice uses Default.</p>
  <p>If a saved account is signed out, sign into that account. This also applies when requesting a Genesis Assist suggestion. If the saved account is unavailable or was only a label, choose an account in CONFIG before sending another message.</p>
  <p>Native sign-in uses a separate random state and PKCE verifier. The verifier stays on the server and does not appear in the browser sign-in or callback URL. Local callbacks and manual URL paste use the same guarded flow.</p>
  <p>Saved Native login tokens go to Anthropic unless <Code>claudeNative.baseUrl</Code> is set in the global settings file. Project settings and an inherited <Code>ANTHROPIC_BASE_URL</Code> cannot redirect them. Workflows and the Native evaluator use the same destination; a change applies to the next turn or evaluation.</p>
  <p>Saved-login requests use only their OAuth credential. An unrelated environment API key is not forwarded by Native workflows or their evaluator. API-key-only SDK connections keep their own key and endpoint.</p>
  <p>A custom destination receives the saved token. Configure only a trusted endpoint. Remove the global setting to restore Anthropic. There is no endpoint UI control.</p>
  <p>Native status reads one of these messages:</p>
  <ul>
  <li>
  <em>Credentials present; execution unverified</em> - tokens are stored.
  Arco has checked only the local credentials, not made a request with them.
  </li>
  <li><em>No Native credentials stored</em> - none exist.</li>
  <li>
  <em>Credentials present; refresh needed on next use; execution
  unverified</em> - the access token has expired and will be renewed by the
  next turn.
  </li>
  <li>
  <em>Authentication problem reported; review Native sign-in</em> - a request
  reported a sign-in problem; sign in again.
  </li>
  <li>
  <em>Status unknown</em> or <em>Status stale; refresh to check credentials</em>
  - the check failed or is older than six minutes.
  </li>
  </ul>
  <Sub>Ultracode (sticky, CLI-only)</Sub>
  <p>
  Ultracode puts the tab in the same deep multi-agent mode as{' '}
  <Code>ultracode</Code> in the Claude CLI. Each turn, Claude authors a{' '}
  <Code>Workflow</Code> that fans out a background subagent fleet.
  </p>
  <ul>
  <li>
  Turn it on with the CONFIG toggle, or the <Code>⚡ ULTRACODE</Code> box at
  tab creation.
  </li>
  <li>
  The harness WorkflowTool exists only in the <Code>claude</Code> binary;
  Native&apos;s raw SDK can&apos;t host it. Ultracode therefore forces the{' '}
  <Code>cli</Code> transport and pins <Code>xhigh</Code>, restoring the base
  transport when turned off.
  </li>
  <li>
  A background workflow emits an early &quot;launched&quot; result, then the
  real synthesis. Arco holds intermediates and settles the turn on the final
  synthesis at process exit.
  </li>
  <li>
  The fleet runs in the background, invisible to the normal Activity stream.
  While a fan-out runs, the <Code>ACTIVITY</Code> tab grows a live{' '}
  <Code>⚡ FLEET</Code> panel (agent count plus per-subagent task and last
  tool).
  </li>
  </ul>
  <Note kind="warn">
  Ultracode is operator-armed, reversible and logged, but it runs a fleet
  unattended with full access and spends heavily. See{' '}
  <Code>docs/PROVIDERS.md</Code>.
  </Note>
  <Sub>Tools and hooks (Native)</Sub>
  <p>
  <strong>Native hooks.</strong> Native walks project and user{' '}
  <Code>.claude/settings.json</Code> hook files and runs command hooks as
  Claude Code's hooks reference describes: <Code>UserPromptSubmit</Code>,{' '}
  <Code>PreToolUse</Code>, <Code>PostToolUse</Code>,{' '}
  <Code>PostToolUseFailure</Code>, <Code>Stop</Code>,{' '}
  <Code>SubagentStop</Code> (a Task child, matched against its agent type),{' '}
  <Code>PreCompact</Code> and <Code>Notification</Code>.
  </p>
  <p>
  <Code>PreCompact</Code> runs before COMPACT and FOLD, matched against{' '}
  <Code>manual</Code> or <Code>auto</Code>; exit code 2 skips that
  compaction. <Code>Notification</Code> runs when an approval card has
  waited 6 seconds (<Code>permission_prompt</Code>) and 60 seconds after a
  turn ends with nothing sent since (<Code>idle_prompt</Code>); it cannot
  block anything.
  </p>
  <p>
  A hook's <Code>if</Code> field takes one permission rule, such as{' '}
  <Code>Bash(git *)</Code> or <Code>Edit(*.ts)</Code>, and the hook runs only
  for tool calls that match it. On events other than tool events, a hook
  with <Code>if</Code> never runs. Hook input includes{' '}
  <Code>transcript_path</Code>, the tab's event log.
  </p>
  <p>
  Exit code 2 blocks where Claude Code blocks: it rejects a prompt, refuses a
  tool call, or keeps the model working after <Code>Stop</Code>. After a tool
  has run, the hook's reason is added next to the result. Any other non-zero
  exit is a non-blocking error shown in the tab, and the action goes ahead.
  </p>
  <p>
  JSON on stdout works as documented: <Code>permissionDecision</Code>{' '}
  <Code>deny</Code> refuses, <Code>ask</Code> parks the call on an approval
  card, <Code>updatedInput</Code> replaces the input, and{' '}
  <Code>additionalContext</Code> reaches the model.{' '}
  <Code>continue: false</Code> ends the turn and <Code>systemMessage</Code> is
  shown to you.
  </p>
  <p>
  <Code>onFailure: "block"</Code> makes a hook that fails, times out or cannot
  start block the action. <Code>async</Code> runs a hook in the background,
  and its context reaches the model with the next request.{' '}
  <Code>asyncRewake</Code> also runs in the background; exit code 2 wakes the
  model with the hook's message, starting a turn when the tab is idle.
  </p>
  <p>
  Closing or handing off the tab ends background hooks and background Bash
  commands that are still running, together with the processes they started.
  When a hook or shell command times out, Arco ends its running process tree,
  including background Git Bash processes it can still identify.
  </p>
  <p>
  Hooks and the Bash tool run in <Code>/bin/sh</Code> on Linux and macOS and
  in Git Bash on Windows, as in Claude Code. Without Git Bash they run in
  PowerShell: the model gets a <Code>PowerShell</Code> tool instead of{' '}
  <Code>Bash</Code>, hooks that match <Code>PowerShell</Code> fire for it,
  and the tab shows one notice. Every safety check applies to it as to Bash.
  </p>
  <p>
  To use Git Bash, install Git for Windows, or set{' '}
  <Code>CLAUDE_CODE_GIT_BASH_PATH</Code> to its <Code>bash.exe</Code>.
  </p>
  <p>
  A hook can name its shell with <Code>"shell": "bash"</Code> or{' '}
  <Code>"shell": "powershell"</Code>. With <Code>"args"</Code> it starts{' '}
  <Code>command</Code> as a program with those arguments and no shell, on
  every system; <Code>{'${CLAUDE_PROJECT_DIR}'}</Code> is filled in. A hook
  that cannot start is skipped with a notice and does not block, unless it
  sets <Code>onFailure: "block"</Code>, or it is a shell-form{' '}
  <Code>PreToolUse</Code> hook on Windows without Git Bash.
  </p>
  <p>
  <strong>Tool postures (Native-only).</strong> A per-tab posture pill scopes
  which Arco tools the model sees:
  </p>
  <Table
  headers={['Posture', 'Tools the model sees']}
  rows={[
  [<Code key="f">full</Code>, 'No filtering. The default.'],
  [<Code key="c">coding</Code>, 'Full local toolset minus web research.'],
  [<Code key="r">review</Code>, 'Read / Grep / Glob / Bash / TodoWrite / AskUserQuestion. No mutation, no Task fan-out, no web.'],
  [<Code key="ch">chat</Code>, 'Read / Grep / Glob / TodoWrite / AskUserQuestion only.'],
  ]}
  />
  <p>
  The keep-sets are deterministic. Dynamic opt-in tools (<Code>mcp__*</Code> /{' '}
  <Code>peer_*</Code> / <Code>ctx_*</Code>) are never stripped by a posture.
  </p>
  <Sub>Limits and retries</Sub>
  <ul>
  <li>
  <strong>API overload retry loop.</strong> <Code>overloaded_error</Code>{' '}
  envelopes are caught, surfaced as a system notice, and retried with
  15s/30s/60s backoff up to 3 attempts. The session id is the same and the
  retry is idempotent.
  </li>
  <li>
  <strong>Rate-limit header parsing (Native).</strong> When the server
  sends a timing hint (<Code>retry-after</Code> /{' '}
  <Code>anthropic-ratelimit-*-reset</Code>), the parsed header sizes the wait
  instead of the fixed ladder. The wait is capped at 5 minutes
  (<Code>MAX_RATE_LIMIT_WAIT_MS</Code>).
  </li>
  <li>
  The 15s/30s/60s ladder is the fallback only when no header is present.
  Native sets the Anthropic SDK&apos;s <Code>maxRetries</Code> to 0, so
  Arco&apos;s ladder is the only retry path, with no hidden internal
  double-retry.
  </li>
  <li>
  Native also retries temporary gateway errors (HTTP 502, 503, 504 and
  520-524), connection failures and timeouts, within the same three-attempt
  limit. Cancellation stops immediately. If attempts run out, a plain notice
  explains that the conversation is intact; send another message to continue.
  Partial output from a retried attempt is retracted before regeneration.
  </li>
  <li>
  <strong>Throttle detection.</strong> A stderr regex catches &quot;usage limit
  reached&quot; messages and surfaces them in the QuotaBadge with a reset time.
  </li>
  <li>
  <strong>Output cap.</strong> 50 MB per turn by default. Beyond that a
  truncation notice appears and the worker is forced to settle.
  </li>
  <li>
  <strong>Image and PDF attachments</strong> are sent as native stream-json content
  blocks. Other documents and notebooks provide decoded text, and other binaries
  provide a note. Path labels identify the source alongside its content.
  </li>
  <li>
  <strong>Concurrent-writer guard</strong> - see <em>Native sessions &amp;
  resume</em>.
  </li>
  </ul>
  <Sub>Web research and context (Native)</Sub>
  <p>
  <strong>Native web research.</strong> Claude Native advertises Anthropic
  server tools (<Code>web_search</Code> / <Code>web_fetch</Code> plus the
  required server-side code-execution descriptor). It does not use Arco&apos;s
  local SearXNG search and direct WebFetch implementation; Anthropic runs
  those calls inside the Messages API.
  </p>
  <p>
  <Code>read_url</Code> reads public file links through Arco. Images arrive as
  fitted image blocks, PDFs as text or scanned-page images, and office files as text. Use pdf_mode=visual with pages for selected PDF pages.
  It follows Chat web access and agent tool posture. WEB LOOKUPS / TURN sets
  its separate per-turn call cap, including failures; the default is 15.
  Reload keeps a source receipt for reading the URL again.
  </p>
  <p>
  Retention is model-dependent. Fable/Mythos 5.2 / 5.1 and Opus 5.5 keep thinking
  and the frozen request prefix. Other models can prune completed evidence,
  but never mutate the latest assistant message or remove a server-tool call
  referenced by its protected result.
  </p>
  <p>
  <strong>Native CTX accounting.</strong> The worker header&apos;s{' '}
  <Code>CTX</Code> is retained next-turn context, measured with{' '}
  <Code>messages.countTokens()</Code> after those retention rules.
  </p>
  <p>
  The Activity tab can show much larger <Code>prompt</Code> /{' '}
  <Code>cache-read</Code> / <Code>cache-write</Code> numbers on
  server-web-tool turns. Those are provider processing telemetry, not
  conversation footprint.
  </p>
  </>
  ),
  },
  {
  id: 'provider-codex',
  group: 'Providers',
  title: 'Codex',
  body: (
  <>
  <p>Delayed steering acknowledgements stay with the turn that received the instruction. A rejected old steer cannot reappear after STOP. Cancelled work cannot pin an old session onto a newer provider.</p>
  <p>Late turn acknowledgements cannot restart a completed turn. Generated images are saved and announced before completion. App-server receives enabled registry servers and restarts its child before the next turn when a launch definition changes.</p>
  <p>Context and code-mode metadata follow the selected account home, then <Code>CODEX_HOME</Code>, then the CLI default. Concurrent catalog refresh failures use the same saved snapshot or normal picker fallback for every caller.</p>
  <p>
  Codex is OpenAI&apos;s Codex CLI, with frontier-tier reasoning and native
  thread_id resume. Use it as a primary or as a cross-family reviewer.
  </p>
  <Sub>Transports and sign-in</Sub>
  <Table
  headers={['Transport', 'How it runs', 'Notes']}
  rows={[
  [<Code key="e">exec</Code>, 'Per-turn subprocess.', 'No interactive reply bridge. Reviewers and handoff seeds always run on exec regardless of the tab default.'],
  [<Code key="a">app-server</Code>, 'Long-lived per-tab JSON-RPC child.', 'The default for new Arco homes. See App-server features below.'],
  ]}
  />
  <p>
  <strong>Auth:</strong> In SETTINGS &gt; AUTHENTICATION, use LOG IN on CODEX (OPENAI) and complete the device sign-in. MORE ACCOUNTS contains optional profiles for separate OpenAI accounts. A profile without a custom home uses the Arco data folder. API-key fallback applies if <Code>OPENAI_API_KEY</Code> is set.
  </p>
  <Sub>Models and effort</Sub>
  <p>
  The cold default is <Code>gpt-6.2-sol</Code>; a live account catalog supplies
  its own default. Which models Codex offers depends on the account and on the
  Codex version: an older Codex does not offer newer models. When a tab&apos;s
  saved model is not offered, its turns run on Codex&apos;s default model and the
  chat says which; choose a model in the picker or update Codex.
  </p>
  <p>
  The picker uses the
  selected model&apos;s live catalog, so the effort levels offered follow the
  model:
  </p>
  <Table
  headers={['Model', 'Role', 'Effort levels']}
  rows={[
  [<Code key="s62">gpt-6.2-sol</Code>, 'Cold default', 'low / medium / high / xhigh / max / ultra'],
  [<Code key="a62">gpt-6.2-astra</Code>, 'Complex coding', 'low / medium / high / xhigh / max / ultra'],
  [<Code key="a">gpt-6-astra</Code>, 'Earlier Astra', 'low / medium / high / xhigh / max / ultra'],
  [<Code key="s61">gpt-6.1-sol</Code>, 'Near-Astra at lower cost', 'low / medium / high / xhigh / max / ultra'],
  [<Code key="s">gpt-6-sol</Code>, 'Everyday coding workhorse', 'low / medium / high / xhigh / max / ultra'],
  [<Code key="l">gpt-6-luna</Code>, 'Fast and affordable', 'Stops at max'],
  ['Older models', '-', 'Can expose fewer levels'],
  ]}
  />
  <p>
  Codex tabs default to the selected account/model&apos;s live MAX context
  value (currently about 828K effective for Astra). CONFIG can return a tab
  to STANDARD (about 258K). A provider-reported window takes precedence.
  </p>
  <p>
  The catalog refreshes when the CLI changes its local model list, on the next
  Arco catalog request. The browser polls every 30 minutes; reload the page to
  request it sooner without restarting Arco. GPT-6.2 Sol and Astra support image
  input. STANDARD is about 475K effective for Sol and 258K for Astra; MAX is
  about 828K for both. Provider-reported values take precedence.
  </p>
  <Note kind="warn">Codex describes ultra as maximum reasoning with automatic
  task delegation. Provider-internal delegated-agent activity is not fully
  represented in Arco&apos;s transcript. Choosing it does not create an Arco
  cluster or grant a new Arco orchestration surface.</Note>
  <Sub>Sandbox modes</Sub>
  <ul>
  <li><Code>read-only</Code> - reviewers always force this. Reads only.</li>
  <li><Code>workspace-write</Code> - provider sandbox permits workspace writes. The default for primaries.</li>
  <li><Code>danger-full-access</Code> - no provider sandbox. Use only when the implications are understood.</li>
  </ul>
  <p>These are Codex sandbox modes, separate from Arco&apos;s browser file views and built-in file-tool path checks. Shell commands and provider CLI tools follow their own execution, approval and sandbox settings; Arco&apos;s allowed-root policy does not constrain them.</p>
  <p>Both Codex transports explicitly enable live web search in Agent tabs.
  Chat follows its web-access toggle, including resumed exec turns.</p>
  <p>Ordinary Codex Chat always uses <Code>exec</Code>, even when settings or a saved tab select app-server. Saved app-server conversations resume the same Codex session ID on exec, preserving provider history. Its header shows EXEC.</p>
  <p>Shell, local image readers, extensions, hooks, skills and project instructions are disabled on start and resume; user config and rules are excluded. Sub-agent creation, goals and patch tools are also disabled. Unsupported installations refuse the message before a model turn.</p>
  <p>WEB enables the exec host for live web tools while Chat restrictions stay in force; WEB off disables the host. Agent tabs keep their normal tools.</p>
  <p>Word and other documents arrive as text; attached images remain explicit image inputs. There is no mid-turn steering; send the next message after the reply. Native compaction and structured questions require an Agent tab on app-server. Computer mode keeps its separate privileged transport.</p>
  <Sub>App-server features</Sub>
  <p>
  CONFIG can switch a tab from <Code>exec</Code> to <Code>app-server</Code>.
  App-server adds:
  </p>
  <ul>
  <li>Structured <Code>turn/interrupt</Code> cancel.</li>
  <li>Non-destructive <Code>turn/steer</Code> mid-turn input.</li>
  <li>File-reading guidance when Arco file tools are attached, also on exec and
  Claude CLI. Chat does not receive this guidance.</li>
  <li>Local image attachments. Arco enables the image tool using the setting
  advertised by the installed Codex CLI, with a fallback for older versions.</li>
  <li>A crash-recovery circuit breaker.</li>
  <li>Capture of blocking and async agent questions (below).</li>
  </ul>
  <p>Initial and steered attachments use the same decoder. Fitted images become
  local image inputs; documents and notebooks provide text, and other binaries
  provide a note. Path labels identify the attachment alongside its content.</p>
  <p>
  <strong>Agent questions.</strong> Answer inline or open the composer&apos;s{' '}
  <strong>? QUESTIONS</strong> button. Options retain descriptions, and a
  typed answer is available when offered.
  </p>
  <ul>
  <li>
  Async questions let the agent continue and close when that turn ends.
  Afterward, send a normal message instead.
  </li>
  <li>Select DISMISS to close a pending question without answering. A phone notification already sent cannot be recalled.</li>
  <li>
  A named toast opens the asking worker. A question mark on its tab and a
  highlighted cluster card remain until the question settles.
  </li>
  <li>Claude Native AskUserQuestion uses the same visibility.</li>
  </ul>
  <Sub>Quirks worth knowing</Sub>
  <ul>
  <li>
  <strong>Resume mode is narrower.</strong> <Code>codex exec resume</Code>{' '}
  doesn&apos;t accept <Code>--color</Code>, <Code>-s</Code>, <Code>-C</Code>, or{' '}
  <Code>--add-dir</Code>. Arco drops them on resume; sandbox maps to{' '}
  <Code>--full-auto</Code> or <Code>--dangerously-bypass-approvals-and-sandbox</Code>.
  </li>
  <li>
  <strong>thread_id capture.</strong> The first-turn thread_id arrives in the
  init event. Arco records a placeholder UUID immediately, then reconciles it
  in place once the real id arrives.
  </li>
  <li>
  <strong>Token semantics.</strong> Codex&apos;s <Code>cached_input_tokens</Code>{' '}
  is a SUBSET of <Code>input_tokens</Code>, not additive. Arco&apos;s CTX bar
  handles this correctly, but when cross-referencing token counts in the CLI
  itself, do not add the two.
  </li>
  <li>
  <strong>Reasoning tokens roll forward.</strong> High-effort GPT-5.x turns
  put significant tokens in hidden reasoning. They accumulate into the next
  turn&apos;s prompt, so Codex session ctx grows faster than visible chat
  would suggest.
  </li>
  <li>
  <strong>Compactions count toward auto-handoff.</strong> On the app-server
  transport Arco counts each compaction Codex reports, its own and the ones
  COMPACT or auto-compaction start, once per compaction.
  </li>
  </ul>
  </>
  ),
  },
  {
  id: 'provider-cursor',
  group: 'Providers',
  title: 'Cursor (ACP · ~153 models incl. Grok)',
  body: (
  <>
  <p>ACP and print preserve multibyte text across streamed chunks. Cancelling compression finishes when the compression stops, without leaving a timer that can kill a later turn.</p>
  <p>
  Cursor&apos;s metered subscription fronts ~153 models (Grok 4.5, GPT-5.x,
  Claude, GLM, Kimi) under one login. Use it to reach many frontier families
  from one provider.
  </p>
  <p>
  Arco drives it through <Code>cursor-agent acp</Code> (ACP = Agent Client
  Protocol, real JSON-RPC 2.0 over stdio). The design is cloned from the
  Codex <Code>app-server</Code> mechanics: a long-lived in-process worker plus
  a per-turn wrapper. Its letter on dots and badges is <Code>X</Code>.
  </p>
  <Sub>Sign-in</Sub>
  <p>
  Sign in from Connections &gt; Cursor or from LOG IN on the Cursor row in
  Settings; both run <Code>cursor-agent login</Code> inside Arco and show its
  link. Current Cursor CLIs keep the session in the system keyring on Linux
  and macOS, and in <Code>auth.json</Code> otherwise. Arco reads it fresh
  without unlocking a locked keyring; a locked keyring reads as status
  unknown, not signed out.
  </p>
  <p>
  On Linux, Cursor reads the keyring only inside a desktop session. When the
  sign-in is in the keyring, Arco hands Cursor the name of your running
  desktop session. If there is none, the status says the sign-in is out of
  reach; press LOG IN to sign in where Arco reads.
  </p>
  <p>
  Prefer LOG IN to the RE-LOGIN command. A copied command run in a terminal
  is set to store the sign-in where Arco reads it.
  </p>
  <p>
  An already-running ACP child can retain old credentials.
  </p>
  <p>
  A recognized sign-in failure shows a re-login card and retires that child.
  Log in, then resend. The next turn creates a fresh worker and resumes the
  session where Cursor supports it.
  </p>
  <Sub>Models and effort</Sub>
  <p>
  The full roster comes from a live <Code>cursor-agent models</Code> catalog
  (1h server cache, 30-min client poll). <Code>auto</Code> is the default.
  Cursor sessions can offer models that list leaves out, such as GLM 5.3.
  Arco saves the models each session offers and adds the missing ones, so
  they appear after one Cursor conversation has run on this computer.
  </p>
  <p>
  Cursor bakes reasoning effort <em>into the model id</em> (<Code>-low</Code> /{' '}
  <Code>-high</Code> / <Code>-xhigh</Code> / <Code>-max</Code>). The picker is
  therefore a two-part <strong>family and effort</strong> control, with
  optional <strong>FAST</strong> / <strong>THINK</strong> toggles.
  </p>
  <ul>
  <li>
  It only offers combinations the catalog actually advertises and resolves to
  the exact id. It never synthesizes one, so <Code>xhigh</Code> cannot be sent
  accidentally when <Code>high</Code> was picked.
  </li>
  <li>
  <Code>auto</Code> hides the effort control; Cursor&apos;s router picks model{' '}
  <em>and</em> effort.
  </li>
  <li>
  The status chip reads the effort back out of the resolved id, so it always
  shows the true tier.
  </li>
  </ul>
  <Sub>Turn controls</Sub>
  <ul>
  <li>
  <strong>ACP is bidirectional.</strong> Unlike the Codex app-server, the agent
  calls back mid-turn (<Code>fs/read_text_file</Code>,{' '}
  <Code>fs/write_text_file</Code>, <Code>session/request_permission</Code>,{' '}
  <Code>terminal/*</Code>). The worker answers these or the turn hangs.
  Permissions are auto-approved in the current transport.
  </li>
  <li>
  <strong>Steer.</strong> Type mid-turn and the message is queued and
  dispatched as a follow-up the moment the turn finishes. This preserves
  output; Cursor&apos;s native barge-in is not used.
  </li>
  <li>
  <strong>Cancel</strong> asks the session to stop and hard-kills after 5s if
  it doesn&apos;t settle.
  </li>
  <li>
  <strong>Resume.</strong> Reopening a tab resumes the prior ACP session via{' '}
  <Code>session/load</Code>. If the id is gone, it falls back to a fresh
  session with a notice.
  </li>
  <li>
  <strong>Live model-swap.</strong> Changing the model in CONFIG swaps it{' '}
  <em>in-session</em> with no respawn. A &quot;model swapped&quot; notice
  appears on the next turn.
  </li>
  <li>
  <strong>Model check.</strong> Every new or resumed session selects the chosen
  model and confirms it. Cursor runs each model with the settings saved for it
  in the Cursor CLI (for example Grok 4.7 High Fast). When the chosen variant
  differs, a notice names both models and the model chip shows the one in use.
  To use another variant, choose it once in the Cursor CLI (<Code>/model</Code>),
  then HANDOFF. Choosing a Cursor model in Arco also makes it the CLI&apos;s
  default.
  </li>
  <li>
  <strong>Sign-in.</strong> Connections &gt; Cursor signs in from Arco and shows
  the link to open. When Cursor rejects the saved sign-in, the status reads
  Sign-in rejected and the chat shows a sign-in notice; sign in again and
  resend. Sign-in failures never stop a tab from retrying; three other start
  failures in a row do, until HANDOFF.
  </li>
  </ul>
  <Sub>North star and clusters</Sub>
  <p>
  <strong>North-star.</strong> A per-tab NORTH STAR objective (CONFIG or{' '}
  <Code>/goal</Code>) folds into every Cursor turn&apos;s prompt above the
  request. It is the same steering context the other providers get: pure
  context, no model authority.
  </p>
  <p>
  <strong>Cluster member.</strong> A Cursor tab can be a full cluster member in
  any role, at any model (Auto or any frontier id). It exchanges notes with
  peers via <Code>peer_list</Code> / <Code>peer_send</Code> /{' '}
  <Code>peer_read</Code> and the shared task board, same as a Claude or Codex
  member. The cluster plan/role fold also takes effect.
  </p>
  <p>
  One caveat: add a Cursor member when creating the cluster, or via the
  members panel&apos;s <em>fresh-spawn</em> button. An existing standalone
  Cursor tab can&apos;t be pulled into a cluster, because its underlying
  session is fixed at start; a fresh member gets the peer tools wired in from
  the first turn.
  </p>
  <Sub>Chat attachments</Sub>
  <p>Cursor Chat reads only the text and attachments sent with the message.
  Each turn uses a private folder, removed afterwards or at the next server
  start after a crash. WEB enables Cursor&apos;s web search and fetch; WEB OFF disables them. File reads, shell,
  code search, lint, browser and MCP tools are excluded. Relative paths, full paths
  and links do not grant access to computer files.</p>
  <p>Documents arrive as extracted text. Images arrive as fitted copies through
  Cursor&apos;s image input. Arco checks the installed version first and refuses
  unsupported image inputs without falling back to a file reader. A version
  missing the required Chat controls cannot run Chat. Agent tabs and reviews
  keep their project access. Cursor account, team or model refusals appear
  as a plain sentence naming Cursor.</p>
  <Sub>Review and other primitives</Sub>
  <p>
  <strong>Primitives are read-only.</strong> When Review (or a
  fresh-summarizer Handoff, DOCS, research, compare) runs on a Cursor tab, the
  reviewer runs as a throwaway <Code>cursor-agent -p --mode ask</Code>{' '}
  process. This is a separate, read-only Q&amp;A session, <em>not</em> the
  live tab.
  </p>
  <p>
  It can read the codebase to ground its answer but cannot write or run
  shell, and it never touches the transcript of the tab that launched it.
  With a workflow folder and identity, it can list plans and list or read
  their reference docs. It receives no plan writers, cluster board tools or
  configured tool-server tools.
  </p>
  <p>Arco gives each run a private nested temporary plugin folder and removes it when the run ends.</p>
  <p>Cursor COMPACT from the remote console reaches the same native compression handler as the desktop. A running turn or a missing saved session still prevents compression.</p>
  <Sub>Usage and context</Sub>
  <p>If Cursor usage pages are capped or end before their reported total, Arco shows an incomplete-usage error and withholds monthly totals. Open the dashboard for the complete period.</p>
  <p>
  <strong>Usage.</strong> The ACP stream carries no token counts, so the
  header <Code>X</Code> dot is live-status only. Billed MTD $/token detail
  lives on the Cursor dashboard; Arco&apos;s authed usage poll attributes
  spend per workflow via the ACP <Code>sessionId</Code>.
  </p>
  <p>
  The Usage tab shows a polled month-to-date spend card plus the{' '}
  <em>Included in Pro</em> allocation gauge. Hovering the header&apos;s{' '}
  <Code>X</Code> status dot shows a compact version with two bars:
  </p>
  <ul>
  <li>The included-plan gauge (Cursor&apos;s blended percentage used).</li>
  <li>The separate <em>Other Models</em> quota.</li>
  <li>Both are Cursor&apos;s own numbers, never reconstructed from local token totals.</li>
  </ul>
  <p>
  <strong>Context management.</strong> Cursor automatically summarizes older
  history as its context fills. ACP exposes no trustworthy retained-token
  count, so the worker header says <Code>CTX: Cursor-managed</Code> instead of
  inventing a percentage.
  </p>
  <p>
  Use <Code>⊟ COMPACT</Code> (or type <Code>/compress</Code>) to run
  Cursor&apos;s native compression command against the live ACP session. Arco
  sends it without the normal cluster/north-star prefix so the slash command
  remains recognizable. <Code>HANDOFF</Code> remains the clean-session escape
  hatch.
  </p>
  <Note kind="tip">
  Grok 4.5 in an Arco tab is just Cursor with the model set to a{' '}
  <Code>grok-4.5-*</Code> id - the same picker holds every frontier family.
  </Note>
  <Sub>What ships</Sub>
  <p>All Cursor transports now ship. The current feature set:</p>
  <ul>
  <li>Spawnable primary, the full model picker and badge X.</li>
  <li>Steer, cancel, session resume and live model-swap (no respawn).</li>
  <li>The north-star system-prompt fold.</li>
  <li>
  Read-only reviewer/handoff/DOCS primitives (the{' '}
  <Code>cursor-agent -p --mode ask</Code> print path).
  </li>
  <li>
  <strong>Cluster membership.</strong> Peer tools ride an in-process loopback
  MCP, since Cursor honors MCP over http/sse only; this also lights up the
  cluster-plan fold.
  </li>
  <li>The Usage-tab card and header hover described above.</li>
  </ul>
  <p>See <Code>docs/PROVIDERS.md</Code> for transport detail.</p>
  </>
  ),
  },
  {
  id: 'provider-ollama',
  group: 'Providers',
  title: 'Ollama (local models)',
  body: (
  <>
  <p>A successful larger context window is retained for later tool requests on that backend during the same turn. Peer escalation sends the larger window explicitly. Only identified context-overflow errors trigger widening; other request validation errors retain their original explanation.</p>
  <p>Transient backend failures receive bounded retries even with one backend. DNS lookup failures can use the configured hostname fallback. A rejected structured review synthesis keeps the completed free-text review and reports the fallback.</p>
  <p>Cluster coordination tools have a separate allowance from action tools, so joining a cluster does not remove file-writing and web-research tools. Local-model peer messages can retry with confirm after a status-confirmation response; the first-send guard still applies.</p>
  <p>Settings, Providers and models offers <strong>Small-context tools for Ollama cluster members</strong>. This optional setting keeps file, shell, mailbox, plan-reading and board-reading tools, and removes WebSearch, WebFetch, board changes, plan changes and other tools for those members. It is off by default and applies on the next turn. Turn it off to restore the usual selection.</p>
  <p>After a completed handoff, local replay keeps the new brief and subsequent exchanges. Cancelled handoffs keep earlier context. Literal USER and AGENT labels in quoted text or code remain part of their original message.</p>
  <p>Fenced tool mode keeps plan checkbox changes callable. Ordinary code and JSON examples remain answers; explicit malformed tool blocks still report argument errors. Native and local Write create nested parent directories on Windows. HTTP throttling can advance a configured fallback chain for a bounded job; context overflow stays on context recovery.</p>
  <p>
  Ollama runs models locally: no subscription, no rate limits, no remote
  calls. It is bound by local GPU/RAM and the capabilities of the models
  pulled.
  </p>
  <Sub>Connection</Sub>
  <p>
  <strong>Auth:</strong> none. Arco probes the daemon on{' '}
  <Code>OLLAMA_URL_BASE</Code> (default <Code>http://localhost:11434</Code>).
  The header LIVE/READY chip indicates whether a model is currently loaded.
  </p>
  <Sub>Built-in tool runtime</Sub>
  <p>
  Ollama&apos;s HTTP API is stateless: when the model emits tool_calls, the{' '}
  <em>caller</em> executes them and feeds results back. Arco implements a
  server-side tool loop with these tools:
  </p>
  <Table
  headers={['Tool', 'Notes']}
  rows={[
  [<Code key="r">Read</Code>, '32 KB byte cap, refuses directories. Chunk via offset/limit for larger files.'],
  [<Code key="g">Glob</Code>, 'Cwd-rooted matching with entry and time budgets. Skips ignored folders and nested checkouts; reports results truncated. Individually ignored files and explicit ignored-folder scopes remain searchable.'],
  [<Code key="gr">Grep</Code>, 'JavaScript search over one file or a folder. Skips ignored folders and nested checkouts; 5,000-file and entry/time walk limits, 64 KB output cap. Reports truncation.'],
  [<Code key="w">Write</Code>, 'mkdir -p parents. Refuses to clobber a directory.'],
  [<Code key="b">Bash</Code>, '/bin/sh -c in cwd (Git Bash on Windows; on Windows without Git Bash the PowerShell tool instead). 60s default timeout, 600s ceiling. Combined stdout+stderr capped at 64 KB. STOP ends the active tree; tab close drains active shell cleanup for up to 15s. A fully redirected background job whose command already returned is outside this tracking.'],
  [<Code key="ws">WebSearch</Code>, <>Hits operator&apos;s local SearXNG (<Code>ARCO_SEARXNG_URL</Code>, default <Code>http://127.0.0.1:8888</Code>). Bang syntax (<Code>!g foo</Code>) routes engines.</>],
  [<Code key="wf">WebFetch</Code>, <>Shared public URL file decoder for images and document ranges. All modes use direct HTTP; sites requiring a browser may not load. Each redirect is checked before it is followed. Private destinations are refused.</>],
  ]}
  />
  <Table
  headers={['Mode', 'Behavior']}
  rows={[
  ['AUTO', "The primary's default. Executes tools server-side."],
  ['SAFE', 'Returns a denial string the model sees as the tool result. The loop converges without an operator-approval surface.'],
  ]}
  />
  <p>Arco-managed file tools stay within the project folder, but the browser private-folder list is not applied inside projects. Agents can read project content such as <Code>.claude</Code> or <Code>.codex</Code>. Files outside the project folder are attached to the message instead of opened through the file tool. Claude Native also asks before writes to a small set of sensitive targets. Browser file views use separate private-path checks.</p>
  <p>These file checks are not a shell sandbox. AUTO runs local-model Bash commands, while SAFE returns a denial. Provider CLI tools follow their own sandbox and approval settings.</p>
  <p>Mid-turn cancel remains available at any time in either mode.</p>
  <Sub>Limitations to keep in mind</Sub>
  <ul>
  <li>
  <strong>Smaller context windows.</strong> Most local models have 32K-128K
  windows; the CTX bar reports them honestly.
  </li>
  <li>
  <strong>No native session resume.</strong> The transcript is replayed each
  turn; Ollama&apos;s prefix cache makes this cheap as long as the prefix is
  byte-stable. Sampler / num_ctx overrides are intentionally NOT plumbed:
  they&apos;d invalidate the cache. Configure these in the Modelfile instead.
  </li>
  <li>
  <strong>Current local baseline.</strong> Qwen3.6-27B is the expected
  high-context local coding model: tool use, image attachments, 262K
  context, and SearXNG-backed WebSearch and direct WebFetch when configured.
  </li>
  <li>
  <strong>Mid-turn steer.</strong> Ollama uses Arco&apos;s own tool loop, so
  steer can land between tool-result append and the next model call.
  </li>
  <li>
  <strong>Cluster guardrails.</strong> In cluster mode, local workers
  get private recovery nudges if they stop after preparatory text or
  try to finish an assigned task without <Code>peer_send</Code>. The
  retry is bounded so a confused local model cannot loop forever.
  </li>
  <li>
  <strong>Reasoning support depends on model.</strong> Models with{' '}
  <Code>RENDERER qwen3.5</Code> / <Code>PARSER qwen3.5</Code> (qwen3-coder,
  qwen3-vl-thinking, deepseek3, gpt-oss) emit native{' '}
  <Code>message.thinking</Code>. Older models embed{' '}
  <Code>&lt;think&gt;</Code> tags in content; Arco&apos;s ThinkSplitter
  handles both.
  </li>
  <li>
  <strong>Reviewer slot</strong> uses a read-only allowlist (Read / Grep /
  Glob / WebSearch / WebFetch) and forces AUTO mode (so tools execute).
  </li>
  </ul>
  <Note kind="tip">
  Best use of Ollama in Arco: cheap second-opinion reviews from a different
  family (gpt-oss reviewing Claude), or fully-local primary work on a project
  where subscription quota should stay unused.
  </Note>
  </>
  ),
  },
  {
  id: 'provider-llamacpp',
  group: 'Providers',
  title: 'llama.cpp (local models, GGUF catalog)',
  body: (
  <>
  <p>If the managed server exits or reports a process error, ready state clears and the next request can load a replacement.</p>
  <p>A port fix uses the same endpoint for launch, health checks and inference. The last host or port override wins; malformed ports are refused before launch.</p>
  <p>
  llama.cpp runs local GGUF models with Arco owning the server process. Use it
  when a model feature, such as a new vision architecture, has not reached
  Ollama yet.
  </p>
  <p>Catalog aliases must stay unique, including renames. A save, delete or diagnosis fix refuses a changed catalog rather than replacing later work. Reload it and review the change again; a refused fix does not reload the model.</p>
  <p>
  The catalog at <Code>~/.arco/llamacpp.json</Code> declares each loadout up
  front (alias / GGUF path / context size / GPU layers / capability flags). A
  singleton <Code>llama-server</Code> process is spawned with the right flags
  on first use.
  </p>
  <p>
  Switching aliases mid-workflow SIGTERMs the old server and warms the new
  one.
  </p>
  <Sub>Why this exists alongside Ollama</Sub>
  <p>
  Vision-capable architectures often land in llama.cpp weeks before Ollama
  wires up the multimodal projector path; Qwen3.6 was the motivating case.
  The text-only ergonomic edge of Ollama is unchanged. llama.cpp is the escape
  hatch when a feature Ollama hasn&apos;t shipped is required.
  </p>
  <Sub>Setup and catalog editing</Sub>
  <p>
  <strong>Auth:</strong> none. Arco probes for the binary
  (<Code>llama-server</Code> on the PATH, or <Code>llama-server.exe</Code>{' '}
  on Windows; point at a specific file with <Code>ARCO_LLAMACPP_BIN</Code>)
  and confirms <Code>~/.arco/llamacpp.json</Code> parses cleanly.
  </p>
  <p>
  Capabilities are operator-declared (no <Code>--show</Code>-equivalent on
  llama-server).
  </p>
  <p>
  The Settings panel ships a llama.cpp catalog editor with per-row alias /
  ggufPath / mmprojPath / ctxSize / ngl / capability checkboxes. Per-row
  controls:
  </p>
  <ul>
  <li>
  <Code>Load now</Code> pre-warms the binary so the next workflow turn
  doesn&apos;t pay the 20-30 s cold-start.
  </li>
  <li>
  <Code>Unload</Code> frees VRAM immediately without waiting for the idle
  eviction timer (<Code>ARCO_LLAMACPP_KEEPALIVE_MS</Code>, default 10
  minutes).
  </li>
  </ul>
  <Sub>Tool loop and steer</Sub>
  <p>
  <strong>Mid-turn steer.</strong> Like Ollama, llama.cpp runs through
  Arco&apos;s server-side tool loop, so steer can land between tool-result
  append and the next chat-completions request.
  </p>
  <p>
  <strong>Tool runtime.</strong> Reuses the Ollama allowlist (Read / Grep /
  Glob / Write / Bash / WebSearch / WebFetch) with OpenAI fragment-assembly
  for tool calls. Qwen-style XML <Code>&lt;tool_call&gt;</Code> markup in{' '}
  <Code>reasoning_content</Code> is also recognized as a fallback, so the
  loop doesn&apos;t hang when the model emits tools that way.
  </p>
  <Sub>Auto-recovery</Sub>
  <p>
  Local thinking models fail in specific ways the lifecycle alone can&apos;t
  handle. The provider runs recovery paths in place (without spawning Handoff)
  and a context-fill warning:
  </p>
  <ul>
  <li><strong>Reasoning runaway</strong> - model emits{' '}
  <Code>reasoning_content</Code> for too long without committing. Aborts
  stream, injects a coaching message that forces commitment.
  </li>
  <li><strong>Stream stall</strong> - no SSE event for{' '}
  <Code>ARCO_LLAMACPP_STALL_TIMEOUT_MS</Code> (default 90 s). Builds a
  deterministic summary (no LLM call) and continues.
  </li>
  <li><strong>Wall-clock limit</strong> - a reply reaches{' '}
  <Code>ARCO_LLAMACPP_TURN_BUDGET_MS</Code> (default 120 s), even while
  text keeps arriving. Cancels the stream and continues with a recap
  within the recovery budget.
  </li>
  <li><strong>Tool-cap exhaustion</strong> - 25-turn cap fires on a
  legitimately long task. Same deterministic recap, reset counter, keep
  going.
  </li>
  <li><strong>Context fill</strong> - at clean turn boundaries, when the
  input/ctxSize ratio crosses{' '}
  <Code>ARCO_LLAMACPP_COMPACT_THRESHOLD</Code> (default 0.85), a notice
  warns that the next turn may overflow and suggests Handoff. Nothing is
  compacted.
  </li>
  </ul>
  <p>
  Recovery paths share a budget (default 1 per operator turn), followed by
  one final-summary attempt before terminating if it also fails. Each emits
  a <Code>system_notice</Code> so the cause is visible without digging
  through logs.
  </p>
  <p>
  The wall-clock and no-data limits also apply with{' '}
  <Code>ARCO_LLAMACPP_AUTO_RECOVER=off</Code>. Arco then cancels the stream,
  attempts to free its slot and shows one plain error without retrying.
  The wall-clock limit includes the request and resets for each reply in
  a tool loop. Override these limits in the server environment when a
  model needs longer.
  </p>
  <Sub>Serve-failure diagnosis</Sub>
  <p>
  When a <Code>llama-server</Code> start fails, Arco runs a deterministic
  regex pass over the stderr tail (no model call) to name the cause. It
  surfaces in the model-health panel; it&apos;s a readable rule set, not a
  model verdict.
  </p>
  <p>Recognized causes:</p>
  <ul>
  <li>Port in use.</li>
  <li>Missing GGUF.</li>
  <li>Context too large.</li>
  <li>Out of memory.</li>
  <li>Missing binary.</li>
  <li>Unsupported architecture.</li>
  </ul>
  <p>
  One-click fixes write straight into the catalog editor, for example halving{' '}
  <Code>ctxSize</Code>, reducing <Code>ngl</Code>, or adding an{' '}
  <Code>extraArgs</Code> flag.
  </p>
  <Note kind="tip">
  Pair with the RUN AS picker in the GIT and DOCS buttons: the tab&apos;s primary can
  be a local Qwen doing the actual coding while the one-off git/docs sweep
  dispatches to a frontier model in a freshly spawned tab.
  </Note>
  </>
  ),
  },
  {
  id: 'provider-strata',
  group: 'Providers',
  title: 'Strata - local MoE service and model switching',
  body: <>
  <p>
  Choose <strong>STRATA</strong> in the provider picker for a standalone
  local inference service, separate from Ollama and LM Studio.
  </p>
  <p>Saving unrelated settings preserves the configured Strata endpoint. An explicit endpoint reset still restores the environment or default address.</p>
  <Sub>Endpoint and profiles</Sub>
  <p>
  Set its address in <strong>Settings &gt; STRATA ENDPOINT</strong>; the default
  is <Code>http://127.0.0.1:8081/v1</Code>. Live discovery reports the served
  model&apos;s actual configured context and image support.
  </p>
  <p>
  The local profile registry lists each prepared profile by its label, with
  its context window, even while it is not loaded.
  </p>
  <Sub>Switching models</Sub>
  <ol>
  <li>Click Agent&apos;s composer model chip, CONFIG &gt; MODEL, or Chat&apos;s model dropdown.</li>
  <li>Send the <strong>next message</strong>. The choice loads then and retains the conversation.</li>
  </ol>
  <ul>
  <li>
  Only one profile is resident; other Strata turns wait for the current turn
  and tools to finish.
  </li>
  <li>
  Arco may start/switch explicitly registered loopback user services; their
  existing preflight and memory limits remain enforced.
  </li>
  <li>Remote or unregistered endpoints keep normal HTTP operation.</li>
  <li>Failed/cancelled switches attempt to restore the old profile.</li>
  <li>
  This is not an automatic model downloader or a promise of simultaneous
  residency.
  </li>
  </ul>
  <Sub>Reasoning and speed</Sub>
  <p>
  Streaming includes answers, reasoning and tool-call round trips. Effort
  levels:
  </p>
  <ul>
  <li><Code>none</Code> disables thinking.</li>
  <li>
  <Code>low</Code>, <Code>medium</Code> and <Code>high</Code> set reasoning
  effort. High maps to Qwen xhigh; low is not thinking-off here.
  </li>
  </ul>
  <p>
  After a completed turn the composer shows decode <strong>tok/s</strong> and
  fresh-prefill <strong>PP</strong> when engine timing is available.
  </p>
  <Sub>Tools and limits</Sub>
  <ul>
  <li>Agent has local tools including WebSearch/WebFetch.</li>
  <li>Saved Chat&apos;s WEB switch exposes only that pair, with no project tools.</li>
  <li>Attach an image for vision.</li>
  <li>
  Strata is excluded from Incognito because its standalone service keeps
  logs/image caches.
  </li>
  <li>It is not offered as a new cluster member.</li>
  </ul>
  <Sub>FREE VRAM and updates</Sub>
  <p>
  <strong>FREE VRAM</strong> unloads local models after active local work is
  finished/cancelled; the next message reloads them.
  </p>
  <p>
  PROVIDERS shows the installed Strata engine even while stopped and checks
  upstream engine component versions every four hours. Click opens release
  notes inside Arco, with manual installation; the 0.2 app version is
  separate.
  </p>
  <p>
  See the manual sections <strong>Strata MoE - RAM, VRAM and context</strong>{' '}
  and <strong>Strata - switching, FREE VRAM and recovery</strong>, or open
  the full runbook: <DocRef>docs/STRATA.md</DocRef>.
  </p>
  </>,
  },
  {
  id: 'provider-lmstudio',
  group: 'Providers',
  title: 'LM Studio (local models, OpenAI-compatible endpoint)',
  body: (
  <>
  <p>Standard LM Studio, Strata and DeepSeek cluster members receive their shared plan, role and coordination instructions. Blind members keep restricted context without the shared plan.</p>
  <p>
  LM Studio serves local models from its own app, reached over its{' '}
  <strong>OpenAI-compatible REST API</strong> rather than a native SDK. Use it
  when models are already managed in LM Studio, locally or on another host.
  </p>
  <p>
  LM Studio joins Arco as an HTTP endpoint (<Code>/v1/chat/completions</Code>,{' '}
  <Code>/v1/models</Code>), <em>not</em> via <Code>lmstudio.js</Code>. The
  app/engine are closed-source, so the REST surface reuses Arco&apos;s existing
  HTTP-provider plumbing and its own tool loop.
  </p>
  <p>
  Talk to a local install or a remote one over the network; LM Studio&apos;s
  app handles JIT model loading on its side.
  </p>
  <Sub>Connection</Sub>
  <p>
  <strong>Auth:</strong> none. Arco probes the configured base URL, taking the
  first of:
  </p>
  <ol>
  <li>Settings (<Code>lmstudio.baseUrl</Code>).</li>
  <li>Environment (<Code>LMSTUDIO_URL_BASE</Code>).</li>
  <li>The default <Code>http://localhost:1234/v1</Code>.</li>
  </ol>
  <p>
  A bare <Code>host:port</Code> gets <Code>/v1</Code> appended automatically,
  so pasting <Code>http://workstation:1234</Code> works. Load a model in LM
  Studio and refresh; if none is loaded the spawn fails loudly rather than
  starting blind.
  </p>
  <Sub>Tool runtime</Sub>
  <p>
  Reuses the shared local allowlist (Read / Grep / Glob / Write / Bash /
  WebSearch / WebFetch) with the same AUTO/SAFE dispatch contract as Ollama
  and llama.cpp. AUTO executes server-side; SAFE returns a denial string the
  model reads as the result.
  </p>
  <p>
  The tool-loop cap defaults to 25 turns
  (<Code>ARCO_LMSTUDIO_MAX_TOOL_TURNS</Code>).
  </p>
  <Sub>Quirks worth knowing</Sub>
  <ul>
  <li>
  <strong>No locally-spawned server.</strong> Unlike llama.cpp, Arco does not
  own the process: no slot-erase, no warmup wait, no per-spawn model load.
  </li>
  <li>
  The trade-off is no catalog file and no operator-declared capability flags.
  The OpenAI <Code>/v1/models</Code> surface omits tool/vision/ctx metadata,
  so capabilities are inferred conservatively (tools assumed on;
  vision/thinking off until proven).
  </li>
  <li>
  <strong>Vision</strong> follows the OpenAI multimodal shape: attached
  images are forwarded as <Code>image_url</Code> data-URI parts when native
  model metadata confirms vision. Otherwise, the model receives an image note.
  Documents and notebooks provide decoded text; other binaries provide a note.
  Path labels identify the source alongside its content.
  </li>
  <li>
  <strong>No native session resume.</strong> Transcript is replayed each
  turn, same as Ollama / llama.cpp. ThinkSplitter handles native
  thinking and <Code>&lt;think&gt;</Code> tag fallback.
  </li>
  <li>
  <strong>Serial local queue.</strong> LM Studio shares the
  one-worker-at-a-time local queue with Ollama and llama.cpp (its app
  typically serves one loaded model at a time). Override with{' '}
  <Code>ARCO_LOCAL_PROVIDER_SERIAL_QUEUE=0</Code>.
  </li>
  </ul>
  <Note kind="tip">
  Use LM Studio when models are already managed in its app (or Arco should
  point at a remote LM Studio host) and its model management is preferred
  over Arco-owned llama.cpp loadouts.
  </Note>
  </>
  ),
  },

  // -------------------------------------------------------------- PLANS & ARTIFACTS
];
