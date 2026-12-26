# Changelog

User-visible changes follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and semantic versioning. New entries go under Unreleased; releases appear newest first.

## Unreleased

- Show every reply in a cluster conversation after a browser reconnects far behind. A browser that lost its connection while a turn was open, and was then sent few or no saved records, added later text to the reply that was still open. That one reply then stood in for every turn between, so their replies were missing from the conversation and from Show earlier turns, although they were saved. Saved replies are now shown wherever the cached reply does not hold their text, and a reconnect that skips records starts a new reply. Nothing saved on disk is changed.

- Stop Claude Native conversations from failing with "prompt is too long". Arco checks the size of each request, including new tool results, images and PDFs, before sending it. Older history is compacted first when AUTO-COMPACTION allows it; tool results that still do not fit are left out and the agent is told how to read them in smaller parts. When web pages or PDFs the agent asked for together with a local tool overflow the request, Arco leaves those web results out, tells the agent and continues the turn once. Text from one fetched page is limited to an eighth of the model's context, at most 100,000 tokens. If a request cannot be made to fit, a notice explains what to do.

- Resume a rewound Claude Native conversation after a restart with its recent turns and a digest of older ones instead of the whole history, and keep more recent turns when the saved log holds old copies of the cluster task board. Nothing saved on disk is changed.

- Keep recent turns in a cluster conversation after a restart. Arco wrote a full copy of the cluster task board into the first member's saved conversation each time a browser opened the cluster, which could push every recent turn out of what a reconnecting browser is sent. The copy is no longer saved, copies already saved are skipped, and recent turns are read from compressed history when needed. Replaced cluster members left as separate tabs by earlier versions are removed from the tab bar.

- Search the models ALLMODELS reports in Settings > Providers & models > ALLMODELS. MODEL LIST shows them with REFRESH; ADD keeps one as a favorite, and any other model name can still be typed and added. Model fields offer the reported models while no favorites are saved, and the context meter uses a model's reported context size. The list is optional: if it cannot be read, a warning shows and every model name still works.

- Cluster members no longer come back as separate tabs after the Arco service restarts. A worker created for a cluster, a tab added to one and a member removed from one each stay out of the tab bar, and tab lists saved by earlier versions are corrected at the next start.

- Use ALLMODELS (allmodels.io) models in Arco with an API key. Save, test or clear the key in Settings > Providers & models > ALLMODELS or in Connections; it is kept in Arco's protected sign-in file and is never shown again. Type any model name in a model field and it is sent as typed, or save favorite names in Settings to pick them from a list. ALLMODELS works in Agent and Chat tabs, clusters, reviewers, Compare, Research, Handoff and Spawn, runs several turns at once, and has the same Temperature, Min P, Repetition penalty, Frequency penalty, Text-only, Lean context, COMPACT and automatic compaction as OpenRouter.

- Keep Ollama Agent compaction working in long conversations. Repeated COMPACT and auto-compaction now roll earlier recaps and older operator messages into one bounded recap instead of refusing at 16 KB, keep fewer recent messages when they fill the window, summarize a history that already exceeds the window in chunks, and retry automatic compaction after another completed turn.

- Use OpenRouter models in Arco with an API key. Save, test or clear the key in Settings > Providers & models > OPENROUTER or in Connections; it is kept in Arco's protected sign-in file and is never shown again. Search the OpenRouter catalog, pin the models you use, or type any model slug. OpenRouter works in Agent tabs, Chat tabs with WEB, clusters, reviews, Compare, Research, Handoff and Spawn, and several tabs or members run at the same time. It is not available for the utility agent, the Smart AUTO-PICKUP evaluator, Voice Computer mode or ISOLATED members.

- Pay less for long OpenRouter conversations. Arco sends the conversation in a fixed order with cache markers so vendors that cache prompts can reuse it, and USAGE shows cached input tokens and the reported cost. COMPACT and automatic compaction save a summary that later turns send in place of the older history; the conversation on screen is not changed.

- Set Temperature, Min P, Repetition penalty and Frequency penalty for an OpenRouter tab or cluster member, and turn on Text-only (no tools) for writing models that cannot call tools.

- Let a Text-only OpenRouter member take part in cluster mail. Arco puts its waiting mail in its prompt, marks it read and sends its reply back to the members who wrote. The member no longer gets the shared plan or instructions for tools it cannot call.

- Send less to an OpenRouter model with Lean context, under Text-only in the creator, CONFIG and the cluster member forms. It leaves out the project knowledge base, the skills list, the plan note, the shared cluster plan and the Director's open-work list. Turning Text-only on turns it on, and it can be turned off again.

- Reuse more of the prompt cache in OpenRouter conversations and clusters. Each tab keeps to one vendor from its first turn, and the plan note, the shared plan, the open-work list and the mail notice are added to the turn's message, so earlier turns are sent again unchanged. Ollama, llama.cpp, LM Studio, Strata, DeepSeek and Claude CLI Directors also get the open-work list with the message instead of the system text.

- Keep a Text-only member's long reply. A reply too long for one peer message is saved in full in the member's artifacts, and the message gives the path.

- Replace a cluster member with an OpenRouter worker. REPLACE lists OpenRouter, starts from the member's saved Temperature, Min P, Repetition penalty, Frequency penalty and Text-only, and a value typed in a member form is kept when the form is submitted without leaving the field.

- Run OpenRouter models that cannot call tools without an error. Such a model now runs text-only by itself and the turn says so, and a worker added to a cluster with + ADD WORKER keeps its Text-only and sampling choices.

## v0.2.13 - 2026-12-25

- Find every scratch control in one place. The in-app manual has a new Scratch folders section covering MEASURE SCRATCH, Inspect scratch, EMPTY SCRATCH, EMPTY CLOSED SCRATCH, KEEP and the Git warning, and the help for those controls opens it. The manual also explains links inside inline code, `#L10-L20` fragments and the Strata engine update filter. The storage document is now a Storage and scratch guide, and the README is shorter, with links to the detailed docs.

## v0.2.12 - 2026-12-25

- Open links that an agent wrapped in inline code. A code span holding only one Markdown link or one web address is now clickable, and a `#L10-L20` style fragment on a local `file://` link no longer stops the file from opening. Fenced code blocks stay plain.

- Open conversation links to files a Gemini agent saved in the scratch folder of its Antigravity session. In an Agent tab or standard cluster conversation, an absolute link to such a file now previews, plays or downloads read-only instead of being refused. The rest of the Gemini folder stays closed, and scratch files are still not listed in Outputs.

- Fix a false Strata engine update notice on Linux and Windows. The update check now compares only engine packages for the machine's own system, and for the installed backend and variant when known. Release notes no longer show HTML banner markup as source text.

- Fix overlapping and repeated message rows, jumping scrollback and a blank conversation pane in cluster conversations whose saved history records the same peer message more than once. The message now appears once.

- Fix the conversation jumping on the first scroll away from the newest message in a cluster conversation.

- Empty the scratch of every closed conversation in a project at once with EMPTY CLOSED SCRATCH in ARTIFACTS > STORAGE and MEMORY > USAGE. Open or working conversations, conversations marked KEEP and scratch holding a Git repository or worktree are skipped and counted, and the result reports what was freed and anything that could not be removed.

- See and clear scratch files without leaving Arco. MEMORY > USAGE gains EMPTY SCRATCH for the tab, each cluster member and each conversation, the project's scratch total, and OPEN STORAGE. ARTIFACTS > STORAGE shows each conversation's scratch size and largest scratch items, and warns before emptying scratch that holds a Git repository or worktree.

- Show a dismissible notice in the workbench when Arco's storage passes the disk budget, with OPEN STORAGE. The measurement now includes folders of open tabs that are not saved projects.

- Fix MEASURE SCRATCH failing for a tab opened outside the saved projects and for scratch with unreadable entries; a partial read now shows its size and error count, and a failed request shows the server's message.

- Show the Cursor account card in MEMORY > USAGE only in a project where Cursor ran a turn.

- Preview and download workflow artifacts and scratch files from absolute conversation links in Agent tabs and standard clusters, including output from former members and earlier clusters in the same project.

## v0.2.11 - 2026-12-10

- Open Antigravity usage from G before sign-in status is confirmed, and update G as soon as a usage check or Gemini turn confirms sign-in.

- Show all Antigravity usage pools when some buckets have no reset time.

- Preview and download ordinary files outside the project from absolute links in Agent tabs, standard cluster conversations and Chats. The viewer opens these files read-only. Tapping a file link keeps the conversation in place as the viewer opens.

## v0.2.10 - 2026-12-08

- Apply and pin Arco skills on Gemini work turns. The skill list refreshes on resume when its entries change, and agents can discover Creative writing critique when it is enabled.

- Open the latest 20 whole turns regardless of age in standard cluster conversations. Use Show earlier turns for more history. Active work and unanswered questions remain accessible.

- Keep typing and scrolling responsive while a cluster member opens saved history.

- Reduce typing and scrolling delays in long cluster conversations while other members stream.

- Keep the workspace readable during reconnects. The header shows background syncing and tabs that could not be restored. Returning focus no longer interrupts a connection attempt.

- Run Creative writing critique from SKILLS to review prose, scripts, branching dialogue and site copy without changing the originals.

- Let ordinary Gemini tool requests follow AUTO or SAFE when their titles or inputs mention scheduling, including Git commits and peer mail. The built-in scheduling command and identified scheduling permission requests remain restricted.

- Pause incoming peer mail and automatic mail pickup for a cluster member with DISABLE. ENABLE restores delivery of queued mail.

- Show pasted image thumbnails while they upload in worker and Chat composers. The preview stays with its draft, and SEND waits for upload completion.
- Open explicit conversation file targets directly, including local images and formatted links in peer mail. Missing destinations show the requested path. An incomplete filename search can use space left by small member folders.

- Keep saved worker turns steady while history loads by showing each turn duration once when switching workers.

- Gemini can create Arco board tasks whose titles or notes mention automation. Scheduling permission requests remain restricted.

- Show Codex sign-in status as unknown when its CLI check cannot determine the status. Keep this separate from a confirmed sign-out for the default account and each named profile.
- Standard cluster member conversations restore recent saved turns during scrolling after reopening or reconnecting. Load earlier turns expands older gaps, and long saved messages can be read in parts.

- Refresh Gemini Outputs from an unavailable conversation link without sending a model message.

- Gemini sessions register more than 200 outputs. A new turn in the producing session can restore omitted files to Outputs and reopen their original conversation links.

- Incomplete conversation file searches put open and search actions ahead of the search details.
- Forwarding sent peer mail uses the full saved body so file links survive.

- Ollama Agent COMPACT starts on click or queues until the active turn finishes. The tab shows progress, the saved recap result and estimated history before and after. Pre-turn estimates use tokens when the serving window is unknown.

- Open exact links to recorded Gemini outputs, including HTML previews, in saved Chat.
- Continue incomplete conversation filename searches with SEARCH MORE, and find recorded outputs before walking large folders.
- Open HTML conversation links as static pages in the file viewer, with a Source toggle and authorized local images, styles and media.

- Set a worker's Work size below Efficiency in the cluster right pane, with explanations for every option.

- Directors use Work size to group approved steps into one assignment and set when the worker hands it back for review.

- Gemini COMPACT labels context measured during the command and points to the next turn for retained usage. Inline ICO rejection notices explain how to continue in the same Agent tab.
- Directors delegate exploratory assets, media, scripts, prototypes and review pages to cluster peers. When AUTO-PICKUP is off, they name the idle recipient who needs NUDGE.

## v0.2.9 - 2026-12-05

- Updating from 0.2.7 includes the Gemini cluster guidance, Ollama compaction and conversation file improvements listed under 0.2.8. Version 0.2.9 also corrects the Smart pickup pause and resume test used for release checks.

## v0.2.8 - 2026-12-05

- Remove the Gemini members banner from ordinary clusters and reclaim its conversation space. Research keeps its wake guidance.

- Resolve the Ollama context window before manual COMPACT, explain when it needs to wait, and reuse the saved Agent summary with Auto-compaction off.

- Keep the operator's instructions, later corrections and earlier recaps across repeated Ollama compactions.

- Send current cluster instructions to Gemini on every standard member turn, including after resume, without adding them to chat. Gemini Directors also receive current board and wake status.

- Open quoted Gemini outputs from the same cluster, and find tracked nested files before the conversation search reaches its limit.

## v0.2.7 - 2026-12-04

- Directors follow operator and project instructions on long checks and when to end a turn.

- Update and restart global npm installations from the GUI when Arco runs as a per-user service or through `arco start`. The updater checks the new package before stopping Arco and checks the running release after restart.

## v0.2.6 - 2026-12-04

