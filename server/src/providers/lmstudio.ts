import { prepareProviderHistory, historyBinding } from './handoffHistoryBinding.js';
import { prepareLocalFileContext, rememberLocalAttachments, rememberLocalToolMedia, resolveLocalContextRead, type SavedToolText } from './localFileMedia.js';
import { LocalMcp } from './localMcp.js';
import { prepareProviderAttachments, openAiImageMessage, openAiVisionMessages, type ProviderImage } from './providerFileContent.js';
import { requestWithDeadline } from './requestDeadline.js';
import { parseComputerHistory } from '../voice/history.js';
import { executeComputerTool } from '../voice/toolDefinitions.js';
import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import { MAX_WORKER_OUTPUT_BYTES, OUTPUT_TRUNCATION_NOTICE } from '../workers/limits.js';
import { markAvailable } from '../quota.js';
import {
  executeOllamaTool,
  getOllamaToolDefinitions,
  ToolLoopDetector,
  type OllamaToolDefinition,
} from './ollamaTools.js';
import {
  ollamaToolCallAllowed, ollamaToolCandidates, ollamaToolsAutoExecute,
  ollamaChatWebReminder, ThinkSplitter, parseRenderedTranscript,
} from './ollama.js';
import { addGenSpeed } from './ollamaTokens.js';
import { decideLocalToolCall, dispatchLocalToolCalls, localUnknownToolResult, parseToolArguments, toolNotEnabledResult, truncateLocalToolResult, type LocalToolRules, type LocalToolRuntime } from './localToolDispatch.js';
import { goalBlock } from './goalBlock.js';
import { outputStyleAddendum } from './outputStyle.js';
import {
  deterministicSummary,
  toolCapContinuationMessage,
} from './llamacppRecovery.js';
import { readSettings } from '../settings.js';
import { resolveConfigValue } from '../configValue.js';
import type { GenerationSpeed, WorkerConfig, WorkerStatus } from '@arco/shared';
import type { Provider, ProviderProcess } from './types.js';
import { compactSummaryMessages } from './openrouterHistory.js';
import { mergeReasoningDetails } from './openrouterReasoning.js';

// LM Studio provider (M13 / Excellence LE-7).
//
// Provider contract (load-bearing, see docs/PROVIDERS.md): LM Studio is added as an OpenAI-COMPATIBLE HTTP
// endpoint, NOT via the native `lmstudio.js`/`ws://` SDK. LM Studio's app +
// engine are closed-source; only the client SDKs are public. It exposes an
// OpenAI-compatible REST API on http://localhost:1234/v1 (/chat/completions,
// /models, /embeddings). Talking to that surface reuses Arco's existing
// HTTP-provider plumbing for near-zero cost and avoids a dependency that would
// have to track the app's version for features Arco already owns (its own
// tool-loop). The `lms` CLI is at most an OPTIONAL capability-enrichment side-
// channel (NOT built in v1 — see probeLmstudio).
//
// Implementation note (reuse vs fork): this mirrors the wire-format handling
// of llama.cpp (server/src/providers/llamacpp.ts) — both speak OpenAI
// /v1/chat/completions streaming (SSE `data:` lines, `[DONE]` terminator,
// fragmented tool_calls, `usage` object). It deliberately does NOT import
// llama.cpp's `streamOneTurn`: that method is fused to llama.cpp's lifecycle
// manager (ensureLoaded / slot-erase) and its full auto-recovery state machine,
// so lifting it would either drag that coupling in or force an invasive
// refactor of a load-bearing provider. Instead this module reuses the genuinely
// shared, side-effect-free building blocks both providers already lean on
// (ThinkSplitter, parseRenderedTranscript, ollamaTools, ToolLoopDetector,
// deterministicSummary/toolCapContinuationMessage) and implements the standard
// OpenAI streaming loop directly against a configurable remote base URL. The
// remote endpoint means there is NO slot-erase, NO warmup wait, and NO
// per-spawn model load — LM Studio's app handles JIT loading on its side.

const DEFAULT_BASE = 'http://localhost:1234/v1';

// Resolve the operator-configured base URL. Cascade mirrors Ollama's
// (settings → env → localhost). LM Studio's REST surface lives under /v1, so
// tolerate a bare host:port by appending /v1 when the suffix is absent — an
// operator who pastes "http://workstation:1234" still works.
function normalizeBase(raw: string): string {
  let base = raw.trim().replace(/\/+$/, '');
  if (!/\/v\d+$/.test(base)) base = `${base}/v1`;
  return base;
}

export function lmstudioBaseFromEnv(): string {
  return normalizeBase(process.env.LMSTUDIO_URL_BASE ?? DEFAULT_BASE);
}

