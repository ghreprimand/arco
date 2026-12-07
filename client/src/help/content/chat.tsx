import { C } from './shared';
import type { HelpEntry } from './shared';

export const chatHelp: Record<string, HelpEntry> = {
  'creator.chat-mode': {
    title: 'Chat: no project', manualSection: 'chat-mode',
    body: <p>A conversation without the Agent workbench. Supports Claude, Codex, Cursor, Antigravity CLI, Ollama, llama.cpp, LM Studio, Strata and DeepSeek. Most providers receive attachments instead of paths. Antigravity CLI uses tools in a separate working folder; AUTO permissions let its tools reach what the user account can. Saved Chat supports image/file attachments.</p>,
  },
  'creator.incognito': {
    title: 'Incognito Chat', manualSection: 'incognito-chat',
    body: <p>Memory-only in Arco: no saved transcript, metadata, operational logs,
      notifications or browser-persisted chat. Closing, refreshing or restarting
      loses it. Cursor, Antigravity CLI, llama.cpp, Strata and DeepSeek cannot meet this boundary and are excluded.
      Provider-side retention remains provider-controlled.</p>,
  },
  'creator.past-chats': {
    title: 'Past Chats', manualSection: 'past-chats',
    body: <p>Saved conversations, newest-active first. Click a row to reopen its
      original history and model configuration; <C>REFRESH</C> reloads the list.
      Closing a saved tab does not delete its history. Incognito chats never appear.</p>,
  },
  'chat.mode-status': {
    title: 'Chat status', manualSection: 'chat-mode',
    body: <p>The provider, model, effort, web access and saved/incognito state for this
      projectless conversation. Model and effort swap live and apply to the next message;
      the provider stays pinned. Cursor Chat receives plain-text CLI replies. Antigravity Chat sends the submitted message and attachments, a visible reminder for an attached plan, and an available skill list on the first turn. Expand the skill line to read it; each Gemini sub-agent start has its own conversation line. COMPACT sends /compact to the current Gemini session. Picked and pinned Arco skill bodies are not inserted into Gemini messages. The CLI reads its working folder rules and installed skills itself, and can use Arco file and plan tools through MCP. Antigravity Chat uses tools in a separate working folder; OPEN FOLDER shows its files. Its folder is not a fence, and AUTO permissions let tools reach what the user's account can. Incognito is unavailable because agy retains history. This is distinct from an Agent's limited <C>chat</C> tool posture.</p>,
  },
  'chat.codex-transport': {
    title: 'Codex Chat: exec', manualSection: 'chat-mode',
    body: <p>Ordinary Codex Chat always runs on <C>exec</C>, including when settings select app-server. Saved app-server conversations resume the same Codex session ID on exec, preserving provider history. Only message attachments are supplied; shell, local file and image readers, extensions and project instructions are disabled. Sub-agent creation, goals and patch tools are disabled with WEB on or off. WEB enables the exec host for live web tools while the other restrictions stay in force; WEB off disables the host. If the installed Codex cannot enforce this, the message is refused before a model turn. There is no mid-turn steering; send the next message after the reply. Native compaction and structured questions require an Agent tab on app-server. Attached documents and images still work.</p>,
  },
  'chat.model': {
    title: 'Chat model', manualSection: 'chat-mode',
    body: <p>Swap the model for the next message without leaving the conversation. Same
      provider only: the history carries over. Reasoning effort clamps to what the new
      model honours. Strata's prepared profiles load on the next message,
      one profile at a time, after any current Strata turn and tools finish.</p>,
  },
  'chat.effort': {
    title: 'Chat effort', manualSection: 'chat-mode',
    body: <p>Reasoning depth for the next message. Only the levels the active model
      actually honours are listed. Strata offers NONE / LOW / MEDIUM / HIGH; NONE disables reasoning and HIGH maps to Qwen xhigh.</p>,
  },
  'chat.web': {
    title: 'Chat web access', manualSection: 'chat-mode',
    body: <p>Arms web search and fetch for this chat, including Native <C>read_url</C> for public file links.
      No local file tools, no shell, no project. On by default for a saved Chat, off for Incognito
      (a search query leaves the machine). Available on Claude, Codex, Cursor, Ollama, Strata and DeepSeek; Antigravity CLI uses its own tools without this switch. Takes effect on the next message. When Arco&apos;s direct public-URL reader is used,
      text downloads stop at 128 KiB and media or document sources have a 512 MiB limit.
      Claude CLI Chat permits the enabled web pair without an extra permission prompt.
      Private addresses and unsafe redirects are refused.</p>,
  },
  'chat.attach': {
    title: 'Attach to chat', manualSection: 'chat-mode',
    body: <p>Attach images or files to the next message; you can also paste them straight
      into the composer or drop them anywhere on the window. Most Chats do not have a project file tool, so attach a file instead of sending its path. Antigravity CLI uses its own tools and Arco file and plan tools in a separate working folder. Arco fits images and extracts text from PDFs, office documents and notebooks, including chats without file tools. Cursor Chat attaches no Arco project-file server; message attachments still work. Text-only models receive an image note; other binaries receive a file note. Each attachment is named before its content and marked at the end. Earlier uploads are restored within the same limits after restart, including when a parent folder is linked; attach them again if unavailable. Links at or inside uploads are refused. Uploads are saved on disk (the <C>uploads</C> folder in the Arco home for a package install, in the checkout for a source run), so Incognito chats
      have no attach button. SEND stays blocked until every overlapping upload batch finishes.</p>,
  },
  'chat.input': {
    title: 'Chat composer', manualSection: 'chat-mode',
    body: <p><C>Enter</C> sends, <C>Shift+Enter</C> adds a newline, <C>Ctrl+K</C> kills
      to end of line; the box grows with your
      message and then scrolls. Accepts text plus attachments (not in Incognito); skills and
      project actions stay Agent-only. Send is disabled while a response is running; use
      Stop response to cancel it. Pasted images show a thumbnail with Uploading status. SEND waits for remaining uploads. Remove a pending attachment to leave it out.</p>,
  },
  'chat.send': {
    title: 'Send message', manualSection: 'chat-mode',
    body: <p>Send a message to the selected Chat provider. Requires text or an attachment.
      Incognito responses remain memory-only in Arco. All attachment uploads must finish first.</p>,
  },
  'chat.stop': {
    title: 'Stop response', manualSection: 'chat-mode',
    body: <p>Cancel the current response. This does not erase messages already shown
      or delete a saved conversation.</p>,
  },
};
