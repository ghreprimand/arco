import type { Section } from '../../components/UserManual/manualTypes';
import { Code, Note, Table, Sub} from '../../components/UserManual/components';

export const configuration: Section[] = [
  {
  id: 'settings-providers',
  group: 'Configuration',
  title: 'Settings - providers',
  body: (
  <>
  <p>A refused or incomplete global settings response leaves the previous settings and appearance active and reports a save error. SAVE AS DEFAULTS reports success only after a valid reply.</p>
  <p>
  The <Code>⚙ SETTINGS</Code> modal is the operator-global config surface;
  use its provider list to enable providers and sign in. Per-workflow config
  lives in the CONFIG tab on the right pane.
  </p>
  <p>Sign-in, status and endpoint controls for a provider appear under Authentication only while that provider is switched on in Enabled providers. Switching it off hides them and keeps its saved settings and sign-in. GitHub and the Ollama compaction utility model always stay visible, and the Ollama endpoint stays visible while an enabled Ollama utility model is configured.</p>
  <p>On Windows and macOS, with Antigravity CLI on, a note says Gemini for Research is available only on Linux with the research sandbox.</p>
  <p>In Connections, clear <strong>Model server address</strong> and choose <strong>Save endpoint</strong> to restore the runtime default. Other Ollama options stay saved. Use <strong>Test connection</strong> to check the resulting address.</p>
  <p>Antigravity CLI 1.5.15 or later keeps a turn open for its sub-agents. Update from the Versions menu if an older version is installed. A sub-agent's own tool calls are not shown over ACP and are not gated by SAFE permission requests.</p>
  <Sub>Claude Native sub-agents</Sub>
  <p>Open Settings - Agents and clusters - Claude Native sub-agents. About this setting includes help for each of the four controls.</p>
  <p>Settings - Agents and clusters and the tab's CONFIG panel offer Maximum running at once (default 4), Maximum starts per turn (default 8), Sub-agent model, and Background sub-agents (Allowed by default, or Off). Both limits apply to existing installs on the next parent turn. Blank tab limits inherit Settings; blank Settings limits use 4 and 8.</p>
  <p>Agent's choice keeps the existing rule: use the parent's model unless the agent requests another. Choosing a catalog model overrides that request. A tab can inherit the Settings model or explicitly choose Agent's choice. Unavailable selections are refused. Limits do not bound token use or spending.</p>
  <p>Allowed Background sub-agents lets the agent start a child with run_in_background and keep working; Off makes every call wait. STOP, the row's CANCEL and closing the tab end background children; a new message does not. A server restart also ends them: their rows read Stopped by restart, and the agent is told with the next message that their results were not received.</p>
  <p>Before a batch would exceed four starts in one turn or use a model with an unknown relative cost, Arco asks once. Choose ALLOW, ALLOW ON ANOTHER MODEL or DENY. The selected model applies only to that batch. All open pages share the decision. STOP cancels the question. A service restart closes an unanswered approval; no child starts from it.</p>
  <p>Admitted extra tasks show QUEUED and wait without starting a child. Calls beyond the turn budget are refused. Cancelling queued work releases its reserved place; started children count even when cancelled. Task rows retain their model after reload. The waiting strip counts pending sub-agents; CANCEL TURN stops them all. Individual CANCEL also works while queued.</p>
  <p>Its Task result tells the parent that the operator cancelled the sub-agent, to count it as cancelled, and not to start a replacement unless requested. This is an instruction to the model.</p>
  <p>These controls are enforced by Arco for Claude Native Agent tabs outside clusters. Claude CLI, Codex, Cursor and Antigravity manage their own sub-agents; Native settings do not enforce limits there. Local providers have no built-in Arco sub-agent runner. Chat, cluster members and depth-capped Task children cannot start Native Task children.</p>
  <Sub>Claude sign-ins</Sub>
  <p>
  <strong>Claude</strong> has two separate sign-ins, grouped at the top of the
  provider list with Codex and Cursor. Signing in to one does not sign in to
  the other.
  </p>
  <ol>
  <li>
  <strong>CLAUDE NATIVE (DEFAULT)</strong> comes first, because Native is the
  default transport for new work.
  </li>
  <li><strong>CLAUDE CLI (ANTHROPIC)</strong> comes second.</li>
  </ol>
  <p>
  Welcome and Connections report Claude as connected only when the selected
  transport can be used. With Native selected and no Native credentials, they
  show Native: sign-in needed.
  </p>
  <ul>
  <li>SIGN IN FOR NATIVE connects Default. ADD NATIVE ACCOUNT creates a separate sign-in.</li>
  <li>Use Claude CLI instead is offered when the CLI is signed in.</li>
  </ul>
  <Sub>Which providers start enabled</Sub>
  <p>
  On a new home, detected Claude, Codex and Cursor sign-ins and detected
  Ollama, LM Studio and llama.cpp runtimes are enabled. Strata and DeepSeek
  through Xolotl start off. Detection does not guarantee a model is ready.
  </p>
  <p>
  A successful explicit check in Connections enables that provider. Existing
  settings and choices are preserved; each provider can be toggled here.
  </p>
  <Sub>Per-provider rows</Sub>
  <ul>
  <li>
  <strong>Toggle</strong> - disable a provider entirely. Disabled providers
  don&apos;t appear in workflow creators or Handoff/Spawn dialogs.
  </li>
  <li>
  <strong>Auth state</strong> - green LIVE chip when authed.{' '}
  <Code>LOG IN</Code> for account providers when not;{' '}
  <Code>CHECK SERVER</Code> for local runtimes when the server is unreachable.
  </li>
  <li>
  <strong>Sub-line</strong> - for normal providers: email / org / plan. For
  Ollama: daemon up + N models installed. Strata shows configured models
  available on demand; LIVE does not prove weights are currently in VRAM.
  </li>
  </ul>
  <p>
  Claude has two auth surfaces: CLI auth and Claude Native OAuth. Ollama,
  llama.cpp, LM Studio, Strata and DeepSeek through Xolotl have no sign-in;{' '}
  <Code>CHECK SERVER</Code> explains starting the local service and checking
  its endpoint address.
  </p>
  <p>For Codex, <strong>Status unknown</strong> means the CLI could not
  confirm the sign-in. Choose <strong>Check connection</strong> under Codex in
  Connections. The default account and named profiles show separate results.
  You can still use <Code>LOG IN</Code> when needed.</p>
  <Sub>Settings layers</Sub>
  <p>Settings cascade in this order, later layers overriding earlier ones:</p>
  <ol>
  <li>Defaults.</li>
  <li><Code>~/.arco/settings.json</Code>.</li>
  <li><Code>&lt;cwd&gt;/.arco/settings.json</Code>.</li>
  <li>Per-workflow CONFIG.</li>
  </ol>
  <p>
  Project settings deep-merge nested objects and replace arrays; edits are
  watched live. State lives under <Code>.arco/</Code> and environment
  variables use the <Code>ARCO_</Code> prefix.
  </p>
  </>
  ),
  },
  {
  id: 'settings-themes',
  group: 'Configuration',
  title: 'Settings - themes',
  body: (
  <>
  <p>Switching themes clears optional colors from the previous palette. Independent preferences, such as crisp text, stay as chosen.</p>
  <p>
  Themes change the workbench colors, fonts and background effects. Switching
  is instant; no reload is needed, and all components re-render with the new
  tokens.
  </p>
  <p>
  Themes swap CSS vars on <Code>:root</Code>. The active theme is persisted
  to localStorage and applied <em>synchronously</em> at boot to avoid a flash
  of default colors.
  </p>
  <Sub>Panel render styles</Sub>
  <ul>
  <li>
  <strong>CSS hairlines</strong> - most themes. Crisp 1px borders, classic
  cyberpunk look.
  </li>
  <li>
  <strong>Rough.js excalidraw</strong> - wobbly hand-drawn-style borders
  using lazy-loaded roughjs. The border redraws on resize and follows the active-state accent. Bundle only grows when a rough theme is picked.
  </li>
  </ul>
  <Sub>Families and defaults</Sub>
  <p>
  New homes ship Phosphor <strong>Electric Blue</strong> and the{' '}
  <strong>Victor Mono</strong> font pack at 110% interface scale. Existing homes keep their scale,
  including the former 100% default; a saved theme or font pack is left alone.
  Reset to default in Appearance deliberately selects 110%. An upstream theme-id alias is accepted
  so a copied home keeps its Classic theme.
  </p>
  <ul>
  <li>Arco Classic retains 43 selections, including provider-auto.</li>
  <li>
  Arco Phosphor adds 68 namespaced Phosphor palettes under a separate family,
  with category/search navigation.
  </li>
  <li>
  The separate <strong>font-pack override</strong> (29 packs) keeps one
  theme&apos;s color/shader palette while substituting display, body, and
  code typography from another pack.
  </li>
  </ul>
  <Sub>Phosphor options</Sub>
  <p>
  Phosphor is styling only: the workbench layout and contents stay in place.
  </p>
  <ul>
  <li>Glow softness defaults to 50% (0 removes glow; 100 is the Arco reference).</li>
  <li>Effects off removes decoration.</li>
  <li>Crisp text disables glyph emission, including the wordmark.</li>
  <li>Reduced motion retains static glow, glass and raster.</li>
  <li>Text/background brightness and frosted-surface overrides remain available.</li>
  <li>Phosphor effects off overrides frost without deleting its saved preference.</li>
  </ul>
  <Sub>Layout</Sub>
  <p>
  <strong>Layout</strong> (Appearance) offers Automatic, Standard, Compact and
  Narrow. Automatic picks by window width: Narrow under 1200, Compact from 1200,
  Standard from 1380 (interface pixels: browser viewport width divided by the
  Arco text scale).
  Fixed choices apply at every width. The top-bar layout switch cycles them.
  The choice is kept in this browser only.
  </p>
  <Sub>Message box size</Sub>
  <p>
  <strong>Message box size</strong> (Appearance) sets how tall every message
  box starts: Small (default, one line), Medium or Large. The box still grows
  with the text. The choice is kept in this browser only.
  </p>
  </>
  ),
  },
  {
  id: 'theme-inspirations',
  group: 'Configuration',
  title: 'Theme inspirations',
  body: (
  <>
  <p>
  Each Classic theme is a deliberate reference, not just a color swap. This
  list explains what each one evokes, to help pick a theme for the work at
  hand.
  </p>
  <p>
  Tokens, fonts, glyphs, and the background shader together evoke a register
  the operator can step into. Phosphor palettes share one presentation and
  change colors only.
  </p>
  <p>
  The list covers the original design-led themes in the order they appear in
  Settings. A handful of later additions (Cute, Forest, Ocean, Lavender, Ume,
  Copper, Everforest, Arco Jungle, Arco Default, Unfinished Works) ship in the
  registry but aren&apos;t catalogued here.
  </p>
  <dl style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
  <div>
  <dt><strong>Matrix</strong> - phosphor terminal</dt>
  <dd>
  The Wachowskis&apos; falling-glyph cascade reframed as a working register.
  Green CRT phosphor on pitch black, scanlines, tube vignette, a per-column
  glitch-flash to keep the field alive. A Classic theme that still says
  &quot;the machine is doing something&quot; without being ambient.
  </dd>
  </div>
  <div>
  <dt><strong>Sentinel</strong> - operator on shift</dt>
  <dd>
  Built on a night-shift console idiom: a quiet console with corner
  status diamonds that pulse faster as tension rises. Steel-blue calm
  tinting toward red under load, heavy vignette, amber corner markers.
  For long uptimes when the work should feel <em>watched over</em> rather
  than only typed into.
  </dd>
  </div>
  <div>
  <dt><strong>Cherenkov</strong> - through the cooling pool</dt>
  <dd>
  Cherenkov radiation: the blue glow charged particles emit when they
  exceed the speed of light in water. The shader is what staring down into
  a reactor&apos;s spent-fuel pool would show - domain-warped caustic ribbons
  and slow rising bubbles, viewed from above the surface.
  </dd>
  </div>
  <div>
  <dt><strong>Infrared</strong> - false-color thermogram</dt>
  <dd>
  The matplotlib <em>turbo</em> colormap (black, indigo, magenta, amber,
  near-white) piped over a slow noise field. Heat bleeding through
  chrome. Comes out of FLIR / surveillance imagery and the 1980s
  military-tech publication aesthetic.
  </dd>
  </div>
  <div>
  <dt><strong>Aurora</strong> - arctic night sky</dt>
  <dd>
  The polar starfield. An earlier pass painted ribbons across the upper
  third; those are gone now because they read as a glowing wash over
  chat. What remains is the part that still feels <em>north</em> - a dense
  field of twinkling pinpricks, a small fraction tinted aurora-green or
  magenta.
  </dd>
  </div>
  <div>
  <dt><strong>Nebula</strong> - Hubble deep field</dt>
  <dd>
  The diffuse nebular cloud was removed for the same reason as Aurora&apos;s
  ribbons. What&apos;s left is the part that gives the deep field its weight:
  dense pinpricks shimmering on near-black, with a small fraction tinted
  violet/cyan to carry the palette.
  </dd>
  </div>
  <div>
  <dt><strong>Sonar</strong> - WWII ASDIC display</dt>
  <dd>
  The U-boat hunt period: a polar grid with a rotating sweep wedge and
  persistent contact returns. The sweep period shortens with workflow
  tension. Tight, slow, deliberate - built for the register where listening
  matters more than acting.
  </dd>
  </div>
  <div>
  <dt><strong>Seismograph</strong> - pen-and-paper trace</dt>
  <dd>
  Long-form continuous monitoring: the kind of slow line a drum recorder
  draws across a roll of paper for hours, occasionally jagged. For work
  where the signal is what was missed during the calm.
  </dd>
  </div>
  <div>
  <dt><strong>Kintsugi</strong> - gold-vein lacquer</dt>
  <dd>
  The Japanese craft of repairing broken pottery with gold seams - the
  breakage becomes the most beautiful part. Worley feature-point edges
  produce slowly breathing crack lines on dark urushi lacquer. A theme
  about working through what&apos;s already cracked.
  </dd>
  </div>
  <div>
  <dt><strong>Cicada</strong> - cryptic data stream</dt>
  <dd>
  Named after Cicada 3301 - the unsolved internet ARG that ran 2012-2014
  with cryptographic puzzles posted to imageboards. The shader is an
  LCD-style cell grid that reads like a hex dump without being characters;
  rare flash-white cells stand in for anomalies.
  </dd>
  </div>
  <div>
  <dt><strong>Tarkovsky</strong> - Stalker / Mirror register</dt>
  <dd>
  35mm projection of the Zone. Slow vertical scan bands drifting down the
  frame, heavy luminance-aware grain, sepia pulled up in shadows. For
  contemplative work where the room should feel like a film held up to the
  light.
  </dd>
  </div>
  <div>
  <dt><strong>Night City</strong> - aerial sleeping grid</dt>
  <dd>
  An overhead view of a city at night, abstracted. Lit windows inside
  block tiles, faint streets between them, traffic dots scrolling on a
  few specific thoroughfares. Cyberpunk-adjacent but geographic rather
  than neon - the city as map, not signage.
  </dd>
  </div>
  <div>
  <dt><strong>Abyssal</strong> - marine snow</dt>
  <dd>
  &quot;Marine snow&quot; is the continuous shower of organic detritus that falls
  through the deep ocean below the photic zone. The shader is bioluminescent
  particles drifting downward under a faint horizontal current. Quiet
  register for thinking time.
  </dd>
  </div>
  <div>
  <dt><strong>Voyager</strong> - engineering schematic</dt>
  <dd>
  The NASA Voyager probe and what surrounded it: sparse parallax stars
  with engineering-blueprint ghosts drifting through. References both the
  probe&apos;s plaque and the technical-drawing register of late-70s JPL.
  </dd>
  </div>
  <div>
  <dt><strong>Noir</strong> - film noir</dt>
  <dd>
  Pure black-and-white luminance, with crimson reserved as the only
  chromatic accent - used for danger states. The shader is just film
  grain and a static corner vignette. The theme where the red <em>means
  something</em> because nothing else is colored.
  </dd>
  </div>
  <div>
  <dt><strong>Midnight Tokyo</strong> - rain on glass</dt>
  <dd>
  Originally rain over a neon bokeh field; the bokeh was removed for the
  blob-cleanup pass. What&apos;s left is what carries the city anyway - wide
  translucent streaks tinted into the cold magenta/cyan palette, with the
  tokens doing the heavy lifting.
  </dd>
  </div>
  <div>
  <dt><strong>Arrakis</strong> - Dune / heat haze</dt>
  <dd>
  Slow horizontal shimmer plus fine sand grain. Sietch register: the
  register for writing in a desert at noon, where the act of looking
  costs something. Warm sand palette, no cool tones.
  </dd>
  </div>
  <div>
  <dt><strong>Oscilloscope</strong> - the tube itself</dt>
  <dd>
  Not a Lissajous figure or a beam trace - the <em>physical CRT tube</em>:
  barrel-distorted glass, fine scanline texture, bezel vignette. What the
  old test equipment looks like before it is turned on. Glow on UI text
  comes from CSS text-shadow, gated by data-attribute.
  </dd>
  </div>
  <div>
  <dt><strong>Concrete</strong> - brutalist surface</dt>
  <dd>
  Static aggregate speckle plus a slow vertical cast-shadow drift.
  Architectural register: Béton Brut, raw fairface concrete, the buildings
  that meant something specific in 1965 and were supposed to age into
  meaning more.
  </dd>
  </div>
  <div>
  <dt><strong>Cassette Futurism</strong> - 1970s Moog studio</dt>
  <dd>
  Tape decks, patch bays, walnut. A warm bottom gradient (tube-amp filament
  glow reflecting off the deck) plus fine horizontal tape grain drifting
  right-to-left, like magnetic tape passing a head. The VU-meter glow that
  earlier sat in the corner has been removed.
  </dd>
  </div>
  <div>
  <dt><strong>Bloodmoon</strong> - atmospheric dread</dt>
  <dd>
  Slow corner haze plus a rare film-leader wash that bursts maybe once
  every 30 seconds. The &quot;blood-moon&quot; reference is total-lunar-eclipse
  red - the moon stays in the sky but the color shifts toward something
  wrong. Reads as ambient dread without actively moving the eye.
  </dd>
  </div>
  <div>
  <dt><strong>Stealth</strong> - carbon-fiber weave</dt>
  <dd>
  Anisotropic carbon-fiber texture, dark and technical. Military-aerospace
  finish - F-117, Stealth bomber spec sheets. Quiet, weighty, no
  animation that competes with the work.
  </dd>
  </div>
  <div>
  <dt><strong>DSKY</strong> - Apollo Guidance Computer</dt>
  <dd>
  The DSKY (Display &amp; Keyboard) inside the Apollo command module:
  electroluminescent green segments, heavy bezel, supply-ripple flicker.
  The earlier giant central EL bloom has been replaced with structural
  raster bands so the panel reads as lit without painting an orb.
  </dd>
  </div>
  <div>
  <dt><strong>Amber CRT</strong> - the other phosphor</dt>
  <dd>
  Counterpart to Matrix: instead of P1 green, the older P3 amber/orange
  phosphor used in 1980s monochrome terminals (IBM 3279, Apple Monitor
  ///). The accountant console, the payroll mainframe, the register where
  terminal text was a profession.
  </dd>
  </div>
  <div>
  <dt><strong>Braun</strong> - Dieter Rams</dt>
  <dd>
  Industrial-design minimalism - Rams&apos; &quot;Less, but better.&quot; White paper,
  orange accent, no shader effects fighting the typography. The theme for
  when the application should disappear and leave only the words.
  </dd>
  </div>
  <div>
  <dt><strong>Blueprint</strong> - drafting paper</dt>
  <dd>
  Cyan/white architectural drafting register. Gridlines, paper-fiber
  texture, pen-and-ink. For early-stage design where the work is &quot;what
  should this be&quot; more than &quot;what is it doing right now.&quot;
  </dd>
  </div>
  <div>
  <dt><strong>Dark Academia</strong> - old library ink</dt>
  <dd>
  Cream paper, sepia darks, deep amber accents, fine pen-and-ink texture.
  The aesthetic of being deep in a stack at the back of a research library
  - long-form, slow, deliberate.
  </dd>
  </div>
  <div>
  <dt><strong>Solar Paper</strong> - watercolor on cream</dt>
  <dd>
  Hand-drawn register on warm paper. Soft watercolor wash, no hard
  boundaries. The lightest theme - for moments when the work is more
  imaginative than technical.
  </dd>
  </div>
  <div>
  <dt><strong>Holographic</strong> - iridescent foil</dt>
  <dd>
  The color shift on holographic foil and oil slicks: the same surface
  reads pink, cyan, gold depending on viewpoint. Chromatic plays in the
  tokens; the shader is restrained so the color identity carries the theme.
  </dd>
  </div>
  <div>
  <dt><strong>Frutiger Aero</strong> - mid-2000s optimism</dt>
  <dd>
  The aesthetic that runs from Windows Vista&apos;s glassy chrome through Web
  2.0 product launch pages: glossy, glowing, faintly aquatic, hopeful.
  Names after the typeface that was everywhere in that era.
  </dd>
  </div>
  </dl>
  </>
  ),
  },
  {
  id: 'settings-operator',
  group: 'Configuration',
  title: 'Settings - operator name & catalog',
  body: (
  <>
  <p>A refused or incomplete global settings response leaves the previous settings and appearance active and reports a save error. SAVE AS DEFAULTS reports success only after a valid reply.</p>
  <p>
  Operator name, skills and handoff prompts are global operator surfaces
  edited from Settings. Use them for context that should apply across
  workflows. The catalog is a separate notes file for your own reference.
  </p>
  <p>Project skills, handoff prompt overrides and active-folder suggestions follow the selected workflow or cluster. A selected cluster uses its shared project folder without requiring a member tab.</p>
  <Sub>Operator name and catalog</Sub>
  <p>
  <strong>Operator name</strong> is the label that replaces the generic{' '}
  <Code>&gt; OPERATOR</Code> prefix in chat. Useful when a name or project
  codename should appear in the rendered transcript that feeds handoff seeds.
  </p>
  <p>
  The <strong>catalog</strong> is a free-form markdown notes file for your own
  reference. Arco does not read it into the workflow creator or any prompt.
  Edit it from Settings (saved to disk; the editor is a plain textarea).
  </p>
  <Sub>Skills</Sub>
  <p>
  <strong>Skills</strong> are managed in Settings &gt; SKILLS and stored as
  folders with a <Code>SKILL.md</Code> under project <Code>.arco/skills/</Code>{' '}
  or global <Code>~/.arco/skills/</Code>. Supported providers receive a compact manifest each turn and can read skill
  bodies with normal file tools. Antigravity CLI receives the available list on
  its first turn.
  </p>
  <p>From the composer:</p>
  <ul>
  <li><strong>APPLY ONCE</strong> inlines one body into the next work turn, including in Gemini Agent tabs and cluster members. Choices stay with the tab across navigation; EDIT merges restored choices, and an accepted send clears them.</li>
  <li>
  <strong>PIN TO TAB</strong> keeps reapplying the current body every turn
  until its visible chip is removed.
  </li>
  <li>
  Under <strong>BUILT-IN</strong>, skills shipped with Arco offer{' '}
  <strong>RUN</strong> and <strong>EDITABLE COPY</strong>; see Skills.
  </li>
  </ul>
  <p>Importing, updating, turning off, moving and sharing skills: see Skills.</p>
  <Sub>Handoff prompts</Sub>
  <p>
  <strong>Handoff prompts</strong> are editable from Settings. Project-level
  overrides live under <Code>&lt;cwd&gt;/.arco/</Code> and can customize the
  original-worker and fresh-summarizer handoff seed prompts without changing
  code. Quick handoff does not use a writer prompt.
  </p>
  </>
  ),
  },
  {
  id: 'skills',
  group: 'Configuration',
  title: 'Skills - import, update, on/off, move and share',
  body: (
  <>
  <p>Folder skill imports and updates refuse protected source folders, including aliases that point to private application or credential storage. Protected files within a source folder are also refused. Choose an ordinary skill source folder.</p>
  <p>The composer agent-skill section shows discovery progress and failures for supported providers. Reopen the menu to try discovery again after a failure.</p>
  <p>
  A skill is a folder with a <Code>SKILL.md</Code> (name and description at the
  top, then the instructions) and any files it refers to. Settings &gt; SKILLS
  lists project and global skills. Descriptions can be up to 300 characters. Each row shows the extra files, where an
  imported skill came from, and skill names its text mentions that are not
  installed, such as "Refers to release-notes, not installed".
  </p>
  <p>UPDATE checks every installed file against its REVIEW snapshot before replacing the folder. A later local edit refuses the update and remains intact. REVIEW again before applying.</p>
  <p>Quotes and backslashes in skill names and descriptions survive repeated edits. IMPORT, MOVE, DUPLICATE and new skill creation keep collision suffixes within the 64-character folder-name limit.</p>
  <p>While a turn runs, skill activity appears below the conversation header. The selected member's skill name or count appears first. When only other members have activity, the summary shows their number. Open the control for the full names. Press Escape or tap outside to close.</p>
  <p>Applied means Arco delivered the skill text; Loaded means Arco observed a successful Read of a known Arco skill file. A marker stays in the conversation after the turn and after reload.</p>
  <p>Claude Native and Gemini report completed file reads. Other provider paths may not report a successful read, including Codex shell commands. Local provider mid-turn steering does not currently report a delivery confirmation for Applied. Listing a skill does not mean it was loaded.</p>
  <Sub>Pin to a tab, cluster or role</Sub>
  <p>In Settings &gt; SKILLS, PIN TO TAB selects an Agent tab. PIN TO CLUSTER
  selects a cluster and All members or one role. A custom role must match its
  saved text exactly. Project skills stay within their project; global skills
  can be pinned anywhere. Full text is added on the next work turn for matching members, including on Gemini.</p>
  <p>The active tab or its cluster is selected when eligible. After a pin is
  saved, Settings names the skill, destination and role.</p>
  <p>The cluster SKILLS button beside EFFICIENCY shows the configured count.
  Open it to see sources, scope and availability. ADD SKILL pins an available skill to all members or one role; UNPIN removes a pin. New and replaced
  members inherit the cluster's pins. A member's composer shows FROM CLUSTER;
  its direct tab pins remain separate. Only the operator can pin or unpin.</p>
  <p>Tab, cluster and matching role pins share a limit of 12 unique skills and
  64 KiB of text. Duplicate references apply once. Additions over the limit are
  refused with a reason. Running turns keep their existing instructions.
  There are no default pins or Standing skills row during creation.</p>
  <p>Missing, moved, deleted or off skills are skipped and remain visible for
  removal. Edits take effect next turn; an enlarged skill that no longer fits
  is reported in the conversation. Pinning project text applies it even with
  project trust off. To pin a built-in, first save an EDITABLE COPY as a project
  or global skill.</p>
  <Sub>Built-in skills</Sub>
  <p>Built-ins are on by default. Settings lists each with an OPERATOR or MODEL
  badge and can turn each off. A project or
  global skill with the same name replaces the built-in. EDITABLE COPY saves
  the skill and its supporting files for editing. To run a built-in, use RUN
  in the composer. Architecture review also accepts{' '}
  <Code>/improve-codebase-architecture</Code>.</p>
  <ul>
    <li><Code>Architecture review</Code> - Use when looking for places where the code is harder to change than it needs to be; the agent reports candidates and changes no code.</li>
    <li><Code>grill-me</Code> - Use for a relentless interview to sharpen a plan or design.</li>
    <li><Code>grill-with-docs</Code> - Use for that interview while also recording glossary terms and decisions.</li>
    <li><Code>wait-what</Code> - Use when the last message did not land and needs a re-pitch.</li>
    <li><Code>retro</Code> - Use to run a retrospective on a coding session.</li>
    <li><Code>code-review</Code> - Review a specific diff against project standards and a supplied spec or linked board task and plan. The agent reports findings without changing files.</li>
    <li><Code>Creative writing critique</Code> - Agents can discover this skill when it is enabled. To run it yourself, give the conversation a passage or file to review and any voice samples you approve. Choose SKILLS, BUILT-IN, then RUN beside Creative writing critique. It suggests small edits to prose, scripts, branching dialogue and site copy without changing the original.</li>
    <li><Code>grilling</Code> - Use when stress-testing a plan, decision or idea (model-invoked).</li>
    <li><Code>domain-modeling</Code> - Use when discussing terminology or writing or editing a glossary or ADR (model-invoked).</li>
    <li><Code>proportionate-testing</Code> - Arco's MODEL skill for choosing how much to test: one test per real fault, one happy-path browser check per journey, and approval before new suites, gates, tooling or CI checks. It sets scope; tdd describes how to write one test. The operator's instructions take priority.</li>
    <li><Code>tdd</Code> - Use for test-first feature or bug work (model-invoked).</li>
    <li><Code>diagnosing-bugs</Code> - Use for hard bugs or performance regressions (model-invoked).</li>
    <li><Code>codebase-design</Code> - Use when designing or deepening module interfaces, seams or testability (model-invoked).</li>
    <li><Code>prototype</Code> - Use when answering a design question with a throwaway logic or UI prototype (model-invoked).</li>
    <li><Code>writing-for-agents</Code> - Use when creating or editing skills, AGENTS.md or CLAUDE.md (model-invoked).</li>
  </ul>
  <p>Public project files must exclude private material. These skills do not
  stage or commit project files. Third-party license terms ship with Arco.</p>
  <Sub>IMPORT</Sub>
  <p>
  <strong>IMPORT</strong> (also in the composer SKILLS menu) takes a public
  GitHub link to a skill folder or its <Code>SKILL.md</Code>, a folder on this
  computer, or a zip file. <strong>REVIEW</strong> lists every file with its
  size and runs the security check on each text file. Nothing is fetched before
  REVIEW and nothing is saved before <strong>IMPORT</strong>.
  </p>
  <p>
  Imported files keep their folders but never executable bits; hidden files are
  left out. Limits: 64 files, 512 KB per file, 2 MB in total. The source, with
  the GitHub commit, is recorded next to the skill.
  </p>
  <Sub>UPDATE, TURN OFF, MOVE, DUPLICATE</Sub>
  <p>
  <strong>UPDATE</strong> fetches an imported skill's source again and shows a
  diff per file, with the security check, before <strong>APPLY UPDATE</strong>.{' '}
  <strong>TURN OFF</strong> keeps a skill but leaves it out of the agent's list,
  tab pins and the SKILLS menu. <strong>MOVE TO GLOBAL</strong> or{' '}
  <strong>MOVE TO PROJECT</strong> moves the folder; <strong>DUPLICATE</strong>{' '}
  copies it under a new name.
  </p>
  <Sub>SHARE WITH REPOSITORY</Sub>
  <p>
  Project skills live in <Code>.arco/skills/</Code>, and Git ignores{' '}
  <Code>.arco</Code>. <strong>SHARE WITH REPOSITORY</strong> lists the files that
  would become visible to Git, then adds an exception for that one skill to{' '}
  <Code>.arco/.gitignore</Code>. Arco does not stage or commit. A public project
  gets a warning first.
  </p>
  <p>
  If Git still ignores the files after that (a project <Code>.gitignore</Code>{' '}
  line, or a global ignore file on this computer), SHARE refuses, names the
  rule and leaves <Code>.arco/.gitignore</Code> unchanged.
  </p>
  <p>
  A shared skill that is committed raises no project-state notice. STOP
  TRACKING leaves its files tracked, and RESTORE IGNORE FILE keeps its
  exception lines.
  </p>
  </>
  ),
  },
  {
  id: 'config-tab',
  group: 'Configuration',
  title: 'Per-workflow CONFIG tab',
  body: (
  <>
  <p>Workflow CONFIG reports a metadata write failure as a temporary change in the running tab. The change may be lost after restart; retry the save after storage is available. Auto-compaction retains its previous policy if its save fails.</p>
  <p>A combined north-star and goal-run update validates the new goal before changing settings. Clearing the goal while arming a run is refused. Fresh workers, replacements and Native Task children keep the standing goal but start without an armed run.</p>
  <p>In a cluster, changing the CONFIG member resets the INDEX PATH draft to that member. ATTACH and Re-index now use the path displayed for the selected member.</p>
<p>
  The CONFIG tab in the right pane holds settings for one workflow. Use it to
  change model, effort, transport and safety controls without rotating the
  session.
  </p>
  <p>The global default fresh summarizer stays unpinned until an explicit picker choice. Opening Settings or loading a model catalog does not save a pin. CLEAR restores the per-tab primary fallback.</p>
  <Sub>Model and effort</Sub>
  <p>
  <strong>MODEL</strong> - same provider, different model. Affects the next
  turn.
  </p>
  <ul>
  <li>
  Claude tabs read from the live Anthropic <Code>/v1/models</Code> catalog
  (hourly cache) and gate per-model effort options on the catalog&apos;s
  reported support.
  </li>
  <li>
  Codex tabs read from the live <Code>codex app-server model/list</Code>{' '}
  catalog (hourly cache); the picker shows each model&apos;s one-line
  description as a tooltip. If the Codex CLI is missing, the picker uses its
  last available catalog or its fallback list, and the server keeps running.
  </li>
  <li>
  Strata lists its prepared local profiles and loads the selection for
  the next message while keeping the conversation; one profile is resident at
  a time.
  </li>
  </ul>
  <p>
  <strong>EFFORT</strong> - same model, different reasoning budget. The levels
  are provider-specific:
  </p>
  <Table
  headers={['Provider', 'Effort levels']}
  rows={[
  ['Claude', <Code key="c">low/medium/high/xhigh/max</Code>],
  ['Codex', <>Follows the selected model&apos;s live catalog. GPT-6 Astra and Sol offer <Code>low/medium/high/xhigh/max/ultra</Code>; Luna stops at <Code>max</Code>; older GPT-5.x models expose fewer levels.</>],
  ['Ollama', <><Code>low</Code> (thinking off) plus whatever thinking levels the model advertises, for example <Code>low/medium/xhigh</Code> on qwen3.8. Falls back to <Code>low/high</Code> for models without levels.</>],
  ['Strata', <><Code>none/low/medium/high</Code>. None disables reasoning; high maps to Qwen xhigh.</>],
  ['llama.cpp, LM Studio', <><Code>low/high</Code> as a thinking toggle.</>],
  ]}
  />
  <p>
  Codex efforts map 1:1; a level the model doesn&apos;t support is clamped
  down to its highest supported one.
  </p>
  <Sub>Transport and modes</Sub>
  <p>
  <strong>TRANSPORT</strong> (Claude) - <Code>cli</Code> per-turn{' '}
  <Code>claude</Code> spawn vs <Code>native</Code> long-lived in-process worker
  via <Code>@anthropic-ai/sdk</Code>. New homes default to{' '}
  <Code>native</Code>; project and per-tab settings can select either.
  </p>
  <ul>
  <li>
  Native unlocks operator-armed plan-mode, parallel <Code>Task</Code>{' '}
  subagents, server-side compaction, and auto-handoff.
  </li>
  <li>
  Reviewers and handoff seeds always run on <Code>cli</Code> regardless of
  this toggle.
  </li>
  </ul>
  <p>
  <strong>ULTRACODE</strong> (Claude, sticky toggle below TRANSPORT) - the same
  deep multi-agent mode as <Code>ultracode</Code> in the Claude CLI. While on,
  every turn Claude authors a <Code>Workflow</Code> that fans out a fleet of
  subagents (find, verify, synthesize) which the harness runs in the
  background.
  </p>
  <ul>
  <li>
  The WorkflowTool lives only in the <Code>claude</Code> binary, so ultracode
  forces the <Code>cli</Code> transport and pins <Code>xhigh</Code>. The
  selected base transport is preserved and restored when turned off.
  </li>
  <li>
  Stays on across turns (and restart) until flipped off; takes effect next
  turn; reversible.
  </li>
  <li>
  A background workflow reports an early &quot;launched&quot; checkpoint, then
  the real synthesis. Arco coalesces to the synthesis and surfaces checkpoints
  as progress notices.
  </li>
  <li>
  The full Workflow script shows inline in the Activity tab; per-subagent
  detail lives in the harness workflow journal.
  </li>
  <li>
  Can also be armed at tab creation (the <Code>⚡ ULTRACODE</Code> box).
  </li>
  </ul>
  <Note kind="warn">
  Ultracode runs a fleet of agents <strong>unattended with full system access
  and spends heavily</strong> - a per-turn cost.
  </Note>
  <p>
  <strong>TRANSPORT</strong> (Codex) - <Code>exec</Code> per-turn spawn vs{' '}
  <Code>app-server</Code> long-lived per-tab process.
  </p>
  <ul>
  <li>
  App-server unlocks structured <Code>turn/interrupt</Code> cancel and
  non-destructive <Code>turn/steer</Code> mid-turn input.
  </li>
  <li>
  Reviewers and handoff seeds always run on <Code>exec</Code> regardless.
  </li>
  <li>
  A one-shot warning fires the first time a tab flips to app-server.
  </li>
  </ul>
  <p>
  <strong>CONTEXT WINDOW</strong> (Codex) - <Code>MAX</Code> (default) vs{' '}
  <Code>STANDARD</Code>. MAX asks Codex for the largest window the selected
  model + account accepts, read live from that account&apos;s model cache
  rather than a pinned number. STANDARD leaves Codex at its conservative
  default.
  </p>
  <ul>
  <li>Each button shows the effective size.</li>
  <li>
  Takes effect next turn on exec and app-server (an app-server child recycles
  and resumes the same thread).
  </li>
  <li>
  The CTX readout in the worker header prefers Codex&apos;s own reported
  window; missing catalog metadata falls back to Codex defaults.
  </li>
  </ul>
  <Sub>Output and thinking</Sub>
  <p>
  <strong>OUTPUT STYLE</strong> (not offered for Antigravity) - adds a fixed instruction on
  how replies are written:
  </p>
  <ul>
  <li><Code>NORMAL</Code> - no instruction.</li>
  <li><Code>PLAIN</Code> - the default. Clear sentences with articles, short
  where possible, the answer first, one name per thing, no filler, and no
  repeating of earlier messages. The last reply of each turn is complete:
  what was done, what was checked and how, what was found, assumptions,
  risks, what is left and the next step, and anything that needs you.</li>
  <li><Code>TERSE</Code> - the same rules in short sentences of about 20
  words, with no recap or closing summary and one short line per tool
  phase.</li>
  </ul>
  <p>
  A tab without a saved choice uses Plain; a saved Normal stays Normal, and a
  tab saved as Lite before 0.1.5 uses Plain. Both styles keep every negation,
  number and unit, and keep code, commands, paths and error text exact.
  </p>
  <p>
  The style covers chat replies only. Code, comments, commits, docs, plans,
  board tasks and messages to other agents are written in full. Review /
  Handoff / DOCS / GIT always run as <Code>NORMAL</Code> regardless of the
  source tab.
  </p>
  <p>
  <strong>THINKING VISIBILITY</strong> (Claude Native) - adaptive-thinking
  models only; takes effect next turn.
  </p>
  <Table
  headers={['Option', 'Behavior']}
  rows={[
  [<Code key="o">omitted</Code>, 'Default, Claude Code parity. No thinking streamed; quieter transcript.'],
  [<Code key="s">summarized</Code>, "Streams the model's summarized thinking into Activity during long reasoning stretches, so a multi-minute Fable/Opus think isn't total silence."],
  [<Code key="u">updates</Code>, 'Fable 5 / 5.1 / 5.2, Mythos 5.1 / 5.2 and Opus 5.5 only. Requests short progress notes with hidden reasoning. Not guaranteed: a Fable 5.1 acceptance run emitted no notes. Other models treat it as omitted.'],
  ]}
  />
  <p>
  On Opus 5.5 pick <Code>summarized</Code> if Activity goes quiet between tool
  calls. Its progress notes arrive as thinking, which <Code>omitted</Code>{' '}
  hides.
  </p>
  <p>
  <strong>INTERLEAVED THINKING BETA</strong> (Claude Native debug) -
  default-off A/B toggle. Adaptive Claude models already reason between tool
  calls without the legacy interleaved-thinking beta. This forces the beta
  anyway on the next turn when comparing behavior on a suspicious workflow.
  </p>
  <Sub>Objective and goal runs</Sub>
  <p>NORTH STAR and GOAL RUN are not offered for Antigravity. The <Code>/goal</Code> command reports that they are unavailable.</p>
  <p>
  <strong>NORTH STAR</strong> - a per-tab free-text objective (operator-only
  write; the model sees it read-only). It is pinned into the system prompt
  each turn on supported transports.
  </p>
  <ul>
  <li>Capped at 2048 bytes.</li>
  <li>Null-when-empty (zero-token default).</li>
  <li>
  Also settable via the <Code>/goal</Code> composer command and surfaced in
  the always-visible NorthStarBar chip above the composer.
  </li>
  <li>Primitives (Review / Handoff / DOCS / GIT / Spawn) inherit it.</li>
  </ul>
  <p>
  <strong>GOAL RUN</strong> (default off) - keeps the tab working toward its
  NORTH STAR without retyping &quot;continue&quot;. Set an iteration count (and
  optionally a token cap in millions) and press <Code>ARM</Code>. One
  automatic continuation turn fires after each settled turn until the budget
  is spent. Codex cached input counts once toward the token cap.
  </p>
  <ul>
  <li>
  Composer equivalents: <Code>/goal run 10</Code>, <Code>/goal run</Code> for
  status, <Code>/goal run stop</Code>.
  </li>
  <li>
  While armed, a <Code>RUN n/N</Code> chip with live token spend sits on the
  NorthStarBar above the composer. Click it to stop.
  </li>
  <li>
  Every iteration is an ordinary visible turn in the transcript.
  </li>
  <li>
  Counters aren&apos;t persisted: a server restart ends any armed run rather
  than silently resuming it.
  </li>
  </ul>
  <p>A run stops on its own, announcing the reason, when:</p>
  <ul>
  <li>A turn errors.</li>
  <li>The provider is rate-limited.</li>
  <li>Context passes 92%.</li>
  <li>The north star is cleared.</li>
  </ul>
  <p>
  A busy tab or queued messages just skip a beat without spending an
  iteration. Operator messages do <em>not</em> stop a run, so mid-flight
  steering remains available.
  </p>
  <p>
  Goal run requires a north star (the loop continues <em>toward</em> it). It
  continues purely because budget remains: it never asks the model whether
  the work is finished.
  </p>
  <Sub>Context, handoff and compaction</Sub>
  <p>
  <strong>AUTO-HANDOFF</strong> - <strong>Hand off after</strong> N
  compactions, off by default. When ticked, a tab starts a fresh session at the
  end of a turn once its conversation has been compacted N times (default 5,
  1 to 20). The line below the control says what Arco counts for the provider,
  or why it cannot count.
  </p>
  <p>
  Quick is the default auto-handoff mode; saved written-mode choices are
  preserved. Tabs saved with the earlier WARN and AUTO percentages keep their
  on or off state with 5 compactions.
  </p>
  <p>
  For cluster members, No worker override means no policy is set on the tab. If the cluster also has no policy, Claude CLI and Codex compact themselves; Claude Native and Ollama use Arco compaction near the context limit. Set a shared policy in the cluster panel under AUTO-COMPACTION.
  </p>
  <p>Ollama Agent tabs keep your delivered messages in order alongside the earlier recap, including when they use saved global settings.
  Later corrections take precedence. If the instructions and recap cannot fit,
  Arco reduces or defers the cut and keeps the original history. The agent can
  check current evidence after a recap.</p>
  <p>On an Ollama Agent tab, COMPACT starts when clicked. During a turn, it queues once and starts when that turn finishes. The tab shows progress, before and after estimates, or the reason and next step if Arco cannot save a recap. Off still uses a saved recap on later turns and after resume. Ollama Chat compacts within the next request.</p>
  <p>Repeated cuts roll earlier recaps and older messages into one bounded recap. When the recent messages fill the window, the cut keeps fewer of them.</p>
  <p>
  <strong>AUTO-COMPACTION</strong> - Provider uses Arco compaction near 90% for
  Claude Native and Ollama, leaving room for a summary. Claude CLI and Codex
  compact themselves.
  </p>
  <p>
  Between turns, after a successful automatic compaction, the next completed
  turn at or above the threshold can compact again.
  </p>
  <p>
  If three automatic compactions in a row each leave the context still at or
  above the threshold at turn end, a notice says automatic compaction has run
  after each of the last 3 turns, the context is still at or above the
  threshold, and it keeps running. Large turns make that expected; otherwise
  raise the threshold or use HANDOFF.
  </p>
  <p>
  The same notice can appear again after a turn ends below the threshold or
  COMPACT succeeds. A failed attempt waits for a reading more than five
  percentage points below the threshold before retrying.
  </p>
  <p>
  Claude Native also compacts inside one long turn. When a request reaches the
  threshold (70% under Provider), Arco summarizes the earlier history before
  the next request, keeps the tool call in progress and its result, and the
  same turn continues. Chat shows Compacting automatically (context N%) and
  then Compacted, continuing; CTX updates at once.
  </p>
  <p>
  Claude Native also checks each request before sending it, with new tool
  results, images and PDF pages included. If it would not fit the model, Arco
  compacts older history when auto-compaction is on, and leaves out the largest
  new tool results. The agent is told those tools ran and how to read the
  content in smaller parts, and chat says how many were left out.
  </p>
  <p>
  Your message
  is never shortened. If the request still does not fit, it is not sent: click
  COMPACT, then send your message again.
  </p>
  <p>
  Web pages and PDFs the agent fetches are read by Claude&apos;s servers, so
  their size is known only after the request is sent. If they do not fit, Arco
  leaves them out, tells the agent, and continues the turn once. If chat says
  the pages or documents were too large, send your message again and ask for
  fewer sources or for certain pages of a PDF.
  </p>
  <p>
  The measured size is the real prompt of the last request. A request that ran
  web search, web fetch or code execution is sampled several times, and its
  summed usage is not a context size; Arco uses the last pass or counts the
  context instead, and skips the check when neither is available. The same rule
  feeds the CTX meter and the between-turn compaction and handoff readings.
  </p>
  <p>
  The request that started the turn is kept word for word, with its attachment
  references, before the note that the compaction was automatic. The summary
  still covers everything earlier. A request over 125 KB is never cut: Arco
  skips the in-turn compaction for that turn and says so once.
  </p>
  <p>
  Large summaries split into requests that reserve room for earlier summary text and stay within the input budget.
  </p>
  <p>
  The retained round's narration also survives a later worker rebuild, without appearing twice.
  </p>
  <p>
  That in-turn compaction runs at most once per crossing: if the context stays
  above the threshold, one notice says so. A failed summary changes nothing and
  the turn continues. STOP cancels the whole multipart summary, including
  between requests, and leaves the prior history available.
  Off turns it off, and so does Claude API compaction (beta).
  </p>
  <p>
  <strong>COMPACTION AUTO-CONTINUE</strong> applies only to automatic
  compactions between turns. The COMPACT button never sends a continue
  message; use COMPACTED: CONTINUE in the composer.
  </p>
  <ul>
  <li>Choose Off or On with a threshold to override the default.</li>
  <li>A worker can inherit its cluster.</li>
  <li>Fold is deterministic and Handoff starts a fresh session. Fold keeps the newest complete question and answer together even when they exceed the tail target. FOLD and S-FOLD can restore saved Native history after a restart, before the next turn.</li>
  <li>
  Ollama summaries use the OLLAMA COMPACTION UTILITY MODEL in Settings &gt;
  Providers and models &gt; Sign-in, accounts and local endpoints; with none
  set, Arco writes a deterministic digest.
  </li>
  </ul>
  <p>
  <strong>ADVANCED: Claude API compaction (beta)</strong> - optional per-tab
  Claude server compaction. COMPACT and the automatic default use Arco
  compaction and do not need it. New tabs start off; saved tab choices
  remain.
  </p>
  <p>
  <strong>AUTO-FOLD</strong> (Claude Native, default <Code>off</Code>) - a
  checkbox plus a <Code>FOLD AT</Code> percentage slider. It deterministically
  folds older history into a digest and keeps a verbatim recent tail in the
  same session: instant, no model round. A Fold does not count toward
  auto-handoff.
  </p>
  <p>
  The raw transcript stays in <Code>events.jsonl</Code>. Pair the manual
  composer <Code>FOLD</Code> button with this for on-demand trims.
  </p>
  <Sub>Safety and efficiency</Sub>
  <p>
  <strong>SANDBOX</strong> (Codex) - read-only / workspace-write /
  danger-full-access. Sticky across the workflow.
  </p>
  <p>
  <strong>REVIEW SAFE-MODE</strong> (Claude Native, default <Code>off</Code>) -
  when <Code>on</Code>, the worker pauses the turn on a sensitive tool call
  and surfaces an editable proposal to approve, edit, or reject before it
  runs. Sensitive calls are <Code>Bash</Code>, <Code>KillShell</Code>, writes
  outside the project, and <Code>git push</Code> / <Code>reset --hard</Code> /{' '}
  <Code>clean</Code>.
  </p>
  <p>
  Standing &quot;approve all like this&quot; approvals are listed beneath the
  toggle with a REVOKE button.
  </p>
  <p>
  <strong>EFFICIENCY</strong> (Claude Native) - per-tab knobs that trim context
  and guard edits:
  </p>
  <ul>
  <li>
  <strong>TOOL-RESULT FILTER</strong> (<Code>off</Code> /{' '}
  <Code>conservative</Code> / <Code>aggressive</Code>) - trims noisy tool
  output. Raw bytes are kept gzipped in the workflow artifacts for recovery. Native shell failures use their exit, timeout and cancellation status for filtering and failure hooks. Compiler, configuration and test-collection diagnostics remain visible.
  </li>
  <li>
  <strong>FACT-FORCE FIRST EDIT</strong> (default <Code>off</Code>) - when
  opted in, the first <Code>Edit</Code>/<Code>Write</Code>/
  <Code>MultiEdit</Code> per turn must cite importers + API surface first.
  </li>
  <li>
  <strong>CONFIG-PROTECTION GATE</strong> (default <Code>on</Code>) - blocks
  edits to lint/format/type-check config so the model fixes the code instead
  of weakening the gate.
  </li>
  <li><strong>SANDBOX TOOLS</strong> - opt-in.</li>
  </ul>
  <p>
  <strong>RSS GUARD</strong> - opt-out per workflow; the global default is 32
  GB tree-RSS auto-kill (override via <Code>ARCO_RSS_KILL_BYTES</Code>).
  </p>
  <Sub>Tools and integrations</Sub>
  <p>
  <strong>TOOLS</strong> (Claude) - comma-separated allowlist or empty for
  default.
  </p>
  <p>
  <strong>WEB LOOKUPS / TURN</strong> (Claude Native) - per-tab cap on the{' '}
  <Code>web_search</Code> + <Code>web_fetch</Code> server tools (the Anthropic{' '}
  <Code>max_uses</Code> parameter). The same setting separately caps{' '}
  <Code>read_url</Code> file lookups, including failed attempts. Default <Code>15</Code> (presets 10 / 15 /
  25 / 50); raise it for research-heavy tabs.
  </p>
  <ul>
  <li>
  It is an Arco-set per-turn ceiling, not an Anthropic account limit. It
  resets every turn, and when a turn exhausts it the model reports web access
  ran out.
  </li>
  <li>
  CLI Claude ignores it; that transport routes web tooling through the{' '}
  <Code>claude</Code> binary, which budgets itself.
  </li>
  <li>Deep Research overrides it with the run&apos;s <Code>maxRounds</Code>.</li>
  </ul>
  <p>
  <strong>CODEBASE MEMORY</strong> - per-tab attach/detach of the
  operator-installed <Code>codebase-memory-mcp</Code> (RAG over the indexed
  tree). Distinct from the operator-curated KNOWLEDGE tab.
  </p>
  <ul>
  <li>Attach points it at an index path; RE-INDEX rebuilds it. Claude CLI and Codex Agent tabs outside isolation can ask the attached server to inspect changes.</li>
  <li>
  A <Code>BLAST RADIUS</Code> sub-tab appears under FILES while it&apos;s
  attached.
  </li>
  <li>
  Arco always invokes the binary with <Code>--skip-config</Code> so it never
  auto-edits other agents&apos; configs.
  </li>
  </ul>
  <p>
  <strong>MCP REGISTRY</strong> - two layers. A global REGISTER list holds
  machine-wide MCP server defs by command/args/env with a master enable, and a
  per-tab toggle enables each globally-enabled server.
  </p>
  <p>
  CONFIG shows this section
  on every Agent provider, including Cursor and the local providers. The list is
  shared across tabs; enabling a server applies only to the selected tab.
  Chat tabs and isolated cluster members do not receive configured servers
  and do not show these controls. Standard and BLIND members do.
  </p>
  <ul>
  <li>
  Non-dangerous tools expose automatically; dangerous tools (name denylist)
  stay off until ticked per tab.
  </li>
  <li>
  Strata and DeepSeek Agent turns receive enabled, allowed registry tools.
  </li>
  <li>
  On CLI Claude the denylist is real: unticked tools become{' '}
  <Code>--disallowedTools</Code>.
  </li>
  <li>
  Codex 0.167 and later apply disabled tools and cached, unticked dangerous
  tools through server-level tool filters. Probe to refresh the tool list.
  Older or unknown versions expose all tools and show a warning.
  </li>
  </ul>
  <Sub>Status</Sub>
  <p>
  <strong>CLI STATUS</strong> - the version snapshot the workflow saw at
  start. Red dot if it changed since.
  </p>
  </>
  ),
  },

  {
  id: 'notifications',
  group: 'Configuration',
  title: 'Notifications',
  body: (
  <>
  <p>Rapid changes to notification switches, Ollama compaction fields and service pins are saved in order. Each edit uses the latest saved values, so a later click does not undo an earlier field change.</p>
  <p>
  Settings &gt; Notifications chooses which events notify you, as a grid of
  events and places. Desktop and phone alerts are off until you tick a box.
  </p>
  <ul>
  <li><strong>Events</strong> - a turn finished (one that ran at least 15 seconds; in a cluster only the director's unless you choose every member), a turn failed, and waiting for you (a question or an approval is open). Incognito tabs never notify.</li>
  <li><strong>This computer</strong> - a system notification, shown only while Arco is not the window you are looking at, once per event. Clicking it opens that tab. The permission state is shown here. REQUEST PERMISSION asks the browser. TEST DESKTOP asks first if the browser has not been asked, then sends a test and shows Sent, Blocked, Not allowed, Not supported or Failed beside the button, with what to do. If blocked, allow notifications in the browser's site settings; an app window with its own browser profile has its own setting.</li>
  <li><strong>BELL</strong> - a quiet notice for a different tab that finishes, fails or needs you. In a cluster tab, every member other than the one in view counts as a different tab. Entries name their tab or cluster member. It is on by default; use SHOW IN BELL to choose categories.</li>
  <li><strong>Phone</strong> - a message through an ntfy server, with no hub and no REMOTE switch needed. See Phone setup below.</li>
  <li><strong>Message text</strong> - left out of phone messages unless you tick it; then they include the question, the error or the start of the reply. The tab name, or member and cluster names, are always included.</li>
  </ul>
  <Sub>Phone setup</Sub>
  <ol>
  <li>Enter the server (https://ntfy.sh or your own).</li>
  <li>Enter a topic; GENERATE makes a random one.</li>
  <li>For a protected topic, enter an access token. It is kept on the Arco computer and never shown again. It is only sent to the server it was saved with; after changing to another server, enter the token again.</li>
  <li>Press TEST.</li>
  </ol>
  <ul>
  <li>Anyone who knows the topic can read its messages.</li>
  <li>Existing <Code>ARCO_NTFY_URL</Code> and <Code>ARCO_NTFY_TOKEN</Code> settings keep working until you save an address here.</li>
  <li>An instance whose Arco home folder is inside the system temporary folder, such as a test server, ignores <Code>ARCO_NTFY_URL</Code> and says so here. An address saved here still works. <Code>ARCO_ALLOW_TEMP_HOME=1</Code> uses the variable anyway.</li>
  </ul>
  <p>The window title shows how many tabs are waiting on you, for example "(2) ARCO". It needs no setting.</p>
  </>
  ),
  },

  {
  id: 'utility-agent',
  group: 'Configuration',
  title: 'Utility agent',
  body: (
  <>
  <p>Short Claude utility jobs use low effort on Fable 5.2 and Mythos 5.2, with extra response space for reasoning. The visible answer limit stays the same.</p>
  <p>Switching to another workflow or cluster closes its catch-up dialog and cancels the pending request. CATCH ME UP in the new tab starts ready for a new summary.</p>
  <p>
  The <strong>utility agent</strong> is one provider and model for short side
  jobs outside your workflows: CATCH ME UP, TIDY and BRIEF. Choose it once,
  then those buttons use it.
  </p>
  <Sub>Choosing the utility agent</Sub>
  <p>
  Set it under Settings &gt; Agents and clusters &gt; Utility agent and,
  optionally, under <strong>Utility agent (optional)</strong> on the last
  Welcome screen. Only providers that can answer without tools are offered,
  and only while enabled and connected:
  </p>
  <ul>
  <li><strong>Claude</strong> - needs Claude Native sign-in. The Claude CLI transport cannot make a single request without tools.</li>
  <li><strong>Cursor</strong> - needs Cursor Agent installed and signed in. The request runs in Ask mode with no file or terminal capability.</li>
  <li><strong>Ollama</strong> - always able to serve once connected; pick an installed model.</li>
  <li><strong>LM Studio, llama.cpp, Strata and DeepSeek through Xolotl</strong> - load the selected model first. These requests do not load or switch models.</li>
  <li><strong>Codex</strong> - needs Codex enabled in Settings and signed in. It runs as a one-shot read-only session in an empty folder with no MCP servers or web search, and any tool use ends the request with no decision.</li>
  </ul>
  <p>Models for each provider are chosen as buttons under MODEL; SAVE keeps the choice.</p>
  <ul>
  <li>Nothing is chosen for you. Arco only suggests a fast, low-cost model; it is used after you save it. CLEAR removes the choice.</li>
  <li>A utility job starts from a button you click, has no tools, reads only facts Arco collects, stops after 60 seconds and can be cancelled. The answer shows which model gave it and the facts it was given. A failed request explains the cause when available and names the model tried. A reply that is too long or cut off is reported instead of used.</li>
  <li>TEST sends one fixed request to confirm the choice answers. It shows a still-working note while a cold agent starts.</li>
  <li>Where a feature has its own agent choice, USE UTILITY AGENT fills that choice in with your utility agent. It never changes a choice you saved earlier, and the feature still works with its own agent.</li>
  <li>The facts of each job are sent to the chosen provider. Any cost depends on that provider.</li>
  </ul>
  <Sub>CATCH ME UP</Sub>
  <p>
  Use CATCH ME UP to summarize workflow or cluster activity from the earlier
  of the last visit or last operator message. The visit marker is stored in
  this browser.
  </p>
  <ul>
  <li>
  When no previous visit is recorded, SUMMARIZE covers the tab from its
  start, or the last 24 hours if older, and shows that range.
  </li>
  <li>When the range has no activity, no model is called. SINCE LAST TURN, LAST HOUR and TODAY offer another range.</li>
  <li>A failed summary stays in the dialog and is not written into chat.</li>
  <li>
  The dialog shows the requested time range, answering model, facts used and
  any omissions.
  </li>
  <li>SUMMARIZE starts the read-only job and CANCEL stops it.</li>
  <li>Incognito workflows are not summarized.</li>
  <li>
  For a cluster, a member whose activity is not available (not loaded, or
  incognito) is skipped and listed as a fact such as &quot;activity not
  available&quot;. When no member is available the request is refused.
  </li>
  </ul>
  <Sub>TIDY</Sub>
  <p>
  TIDY in a workflow or Chat composer asks the utility agent to propose a
  clearer instruction. The original stays in the composer until ACCEPT, and
  no message is sent automatically.
  </p>
  <ul>
  <li>Edit the proposal, REFINE with additional directions, or use BACK to revisit earlier revisions.</li>
  <li>KEEP ORIGINAL, the close button in the dialog header and Escape leave the draft untouched.</li>
  <li>UNDO TIDY restores the original until the composer changes.</li>
  <li>The original and refinement directions go to the selected provider.</li>
  </ul>
  <Sub>BRIEF</Sub>
  <p>
  <strong>BRIEF</strong> (on each member card and in the composer toolbar) is
  the first job. In a cluster tab the composer&apos;s BRIEF offers THIS WORKER
  or WHOLE CLUSTER.
  </p>
  <ul>
  <li>THIS WORKER writes two or three plain sentences about one worker.</li>
  <li>WHOLE CLUSTER writes one line per member and names who is waiting on you.</li>
  </ul>
  <p>The facts come straight from what Arco can see:</p>
  <ul>
  <li>Turn state and duration.</li>
  <li>
  The current step with its elapsed time. A step running over a minute is
  marked long-running; a worker that is thinking with no actions is described
  that way.
  </li>
  <li>Your last message and whether it is queued, delivered or answered.</li>
  <li>Recent events, a pending question and unread peer mail.</li>
  <li>The assigned board task.</li>
  <li>The uncommitted file count when a live view is open.</li>
  </ul>
  <p>
  Anything not visible is shown as not visible, and the facts are listed under
  the answer. A brief sends nothing to a worker and keeps nothing.
  </p>
  </>
  ),
  },
];