export async function getLmstudioBase(): Promise<string> {
  const settings = await readSettings();
  const configured = settings.lmstudio?.baseUrl;
  if (!configured) return lmstudioBaseFromEnv();
  // DD12 — configured may be a literal URL or an unresolved `!cmd` / `${ENV}`
  // ref. Resolve, then normalize/validate AFTER resolution; on a failed/empty
  // resolution fall back to the env default. Never logs the resolved value.
  const resolved = await resolveConfigValue(configured);
  const v = resolved.value?.trim();
  if (v && /^https?:\/\//.test(v)) return normalizeBase(v);
  if (resolved.error) console.warn(`[lmstudio] baseUrl ref did not resolve (${resolved.error}); using default`);
  return lmstudioBaseFromEnv();
}

// Tool-loop cap. Same rationale as llama.cpp's: local thinking models need
// rope for multi-step coding work, but unbounded loops hammer the backend and
// grow the message stack. Tune via ARCO_LMSTUDIO_MAX_TOOL_TURNS.
const MAX_TOOL_TURNS = (() => {
  const env = process.env.ARCO_LMSTUDIO_MAX_TOOL_TURNS;
  if (env) {
    const n = parseInt(env, 10);
    if (Number.isFinite(n) && n > 0 && n <= 200) return n;
  }
  return 25;
})();

// Tool-result truncation thresholds — keep the message stack lean across the
// multi-turn loop. Identical defaults/rationale to llama.cpp.
const TOOL_RESULT_HEAD_BYTES = (() => {
  const env = process.env.ARCO_LMSTUDIO_TOOL_HEAD_BYTES;
  if (env) { const n = parseInt(env, 10); if (Number.isFinite(n) && n >= 0) return n; }
  return 4096;
})();
const TOOL_RESULT_TAIL_BYTES = (() => {
  const env = process.env.ARCO_LMSTUDIO_TOOL_TAIL_BYTES;
  if (env) { const n = parseInt(env, 10); if (Number.isFinite(n) && n >= 0) return n; }
  return 2048;
})();

// Coalescing window for reasoning deltas (same saturation hazard as llama.cpp;
// see THINKING_FLUSH_MS there). Tune via ARCO_LMSTUDIO_THINKING_FLUSH_MS.
const THINKING_FLUSH_MS = (() => {
  const env = process.env.ARCO_LMSTUDIO_THINKING_FLUSH_MS;
  if (env) {
    const n = parseInt(env, 10);
    if (Number.isFinite(n) && n >= 0 && n <= 5000) return n;
  }
  return 100;
})();

// OpenAI chat-completion message shape (same as llama.cpp's). Content is a
// string in the common case or an array of typed parts for multimodal.
type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ContentPart[];
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  reasoning_content?: string;
  // Hosted connections: structured reasoning returned with a tool call, sent
  // back unchanged during the same turn's tool rounds.
  reasoning_details?: unknown[];
}

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string }; // OpenAI sends arguments as a JSON string
}

interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  stream: true;
  reasoning_effort?: string;
  tools?: Array<{ type: 'function'; function: OllamaToolDefinition['function'] }>;
  stream_options?: { include_usage: boolean };
}

// Stall timeout: abort a stream that emits no SSE event for this long so a
// wedged backend doesn't hang the turn forever. Generous because a remote
// LM Studio host may pause while JIT-loading a model on first request.
const STALL_TIMEOUT_MS = (() => {
  const env = process.env.ARCO_LMSTUDIO_STALL_TIMEOUT_MS;
  if (env) { const n = parseInt(env, 10); if (Number.isFinite(n) && n >= 1000) return n; }
  return 120_000;
})();

// Strata shares the OpenAI wire loop while keeping discovery and policy separate.
export interface OpenAIHttpConnection {
  name: 'lmstudio' | 'strata' | 'deepseek' | 'openrouter' | 'allmodels';
  label: string;
  base: () => Promise<string>;
  probe: typeof probeLmstudio;
  chatWeb?: boolean;
  // The shared runtime already caps Read at 32K and other tools at 64K.
  // Large-context connections can retain that result without a second trim.
  toolResultPolicy?: 'runtime' | 'compact';
  prepare?: (base: string, model: string, signal: AbortSignal, notice: (text: string) => void) => Promise<void>;
  // ── Hosted connections (OpenRouter, ALLMODELS). All optional; a local connection sets none. ──
  // A hosted API: read reasoning, cached-token counts, cost and error events
  // from the stream, and report the model's context window.
  hosted?: boolean;
  // Tool rounds allowed before the one-time recap. Default 25.
  maxToolTurns?: number;
  // Resolved for every request and never kept on the worker, so a key that
  // is replaced or cleared mid-conversation takes effect on the next request.
  headers?: () => Promise<Record<string, string>>;
  // Capabilities of one model, when the probe's list may not include it.
  modelCapabilities?: (model: string) => Promise<LmstudioModelCapabilities>;
  // Extra request-body fields. Unset options must be absent, not null.
  requestOptions?: (config: WorkerConfig, capabilities: LmstudioModelCapabilities | undefined) => Record<string, unknown>;
  // Returns the messages to send for one request. `historyEnd` is the count of
  // leading system and prior-history messages; `previousEnd` is the message
  // count of this turn's previous request (0 for the first). Must not change
  // the messages it is given.
  shapeMessages?: (messages: readonly any[], historyEnd: number, previousEnd: number) => any[];
  // Text-only: offer no tools and refuse any tool call.
  toolsDisabled?: (config: WorkerConfig) => boolean;
  describeHttpError?: (status: number, detail: string) => string;
  // Applied to every error or notice that quotes upstream text.
  redact?: (text: string) => Promise<string>;
}
const LMSTUDIO_CONNECTION: OpenAIHttpConnection = {
  name: 'lmstudio', label: 'LM Studio', base: getLmstudioBase, probe: probeLmstudio,
};

export class OpenAIHttpWorkerProcess extends EventEmitter implements ProviderProcess {
  readonly id: string;
  readonly config: WorkerConfig;
  private abortController: AbortController | null = null;
  private _status: WorkerStatus = 'spawning';
  private _output = '';
  private outputCapped = false;
  private advertisedTools = new Set<string>();
  private modelContextWindow?: number;
  private thinkingBuf = '';
  private thinkingFlushTimer: NodeJS.Timeout | null = null;

  constructor(id: string, config: WorkerConfig, private readonly connection = LMSTUDIO_CONNECTION) {
    super();
    this.id = id;
    this.config = config;
    this.registry = new LocalMcp(config);
  }