- Show RETRY and update instructions while the installation mode is unavailable. If the update controls are missing on an npm install, finish active turns, run `arco update` in a separate terminal on the Arco host, and follow the restart instructions. For source and Docker installs, follow [Updating Arco](https://github.com/ghreprimand/arco/blob/main/docs/OPERATIONS.md#updating-arco).

## v0.2.5 - 2026-12-03

- PDF previews respect the interface text size, and peer messages retain line breaks while keeping file links clickable.
- Audio previews fit their controls, and video previews scale proportionally within a larger resizable viewer.
- Conversation file links retain their targets and member context. The file viewer shows the resolved path, previews audio, video and PDF files, and offers matching paths and downloads.

- Pending questions remain directly accessible in the compact composer, and Claude Native account pickers use the selected theme.

- Keep terminating timed-out Windows Git Bash command and hook trees when a process lookup fails.

- Settings offers the right GitHub CLI recovery: install and check when missing, log in when signed out, or diagnose and check an unknown status. Windows guidance distinguishes Git for Windows from GitHub CLI.

- Add independent Claude Native sign-ins and select the account for each tab or cluster member.

- The built-in code-review skill reviews a chosen change against its spec and project standards without changing files. The domain-modeling templates clarify related glossary terms and replaced decisions.

- Development log archive links display the full month and year.

- The GitHub connection recovery message and controls are easier to read in light themes.

- Automatic desktop Layout uses Standard on a maximized 1920-by-1080 display at 100% and 125% OS scaling with 100% or 110% Arco text size.

- GitHub connection status distinguishes a missing GitHub CLI, a signed-out CLI and a failed status check, with recovery guidance.

- Cluster creation accepts Claude family aliases such as Sonnet when their model is available in the catalog.

- Clicking a blocked filename in Workspace Outputs explains the refusal and points to Download.

- Short tool names in AGENT > ACTIVITY leave more room for commands and output.

- Gemini clarifications can pause the active turn for an answer in Agent tabs, saved Chats and regular cluster members. Versions shows the installed Antigravity CLI version and latest release side by side.

- AUTO-PICKUP holds a member after its provider rejects the conversation as too large. Mail stays unread and other members can still wake. Pickup can resume after HANDOFF, FOLD, REPLACE or a successful turn.

- REPLACE can send recent or full history to a Gemini member. HANDOFF starts the new Gemini session with the saved document. Gemini can also write a handoff from the saved transcript.

- Rule-based and Smart AUTO-PICKUP can wake ordinary Gemini cluster members for eligible incoming mail. Research continues to use NUDGE.

- Gemini workers can use the worker or cluster AUTO-COMPACTION threshold after a finished turn reports its context size. COMPACT in the member's conversation sends the provider's native command to the same session and reports its result.

- CLUSTER ACTIONS now opens on CREATE WITH FRESH with 1 fresh worker (2 members including the tab). Each fresh worker has its own card with the + ADD FRESH choices: access, provider, model, account, effort, name, role, work size, focus and member settings. The tab joins as it is and keeps its conversation, and CLUSTER NAME names only the cluster. CREATE WITH EXISTING and ADD TO EXISTING remain one click away. See [Cluster protocol](docs/PROTOCOL_CLUSTER.md).

- Gemini artifacts made by Antigravity CLI appear in Outputs and ARTIFACTS on Linux, macOS and Windows. Chat links, Preview and Download read the original file recorded for the selected workflow and session. Outputs and ARTIFACTS now refresh in place: the list, scroll position and an open preview stay, an edited file keeps its place, and a failed refresh keeps the last list. An open Outputs preview says when its file changed, with RELOAD, or was removed. Gemini's links to its files in the conversation now open them in the viewer instead of reopening the Arco page. See [Workspace Outputs](docs/OUTPUTS.md).

- On Linux, when an update's service stop fails or is canceled, for example because Arco was started or restarted while the update ran, the installed version stays unchanged and the updater waits up to two minutes for queued service jobs. It then reports whether Arco is running. It starts Arco again only when Arco was confirmed running before the update and is now stopped with nothing queued; in any other case it gives the commands to check and start the service. A failed service command now names its action and unit instead of `systemctl --user failed`. See [Operations](docs/OPERATIONS.md).

- Phone view: the list of tabs opens directly on your tabs, without the separate NEEDS YOU list above them. Each row still shows NEEDS YOU, WORKING or IDLE, and a waiting question is answered from the bar above the message box.

- Reconnecting a laptop or phone no longer shows old failures, auto-pickup notices or question alerts again. Restored history is rebuilt quietly; a new event that arrives during the catch-up still alerts once. A pending review gate that Arco shows again after a restart no longer sends a second desktop or phone alert.

- Reconnecting to a project with a long history is no longer slow when its task board file is missing: concurrent tabs share one rebuild of the board, which reads each conversation log once instead of four times.

## v0.2.4 - 2026-12-01

- This is the npm release of the checkpoint, Connections, Codex, Quick research and mobile shortcut fixes listed under v0.2.3 below. The v0.2.3 tag did not produce an npm package. Updating from 0.2.2 includes all six changes. See [Undo checkpoints](docs/CHECKPOINTS.md) for the capture limits and guidance on existing temporary packs.

## v0.2.3 - 2026-12-01

- Undo checkpoints in Git projects no longer leave temporary packs in the repository each time a capture fails or times out, and no longer copy large files. Files over 32 MiB that are new or changed are left out, counted on the changed-files line and left as they are by undo. When new or changed files exceed 1 GiB, the checkpoint is skipped with a notice. A checkpoint that misses the two-second start window is cancelled instead of finishing in the background. Updating does not remove leftovers from earlier versions; read the checkpoint guide before deleting any.

- Codex Chat and original-worker handoffs accept an installed Codex that reports an optional feature as deprecated and disabled. Required tool restrictions still apply.

- Docs: `POST /api/files/write` and `POST /api/image/write` now state that a workflow id binds to the server's registered project root (body `cwd` ignored), and that a bare `cwd` must be a root the server already knows.

- KEEP AS PROJECT lets you choose a new research folder if the saved folder was removed. The Quick research or saved Chat stays available.

- A shortcut added to a phone's home screen from `/mobile` now opens `/mobile` instead of the desktop workbench. Shortcuts added from the workbench address still open the workbench. Add the shortcut again from `/mobile` if one made earlier opens the wrong view.

- In Connections, Disable provider and the Claude transport switch can no longer be used at the same time, so a quick click on Use Claude CLI instead cannot leave Claude disabled.

## v0.2.2 - 2026-11-26

- Windows: the red G for Antigravity CLI no longer says the CLI is not installed while Antigravity Chat works, and its quota popover opens again. The version check now finds `agy` the way chat, status, usage and sign-in do, including on the new-terminal PATH. A program that is really absent still shows as not installed, and a failed probe still shows as broken.

## v0.2.1 - 2026-11-26

- Windows: signing in to Antigravity CLI (and Cursor, Codex, Claude) now finds the program the way provider turns do. For Antigravity CLI, if Arco was started before agy was installed, the PATH a new terminal reads is also checked. When the program is still missing, the message names it.
- Settings: with Antigravity CLI enabled on Windows or macOS, a note says Gemini for Research is available only on Linux with the research sandbox.
- Settings: sign-in, status and endpoint controls under Authentication appear only for enabled providers. Turning a provider off keeps its saved settings and sign-in.
- Packaged installs discover stable updates directly from npm. CHECK NOW identifies failed lookups and marks previous results as stale.
- Packaged updates download the exact npm archive before stopping Arco. If installation fails, the updater restores the previous package and restarts the service.

## v0.2.0 - 2026-11-26

- Voice development smokes launch with disposable state. The Codex quality smoke signs in to its own temporary profile.

- Saving a file that contains accented letters, non-Latin text or emoji no longer corrupts characters that straddle a transfer boundary.

- Removing a cluster member that cannot be saved no longer drops the member's routing or pending mail. The raw model notes editor in Settings cannot be saved when its load failed, so a load error cannot overwrite the existing file. A Claude transcript export refuses a session id that is not a UUID.

- Saving a file through the write API without replacement text is refused instead of emptying the file. An explicit empty string still saves an empty file.

- Saving the storage disk budget and the auto-archive rule at nearly the same time no longer loses one of the two values.

- RE-LOGIN CURSOR in a conversation now starts the in-app sign-in with its link and progress, as Settings does, instead of showing only a terminal command. The conversation and its draft are left as they were.

- Restore Docker startup when npm leaves server dependencies in the server workspace after pruning.

- Added Smart: Automatic presets and a configurable chain-depth limit.

- Enforce configured tool and public network boundaries, preserve selected Codex accounts in Compare, and keep remote console chat route data inert. Local WebFetch now uses direct HTTP for every mode; browser-only pages may not load.

- STOP cancels messages still entering a turn, including an interrupt that has reached Arco and is waiting for its conversation checks.

- Keep the saved file intact when a text or image replacement fails, and keep unsaved conversation bytes available for the next flush.
- Keep research work available when a close or promotion cannot save its files or conversation. A failed conversation save ends the researcher turn with a retryable error.
- Skip malformed settings during backup and report how to include the settings in a new snapshot.

- Cursor Chat turn folders that Windows still holds when a turn ends are retried for about a second and otherwise left for the next startup, instead of failing the turn.

- The client build writes `client/dist/THIRD_PARTY_LICENSES.txt`, the license and notice text of every npm package bundled into the client.

- On an offline remote-console card, Status, Start and Logs stay available when an SSH target is configured. Restart and Stop stay off. A card with no SSH target says so and keeps all five off.

- Correct the Recall documentation: summarize-on-close also appears under Utility agent in Settings on the phone view, and the index query sort is pinned-first.

- Correct the cluster, provider, power-feature, Strata and DeepSeek manual pages and cluster help: ISOLATED replacements offer every provider Arco can fence, Gemini can be a cluster member from the creator, SSH access forwards the installed package's port, and Strata and DeepSeek limits are described as set by each profile.

- Correct the remote-management agent connection description (outbound only; no inbound lifecycle listener) and point Media Studio settings at `MediaAccessSettings.tsx`.
- Correct the third-party notice (two npm packages declare MPL-2.0 and LGPL-3.0), remove references to browser suites and a page that no longer exist, and add phone, research, scratch and Gemini terms to the glossary.

- Name the real place to sign in to Gemini for research and to turn on small-context tools for Ollama members: Settings, Providers and models, not Connections.

- Correct and extend the repository documentation after a read of every page against the code: a Sandbox requirements section (Linux needs bubblewrap, socat and a Node under `/usr`; exact Codex and Cursor versions), a phone guide in Getting started, what a backup does not capture, the remote-access port, and several wrong names and links.

- Correct the in-app manual and contextual help against the 0.2.0 screens; turn on contextual help in the mobile view from POINT AT THINGS at the top of MANUAL, name the single-tab KNOWLEDGE panel by its page name, and explain tearing down a cluster from its tab.

- Show "Arco data folder" as the HOME of a Codex account profile without its own folder in Settings, instead of `~/.codex`, which suggested the profile shared the default Codex sign-in.

- Fix Quick research and emptying scratch on close failing with "conversation storage is unavailable" when the Arco home is reached through a link, such as a symlinked home folder, the macOS /var alias or a Windows short name.

- Lay out a member's settings in the mobile view's members sheet for touch: one full-width control per row, WORK SIZE as one row of chips, the role choices in place, no repeated name, and "tap to edit" for FOCUS.

- Keep Codex conversations working when their saved model is not offered by the installed Codex for the account, for example a model saved by a newer Codex: the turn runs on Codex's default model and the chat names both models, and a refusal reads as a sentence instead of raw JSON.

- Turn every other mobile panel into a phone page: the plan is a checklist to tick, files show one folder at a time, members are one row each with a sheet of their actions, history and activity filters are one chip row, a single tab's side panel has ALL PANELS too, rarely used pages sit under MORE, and each page's own actions are under the header's ... and +.

- In the mobile view, put STOP in SEND's place while the agent works (STEER with STOP beside it once a draft is typed, QUEUE FOR AFTER in the message tools), show a waiting question's first words with ANSWER in the list of tabs, start clusters folded, float + NEW over the list, name research members Director, A, B, C with RESULTS at the end of the row, and move the text size to Settings under THIS PHONE.

- Make New, Notices, Manual, System, Home and the terminal easier to use in the mobile view.

- Rework the mobile view's main screens: a panel opens as a page that the header names and goes back from, ALL PANELS lists every cluster page and its settings, PANELS and the message tools rise as bottom sheets, a waiting question shows as one bar above the message box with ANSWER, the board lists blocked and review tasks first without empty groups, and a long press selects messages to forward, quote or copy in place of the selection boxes.

- Simplify Recall filters on the mobile view and put confirmations at the bottom of the screen.

- Choose phone files directly from the mobile view; Media uses phone-friendly file wording.

- Scroll every panel opened from PANELS in the mobile view as one page, with its bar and tab rows, instead of a small box under pinned rows; drop the pinned Back bar and show the Gemini members notice once while the cluster panel is open.

- Offer enabled and connected cluster providers when creating fresh workers from a tab.

- Open CATCH ME UP, Recall and the other shared dialogs full screen in the mobile view, without size controls and with 44 px targets; give Home's links a 44 px target and fill the PANELS rows.

- Switch cluster members in the mobile view from the member strip alone: a name always shows that member's conversation, closing an open panel, sheet or terminal; the title is a plain label while the strip is visible. PANELS no longer lists MORE, and the browser notice is not shown in the mobile view.

- Open a cluster directly from its row in the mobile view, on its Director or the member last shown, and list its members from a separate MEMBERS control on the row.

- Copy the whole released research when starting a project from research: a README.md index, the brief, the chosen summary, the Director log and one folder per round with its record, summary, reports and returned files under their original names. The Start dialog shows what will be copied and the folder tree first, and Send project uses the same layout.

- Open SEND TO A PROJECT with the project folder already chosen: the folder the research last went to, or the project it was started from. The conversation list appears only when Attach to conversation draft is ticked.

- Lay out research RESULTS as bordered cards like the cluster ACTIVITY pane: a project card, one card per round with its warning inside, and one compact row per researcher with Report, Files (n) and Actions.

- Keep Cursor working in Arco on Linux after Cursor moves its sign-in into the desktop keyring, say when that sign-in is out of reach, and make the copied Cursor sign-in command store the sign-in where Arco reads it.

- Let a replacement cluster member claim and complete tasks assigned to the member it replaced.

- Close only the file viewer on Escape when it is open over a narrow-layout panel, so the panel underneath, such as research RESULTS, stays open.

- Show a researcher's returned files in research RESULTS under a Files (n) disclosure, give each round a heading, and label the sandbox warning in text.

- Name Gemini members in a notice above cluster and research conversations, and say on the Auto-compaction control that it skips them and that /compact in their own session compacts them.

- Tidy the research RESULTS panel: file links and project actions sit in separate rows, and each released summary or report keeps its send, start, chat and export choices under an Actions disclosure.

- Sign in to the default Codex account in Settings and manage optional profiles under MORE ACCOUNTS.

- Deliver cluster mail sent to a replaced member's old id to the member that replaced it, and tell the sender the current name and id.

- Avoid false research sandbox warnings for regular expressions containing slash patterns.

- Keep sandboxed workers' model connections open while a model is silent for up to 10 minutes, instead of cutting them after 30 seconds.

- Mark branches whose upstream was deleted on the remote in the GIT dialog.

- Return from Claude Native shell commands when a detached process keeps their output open.

- Open each researcher's report from the research rounds strip, and list its returned files under the report in RESULTS.

- Remove runs of blank lines from reasoning in Activity views.

- Refresh Antigravity usage each time the G panel opens, keeping the previous reading visible while updating.

- Guide researchers to attach long source lists and notes instead of cutting sources to fit a message.

- Show provider refusals and available last messages in failed research round outcomes.

- Avoid false research sandbox warnings for relative file globs.

- Add RETRY for a failed or timed-out researcher: it gets its work so far and finishes the round, or adds a late report to a released round.

- Add +15 MIN to the research rounds strip for a round about to time out, and raise the default research time limit to 45 minutes.

- Refresh Cursor's model list immediately after a successful sign-in or connection check.

- Align the TASKS panel lifetime, restart-stopped background notice, Antigravity skill and goal limits, and Antigravity update help with the release tip.

- Document Native sub-agent persistence, the live config field, and Antigravity limits for Background sub-agents.

- Tell a Claude Native agent with its next turn when a server restart stopped its background sub-agents.

- Let Claude Native start sub-agents in the background (`run_in_background`): the parent keeps working, each result arrives as an automatic message (an idle tab starts one turn for it), the SUB-AGENTS row labels them BACKGROUND, and STOP, CANCEL or closing the tab ends them. Settings > Agents and clusters > Background sub-agents turns this off.

- Finish Gemini sign-in in Settings without a reload, show how Gemini skills work, and correct the cluster plan draft wording.

- Correct the task board reference and align research, provider, mobile and Native background-sub-agent documentation.

- Show Gemini skill and sub-agent activity compactly, match its usage panel to the other providers, and hide the unsupported output style, north star and goal run.

- Show Gemini sub-agent waiting and warn when an older Antigravity CLI can end the turn before results arrive.

- Show separated child output rounds in expanded Task cards and explain sub-agent controls by provider.

- Enable Cursor's web search and fetch in saved Chats, controlled by WEB.

- Offer an opt-in smaller tool set for Ollama cluster members, with its missing capabilities shown in Settings.

- Run Quick research in a chat-style view, keep it as a project, and use research from the mobile view.

- Give research projects a Director-only PLAN while keeping plans out of researcher state.

- Allow Gemini researchers on Linux: each runs in the worker sandbox with a separate sign-in, Settings > Providers and models > Sign-in, accounts and local endpoints > GEMINI FOR RESEARCH, that is kept as a file in Arco's folder instead of the system keyring, and takes each round only on the operator's NUDGE.

- Add Settings > Projects > Research time limit (30 to 240 minutes, default 45) for every research round and catch-up; the Research Director no longer sets it.

- Add the mobile view at `/mobile`: a list of tabs with what needs you first (questions, approvals and review gates), then one conversation at a time with a back button, a decision line, a member strip in clusters, a one-row message box with SEND or STEER, STOP and QUEUE FOR AFTER, and PANELS opening each panel, Settings (category list first), the board (one task at a time), Recall, Media and System full screen with a way back. The phone's Back closes the top layer, colours follow the theme, conversation text is 16 px in the phone's font, controls are at least 44 px and the text size is set per phone. The workbench in a phone-sized window links to it and is otherwise unchanged. A cluster member's question can now be answered from a browser that opened the cluster without its own copy of the member tabs, such as a phone.

- Allow a Gemini Research Director; each of its steps and each round it sends waits for your NUDGE, and a researcher's time limit starts when it reads the round.

- Add Gemini (Antigravity) cluster members in any role; mail to or from a Gemini member waits for your NUDGE on the recipient, and AUTO-PICKUP skips it.

- Edit pending peer messages in MAILBOX before the recipient reads them.

- Show Antigravity CLI usage and updates, run its updater from Versions, and send COMPACT to Gemini.

- Hand off to Antigravity with a saved document and an editable composer draft.

- Show Antigravity its attached plan and first-turn skill list, and make TUNE MD select AGENTS.md.

- Send Antigravity messages and attachments with Arco file and plan tools available through MCP.

- Rerun research with the current or an edited panel, and start research from an existing project.

- Continue research summaries in Chat and export released research as Markdown, a file or a ZIP.

- Start an Agent tab or cluster project from released research with copied sources and a first draft.

- Keep Arco state out of checkpoints and make long Activity labels wrap normally.

- Stop flagging a Cursor researcher's own tool output as a sandbox access warning, record Cursor web search queries in the researcher logs, and remove the empty folder a refused research request made.

- List research projects on Home in a Research library, and reopen a closed project with its saved or a new Research Director and new researchers; find a moved project folder with Locate.

- Offer interactive Antigravity CLI Agent tabs and saved Chats through agy ACP.

- Add and remove researchers in a running research project; a late researcher can answer the round 1 text alone first.
- Send released research to a project folder, an existing plan reference or an open conversation draft; review a Research Director's proposed send in RESULTS.

- Offer sandboxed Cursor researchers and isolated members on supported Linux hosts: each turn runs Cursor in print mode with its own sandbox inside Arco's fence.

- Make research projects show research-specific wake labels, relevant controls and their saved folder.

- Offer sandboxed Claude CLI and Codex isolated members on supported Linux hosts, and give isolated members and researchers a per-member web switch.

- Tell cluster Directors never to assign what the project's own rules forbid, and members to check their delivery against those rules before reporting done; project rules now take precedence for commits, documentation and delivery as well as testing.

- Offer sandboxed Claude CLI and Codex researchers on supported Linux hosts, with sign-in recovery and independence warnings.

- Keep researcher file attachments inside the workspace when paths contain links.

- Offer Cursor models that Cursor sessions advertise but its model list omits, such as GLM 5.3; select Cursor Grok models correctly; group Minimal efforts with their model.

- Keep completed tool calls, their results and web search and fetch results in Claude Native compaction summaries, so an agent no longer loses work it did before a compaction.

- Show each cluster Director how many messages members sent each other since its previous turn, and tell it to ask for one report per assignment and to keep routine coordination off mail.

- Run research projects from +NEW > RESEARCH: one question, several independent researchers on Claude, Ollama or llama.cpp, rounds released together and blind to a Research Director, RESULTS and REVEAL in the project tab, and cleanup with researcher logs when the tab closes.

- Reopen saved workflows with a valid provider and model effort when an older saved value is invalid, and refuse unsupported new values.

- Offer to empty unkept scratch when a conversation closes, with KEEP SCRATCH as the default; show scratch size and a configurable warning.

- Open missing bare filenames from a cluster conversation in another member's artifacts, choosing the member when several match.

- Clarify the DESIGNER, REVIEWER, RESEARCHER and DOCUMENTER role presets while retaining existing unedited preset roles.

- Show observed skill activity below the conversation header and keep a marker in the transcript.

- Ask before a Claude Native sub-agent batch passes four starts or uses a model with an unknown relative cost; allow the batch, choose another model or deny it.

- Approve a board task for handoff from its drawer; when a director turn ends without handing an approved task to anyone, the director chat offers CONTINUE DIRECTOR for one turn once the task's parent tasks are done, or names the idle member whose unread handoff needs NUDGE. `peer_send` takes an optional `task_id` that records the handoff on the task.

- Keep agent-authored cluster plan items concise and allow a Director to complete a whole linked item with its met board sign-off.

- Offer packaged updates only when the exact GitHub release is available on npm, and check again before stopping the service.

- Show one short chat notice when Codex continues after commands finish; show each command, elapsed time and known exit code in ACTIVITY.

- Show the Director, in each turn where its cluster's board can be read and has open work, the ids of its open board tasks by state (within a 2 KB limit), which members have unread mail and whether AUTO-PICKUP is on, and guide it to hand approved runnable work to its owner, check a local link before sending the operator to it, and name any operator action, including a needed nudge, before it ends a turn, also when it only answers a question.

- Follow Claude Native sub-agents from a pinned list, open and hide their tabs without stopping them, and steer a running child.

- Keep each enabled provider's letter in the top bar when it is signed out, rejected, still being checked, or missing its CLI; hover, focus and the accessible name say what it needs, and a click or tap opens its Connections entry. The Claude letter replaces the separate Claude sign-in chip.

- Run Cursor LOG IN in Settings through the in-app sign-in under its row, and read a Cursor sign-in that current Cursor CLIs keep in the Linux keyring, where Arco showed signed out before.

## v0.1.9 - 2026-11-19

- Tell the Director to name the next step, its owner and any operator action when an issue remains open.

- Document Upload from phone worked paths for the same private LAN and the same Tailscale network, separate full workbench access from the QR listener, and name the control in FEATURES, README, Getting Started and the documentation index, with matching help and manual text.

- Attach photos and files from a phone on the same private network using a short-lived QR code. It works with the default setting: when Arco listens on this computer only, opening the code starts a temporary listener that serves the phone upload page alone, on this computer's private IPv4 LAN and Tailscale addresses, and closes about a minute after no code is open and no upload is in progress. The window lists `http://<ipv4>:<port>` origins (never MagicDNS), says what to check when the phone cannot connect, and marks each offered address UNVERIFIED, with a More info note, because Arco cannot tell whether the phone can reach it. After a file arrives through an address it is marked VERIFIED BY UPLOAD with the time it last worked, remembered for that address and port across restarts. The address, its mark and the time it last worked each take their own line, troubleshooting sits once under More info, and the phone page uses the Arco theme that was active when the code was opened, including the fonts bundled with Arco. Scan the full QR; Serve and reverse-proxy uploads are refused.

- Show Codex commands that outlive their reply and keep their later exit results in ACTIVITY.

- Keep a Codex turn working while a command it started is still running, then continue Codex once with the result, without AUTO-PICKUP.

- Open files in Git worktrees from conversation links and browse their branch-labelled documents under the project in ARTIFACTS.

- Clarify Windows npm launcher ownership and safe recovery after a failed install.

- Open Settings skill dialogs in front of Settings, select the active destination and show saved pin confirmations.

- Reset the header step timer when a new turn or matching step starts.

- Add cluster skills directly from the CLUSTER SKILLS window.

- Open sent and received peer messages from their conversation cards.

## v0.1.8 - 2026-11-17

- Keep provider release notes above the workspace and close the PROVIDERS panel when opening them.

- Keep close buttons clickable when the tab row is scrolled.

- Show the Claude Native reconstruction notice when a live history path is not a regular file.

- Refresh cached Codex models when the CLI updates its local catalog, and add GPT-6.2 Sol and Astra to the cold fallback.

- Tell non-Director agents to continue unfinished work in the same turn after reporting progress or answering a question.

- Cap Claude Native older-turn resume summaries at 128 KiB, keep compacted context first and disclose omitted turns.

- Connect contextual help for the Cursor changelog link and replacement dialog CANCEL button.

- Update Cursor from its PROVIDERS row using its own updater, with a best-effort update flag and a separate CLI changelog link.

- Keep expected missing-Git revision checks quiet at start-up and recognize forwarded KEEP help links in documentation checks.

- Give each agent one wait instruction matching its role, including local Directors and handoff prewarm.

- Bound llama.cpp replies and stalled streams even with automatic recovery off; stop with one plain error and no retry.

- Let non-Director agents wait for required check results in bounded steps while checking messages; keep the Director's 60-second rule.

- Check published llama.cpp build tags so the existing provider row can flag an older installed build without installing or loading anything.

- Reject malformed Claude effort updates before changing any settings, preserving the working configuration.

- Explain failed native repairs with the failing build step and decisive error, and state that installed native parts remain unchanged.

- Scroll the tab row sideways with the mouse wheel, reveal active tabs and show edge buttons when more tabs are hidden.

- Keep replayed compaction notices and context updates at their saved positions and times when a conversation opens in another browser.

- Keep the full cluster member REPLACE form reachable by scrolling in Narrow layout.

- Replace a cluster member with no history, recent whole turns or full history; preview how much fits and copy the newest turns instead of refusing oversized history.

- Stream Claude CLI session loads at 2 GB, limit uncached Claude Native reconstruction to 1 GiB, and explain a refused or failed reconstruction once while retaining the earlier transcript.

- Close new director-approved tasks on the server by default and keep signed-off tasks out of the attention badge. Turn off Board auto-done in Settings > Agents and clusters to accept tasks yourself.

- Copy exact recent turns and a typed preface to a fresh worker in any chosen folder, with a server-owned preview, bounded tool/file receipts and no inherited pins or provider session.

- Pin standing skills to a whole cluster or an exact role from Settings > SKILLS, review them beside EFFICIENCY, and let new or replaced members inherit them within the combined tab limits.

- Use the same dependency and native-package setup for CI and release builds.

- Accept a release entry file without an editor, explain release preconditions and recovery, and show entry length and setup diagnostics without adding release gates.

- Keep live Claude CLI session updates responsive as large history files grow, and keep following the file after replacement or truncation.

## v0.1.7 - 2026-11-16

- Pause AUTO-PICKUP without losing its mode or wake counts, freeze the Smart session clock across restart, then resume waiting mail through the same limits; keep Rule-based RESET BUDGET separate.

- Find npm for Homebrew and separate package prefixes when updating or repairing native modules, give manual recovery steps when npm is missing, and show an update result once beside its open control.

- Keep a manual release check in the version box, center the update confirmation, and detect a changed build after a transient restart failure.

- Document the notice shown when between-turn auto-compaction leaves context at or above the threshold after three attempts, and state in repository guides that files to keep belong in the project tree while `.arco/` stays local except a skill shared through SHARE WITH REPOSITORY.

## v0.1.6 - 2026-11-16

- Add ADVISOR and DESIGNER cluster role presets, with Advisor consultation in the Director instructions and Computer cluster messages routed to the actual Director.
- Tell agents to keep requested project files in the project tree and leave Arco project state out of commits, except skills shared through SHARE WITH REPOSITORY.
- Repair missing workflow metadata before resume and session discovery, save known provider conversation ids, and explain lost conversations with an honest CTX reading and COMPACT message.
- Re-arm between-turn auto-compaction after success and show a notice when context remains at or above the threshold after three attempts.
- Retry temporary Claude Native gateway and connection failures on the existing ladder, and report exhausted attempts without raw gateway response bodies while preserving the conversation.
- Separate stopped work from optional questions and acceptance in the cluster badge, and open REVIEW task drawers on the verdict and existing acceptance actions with Edit collapsed below.
- Deliver a Codex steer returned after its turn ends through the idle queue immediately, preserving its place before later input and respecting STOP and admission guards.
- Give capped Smart pickup evaluations reasoning headroom, attempt guarded ordinary pickup after evaluator failure while preserving the existing one startup retry, and explain fallback, session expiry and the existing session-length control, now capped at four hours with older longer values clamped.
- Keep the Needs you status dot pulsing while a tab is still working.
- Keep messages queued while Claude Native server tools are still waiting for results, show one held-message notice, and preserve the current turn's search evidence and reasoning.
- Open attached files from the packaged install uploads folder in the file viewer.
- Update Codex through its recognised installation, refuse a different npm target, and show explicit update results instead of calling an unchanged version latest.
- Document how to update an existing install, clear an earlier `@ghreprimand/arco` package that owns leftover `arco` launchers, recover when Windows npm install fails over a running service, and clear older copies before a fresh install.
- Print the running version before the first `arco setup` prompt so an older installation on PATH is immediately visible.
- Dismiss pending Codex questions and close unanswered async questions when their turn ends.

## v0.1.5 - 2026-11-12

- Tell clusters to keep checks useful and green: classify failures, fix product faults and faulty tests or rules, and never release over red checks.

- Avoid overlapping Cursor print cleanup when a request fails, preventing competing temporary-folder removals on Windows.

- Keep nested Windows search-result paths consistent and accept folder searches inside registered worktrees reached through short parent names.

- Show Windows content-search hits without a leading relative-folder prefix and with consistent directory separators.

- Give every cluster efficiency level testing guidance: Balanced uses one test per real fault and area checks, Lean limits testing to changed work, and Thorough includes neighbouring tests and a full check. Project rules take precedence; Directors and plan drafts no longer assume extra gates.

- Add Arco's model-invoked proportionate-testing skill to keep tests focused on faults a user would notice and ask before adding suites, gates, tooling or CI checks.


- Keep managed uploads working with Windows short folder names.
- Accept registered Windows worktrees reached through short parent-folder names while refusing replaced worktree links.

- Keep checked file replacements working on Windows when the destination is open during validation.

- Keep cluster attention counts visible in the narrow member rail and open BOARD when a waiting task is selected, closing the member list.

- Keep VERSIONS local status labels readable in the selected theme while preserving runtime state colors.

- Focus runtime release notes when opened from VERSIONS so Escape dismisses them and closing restores the available opening control.

- Open the requested cluster panel when Computer acts in narrow layout, closing the member list and switching sections in an already-open panel.
- Restore Chat uploads and shrink large images when the uploads folder has a linked parent, while refusing links inside uploads.
- Keep Cursor reply segments separate across tool updates, including after reconnect, while Codex tool completion preserves a reply in progress.
- Keep Native Grep text matches that follow a ripgrep binary-file warning.

- Tell Claude Native parents when the operator cancels a sub-agent, including queued work, and ask them to count the cancellation without starting a replacement unless requested.

- Claude Native sub-agents default to four running at once and eight starts per parent turn, including existing installs. Settings and per-tab controls adjust both limits and optionally override the agent's model choice. Queued tasks can be cancelled; task rows retain their model and the waiting strip counts pending children.

- List separate app-window browser installations and channels, including Brave Origin Beta, while preserving existing browser choices.

- Recognize SDK streaming aborts after a Task card CANCEL as cancellation.
- Claude CLI Chat can use enabled web search and fetch without an unavailable permission prompt.

- Settle Claude Native Task cards as cancelled when the parent turn is stopped, in every browser and after a reload; a card's own CANCEL now shows cancelled instead of an error.
- Disable sub-agent creation, goals and patch tools in Codex Chat while keeping its WEB host available.
- Explain when cluster tools reach a tab that joins while working, and keep premature coordination reminders out of its running turn.
- Restore Chat attachments as named content after restart, with begin and end labels around each file's decoded content.
- Group enabled local programs into one LOCAL status dot, with read-only per-runtime details and stopped-on-demand states.
- Default fresh installs to 110% interface text size while preserving every existing installation's size.
- Clear stale provider throttling from the header, recheck Codex/Claude usage without a model turn (headroom clears the notice), and remove expired warnings without refreshing.
- Open provider versions from a dedicated VERSIONS button without hover-card interference; retain llama.cpp build identities.
- Attach handoff-history retrieval to Claude CLI, Codex, Cursor and local Agent providers, with caller-bound access and matching guidance.
- Keep historical file records separate from assistant prose when replaying Ollama, llama.cpp and LM Studio conversations.
- Let Claude Native agents list, search and read their handoff history, and retain source controls after tail-only reloads.
- Keep the Codex Chat exec host enabled while WEB is armed so live web tools can run; keep it disabled with WEB off.
- Restrict ordinary Codex Chat to message attachments and always use exec; refuse unsupported installations before a model turn.
- Restrict Cursor Chat to message attachments, with private turn folders, no file or tool fallback, and clear provider refusals.
- Preserve handoff source links across restarts and handoff chains, with a From control that opens earlier conversation history.
- Show configured tool-server controls on every Agent provider, excluding Chat and isolated members.
- Keep Cursor reviewer plugins in nested temporary folders so Cursor can load file and plan tools on Linux.
- Wrap top-bar controls before provider dots can overlap the layout switch.
- Cursor Chat starts without combining plain-text output with the JSON-only partial-output flag.
- Keep built-in agent tool servers available when a built server starts with `NODE_ENV` unset or set to development.
- Prevent optional image converters from enlarging model attachments or creating unnecessary model copies of fitted JPEG uploads.

- Combine Native media-retirement counts into one notice per turn, with correct singular wording and no empty categories.

- Correct Claude Native context meters and media limits for older Sonnet/Opus releases and Haiku 5.5.

- Replace oversized managed JPEG and PNG uploads with verified smaller images at the same path; keep project files untouched.


- Keep streamed replies together when an existing tool call completes or fails mid-sentence.
- Send Claude PDF attachments and reads as text and scanned-page images by default, with selected visual pages on request.
- Keep dialog footer actions clear of the bottom-right resize grip.

- Apply model-aware Native media limits and replace oldest media with text receipts to admit new files, with visible counts and COMPACT or HANDOFF recovery advice.

- Drain active local-provider shell cleanup and pipe closure on tab close.
- Preserve MCP images after encoded text resources by counting decoded media instead of encoded entries.

- Keep Claude Native pasted images and Read images available after web fetches; count only real image/PDF media and report refusal limits with reattachment advice.

- Give Codex exec and app-server the same explicit Agent and Chat web-search policy.
- Keep Cursor Chat free of the project-file plugin while preserving message attachments.
- Apply MCP per-tool restrictions on supported Codex CLIs, retaining a warning for older versions.
- Give Cursor read-only reviewers plan listing and reference readers without adding plan writers or board tools.

- Add workflow plan creation, attachment, listing and reference tools to Claude Native and local-provider Agent tabs.

- Give local-provider cluster members the eleven board tools when standard access and an attached board allow them.

- Preserve Cursor file, workflow-plan and configured tools when BLIND access limits cluster coordination.
- Hide OPEN IN TREE for files outside the current TREE root.
- Keep Arco running when provider CLI, sign-in, language-server or MCP child processes close their input early.


- Restore enabled MCP registry tools to Strata and DeepSeek Agent turns.

- Restrict the cluster tools offered to BLIND llama.cpp and LM Studio members to mail.

- Keep keyboard focus inside the workspace rename dialog while it is open.

- Clarify unset worker and cluster auto-compaction policies in member CONFIG.

- Tell Codex and Claude CLI to use attached Arco file readers; limit Cursor guidance to connections with file tools.
- Stop terminal shells that defer hangup during startup, including fish, and retain their cleanup records until exit.

- Select the Codex image-tool setting supported by the installed CLI on both transports.

- Repeated local-model file reads reuse identical saved snapshots instead of adding duplicate conversation files.

- Preserve local-provider attachment and tool-file context across turns and reload, with bounded recent media, named receipts and missing-file notices.

- Estimate Ollama image context from pixel dimensions so compression size does not trigger different compaction decisions.

- Claude CLI receives attached PDFs as bounded document blocks, with extracted text or fitted scanned-page images as fallback.

- Claude Native reads public image and document URLs through `read_url`, with page ranges, web access controls and per-turn limits.

- Read public URL images and document ranges through the read-only `fetch_file` tool on CLI file servers, sharing guarded decoding with local WebFetch.

- Read Windows-1252 text with a decoding notice and working line ranges across providers and attachments; NUL and control-heavy data remain binary receipts.


- Notebook reads keep cell ranges when metadata comes first, render SVG outputs, and name unsupported rich outputs instead of dropping them.

- Claude Native reloads retain named tool receipts for MCP images and documents, including image-only results, without storing encoded media in activity events.
- Grep skips control-heavy binary data while retaining Windows-1252 text search.

- File reads and attachments report binary content when NUL bytes occur after a text-only header, instead of sending those bytes as text.


- Clarify decoded attachment content and retained path labels in Chat, provider guides, the manual and Composer help.
- SVG attachments and `@file:` references carry their source and a fitted preview to image-capable models.

- Decode local and CLI provider file reads and attachments as fitted images, document text or notebook cells; preserve MCP images and give clear notes for unsupported binaries and text-only models.
- File reads and attachments decode AVIF images and ICO icons and provide SVG source with a fitted preview, without extra programs or external resource access.

- Claude Native Read and attachments handle portable image fitting, PDF ranges, Office documents and notebook cells without extra programs. MCP media stays visible to the model; saved context retains file receipts.
- Send supported `@file:` images and preview capture screenshots to image-capable models; extract supported documents and notebooks, and search UTF-16 and Windows-1252 text without exposing binary files in Grep.


- Claude Native Read shows PNG, JPEG, GIF and WebP files to the model, including Task helpers. Large images are resized or explained with a text note; tool cards show image names and dimensions.


- Show the measured context in ACTIVITY and avoid labelling Claude worker usage totals as context.

- ACTIVITY > BACKGROUND shows agent-started shell jobs and their known children, excluding Arco helpers, MCP servers and provider programs.
- Measure Claude Native context from the real prompt size: a request that ran web search, web fetch or code execution no longer triggers compaction or moves the CTX meter by its summed usage, and in-turn compaction keeps the request that started the turn word for word (deferred, never cut, when the request exceeds 125 KB).

- Preserve bare Fable 5 and Mythos 5 behavior when a model id includes a date suffix.

- Support Fable 5.2 and Mythos 5.2 in Claude Native and Claude CLI, with FABLE 5.2 in the model picker. Native preserves their thinking and progress notes and reserves reasoning space for short utility and compaction requests.

- Restore image attachments and composer shortcuts after closing the image editor.

- Preserve the current turn timer across a browser reload while the worker stays busy.

- Keep resize grips visible and usable while dialog contents scroll, and prevent the Connections window from overflowing.
- Show the current turn duration beside NORTH STAR and local times on single-tab ACTIVITY rows.

- Return available CHANGED FILES results when another project's preparation stalls, with an incomplete-list notice and one shared preparation and scan deadline.

- Rendered document viewers fit their reading width while wide content keeps the larger view. Dialogs have a bottom-right resize grip with pointer and keyboard controls.

- Keep Windows network paths separate from POSIX paths when attributing changed files.

- Replace RECENTS with CHANGED FILES: one bounded 48-hour list across authorized projects and the default projects folder, including registered projects outside the home folder, for changes by any program, with matching tab and provider attribution when available; divide scan budgets across roots; skip ignored trees and nested checkouts, retain workflow artifacts, keep the newest 500 matches, and mark incomplete scans.

- Keep ARTIFACTS usable when a document or artifact list fails, show which list failed, and retry when the window regains focus.

- Keep folder listings responsive in FILES, folder pickers and the command palette while retaining the same entries and access boundaries.

- Explain directory-alias Glob results in the provider guide, manual and tool-call help.

- Refuse older checkpoint restores when a stored file would overwrite an unrecorded folder, preserving all current files.

- Confine Genesis Creative metadata to bounded regular files inside the project, including safe aliases.

- Return safe in-project directory aliases for directory-only Glob patterns without traversing them.

- Return partial discovery results on time when directory I/O stalls, close late handles, and handle late read failures without unhandled rejections.

- Make shadow-checkpoint scope explicit: exclude and name nested repositories, report captured-file counts, and preserve excluded or older unrecorded folders during revert.

- Align file-search tool tables and the TUNE MD reference with bounded discovery and incomplete scan results.

- Bound non-Git architecture and Genesis discovery, omit nested checkouts, and explain incomplete file assessments.

- Restore leading-dot and directory Glob patterns and safe in-project link entries for Native and local-model tools.

- Keep PLAN FIRST available when a coding role permits edits under stated conditions.

- Refuse whole shadow checkpoints and reverts when entry or time budgets are reached, and show one checkpoint skip notice with the limit controls.

- Bound TUNE MD discovery, skip ignored trees and nested checkouts, retain useful hidden guidance, and explain incomplete scans.
- Hide PLAN FIRST for non-coding cluster roles, including when the member opens in a standalone tab.

- Bound Native and local-model file discovery, skip ignored directories and nested checkouts, retain useful hidden folders, and report truncated searches.

- Keep the current step readable in the conversation header, stabilize member-card summaries, and place PLAN FIRST beside NORTH STAR.

- Load artifacts independently from bounded project-document discovery; skip hidden folders and nested checkouts, show partial results, and retain every workflow artifact.


- Match saved clusters by their resolved project folder, including folder links and distinct names ending in spaces.

- Unlock CREATE CLUSTER after rejected settings, a failed send, a disconnect or a missing response.

- Keep plan task counts inside the checked project storage folder when its path changes during a list request.

- Start SAVED CLUSTERS in MEMBERS with the current project, add Show all projects, and keep the creator list and restore destinations unchanged.

- Start cluster creation immediately, show Starting... while waiting for the server, and check public-project choices before the new plan draft starts.

- Load plan choices in one request with task counts, fetch bodies only for PREVIEW, and keep long lists in a scrolling area.
- Show cluster members as working from turn acceptance, including tool-first turns.

- Apply theme colors to the PREVIEW PORTS field, label, help text and save feedback.

- Keep PREVIEW PORTS from accepting edits while SAVE is pending, so a save reply cannot replace a newer draft.

- Keep preview responses from clearing Arco cookies or changing persistent browser policies; discard Domain cookies from preview apps.

- Document the separate Tailscale Serve entry required for each preview port.

- Isolate live previews from Arco controls, strip operator credentials, and allocate one port per open preview. PREVIEW PORTS and ARCO_PREVIEW_PORTS configure the range; remote access needs matching forwarding and firewall rules. Existing remote installations must allow the preview range as well as Arco's control port.

- Restore selected skills when editing a pending message, keep existing choices, and apply each skill once when resending.

- Add Secure to session cookies for direct HTTPS and trusted HTTPS proxies while keeping ordinary loopback HTTP working.

- Restore folder-scoped content searches within a bound project or verified worktree, including projects without Git.

- Fold automatic nudges and pickup reminders into an expandable mailbox line in chat, pending PREVIEW and HISTORY.

- Retry transient Windows file locks when saving plans, plan references and knowledge documents, while refusing changed destinations.

- Preserve archived directory permissions when restoring legacy tar checkpoints on POSIX systems.

- Keep unrelated environment API keys out of saved-login Native worker and evaluator requests.

- Preserve Claude Native partial-read warnings and file guard identity through linked project paths.

- Stop multipart Native compaction at cancellation boundaries without starting later summary requests or replacing the retained history.

- Preserve the retained round's narration when a Native worker rebuilds after in-turn compaction.

- Keep every Native compaction summary part within its input budget, including carried summary text and continuation context.

- Keep newer public-project choices received from another tab when an older read finishes.

- Offer RETRY SAVE after a failed public-project checkbox save, keeping plan startup blocked until it succeeds.

- Apply confirmed-public remote suggestions to server plan guardrail checks when no explicit choice is saved.

- Honor the selected registered Git worktree for changes and operations; refuse unrelated or unavailable selections instead of acting on the main tree.

- Keep later new-plan edits when an earlier CREATE AND ATTACH request finishes.
- Refresh saved public-project choices without overwriting another browser's newer decision.

- Apply file-browser privacy rules to artifact listings and avoid linked workflow metadata.

- Refuse attachment and media imports when their managed storage folder is a link; linked home folders remain supported.

- Restrict browser HTTP and WebSocket access to exact approved origins while preserving same-origin remote access without upgrade configuration, configured remote hosts and the development frontend. Extra cross-origin callers use ARCO_ALLOWED_ORIGINS.

- Bind saved Claude Native login tokens to Anthropic unless a custom endpoint is explicitly configured in the global settings file.

- Keep Native OAuth verifiers out of sign-in and callback URLs by using an independent random state value.

- Limit cookie-free plan routes to the exact methods used by agent tools; plan replacement, completion and deletion require the operator browser session.

- Omit files protected by the file browser from content search results.

- Bound file and local web reads before allocation, refuse special files, and preserve line-range reads with visible truncation notices.

- Fix local endpoint resets, Codex Activity token totals, terminal reconnect replay, fresh-worker provider selection, diagnostic executable detection and Computer native key actions.
- Defer provider CLI updates when the platform build is confirmed missing and no usable fallback can be verified, preserving the current installation.

- Show the bound page in the cluster PREVIEW panel when the panel has limited height.
- Keep the ARTIFACTS file tree readable when the default folder is unavailable, show index patches for staged files in LIVE, and require a loaded destination for both mouse and keyboard saves.

- Add EDIT to pending messages and their PREVIEW view in single and cluster tabs, returning text, kind and attachments without replacing the current draft or taking back a delivered message.

- Keep SEND guarded until every overlapping attachment upload finishes, and require resume sessions to belong to the selected creator folder.
- Reveal HISTORY messages in PRIOR SESSIONS, advance past event pages without narrative rows, and refresh open task drawers from live snapshots.
- Show file results above the command palette, fit PREVIEW at every interface text size, and send cluster captures to the member in view.
- Show agent-skill discovery progress and errors, and offer explicit regeneration for missing Recall summaries.

### Added

- Create and select a new project folder from the workflow or cluster creator.

- Choose, preview, and attach plans from one project in the PLAN tabs and cluster creator. ALL PLANS can attach to the tab or cluster that opened it.
- Cluster creation offers an existing plan, a director draft, or a Genesis draft while keeping the creator form on return.
- AUTO-PICKUP offers "Also remind busy members" under Rule-based and Smart: Automatic. Off by default and saved per cluster, it sends one busy nudge for actionable unread mail with a five-minute gap per member.

- Genesis can save a plan and reference documents for an existing folder, creating SPEC.md and TODO.md only when missing and preserving existing files.
- Claude Native compacts inside a long turn. When one request reaches the auto-compaction threshold (the tab's or cluster's, 70% under Provider), Arco summarizes the earlier history before the next request, keeps the tool call in progress with its result, and the same turn continues. Chat shows "Compacting automatically (context N%)" and "Compacted, continuing"; CTX updates at once. Off, and Claude API compaction (beta), turn it off.
- Built-in skills: grill-me, grill-with-docs, wait-what and retro (operator-run slash commands); grilling, domain-modeling, tdd, diagnosing-bugs, codebase-design, prototype and writing-for-agents (model-invoked). Settings can turn each on or off, and an editable copy takes precedence. Architecture review stays its own built-in (slash alias /improve-codebase-architecture).

- Connections > Cursor signs in from Arco: it runs `cursor-agent login`, shows the link to open, and completes the sign-in flow when the browser returns.
- Claude Native hooks support additional hook fields: `permissionDecision` `deny`, `ask` (the call waits on an approval card, HOOK ASKS TO CONFIRM) and `allow`; `additionalContext` on every event; `continue: false` with `stopReason`; `systemMessage`; `updatedToolOutput`; `suppressOriginalPrompt`; `onFailure` (`"block"` makes a failing hook block); `async` (runs in the background, its context reaches the model with the next request); `asyncRewake` (exit 2 wakes the model, starting a turn when the tab is idle). Closing or handing off a Claude Native tab ends background hooks and background Bash commands still running, with their processes, and waits until they have ended. `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` limits Stop-hook continuations in a row (default 8).
- On Windows without Git Bash, the model gets a PowerShell tool. Hooks matching "PowerShell" fire for it. The hardline command floor, the review gate, tool postures and every other Bash check apply to it, and the floor also recognizes the PowerShell and cmd forms of its hazards (Remove-Item -Recurse or rd /s on the drive root, home or project, stopping the Arco task or process).
- Claude Native hooks fire PreCompact before COMPACT, FOLD and SERVER FOLD (matcher `manual` or `auto`; exit 2 or `decision: "block"` skips that compaction) and Notification when an approval card has waited 6 seconds (`permission_prompt`) or 60 seconds after a turn ends with nothing sent since (`idle_prompt`). A hook's `if` field takes one permission rule, such as `Bash(git *)` or `Edit(*.ts)`, and the hook runs only for tool calls that match it; on other events a hook with `if` never runs. Hook input includes `transcript_path` (the tab's event log) and absolute file paths, and during a Task child's turn `agent_id` and `agent_type`, the type the parent asked for, which SubagentStop matchers now match.
- Claude Native hooks accept `args` (exec form: the program starts with its arguments as written, no shell, on every system, with `${CLAUDE_PROJECT_DIR}` filled in) and `shell` (`"bash"` or `"powershell"` for a shell-form hook; in PowerShell the path placeholders become `${env:NAME}`).
- NUDGE ALL WITH MAIL (n) in the cluster NUDGE picker, beside SEND NUDGE, nudges every member with waiting mail in one click, as if they were all ticked: idle members start a turn, busy members get the reminder to read mail at a convenient point. Members without mail are never nudged; with none, the button is unavailable and the reason shows. Also in the command palette as Cluster: nudge all with mail. The NUDGE toast (for SEND NUDGE and NUDGE ALL WITH MAIL) counts how many members were nudged and, when any were busy, how many of those got the busy reminder.
- Layout in Settings > Appearance, the command palette and the top-bar switch offers Automatic, Standard, Compact and Narrow. Automatic picks by window width: Narrow under 1500, Compact from 1500, Standard from 2000 (interface pixels: window width divided by the text size). Fixed choices apply at every width. The short plan hint links to Members when a director is needed. Splitter positions and the choice are saved in this browser.
- UNKEEP undoes KEEP: in ARTIFACTS > STORAGE for every KEEP mark of a conversation, and in OUTPUTS, where a kept artifact now shows Kept, for the mark that covers it. Each asks first; no file is changed.
- Large artifact warnings also arrive while a turn is still running, not only when it ends.
- Cluster tabs have MEMORY > USAGE: token usage for every member's conversations in the project folder, with MEASURE STORAGE and MEASURE ARCO FOLDER.
- Architecture review, a built-in operator-only skill (composer SKILLS > BUILT-IN > RUN). Arco measures the project first: largest files, most-changed files, files without tests, files with many exports, and decisions already recorded. The agent writes a report of candidates to the artifacts and changes no code. In OUTPUTS, CANDIDATES on the report offers ADD TO PLAN (a plan item with its own reference doc) and RECORD DECISION (kept in the plan's decisions doc so later reviews skip it). EDITABLE COPY saves the skill as your own.
- Code reviews and the cluster director also check the shape of a change: duplicated logic, pass-through wrappers, tests that miss the interface, and changes spread over many places. Advisory only.
- App window browser: `arco open` and the Arco shortcut also find Brave and Vivaldi on Windows (for all users or the current user), Vivaldi on macOS and Linux, and Flatpak installs of Chrome, Edge, Brave, Chromium and Vivaldi on Linux. Settings > Advanced > App window browser chooses one (Automatic, a detected browser, or another program name or path) for `arco open`, the shortcut and the explorer window; `arco open --browser <name-or-path>` chooses for one launch. A chosen browser that is not found falls back to Automatic with a message. In Firefox, Safari and other non-Chromium browsers a one-time notice offers CHOOSE BROWSER and DISMISS with the available Chromium-based choices.
- Skill management in Settings > SKILLS: IMPORT from a public GitHub link, a folder or a zip file, with every file and the security check shown before saving; UPDATE an imported skill with a per-file diff; TURN OFF and TURN ON; MOVE TO GLOBAL or MOVE TO PROJECT; DUPLICATE; SHARE WITH REPOSITORY for a project skill. Each row shows the skill's extra files, its source and skill names it refers to that are not installed. IMPORT is also in the composer SKILLS menu.
- Docs describe how to leave 0.1.5 for 0.1.4 (stop, install `arco-workbench@0.1.4`, start), what changes after going back, and that `arco storage unseal` is not needed for that step.

### Changed

- With KEEP CURRENT set to PLAN or BOTH and a plan attached, directors add uncovered approved work before assignment, group related work into one plan item and name the item in their reply.
- Clarify the scope of browser file checks, built-in file tools, Media Access, and shell permissions.

- DRAFT ASSIST is hidden in this version.
- Project folder choices list existing location folders and bookmarks alphabetically, with recently used folders separate and temporary folders excluded. Project trust decisions have search and a bounded scrolling list.
- OUTPUT STYLE has three levels: NORMAL, PLAIN and TERSE. Lite became Plain: a tab, member, preset, template or New-tab default saved as Lite now uses Plain. Plain is the default; tabs without a saved choice use it, and a saved Normal stays Normal. Plain asks for clear sentences with articles and the answer first, with no word limit, and ends every turn with a complete reply: what was done, what was checked and how, what was found with exact numbers, assumptions, risks, what is left with the next step, and anything that needs the operator. Terse asks for short sentences of about 20 words, no recap, and one short line per tool phase. Both keep every "not", "never", "no", "only" and "except", every number and unit, and code, commands, paths and error text exactly, and neither shortens code, comments, commits, docs, plans, board tasks or messages to other agents. Every provider now applies the style (Claude CLI, Codex exec, Cursor, Ollama, llama.cpp, LM Studio, Strata and DeepSeek as well as Claude Native and Codex app-server), so the picker is on every tab, in the creator and in the cluster member settings. Review, Handoff, DOCS, GIT and the other one-off tasks still use Normal. The picker no longer quotes an output saving.
- Claude Native hooks now use explicit exit, matcher and continuation rules, which changes how existing hooks behave. Only exit code 2 blocks (a prompt, a tool call, or the end of the model's turn); exit 1 and other non-zero exits no longer block, they show a hook error notice in the tab and the action goes ahead. A timed-out hook no longer blocks either. A Stop hook that exits 2 (or returns `decision: "block"`) now keeps the model working with its reason. PostToolUse runs only after a tool that succeeded (PostToolUseFailure after one that failed), its exit-2 stderr and `decision: "block"` reason are added next to the result instead of replacing it, and stderr from a hook that exits 0 is no longer shown to the model. `updatedInput` replaces the whole tool input instead of being merged into it. Matchers use exact names, `|` or `,` lists, or an unanchored regular expression; identical hooks from two settings files run once, and the default timeout is 600 seconds (30 on UserPromptSubmit). SubagentStop fires in the Task child when it finishes, not in the parent.
- A server whose Arco home is inside the system temporary folder (symbolic links resolved) no longer joins the management hub when `ARCO_HUB_URL` is set: no link, no registration, no heartbeat and no cloud vault requests, and the header hub chip stays hidden. One log line says so; `ARCO_ALLOW_TEMP_HOME=1` joins anyway (`ARCO_HUB_ALLOW_TEMP_HOME=1` also works). Homes outside the temporary folder are unchanged.
- The same server sends no phone notices to an `ARCO_NTFY_URL` it inherited from the environment (with its token and the console link derived from `ARCO_HUB_URL`). A phone address saved in that home's Settings > Notifications still works, and the settings page says when `ARCO_NTFY_URL` is set but not used. One log line says so; `ARCO_ALLOW_TEMP_HOME=1` sends anyway. Homes outside the temporary folder are unchanged.
- Docs and the CONFIG manual name auto-handoff after N compactions and FOLD AT, describe PENDING cancel instead of per-message queue chips with their own ×, and state when to choose HANDOFF versus compaction (three modes).
- The composer groups the north star, pending messages, compaction continuation and skill notices in a compact status line. PENDING opens the message list and its cancellation controls. The tool-call handoff suggestion is removed.

- Auto-handoff now counts compactions instead of watching a context percentage. Auto-compaction handles the context fill; with CONFIG > AUTO-HANDOFF > Hand off after N compactions ticked (default 5, 1 to 20; off by default), Arco starts a fresh session at the end of a turn once the conversation has been compacted N times, in the chosen mode. No warning comes first; afterwards one chat line ("Handed off after 5 compactions") links the handoff document, and the count starts again. Counted: Claude Native and Ollama compactions (auto-compaction must be on), and the compactions the Claude CLI and Codex app-server report. Not counted: Fold. Cursor, Codex exec and providers without compaction cannot be counted; the control says why. The WARN and AUTO percentage sliders and the 75% context warning are gone. Tabs and Settings > Auto-handoff defaults saved with percentages keep their on or off state with 5 compactions.
- Provider letters are the same everywhere: A Claude (Anthropic), C Codex, X Cursor, O Ollama, L llama.cpp, on the top-bar dots, worker cards and the terminal sessions list. Before, C meant Claude on the dots and in terminal sessions but Codex on worker cards. Hover text and screen-reader labels name the provider in full.
- Architecture review facts count a source file as tested when a test file imports it, not only when a test file has the same name. A relative JavaScript or TypeScript import and a Python import both count.
- Dialogs open at sizes suited to their content and remember the chosen size in the browser. Reset size restores the default. Create folder reveals the new-folder fields in output pickers.
- Settings > SKILLS now says that project skills are ignored by Git (inside `.arco`) instead of "version with the repo".
- Docs and help name MEMORY > USAGE on single-worker, chat and cluster tabs (a cluster covers every member in the project folder) and point to ARTIFACTS > STORAGE (MEASURE AGAIN) from anywhere.
- Docs, the in-app manual and help name controls as they appear: SECOND OPINION instead of Compare in the operator actions guide, CLOSED CLUSTERS for reopening a cluster, the header VOICE button, PLANS in the KNOWLEDGE menu, + ADD for knowledge articles, the bake-off REMOVE LOSING WORKTREES and REMOVE ALL WORKTREES buttons, and the version box left of the power button. The header list in the manual includes the layout switch, the keyboard shortcut sheet lists Ctrl/Cmd+Shift+Space for voice, and the Operations guide describes `ARCO_ALLOWED_HOSTS`.
- Extending and glossary text no longer say project skills are versioned with the repository; they match Settings > SKILLS (ignored under `.arco`, SHARE WITH REPOSITORY for one skill).
- Install docs cover `EEXIST` when a leftover `arco` link blocks `npm install -g arco-workbench`. SHARE WITH REPOSITORY help notes the refusal when Git still ignores the skill (including a global ignore file) and names the rule.
- Cluster HISTORY and PREVIEW show the member in view (the selected card or tab, the director by default) and name it at the top, with a picker to switch. The member in view is kept when the page reloads. Before, they always showed the first member.
- REWIND CONVERSATION stays visible for providers other than Claude Native, disabled with the reason beside it, instead of being hidden.
- REPLACE and ADD FRESH take the full member settings. REPLACE starts from the member it replaces, and every choice can be changed: provider, model, effort, account, access, name, role, work size, focus, fast mode, tool filter, output style and auto-compaction. ADD FRESH offers the same choices, starting from the first member's tab settings with no work size, focus or own auto-compaction; before, it could not set work size or focus at all.
- Creating, adding and replacing members refuse an empty model, a model of another provider and a model the catalog does not list with the same message on every path. A picked Codex account that is not set up in Settings is refused instead of silently replaced by another account. A Cursor member in the creator may use a Claude or GPT model id that Cursor serves.

### Fixed

- Legacy tar checkpoints are staged and validated before restoring project files; links and unsafe entries are refused.

- Windows file paths refuse trailing dots or spaces and alternate data stream components.

- File reads and saves verify opened-file identity and parent paths before accessing content; output copies remain owner-only.

- Search, Git and project document actions validate the selected workflow or known project folder.

- Skill folder imports and updates reject protected source aliases and protected files.

- Plan references, skills, knowledge and handoff prompt storage refuse linked files and folders.

- Native and local file tools refuse links and Glob patterns that leave the workflow folder while preserving ordinary inward links.

- Saved proposal decisions survive concurrent requests and retries. Parent tasks remain dependencies across reversed or separate selections.
- Genesis reserves its conversation while scaffolding and moving its history. Task dispatch checks current assignments, dependencies and automation settings before claiming work.
- Project-board edits from LEDGER refresh every open workflow viewing that board without duplicate snapshots on shared connections.

- Keep recent writes and complete native-session rows during concurrent updates; summaries and automatic titles target the current provider session.
- Keep the newest 500 recently modified files across allowed folders, stream mailbox context once per sender, and search Recall transcripts through compressed history.
- Reload supported Computer scripts with more than 128 action/target combinations, accept successful empty GitHub rerun responses, and check all Genesis stages for scaffold readiness.
- Refuse import rename collisions before changing source contents, preserving tracked index entries and unstaged edits.

- Ollama retains successful context increases during tool rounds, retries transient single-backend failures, distinguishes DNS and request-validation errors, and preserves free-text reviews when structured synthesis fails.
- Local-model cluster tools keep room for file and web actions and support the peer status-confirmation handshake.
- Workflow setting failures explicitly report temporary changes; combined goal-and-run updates validate the proposed goal, and new workers never inherit an armed goal run.
- TUNE MD refuses proposals whose reviewed original has changed. Rapid preference edits preserve earlier clicks, and refused settings replies preserve the live settings and appearance.


- Delayed language diagnostics reach the workflows interested in their document.
- Cursor withholds incomplete monthly usage totals.
- Remote Cursor COMPACT reaches native compression.
- Claude Native shell failures carry status into activity, hooks and output filters; compiler, configuration and test-collection diagnostics remain visible.
- llama.cpp clears ready state after a server dies.
- llama.cpp uses the selected endpoint consistently for port fixes.

- Plan checkbox saves preserve intervening edits; architecture actions and text-matched ticks use the current saved plan. Reference lists follow the selected plan, and creating a ref cannot replace an existing document.
- Skill UPDATE refuses a changed installed folder. Model catalog saves reject duplicate aliases and stale revisions, including diagnosis fixes.
- Plan and reference forms wait while saves are pending. Recall keeps distillation edits made after submission.
- Failed cloud snapshot replacement preserves the previous readable copy.

- The Linux source launcher no longer kills unrelated development servers by global process patterns and rejects reused process identities.

- Member-routed reviews disable scopes they cannot resolve accurately instead of substituting a whole plan or retained transcript. Those scopes remain available through SUB-WORKER.

- Standalone Media Studio reopens Windows drive and UNC output paths without requiring a workflow.

- Media output reveal selects the source file's pinned workflow rather than an unrelated active tab.

- The Media Studio manual accurately distinguishes confirmed image overwrites from conversion outputs written as new files.

- Rough-theme panels show their SVG borders and redraw them when the active state changes.

- Closing or changing a Media Studio source cancels its active conversion and stem-separation jobs.

- Source services retain the Arco home selected during installation instead of reopening the default state directory.

- Source app, agent and management service units preserve paths containing spaces and use the installed runtime.
- GitHub README text preserves UTF-8, superseded code reads cannot replace the current selection, and relative document links open decoded paths at their sections.
- Member memory drafts, completed review reports, quiet-worker warnings and slow service scans follow their current state. Pending microphone tests are cancelled on close, native /compact reaches COMPACT, and closing active synthesis requests cancellation.

- Saved conversations restore their recent messages together, retain the active plan and clear dead terminal entries after restart. Rewind reserves the tab and keeps its head unchanged when branch metadata cannot be saved.
- Cancelled handoff and spawn work cannot seed, complete, bind a preview or dispose a newer turn. Genesis field assistance uses a separate provider session, and Native Task children retain their requested model.
- LM Studio, Strata and DeepSeek cluster members receive their role and shared plan. Queued input keeps its execution and reply boundaries in restored context and reviews, including delayed steering acknowledgements.
- Remote chats continue updating beyond the retained history window, replace growing reply rows and preserve unsent input during refresh.

- Replay preserves older HISTORY cutoffs, cancelled handoffs and literal USER/AGENT labels. Stateless local turns keep the new handoff brief without reintroducing archived context. Cancelling fresh-summarizer preparation starts no worker and publishes no success.
- Codex app-server ignores late turn replies, saves generated images before completion and receives enabled registry servers. Cursor preserves multibyte streamed text and settles compression cancellation before a later turn.
- Output Move retains both files when the source changes; ARCHIVE cancels removal when a conversation reopens or receives new writes.
- Settings preserve Strata and DeepSeek endpoints, keep cleared summarizer pins unset and follow the selected cluster's project folder.
- Git status retains complete filenames with spaces; failed or truncated comparisons show errors. Refused plan moves retain source attachments.
- Skill edits retain quoted metadata, and long skill folder names leave room for collision suffixes.

- Mid-turn steering retains selected one-shot skills instead of silently dropping their instructions.

- STOP cancels normal messages still preparing prompt or file context instead of allowing them to start afterward.

- Automatic Claude CLI context calibration cannot start alongside a newer primary turn.

- Delayed Claude CLI session loads no longer replace a newer watcher or replay an older session after reconnect or handoff.

- Deterministic Fold preserves the newest complete question and answer even when they exceed its tail token target.

- FOLD and S-FOLD restore saved Claude Native conversations after restart without requiring a new turn first.

- Claude Native reconnects failed or closed MCP sessions and applies changed server launch settings at the next turn.

- STOP cancels stalled Claude Native token counts; telemetry also has a five-second deadline and falls back to response usage.
- Theme switches clear stale optional colors; Windows artifact rows show filenames and omit unavailable tree reveal actions. Computer can open cluster USAGE, and failed voice setup releases the microphone.
- Question options preserve pipes and backslashes; switching catch-up scope leaves the new tab ready. Chat EDIT clears unrelated attachments, single-recipient sends preserve skills and intent, voice recipient selection stays current, and task RESET restores RELEASE.

- Moving an artifact into a project works when the project path uses a folder alias.
- Keep Resume and Recall results tied to the latest request, preserve editor proposal keys, and settle disconnected editing and distillation requests as errors.
- Retry missing cluster members after reconnect, keep other workflows' terminal windows attached, preserve application JSON and artifact fences, and recognize saved HISTORY times and Windows file references.
- Native tools preserve MCP schema definitions, warn after capped reads, report Grep failures, and keep the newest shell output when saving full output fails. Native and local Write create nested directories correctly on Windows.
- Fenced local-model tools retain plan checkbox changes and accept ordinary code examples as answers. Concurrent catalog failures use one fallback result, Codex metadata follows CODEX_HOME, and HTTP throttles retain their bounded-job fallback behavior.
- Peer attachments remain pending when a file write fails. Matching filenames are kept separately, and malformed attachment records are preserved aside so valid mail can continue.

- Malformed peer messages are preserved aside so valid mail can still arrive. Temporary read errors keep every pending message intact for retry.
- Concurrent skill creation keeps distinct skills, and concurrent template and MCP server changes retain accepted updates. Windows checkpoint restores preserve excluded descendants and refuse to overwrite capped parent files.

- Keep unsent cluster broadcasts, newer file edits, Genesis seed edits, review drafts and phone-console drafts through sends, saves and refreshes.
- Keep Home usable when browser storage is unavailable, show failed detail reads as errors, and bound SSH lifecycle commands after connection.
- Diagnostics support-bundle formatting handles Windows drive and UNC paths with spaces.
- Server cluster creation and add-existing requests refuse existing Cursor sessions that started without cluster peer tools; use ADD FRESH for Cursor members.

- Local HTTP generation bounds stalled response headers, and completed local streams settle at their done marker. WebSearch and model discovery keep cancellation active while reading JSON.
- CLI snapshots retain later text blocks and shorter final answers without repeating streamed content.
- Prompt template arguments remain literal during expansion, and escaped dollar placeholders stay escaped.
- Automatic preview discovery cannot be held open by one server that never sends response headers.
- Windows stem separation recognizes the pip-installed Demucs executable on PATH. Codex goal runs count cached input once toward the token ceiling.

- CLI capability probes stop stalled processes, and Codex cancellation and compaction deadlines include the initial RPC reply. Unanswered Codex RPC requests now expire.

- Claude Native file edits preserve unmatched lines when replace-all finds overlapping whitespace-normalized matches.

- The COMPACT button no longer sends a continue message when COMPACTION AUTO-CONTINUE is on; the switch applies to automatic compactions only.
- Concurrent preset saves and knowledge article changes retain accepted updates. Unreadable pending peer messages remain on disk and report an error instead of being discarded. Failed member replacements keep pending mail reachable. Concurrent image saves refuse unconfirmed collisions, and a failed media export cannot delete another export.

- The CONFIG tab's Ollama auto-compaction note and fit warning name the real place of the utility model: Settings > Providers and models > Sign-in, accounts and local endpoints, field OLLAMA COMPACTION UTILITY MODEL.
- Remote start, stop and restart of a macOS package install address its `arco-workbench` LaunchAgent and the signed-in user, and a remote stop no longer prevents the next start. A macOS SSH target needs `uid`.
- Armed Creative mode in the GENESIS tab always shows DISARM, also on small projects and after a reload.
- The tab right-click menu's refusal names the providers it accepts (Claude, Codex, Ollama, llama.cpp) and explains that an open Cursor tab cannot join a cluster; Cursor members are added with + ADD FRESH.
- The backup script's usage text shows how it is run (`npx tsx scripts/arco-backup.ts` in a source checkout); there is no `arco backup` command.
- BELL and matching desktop and phone alerts name the tab, or the member and cluster. Hover over a shortened BELL notice to read it in full.

- Cluster creation leaves the director plan draft option off by default. Public-project choices are available in plan review and editing, Genesis and the plans library, and are saved per project for agent-created plans.
- A request path written with `..` segments or another non-canonical form can no longer reach a protected API route without the browser session. Such requests are refused.
- The utility agent, tidy, smart pickup and notification settings routes now require the browser session like every other API route. A saved ntfy access token is only sent to the server it was saved with; after changing to another server, enter the token again.
- MOVE on a plan no longer loses an edit to the plan or its reference documents saved while the move runs. The edit goes with the moved plan; if the plan keeps changing, the move stops and the plan stays where it was.
- After a crash that left a conversation log ending in an incomplete record, the first message saved after the restart is no longer lost. The incomplete record is kept in a separate file beside the log.
- Conversation logs written before 0.1.5 keep every record when they are compressed, read or written back with `arco storage unseal`. Before, records that reused older numbers after a REVERT TO HERE or a restart could be hidden from the history, dropped from the live log by the next compression, or left out of the exported plain log.
- A sealed log segment that disappears while a conversation's history is being read (for example during ARCHIVE or DELETE) is skipped and reported instead of stopping the server. `arco storage unseal` stops for that conversation, keeps its segments and continues with the others.
- Creating a cluster, ADD WORKERS and REPLACE no longer show the new members as their own tabs first. Before, each member appeared as a top-level tab and took focus until the cluster tab opened and folded them in; now the cluster tab appears once with its members.
- The composer stays steady as a running step changes. Long step names are shortened in the toolbar; hover to see the full name.

- Theme colors and fonts now apply to browser choices, form controls, help, and workspace panels across the app. The Preview status wraps within narrow panels.
- A question from the agent, its answer and other rows that arrive during a turn now appear in the chat where they happened: the reply text before them stays above, and the text after them starts a new row below. Before, the question card ended up below all of the turn's text. Each reply row now shows the time it started, not the time the turn started, and a reload shows the same order and times.
- Settings text follows the theme everywhere: the built-in skill rows now look like your own skill rows (with an OPERATOR or MODEL badge), and the Notifications, DeepSeek, project location and Arco version text no longer falls back to the page's plain text color.
- Chat history stays complete and in order after REVERT TO HERE. Before, a checkpoint record was saved with its checkpoint's number instead of the next one, so after a revert and a restart new events reused numbers already in the log: older and newer rows interleaved, some new rows were missing after a reload, and a later log compression could set part of the history aside. Logs saved this way are read in file order with each row once; nothing on disk is rewritten.
- View in Outputs on an artifact preview opens Outputs in the Narrow layout too. Before, it closed the preview and nothing opened, because the side panel there is a strip of buttons until one is clicked.
- The OUTPUT STYLE text under CONFIG no longer runs words together before the style names.
- Cursor tabs run the model chosen in Arco. Before, `cursor-agent acp` ignored the model passed at start, so a tab could run, and bill, the model saved as the Cursor CLI's default. Arco now selects the model on every new and resumed session and confirms it. Cursor runs each model only with the settings saved for it in the Cursor CLI, so when the chosen variant (for example Grok 4.7 Medium) differs, a notice names both models and the model chip shows the one in use. Choosing a Cursor model also makes it the Cursor CLI's default. Chats on Auto now run Auto instead of the CLI's default model.
- Cursor shows "Sign-in rejected" and offers Sign in again when Cursor has rejected the saved sign-in, instead of reporting connected because a token is stored. A rejected sign-in no longer counts toward the limit of three failed starts, so a tab works again as soon as the sign-in is fixed, and a failed start no longer leaves a `cursor-agent` process running.
- Error pop-ups and BELL notices linked to a worker open that worker; if its tab has closed, a message says it is no longer open.
- On Windows, starting a worker or a terminal no longer pauses the server for up to eight seconds. Arco reads each new process's start time in the background (on macOS too) and retries while the process runs, so a process left over after a crash is reliably cleaned up at the next start. Children Arco still runs are ended at shutdown without the check; a process whose start time stays unknown is still never ended and is logged once.
- A missing Codex CLI no longer crashes the server when it checks the model catalog. The picker uses the last available catalog or its fallback list.
- On Windows, the Bash tool and Claude Native hooks run in Git Bash instead of failing because `/bin/sh` does not exist. Arco finds Git Bash through `CLAUDE_CODE_GIT_BASH_PATH`, the Git install of `git` on `PATH`, or the standard install folders, and never uses the WSL `bash.exe`. Before, every tool call matched by a configured hook was refused. Without Git Bash they run in PowerShell (`pwsh`, else Windows PowerShell): the model gets a PowerShell tool, the tab shows one notice, and Connections > Claude says how to get Git Bash. With no shell at all the Bash tool reports what is missing, and a hook that cannot start is skipped with a notice; a shell-form PreToolUse hook blocks unless it sets `onFailure`. Timeouts and cancel end the whole command tree on Windows too.
- On Windows with Git Bash, a timed-out or cancelled command or hook now ends with everything it started, including background jobs (`cmd &`), instead of running on and holding the tool call for its full length. Commands and hooks containing backslashes, such as a hook that prints JSON with a Windows path, reach Git Bash unchanged; before, a pair of backslashes arrived as one, so such JSON did not parse and its `updatedInput` was ignored.
- A Claude Native hook that exits without reading its input (for example a PreToolUse hook that only runs `exit 2`) can no longer crash the server with a broken-pipe error. The hook's exit code and output are kept, so the block still applies.
- Menus, dropdowns, usage cards and notices stay inside the window on small screens and at a larger interface text size. One placement rule for all of them opens a menu on the other side of its button or moves it along the edge when it would run past one, and lets a menu taller than the room left scroll inside itself. Before, the provider usage cards and the PROVIDERS panel could run off the left edge, and other menus off the right or bottom edge.
- Inline output copies use owner-only permissions on systems with POSIX permissions.
- The top-bar auth chip panel ([AUTH: CLAUDE CLI] or [AUTH: CLAUDE NATIVE]) closes on a click outside it or Escape, like the other top-bar popovers, instead of only from the chip.
- OUTPUTS can move or copy to an ordinary home folder, keeps each result visible in the dialog, and presents Download as a button.
- An open page shows RELOAD when a restart leaves its session invalid or its build outdated, and reloads automatically when no unsaved work is detected.
- The project-state notice no longer counts the files of a skill shared with SHARE WITH REPOSITORY. STOP TRACKING leaves them tracked and RESTORE IGNORE FILE keeps the share lines, so neither undoes the sharing; any other tracked file in `.arco` still raises the notice. A skill counts as shared when its exception lines are in `.arco/.gitignore`.
- SHARE WITH REPOSITORY no longer leaves its exception lines in `.arco/.gitignore` when it refuses because Git still ignores the skill. The file is left exactly as it was.
- llama.cpp Chat tabs and plan-review turns no longer run a tool call the model writes as `<tool_call>` text, even with AUTO on. Tools stay refused there, as on Ollama and LM Studio.
- CATCH ME UP skips the model for empty ranges, offers wider ranges and keeps failed summaries out of chat.

- VIEW DIFF VS NOW on a checkpoint works in folders that are not Git repositories, and in Git folders it no longer shows untracked files as deleted and re-added.
- REVERT TO HERE says what it will change before it runs: files changed back, files created since that are removed, files deleted since that are restored, and files unchanged, or that nothing would change. Afterwards a result line and the REVERTED row in HISTORY show the counts, with VIEW CHANGES for the diff. The dialog states that only files are restored, not the conversation, task board or other cluster members, and in a cluster that other members' edits in the folder are reverted too.
- RESTORE IGNORE FILE and STOP TRACKING change only projects in the PROJECTS list, and refuse with a message when `.arco` or `.arco/.gitignore` is a link.
- Skills picked with APPLY ONCE in a cluster tab now reach the member. Before, the cluster composer dropped them.
- Saving a skill with the operator-only setting now keeps it. Before, the setting was not saved.
- MOVE TO PROJECT no longer refuses large binary files such as archives and disk images. Only their readable text is scanned, and they are listed as not fully scanned. Random bytes no longer fill the findings list with false IPv6 addresses. A file or copy past the findings limit is listed as not fully scanned instead of stopping the review.
- In the AUTO-PICKUP dialog, the "Advanced: model-assisted" heading sits above Smart: Observe-only. Before, it appeared between that radio button and its label.
- TEST DESKTOP asks the browser for notification permission itself when it has not been asked, and shows the result beside the button: Sent, Blocked (with how to allow notifications in the site settings and browser profile), Not allowed, Not supported or Failed. Before, it only said that permission was needed.
- Real turns now reset the idle nudge count and mark the member idle for MAIL ALERTS, clear the AUTO-PICKUP chain depth when they end, get the end-of-turn artifact size check, and wake the member again when mail arrived during the turn. Before, only some internal turns did.
- Mail stopped by the AUTO-PICKUP chain-depth limit stays in the mailbox. Before, the periodic re-check woke the member again as if the chain had started over. The same holds for mail that arrives just as the recipient's turn ends, before the message's chain depth is recorded.
- Turn-finished BELL notices and desktop alerts now appear for real turns. Before, only test turns produced them, so no operator, auto-pickup or peer-mail turn on any provider raised one. In a cluster tab, members other than the one in view now count as another tab for BELL notices.

### Tested with and known limits

- llama.cpp was tested on build 12110 with an 8B vision model; small local models may skip a file read.
- LM Studio was tested against a simulated server only.
- Tested versions: Ollama 0.40.16, Strata engine 0.1.59.
- Claude Native sub-agent limits (4 running at once, 8 starts per turn) apply to existing installs from the next turn; they do not apply to Claude CLI, Codex or Cursor, which run their own sub-agents.
- Codex Chat's reduced tool set needs Codex 0.167.0 or newer.
- App window browser detection on macOS and Windows was tested against fixtures only.
- Arco's file tool reads inside the project folder; files elsewhere are attached.

## v0.1.4 - 2026-11-05

### Added

- KEEP a whole conversation from the STORAGE view.

- Add a STORAGE lens to the ARTIFACTS window: every project and Arco's own folder, largest first, with COMPRESS OLD LOGS per project and ARCHIVE, RESTORE, DELETE and EMPTY SCRATCH per conversation, each confirmed. Kept items and plans always stay, and an action refuses a linked folder instead of following it. STORAGE SETTINGS holds auto-archive (off by default, never deletes) and a disk budget notice (100 GiB).
- Review artifact copies into project files with Git ignore, repository visibility, size and text checks. KEEP retains protected artifacts in Arco; copying never removes the original, stages or commits it. Large artifact warnings offer KEEP or DISMISS.

- Measure storage in a single-worker or chat tab under MEMORY > USAGE: MEASURE STORAGE (then MEASURE AGAIN) for the project and MEASURE ARCO FOLDER for Arco's own folder, with every byte under one heading (conversation logs, artifacts, worktrees, caches, voice models and more), log bytes by event type, and large files. Read-only. From anywhere, ARTIFACTS > STORAGE offers MEASURE AGAIN.

- Add public-project guardrails: a "This project is public (or will be)" box beside the plan-draft choices (cluster creator, DRAFT A PLAN, PLAN dialog) that makes a drafted plan include a "Privacy and public safety" section, remembered per project folder and suggested from the Git remote (one anonymous GitHub request, cached for a day, only when a plan-draft control is shown); INSERT GUARDRAILS to add the section to an existing plan as an unsaved edit; and a dismissible notice with RESTORE IGNORE FILE and STOP TRACKING when Git tracks or does not ignore a project's `.arco` folder.
- Add optional release labels to cluster board tasks (a RELEASE field in the card drawer, or set by the director), a release filter in the board header, and a ready-to-release line for a chosen release (tasks in, accepted, left). CATCH ME UP lists board changes with their release and a movement summary, and BRIEF on a cluster adds board totals, release progress and the last day's movement. Boards without labels and older saved boards look and load as before.
- Offer LM Studio, llama.cpp, Strata and DeepSeek through Xolotl as utility agents and Smart AUTO-PICKUP evaluators. The selected model must already be loaded; these requests do not load or switch models.
- Add REFINE to the plan draft banner: type a short note and the same agent revises the draft; the new draft replaces the old one, nothing is saved until you attach it, and it can be repeated. In a cluster tab the only save button is ATTACH TO CLUSTER (ATTACH TO WORKER is gone); a single workflow keeps SAVE & ATTACH.
- Show desktop notification permission and a test in Settings, and quiet BELL notices for activity in other tabs with REQUEST PERMISSION, TEST DESKTOP and SHOW IN BELL controls.

### Changed

- Measure storage once a day in the background, read-only, for the disk-budget notice (100 GiB by default). The optional rule that archives conversations closed for a chosen number of days is off by default and never deletes.
- Agents are told to put large intermediate files (builds, disk images, downloads) in the conversation's own scratch folder instead of its artifacts. Nothing in scratch is deleted automatically.
- Seal long conversation logs into compressed pieces once the live log passes 16 MiB. Nothing is deleted, every view still shows the whole history, a damaged piece never hides records the live log still holds, and `arco storage unseal` writes plain logs back before installing an older release.
- Conversation logs no longer store a full copy of the task board on every change, and a cluster plan body is stored once in the plan history instead of in every member's log. Logs grow about half as fast in busy clusters; older logs read as before.
- ARTIFACTS > PLANS groups projects and repeated titles, identifies plans in use and offers MARK DONE for probably finished plans.

- Include recent turns by default in SECOND OPINION when no messages are selected, and show what the models will see.

### Fixed

- Allow ADD TO .GITIGNORE for artifact copies when a project path has a different resolved spelling.

- Allow artifact copies from projects opened through a linked parent folder.

- Scan extensionless artifact copies even when they contain NUL bytes, and ask again before unscanned files are copied into a public repository outside Git ignore.

- Fix long-running tabs losing every user and assistant message: system rows and tool cards now take at most half of the 500-row chat window, and a tab already showing only system rows reloads its recent history from the server once.
- Fix TIDY, CATCH ME UP and BRIEF dialogs being clipped or painted over inside the composer: they open above the whole window on an opaque surface, keep the result or error line and the buttons visible at small window heights, and share one layout with FORWARD and SEND TRANSCRIPT (title in small spaced capitals, close button in the header, actions at the bottom right). The GIT, SPAWN, HANDOFF, REVIEW, PLAN, DOCS, TUNE UP, DEEP RESEARCH and SKILL editor dialogs use the same layout.
- Fix the GIT dialog forgetting its state after VIEW CHANGES (or any close without sending): reopening it in the same tab restores the run-as choice, SHOW OTHER WORK, scroll position, branch, action, commit subject and scope notes, until a request is sent or the tab is closed.
- Apply local public-audit pattern lists in linked worktrees.
- Bound Windows service stop checks and handle a service process that already exited while stopping.
- Read Claude Native utility replies containing thinking blocks, and explain unreadable, non-text and truncated replies separately.
- Show linked instruction-file names on their target in TUNE UP AGENT FILES and explain skipped links.
- Fix UNDO THIS TURN giving no result: after an undo the turn line reads "Undone", UNDO THIS TURN is disabled so it cannot run twice, and the diff opened from it is labelled as the undone change.
- Fix the cluster board hiding finished work: SHOW DONE is now on by default (and remembered once changed), and the task count in the board header matches the tasks drawn, with a note of how many done tasks are hidden when it is off.
- Fix nudges giving no sign they were sent: after clicking a member card's mail mark or sending NUDGE, the mark reads "Nudged" and the composer NUDGE button reads "NUDGED" with a count until the member starts its turn (or two minutes pass). No toast or sound.
- Generate a valid Linux service working directory and provide a guarded `arco service refresh` for existing package installations.
- Fix Home showing every project folder at once: Projects shows two rows of cards, Show all opens the rest in a scrolling area, and search shows every match. The Getting started card now counts any started chat, session or cluster (open or saved) as step 3, and has a HIDE button that is remembered in the browser.

## v0.1.3 - 2026-11-04

### Added

- Add Settings > Notifications: opt-in alerts when a turn finishes (after 15 seconds), fails or is waiting on you, each switchable for this computer (a system notification, only while Arco is not the focused window, one per event, click opens the tab) and for your phone through ntfy (server, topic with GENERATE, optional access token, TEST; no hub needed, message text off by default; in a cluster "finished" comes from the director unless you choose every member). Everything is off by default, and existing `ARCO_NTFY_*` settings keep working. The window title shows a waiting count such as "(2) ARCO".
- Add a status on every workflow tab, cluster tab and Home Continue card: Working, Needs you, New reply (a turn finished while you were elsewhere; cleared when you open the tab) or Idle. Tabs show a colored status dot (hover or assistive technology for the word; Idle has no dot); Home Continue cards keep the word. A member card's waiting mail is a mail mark with a count (muted while busy, highlighted when idle); clicking it nudges that member, and idle mail counts as Needs you on the tab.
- Add CONTINUE a local Claude Code or Codex terminal session from a project card or the session creator (Home reads history when the project menu opens).
- Add captured file changes beneath completed turns, with diff and checkpoint undo; overlapping managed work offers a diff without undo.
- Add SECOND OPINION (formerly COMPARE): from the composer button or selected chat messages, several models each draft the reply you could send. Optional switches add the tab's last three turns and read-only file access (both off by default). USE THIS REPLY puts a draft in the composer to edit; nothing is sent automatically. Picks per model are tallied in this browser.
- Add FORWARD for selected chat messages to one or more cluster members with an optional note. SEND TRANSCRIPT gains the same note, several recipients, and switches for operator messages, agent replies and mail lines; shortened copies of mail a member sent are left out unless ticked.
- Add ADD WORKER identity fields on SPAWN FROM HERE into a cluster (role, tier, focus, access mode) next to provider, model and effort. The source's role is never copied, a second director is refused, the default name is the role plus a number, and focus starts as the first line of the new direction.
- Add a read-only SHOW OTHER WORK section in the GIT dialog for other worktrees and local branches (tab working there, ahead/behind the default branch, uncommitted files, open pull request when the GitHub CLI is available). VIEW CHANGES opens FILES > CHANGES on that worktree.
- Add OPEN on Outputs entries (and clickable names or image previews) to preview or open in the default app; programs and scripts are refused and stay downloadable.
- Add cluster creation that can request a director's reviewable plan draft, and plan hints that make drafting or attaching a plan easier to find.
- Add Settings > Appearance > Message box size (Small by default, Medium, Large): how tall every message box starts, kept in this browser.
- Add a quiet NEW REPLY mark on the director card in a cluster, and GO TO DIRECTOR on a question toast from another member. Focus never moves by itself.
- Add a NEED YOU counter to the cluster member header and make the Board quicker to clear: ACCEPT replaces DONE on review cards, ACCEPT ALL MET accepts met sign-offs, done tasks hide behind SHOW DONE, review tasks older than 7 days fold into an "N older" row, and an optional Settings > Agents and clusters checkbox marks met tasks done automatically. The Board and Plan tabs now say in one line what each is for, and the manual gains a "Plan or board?" section.
- Add Codex as a utility agent and Smart AUTO-PICKUP evaluator option while it is enabled and signed in. Each request is a one-shot read-only Codex session in an empty temporary folder with no MCP servers and web search off; any command, file change, tool, web item or approval request ends it with no decision. Regular Codex workflows are unchanged.
- Add update notices that follow the current attempt, report the installed version once, and avoid repeated punctuation in errors.
- Add package install port selection that remembers an available local port, moves if it becomes occupied, and keeps shortcuts and `arco open` on the running workbench.
- Add Windows package update checks of the recorded service process and bound process-inspection retries before replacing installed files.

### Changed

- Make the in-app manual easier to read: short paragraphs that lead with what a feature is, lists, tables and subheadings, space between paragraphs and a comfortable line length, without changing what it says.
- Publish the npm package as `arco-workbench` (`npm install -g arco-workbench`); the `arco` command, setup, service and update controls are unchanged. Earlier `@ghreprimand/arco` versions are no longer available.
- Move the CTX and OUT readout to the worker header, keeping its values, colors and calibration action.
- Redesign Home with a personal greeting and status, chat/session/cluster start tiles, waiting-first Continue cards, a filterable project grid and a Getting started checklist. The ARCO wordmark shows on Home as on every other screen.
- Regroup the top bar: provider dots open a Providers panel (versions, usage-page links, FREE VRAM with a connected local runtime, CONNECTIONS); KNOWLEDGE, TOOLS and a VOICE mic toggle with its menu sit beside them; BELL, FOCUS, HELP, SETTINGS, the version box and power follow. HELP and SETTINGS are hidden in focus mode. Move the ? help button into the top bar, right of the version box.
- Move the cluster controls into the message box of a cluster tab: NUDGE is a larger button beside the send area that highlights and counts while any member has waiting mail; SEND TO SEVERAL is replaced by a TO chip (for example "TO: BUILDER", "TO: 3 MEMBERS") that opens the member picker; BRIEF CLUSTER becomes a THIS WORKER or WHOLE CLUSTER choice on the composer's BRIEF. The cluster header keeps only the layout row and the plan line, whose "Members" now opens Workspace > Members. The member card's mail mark is larger. The one-time plan hint beside the composer's PLAN button is gone; its sentence is now the button's hover text.
- Open a cluster with the director focused and listed first (until you reorder cards), and keep the message box on the right as the one place to type. The bottom broadcast composer and SHOW BROADCAST are removed; the empty message box names who it reaches (the director by default).
- Rename the ARCHIVE button and window to ARTIFACTS (a live view of what agents produced across all projects); its content is unchanged.
- Show only what was made for you in Outputs by default (generated images, audio and video, documents at the top of the artifacts folder, reports and exports); code files and files in artifact subfolders sit behind an All files toggle. Image entries use a wide uncropped preview above the title, and long titles clamp to two lines with SHOW FULL TEXT / SHOW LESS.
- Unify the composer into one SKILLS menu for Arco playbooks and supported agent-native skills, with NEW SKILL, apply-once and pin controls.
- Show line and token estimates, read-only previews and deterministic hints on TUNE UP AGENT FILES before running a model; an accepted tune-up can be undone from its backup.
- Default Handoff to a quick, deterministic seed from recent conversation, the action digest and Git state. Written handoffs remain available and default to medium writer effort.
- Default auto-handoff to off. Provider auto-compaction now uses Arco compaction near 90% for Claude Native and Ollama; Claude CLI and Codex retain their own compaction. Existing explicit settings are preserved, and Claude API compaction stays opt-in under CONFIG > ADVANCED.
- Change the shipped appearance defaults: Phosphor themes use Victor Mono, frosted glass opacity defaults to 80%, and text brightness defaults to +25. Saved choices are kept, and the brightness reset returns to these defaults.
- Remove the Cookbook (local-model catalog, recommendations and in-app downloads). The System modal Models tab keeps the hardware profile and fit warnings under "model files".
- Hide cluster cloud and remote-management controls while the management hub is disconnected.
- Theme unstyled buttons (utility agent settings, CATCH ME UP, TIDY, BRIEF and the version box) and let Catch me up summarize from the tab start when no visit is recorded.
- Keep workers available to the operator in agent instructions: no sleep or poll longer than 60 seconds inside a turn; the director hands full verification and landing gates to the Tester (or a Builder when there is no Tester) and CI watching to the change's author; the TESTER preset includes landing-gate verification; Claude Native, Codex, Ollama and llama.cpp prompts carry the same no-wait line.
- Point the GIT dialog push instruction at the branch the commit lands on: after NEW BRANCH it tells the agent to run `git push -u <remote> <branch>` instead of pushing to the previous branch's upstream.
- Paint modal dialogs on an opaque surface under Phosphor glass and Frosted so chat text no longer shows through; side panels keep their glass.
- Bring repository guides, the in-app manual and contextual help up to date for 0.1.3 controls (including Notifications, SECOND OPINION, SKILLS, ARTIFACTS, Outputs, plans, tab status, waiting mail, cluster composer TO/NUDGE/BRIEF, auto-handoff defaults and Claude API compaction), give every durable cluster right-panel control its own plain-language help entry, and note that each opened project gets a `.arco` folder whose own `.gitignore` ignores its contents by default.
- Retake the README Home and cluster screenshots for the regrouped top bar, ARCO wordmark on Home, tab status and the cluster plan hint.

### Fixed

- Show Codex usage windows in words (5-hour, Weekly, N-hour, N-day) without the provider prefix, format reset times in local time, and rename the unlabeled "More" disclosure to "Source and login".
- Explain utility agent failures in BRIEF, CATCH ME UP, TIDY and TEST, and identify the model tried when no answer is returned. Claude Native utility requests resolve model aliases and report timeouts and provider errors.
- Name Codex beside Claude Native, Cursor and Ollama in the utility-agent feature index, Settings map, glossary and getting-started guide.
- Home waits until a project menu opens before scanning its terminal session history.
- Prevent instruction tune-up acceptance from writing through unsafe file links, and preserve separate instruction-file backups when tune-ups share a filename and timestamp.
- Keep cluster plan drafts awaiting review until an operator chooses where to attach them.
- Show the path the server actually read for chat file links, report a missing file by its name, open Windows absolute paths, and link filenames that match agent writes or artifacts.
- Replace em-dashes in in-app help and board UI strings with ASCII punctuation.
- Bound Windows process checks, leave unverified orphan PIDs untouched, and stop only service processes matching the command and home configuration.
- Fix Cursor replies: text on either side of reasoning or a tool call is now a separate message, only the latest message shows the blinking cursor, and the cursor no longer adds or removes a line.
- Attach files through same-origin `/upload` so drop, paste and the attach button work when Arco is not on port 3001, and show a visible error naming the file and the reason when an upload fails.
- Clarify the disabled Recall reference tooltip, local-runtime reconnect labels in Settings Authentication, handoff mode hints for providers without a resumable session, and keyboard focus on the Ollama status details.
- Package installation and native modules support Node.js 24 and 26 without compiling during install.
- Make the Recall "summarize on tab close" checkbox work: closing a workflow tab with a saved session starts the usual Recall summary with a toast and an OPEN RECALL link. Incognito tabs and tabs with no session do nothing, and closing is never delayed.

## v0.1.2 - 2026-11-02

### Added

- Add a utility agent: choose one provider and model for short side jobs in Settings > Agents and clusters (or on the last Welcome screen). It is never chosen for you, TEST checks it, and USE UTILITY AGENT fills it into the Smart AUTO-PICKUP evaluator, Research, Cookbook recommendation, document edit and handoff summarizer choices without changing saved ones. BRIEF, CATCH ME UP and TIDY need a utility agent.
- Add BRIEF on each member card and in the composer toolbar, and BRIEF CLUSTER above the member cards: a short synopsis from the utility agent using facts Arco can see (turn state, current step with the same elapsed time and long-running mark as the working indicator, Queued or Delivered for the last operator message from the same state the transcript shows, recent events, pending question, peer mail, board task, uncommitted files), with the facts listed. It sends nothing to any worker.
- Add CATCH ME UP summaries of workflow and cluster activity since the last visit, written by the utility agent. For a cluster, a member that is not loaded or is Incognito is skipped with a note that its activity is not available, instead of failing the whole request.
- Add TIDY in workflow and Chat composers: the utility agent proposes a clearer draft, with refinements, revision history and undo. ACCEPT only replaces the composer text; TIDY never sends. KEEP ORIGINAL and Escape leave the draft unchanged.
- Add an always-present version box in the top bar, right of the power button: it shows the running version, turns into an accent box with an up arrow and the new version when an update is available (and stays that way after the notice is dismissed), opens the update dialog on click, and shows UPDATING while an update runs.
- Add per-user application shortcuts and `arco open` for a dedicated app window.

### Contributors

- Allow local tree-only privacy audit patterns without applying them to published history.

## v0.1.1 - 2026-11-02

### Added

- Document a complete package uninstall path (service removal, npm uninstall, optional permanent data and checkpoint cleanup) in Operations, with a README link and in-app manual entry.
- Show mid-turn message delivery and the current timed working step in workflows and cluster cards.

### Changed

- Cluster coordination treats silence as approval of a stated next step and asks continuing reports to name that step.
- Peer send results and mailbox inspection show recipient activity, current task and latest reply to the sender.
- Director status-only peer messages ask for confirmation before delivery; reports and actionable messages continue normally.
- New homes enable detected provider sign-ins and local runtimes; Strata and DeepSeek through Xolotl start off. Existing provider choices remain intact.
- The usage dropdowns on the provider dots are minimal: the provider name, then the usage bars with percent and reset time (Claude Session and Weekly, Codex its usage lines, Cursor what its source provides), with one small refresh button. Sign-in and account detail stays in Connections and Settings. "Allowance" wording is now "usage limits".

### Fixed

- Project locations that are Git repositories now show the repository and its child folders; workflow names use the selected project display name.
- Windows: the background service no longer leaves a console window open on the desktop. The task now starts Node through a hidden script host launcher, raw output is kept in log files under the Arco home, `arco service logs` shows them, and `arco update` and UPDATE AND RESTART move an older install to the new task definition. Stopping or restarting the Windows service now also ends the Node process, so the port is freed.
- Claude: Welcome and Connections now report Claude as connected only when the selected transport can be used. With Native (the default) selected and no Native credentials, Claude reads "Native: sign-in needed" with SIGN IN FOR NATIVE in place and "Use Claude CLI instead" when the CLI is signed in, and Continue waits for a usable sign-in.
- Settings > Providers and models groups the Claude sign-ins together (Native first, then CLI) ahead of the other accounts and local endpoints, and the link from Connections lands on that group and highlights it.
- Repeated ADD FRESH batches with the same name continue numbering after existing cluster members.
- Fresh service installation on Windows and macOS no longer prints the expected missing-service probe as an error.
- llama.cpp: `llama-server` is now found on PATH on every platform (`llama-server.exe` on Windows) instead of a fixed Linux path, `ARCO_LLAMACPP_BIN` still overrides it, and the not-found message says where to look.

## v0.1.0 - 2026-11-01

### Added

- A local software workbench with project-aware agent conversations, saved and Incognito chats, terminals, files, Git, Preview, Review, Compare, Research, Handoff, Spawn, clusters, plans, Recall, Knowledge, Genesis, Cookbook and Media studio.
- An npm package (`npm install -g arco-workbench`, then `arco setup`) with the `arco` command and per-user background services on Linux, macOS and Windows, plus Docker with a persistent Arco home and explicitly mounted project folders. Public documentation leads with that package install and service; Docker is secondary; source builds are documented for contributors. The package supports setup, foreground start, service management, updates, diagnostics and local voice setup. Source checkouts retain `npm start` and `npm run dev`.
- Skippable Welcome setup (optional operator name, project locations, Connections), Project Home with open work, locations, pins, bookmarks, archive, missing-folder recovery and one-click resume, and Settings organized by task with a control-location map.
- Provider integrations for Claude, Codex, Cursor, Ollama, LM Studio and llama.cpp. Optional Strata and DeepSeek through separately installed external services that Arco does not distribute. New homes default to Claude Native and Codex app-server where those transports apply.
- Clusters with size-ordered templates, at most one director on new work, work-size hints for repeated roles, ROWS member cards by default, local runtime capacity for Ollama and llama.cpp, and connected-only creator launch. AUTO-PICKUP modes: Off (default), Rule-based (the recommended automatic mode), Smart Observe-only and Smart Automatic (advanced evaluator options with durable limits and session expiry).
- Waiting Codex and Claude Native questions surface as a named toast, cluster card highlight and tab mark until settled.
- Optional native voice setup (`arco voice setup` or `npm run voice:setup` in a checkout) with guided microphone testing, Computer voice operator and download notices; voice requires a native install.
- Optional GitHub release notices: in-app toast (**OPEN RELEASE** / **DISMISS**), Settings > Advanced with **CHECK NOW** and opt-out. `npm run arco:update` selects the newest stable release by default; `--ref` and `--main` select a tag or commit with confirmation. It handles Windows checkout path aliases, refuses local changes and rolls back on failure. Packaged installs use `arco update` with rollback; their services offer **UPDATE AND RESTART** on all three platforms. Linux source services also offer **UPDATE AND RESTART**.
- In-app manual and contextual help for reachable controls, public reference documentation, contributor and extending guides, third-party notices and GPL-3.0-only licensing.
- Numbered releases with this changelog and a local release command that prepares commits and tags without pushing.

### Changed

- New homes use Phosphor Electric Blue and Victor Mono at 100% interface scale; a saved theme or font pack is left alone. Interface text size is adjustable from 90% to 150%.
- Project `.arco/` state is ignored by Git by default; customized ignore files are preserved.

The [long-form release notes](docs/releases/v0.1.0.md) describe installation,
provider boundaries, download sources, and platform acceptance status.
