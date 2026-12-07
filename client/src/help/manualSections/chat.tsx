import type { Section } from '../../components/UserManual/manualTypes';
import { Code, Kbd, Note, Sub} from '../../components/UserManual/components';
import { DocRef } from '../../components/help/DocRef';

export const chat: Section[] = [
  {
  id: 'chat-mode', group: 'Workflows & sessions', title: 'Chat - conversation without a project',
  body: <>
  <p>JPEG and PNG uploads over 1 MiB or 2,000 pixels on the long edge may replace the larger uploaded copy with a verified smaller image at the same path. The larger upload is deleted; Arco keeps no full-size backup.</p>
  <p>JPEG stays JPEG, and PNG stays PNG with pixels reduced only above 2,000. Smaller images, non-image files and failed or non-saving conversions stay unchanged. Other image formats keep their originals. Animated and 16-bit PNG uploads remain unchanged.</p>
  <p>Model fitting does not enlarge images. JPEG, PNG, GIF and WebP uploads that already fit the 2,000-pixel edge and 3.75 MiB model byte limits need no model-copy sibling; optional image converters are checked against the source dimensions.</p>
  <p>The smaller copy keeps the picture, but PNG text chunks and colour profiles, and JPEG metadata other than EXIF, are not carried over.</p>
  <p>Linked folders above uploads are supported; links at or inside uploads are refused.</p>
  <p>This affects only regular files in Arco&apos;s uploads folder: links and escaping paths are refused. Project images read through tools or file references are never rewritten, replaced or deleted.</p>
  <p>Pasted images show a thumbnail with Uploading status. SEND waits for the remaining uploads. Remove a pending image to leave it out. The preview stays with its draft when switching tabs.</p>
  <p>EDIT replaces the draft text and attachments with the selected message. Editing a text-only message clears any staged attachments.</p>
  <p>
  Chat is a conversation with a model, with no project attached. Most providers
  receive attached files rather than paths. Antigravity CLI uses tools in a
  separate working folder; with AUTO, its tools can reach what the user account
  can. OPEN FOLDER shows that workspace.
  </p>
  <p>
  Cursor Chat does not attach Arco project-file tools; files attached to a
  message still use Arco&apos;s image and document decoder. Cursor Chat uses
  the CLI&apos;s plain-text output mode so replies can start on current Cursor
  versions. WEB enables Cursor&apos;s web search and fetch; WEB OFF disables them.
  </p>
  <p>
  Open <strong>+ NEW</strong>, choose <strong>CHAT</strong>, pick a name,
  provider and model, then launch.
  </p>
  <p>
  A Chat tab has no project tree, right-hand workbench, CONFIG pane, or
  Review/Handoff/Spawn actions. Antigravity CLI reads its own rules and installed
  skills, and can use Arco file and plan tools through MCP.
  </p>
  <p>
  Supported providers: <strong>Claude, Codex, Cursor, Antigravity CLI, Ollama, llama.cpp,
  LM Studio, Strata and DeepSeek</strong>. The creator only offers providers
  that are enabled, signed in and have models available.
  </p>

  <Sub>Header controls</Sub>
  <ul>
  <li>
  <strong>model</strong> and <strong>effort</strong> change for the next
  message on the same provider. The history carries over.
  </li>
  <li>
  <strong>WEB</strong> turns on web search and fetch, including Native{' '}
  <Code>read_url</Code> for public image and document links. Antigravity CLI
  uses its own tools and does not have this WEB toggle.
  </li>
  </ul>
  <p>
  WEB is on by default for a saved Chat and off for Incognito. It is available
  on Claude, Codex, Cursor, Ollama, Strata and DeepSeek.
  </p>
  <p>
  Arco&apos;s direct public-URL reader limits text downloads to 128 KiB and
  image or document sources to 512 MiB before decoding. Private addresses and
  unsafe redirects are refused.
  </p>

  <Sub>Composer</Sub>
  <ul>
  <li><Kbd>Enter</Kbd> sends.</li>
  <li><Kbd>Shift+Enter</Kbd> inserts a newline.</li>
  <li><Kbd>Ctrl+K</Kbd> deletes from the cursor to the end of the line.</li>
  </ul>
  <p>
  The box grows with the message, then scrolls. Attach images or files with
  the <strong>+</strong> button, by pasting, or by dropping them anywhere on
  the window. Arco fits images and extracts text from PDFs, office documents and notebooks before sending. Text-only models receive an image note, and other binaries receive a file note. Incognito chats cannot attach files.
  </p>
  <p>Chat labels each attachment before its content and marks the end so the model can associate it with the file. Earlier uploads are restored within the same limits after a restart; attach them again if unavailable.</p>
  <p>
  While a response is running, the send button becomes{' '}
  <strong>Stop response</strong>.
  </p>

  <Sub>Message actions</Sub>
  <p>Hovering a message offers:</p>
  <ul>
  <li><strong>COPY</strong></li>
  <li><strong>EDIT</strong> on own messages, which returns the text to the composer</li>
  <li>
  <strong>RETRY</strong> on the last answer, which re-sends the message that
  produced it as a new turn
  </li>
  </ul>
  <Note>Chat is not the same as Claude Native's <Code>chat</Code> tool posture.
  That posture belongs to a project Agent and keeps a limited tool set.</Note>
  </>,
  },
  {
  id: 'past-chats', group: 'Workflows & sessions', title: 'Past Chats - reopen saved conversations',
  body: <>
  <p>
  <strong>PAST CHATS</strong> reopens saved Chat conversations. It lives in
  the Chat creator under <strong>+ NEW</strong>, <strong>CHAT</strong>.
  </p>
  <ul>
  <li>
  The list shows newest activity first, with name, last activity, a preview of
  the last message, provider and model.
  </li>
  <li>Click a row to reopen that conversation.</li>
  <li><strong>REFRESH</strong> reloads the list.</li>
  </ul>
  <p>
  This list is separate from the RESUME picker for project sessions.
  </p>
  <p>
  Closing a saved Chat tab removes it from the workbench, not from disk. Saved
  chats are stored under <Code>~/.arco/chats/</Code>.
  </p>
  <p>
  Incognito conversations never appear here.
  </p>
  <Note kind="tip">A load error does not mean the history is empty. Reconnect to
  Arco and refresh before deciding a saved chat is missing.</Note>
  </>,
  },
  {
  id: 'incognito-chat', group: 'Workflows & sessions', title: 'Incognito Chat - privacy and limits',
  body: <>
  <p>
  Arco keeps an Incognito Chat in memory and does not save its transcript.
  It is offered only with providers that can turn off local session saving.
  </p>
  <p>
  Turn on <strong>INCOGNITO CHAT</strong> in the Chat creator{' '}
  <em>before</em> launching. The header then reads <strong>INCOGNITO</strong>{' '}
  and <strong>NOT SAVED</strong>.
  </p>

  <Sub>What is not saved</Sub>
  <p>Arco writes none of the following for an Incognito chat:</p>
  <ul>
  <li>transcript or metadata</li>
  <li>operational log entries or notifications</li>
  <li>worker-registry entries</li>
  <li>chat or draft text in the browser</li>
  </ul>

  <Sub>Providers</Sub>
  <p>
  Supported: <strong>Claude, Codex, Ollama and LM Studio</strong>. These
  four also support standard Chat tabs.
  </p>
  <ul>
  <li><strong>Cursor</strong> is excluded: its CLI cannot turn off session saving.</li>
  <li><strong>Antigravity CLI</strong> is excluded because it retains its own history.</li>
  <li><strong>llama.cpp</strong> is excluded: its shared server writes a persistent log.</li>
  <li><strong>Strata</strong> and <strong>DeepSeek</strong> are excluded: their service logs and image cache persist.</li>
  </ul>
  <p>
  Incognito controls only what Arco stores. Data sent to a remote provider is
  kept according to that provider's own policy; Incognito does not promise
  provider-side deletion or anonymity.
  </p>

  <Sub>Limits</Sub>
  <ul>
  <li>Attachments are unavailable, because uploads are written to disk.</li>
  <li>Web access is off unless WEB is turned on. A search query leaves the machine.</li>
  <li>
  Model, effort and WEB are the only settings an Incognito chat accepts, and
  none is saved. Other settings are refused.
  </li>
  </ul>
  <Note kind="warn">Closing or refreshing the page, or restarting Arco, loses the
  chat. Past Chats cannot recover it. A brief connection drop of a few seconds
  is tolerated, but that is not a saved session.</Note>
  <p>
  Provider-specific details are in <DocRef>docs/CHAT.md</DocRef>.
  </p>
  </>,
  },
];