  private emitThinking(chunk: string, flush = false): void {
    if (chunk) this.thinkingBuf += chunk;
    if (THINKING_FLUSH_MS === 0 || flush) {
      if (this.thinkingFlushTimer) { clearTimeout(this.thinkingFlushTimer); this.thinkingFlushTimer = null; }
      if (this.thinkingBuf.length > 0) {
        const out = this.thinkingBuf; this.thinkingBuf = ''; this.emit('thinking', out);
      }
      return;
    }
    if (this.thinkingFlushTimer) return;
    this.thinkingFlushTimer = setTimeout(() => {
      this.thinkingFlushTimer = null;
      if (this.thinkingBuf.length === 0) return;
      const out = this.thinkingBuf; this.thinkingBuf = ''; this.emit('thinking', out);
    }, THINKING_FLUSH_MS);
  }

  get status(): WorkerStatus { return this._status; }
  get output(): string { return this._output; }

  spawn(prompt: string): void {
    this.abortController = new AbortController();
    void this.run(prompt).catch((err) => {
      if (!this.isAborted(err)) this.fail(`${this.connection.label}: ${err instanceof Error ? err.message : String(err)}`);
    }).finally(() => this.registry.close());
  }

  // Build OpenAI-shaped messages. Same byte-stability rules as the llama.cpp
  // path: system + prior turns unchanged across calls so the backend's prefix
  // cache (if any) hits; only the final user message grows. Effort 'low' →
  // /no_think prefix on the system message for Qwen-family models.
  private visionCapable = false;
  private capabilities: LmstudioModelCapabilities | undefined;
  // Leading system and prior-history messages, and the message count of this
  // turn's previous request. Both feed the connection's shapeMessages hook.
  private historyEnd = 0;
  private previousRequestEnd = 0;

  private async buildMessages(userPrompt: string): Promise<ChatMessage[]> {
    const messages: ChatMessage[] = [];
    const noThink = this.connection.name === 'lmstudio' && this.config.effort === 'low';
    // docs/GOTCHAS.md - fold the operator's north-star at the top of the
    // system message. Covers operator turns AND primitive seeds. Blank ⇒ unchanged.
    // The output-style addendum closes the system message (null for normal);
    // it is fixed text, so the message stays the same from turn to turn.
    const baseSystem = [goalBlock(this.config.goal), this.config.systemPrompt, outputStyleAddendum(this.config.outputStyle)]
      .filter((s): s is string => typeof s === 'string' && s.length > 0)
      .join('\n\n');
    const systemContent = noThink
      ? (baseSystem ? `/no_think\n${baseSystem}` : '/no_think')
      : baseSystem;
    if (systemContent) messages.push({ role: 'system', content: systemContent });

    if (this.config.appendSystemPrompt) {
      if (this.config.voiceOperator) {
        for (const m of parseComputerHistory(this.config.appendSystemPrompt)) messages.push({ ...m,
          ...(m.tool_calls ? { tool_calls: m.tool_calls.map((t) => ({ ...t, function: { ...t.function, arguments: JSON.stringify(t.function.arguments) } })) } : {}),
        } as ChatMessage);
      } else {
        // A saved compaction summary stands in for everything before its
        // boundary; the transcript then holds only the turns after it.
        if (this.connection.hosted && this.config.openrouterCompactSummary) messages.push(...compactSummaryMessages(this.config.openrouterCompactSummary));
        for (const m of parseRenderedTranscript(this.config.appendSystemPrompt)) {
          messages.push({ role: m.role as 'user' | 'assistant', content: m.content });
        }
      }
    } else if (this.connection.hosted && this.config.openrouterCompactSummary) {
      messages.push(...compactSummaryMessages(this.config.openrouterCompactSummary));
    }
    this.historyEnd = messages.length;

    const prior = await prepareLocalFileContext(this.config, this.visionCapable, this.abortController?.signal);
    for (const notice of prior.notices) this.emit('system_notice', notice);
    const prepared = await prepareProviderAttachments(this.config.attachments, this.visionCapable, this.abortController?.signal, false, this.config.interactionMode === 'chat' && !this.config.voiceOperator);
    await rememberLocalAttachments(this.config, prepared, data => this.emit('file_context', data), text => this.emit('system_notice', text), this.abortController?.signal);
    const imageParts: ContentPart[] = [...prepared.images, ...prior.images].map((image) => ({type: 'image_url', image_url: {url: `data:${image.mediaType};base64,${image.data}`}}));
    let text = userPrompt;
    if (this.connection.chatWeb) {
      const reminder = ollamaChatWebReminder(this.config);
      if (reminder) text += `\n\n${reminder}`;
    }
    if (prepared.text) text += '\n\n' + prepared.text;
    if (prior.text) text += '\n\n' + prior.text;

    if (imageParts.length > 0) {
      messages.push({ role: 'user', content: [{ type: 'text', text }, ...imageParts] });
    } else {
      messages.push({ role: 'user', content: text });
    }
    return messages;
  }

  private emitText(chunk: string): void {
    if (!chunk || this.outputCapped) return;
    const remaining = MAX_WORKER_OUTPUT_BYTES - this._output.length;
    if (chunk.length <= remaining) {
      this._output += chunk;
      this.emit('text', chunk);
    } else {
      const fit = remaining > 0 ? chunk.slice(0, remaining) : '';
      if (fit) { this._output += fit; this.emit('text', fit); }
      this._output += OUTPUT_TRUNCATION_NOTICE;
      this.emit('text', OUTPUT_TRUNCATION_NOTICE);
      this.outputCapped = true;
      this.kill();
    }
  }

