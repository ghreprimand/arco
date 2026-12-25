import type { Section } from '../../components/UserManual/manualTypes';
import { Code, Note, Kbd, Table } from '../../components/UserManual/components';

export const workspace: Section[] = [
  {
    id: 'header',
    group: 'The workspace',
    title: 'The top header',
    body: (
      <>
        <p>
          The header is the persistent chrome at the top of every screen. Left
          to right (the controls wrap onto more rows when space runs short):
        </p>
        <ul>
          <li>
            <strong>ARCO</strong> - the wordmark. On Home it is hidden in the
            header while Home shows a greeting; elsewhere it is
            decoration. When a hub is configured, a{' '}
            <strong>hub-link chip</strong> sits beside it.
          </li>
          <li>
            <strong>Layout switch</strong> - beside the wordmark. It shows the
            current layout (for example <Code>AUTO: COMPACT</Code>) and each click
            moves to the next choice: Automatic, Standard, Compact, Narrow. See
            Window size and layout.
          </li>
          <li>
            <strong>Provider throttling</strong> - appears only when a provider
            is throttled. Open it for affected providers and known reset times.
            Clear forgets a remembered limit and restores future eligibility;
            it does not re-arm a stopped goal run. If the limit still applies,
            the next turn shows it again. Recheck usage refreshes Codex or Claude
            allowance without a model turn. When usage shows headroom it clears
            the notice; the meter cannot verify the account or model that was
            limited, so the next turn shows the limit again if it still applies.
            Exhausted or unavailable usage leaves the notice. Known reset times clear
            automatically, with a two-second browser clock grace period. The
            warning stays visible in focus mode.
          </li>
          <li>
            <strong>Providers panel</strong> - click <Code>VERSIONS</Code> beside the
            provider dots, including in focus mode. Settings &gt; CLI VERSIONS
            offers the same panel. Escape closes it and returns focus to the
            button. Opening it closes dot hover cards; they stay closed while
            the panel is open. It folds the per-provider version
            chips (Claude / Codex, plus Ollama when the daemon is reachable, a
            llama.cpp build chip, a Cursor chip, and XOLOTL / STRATA when
            installed or enabled) into one grid, and also holds links to
            the provider usage pages, <Code>FREE VRAM</Code> (shown only while a
            local runtime such as Ollama, llama.cpp, LM Studio, Strata or Xolotl
            is enabled and connected) and <Code>CONNECTIONS</Code>. Each chip compares against the upstream latest - npm registry
            for the Claude and Codex CLIs, GitHub Releases for Ollama and
            Strata, refreshed every 4 hours. When the installed version is older
            than the upstream latest, the chip turns warning-color and the
            tooltip reads <Code>outdated: vX → vY</Code>.
            <br />
            Clicking a Claude / Codex chip runs the upstream installer (
            <Code>claude update</Code> or a resolved npm package version) and
            flashes back as <Code>v... (latest)</Code> or <Code>→ vNEW</Code>.
            If an npm platform binary is not yet published, an older installable
            version can be retained/selected with a <Code>v... (!)</Code>{' '}
            notice. See Provider updates for broken-versus-missing status and
            recovery. Clicking Ollama, Strata or Xolotl opens an in-app releases
            modal; Arco does not auto-update those runtimes.
            <br />
            Chips are hidden for providers disabled in Settings or for CLIs that
            are not installed. The llama.cpp chip retains its build and commit,
            even when its model server is stopped. Any update comparison uses build
            numbers, not semantic versions; missing build metadata is not guessed.
          </li>
          <li>
            <strong>Live-status dots</strong> - remote letters are <Code>A</Code> Claude,{' '}
            <Code>C</Code> Codex, <Code>X</Code> Cursor and <Code>G</Code> Antigravity CLI (Gemini). One <Code>LOCAL</Code> dot
            groups enabled Ollama, llama.cpp, Strata and Xolotl; LM Studio is excluded. Strata and Xolotl appear only with an installed-version signal, and llama.cpp requires its binary. Ollama retains unload times and daemon-start guidance.
            Hover, focus or tap lists each state. A confirmed fault is red; otherwise
            any loaded model is green, unknown status is neutral, and idle or stopped
            programs use a hollow dot. Deliberately stopped managed services and idle
            llama.cpp say "stopped - starts on demand". Catalog names alone never mean
            a model is loaded. Escape or an outside click closes the card. VERSIONS
            suppresses hover cards and provides the same LOCAL STATUS list, including
            in focus mode. These status reads never load models or control services.
          </li>
          <li>
            <strong>Remote letters that need attention</strong> - an enabled remote
            provider keeps its letter when it is not ready; a disabled one has none.
            The dot is amber for sign-in needed or rejected, red for a missing or
            broken CLI, and hollow grey while the status is unknown. Hover or focus
            says what it needs. Click or tap such a letter to open its Connections
            entry. A ready letter keeps its usage card and link.
          </li>
          <li>
            <strong>KNOWLEDGE dropdown</strong> - RECALL (search past
            conversations), PLANS (every plan across projects) and ARTIFACTS
            (the standalone chromeless file-explorer window: agent
            artifacts, changed files, plans, storage, tree).
          </li>
          <li>
            <strong>TOOLS dropdown</strong> - TERMINAL (a PTY in the active
            workflow root; disabled until a workflow is open),{' '}
            <strong>◆ GITHUB</strong> (toggles the GitHub browser: repos, PRs,
            issues, Actions, clone) and MEDIA (image/audio/video studio).
          </li>
          <li>
            <strong>VOICE</strong> - one control: the left part turns the
            microphone on or off (or opens voice setup when speech models are not
            installed); the arrow opens VOICE CONVERSATION AND MEMORY, VOICE
            CONTROLS and, when needed, SET UP VOICE.
          </li>
          <li>
            <strong>Connection light</strong> - a small light: green = WS
            connected and all persisted workflows have replayed, amber{' '}
            <Code>SYNCING…</Code> = WS up but some workflow is still catching up,
            red <Code>OFFLINE</Code> = WS down (the label, <Code>RECONNECT</Code>{' '}
            and <Code>RESTART</Code> appear only then).
          </li>
          <li>
            <strong>Notification bell</strong> - durable workbench-notice
            history with per-category mute. Stays visible in focus mode.
          </li>
          <li>
            <strong>◳ FOCUS</strong> - hides the right panel + secondary header
            chrome for a full-width chat (reversible; persists).
          </li>
          <li>
            <strong>HELP</strong> - POINT AT THINGS (contextual help mode),
            USER MANUAL (this manual) and KEYBOARD SHORTCUTS.
          </li>
          <li>
            <strong>⚙ SETTINGS</strong> - opens the settings modal. The version
            box follows it.
          </li>
          <li>
            <strong>⏻</strong> - opens the System modal: Actions (restart / quit
            Arco), Diagnostics (read-only health + exposure-posture checks),
            Models (Ollama / llama.cpp / model-files readout), and Services
            (machine-wide local web/dev service browser).             In the mobile view, System opens on Diagnostics and RESTART and QUIT ask for confirmation at the end of the page.
          </li>
        </ul>
        <p>
          Dialogs open at sizes suited to their content. Drag the bottom-right
          corner grip or focus it and use arrow keys to resize. Maximize fills the window; Restore
          returns to the previous size. Arco remembers the size for that kind
          of dialog in this browser. Resizable dialogs reserve a right-side gutter so footer actions stay clear of the grip. Reset size or Home on the grip restores the default.
        </p>
        <p>
          Rendered Markdown and plain text open at their reading width plus
          padding, with most of the window height. RAW, code, overflowing tables
          and media keep the larger viewer size. Saved sizes take priority;
          Reset size returns to the current view's default. File and folder
          pickers keep their larger share of the window.
        </p>
      </>
    ),
  },
  {
    id: 'tab-bar',
    group: 'The workspace',
    title: 'The tab bar',
    body: (
      <>
        <p>
          The tab bar holds one tab per open workflow and keeps that set on the
          server so every client sees the same tabs.
        </p>
        <p>
          One tab per workflow (Agent or Chat). Each tab shows the workflow
          name and a status dot: Working while a turn runs, Needs you while a
          worker waits for an answer or an idle member has mail, and New reply
          when a turn finished while you were elsewhere. A Needs you dot pulses
          while work is still running in the tab.
        </p>
        <p>
          Idle has no dot. Hover
          over the tab for its status. New reply clears when you open the
          tab; cluster tabs combine their members. Home Continue cards show the
          status in words.
        </p>
        <p>
          On Codex tabs bound to a named account profile, a
          short account badge also appears. Click a tab to focus it; drag tabs to
          reorder them.
        </p>
        <p>
          Use the mouse wheel over the row to scroll sideways,
          or swipe horizontally on a touch screen or trackpad. Previous tabs
          and Next tabs buttons appear at edges with more tabs. Opening a tab
          brings it into view; keyboard focus also keeps its control visible.
        </p>
        <p>
          Click the <Code>×</Code> on a tab to close it: Arco asks for
          confirmation first, and the prompt calls out an in-progress turn (it
          will be cancelled) or an unsaved Incognito chat (it will be lost).{' '}A
          saved workflow stays on disk when the tab closes. Reopen it through
          RESUME (project sessions) or PAST CHATS (saved chats).
        </p>
        <p>
          The trailing <Code>+ NEW</Code> button opens the workflow creator (same as{' '}
          <Kbd>Ctrl/Cmd+K</Kbd>).
        </p>
        <p>
          A second tab kind, the <strong>cluster</strong> tab, holds several
          member workflows pinned to one folder and shows the member count in
          brackets. Clusters are created from <Code>+ NEW</Code> in CLUSTER mode,
          or by right-clicking a regular tab (CREATE WITH EXISTING / CREATE WITH
          FRESH).
        </p>
        <p>
          The cluster tab opens the cluster view, with the members in its
          left pane; its <Code>×</Code> tears the cluster down (see The cluster
          tab). See the Clusters group for details.
        </p>
        <h4 className="manual-sub">Tabs follow the server, not the browser</h4>
        <p>
          The set of
          open tabs lives on the Arco server, so every computer and browser
          pointed at it (the host itself, a laptop on the same private network, ...)
          shows the same tabs, transcripts, and CONFIG settings.
        </p>
        <p>
          Opening or
          closing a tab anywhere does the same everywhere, live; tab order is
          shared too. Which tab is <em>focused</em> stays per-browser, and
          Incognito chats stay in the browser that opened them (they are never
          stored on the server).
        </p>
        <p>
          Tabs that a browser kept locally from an older version are merged in
          the first time it connects.
        </p>
        <Note kind="warn">
          Within one browser Arco still refuses a second window against the same
          server - it gets the <em>Duplicate Tab</em> overlay. Different
          browsers or computers are fine and mirror each other.
        </Note>
      </>
    ),
  },
  {
    id: 'home',
    group: 'The workspace',
    title: 'Home and projects',
    body: (
      <>
        <p>
          Home greets the operator by the name entered in Welcome and shows provider,
          running work, waiting questions and version status. The start tiles open
          chat, session and cluster creators; More ways to start offers Genesis.
        </p>
        <h4 className="manual-sub">Continue and projects</h4>
        <p>
          Getting started tracks provider connection, a project folder and a first conversation (any chat, session or cluster), and HIDE keeps it hidden on this browser. If browser storage is unavailable, HIDE applies until this view reloads.
          Continue lists open work with waiting questions first and current steps for
          running work. Resume returns to a tab; Show all expands the two-row list.
        </p>
        <p>
          The project grid lists available location folders and bookmarks alphabetically. Recently used lists existing folders separately by activity. Pinned shows pinned folders. Temporary folders are excluded.
          It shows two rows; Show all opens the rest, and a search lists every match.
        </p>
        <p>
          Filter by location or search by name or path (press <Kbd>/</Kbd>).
          New session opens a creator with the folder prefilled. The project menu
          offers New cluster, Saved sessions, Pin and Manage. A display name appears below the folder name.
        </p>
        <h4 className="manual-sub">Locations and terminal sessions</h4>
        <p>
          Add a location or open another folder from Home. Relocation changes the reference without
          moving files; removing a bookmark does not delete files or sessions.
          When local Claude Code or Codex history matches a project, the project menu
          offers Continue a session from the terminal.
        </p>
        <p>
          The session creator offers it too. OPEN starts the matching provider
          session; close the terminal first to avoid concurrent writes. Claude uses
          the connected CLI; Codex uses the terminal account. Discovery reads history
          in place; Docker needs the provider history folders mounted.
        </p>
        <p>
          Use <Code>Settings &gt; Projects</Code> to manage registered, scanned,
          and recent folders, choose the{' '}
          <strong>Default browsing location</strong> (where folder navigation
          starts), and configure project trust. Home is for resuming work and
          starting from a project card. The full category and control map is in{' '}
          <Code>docs/SETTINGS.md</Code>.
        </p>
        <Note kind="tip">
          Settings &gt; Projects &gt; Bookmarked folders can relocate a missing folder reference. Saved work stays associated with the project
          record; choose the folder&apos;s new location to resume from it.
        </Note>
      </>
    ),
  },
  {
    id: 'chat-panel',
    group: 'The workspace',
    title: 'The chat panel',
    body: (
      <>
  <p>Selecting a HISTORY message expands PRIOR SESSIONS when needed, then scrolls to and highlights the requested message.</p>
  <p>Claude Native questions offer complete answer options, including literal pipes and backslashes. Choose an option or type an answer to resume the waiting agent.</p>
<p>Application JSON remains visible even when it uses workers, stateMutations or qualityVerdicts keys. Valid legacy internal envelopes and arco-artifact fences use compact summaries. Windows drive and UNC filenames work as file references.</p>
        <p>
          After a file-changing turn, a changed-files line opens that turn's
          captured checkpoint diff. UNDO THIS TURN uses the existing restore
          confirmation and safety snapshot; restoring also reverts later work
          in that folder. After it runs the line reads Undone and
          UNDO THIS TURN stays disabled. Arco's state folder and provider account and conversation state in the home folder are excluded. An older checkpoint containing that state cannot be restored.
        </p>
        <h4 className="manual-sub">Chat controls</h4>
        <p>
          When another managed writer overlapped, the line
          names that fact and offers VIEW DIFF only. External writers are not
          detected, and Git-ignored files are outside the checkpoint. Slow or
          failed captures produce no line; isolated scratch members do not use
          project checkpoint actions.
        </p>
        <p>
          The chat panel is the transcript for the focused workflow. It takes
          the left two-thirds of the screen. It renders the conversation
          tail-first: on first open, the last 200 entries are shown, with an{' '}
          <Code>↑ LOAD EARLIER MESSAGES</Code> pill at the top to page further
          back. Scroll position is preserved when paging.
        </p>
        <p>
          <strong>Message types:</strong>
        </p>
        <ul>
          <li>
            <strong>You</strong> - the operator&apos;s prompts. Long messages
            collapse to a preview with an expand toggle.
          </li>
          <li>
            <strong>Agent</strong> - the primary&apos;s reply. Streams
            token-by-token while the turn is in flight.
            Outside Cursor, an existing tool call completing or failing does not
            split a reply mid-sentence. New tool calls, Cursor reasoning, Cursor tool updates and operator
            steering still separate reply segments, including after reload or replay.
          </li>
          <li>
            <strong>Thinking</strong> - collapsible reasoning block from Claude
            / Codex / Ollama (when the model exposes it).
          </li>
          <li>
            <strong>Tool-call pills</strong> - inline rows between assistant
            bubbles for Bash / Read / Grep / WebFetch / etc. Click to expand the
            JSON input. Click a file path inside to open the viewer modal.
            (Claude tabs, Native and CLI; on other providers tool calls show in ACTIVITY.)
          </li>
          <li>
            <strong>Inline artifacts</strong> - fenced{' '}
            <Code>```arco-artifact</Code> blocks the agent emits. Render as
            click-to-expand pills.
          </li>
          <li>
            <strong>HANDOFF SEED / SPAWN SEED</strong> - the first user message
            in a rotated session. Collapsed to a one-line pill so a 300-line
            user bubble is not shown. Click to expand.
          </li>
          <li>
            <strong>System notices</strong> - out-of-band warnings (rate-limits,
            retries, concurrent-writer warnings, calibration completion,
            threshold crossings).
          </li>
        </ul>
        <Note kind="tip">
          Links the agent emits open in a new browser tab - clicking a URL never
          navigates the whole Arco app away.
        </Note>
      </>
    ),
  },
  {
    id: 'composer',
    group: 'The workspace',
    title: 'The composer (terminal input)',
    body: (
      <>
  <p>Open PENDING to inspect queued messages. PREVIEW shows one message; automatic mailbox reminders start folded. Use + to read the full text; BACK TO LIST returns. EDIT is available beside CANCEL in both views. It removes the message from the queue before restoring its text, kind, attachments and selected skills to that tab&apos;s message box.</p>
  <p>Existing draft text is kept, with the pending text appended after a blank line. Selected skills merge with the tab&apos;s existing choices without duplicates and stay with that tab across navigation. Resending applies each skill once. If the message was delivered first, Arco says Already sent, nothing to edit and leaves the draft unchanged. Editing requires a connection.</p>
  <p>While busy, SEND or Enter keeps the restored kind. Alt+Enter chooses follow-up; INTERRUPT &amp; SEND or Ctrl/Cmd+Enter chooses interrupt where available. If the worker is idle, the message starts an ordinary turn. Sending or clearing the draft clears the EDITING marker.</p>

  <p>Attachment uploads require the upload folder to be a real folder, not a link. Pasted images show a thumbnail with Uploading status. SEND waits for the remaining uploads. Remove a pending attachment to leave it out of the draft.</p>
      <p>While Genesis moves conversation storage, new messages are refused before acknowledgement. Wait for the active folder to be ready, then resend. STOP does not interrupt this storage move.</p>
  <p>Follow-ups are associated with the turn that actually receives them. Inputs dispatched together stay together in restored context and reviews. Steering retains its delivery position; a late acknowledgement does not move it into a newer turn.</p>
        <p>
          The composer is the prompt box at the bottom of the chat panel. It has
          two modes. A status line groups the north star, pending messages,
          compaction continuation and selected skills. Hover a chip for details;
          select PENDING to inspect or cancel messages.
        </p>
        <ul>
          <li>
            <strong>Idle</strong> - when the agent is waiting. <Kbd>Enter</Kbd>{' '}
            sends. <Kbd>Shift+Enter</Kbd> inserts a newline. <Kbd>Ctrl+K</Kbd>{' '}
            deletes from the cursor to the end of the line (readline-style, no
            clipboard).
          </li>
          <li>
            <strong>Queue (busy turn)</strong> - when a turn is in flight, the
            composer routes to a structured queue with two intents:{' '}
            <Kbd>Enter</Kbd> queues as <strong>steer</strong> (&quot;do this now
            / change direction&quot;) and <Kbd>Alt+Enter</Kbd> queues as{' '}
            <strong>follow-up</strong> (&quot;after the current task
            lands&quot;). Steer is delivered mid-turn on Claude Native, Codex
            app-server, Ollama, llama.cpp, and LM Studio; other transports drain
            queued messages after the current turn settles. The PENDING chip opens their details and cancellation controls. <Kbd>Alt+↑</Kbd>{' '}
            recalls the most recent queued message into the editor. For Claude
            and Codex, <Code>SEND</Code> keeps the ordinary Enter behavior;{' '}
            <Kbd>Ctrl/Cmd+Enter</Kbd> or the adjacent{' '}
            <Code>INTERRUPT &amp; SEND</Code> interrupts the turn and sends the
            draft next in the same conversation, preserving queued messages and
            completed changes. <Kbd>Esc</Kbd> cancels the in-flight turn (drops
            the queue too; <Kbd>Shift+Esc</Kbd> skips the confirm). The PENDING list shows each message as Queued until delivery is confirmed, then Delivered until the next agent text or turn end. A provider without a delivery signal stays Queued until turn end. The conversation header shows the current step and elapsed time while a turn runs. Each step stays visible briefly; steps over 60 seconds are marked long-running. Hover over a shortened step to read it in full. Cluster member cards keep the last settled reply or tool step and do not show reasoning fragments.
          </li>
          <li>Claude Native holds a steer while server tools still await results.
            One conversation line, such as <Code>Message held until web search finishes.</Code>,
            explains the wait. The message stays Queued until the next safe
            boundary, or runs as the next turn if the current turn finishes
            first. Search results and reasoning from the current work remain intact.</li>
        </ul>
        <p>
          If Codex finishes a reply while a shell command is still running, the tab stays WORKING and names the command. When it ends, Arco continues Codex with its result, without AUTO-PICKUP. Chat shows one short count; ACTIVITY shows each command, elapsed time and known exit code. Output is shortened.
        </p>
        <p>The wait lasts at most 30 minutes per turn. STOP ends it and leaves the command running. A message you send ends the wait. Servers and watchers are not waited on; ACTIVITY records their exit.
        </p>
        <h4 className="manual-sub">Slash commands &amp; references</h4>
        <p><Code>/prompt name args</Code> expands a saved template. Inserted argument text remains literal; <Code>$$1</Code> in the template produces literal <Code>$1</Code>.</p>
        <p>
          <Code>/goal &lt;objective&gt;</Code> sets the tab&apos;s north star (
          <Code>/goal</Code> shows it, <Code>/goal clear</Code> removes it) and{' '}
          <Code>/goal run N</Code> / <Code>/goal run stop</Code> arm or stop a
          goal run - none of these sends a turn. On Antigravity CLI they report
          that NORTH STAR and GOAL RUN are unavailable.
        </p>
        <p>
          On Cursor,{' '}
          <Code>/compress</Code> runs Cursor&apos;s native compaction. Claude
          Code terminal-only commands (<Code>/login</Code>,{' '}
          <Code>/clear</Code>, <Code>/model</Code>, ...) are intercepted with a
          hint instead of wasting a turn.
        </p>
        <p>
          Context references such as{' '}
          <Code>@file:src/x.ts</Code>, <Code>@diff</Code>, <Code>@staged</Code>{' '}
          and <Code>@git:N</Code> expand into the prompt. File references refuse
          special files and cap text at 64 KiB. Supported documents and notebook
          cells become text; supported media uses the attachment path.
        </p>
        <p>
          SVG references include source text. Image-capable models also receive a
          fitted preview when rendering succeeds, while text-only models receive
          an image-omission note. Unsupported binaries produce a note. Text and
          media share the aggregate reference budget.
        </p>
        <p>
          <strong>Attachments:</strong> drop files anywhere on the window, paste
          an image or file from the clipboard, or click <Code>+ FILE</Code>.
          Arco fits images and sends them visually when the model reports vision support. SVG attachments include source text; image-capable models also receive a fitted preview when rendering succeeds, while text-only models receive an image-omission note.
        </p>
        <p>
          On the mobile view, open <Code>+</Code> for the message tools, then <Code>+ FILE</Code> or <Code>UPLOAD FROM PHONE</Code>, to choose files or photos on this device. On the workbench, open <Code>UPLOAD FROM PHONE</Code> beside <Code>+ FILE</Code> and scan the code on the same private network. The files appear in the original draft, even after switching tabs. Press Send to submit them.
        </p>
        <p>
          The window lists private IPv4 origins as <Code>http://&lt;ipv4&gt;:&lt;port&gt;</Code> from the listener (home LAN and Tailscale when present). It never lists MagicDNS names or the desktop page hostname. When several appear, choose one. Scan the full QR; the origin under the code is only the address and port.
        </p>
        <p>
          When Arco listens on this computer only (the default), opening the code starts a temporary listener that serves the phone upload page alone and closes about a minute after no code is open and no upload is in progress.
        </p>
        <p>
          The phone must open the code&apos;s address directly; a path through Tailscale Serve or another reverse proxy is refused. The phone page uses the Arco theme that was active when the code was opened.
        </p>
        <p>
          Each address is marked <Code>UNVERIFIED</Code> until a file arrives through it, then <Code>VERIFIED BY UPLOAD</Code> with the time it last worked, each on its own line. Arco remembers this for each address and port, also after a restart.
        </p>
        <p>
          Arco cannot tell from this computer whether the phone can reach an address, and settings can change after it has worked. <Code>More info</Code>, shown once in the window, explains this and lists what to check. If one address does not open on the phone and another is offered, close the window, open it again and choose the other address, for example the Tailscale IPv4 origin.
        </p>
        <p>
          Same Wi-Fi: pick the LAN origin if offered, scan the QR, and avoid guest Wi-Fi that blocks connections between devices. Same Tailscale network: pick the Tailscale <Code>http://100.x...</Code> origin (not a MagicDNS name), keep both devices in the same tailnet, scan the QR, and do not put the upload URL behind Serve.
        </p>
        <p>
          Full workbench access on a private network or via Serve is a separate bind; it is not the QR upload listener. Worked steps live under Operations - Upload from phone.
        </p>
        <p>
          The code closes after five minutes or when Close is pressed. It accepts up to 10 files, 20 MiB each and 100 MiB total. Unsent phone files are removed after 30 minutes. Anyone who obtains the code on the private network can put files in that draft until it closes.
        </p>
        <p>
          PDFs, office documents and notebooks are decoded before sending, including
          Chat tabs without file tools. Other binaries return a file note.
        </p>
        <p>Use{' '}
          <Code>Read</Code> or the read-only <Code>read_file</Code> tool with{' '}
          <Code>pages</Code> to select document pages, sheets, slides or cells.

        </p>
        <p>
          <strong>The worker header</strong> shows the context fill estimate and cumulative output. The footer below the composer shows other live state:
        </p>
        <ul>
          <li>The current model and effort. Live-editable from the CONFIG tab.</li>
          <li>
            A <Code>FOLD</Code> button (Claude Native) - deterministically trims
            older history into a digest and keeps a verbatim recent tail in the
            same session, instantly with no model round. Cheaper than Compact
            (no summarization call) and Handoff (no fresh worker); the raw
            transcript stays available in the workflow history.
          </li>
          <li>
            An <Code>S-FOLD</Code> button (Claude Native Agent tabs) - one
            Anthropic on-demand compaction call replaces older turns with a
            signed server summary and keeps the last two turns verbatim,
            thinking included. The call&apos;s token spend shows in the notice;
            if the API refuses it, the deterministic Fold runs instead. Undo via
            HISTORY rewind.
          </li>
          <li>
            A <Code>COMPACT</Code> button - summarizes the conversation in place
            and continues with a smaller prompt; same idea as Claude Code&apos;s{' '}
            <Code>/compact</Code>. (Claude Native, Codex app-server and
            Ollama and Gemini.) An Ollama Agent tab compacts when clicked or at
            the end of the active turn. Check the conversation for the result.
          </li>
          <li>
            A tool-<Code>POSTURE</Code> button - cycles full / coding / review /
            chat to scope which tools are exposed for the next turn
            (session-local, reverts to full on reload), cutting tool-definition
            tokens.
          </li>
          <li>
            A <Code>PLAN</Code> button - opens the Plan composer (see Plans).
          </li>
        </ul>
        <h4 className="manual-sub">Untrusted-project banner</h4>
        <p>
          When a workflow opens on a
          repo Arco has not seen, any project <Code>CLAUDE.md</Code>, project
          skills, and <Code>.arco/settings.json</Code> are suppressed from the
          turn - the cloned-repo prompt-injection vector.
        </p>
        <p>
          An{' '}
          <Code>⚠ UNTRUSTED PROJECT</Code> banner appears above the composer
          listing what was held back; clicking <strong>TRUST</strong> records
          the repo in <Code>~/.arco/trust.json</Code> and folds those resources
          into future turns. It is operator-prompt only (no auto-grant) and
          reversible: change it per tab in CONFIG → PROJECT TRUST (TRUSTED /
          BLOCKED / ASK) or manage every decision in SETTINGS → PROJECT TRUST.
        </p>
      </>
    ),
  },
  {
    id: 'right-panel',
    group: 'The workspace',
    title: 'The right panel',
    body: (
      <>
  <p>Search and Git views use the workflow folder or a selected worktree registered with its repository. Unrelated or unavailable selections show an error; requests never silently switch to the main tree. Windows short parent-folder names work for registered worktrees; replacing the worktree itself with a folder link is refused. Project document actions require a folder known to Arco.</p>
        <p>
          The right panel holds per-workflow tools grouped into four families.
          Each workflow remembers its active tab and starts with FILES.
        </p>
        <h4 className="manual-sub">Panel groups</h4>
        <p>
          Drag the splitter to resize the panel. The splitter position is shared
          across workflows and persists in the browser, once for each layout
          range (see Window size and layout).
        </p>
        <p>
          The tabs are grouped by purpose into four families so the strip stays
          scannable: <strong>WORKSPACE</strong> (Files including Outputs,
          Genesis), <strong>AGENT</strong> (Activity, Review, Research,
          Handoffs, Plan, Bake-off, Tasks), <strong>MEMORY</strong> (Knowledge,
          Ledger, History, Usage - single-worker and chat tabs; cluster tabs show
          History and Usage under MEMORY), and <strong>RUNTIME</strong> (Preview,
          Config, GitHub).
        </p>
        <p>
          On a narrow split the second-level row collapses into
          a grouped <Code>&lt;select&gt;</Code> so every tab stays reachable.
        </p>
        <p>
          ACTIVITY&apos;s BACKGROUND list shows programs the agent started through a shell tool
          and left running, such as a dev server or long build. Jobs remain across turns
          and briefly show completion after exiting. Arco helpers, configured MCP servers
          and provider programs are excluded. Process discovery currently requires Linux.
        </p>
        <Table
          headers={['Tab', 'What it shows']}
          rows={[
            [
              <strong key="f">FILES</strong>,
              <>File explorer for the workflow&apos;s cwd, with <strong>OUTPUTS</strong> (artifacts, generated-file events and scoped exports; hidden in Incognito), LIVE / CHANGES / SOURCE / REMOTE sub-tabs (plus BLAST RADIUS when codebase memory is attached, SANDBOX when on). Click to open in a viewer modal. Honors <Code>.gitignore</Code>.</>,
            ],
            [
              <strong key="gen">GENESIS</strong>,
              <>Idea-to-project ideation: moves a vague idea through Spark → Concept → Case → Build-direction with an advisory readiness readout and an editable staged seed, then SAVE PLAN for an existing-folder draft or CREATE &amp; SCAFFOLD for a new project. Other real-folder tabs offer Creative mode - an alternative direction scaffolded into a sibling folder. See &quot;Genesis&quot; under Workflows &amp; sessions.</>,
            ],
            [
              <strong key="a">ACTIVITY</strong>,
              <>Live stream of tool-use, thinking, and long-running activity, capped at 500 entries and reset each turn. Each row shows its local clock time. Sticky sections above it - ultracode FLEET, LSP DIAGNOSTICS, CHECKPOINTS, TOKEN USAGE, background jobs - survive; diagnostics follow the written document to its requesting workflows, so later writes in another tab do not redirect them; CHECKPOINTS and the per-turn TOKEN USAGE rows collapse behind their headers and scroll in short boxes so the live feed stays visible.</>,
            ],
            [
              <strong key="r">REVIEW</strong>,
              <>Read-only artifacts produced by past Reviews. Each entry shows verdict (PASS / MINOR / BLOCKING) and reviewer model. <Code>↳ SEND TO AGENT</Code> appends the review body to the composer, preserving any unsent draft.</>,
            ],
            [
              <strong key="rs">RESEARCH</strong>,
              <>Cited markdown reports from past RESEARCH runs. Expand a row to read the report; in-flight runs show <Code>searching (n/cap)</Code> + CANCEL, and the DIG DEEPER composer appends a dated addendum.</>,
            ],
            [
              <strong key="h">HANDOFFS</strong>,
              <>The handoff documents written when a session was rotated. Click any to view; they live forever in <Code>.arco/workflows/&lt;wfid&gt;/handoffs/</Code>. An in-flight handoff has a <Code>✕</Code> on its <Code>RUN...</Code> row to cancel it.</>,
            ],
            [
              <strong key="p">PLAN</strong>,
              <>Plans attached to this workflow + other plans available in this cwd. See the Plans section.</>,
            ],
            [
              <strong key="bo">BAKE-OFF</strong>,
              <>Run one implementation prompt through 2-5 provider/model attempts in isolated git worktrees. Compare their tabs and diffs, then explicitly promote one; Arco never picks the winner. Cleanup removes worktrees while preserving branches.</>,
            ],
            [
              <strong key="t">TASKS</strong>,
              <>Claude Native <Code>Task</Code> children. Hidden until this workflow has child tasks; use VIEW IN TAB to open its conversation in the top tab strip.</>,
            ],
            [
              <strong key="kn">KNOWLEDGE</strong>,
              <>Operator-owned project knowledge base under <Code>.arco/knowledge/</Code> - articles written by the operator, quick links, or agent-drafted distills explicitly saved. Always-include articles fold into every turn within a bounded budget. See &quot;The KNOWLEDGE tab&quot; under Power features. (Codebase-memory RAG attach/detach lives in CONFIG.)</>,
            ],
            [
              <strong key="ld">LEDGER</strong>,
              <>MEMORY &gt; LEDGER in a single-worker or chat tab. Project task ledger (TRIAGE / TODO / READY / IN PROGRESS / BLOCKED / REVIEW / DONE / ARCHIVED) with linked plans, reviews, workflows, and URLs. Cwd-scoped, persists across sessions. Cluster work uses AGENT &gt; BOARD instead.</>,
            ],
            [
              <strong key="h2">HISTORY</strong>,
              <>MEMORY &gt; HISTORY (single-worker, chat and cluster tabs; a cluster follows the member in view). Read-only seq-stamped timeline with LABEL THIS, REVIEW FROM HERE, SPAWN FROM HERE, and REWIND CONVERSATION actions, plus a REWINDS filter and fork markers. REWIND CONVERSATION moves the live head back to a past point for Claude Native workers - the current branch is kept and can be returned to, so it is reversible; a two-click confirm guards it and it is blocked while a turn is in flight. For other providers and the Claude CLI the button stays visible, disabled, with the reason beside it.</>,
            ],
            [
              <strong key="us">USAGE</strong>,
              <>MEMORY &gt; USAGE in a single-worker, chat or cluster tab (a cluster tab covers all members). Token usage trends for the project. Failed or invalid usage reads show an error; reopen USAGE to retry. MEASURE STORAGE measures the project's saved state without changing it and lists every byte under one heading, such as conversation logs, artifacts or worktrees. MEASURE ARCO FOLDER does the same for Arco's own folder. MEASURE AGAIN refreshes the cached result; large files and read errors are marked. MEASURE SCRATCH measures the scratch folder of the tab or of a cluster member; EMPTY SCRATCH then removes its unkept files after a confirmation. The project report gives the scratch total for open and for closed conversations, with EMPTY SCRATCH on each conversation that has scratch files. OPEN STORAGE opens ARTIFACTS &gt; STORAGE on this project. The Cursor account card appears only in a project where Cursor ran a turn. From anywhere, ARTIFACTS &gt; STORAGE also offers MEASURE AGAIN.</>,
            ],
            [
              <strong key="pv">PREVIEW</strong>,
              <>Live iframe of the workflow&apos;s dev server. PORT input + BIND/UNBIND. The agent&apos;s <Code>npm run dev</Code> is auto-detected; manual binds always win. See &quot;The PREVIEW tab&quot; for details.</>,
            ],
            [
              <strong key="c">CONFIG</strong>,
              <>The workspace RENAME dialog keeps Tab and Shift+Tab inside its controls, including while SAVE is pending. Closing the dialog returns focus to RENAME. Live-editable model, effort, transport (plus ultracode), Codex context window, sandbox, tool allowlist, output style, north star and goal run (the last three are not offered for Antigravity CLI), project trust, context controls, auto-compaction, auto-handoff after N compactions, auto-fold FOLD AT, and the review-safe-mode HITL gate toggle. Changes take effect on the next turn - no rotation needed for same-provider swaps.</>,
            ],
            [
              <strong key="g">GITHUB</strong>,
              <>The full-screen GitHub browser is launched from the header; this tab is contextual to the workflow when relevant.</>,
            ],
          ]}
        />
      </>
    ),
  },

  {
    id: 'window-layout',
    group: 'The workspace',
    title: 'Window size and layout',
    body: (
      <>
        <p>
          <strong>Layout</strong> (Settings, Appearance) offers Automatic,
          Standard, Compact and Narrow. Automatic picks by window width: Narrow
          under 1200, Compact from 1200, Standard from 1380 (interface pixels:
          browser viewport width divided by the Arco text scale). Fixed choices apply at every width.
          The top-bar layout switch cycles the choices and shows the current layout.
        </p>
        <Table
          headers={['Layout', 'What changes']}
          rows={[
            ['Narrow', 'The member list becomes a rail of initials and the right panel a strip of buttons. Both open over the chat; View in Outputs opens the right panel at Outputs.'],
            ['Compact', 'Member cards are one row with a one-line reply. The member list starts at 250 px, the right panel at 320 px in a cluster and 360 px in a single tab.'],
            ['Standard', 'The original layout, with full member cards and panels.'],
          ]}
        />
        <p>
          Outside Standard, the cluster settings above the right panel fold into
          one summary line with <strong>SETTINGS</strong> to open them, the
          no-plan hint is one line with <strong>MORE</strong>, and the composer
          tools stay on one line: tools that do not fit move into{' '}
          <strong>MORE</strong>. FILE, PLAN and BRIEF always stay.
        </p>
        <p>
          On a phone, open the <strong>/mobile</strong> address (the
          workbench in a phone-sized window links to it). It lists your tabs,
          each with its state, and shows one conversation at a time with
          larger text. The phone's Back closes the top layer.{' '}
          <strong>PANELS</strong> opens files, plan, board, terminal,
          CATCH ME UP, Settings, Recall, Media or System full screen. Colours
          follow the theme; the text size is set per phone.
        </p>
        <p>
          A panel opens as a page: the header names it, and its back arrow,
          the phone&apos;s Back or a member name returns to the conversation.{' '}
          <strong>ALL PANELS</strong> lists every page, with rarely used ones
          under <strong>MORE</strong>. A page&apos;s own actions are under the
          header&apos;s <strong>...</strong>; its main action, such as adding a
          member, is <strong>+</strong>. On the board, blocked
          tasks and tasks to review come first.
        </p>
        <p>
          The plan reads as a checklist: tap a box to tick an item; a finished
          phase folds. Files show one folder at a time. On{' '}
          <strong>MEMBERS</strong>, a member&apos;s row opens its sheet: its
          conversation, its model, effort and web access, and its role,{' '}
          <strong>REPLACE</strong> and <strong>DETACH</strong>. In{' '}
          <strong>HISTORY</strong>, a tapped event opens its actions.
        </p>
        <p>
          Messages have no selection box on a phone. Press and hold a message
          to select it, then tap others to add them.{' '}
          <strong>FORWARD</strong>, <strong>QUOTE</strong> and{' '}
          <strong>COPY</strong> appear under the message box.
        </p>
        <p>
          In the list, a cluster row opens the cluster on its Director, or on
          the member last shown. <strong>MEMBERS</strong> beside it lists the
          cluster's members; choose one to open the cluster on it.
        </p>
        <p>
          Inside a cluster, the row of member names under the title switches
          members: choose a name to see that member's conversation and write
          to it. An open panel or terminal closes when you do. The title only
          names the member shown. With the phone held sideways or the keyboard
          open there is no room for the row; the title then shows a down arrow
          and opens the list of members.
        </p>
        <p>
          Dialogs opened on a phone fill the screen and have no size
          controls.
        </p>
        <p>
          The message box keeps the draft, <strong>+</strong> and{' '}
          <strong>SEND</strong> on one row; <strong>+</strong> opens the
          message tools: files, model, skills, recipient and NUDGE. While the agent works,{' '}
          <strong>STOP</strong> takes the place of <strong>SEND</strong>;
          with a draft typed, <strong>STEER</strong> sends it and{' '}
          <strong>STOP</strong> sits beside it, and the message tools add{' '}
          <strong>QUEUE FOR AFTER</strong>.
        </p>
        <p>
          The text size of the phone view is in Settings under{' '}
          <strong>THIS PHONE</strong>.
          A question or approval waiting on you shows as a bar above the
          message box; <strong>ANSWER</strong> opens it.
        </p>
        <p>
          A dragged splitter is remembered for each layout, so a laptop window
          and a desktop window keep their own widths. Standard keeps the
          original saved width. The choice is kept in this browser and applies
          at once; the command palette has Layout: Automatic, Standard, Compact
          and Narrow.
        </p>
        <p>
          Menus, dropdowns, usage cards and notices stay inside the window in
          every layout and at every interface text size. A menu that would run
          past an edge opens on the other side of its button or moves along
          the edge, keeping a small gap. A menu taller than the room left
          scrolls inside itself. Resizing the window or changing the text size
          places it again.
        </p>
      </>
    ),
  },
  {
    id: 'changes-diff',
    group: 'The workspace',
    title: 'The CHANGES sub-tab - in-app diffs',
    body: (
      <>
        <p>
          CHANGES shows the working-tree diff for the workflow&apos;s cwd so
          agent edits can be inspected without leaving Arco. The{' '}
          <strong>CHANGES</strong> sub-tab under FILES shows everything that has
          changed since the last commit (<Code>git diff</Code> vs{' '}
          <Code>HEAD</Code>).
        </p>
  <p>Filenames containing spaces stay complete, including renamed and conflicted files. A failed, oversized or timed-out Git comparison reports an error; a partial patch is never shown as complete.</p>
        <h4 className="manual-sub">Reading changes</h4>
        <ul>
          <li>
            <strong>Per-file, collapsible.</strong> Each changed file is a
            collapsible block with an add/delete line count. Click the header to
            fold a file away.
          </li>
          <li>
            <strong>UNIFIED / SPLIT toggle.</strong> Unified shows one column
            with <Code>+</Code>/<Code>-</Code> lines; split shows old and new
            side-by-side. Intra-line edits are word-highlighted.
          </li>
          <li>
            <strong>Empty states.</strong> A clean tree shows{' '}
            <em>&quot;No changes since HEAD&quot;</em>; a non-git cwd shows{' '}
            <em>&quot;Not a git working tree&quot;</em> - neither is an error.
          </li>
        </ul>
        <p>
          The same renderer powers the <strong>GIT dialog&apos;s</strong>{' '}
          <Code>EXPAND FILE DIFFS</Code> preview, so the diff can be
          inspected before committing. The same viewer can compare two
          checkpoints and display unified-diff patches.
        </p>
        <Note kind="tip">
          The diff endpoint never mutates anything - it is read-only{' '}
          <Code>git diff</Code> under the hood, and runs against a separate code
          path from the agent&apos;s own git access.
        </Note>
      </>
    ),
  },

  {
    id: 'source-changes',
    group: 'The workspace',
    title: 'The SOURCE sub-tab - file-by-file working-tree changes',
    body: (
      <>
        <p>LIVE shows the index patch against HEAD for STAGED rows, including staged deletions. CHANGING and NEW FILES show the current file. Later unstaged edits do not alter a staged preview.</p>
        <p>
          SOURCE is a Source-Control-style file list of staged, unstaged, and
          untracked changes. The <strong>SOURCE</strong> sub-tab (next to
          CHANGES) groups the working tree&apos;s changed files into{' '}
          <strong>STAGED</strong> (index vs <Code>HEAD</Code>),{' '}
          <strong>CHANGES</strong> (working tree vs index), and{' '}
          <strong>UNTRACKED</strong> (new files git is not tracking yet).{' '}Click
          any file to render just that file&apos;s diff in the same viewer the
          CHANGES tab uses.
        </p>
        <ul>
          <li>
            <strong>Per-file diffs.</strong> A staged entry shows its staged
            diff, an unstaged entry its working-tree diff, and an untracked file
            its full new-file content as an all-added diff.
          </li>
          <li>
            <strong>Graceful degradation.</strong> Binary or oversized files
            show a hint instead of dumping bytes; a clean tree shows{' '}
            <em>&quot;Working tree clean&quot;</em> and a non-git cwd{' '}
            <em>&quot;Not a git working tree&quot;</em>.
          </li>
        </ul>
        <p>
          SOURCE reads Git status and diffs without changing the repository.
        </p>
      </>
    ),
  },

  {
    id: 'remote-compare',
    group: 'The workspace',
    title: 'The REMOTE sub-tab - what will I push / pull',
    body: (
      <>
        <p>
          REMOTE compares the current branch to its upstream so a push or pull
          is not blind. The <strong>REMOTE</strong> sub-tab compares this
          cwd&apos;s current branch against its upstream (<Code>@{'{u}'}</Code>)
          so exactly what a push or pull would move is visible - no blind{' '}
          <Code>git push</Code>.
        </p>
        <h4 className="manual-sub">Remote comparison</h4>
        <p>
          It shows a{' '}
          <strong>↑N to push / ↓M to pull</strong> summary, an expandable commit
          list each direction, and the per-direction diff in the same
          renderer the CHANGES / SOURCE tabs use.
        </p>
        <ul>
          <li>
            <strong>FETCH</strong> runs <Code>git fetch</Code> against the
            upstream&apos;s remote (falling back to <Code>origin</Code>), then
            re-reads the comparison. It updates remote-tracking refs only -{' '}
            <em>never</em> merges, rebases, or moves <Code>HEAD</Code>.
          </li>
          <li>
            <strong>Graceful states.</strong> No upstream configured, a detached{' '}
            <Code>HEAD</Code>, a clean &quot;in sync&quot; tree, and a non-git
            cwd each show a plain explanation rather than an error.
          </li>
        </ul>
        <Note>
          REMOTE is read-only except for the explicit FETCH button. Push and pull
          are separate, explicit buttons in the git actions bar of the SOURCE
          sub-tab; this tab is for <em>seeing</em> the state first.
        </Note>

      </>
    ),
  },

  {
    id: 'editing-a-file',
    group: 'The workspace',
    title: 'Editing a file',
    body: (
      <>
  <p>Choose a conversation link or a local image label to open its destination. A relative link in peer mail uses the sender&apos;s workspace. If that destination is missing, the viewer shows the requested path.</p>
  <p>A link inside inline code opens too, when the code holds only one Markdown link or one web address. A file opens in the viewer and a web address opens in a new browser tab. Code with other text, and fenced code blocks, stay plain.</p>
  <p>A line fragment such as <Code>#L10-L20</Code> at the end of a local <Code>file://</Code> link is ignored, and the whole file opens. A <Code>file://</Code> link that names another host or carries a query is not opened.</p>
  <p>Use an absolute conversation link to preview or download an ordinary file outside the project in an Agent tab, standard cluster member or Chat.
  The viewer opens it read-only. Protected files and unrelated artifacts stay blocked. Isolated members and Research clusters keep their existing file boundaries.</p>
  <p>In an Agent tab or standard cluster conversation, open an absolute link to an artifact or scratch file in a project bound to the tab or a current standard cluster member. This includes files from former members and earlier clusters in that project. The viewer offers a read-only preview and DOWNLOAD FILE. FILES and filename search still use their usual folders.</p>
  <p>The same conversations can open an absolute link to a file a Gemini agent saved in the scratch folder of its Antigravity session (<Code>.gemini/antigravity-cli/brain/&lt;session id&gt;/scratch/</Code>). The preview is read-only and the file is not added to Outputs. Hidden files, logs, credentials, linked files and the rest of the Gemini folder stay closed, as do isolated members, Research clusters, Chat and Incognito.</p>
  <p>Conversation links can open recorded Gemini outputs from the same cluster. If a filename search is incomplete,
  select a listed path to open it or choose SEARCH MORE to look for other matches. Expand Search details to see where Arco looked.
  Use the exact path if the search reaches its limit. Choose DOWNLOAD FILE for formats the viewer cannot display.</p>
  <p>If the file viewer offers REFRESH GEMINI OUTPUTS, choose it to check the recorded Gemini session again and reopen the full link without a model turn.</p>
  <p>In a saved Gemini Chat, open the exact link to a recorded output from that Chat. HTML conversation links open a static preview. Choose SOURCE to read the original HTML and PREVIEW to return.
  The preview can show permitted stylesheets, images, audio and video from the HTML file&apos;s folder or its subfolders.
  Scripts, active links and network requests are blocked. Use DOWNLOAD FILE to keep the original.</p>
  <p>On Windows, file paths with trailing dots or spaces in a component, or alternate data stream separators, are refused. Use ordinary file and folder names. Drive-letter paths and network shares remain supported.</p>
  <p>File previews, downloads and file/image saves verify the opened file and its parent folder before reading or changing content. If validation detects a changed file or parent folder when opening the file, select the file again and retry. These checks are not an operating-system sandbox.</p>
        <p>
          The file viewer doubles as a light editor for quick hand-tweaks that
          do not warrant an agent turn. Open any text file from the{' '}
          <strong>FILES</strong> explorer and it lands <strong>Locked</strong>{' '}
          (read-only) - it cannot be changed by accident.
        </p>
        <ol>
          <li>
            Click <strong>EDIT</strong> (top-right, beside RAW) to make the
            buffer writable in a CodeMirror editor with syntax highlighting and
            a <strong>SAVE</strong> button. An <Code>● UNSAVED</Code> marker
            appears once the buffer diverges from disk.
          </li>
          <li>
            <strong>SAVE</strong> writes the submitted text. If more text was typed while saving, it stays visible and unsaved; otherwise the viewer returns to Locked.{' '}
            <strong>LOCK</strong> discards edits and returns to the formatted
            viewer. Closing the modal with unsaved edits prompts first.
          </li>
        </ol>
        <Note kind="warn">
          Saves stay within the workflow&apos;s project folder. A path outside
          that folder is rejected and nothing is written. The editor lets the
          operator save without starting an agent turn.
        </Note>
      </>
    ),
  },

  {
    id: 'ai-edit',
    group: 'The workspace',
    title: 'AI-collaborative editing',
    body: (
      <>
  <p>ASK AI keeps its proposal attached to the original editor request while the server assigns an id. Unsent or disconnected pending requests show an error; PROPOSE EDIT can be retried when connected.</p>
        <p>
          AI-collaborative editing turns a selection into a scoped, reviewable
          rewrite without a full conversational turn. Inside the editor (after{' '}
          <strong>EDIT</strong>), the AI-edit affordance covers the everyday
          &quot;tighten this paragraph / fix the formatting of this block /
          rewrite this in my voice&quot; loop, without spending a full
          conversational turn or hand-editing.
        </p>
        <ol>
          <li>
            Select a region (or hit <strong>SELECT ALL</strong> for a whole-doc
            edit), then click <strong>✦ ASK AI</strong> (top-right of the
            editor). Type an instruction and pick the agent with the same{' '}
            <strong>RUN AS</strong> picker used by Review / Handoff / Research.
          </li>
          <li>
            <strong>PROPOSE EDIT</strong> dispatches one bounded turn. The agent
            returns a replacement for <em>just the selection</em> - preview it
            as a diff (selection-before vs proposed-after).
          </li>
          <li>
            <strong>ACCEPT</strong> splices the replacement into the editor
            buffer; <strong>REJECT</strong> discards it. Accept one region,
            select the next, repeat.
          </li>
        </ol>
        <Note kind="info">
          The agent <strong>proposes, the operator approves - twice.</strong>{' '}
          The doc-edit agent has <strong>no Write tool</strong> and never
          touches disk: its whole output is the proposed text. Accept changes
          the in-memory buffer only; the existing <strong>SAVE</strong> button
          is the one and only path that writes to disk, through the same
          protected save path as a manual edit. Reject discards the
          proposal; nothing is written until SAVE.
        </Note>
      </>
    ),
  },

  // -------------------------------------------------------------- WORKFLOWS & SESSIONS
];
