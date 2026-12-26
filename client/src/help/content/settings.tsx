import { AUTOMATIC_LAYOUT_DESCRIPTION } from '../../layout/layoutRange';
import { C } from './shared';
import type { HelpEntry } from './shared';

export const settingsHelp: Record<string, HelpEntry> = {
  'settings.ollama-small-context': {
    title: 'Ollama small-context tools',
    body: <p>Off by default. When enabled, all Ollama cluster members keep file, shell, mailbox, plan reading and board reading tools. WebSearch and WebFetch, board changes, plan changes and other tools are unavailable to those members. Turn this off to restore their usual tool selection. Ollama Agent tabs and Chats are unchanged.</p>,
    manualSection: 'provider-ollama',
  },
  'skills.activity': {
    title: 'Skill activity',
    body: <p>Open Skills below the conversation header to see active members and their skills. The summary shows the selected member's skill name or count. If only other members have activity, it shows their number. Press Escape or tap outside to close. Applied means Arco delivered the skill text; Loaded means a successful Read of a known Arco skill file was observed. Claude Native and Gemini report completed file reads. Other paths, including Codex shell commands, may not report loads. Local provider mid-turn steering does not currently report a delivery confirmation for Applied. A marker stays in the conversation.</p>,
    manualSection: 'skills',
  },
  'settings.skills.pin-tab': {
    title: 'Pin a skill to a tab',
    body: <p>Select an Agent tab to add the skill's full text on each work turn, including in Gemini Agent tabs. Project skills can be pinned within their project; global skills can be pinned anywhere. The tab's own pins and inherited cluster pins share one 12-skill, 64 KiB limit.</p>,
    manualSection: 'skills',
  },
  'settings.skills.pin-cluster': {
    title: 'Pin a skill to a cluster or role',
    body: <p>Choose a cluster and All members or a role. New and replaced matching members inherit the pin. Custom role text must match exactly. The cluster SKILLS button lists these pins and lets the operator remove them. Agents cannot pin or unpin.</p>,
    manualSection: 'skills',
  },
  'settings.skills.pin': {
    title: 'Choose where the standing skill applies',
    body: <><p>The active tab or its cluster is selected when eligible; choose a different destination or role if needed. Settings names the destination after the pin is saved. PIN adds the full skill text on work turns, including on Gemini. The dialog shows how many current members match; future matching members inherit it too.</p><p>Duplicate skill references apply once. More than 12 unique skills or 64 KiB with the existing pins is refused. Pinning a project skill is explicit approval to apply its text even with project trust off. CANCEL leaves the pins unchanged.</p></>,
    manualSection: 'skills',
  },
  'settings.native-subagents-running': {
    title: 'Maximum running at once',
    body: <p>Settings - Agents and clusters - Claude Native sub-agents. Claude Native runs up to this many Task children for one parent. Additional admitted tasks queue and can be cancelled. Default: 4, including existing tabs. Blank uses Settings in a tab, or 4 in Settings. Applies next turn; CLI, Codex, Cursor and local providers do not use this limit.</p>,
    manualSection: 'settings-providers',
  },
  'settings.native-subagents-starts': {
    title: 'Maximum starts per turn',
    body: <><p>Claude Native starts at most this many sub-agents across all Task rounds in one parent turn. Default: 8, including existing tabs. Queued tasks reserve places; cancelling before start releases one. A batch over the limit is refused. A new parent turn resets the count. Blank inherits Settings or the default.</p><p>Separately, a batch that would exceed four starts or use a model with an unknown relative cost asks for approval. Choose ALLOW, ALLOW ON ANOTHER MODEL or DENY. A model chosen there applies only to that batch.</p></>,
    manualSection: 'settings-providers',
  },
  'settings.native-subagents-model': {
    title: 'Sub-agent model',
    body: <p>Agent's choice preserves the existing Native rule: inherit the parent model unless the agent names another. A selected catalog model overrides the agent's request. A tab can inherit Settings or explicitly choose Agent's choice. Unavailable selected models are refused, never silently replaced. Applies next turn. This setting does not cap spending.</p>,
    manualSection: 'settings-providers',
  },
  'settings.native-subagents-background': {
    title: 'Background sub-agents',
    body: <p>Allowed (default): the agent may start a Claude Native sub-agent with run_in_background and keep working. When it finishes, its result arrives as an automatic message; an idle tab starts one turn for it. STOP, the row's CANCEL and closing the tab end background sub-agents; a new message does not. Off makes every sub-agent call wait for its result. Applies next turn.</p>,
    manualSection: 'settings-providers',
  },
  'settings.preview-ports': {
    title: 'PREVIEW PORTS - remote access',
    body: <><p>One port per open preview, normally 4300-4309. The field and SAVE wait for a pending save to finish before further editing. SAVE changes new previews; ARCO_PREVIEW_PORTS overrides the saved range. Ports in use by other programs are skipped. Close previews to free ports. This range must stay below the host temporary-port range.</p><p>Previews listen on the same addresses as Arco and cannot use Arco controls. Remote access needs the preview range forwarded through SSH or a proxy. Allow inbound TCP 4300-4309 only from the intended network in firewalld, ufw, Windows Defender Firewall or the macOS firewall. Existing installations that allowed only Arco's port must add the preview range. See the manual's PREVIEW section for commands.</p><p>Tailscale Serve needs one HTTPS entry per preview port, in addition to the Arco control entry. Keep the same Tailscale hostname and matching port numbers. Configure every port in PREVIEW PORTS, normally 4300-4309, or narrow the range to the configured entries. A single control entry does not forward previews. The PREVIEW manual gives a Serve command example.</p></>,
    manualSection: 'preview-tab',
  },
  'settings.first-run': {
    title: 'Run setup again',
    body: <p>Reopens welcome, multi-folder setup, Connections and completion. Existing project locations and bookmarked folders appear in the summary and remain unless explicitly removed. Add several choices with Add another, then Continue. The final screen summarizes folders and provider, with Go to Home and Start a chat in the normal creator. Either saves completion without launching work. Existing chats and settings remain intact.</p>,
  },
  'settings.projects': {
    title: 'Projects',
    body: (
      <p>
        Project locations are named parent folders, such as Work or Personal. Add location and Edit open their forms only when requested. Adding an existing path or alias keeps the typed name and offers explicit rename; an edit collision changes neither location. Removing a location never deletes files or saved work. Bookmarked folders holds optional individual-folder controls: Bookmark folder and Remove bookmark. Relocate a missing bookmark or a folder under Missing folder references by entering its new path. Folders inside project locations already appear automatically; bookmarks keep individual folders listed independently of locations and do not control saved chats or files. Advanced folder options contains the independent Default browsing location. Setup uses the same locations and allows a secondary single-folder choice. Home shows folder counts and useful first choices without requiring setup to run again.
      </p>
    ),
  },

  'settings.openrouter': {
    title: 'OpenRouter', manualSection: 'openrouter',
    body: <p>Save, test or clear the OpenRouter API key. The key is kept in Arco's protected sign-in file and is never shown again.
      Pin models from the catalog, or type a full slug, to give model pickers a short list; with nothing pinned they list the whole catalog.
      The endpoint must be https://, or http:// on this machine only.</p>,
  },
  'settings.allmodels': {
    title: 'ALLMODELS', manualSection: 'allmodels',
    body: <p>Save, test or clear the ALLMODELS API key. The key is kept in Arco's protected sign-in file and is never shown again.
      Type a model name in any model field and it is sent as typed. MODEL LIST shows the models ALLMODELS reports: search it, ADD the ones you use as favorites, or type any other name and add it. REFRESH reads the list again.
      The list is optional; if it cannot be read, a warning shows and every model name still works.
      The endpoint must be https://, or http:// on this machine only.</p>,
  },
  'settings.deepseek': {
    title: 'Xolotl · DeepSeek profiles', manualSection: 'deepseek',
    body: <p>Load Exact or Light through the guarded launcher at port 8150.
      Exact preserves routing; Light uses 0.25 / 0.15 biases and changes expert selection.
      Both use a 262144-token context. Prepared vision profiles accept screenshots
      through an on-demand CPU image encoder; text-only profiles reject images. Unload stops the service
      and releases model memory. Other GPU workloads and competing loaded models cause a refusal;
      Arco never stops external GPU workloads. See HELP for memory limits, cancellation and recovery. Saving unrelated settings preserves the configured endpoint.</p>,
  },
  'settings.strata-endpoint': {
    title: 'Strata endpoint', manualSection: 'provider-strata',
    body: <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported. Standalone Strata's OpenAI-compatible base URL, default{' '}
      <C>http://127.0.0.1:8081/v1</C>. A missing /v1 is added automatically.
      This setting overrides STRATA_URL_BASE. Prepared local profiles can load
      for the next message; changing the address does not prepare models or
      increase memory limits. Live image/context capabilities come from the
      service, and inactive profiles from their checked configuration. Saving unrelated settings preserves the configured endpoint.</p>,
  },
  // -------------------------------------------------------- SETTINGS PANEL
  'settings.phosphor-effects': {
    title: 'Phosphor effects', manualSection: 'settings-themes',
    body: <p>Phosphor only. Off removes ambient rendering, glass/raster, decorative
      glow and frost without deleting your saved frost preference. Reduced motion
      instead stops animation while retaining static glow and glass.</p>,
  },
  'settings.phosphor-softness': {
    title: 'Glow softness', manualSection: 'settings-themes',
    body: <p>Adjust the text halo, not the foreground ink: 0 removes glow, 50 is
      the sharper default, 100 is the reference look. Crisp text and effects-off
      override glow and disable this slider. Font, text brightness and background
      brightness are independent controls.</p>,
  },
  'settings.themes': {
    title: 'Theme picker',
    body: (
      <p>Rough themes draw panel borders in SVG and update their active-state accent.
        Choose a family first: Arco Classic retains all 43 existing selections,
        including <C>provider-auto</C>; Arco Phosphor offers 68 Phosphor palettes
        sharing one CRT treatment. Search by name/ID or filter Phosphor categories.
        Switching clears optional colors from the previous palette and updates CSS vars on <C>:root</C>, without rearranging the
        workbench. Phosphor glow softness defaults to 50%; effects, crisp text,
        font overrides and background/text brightness are separate controls.
      </p>
    ),
    manualSection: 'settings-themes',
  },
  'settings.project-trust': {
    title: 'Project trust',
    body: (
      <>
        <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported.
          Every repo Arco opens is checked for three project-local surfaces -{' '}
          <C>CLAUDE.md</C>, <C>.arco/skills</C>, <C>.arco/settings.json</C>:
          that would otherwise enter the model&apos;s system prompt unread. Until
          you vouch for a repo they stay suppressed from every turn.
         The selected workflow or cluster supplies the project folder.</p>
        <p>
          Search trust decisions filters the scrollable list by path. Decisions are keyed by directory, nearest ancestor wins, and cover
          every tab and cluster member pointed at that path. <C>FLIP</C> swaps
          trusted ↔ blocked; <C>FORGET</C> drops the decision so the next turn in
          that repo prompts again. The <C>DEFAULT</C> row is the fallback for
          repos with no decision: <C>ALWAYS</C> effectively disables the gate.
          Stored in <C>~/.arco/trust.json</C>; effective next turn, no restart.
        </p>
      </>
    ),
  },
  'settings.font-pack-override': {
    title: 'Font pack override',
    body: (
      <p>
        Substitutes display/body/code typography on top of the active theme
        (29 font packs). New homes default to Victor Mono
        (<C>victor-mono-uniform</C>); a saved pack is left alone. Use the
        override when you want one theme's palette with another theme's type.
      </p>
    ),
    manualSection: 'settings-themes',
  },
  'settings.frosted-glass': {
    title: 'Frosted glass',
    body: (
      <p>
        Operator override for the translucent-blur backdrop through panel
        surfaces. <C>ON</C> / <C>OFF</C> overrides the active theme's own
        default; <C>reset to default</C> clears the override so each
        theme reverts to its built-in setting. The opacity slider defaults to
        80%; a saved value is kept. Purely cosmetic.
      </p>
    ),
    manualSection: 'settings-themes',
  },
  'settings.interface-text-size': {
    title: 'Interface text size',
    body: <p>Scale the interface from 90% to 150%. Fresh installs default to 110%. Existing installs keep their size, including the former 100% default. Reset to default selects 110%; a chosen size applies immediately and is cached for the next startup before the interface appears.</p>,
    manualSection: 'settings-themes',
  },
  'settings.layout': {
    title: 'Layout',
    body: <p>{AUTOMATIC_LAYOUT_DESCRIPTION} Standard, Compact and Narrow stay fixed at every width. The top-bar layout switch and command palette make the same choice. Saved in this browser only.</p>,
    manualSection: 'window-layout',
  },
  'settings.message-box-size': {
    title: 'Message box size',
    body: <p>How tall every message box is before anything is typed: <C>SMALL</C> (default, one line), <C>MEDIUM</C> or <C>LARGE</C>. The box still grows with the text. Kept in this browser only; nothing is sent anywhere.</p>,
    manualSection: 'settings-themes',
  },
  'settings.theme-brightness': {
    title: 'Theme brightness',
    body: (
      <p>
        Per-theme brightness offsets. <C>TEXT</C> shifts foreground and accent
        tokens; <C>BACKGROUND</C> shifts panel surfaces. <C>0</C> means the
        theme&apos;s stock colors. The default text shift is <C>+25</C>.
      </p>
    ),
    manualSection: 'settings-themes',
  },
  'settings.crisp-text': {
    title: 'Crisp text',
    body: (
      <p>
        Removes the soft phosphor text glow from small UI text on glow-heavy
        themes. Structural border glow stays intact. Classic retains its wordmark
        glow; Phosphor makes the wordmark crisp too, retaining static glass/raster.
      </p>
    ),
    manualSection: 'settings-themes',
  },
  'settings.operator-name': {
    title: 'Operator name',
    body: (
      <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported.
        Replaces the generic <C>&gt; OPERATOR</C> prefix in chat with your
        chosen label. Applies to rendered transcripts that get fed back into
        handoff seeds. Leave blank to keep <C>OPERATOR</C>. Max 32 chars.
      </p>
    ),
    manualSection: 'settings-operator',
  },
  'settings.default-working-dir': {
    title: 'Default browsing location',
    body: <p>The starting location for folder navigation. Type an absolute path or Browse location, then Save browsing location. This does not add project locations or bookmark folders. Project locations are managed separately. Leave blank to use the server default, then the home folder if unavailable.</p>,
  },
  'settings.research-folder': {
    title: 'Research folder',
    body: <p>Each research project gets its own dated subfolder here. Type an absolute path or Browse research folder, then Save research folder. Changing it affects only new projects. Arco never deletes a research folder.</p>,
    manualSection: 'research-start',
  },
  'settings.research-time-limit': {
    title: 'Research time limit',
    body: <p>Minutes a researcher has to reply to a round or catch-up before it is timed out, from 30 to 240; 45 when unset. Type the minutes, then Save research time limit. Rounds and catch-ups started after saving use it; open ones keep their deadline.</p>,
    manualSection: 'research-start',
  },
  'settings.media-unconfined': {
    title: 'Media access',
    body: (
      <p>
        Media Studio starts confined to the workflow folder, browser uploads and
        Arco's import scratch. To use an outside folder, turn on outside-folder
        access and add that folder to the explicit list. Both are required.
        Provider accounts, credentials and system folders stay blocked. Remove a
        folder, turn access off or choose Revoke all to end extra access on the
        next request. Media conversion operations write a new file. The image
        editor can overwrite an existing image after confirmation. This setting
        controls Media Studio only; browser file views, built-in file tools and
        shell commands use separate access rules.
      </p>
    ),
    manualSection: 'settings-operator',
  },
  'settings.navigation': {
    title: 'Finding a setting',
    body: (
      <p>
        Settings are grouped by task: Appearance, Projects, Providers and
        models, Agents and clusters, Voice, Notifications, Files and media,
        and Advanced.
        The category buttons on the left open one group.
        Search looks through every category at once, including each
        control's help text. Every section shows where it applies and can be
        opened directly with an address such as #settings/voice/voice-setup.
      </p>
    ),
    manualSection: 'settings-operator',
  },
  'settings.scope': {
    title: 'Where a setting applies',
    body: (
      <p>
        Global settings apply across this Arco server. Project settings apply
        to one project folder. Workflow settings are in each workflow's
        CONFIG tab and override the global default for that workflow only.
        A default for new workflows does not change workflows that already
        exist.
      </p>
    ),
    manualSection: 'settings-operator',
  },
  'settings.voice-setup': {
    title: 'Voice setup',
    body: (
      <p>
        Shows what local speech has installed under the voice home: uv, the
        voice Python environment, the speech packages and each model. Install
        runs the same step as npm run voice:setup and shows its log; it
        downloads about 1 GB from the upstream sources the first time. Test
        microphone shows a level bar and records nothing. Say a phrase records
        up to five seconds once and shows what the local recognizer heard.
        Model notices lists every downloaded component and its license. On
        Docker, voice needs the native run. If audio initialization fails after permission is granted, the microphone tracks are stopped. While permission or startup is pending, CANCEL MICROPHONE cancels the attempt. Closing Settings stops a capture that finishes opening later; duplicate starts are ignored.
      </p>
    ),
    manualSection: 'hands-free-voice',
  },
  'settings.enabled-providers': {
    manualSection: 'settings-providers',
    title: 'Enabled providers',
    body: (
      <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported.
        Per-provider on/off toggle. Disabled providers are hidden from the
        workflow creator and Handoff/Spawn dialogs entirely: useful if you
        prefer to keep a provider out of the picker. New homes enable detected
        sign-ins and local runtimes; Strata and DeepSeek through Xolotl start
        off. Existing saved choices are kept. A successful explicit check in
        Connections enables that provider. Sign-in, status and endpoint
        controls under Authentication appear only for enabled providers;
        turning one off hides them and keeps what was saved. GitHub and the
        Ollama compaction utility model always stay visible, and the Ollama
        endpoint stays visible while an enabled Ollama utility model is
        configured.
      </p>
    ),
  },
  'settings.gemini-research': {
    manualSection: 'settings-providers',
    title: 'Gemini for research',
    body: <p>A separate Google sign-in used only by Gemini researchers in the Linux worker sandbox. LOG IN shows a link; open it, then paste the code or return URL. The sign-in is kept as a file in Arco's own folder, not in the system keyring, and your Antigravity CLI sign-in is not changed. Expired means a researcher turn was refused; sign in again. On Windows and macOS Gemini for Research is not available, and Settings says so.</p>,
  },
  'settings.authentication': {
    manualSection: 'settings-providers',
    title: 'Authentication',
    body: (
      <>
        <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported. Native sign-in in Settings and inline recovery tracks a specific flow, even while rejected credentials remain present. Local callbacks complete automatically when reachable; another device can paste the redirected localhost URL. CANCEL SIGN-IN cancels that flow. After matching recovery, review the original workflow and send explicitly. Drafts are retained and work is never replayed automatically.</p>
        <p>For Codex, Status unknown means the CLI check had no verdict for that account. Open Connections and choose Check connection. LOG IN remains available.</p>
        <p>Native sign-in keeps its PKCE verifier on the server. Browser sign-in and callback URLs use an independent random state. Local callback and manual paste share the same flow checks.</p>
        <p>Saved Native login tokens use Anthropic unless <C>claudeNative.baseUrl</C> is set in the global settings file. Project settings and inherited <C>ANTHROPIC_BASE_URL</C> cannot redirect them. Saved-login requests do not forward an unrelated environment API key. A custom endpoint receives the saved token; configure only a trusted destination. Remove the setting to restore Anthropic.</p>
        <p>
          Antigravity CLI LOG IN runs agy's own account-wide sign-in and accepts its code or return URL; a successful login updates the status. The sign-in rows show provider status and sign-in controls. Claude
          Native, Claude CLI, Codex profiles and Cursor use separate sign-ins.
          GitHub CLI sign-in is also available in Connections. In Settings, install a missing GitHub CLI and select CHECK CONNECTION; use LOG IN when it is signed out. If its status is unknown, run gh auth status in the server environment and check again. Recommended on Windows: install Git for Windows for local repositories and Git Bash, and GitHub CLI (gh) to connect Arco to GitHub. Cursor LOG IN runs
          the same sign-in as Connections under its row: open the link, and the
          row turns LIVE on its own. PREFER A TERMINAL? shows the command; on
          Linux it stores the sign-in where Arco reads it. If the Cursor row
          says the sign-in is in the desktop keyring out of reach, press LOG IN.
        </p>
        <p>
          Ollama, llama.cpp, LM Studio and Strata have no sign-in. When the
          server is unreachable the button reads <C>CHECK SERVER</C> and shows
          how to reconnect: start the local server and check the endpoint
          address above. DeepSeek through Xolotl is the same kind of local
          service (enable it under Enabled providers, start Xolotl, then check
          its endpoint). Strata lists configured profiles; LIVE does not mean
          their weights are resident in VRAM. After FREE VRAM, models remain
          available on demand.
        </p>
      </>
    ),
  },
  'settings.endpoint-discovery': {
    title: 'Discover endpoints',
    body: (
      <>
        <p>
          Probes your tailscale peers and <C>localhost</C> for a reachable
          Ollama (<C>/api/tags</C>) or OpenAI-compatible (<C>/v1/models</C>)
          endpoint on a small fixed port list (<C>11434</C> + <C>8000-8010</C>),
          so your workstation's Ollama over Tailscale shows up without typing a
          base URL. Select a result to fill the Ollama endpoint field, then focus
          and leave the field or press Enter to save it. Discovery never changes
          the endpoint automatically.
        </p>
        <p>
          Operator-triggered only (no background scanning), private IP ranges
          only, with a 60s result cache. If <C>tailscale</C> isn't installed it
          still probes localhost.
        </p>
      </>
    ),
  },
  'claude-native.accounts': {
    title: 'Claude Native accounts',
    manualSection: 'provider-claude',
    body: <p>Use ADD NATIVE ACCOUNT, name the account, and use LOGIN on its row. RENAME ACCOUNT keeps the same account selected in existing tabs. LOGOUT signs out of that row. The existing Native sign-in is Default. Claude CLI has its own sign-in.</p>,
  },
  'claude-native.account-picker': {
    title: 'Choose a Claude Native account',
    manualSection: 'provider-claude',
    body: <p>Choose the account for this tab or cluster member. Arco remembers it on reopen. Old tabs without an account use Default. Sign in to a signed-out account or use CONFIG to choose another account before the next request or Genesis Assist suggestion.</p>,
  },
  'settings.claude-signin': {
    manualSection: 'settings-providers',
    title: 'Claude sign-in (Native and CLI)',
    body: (
      <>
        <p>
          Claude has two separate sign-ins. <C>CLAUDE NATIVE (DEFAULT)</C> is first because Native is the default
          transport for new work; its LOGIN button signs in inside Arco and the status line says whether Native
          credentials are stored. <C>Credentials present; execution unverified</C>{' '}
          means stored credentials were detected, not that a model request succeeded.{' '}
          <C>CLAUDE CLI (ANTHROPIC)</C> is the sign-in of the installed Claude CLI. Signing in to
          one does not sign in to the other. The transport used for new work is chosen under Transport defaults. If Claude CLI reports a revoked sign-in, use RE-LOGIN in its notice, then review and resend the turn.
        </p>
        <p>Connections opens here from its Claude panel, with this group highlighted.</p>
      </>
    ),
  },
  'settings.codex-profiles': {
    title: 'Codex profiles',
    body: (
      <>
        <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported.
          Use LOG IN on CODEX (OPENAI) for the default account. MORE ACCOUNTS holds optional separate OpenAI accounts. Each profile has its own{' '}
          <C>CODEX_HOME</C> directory so they authenticate independently. Add{' '}
          <C>Work</C> / <C>Home</C> (or arbitrary) profiles to route different
          tabs through separate ChatGPT accounts and rate limits. Leave the profile home blank to use the Arco data folder.
        </p>
        <p>
          Each row carries an id, label, short label (the 4-char chip shown in
          the dialogs' ACCOUNT picker), and live-auth status. The profile a tab
          uses is chosen at New / Spawn / Handoff / Review time via the ACCOUNT
          field, which only appears when more than one profile is configured.
        </p>
      </>
    ),
    manualSection: 'provider-codex',
  },
  'settings.board-auto-done': {
    title: 'Board auto-done',
    body: (
      <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported.
        On by default. A new director sign-off of <C>met</C> marks the task done on the server.
        Turn it off to accept finished tasks yourself. Existing review tasks are unchanged; partial and not-met sign-offs do not close tasks.
      </p>
    ),
    manualSection: 'cluster-board',
  },
  'settings.llamacpp-catalog': {
    title: 'llama.cpp catalog',
    body: (
      <>
        <p>
          Operator-managed list of GGUF loadouts at <C>~/.arco/llamacpp.json</C>.
          One row per alias: <C>ggufPath</C>, <C>mmprojPath</C> (vision projector,
          optional), <C>ctxSize</C>, <C>ngl</C> (GPU layers: 999 = all on GPU),
          plus capability flags (tools / vision / thinking).
         Aliases must be unique, including after EDIT. If another save changed the registry, reload and review the edit again; the later change is kept.</p>
        <p>
          Per-row <C>Load now</C> pre-warms the singleton <C>llama-server</C> so
          the next workflow turn doesn't pay the 20-30s cold-start. <C>Unload</C>{' '}
          frees VRAM immediately. <C>chatTemplate</C> and <C>extraArgs</C> are
          preserved across edits even if not exposed in the form. Endpoint overrides use the same host and port for launch, health and inference. A server exit clears ready state; the next request can reload it.
        </p>
        <p>Each reply has a 120-second wall-clock limit and a 90-second no-data limit. Both apply with <C>ARCO_LLAMACPP_AUTO_RECOVER=off</C>; Arco then stops with one plain error and no retry. Override the limits with <C>ARCO_LLAMACPP_TURN_BUDGET_MS</C> and <C>ARCO_LLAMACPP_STALL_TIMEOUT_MS</C> in the server environment. With recovery on, the existing recovery budget and final-summary attempt still apply.</p>
      </>
    ),
    manualSection: 'provider-llamacpp',
  },
  'settings.skills': {
    title: 'Skills',
    body: (
      <><p>
        Project and global skills: a folder with a <C>SKILL.md</C> and any files
        it needs. Arco lists names and descriptions to the agent each turn; the
        agent reads a full skill only when needed. Descriptions can have up to 300 characters. Built-in skills can be turned on or off. Arco's <C>proportionate-testing</C> has the MODEL badge and asks the agent to choose how much to test before adding or running checks. <C>tdd</C> describes how to write one test; the operator's instructions take priority. Each row shows the extra files,
        where an imported skill came from, and skill names its text refers to that
        are not installed. Project skills are in <C>.arco/skills/</C>, which Git
        ignores unless you use <C>SHARE WITH REPOSITORY</C>.
       The selected workflow or cluster supplies the project folder. Quotes and backslashes survive repeated name and description edits.</p><p>Plan references, knowledge articles, skills and handoff prompt overrides refuse linked files or folders inside their storage. Replace the link with an ordinary file or folder before saving. The project folder itself can still use a filesystem alias.</p><p>Search and Git views use the workflow folder or a selected worktree registered with its repository. Unrelated or unavailable selections show an error; requests never silently switch to the main tree. Project document actions require a folder known to Arco.</p></>
    ),
    manualSection: 'skills',
  },
  'settings.skills.import': {
    title: 'IMPORT',
    body: <><p><C>IMPORT</C> adds a skill from a public GitHub link (a skill folder or its <C>SKILL.md</C>), a folder on this computer, or a zip file. <C>REVIEW</C> fetches or reads it and lists every file with its size and the security check findings; nothing is saved until <C>IMPORT</C>. Choose this project or global. All files of the skill folder are kept, without executable bits; hidden files are left out. Limits: 64 files, 512 KB per file, 2 MB in total. Long folder names leave room for a numeric collision suffix within the 64-character limit.</p><p>Folder skill imports and updates refuse protected source folders, including aliases that point to private application or credential storage. Protected files within a source folder are also refused. Choose an ordinary skill source folder.</p></>,
    manualSection: 'skills',
  },
  'settings.skills.update': {
    title: 'UPDATE',
    body: <><p><C>UPDATE</C> appears for a skill imported from GitHub or a folder. It fetches the source again and shows, per file, what was added, removed or changed, with the security check. <C>APPLY UPDATE</C> replaces the skill's files; whether it is on or off stays as it was. A local change after REVIEW refuses the update and preserves the installed files. REVIEW again before applying.</p><p>Folder skill imports and updates refuse protected source folders, including aliases that point to private application or credential storage. Protected files within a source folder are also refused. Choose an ordinary skill source folder.</p></>,
    manualSection: 'skills',
  },
  'settings.skills.toggle': {
    title: 'TURN OFF / TURN ON',
    body: <><p><C>TURN OFF</C> keeps the skill but leaves it out of the agent's list, of tab pins and of the composer SKILLS menu. It is shown greyed with OFF. Built-in skills stay visible in the composer but cannot run. <C>TURN ON</C> brings it back.</p><p>Plan references, knowledge articles, skills and handoff prompt overrides refuse linked files or folders inside their storage. Replace the link with an ordinary file or folder before saving. The project folder itself can still use a filesystem alias.</p></>,
    manualSection: 'skills',
  },
  'settings.skills.move': {
    title: 'MOVE TO GLOBAL / MOVE TO PROJECT',
    body: <><p>Moves the skill folder, with all its files, between this project's skills and your global skills (every project). It asks first. Tabs that pinned the skill lose the pin. Long folder names leave room for a numeric collision suffix within the 64-character limit.</p><p>Plan references, knowledge articles, skills and handoff prompt overrides refuse linked files or folders inside their storage. Replace the link with an ordinary file or folder before saving. The project folder itself can still use a filesystem alias.</p></>,
    manualSection: 'skills',
  },
  'settings.skills.duplicate': {
    title: 'DUPLICATE',
    body: <><p><C>DUPLICATE</C> copies the skill and its files under a new name, as a starting point for your own version. The copy has no import source, so UPDATE does not apply to it. Long folder names leave room for a numeric collision suffix within the 64-character limit.</p><p>Plan references, knowledge articles, skills and handoff prompt overrides refuse linked files or folders inside their storage. Replace the link with an ordinary file or folder before saving. The project folder itself can still use a filesystem alias.</p></>,
    manualSection: 'skills',
  },
  'settings.skills.share': {
    title: 'SHARE WITH REPOSITORY',
    body: <p>Project skills sit in <C>.arco</C>, which Git ignores. <C>SHARE WITH REPOSITORY</C> lists the files that would become visible to Git and, after you confirm, adds an exception for this one skill to <C>.arco/.gitignore</C>. Arco does not stage or commit them. For a public project it warns that anyone will be able to read the skill. If Git still ignores the files (for example through a global ignore file), SHARE refuses, names the rule and leaves <C>.arco/.gitignore</C> unchanged. Once shared and committed, the skill&apos;s files raise no project-state notice, and its <C>STOP TRACKING</C> and <C>RESTORE IGNORE FILE</C> leave the sharing in place.</p>,
    manualSection: 'skills',
  },
  'settings.handoff-prompts': {
    title: 'Handoff prompts',
    body: (
      <><p>
        Edit the seed prompt used by Handoff / Spawn context export. Project
        overrides live under <C>{'<cwd>/.arco/'}</C>; validation warns if a
        template drops required handoff sentinels.
       The selected workflow or cluster supplies the project folder.</p><p>Plan references, knowledge articles, skills and handoff prompt overrides refuse linked files or folders inside their storage. Replace the link with an ordinary file or folder before saving. The project folder itself can still use a filesystem alias.</p><p>Search and Git views use the workflow folder or a selected worktree registered with its repository. Unrelated or unavailable selections show an error; requests never silently switch to the main tree. Project document actions require a folder known to Arco.</p></>
    ),
    manualSection: 'settings-operator',
  },
  'settings.transport-defaults': {
    title: 'Transport defaults',
    body: (
      <>
        <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported.
          Cascade defaults for per-tab transport toggles. Two independent
          knobs (Codex defaults to app-server; Claude defaults to native):
        </p>
        <ul>
          <li>
            <strong>Claude</strong>: <C>cli</C> per-turn <C>claude</C> spawn
            (full Claude Code feature surface, MCP / hooks / agents) vs{' '}
            <C>native</C> long-lived in-process worker via{' '}
            <C>@anthropic-ai/sdk</C> (operator-armed plan-mode, parallel{' '}
            <C>Task</C> sub-agents, server-side compaction + auto-handoff).
          </li>
          <li>
            <strong>Codex</strong>: <C>exec</C> per-turn spawn vs{' '}
            <C>app-server</C> long-lived per-tab process (structured{' '}
            <C>turn/interrupt</C> cancel and non-destructive{' '}
            <C>turn/steer</C> mid-turn input). Both explicitly enable live web search in Agent tabs; Chat follows its web toggle.
          </li>
        </ul>
        <p>
          Per-tab CONFIG settings override these. Reviewers and handoff seeds
          for Claude and Codex always use CLI or exec regardless of the tab transport. Project-level{' '}
          <C>{'<cwd>/.arco/settings.json'}</C> overrides this global value
          for tabs in that cwd.
        </p>
      </>
    ),
    manualSection: 'config-tab',
  },
  'settings.utility-agent': {
    title: 'Utility agent',
    body: (
      <>
        <p>Fable 5.2 and Mythos 5.2 utility jobs use low effort and extra response space for reasoning. Visible answer limits still apply.</p>
        <p>
          One provider and model for short side jobs outside your workflows, such as summaries. A utility job is
          started by a button you click, has no tools, reads only facts Arco collects, can be cancelled, and shows
          which model answered and the facts it was given. Failed requests explain the cause when available and name the model tried. A reply that is too long or cut off is reported instead of used. Nothing is chosen until you save a choice; a fast,
          low-cost model is suggested but never selected for you.
        </p>
        <p>
          Claude (with Native sign-in), Cursor, Codex, Ollama, LM Studio, llama.cpp, Strata and DeepSeek through Xolotl can serve. For LM Studio, llama.cpp, Strata and DeepSeek, load the chosen model first; these requests never load or switch models. Codex runs as a one-shot read-only session with no MCP servers or web search, and any tool use ends the request.{' '}
          <strong> TEST</strong> sends one fixed request to confirm the choice answers. The facts of every job are
          sent to the chosen provider, and any cost depends on that provider.
        </p>
        <p>
          Where a feature offers <strong>USE UTILITY AGENT</strong> next to its own agent choice, the button only fills
          that choice in; saved choices are never changed for you.
        </p>
      </>
    ),
    manualSection: 'utility-agent',
  },
  'settings.notification-channels': {
    title: 'Notifications',
    body: (
      <>
        <p>Rapid changes to notification switches, Ollama compaction fields and service pins are saved in order. Each edit uses the latest saved values, so a later click does not undo an earlier field change.
          Choose which events notify you and where; desktop and phone alerts are off until you tick them. Events: a turn finished
          (after at least 15 seconds), a turn failed, and waiting for you (a question or an approval). <strong>This computer</strong> shows
          a system notification only while Arco is not the window you are looking at, once per event; clicking it opens
          that tab. REQUEST PERMISSION asks the browser. TEST DESKTOP asks too when the browser has not been asked, sends a test and shows the result beside it: Sent, Blocked (with how to allow it in the site settings), Not allowed, Not supported or Failed. BELL notices for other tabs, and for cluster members other than the one in view, are on by default; use SHOW IN BELL to choose them. Alerts name the tab, or the member and cluster.
        </p>
        <p>
          <strong>Phone</strong> sends a message through an ntfy server and needs no hub. Enter the server, a topic
          (GENERATE makes a private-looking random one) and, for a protected topic, an access token, then press TEST. The
          token is only sent to the server it was saved with; after changing to another server, enter it again. Anyone
          who knows the topic can read its messages. Message text is left out unless you turn it on. An address from{' '}
          <C>ARCO_NTFY_URL</C> is used while none is saved here, except when Arco&apos;s home folder is inside the system
          temporary folder (a test server, for example); an address saved here always works. In a cluster,
          "finished" comes from the director only unless you choose every member. The tab count in the window title,
          such as "(2) ARCO", always shows how many tabs are waiting on you.
        </p>
      </>
    ),
    manualSection: 'notifications',
  },
  'settings.auto-handoff-defaults': {
    title: 'Auto-handoff defaults',
    body: (
      <>
        <p>A refused or incomplete settings reply leaves the previous saved settings active; a save error is reported.
          Starting auto-handoff state for newly-created tabs; off by default. When enabled, a
          tab starts a fresh session at the end of a turn after the set number of compactions
          in one conversation (default 5, 1 to 20). Auto-compaction keeps handling the context
          fill. QUICK is the default mode; a saved per-tab or global written mode remains in
          effect. Settings saved with the earlier WARN and AUTO percentages keep their on or
          off state and use 5 compactions.
         Catalog loading only updates the local picker. The default summarizer stays unpinned until an explicit choice; CLEAR restores the per-tab primary fallback.</p>
        <p>
          The per-tab <strong>AUTO-HANDOFF</strong> control in the CONFIG tab
          always wins: this only seeds tabs that have never been touched.
          Project-level <C>{'<cwd>/.arco/settings.json'}</C> overrides this
          global value for tabs in that cwd.
        </p>
      </>
    ),
    manualSection: 'config-tab',
  },
  'settings.catalog': {
    title: 'Model catalog',
    body: (
      <p>
        Free-form markdown file (<C>~/.arco/models.md</C>) for documenting
        common conventions, preferred models per task type, project notes:
        whatever you want available across workflows. Click <C>EDIT</C> to
        modify; saved to disk on commit.
      </p>
    ),
  },
  'settings.update-action': {
    title: 'Update Arco',
    manualSection: 'arco-updates',
    body: <p>In a global npm install launched through arco start or the per-user service on Linux, macOS or Windows, confirm UPDATE AND RESTART to install the newest release. The updater stages and checks the package before stopping running turns. After restart, check the running version. A page without unsaved work reloads automatically when needed; otherwise RELOAD stays available. Linux source user services also offer the action. Other launch modes show a command to copy for the host. If Arco cannot check the install mode, use RETRY or open Update instructions.</p>,
  },
  'settings.update-result': {
    title: 'Update result',
    manualSection: 'arco-updates',
    body: <p>Reports the update result. A package download failure leaves Arco running. If installation fails, the result reports whether the previous package and service were restored. If recovery fails, keep the snapshot identified in the result. The result appears beside an open update control, or in this separate notice when no update control is open. DISMISS hides this notice. If npm cannot be found, stop Arco and run npm install -g arco-workbench from a terminal where npm works, then start Arco again.</p>,
  },
  'settings.app-updates': {
    title: 'Arco releases',
    manualSection: 'arco-updates',
    body: <p>Shows the running version and latest release. CHECK NOW refreshes release information. Packaged installs check npm. Source and Docker installs check GitHub. A failed check identifies the source and marks any previous release as stale. Use CHECK NOW to retry. Check for new releases controls the automatic check; ARCO_UPDATE_CHECK=0 overrides it. UPDATE AND RESTART is available after confirmation for global npm installs using arco start or the per-user service on Linux, macOS and Windows, and for Linux source user services. No update runs automatically.</p>,
  },
  'settings.app-window-browser': {
    title: 'App window browser',
    manualSection: 'app-window-browser',
    body: <p>Chooses the browser for <code>arco open</code>, the Arco shortcut and the explorer window. Automatic uses the first Chromium-family browser found on this computer. Other installed builds can be chosen from the list, including channels and Brave Origin. Separate installations have separate choices; Automatic preserves the existing first-found preference. Pick a detected browser, or Another program for a program name or full path, then SAVE. The status line shows what the window opens in now and its version when safely available. Discovery never opens a browser window; AppImages and unproven wrappers are not version-probed. A chosen browser that is not found, or that has no app window (Firefox, Safari), falls back to Automatic. <code>arco open --browser &lt;name-or-path&gt;</code> overrides the choice once.</p>,
  },
  'settings.cli-versions': {
    title: 'CLI versions',
    manualSection: 'provider-updates',
    body: (
      <p>
        Shows detected Claude and Codex CLI versions and the Ollama daemon
        version or running state. Provider version checks and update controls
        are available from the Providers menu in the header.
      </p>
    ),
  },
  'settings-panel.close': {
    title: 'Close Settings',
    body: <p>Closes Settings. Changes are saved as they are made, so closing discards nothing. Escape also closes Settings when no field has focus. When Settings was opened from Connections, closing returns there.</p>,
    manualSection: 'settings-operator',
  },
};