  // One streaming /v1/chat/completions call. Returns the assembled assistant
  // message, finish reason, and usage. `stalled` is set when no SSE event
  // arrived for STALL_TIMEOUT_MS (caller fails the turn). `null` = a hard
  // failure that already emitted 'error'.
  private async streamOneTurn(
    baseUrl: string,
    modelName: string,
    messages: ChatMessage[],
    tools: OllamaToolDefinition[] | undefined,
  ): Promise<{
    assistantMessage: ChatMessage;
    finishReason: string | null;
    usage: { inputTokens: number; outputTokens: number; cachedTokens?: number; cost?: number };
    stalled: boolean;
    genSpeed: GenerationSpeed | null;
  } | null> {
    const visionMessages = openAiVisionMessages(messages, this.visionCapable);
    const shaped = this.connection.shapeMessages
      ? this.connection.shapeMessages(visionMessages, this.historyEnd, this.previousRequestEnd)
      : visionMessages;
    this.previousRequestEnd = messages.length;
    let extraHeaders: Record<string, string> = {};
    // No await without the hook: a local connection reaches fetch in the same tick.
    try { if (this.connection.headers) extraHeaders = await this.connection.headers(); }
    catch (err) { this.fail(`${this.connection.label}: ${err instanceof Error ? err.message : String(err)}`); return null; }
    const body: ChatCompletionRequest = {
      model: modelName,
      messages: shaped,
      stream: true,
      ...(this.connection.requestOptions?.(this.config, this.capabilities) ?? {}),
      ...(this.connection.name === 'deepseek' ? { max_tokens: 16384, reasoning_budget_tokens: 8192 } : {}),
      stream_options: { include_usage: true },
      ...((this.connection.name === 'strata' || this.connection.name === 'deepseek') ? { reasoning_effort: ['none', 'low', 'medium'].includes(this.config.effort) ? this.config.effort : 'high' } : {}),
      ...(tools && tools.length > 0 ? {
        tools: tools.map((t) => ({ type: 'function' as const, function: t.function })),
      } : {}),
    };

    let res: Response;
    try {
      res = await requestWithDeadline(this.abortController!.signal, STALL_TIMEOUT_MS, (signal) => fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...extraHeaders },
        body: JSON.stringify(body),
        signal,
      }));
    } catch (err) {
      if (this.isAborted(err)) return null;
      this.fail(await this.redacted(`${this.connection.label} request failed: ${err instanceof Error ? err.message : String(err)} (base ${baseUrl})`));
      return null;
    }

    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '');
      this.fail(await this.redacted(this.connection.describeHttpError?.(res.status, detail) ?? `${this.connection.label} HTTP ${res.status}: ${detail.slice(0, 200)}`));
      return null;
    }

    const splitter = new ThinkSplitter();
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let finishReason: string | null = null;
    let rawContent = '';
    let rawReasoning = '';
    let stalled = false;
    let genSpeed: GenerationSpeed | null = null;
    let cachedTokens: number | undefined;
    let cost: number | undefined;
    let streamError = '';
    const reasoningDetails: Array<Record<string, unknown>> = [];
    const hosted = this.connection.hosted === true;
    const partialToolCalls = new Map<number, { id: string; name: string; argFragments: string[] }>();

    // Stall-bounded read: race reader.read() against a per-read timeout so a
    // wedged backend doesn't hang the turn forever.
    const readWithStall = async (): Promise<{ value?: Uint8Array; done: boolean }> => {
      let timer: NodeJS.Timeout | null = null;
      try {
        return await Promise.race([
          reader.read(),
          new Promise<{ value?: undefined; done: true }>((resolve) => {
            timer = setTimeout(() => {
              stalled = true;
              reader.cancel().catch(() => { /* already gone */ });
              resolve({ done: true });
            }, STALL_TIMEOUT_MS);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    try {
      let streamEnded = false;
      while (!streamEnded) {
        if (this.abortController?.signal.aborted) {
          reader.cancel().catch(() => { /* already gone */ });
          break;
        }
        const { value, done } = await readWithStall();
        if (stalled) break;
        if (done) {
          streamEnded = true;
          if (buf.trim().length === 0) break;
          buf += '\n';
        } else {
          buf += decoder.decode(value, { stream: true });
        }
        // SSE framing: each event is one or more `data: ...` lines, blank-line
        // separated. OpenAI servers emit a single data line per event.
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') {
            streamEnded = true;
            reader.cancel().catch(() => { /* response already ended */ });
            break;
          }
          let evt: {
            choices?: Array<{
              delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown; reasoning_details?: unknown; tool_calls?: unknown };
              finish_reason?: string | null;
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: unknown; prompt_tokens_details?: { cached_tokens?: unknown } | null };
            error?: { message?: unknown; code?: unknown };
            timings?: { predicted_n?: unknown; predicted_ms?: unknown; prompt_n?: unknown; prompt_ms?: unknown };
          };
          try { evt = JSON.parse(payload); } catch { continue; }

          if ((this.connection.name === 'strata' || this.connection.name === 'deepseek') && evt.timings) {
            const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
            const timing = evt.timings;
            const sample = {
              decodeTokens: positive(timing.predicted_n), decodeMs: positive(timing.predicted_ms),
              prefillTokens: positive(timing.prompt_n), prefillMs: positive(timing.prompt_ms),
            };
            if (sample.decodeMs > 0 || sample.prefillMs > 0) genSpeed = sample;
          }
          // A hosted API reports a failure after the stream opened as an
          // error event instead of an HTTP status.
          if (hosted && evt.error) {
            streamError = typeof evt.error.message === 'string' && evt.error.message ? evt.error.message : `error ${String(evt.error.code ?? 'unknown')}`;
            streamEnded = true;
            reader.cancel().catch(() => { /* response already ended */ });
            break;
          }
          const choice = evt.choices?.[0];
          // Native reasoning split. LM Studio (like llama-server with
          // --reasoning-format auto) surfaces a thinking model's reasoning in
          // delta.reasoning_content, leaving delta.content for the final
          // answer. Route it straight to the thinking channel; ThinkSplitter
          // handles the legacy <think>...</think>-in-content format below.
          if (choice?.delta?.reasoning_content !== undefined && typeof choice.delta.reasoning_content === 'string' && choice.delta.reasoning_content.length > 0) {
            rawReasoning += choice.delta.reasoning_content;
            this.emitThinking(choice.delta.reasoning_content);
          } else if (hosted && typeof choice?.delta?.reasoning === 'string' && choice.delta.reasoning.length > 0) {
            // OpenRouter's name for the same stream. One event never carries
            // both, so the text is shown once.
            rawReasoning += choice.delta.reasoning;
            this.emitThinking(choice.delta.reasoning);
          }
          if (hosted && choice?.delta?.reasoning_details) mergeReasoningDetails(reasoningDetails, choice.delta.reasoning_details);
          if (choice?.delta?.content !== undefined && typeof choice.delta.content === 'string' && choice.delta.content.length > 0) {
            const { thinking, text } = splitter.push(choice.delta.content);
            if (thinking) this.emitThinking(thinking);
            if (text) { rawContent += text; this.emitText(text); }
          }
          if (Array.isArray(choice?.delta?.tool_calls)) {
            for (const tc of choice.delta.tool_calls) {
              const item = tc as { index?: number; id?: string; function?: { name?: string; arguments?: string } };
              const idx = typeof item.index === 'number' ? item.index : 0;
              let entry = partialToolCalls.get(idx);
              if (!entry) {
                entry = { id: item.id ?? randomUUID(), name: item.function?.name ?? '', argFragments: [] };
                partialToolCalls.set(idx, entry);
              }
              if (item.id) entry.id = item.id;
              if (item.function?.name) entry.name = item.function.name;
              if (typeof item.function?.arguments === 'string') entry.argFragments.push(item.function.arguments);
            }
          }
          if (choice?.finish_reason) finishReason = choice.finish_reason;
          if (evt.usage) {
            if (typeof evt.usage.prompt_tokens === 'number') inputTokens = evt.usage.prompt_tokens;
            if (typeof evt.usage.completion_tokens === 'number') outputTokens = evt.usage.completion_tokens;
            if (hosted) {
              const cached = evt.usage.prompt_tokens_details?.cached_tokens;
              if (typeof cached === 'number' && Number.isFinite(cached) && cached >= 0) cachedTokens = cached;
              if (typeof evt.usage.cost === 'number' && Number.isFinite(evt.usage.cost) && evt.usage.cost >= 0) cost = evt.usage.cost;
            }
          }
        }
      }
    } catch (err) {
      this.emitThinking('', true);
      if (this.isAborted(err)) return null;
      this.fail(`${this.connection.label} stream interrupted: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }

    const drained = splitter.flush();
    if (drained.thinking) this.emitThinking(drained.thinking);
    if (drained.text) { rawContent += drained.text; this.emitText(drained.text); }
    this.emitThinking('', true);
    if (streamError) {
      this.fail(await this.redacted(`${this.connection.label} stopped the response: ${streamError.replace(/\s+/g, ' ').slice(0, 300)}`));
      return null;
    }

    const assembled: ToolCall[] = [];
    for (const [, entry] of [...partialToolCalls.entries()].sort(([a], [b]) => a - b)) {
      assembled.push({
        id: entry.id,
        type: 'function',
        function: { name: entry.name, arguments: entry.argFragments.join('') },
      });
    }

    const assistantMessage: ChatMessage = { role: 'assistant', content: rawContent };
    if (assembled.length > 0) assistantMessage.tool_calls = assembled;
    if ((this.connection.name === 'strata' || this.connection.name === 'deepseek') && rawReasoning) assistantMessage.reasoning_content = rawReasoning;
    // Only a message that continues into a tool round needs its reasoning
    // sent back; a final answer ends the turn.
    // reasoning_details is OpenRouter's field; no other API is sent it.
    if (this.connection.name === 'openrouter' && assembled.length > 0 && reasoningDetails.length > 0) assistantMessage.reasoning_details = reasoningDetails;

    return { assistantMessage, finishReason, usage: { inputTokens, outputTokens, ...(cachedTokens !== undefined ? { cachedTokens } : {}), ...(cost !== undefined ? { cost } : {}) }, stalled, genSpeed };
  }

  // Same dispatch contract as the Ollama/llama.cpp paths: AUTO mode executes,
  // SAFE mode refuses with a string the model treats as the tool result so the
  // loop converges without operator-approval ping-pong. Per-turn loop detector
  // intercepts identical (name, args) calls past the threshold.
  private registry: LocalMcp;

  private async dispatchToolCalls(
    calls: ToolCall[],
    autoMode: boolean,
    loopDetector: ToolLoopDetector,
  ): Promise<ChatMessage[]> {
    const runtimeEvents = this.connection.name === 'strata' || this.connection.name === 'deepseek' || this.connection.hosted === true;
    // Tool-call rules (see localToolDispatch.ts): a name not offered this turn
    // or outside the Chat boundary is refused first; a Computer chat runs its
    // tools after that check.
    const rules: LocalToolRules = {
      computer: 'after-boundary',
      boundary: (name) => !this.advertisedTools.has(name) || !ollamaToolCallAllowed(this.config, name) ? toolNotEnabledResult(name) : null,
      unknownTool: localUnknownToolResult,
      endTurnOnRepeat: true,
    };
    const toolImages: ProviderImage[] = [];
    const toolDocuments: SavedToolText[] = [];
    const rt: LocalToolRuntime = {
      isKnownTool: (name) => this.registry.has(name),
      cwd: this.config.cwd,
      autoMode,
      computerChat: this.config.interactionMode === 'chat' && this.config.voiceOperator === true,
      loop: loopDetector,
      runComputer: (name, args) => executeComputerTool(this.config.workflowId, name, args),
      runTool: (name, args, cwd) => this.registry.has(name) ? this.registry.call(name, args, toolImages, toolDocuments) : executeOllamaTool(name, args, { cwd, abortSignal: this.abortController?.signal, handoffHistoryToken: historyBinding(this.config)?.token, workflowId: this.config.workflowId, clusterId: this.config.clusterId, taskBoardAttached: this.config.clusterTaskBoardAttached, accessMode: this.config.clusterAccessMode, onImages: (images) => toolImages.push(...images), readPathResolver: value => resolveLocalContextRead(this.config, value), onFileContent: result => { if (!['text', 'image', 'binary', 'error'].includes(result.kind)) toolDocuments.push({ name: String(args.file_path ?? name), text: result.text }); } }),
      notice: (text) => this.emit('system_notice', text),
    };
    const results = await dispatchLocalToolCalls(calls, () => this.abortController?.signal.aborted === true, async (call) => {
      const imageStart = toolImages.length, documentStart = toolDocuments.length;
      const name = call.function.name;
      const parsed = parseToolArguments(call.function.arguments);
      const { args } = parsed;
      this.emit('tool_use', { name, input: JSON.stringify(args), id: call.id, toolUseId: call.id,
        ...(runtimeEvents ? { id: call.id, status: 'started', provider: this.connection.name } : {}) });
      const result = await decideLocalToolCall(name, parsed, rules, rt);
      const mediaReceipt = await rememberLocalToolMedia(this.config, name, args, call.id, toolImages.slice(imageStart), toolDocuments.slice(documentStart), data => this.emit('file_context', data), text => this.emit('system_notice', text), this.abortController?.signal);
      if (this.config.voiceOperator) this.emit('tool_use', { name, input: JSON.stringify(args), id: call.id, toolUseId: call.id, status: result.startsWith('[error]') ? 'failed' : 'completed', output: this.config.voiceOperator ? result : mediaReceipt, ...(mediaReceipt ? { mediaReceipt } : {}) });
      const stored = this.connection.toolResultPolicy === 'runtime'
        ? result
        : truncateLocalToolResult(name, result, 'LM Studio', TOOL_RESULT_HEAD_BYTES, TOOL_RESULT_TAIL_BYTES);
      if (runtimeEvents && stored !== result) {
        this.emit('system_notice', `${this.connection.label} ${name} tool result trimmed: ${Buffer.byteLength(result)} → ${Buffer.byteLength(stored)} bytes; re-run with a narrower query or range for omitted content.`);
      }
      if (runtimeEvents) {
        this.emit('tool_use', { name, input: JSON.stringify(args), id: call.id, toolUseId: call.id, provider: this.connection.name,
          status: result.startsWith('[error]') ? 'failed' : 'completed', output: stored, ...(mediaReceipt ? { mediaReceipt } : {}) });
      }
      return { role: 'tool', content: stored, tool_call_id: call.id } as ChatMessage;
    });
    if (toolImages.length) results.push(openAiImageMessage(toolImages));
    return results;
  }

  private async run(prompt: string): Promise<void> {
    const startedAt = Date.now();
    // Text-only by choice: no MCP server is started for tools that are never offered.
    const registryTools = this.connection.toolsDisabled?.(this.config) === true ? [] : await this.registry.open();
    if (this.abortController?.signal.aborted) { this.registry.close(); return; }

    const baseUrl = await this.connection.base();

    // Resolve the model. The operator's chosen id is forwarded as-is to LM
    // Studio (it loads JIT on its side). An empty selection asks the backend
    // for its first available model so a bare tab still works.
    let modelName = this.config.model?.trim() ?? '';
    if (!modelName && this.connection.hosted) {
      // A hosted catalog holds hundreds of models at very different prices;
      // none is a safe default.
      this.fail(`No ${this.connection.label} model is selected. Pick a model in CONFIG, or pin one in Settings > Providers & models > ${this.connection.label}.`);
      return;
    }
    if (!modelName) {
      try {
        const probe = await this.connection.probe();
        modelName = probe.models[0] ?? '';
      } catch { /* fall through — empty model name fails below with a clear error */ }
    }
    if (!modelName) {
      this.fail(`no ${this.connection.label} model selected and none discovered at ${baseUrl}/models — load a model in ${this.connection.label} and refresh`);
      return;
    }

    if (this.abortController?.signal.aborted) return;
    await this.connection.prepare?.(baseUrl, modelName, this.abortController!.signal, (notice) => this.emit('system_notice', notice));
    if (this.abortController?.signal.aborted) return;
    this._status = 'running';
    markAvailable(this.connection.name);
    const capabilities = await this.connection.probe();
    // A hosted model may be one the picker list does not hold (a custom slug
    // while other models are pinned), so its entry is looked up by itself.
    this.capabilities = capabilities.capabilities?.[modelName] ?? await this.connection.modelCapabilities?.(modelName);
    if (this.connection.name === 'strata' || this.connection.name === 'deepseek' || this.connection.hosted) {
      this.modelContextWindow = this.capabilities?.numCtx;
    }
    this.visionCapable = this.capabilities?.vision === true;
    const toolsOffByChoice = this.connection.toolsDisabled?.(this.config) === true;
    // A hosted model whose catalog entry says it cannot call tools is rejected
    // by the API when any tool is offered, so it runs text-only as well.
    const toolsOffByModel = !toolsOffByChoice && this.connection.hosted === true && this.capabilities?.tools === false;
    const toolsOff = toolsOffByChoice || toolsOffByModel;
    await prepareProviderHistory(this.config, { toolsSupported: !toolsOff && (this.connection.name === 'lmstudio'
      ? this.capabilities?.trainedForToolUse === true
      : this.capabilities?.tools === true) });
    if (this.abortController?.signal.aborted) return;
    this.emit('init', { model: modelName });
    if (this.abortController?.signal.aborted) return;

    if (this.abortController?.signal.aborted) return;
    const messages = await this.buildMessages(prompt);

    let tools: OllamaToolDefinition[] | undefined;
    if (this.config.cwd && this.config.interactionMode !== 'chat') {
      const all = [...registryTools, ...getOllamaToolDefinitions({ historyEnabled: !!historyBinding(this.config), workflowEnabled: !!this.config.cwd && !!this.config.workflowId, clusterEnabled: !!this.config.clusterId && !!this.config.workflowId, taskBoardAttached: this.config.clusterTaskBoardAttached, mailboxOnly: this.config.clusterAccessMode !== undefined && this.config.clusterAccessMode !== 'standard' })];
      tools = this.config.tools
        ? all.filter((t) => this.config.tools!.includes(t.function.name))
        : all;
    }
    if (this.connection.chatWeb || this.config.voiceOperator) tools = ollamaToolCandidates(this.config, registryTools);
    // Text-only: nothing is offered, so every tool name is outside the
    // advertised set and a tool call cannot run.
    if (toolsOffByModel && tools?.length) {
      this.emit('system_notice', `${this.connection.label} reports that ${modelName} does not support tool use, so this turn runs text-only: no file, command, web or cluster tools. Pick a model that lists tools to use them.`);
    }
    if (toolsOff) tools = undefined;
    this.advertisedTools = new Set(tools?.map((t) => t.function.name) ?? []);
    const autoMode = this.connection.chatWeb ? ollamaToolsAutoExecute(this.config) : this.config.skipPermissions === true;

    // lastInputTokens = prompt_tokens of the FINAL iteration (true context fill
    // at turn end). totalOutputTokens = summed output across iterations (real
    // generation cost). Same accounting rationale as llama.cpp — never sum
    // input across iterations (the OpenAI usage shape returns the full prompt
    // count per call, so summing inflates the CTX bar 3-5x).
    let lastInputTokens = 0;
    let totalOutputTokens = 0;
    let turnGenSpeed: GenerationSpeed | null = null;
    // Hosted: cost adds up over the turn's requests; the cached count is the
    // final request's, the same request lastInputTokens describes.
    let totalCost = 0;
    let lastCachedTokens: number | undefined;
    const maxToolTurns = this.connection.maxToolTurns ?? MAX_TOOL_TURNS;

    const loopDetector = new ToolLoopDetector();
    let toolTurn = 0;
    // One tool-cap continuation is granted: at MAX_TOOL_TURNS, inject a
    // deterministic recap and reset the counter so a genuinely long task can
    // finish. A second cap hit fails for real.
    let toolCapContinued = false;

    while (toolTurn < maxToolTurns) {
      if (this.abortController?.signal.aborted) return;

      const turnResult = await this.streamOneTurn(baseUrl, modelName, messages, tools);
      if (turnResult === null) return;

      if (turnResult.stalled) {
        this.fail(`${this.connection.label} stream stalled (no event in ${STALL_TIMEOUT_MS}ms) — backend at ${baseUrl} may be loading or stuck`);
        return;
      }

      lastInputTokens = turnResult.usage.inputTokens;
      totalOutputTokens += turnResult.usage.outputTokens;
      turnGenSpeed = addGenSpeed(turnGenSpeed, turnResult.genSpeed);
      totalCost += turnResult.usage.cost ?? 0;
      lastCachedTokens = turnResult.usage.cachedTokens;

      // Text-only: a tool call is dropped before it reaches the history, and
      // whatever text came with it is the reply.
      if (toolsOff && turnResult.assistantMessage.tool_calls?.length) {
        const refused = turnResult.assistantMessage.tool_calls.map((call) => call.function.name || 'unnamed').join(', ');
        delete turnResult.assistantMessage.tool_calls;
        delete turnResult.assistantMessage.reasoning_details;
        const remedy = toolsOffByModel ? 'pick a model that supports tool use' : 'turn off Text-only in CONFIG';
        this.emit('system_notice', `${this.connection.label} text-only mode: refused ${refused}. This tab offers no tools; ${remedy} to allow them.`);
        if (this._output.length === 0) {
          this.fail(`${this.connection.label} text-only mode: the model answered with a tool call (${refused}) and no text. Pick a model that writes without tools, or ${remedy}.`);
          return;
        }
      }
      messages.push(turnResult.assistantMessage);

      const toolCalls = turnResult.assistantMessage.tool_calls;
      const expectsTools = !toolsOff && (turnResult.finishReason === 'tool_calls' || (toolCalls && toolCalls.length > 0));

      if (!expectsTools) {
        if (this._output.length === 0 && totalOutputTokens === 0) {
          this.fail(`${this.connection.label} returned no output (model ${modelName})`);
          return;
        }
        this._status = 'completed';
        this.emit('result', {
          text: this._output,
          costUsd: totalCost,
          modelContextWindow: this.modelContextWindow,
          lastPromptTokens: lastInputTokens,
          ...(turnGenSpeed ? { genSpeed: turnGenSpeed } : {}),
          durationMs: Date.now() - startedAt,
          // cache_read_input_tokens is a subset of input_tokens here (the
          // OpenAI shape), as it is for Codex.
          usage: { input_tokens: lastInputTokens, output_tokens: totalOutputTokens, ...(lastCachedTokens !== undefined ? { cache_read_input_tokens: lastCachedTokens } : {}) },
        });
        return;
      }

      const toolResults = await this.dispatchToolCalls(toolCalls!, autoMode, loopDetector);
      if (this.abortController?.signal.aborted) return;
      messages.push(...toolResults);
      toolTurn++;

      // Mid-turn steer hook (Phase 5 parity with llama.cpp): drain anything
      // the operator typed while tools were dispatching and append as user
      // messages so the next call sees them.
      const drainSteer = this.config.drainSteer;
      if (drainSteer) {
        for (const item of drainSteer()) {
          const prepared = await prepareProviderAttachments(item.attachments, this.visionCapable, this.abortController?.signal, false, this.config.interactionMode === 'chat' && !this.config.voiceOperator);
          await rememberLocalAttachments({ ...this.config, attachments: item.attachments, fileContextInputIds: item.clientMessageId ? [item.clientMessageId] : this.config.fileContextInputIds }, prepared, data => this.emit('file_context', data), text => this.emit('system_notice', text), this.abortController?.signal);
          const text = [item.content,prepared.text].filter(Boolean).join('\n\n');
          messages.push({role:'user',content:prepared.images.length ? [{type:'text',text},...prepared.images.map(image=>({type:'image_url' as const,image_url:{url:`data:${image.mediaType};base64,${image.data}`}}))] : text});
        }
      }

      if (loopDetector.terminationRequested()) {
        this.fail(`tool-loop coaching ignored beyond threshold (model ${modelName})`);
        return;
      }

      if (toolTurn >= maxToolTurns) {
        if (toolCapContinued) {
          this.fail(`${this.connection.label} tool-loop exceeded ${maxToolTurns} iterations twice — terminating (model ${modelName})`);
          return;
        }
        toolCapContinued = true;
        this.emit('system_notice', `auto-continue: hit ${maxToolTurns}-turn tool cap — injecting recap and resetting counter once`);
        const recap = deterministicSummary(messages);
        messages.push({ role: 'user', content: toolCapContinuationMessage(maxToolTurns, recap) });
        toolTurn = 0;
      }
    }

    this.fail(`${this.connection.label} tool-loop exceeded ${maxToolTurns} iterations (model ${modelName})`);
  }

  private isAborted(err: unknown): boolean {
    if (!err) return false;
    if (err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'))) return true;
    return false;
  }

  private async redacted(text: string): Promise<string> {
    try { return await this.connection.redact?.(text) ?? text; } catch { return text; }
  }

  private fail(message: string): void {
    if (this._status === 'failed') return;
    this._status = 'failed';
    this.emit('error', message);
  }

  kill(): void {
    this.registry.close();
    const wasRunning = this._status === 'running' || this._status === 'spawning';
    if (this.abortController && this._status !== 'completed') this.abortController.abort();
    // Drop buffered reasoning so the operator sees the last thing the model
    // said before they hit cancel. No slot-erase: the endpoint is remote and
    // owned by LM Studio's app (unlike llama-server, closing the connection
    // is the operator's responsibility on the LM Studio side).
    this.emitThinking('', true);
    if (wasRunning) {
      this._status = 'failed';
      this.emit('error', 'Worker killed');
    }
  }
}

export const LmstudioProvider: Provider = {
  create(id, config) {
    return new OpenAIHttpWorkerProcess(id, config);
  },
};

// Auth-side capability snapshot. Mirrors the Ollama/llama.cpp shape so the
// auth path can splat it into AuthStatus without provider-specific branching.
export interface LmstudioModelCapabilities {
  tools: boolean;
  trainedForToolUse?: boolean;
  vision: boolean;
  thinking: boolean;
  numCtx?: number;
}

// Probe LM Studio's OpenAI-compatible /v1/models endpoint to populate the
// model dropdown (so M13 doesn't repeat the M1 empty-dropdown gap). `up` is
// true iff the endpoint responds with a well-formed model list.
//
// Native /api/v1/models supplies vision metadata when available; older servers
// keep conservative flags. Loaded-instance ids and model keys both map to the
// OpenAI model id so the selected instance receives the correct capability.
export async function probeLmstudio(): Promise<{
  up: boolean;
  models: string[];
  capabilities?: Record<string, LmstudioModelCapabilities>;
  error?: string;
}> {
  const baseUrl = await getLmstudioBase();
  let res!: Response;
  let json: { data?: Array<{ id?: unknown }> } = {};
  let readingJson = false;
  try {
    await requestWithDeadline(undefined, 3000, async (signal) => {
      res = await fetch(`${baseUrl}/models`, { signal });
      if (res.ok) {
        readingJson = true;
        json = await res.json();
      }
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { up: false, models: [], error: readingJson
      ? `LM Studio /models returned non-JSON: ${detail}`
      : `LM Studio not reachable at ${baseUrl}: ${detail}` };
  }
  if (!res.ok) {
    return { up: false, models: [], error: `LM Studio /models HTTP ${res.status}` };
  }
  const models = Array.isArray(json.data)
    ? json.data.map((m) => (typeof m.id === 'string' ? m.id : '')).filter((s) => s.length > 0)
    : [];
  const capabilities: Record<string, LmstudioModelCapabilities> = {};
  for (const m of models) {
    // Conservative defaults — see the doc comment above. tools:true keeps the
    // picker badge on so capable models get the `tools` array; the engine
    // ignores it for non-tool models.
    capabilities[m] = { tools: true, vision: false, thinking: false };
  }
  try {
    const nativeUrl = baseUrl.replace(/\/v1\/?$/, '') + '/api/v1/models';
    await requestWithDeadline(undefined, 3000, async (signal) => {
      const response = await fetch(nativeUrl, {signal});
      if (!response.ok) return;
      const native = await response.json() as {models?: Array<{key?:string;capabilities?:{vision?:boolean;trained_for_tool_use?:boolean};loaded_instances?:Array<{id?:string;config?:{context_length?:number}}>;max_context_length?:number}>};
      for (const model of native.models ?? []) {
        for (const id of [model.key, ...(model.loaded_instances ?? []).map(i => i.id)]) {
          if (!id || !capabilities[id]) continue;
          capabilities[id].vision = model.capabilities?.vision === true;
          capabilities[id].trainedForToolUse = model.capabilities?.trained_for_tool_use;
        }
      }
    });
  } catch { /* Optional metadata endpoint; unknown vision stays off. */ }
  return { up: true, models, capabilities };
}
