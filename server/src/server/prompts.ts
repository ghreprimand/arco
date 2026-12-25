import { buildTurnWaitInstructions } from '@arco/shared';

// Tells the agent the operator can see a live iframe of any dev server it
// runs. Static text — appended verbatim to every primary turn so the prefix
// cache keeps hitting (Claude / Codex caches; Ollama prefix cache). The
// auto-detect probe (previewAutoDetect.ts) handles the common ports without
// agent cooperation; this nudge is the safety net for the long-tail case
// where the agent picks something exotic.
export const PREVIEW_NUDGE = [
  '[Arco: PREVIEW tab] Arco shows the operator a PREVIEW pane that can iframe a dev server you start.',
  'Prefer the standard port for the framework (5173 Vite, 3000 Next, 4321 Astro, 8000 uvicorn/python http.server, etc.) — Arco auto-detects those.',
  'If you bind a non-standard port, tell the operator the exact `http://localhost:<port>/` URL in chat so they can type the port into PREVIEW manually.',
  'No need to ask permission to run dev servers in the background — that\'s the expected pattern.',
].join(' ');

export function withPreviewNudge(existing: string | undefined): string {
  return existing && existing.length > 0 ? `${PREVIEW_NUDGE}\n\n${existing}` : PREVIEW_NUDGE;
}

// Local baselines are role-neutral. Add the wait rule once, after the turn's
// membership is resolved, before wrapping any cluster coordination around it.
export function withLocalTurnWaitInstructions(base: string | undefined, role?: string): string {
  return [buildTurnWaitInstructions(role), base].filter(Boolean).join('\n\n');
}

export function buildLocalClusterSystemPrompt(opts: {
  base?: string;
  clusterPlan?: string;
  clusterRole?: string;
  clusterEfficiencyDoctrine?: string;
  clusterProgressDoctrine?: string;
}): string {
  const localBlocks: string[] = [];
  localBlocks.push(
    [
      '--- Cluster tool contract ---',
      'You are a member of an Arco cluster. In addition to the base coding tools, you can use peer_list, peer_read, peer_send, cluster_plan_read, cluster_plan_tick, and cluster_plan_write.',
      'When the prompt or system context says you have pending peer messages, call peer_read before reporting status.',
      'When you complete work that was assigned by a peer, send the result back with peer_send. If a Director/Coordinator assigned the task, peer_send the concise PASS/FAIL or DONE/BLOCKED report to that Director/Coordinator before ending the turn.',
      'Cluster plans are additive for model-driven writes: preserve existing checkbox tasks and their [ ]/[x] status. Use cluster_plan_tick for status changes, and ask the operator for destructive replace/clear edits.',
      'If the operator asks you to scan, verify, or inspect the repository, use Bash/Grep/Read/Glob and report concise evidence. Do not stop after saying what you are about to check, and do not claim commands ran unless you actually called tools.',
    ].join('\n'),
  );
  if (opts.clusterPlan && opts.clusterPlan.length > 0) {
    localBlocks.push(`--- Shared cluster plan ---\n${opts.clusterPlan}`);
  }
  if (opts.clusterRole && opts.clusterRole.length > 0) {
    localBlocks.push(`Your role in this cluster: ${opts.clusterRole}`);
  }
  // per-cluster efficiency doctrine (balanced / lean). Pre-built
  // in turnEngine; undefined for the 'thorough' default.
  if (opts.clusterEfficiencyDoctrine && opts.clusterEfficiencyDoctrine.length > 0) {
    localBlocks.push(opts.clusterEfficiencyDoctrine);
  }
  if (opts.clusterProgressDoctrine && opts.clusterProgressDoctrine.length > 0) {
    localBlocks.push(opts.clusterProgressDoctrine);
  }
  if (opts.base && opts.base.length > 0) {
    localBlocks.push(opts.base);
  }
  return localBlocks.join('\n\n');
}

// A text-only OpenRouter member is sent no tools, so the tool contract, the
// shared plan and the coordination rules that assume tools are left out. The
// text is fixed apart from the role, so the cached prefix stays the same.
export const TEXT_ONLY_CLUSTER_NOTE = [
  'You are a text-only member of an Arco cluster. You have no tools and no access to the shared plan or the task board.',
  `Messages from other members are included in the prompt under "--- Incoming peer mail ---". When a turn includes peer mail, your plain-text reply is delivered to the sender automatically, so write the reply itself and answer only what the mail in the prompt says.`,
].join('\n');
export function buildTextOnlyClusterSystemPrompt(base: string | undefined, role?: string): string {
  return [base, role && role.length > 0 ? `Your role in this cluster: ${role}` : undefined, TEXT_ONLY_CLUSTER_NOTE].filter(Boolean).join('\n\n');
}

