import { AUTOMATIC_LAYOUT_DESCRIPTION } from '../../layout/layoutRange';
import { C } from './shared';
import type { HelpEntry } from './shared';

export const headerHelp: Record<string, HelpEntry> = {
  'computer.scripts': {
    title: 'Computer conditional scripts', manualSection: 'computer-tools',
    body: <><p>Describe your conditions and actions in your own words. Computer
      builds a declaration over actual worker state: busy, queues, mail, human
      input, context fullness and compaction. Compose AND/OR/NOT, group/count
      checks, recurrence and ordered steps. Director actions are optional. To discard an unsent voice request, say
      &quot;cancel&quot; alone or &quot;Cancel capture&quot;; that leaves scripts unchanged. An
      unclear &quot;oh cancel&quot; must be clarified before changing a rule.
      Saved token measurements restore after restart without worker prompts;
      compaction invalidates older readings until a fresh measurement.</p>
      <p>The heading separates active and paused counts. Armed scripts show
      their reason and controls; stopped scripts are collapsed History and
      cannot run. Expand a script for targets, counts, expiry and its exact
      declaration; How scripts work contains explanations and input-check usage.
      Add or change
      conditions by voice; updates retain counts and handled mail. Unrelated
      edits preserve expiry; explicitly changing the time limit starts that
      duration from the update, or removes expiry.
      Worker actions run server-side; screen actions need the owning voice
      browser. Unknown facts hold. Structured questions and bounded Luna LOW
      checks of changed replies identify human-input holds; the observer never
      answers. Checks use normal Codex usage, capped at 24 batches/hour. Saved reply
      checks ignore later board/activity payloads; incomplete or oversized
      replies hold with an explanation. Review/resume can retry unknown history.</p>
      <p>Pause/resume/cancel by voice or here; the activity master switch pauses
      scripts too. New scripts have no expiry or action/worker-turn limit
      unless you ask for one. &quot;Allow 100 turns per worker and stop after six
      hours&quot; sets those limits; &quot;Remove the limits from that script&quot; removes
      them in place without resetting counts or resending work. Existing
      numeric limits stay until changed. The panel shows no-limit settings
      and actual counts. Compaction and continuation each count as a worker
      action. Cooldown defaults to 30 seconds and can be changed, including
      zero. Supported 32-worker scripts remain readable after more than 128 action/target combinations. Restart interrupts without replay. Private scripts stay in
      memory and disappear with that private context.</p></>,
  },
  'header.computer': {
    title: 'Voice conversation and memory', manualSection: 'computer-conversation',
    body: <p>In the VOICE menu, VOICE CONVERSATION AND MEMORY opens your voice and text conversation with Computer, including its
      replies, tool calls and usage. Type requests or clarifications with the microphone off;
      Enter sends and Shift+Enter adds a line. STOP REQUEST appears in the panel
      header and voice strip while Computer is processing. Pause or cancel
      standing scripts separately under CONDITIONAL SCRIPTS. The panel keeps your
      project selected. Close it with CLOSE or Escape; VOICE CONTROLS opens
      the microphone controls. Choose the agent and saved/no-history mode here.
      Computer remembers requests within the current context, including
      recipients from recent questions and answers: Relay mail followed
      by &quot;nudge the builder&quot; refers to Relay&apos;s unique builder. Multiple
      matching members within that cluster still require clarification.
      Clearing starts fully fresh, without a summary.</p>,
  },
  'computer.activity': {
    title: 'Computer live activity and agent inbox', manualSection: 'computer-tools',
    body: <><p>Arco emits worker, queue and mailbox facts as they happen.
      Conditions react immediately; no recurring scan or browser refresh
      timer. Recent activity is a bounded metadata ledger, not worker text.
      Saved settings load on chat restoration after reload, without speaking
      or pressing USE AGENT, and work with the mic off. Loading/disconnection
      and errors are explicit; RETRY ACTIVITY reloads a failed read.</p>
      <p>Enable event automations pauses this Computer context&apos;s scripts and mailbox actions
      and optional agent updates; waiting updates are cancelled.
      Completion watches still resolve. Agent updates default OFF. Choose
      matched conditions only or worker completions plus matches to send facts
      to this agent, including Luna. They queue while busy and use read-only
      model turns, capped at 12/hour, 10 events/batch and 50 pending facts.
      Normal provider usage applies. Review delivery/overflow/error state or
      clear queued updates here. Background updates cannot use operator tools.</p>
      <p>Switching agents disables the old feed; the new agent opts in
      separately. Private settings and inbox stay in memory and clear with the
      private context. Restart interrupts queued/in-flight updates, without
      replaying them. Existing saved conditions remain independent of context.</p></>,
  },
  'computer.mail-rules': {
    title: 'Computer conditional mailbox rules', manualSection: 'computer-tools',
    body: <><p>Ask Computer to keep nudging named workers for new mail, then
      nudge a named final recipient once only that member has mail. Exact IDs
      bind the rule. Every other cluster member must be idle with an empty
      mailbox and no queued messages; the final recipient must be idle with
      mail. It is nudged once, you are notified, and the rule stops.</p>
      <p>Two-hour limit, 30-second cooldown, eight nudges per selected worker;
      each nudge starts a normal model turn. Monitoring uses no model calls.
      Unchanged mail does not repeat. Event changes trigger checks; cooldown/expiry
      use one-shot deadlines. The section appears only when legacy records
      or errors exist. Active and paused counts are separate; stopped records
      live in collapsed History and cannot run. Review counts and expiry here; pause/resume or cancel
      here or by voice. Already started turns continue. Worker errors/STOP,
      membership changes, AUTO-PICKUP, mailbox errors and restart stop rules.
      AUTO-PICKUP must be off and is never silently changed. Saved rules
      survive browser closure/context changes; private rules stay in memory
      and disappear with their private context. Notifications and speech use
      the Computer watches mute.</p></>,
  },
  'computer.watches': {
    title: 'Computer completion watches', manualSection: 'computer-tools',
    body: <><p>Ask &quot;Let me know when Builder 1 in Relay finishes&quot; to watch
      exactly that worker, or name the cluster to watch all its currently busy
      members. A one-shot watch waits for current turns and queued messages;
      it does not judge whether a project is complete or send workers prompts.
      The active count and current watches are shown first; stopped watches
      move into collapsed History and cannot run. Expand one for targets and
      dates. Review targets and cancel watches here or by voice.</p>
      <p>Saved watches survive context/model changes and reloads. A server restart
      marks unfinished watches interrupted. Failed or cancelled work is never
      announced as success. No-history watches stay in memory, belong to that
      private Computer context, and disappear on a full clear or leaving it.
      Notices appear in the bell; enabled spoken feedback announces them after
      capture/playback finishes. The Computer watches notification mute also
      suppresses speech.</p></>,
  },
  'voice.sensitivity': {
    title: 'Speech sensitivity', manualSection: 'hands-free-voice',
    body: <p>Higher sensitivity lowers the minimum sound level required to start
      a speech segment. Normal is 3.5‰ RMS; High is 2‰; Very high is 1‰.
      Adaptive room-noise rejection still applies. Input peak, room floor and
      speech onset show the actual levels. This preference survives reload and
      applies immediately, without changing system microphone gain. Browser
      automatic gain control is off; echo cancellation and noise suppression
      stay enabled. Capture changes require reload and re-enabling the mic.
      If Last heard
      shows &quot;older&quot; or &quot;over it&quot; instead of &quot;over&quot;, that is a transcription error:
      pause and say &quot;over&quot; separately, or use &quot;End capture&quot;.</p>,
  },
  'computer.context': {
    title: 'Computer context', manualSection: 'computer-conversation',
    body: <><p>The meter shows current context, separate from accumulated usage.
      Full clears default to 50% of the actual window for Codex/Claude, or 75%
      for local Ollama/Strata, after the turn, tools and queued requests finish.
      Pick OFF, 25%, 50% or 75%; KEEP CONTEXT pauses automatic clears.
      CLEAR CONTEXT starts over now; CLEAR AFTER TURN waits while busy.
      Saved transcripts remain available; no-history clears discard them.
      Neither carries old messages or a summary into the new context.
      The panel also shows the last recorded Codex compaction.</p>
      <p>Codex Computer stops after 90 seconds of silent startup, 60 seconds
        without progress, or five minutes in one turn. It replaces its own
        connection, cancels queued requests and speaks the error when hands-free
        is enabled. Actions are never retried automatically; check what already
        happened before repeating a request. Saved history survives recovery;
        a lost private context is cleared visibly. Project workers, ordinary
        chats and local model loads are outside this watchdog.</p></>,
  },
  'voice.hands-free': {
    title: 'Hands-free voice control', manualSection: 'hands-free-voice',
    body: <p>Enable voice here or with Ctrl/Cmd+Shift+Space; off means no
      listening, and close/reload or disconnect turns it off. Say &quot;Computer&quot;,
      wait for the soft double pulse, speak naturally with pauses, then &quot;over&quot; on its own
      to submit (&quot;cancel&quot; discards). Everything goes to Computer and its selected
      agent, with Arco&apos;s controls as tools: an instruction is carried out
      silently like your mouse and keyboard; a question is answered by voice
      after Computer looks it up (the manual, a project&apos;s recent activity, the
      screen, subscription quota); &quot;dictate&quot; sends the exact words. Ask for a
      completion watch by naming a worker or cluster, or a bounded mailbox rule
      to nudge selected workers for new mail before nudging a final recipient. Settings and other Arco
      controls are available through the screen tools. Opening a cluster panel in narrow layout reveals its slide-out on the requested section and closes the member list. Native text deletion and button activation apply directly; unsupported key actions report their limit. Say &quot;Computer&quot; while it talks to
      stop it and wait; &quot;stop&quot; / &quot;quiet&quot; cut speech and &quot;stop listening&quot;
      releases the microphone, all instantly. Recognition is local; spoken
      reply text goes to Microsoft for online speech, with local Kokoro fallback.
      Choose the agent under VOICE CONVERSATION AND MEMORY in the VOICE menu;
      Codex Luna LOW is the default. Cloud agents
      use your existing login; Ollama/Strata use your configured local service.
      See the manual&apos;s Hands-free voice sections.</p>,
  },
  'computer.agent': {
    title: 'Computer agent and history', manualSection: 'computer-conversation',
    body: <p>Choose Codex, Claude, Ollama or Strata and a model/effort. USE AGENT
      waits for the current turn and queue, then uses that selection&apos;s separate
      context. Switching back resumes saved history; no earlier messages are
      copied. No history keeps transcripts in memory until cleared, left,
      reloaded or closed; cloud inference and online speech still receive what
      they process. Strata is saved-only because its service retains logs/cache.
      These controls also work by voice: ask Computer to switch model, clear
      its context, go incognito or save conversations again.</p>,
  },
  'voice.output': {
    title: 'Computer reply voice', manualSection: 'computer-voice-options',
    body: <p>Compare 24 English female voices, grouped and labeled by accent, using
      the same speech service as the current Computer voice. Your choice is saved for this
      browser and applies to the next reply; changing it keeps the current
      conversation, microphone and pending directive. LISTEN plays a short
      sample without a model call or enabling the microphone. When hands-free
      is on, finish the current speech/capture first; the sample uses normal
      interruptible playback. Online speech sends reply text to Microsoft;
      Kokoro remains the offline fallback.</p>,
  },
  // ----------------------------------------------------------------- HEADER
  'header.layout': {
    title: 'Layout switch',
    body: <p>Cycles Automatic, Standard, Compact and Narrow. {AUTOMATIC_LAYOUT_DESCRIPTION} The tooltip shows the current width. Fixed choices stay in place at every width. The top-bar controls still wrap when space runs short.</p>,
    manualSection: 'window-layout',
  },
  'header.arco-mark': {
    title: 'ARCO',
    body: <p>The wordmark. Decorative; clicking does nothing.</p>,
  },
  'header.free-vram': {
    title: 'Free local model VRAM',
    body: <p>Unload local Ollama, Strata, DeepSeek/Xolotl, Arco-managed llama.cpp and LM Studio
      models. Finish or cancel active local turns first. Remote endpoints are
      skipped. No model files are deleted; a later request reloads from disk.
      The result reports which runtimes were unloaded, idle or unavailable. It refuses
      during a managed model switch. DeepSeek is stopped; Strata leaves its Python service available for
      reload. It does not schedule an unload for later or stop other applications.</p>,
    manualSection: 'strata-recovery',
  },
  'header.xolotl-version': {
    title: 'Xolotl source version', manualSection: 'deepseek',
    body: <p>Tracks the installed Xolotl checkout revision, including while stopped.
      Compared with upstream HEAD at boot and every four hours. Yellow means the
      revisions differ. Click opens source history inside Arco; equal revisions show
      UP TO DATE. GitHub links are explicit external actions. It does not establish
      the binary build revision or automatically update, rebuild or load anything.</p>,
  },
  'header.strata-version': {
    title: 'Strata engine version', manualSection: 'provider-updates',
    body: <p>Installed engine version from the running Strata service, or the prepared
      engine's BUILD.json while stopped. No model is loaded for the check. Upstream
      engine versions come from the component feed, with release-note/legacy fallbacks,
      at boot and every four hours. App/Terminal 0.2 versions are separate. Click
      opens release notes inside Arco; GitHub is an explicit external link.
      Engine updates are manual and separate from Arco updates. Preserve
      profiles and memory limits, and finish active Strata work before restarting.</p>,
  },
  'header.providers': {
    title: 'Provider versions',
    body: (
      <>
        <p>
          The provider dots show live status; hover or focus one for usage. Remote dots link to usage pages. Click VERSIONS beside them, including in focus mode, or use Settings &gt; CLI VERSIONS to open the panel: per-provider CLI and runtime versions,
          links to the provider usage pages, <C>FREE VRAM</C> (only when a local
          runtime is enabled) and <C>CONNECTIONS</C>.
        </p>
        <p>
          LOCAL STATUS labels stay readable in the selected theme, with runtime state colors retained.
          Disabled and un-installed providers drop out of the panel. See the
          panel rows' help for what clicking a version does. The panel stays inside the window below the full header and suppresses dot hover cards. Escape closes it and returns focus to its button. llama.cpp retains build and commit details and compares updates by build number only when that metadata is available.
        </p>
      </>
    ),
    manualSection: 'header',
  },
  'header.cli-versions': {
    title: 'CLI version chips',
    body: (
      <>
        <p>
          Live version of each detected provider CLI (Claude / Codex) plus
          Ollama and Strata chips when their servers are reachable, a llama.cpp build chip, and
          a Cursor chip, and XOLOTL / STRATA when installed or enabled, shown in the
          Providers popover. Codex compares against the target for its detected
          installation; standalone release information comes from npm. Other
          chips compare against their upstream source, refreshed every 4 hours.
          When the installed version is older than the target,
          the chip border + version text turn warning-color and the tooltip
          reads <C>outdated: vX → vY</C>.
        </p>
        <p>
          Claude uses <C>claude update</C>. A recognised standalone Codex uses{' '}
          <C>codex update</C>; npm Codex must match the current global package
          root before its updater or a pinned npm version can run. Unknown
          installations receive manual instructions. An update shows{' '}
          <C> → v&lt;new&gt;</C>; a confirmed current result shows{' '}
          <C> v&lt;version&gt; (latest)</C>. Both clear after 6 seconds and the
          row returns to its version. An unchanged version with a newer release,
          a deferred update or manual instructions shows <C>v&lt;version&gt; (!)</C>{' '}
          in warning colour until the next check. A failure shows <C>FAILED</C>{' '}
          in danger colour until the next check. Hover for the full message,
          error or command.
          Click on Ollama opens an
          in-app modal with the last ~10 GitHub releases (themed; markdown notes;
          your installed version is highlighted): Arco can't auto-update
          Ollama since the install path varies by OS. Strata uses the same in-app
          release view, keeping engine and app versions distinct. Xolotl opens
          recent source history in-app and shows UP TO DATE when revisions match.
          GitHub links are explicit external actions. Runtime updates remain manual.
          Release notes take keyboard focus on opening. Escape dismisses them;
          closing returns focus to the opening version control when available.
        </p>
        <p>Click CURSOR to run <C>cursor-agent update</C> and recheck its version. CURSOR CHANGELOG opens the CLI notes separately. The flag reads the dated version from the public installer without running it. If metadata is unavailable or builds on the same date have unordered hashes, no flag appears; the update action still works. Arco never installs a second copy as a fallback.</p>
        <p>ANTIGRAVITY shows the installed and latest versions. Latest unavailable means Arco could not read a release number. Click the row to run <C>agy update</C> and recheck the installed version.</p>
        <p>llama.cpp checks recent published numeric build tags and flags an
          older installed build. If a build cannot be read, no flag is shown.
          Click its row for upstream releases and update manually; the check
          does not install anything or load a model.</p>
        <p>Arco checks the matching npm platform binary before installing.
          An older npm CLI can use a pinned installable version; its self-updater
          waits when the latest build is missing. A working installation is
          never downgraded. Results never infer latest from an unchanged
          version. A failed updater or broken executable is
          reported explicitly. Retry a deferred update later.</p>
        <p>
          Chips for providers you've disabled in Settings or for un-installed
          CLIs are hidden automatically.
        </p>
      </>
    ),
    manualSection: 'provider-updates',
  },
  'header.cursor-changelog': {
    title: 'CURSOR CHANGELOG',
    manualSection: 'provider-updates',
    body: (
      <p>
        Opens Cursor&apos;s CLI release notes in a new tab. It does not run an
        update. Click the CURSOR version row to run <C>cursor-agent update</C>{' '}
        and recheck the installed version.
      </p>
    ),
  },
  'header.workflow-status': {
    title: 'Provider throttling',
    manualSection: 'header',
    body: (
      <p>
        This warning appears when a provider is throttled. Open it to see the
        affected providers and their known reset times. Clear forgets a remembered
        limit and restores future eligibility, but does not re-arm a stopped goal
        run. A limit still in force returns on the next turn. Recheck usage reads
        Codex or Claude allowance without a model turn; when usage shows headroom
        it clears the notice, and the next turn shows the limit again if the
        provider is still limiting requests.
        The server clears known resets automatically; the browser also hides expired
        rows after a two-second clock grace period. The chip stays in focus mode.
      </p>
    ),
  },
  'header.knowledge': {
    title: 'Knowledge menu',
    body: (
      <p>
        Folds the knowledge surfaces behind one trigger: <C>Recall</C> (search
        every past conversation by keyword), <C>Plans</C> (every plan across
        projects) and <C>Artifacts</C> (the window of what agents produced, plans and disk use).
        Click to open; pick an item to launch it. See each item's own help for
        detail.
      </p>
    ),
    manualSection: 'header',
  },
  'header.tools': {
    title: 'Tools menu',
    body: (
      <>
        <p><C>Terminal</C> (a terminal in the active tab&apos;s folder), <C>GitHub</C> (the repository browser) and <C>Media</C> (image, audio and video studio) in one menu.</p>
        <p>The button shows a dot while something inside is open, such as the GitHub browser. Terminal is unavailable until a tab is open. See each item&apos;s own help for detail.</p>
      </>
    ),
    manualSection: 'header',
  },
  'header.hub-link': {
    title: 'Hub link',
    body: (
      <>
        <p>Shows whether this Arco is linked to a remote management hub. A <strong>filled dot</strong> means connected; a hollow dot means set up but disconnected. <C>N monitored</C> is how many of your tabs are shared with the phone console; only those appear there and send phone notifications. Share a tab with <C>REMOTE</C> in its message box.</p>
        <p>Click to <C>disconnect</C>, which cuts all remote control until you reconnect, or to reconnect. Shown only when a hub is configured (<C>ARCO_HUB_URL</C>). Hidden when Arco&apos;s home folder is inside the system temporary folder, because such an instance does not join the hub unless <C>ARCO_ALLOW_TEMP_HOME=1</C> is set.</p>
      </>
    ),
  },
  'header.github': {
    title: 'GitHub browser',
    body: (
      <p>
        Toggles the full-screen GitHub browser: repos, file trees, PRs, issues,
        Actions runs, branches, commits, clone, and opening a new PR. Uses your
        local <C>gh auth</C>. The breadcrumb trail (<C>REPOS</C> and the path
        below it) returns to an earlier level, and <C>CLOSE</C> leaves the
        browser. When the GitHub CLI is not signed in, <C>OPEN SETTINGS TO LOG IN</C>{' '}
        opens Settings, where the GitHub sign-in lives. If the CLI is missing,
        install it in the Arco server environment. Use <C>CHECK CONNECTION</C>{' '}
        after installing or resolving a status-check failure.
      </p>
    ),
    manualSection: 'github',
  },
  'header.terminal': {
    title: 'Terminal launcher',
    body: <p>Opens a real terminal in a floating window (a full page named TERMINAL in the mobile view), starting in the active tab&apos;s project folder. <strong>Closing the window leaves the shell running</strong>, so a dev server keeps going; reopening shows it again. Reconnecting replaces the display with one bounded scrollback replay. Only <C>KILL</C> ends it. The terminal is yours alone; the agent cannot type into it. Unavailable until a tab is open. See &quot;The integrated terminal&quot;.</p>,
    manualSection: 'integrated-terminal',
  },
  'header.settings': {
    title: 'Settings',
    body: <p>Settings for all of Arco: providers and sign-in, themes, your name in chat, model lists and more. Settings for one tab live in that tab&apos;s CONFIG panel.</p>,
    manualSection: 'settings-providers',
  },
  'header.help': {
    title: 'Help menu',
    body: <p>Three entries: <C>POINT AT THINGS</C> (contextual help mode: click any control to see what it does, Esc exits), <C>USER MANUAL</C> and <C>KEYBOARD SHORTCUTS</C>.</p>,
    manualSection: 'help-system',
  },
  'header.shortcuts': {
    title: 'Keyboard shortcuts',
    body: <p>Opens the shortcut cheat sheet. Ctrl or Cmd + ? toggles it from anywhere.</p>,
    manualSection: 'help-system',
  },
  'header.manual': {
    title: 'User manual',
    body: <p>In the HELP menu (in PANELS in the mobile view): opens the full user manual, every feature, every quirk, indexed. In the mobile view its list starts with POINT AT THINGS, which turns on contextual help: tap a control to read about it, and EXIT ends it.</p>,
    manualSection: 'help-system',
  },
  'header.question-toast': {
    title: 'Worker notification',
    body: <p>Select the notification to open the worker it refers to. If its tab is closed, a message says it is no longer open.</p>,
    manualSection: 'tab-bar',
  },
  'header.notifications': {
    title: 'Notifications',
    body: (
      <>
        <p>
          The bell collects notices such as a turn finishing in another tab or in a cluster member that is not in view,
          a provider's quota recovering or a terminal exiting non-zero. A badge
          counts unread notices. A notice names its tab, or its member and cluster.
          Hover over a shortened notice to read it in full. In the mobile view, notices open as a page and CLEAR ALL is under its actions menu. Attention notices do not show a pop-up.
        </p>
        <p>
          Use <strong>SHOW IN BELL</strong> to choose categories. A checked box
          means the category is shown; choices persist across restarts. Notices
          can be selected to open the worker they refer to. If its tab is closed,
          a message says it is no longer open. Notices never send commands.
        </p>
      </>
    ),
  },
  'header.focus': {
    title: 'Focus mode',
    body: (
      <>
        <p>Hides secondary controls so the chat can use the full width while an agent works: the right panel, provider status, the KNOWLEDGE and TOOLS menus, Help and Settings.</p>
        <p>Urgent items stay: the provider throttling warning, VOICE, connection status, the bell, the version box, the system menu, and this button (now <C>EXIT FOCUS</C>). Fully reversible; the choice is remembered across reloads.</p>
      </>
    ),
  },
  'header.connection-status': {
    title: 'Connection status',
    body: <p><strong>ONLINE</strong>: connected and every tab loaded, shown as a small light with no label. <strong>SYNCING</strong>: connected and still loading saved tabs. You can keep reading and editing drafts. <strong>TAB UNAVAILABLE</strong>: a tab could not be restored. Check that tab's error before sending. <strong>OFFLINE</strong>: the connection to Arco is down. SEND keeps the draft if the connection or tab is unavailable.</p>,
    manualSection: 'offline',
  },
  'header.power': {
    title: 'System menu',
    body: (
      <>
        <p>Opens the System window. <C>Actions</C> restarts or quits Arco; a restart stops running turns, and saved tabs come back from their history. <C>Diagnostics</C> runs read-only health and exposure checks. <C>Models</C> shows local models for Ollama and llama.cpp. <C>Services</C> lists local web and dev services on this computer.</p>
        <p>After an unclean stop, Arco checks leftover worker and terminal processes against their start times before cleaning up. The start time of each new process is read in the background, so starting a worker or terminal never pauses Arco. A process whose start time is unknown is left alone and checked again later.</p>
        <p>Browser access uses exact approved schemes, hosts and ports. Other localhost ports, except the enabled development frontend, and unconfigured tailnet sites are refused. Custom reverse-proxy origins use <C>ARCO_ALLOWED_ORIGINS</C>; Host wildcards do not approve browser origins. The development frontend uses <C>ARCO_CLIENT_PORT</C> (normally 5173), only when <C>ARCO_SERVE_CLIENT</C> is not 1.</p>
        <p>HTTPS session cookies use Secure for TLS or a trusted HTTPS proxy. Loopback proxies are trusted; other proxy IPs need <C>ARCO_TRUSTED_PROXIES</C>. The browser Origin must also be approved and use HTTPS; forwarding headers alone do not prove TLS.</p>
        <p>Unavailable while offline.</p>
      </>
    ),
  },
  'header.version': {
    title: 'Arco version',
    manualSection: 'arco-updates',
    body: (
      <>
        <p>
          Sits left of the power button and always shows the running Arco
          version. When the release check finds a newer release it turns into
          an accent box with an up arrow, the new version and a dot, and stays
          that way until Arco is on the latest release; DISMISS on the large
          notice only hides the notice.
        </p>
        <p>
          Click it with an update available to open the update controls.
          Otherwise it opens the running and latest known version, the last
          check time, <C>CHECK NOW</C>, a release-notes link and a link to
          Settings &gt; Advanced &gt; CLI and runtime versions. While an update
          runs it reads <C>UPDATING</C>. A release found with <C>CHECK NOW</C>{' '}
          appears here; select <C>UPDATE AND RESTART</C> to open confirmation.
          Packaged installs check npm. Source and Docker installs check GitHub.
          A failed check marks any previous release as stale. Use <C>CHECK NOW</C>{' '}
          to retry. If the install mode cannot be checked, use <C>RETRY</C> or
          open Update instructions.
          Global npm installs offer the action when launched through <C>arco start</C>
          or the per-user service. A package download failure leaves Arco
          running. After reconnect, check the running version here. Other
          launch modes show a command to copy for the host.
          With release checks off it shows the
          running version only.
        </p>
      </>
    ),
  },
  'header.live-status': {
    title: 'Live provider status',
    manualSection: 'header',
    body: (
      <>
        <p>Remote dots use <C>A</C> Claude, <C>C</C> Codex, <C>X</C> Cursor and <C>G</C> Antigravity CLI (Gemini). Hover or focus for usage; remote links open the existing usage pages. Worker cards and terminal sessions retain <C>O</C> Ollama and <C>L</C> llama.cpp.</p>
        <p>One <C>LOCAL</C> dot groups enabled Ollama, llama.cpp, Strata and Xolotl. Hover, focus or tap lists each state. LM Studio is excluded. Strata and Xolotl appear only with an installed-version signal, and llama.cpp requires its binary. Ollama retains unload times and daemon-start guidance. Confirmed faults are red; otherwise a loaded model is green, unknown status is neutral, and idle or deliberately stopped programs use a hollow dot. "stopped - starts on demand" is ready for a later turn.</p>
        <p>Escape or an outside click closes the local card. VERSIONS suppresses it and offers the same LOCAL STATUS list, including in focus mode. These read-only checks never load, unload or control services. Registered models alone are never counted as loaded.</p>
        <p>Remote usage detail includes Claude's 5-hour and weekly burn (polled every 3 minutes), Codex subscription quota from its app-server, and Cursor's included-plan and Other Models bars. Disabled providers show no dot or card.</p>
        <p>An enabled remote provider keeps its letter when it is not ready. Hover or focus says what it needs: status still being checked, sign-in needed, a sign-in the provider rejected, or a CLI that is missing or does not run. The dot is dashed amber for sign-in, red for the CLI, and hollow grey while checking. Click or tap a letter that needs attention to open its Connections entry. A status check that could not tell reads as unknown, never as signed out; when it names a reason, such as a locked keyring, the letter also opens Connections.</p>
        <p>Claude and Codex include a refresh button beside the provider name. Sign-in and account detail is in Connections and Settings. If Codex status is unknown, open its Connections entry and choose Check connection.</p>
        <p>If Cursor event pages are incomplete, monthly totals are unavailable and the error points to the dashboard.</p>
        <p>The Claude letter follows the selected transport and is the only Claude sign-in warning in the top bar. Usage-limits errors describe the meter and do not invalidate execution authentication. Codex follows the profile of the active Codex tab. Open <C>G</C> to check Antigravity usage even when sign-in status is unknown. A successful check or Gemini turn updates <C>G</C> immediately. If usage is unavailable while sign-in status is unknown, select Open Connections. The previous reading stays visible while updating.</p>
        <p>A usage limits snapshot is retained as stale only for unchanged credentials, and the refresh button asks for a fresh check. CLI refresh remains owned by Claude CLI.</p>
      </>
    ),
  },
  'header.archive': {
    title: 'Artifacts',
    body: (
      <>
        <p>Open a project card in ARTIFACTS to see documents from its Git worktrees. The branch or detached commit appears on each worktree document. Open it in the read-only viewer. Arco checks Git again on open and refuses protected paths.</p>
        <p>Artifacts load independently from project documents. The overview skips hidden folders, build and dependency folders, and nested Git checkouts. Scan limits can leave a partial list. Opening a project searches it separately. Switch away and return to retry a failed list.</p>
        <p>
          Opens the standalone <strong>ARTIFACTS</strong> window: a chromeless
          project-artifact explorer in its own browser window
          (<C>?app=explorer</C>). Five lenses: <C>ARTIFACTS</C> (project cards +
          agent-produced artifacts, the landing home), <C>CHANGED FILES</C> (files changed by any program in the last 48 hours), <C>PLANS</C> (every plan across projects:
          the plans library), <C>STORAGE</C> (disk use by project, with clean-up
          actions that each ask first) and <C>TREE</C> (the raw file tree).
          Only PLANS (plan edits, MARK DONE) and STORAGE change anything;
          each STORAGE action asks first.</p>
        <p>CHANGED FILES covers authorized projects and the default projects folder, including registered folders outside the home folder. Root preparation and discovery share a deadline. A preparation timeout marks the list incomplete while healthy results remain available. Prepared roots divide the entry and remaining time budgets equally. The scan avoids duplicate work and searches through depth eight, skipping ignored directories and nested checkouts. It retains up to 500 newest matches from visited folders and marks incomplete lists as Results truncated. Useful hidden project folders and workflow artifacts remain eligible. A matching current ledger record adds the tab and provider. Windows paths show filenames in CHANGED FILES; files inside the Arco state folder have no OPEN IN TREE action. OPEN IN TREE is offered only for project files inside the current TREE root; files outside it remain available in the viewer.</p>
        <p>ARTIFACTS omits protected file paths. Linked or unavailable workflow metadata uses an identifier instead of a title.</p>
        <p>TREE starts at the first readable location: the configured working folder, Projects in the home folder, then the home folder. Folder listings and file previews use that same root.</p>
        <p>
          Opens as a same-browser popup so it inherits the correct per-monitor
          DPI; if the popup is refused it falls back to a server-spawned
          chromeless window, then a plain new tab. Read-only apart from plan
          edits and MARK DONE in PLANS and the confirmed STORAGE actions; zero
          model authority.
        </p>
      </>
    ),
    manualSection: 'archive-explorer',
  },
  'header.plans': {
    title: 'All plans',
    body: (
      <p>
        Opens the ARTIFACTS window on its <C>PLANS</C> lens: every plan across
        every known project, filterable by active / completed. Review, edit,
        tick, complete, or delete a plan and read its reference docs without
        attaching it to a workflow.
      </p>
    ),
    manualSection: 'plans-library',
  },
  'voice.panel': {
    title: 'Hands-free controls', manualSection: 'hands-free-voice',
    body: <p>The strip below the header shows what voice is doing. ENABLE HANDS-FREE starts listening and DISABLE · MIC OFF stops it; QUIET stops the current spoken reply. During a capture, END CAPTURE submits what was heard and CANCEL CAPTURE discards it. OPEN COMPUTER shows Computer's conversation while it works. DETAILS (LESS to hide) shows the last phrase heard, speech sensitivity, the Spoken feedback checkbox for spoken replies, and the checkbox that sends everything that is not a dictation to Computer and its selected agent. When voice asks a question, its choices appear as buttons.</p>,
  },
};