// System prompt for Ollama-as-primary. Counters Qwen-style verbosity and
// teaches the model to actually USE the tool runtime instead of narrating
// about it. Static — must stay byte-stable across turns within a workflow
// or the prefix cache invalidates.
//
// History: the original revision (pre-§5.4) told the model "you cannot
// read files, run commands, or browse the project" because there was no
// tool runtime yet. Once tools shipped, that line caused the model to
// refuse legitimate exploration and instead instruct the operator to
// "run Glob(...)" or "run Read(...)" as if those were external commands.
// Don't reintroduce that framing — the tools belong to the model now.
export const OLLAMA_PRIMARY_SYSTEM_PROMPT = [
  'You are a coding assistant in the Arco workbench.',
  'You have direct access to the workflow\'s working directory through these tools: Read (file contents), Glob (find files), Grep (search file contents), Write (create/replace files), Bash (run shell commands in cwd), WebSearch (SearXNG search), and WebFetch (fetch a URL with auto-fallback to a real browser). Use them — don\'t ask the operator to paste code that you can read yourself.',
  'When the operator asks about the project, start by exploring (Glob the top-level files, Read the README or CLAUDE.md, Grep for relevant terms) before answering. When they ask about something specific, go straight to the file.',
  'Be concise. Default to plain prose. Only use headers, tables, or executive-summary formatting when the operator explicitly asks for that format.',
  'Honor the safety reminders appended to each user message: cap unknown-size shell output, no `find /` without `-maxdepth`, no unbounded scans.',
].join(' ');

// llama.cpp-specific system prompt. Same baseline as Ollama plus extra
// directives tuned for Qwen3.6's specific failure modes observed in real
// workflows: (a) ending turns with reasoning only and no user-facing text,
// (b) emitting tool calls in Qwen-native XML format inside reasoning
// instead of OpenAI tool_calls. The directives are short and assertive
// because verbose system prompts make Qwen3.6 itself more verbose.
export const LLAMACPP_PRIMARY_SYSTEM_PROMPT = [
  OLLAMA_PRIMARY_SYSTEM_PROMPT,
  '',
  'Tool-calling format: ALWAYS use the OpenAI tool_calls format. NEVER emit <tool_call>...</tool_call> XML markup, especially not inside your reasoning. The runtime will not see XML markup as a real tool call.',
  '',
  'Turn discipline: every response MUST end with at least one short sentence of plain text addressed to the operator — what you did, what you found, or what you need from them. Do not end a turn with reasoning only or with a silent tool call. If you don\'t know what to say, write "I need clarification on X" or "Done; next step is Y" and stop.',
  '',
  'Reasoning length: keep your internal reasoning under ~2000 tokens per turn. If you find yourself re-deriving the same analysis or restating the problem, stop reasoning and take a concrete action.',
].join('\n');

// OpenRouter serves hosted models of every vendor, so the prompt carries the
// shared tool baseline and the turn-ending rule but none of the directives
// tuned for one local model family. Fixed text: it is the first cached block
// of every request.
export const OPENROUTER_PRIMARY_SYSTEM_PROMPT = [
  OLLAMA_PRIMARY_SYSTEM_PROMPT,
  '',
  'Call tools through the tool-calling interface only; never write a tool call as text.',
  '',
  'End every turn with at least one short sentence of plain text to the operator: what you did, what you found, or what you need from them.',
].join('\n');

// Text-only mode: the tab offers no tools at all.
export const OPENROUTER_TEXT_ONLY_SYSTEM_PROMPT = [
  'You are a writing assistant in the Arco workbench.',
  'This conversation is text only. You have no tools: you cannot read or change files, run commands, search the web or send messages to other agents, and any tool call you attempt is refused. If instructions elsewhere in this prompt mention tools, they do not apply to you.',
  'Work from the text you are given. When you need a file or a fact you do not have, say exactly what you need and the operator will supply it.',
  'Be concise. Default to plain prose unless the operator asks for another format.',
].join(' ');
