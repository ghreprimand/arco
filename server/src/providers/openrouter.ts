import { sanitizeOpenRouterModels, sanitizeOpenRouterParams, type EffortLevel, type HostedApiProvider, type OpenRouterCatalogModel, type WorkerConfig } from '@arco/shared';
import { readSettings } from '../settings.js';
import { OpenAIHttpWorkerProcess, type LmstudioModelCapabilities, type OpenAIHttpConnection } from './lmstudio.js';
import { redactOpenRouterKey, resolveOpenRouterKey } from './openrouterAuth.js';
import { getOpenRouterBase, resolveOpenRouterBase } from './openrouterBase.js';
import { requestWithDeadline } from './requestDeadline.js';
import type { Provider } from './types.js';

export { mergeReasoningDetails } from './openrouterReasoning.js';

// OpenRouter: a hosted, OpenAI-compatible API in front of many model vendors.
// It reuses the shared HTTP worker (the same tool loop as LM Studio, Strata and
// DeepSeek) with four differences that live in this file:
//   - every request carries the operator's API key and Arco's attribution
//     headers, resolved fresh per request and never stored on the worker;
//   - the conversation prefix is append-only and carries cache_control
//     breakpoints, so vendors that bill cached input cheaply can reuse it;
//   - reasoning, cached-token counts and cost are read from the stream;
//   - it is not a local model: it is never queued behind other turns and the
//     local unload controls never touch it.

export const OPENROUTER_REFERER = 'https://github.com/ghreprimand/arco';
export const OPENROUTER_TITLE = 'Arco';
export const OPENROUTER_KEY_HINT = 'Save an OpenRouter API key in Settings > Providers & models > OpenRouter.';
const CATALOG_TTL_MS = 5 * 60_000;
const CATALOG_TIMEOUT_MS = 15_000;

export async function openRouterHeaders(): Promise<Record<string, string>> {
  const { key } = await resolveOpenRouterKey();
  if (!key) throw new Error(`No OpenRouter API key is configured. ${OPENROUTER_KEY_HINT}`);
  return { Authorization: `Bearer ${key}`, 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': OPENROUTER_TITLE };
}

// ── Model catalog ──

export function parseOpenRouterModels(json: unknown): OpenRouterCatalogModel[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: OpenRouterCatalogModel[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    const m = entry as { id?: unknown; name?: unknown; context_length?: unknown; architecture?: { input_modalities?: unknown }; supported_parameters?: unknown } | null;
    if (!m || typeof m.id !== 'string' || !m.id || seen.has(m.id)) continue;
    seen.add(m.id);
    const modalities = Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities : [];
    const parameters = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
    out.push({
      id: m.id,
      name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : m.id,
      ...(typeof m.context_length === 'number' && Number.isSafeInteger(m.context_length) && m.context_length > 0 ? { numCtx: m.context_length } : {}),
      vision: modalities.includes('image'),
      tools: parameters.includes('tools'),
      reasoning: parameters.includes('reasoning') || parameters.includes('include_reasoning'),
    });
  }
  return out;
}

interface CatalogEntry { fetchedAt: number; models: OpenRouterCatalogModel[]; error?: string; pending?: Promise<void> }
const catalogs = new Map<string, CatalogEntry>();
export function clearOpenRouterCatalogCache(): void { catalogs.clear(); }

// One hosted provider's model list: how its reply is read and which headers
// its GET <base>/models carries. ALLMODELS has its own in allmodels.ts.
export interface HostedCatalogSource {
  provider: HostedApiProvider;
  label: string;
  parse: (json: unknown) => OpenRouterCatalogModel[];
  headers: (key: string | null) => Record<string, string>;
}
type HostedCatalog = { models: OpenRouterCatalogModel[]; fetchedAt?: number; error?: string };
const catalogKey = (provider: HostedApiProvider, baseUrl: string) => `${provider} ${baseUrl}`;
const catalogOf = (entry: CatalogEntry): HostedCatalog =>
  ({ models: entry.models, ...(entry.fetchedAt ? { fetchedAt: entry.fetchedAt } : {}), ...(entry.error ? { error: entry.error } : {}) });

const OPENROUTER_CATALOG: HostedCatalogSource = {
  provider: 'openrouter', label: 'OpenRouter', parse: parseOpenRouterModels,
  // The model list is public, but the key is sent when there is one so a
  // loopback proxy that requires it still answers.
  headers: (key) => ({ 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': OPENROUTER_TITLE, ...(key ? { Authorization: `Bearer ${key}` } : {}) }),
};

// A failed refresh keeps the last good list and reports the error beside it.
// Lists are kept for five minutes per provider and base URL.
export async function fetchHostedCatalog(source: HostedCatalogSource, opts: { force?: boolean; now?: number } = {}): Promise<HostedCatalog> {
  const base = await resolveOpenRouterBase(source.provider);
  if (!base.ok) return { models: [], error: base.error };
  const now = opts.now ?? Date.now();
  const id = catalogKey(source.provider, base.baseUrl);
  let entry = catalogs.get(id);
  if (!entry) { entry = { fetchedAt: 0, models: [] }; catalogs.set(id, entry); }
  const current = entry;
  if (!current.pending && (opts.force || !current.fetchedAt || now - current.fetchedAt >= CATALOG_TTL_MS)) {
    current.pending = (async () => {
      const { key } = await resolveOpenRouterKey(source.provider);
      try {
        const json = await requestWithDeadline(undefined, CATALOG_TIMEOUT_MS, async (signal) => {
          const res = await fetch(`${base.baseUrl}/models`, { signal, headers: source.headers(key) });
          if (!res.ok) throw new Error(`/models HTTP ${res.status}`);
          return await res.json() as unknown;
        });
        const models = source.parse(json);
        if (models.length === 0) throw new Error('/models returned no models');
        current.models = models; current.error = undefined;
      } catch (err) {
        current.error = redactOpenRouterKey(`${source.label} model list unavailable: ${err instanceof Error ? err.message : String(err)}`, key);
      }
      // A failure is also remembered for the TTL, so a dead endpoint is not
      // probed again by every status poll.
      current.fetchedAt = opts.now ?? Date.now();
    })().finally(() => { current.pending = undefined; });
  }
  if (current.pending) await current.pending;
  return catalogOf(current);
}

// The list already held, without a request. Empty until one was fetched.
export async function cachedHostedCatalog(provider: HostedApiProvider): Promise<HostedCatalog> {
  const base = await resolveOpenRouterBase(provider);
  const entry = base.ok ? catalogs.get(catalogKey(provider, base.baseUrl)) : undefined;
  return entry ? catalogOf(entry) : { models: [] };
}

// Keeps a model list that another request already fetched (the key check).
export function rememberHostedCatalog(source: HostedCatalogSource, baseUrl: string, json: unknown, now = Date.now()): void {
  const models = source.parse(json);
  if (models.length > 0) catalogs.set(catalogKey(source.provider, baseUrl), { fetchedAt: now, models });
}

export function fetchOpenRouterCatalog(opts: { force?: boolean; now?: number } = {}): Promise<HostedCatalog> {
  return fetchHostedCatalog(OPENROUTER_CATALOG, opts);
}

function capabilitiesOf(model: OpenRouterCatalogModel | undefined): LmstudioModelCapabilities {
  // A slug the catalog does not know (newer than the cache, or a custom entry)
  // gets tools offered and no image input until the catalog says otherwise.
  if (!model) return { tools: true, vision: false, thinking: false };
  return { tools: model.tools, vision: model.vision, thinking: model.reasoning, ...(model.numCtx ? { numCtx: model.numCtx } : {}) };
}

export async function openRouterPinnedModels(): Promise<string[]> {
  return sanitizeOpenRouterModels((await readSettings()).openrouter?.models);
}

// The picker list: pinned models in their saved order, or the whole live
// catalog while nothing is pinned, so a tab can start right after a key is
// saved. `up` means a turn can be attempted: a key and a usable base URL.
export async function probeOpenRouter(): Promise<{
  up: boolean; models: string[]; pinned?: boolean; labels?: Record<string, string>;
  capabilities?: Record<string, LmstudioModelCapabilities>; error?: string;
}> {
  const base = await resolveOpenRouterBase();
  if (!base.ok) return { up: false, models: [], error: base.error };
  const { key } = await resolveOpenRouterKey();
  const pinned = await openRouterPinnedModels();
  if (!key) return { up: false, models: pinned, pinned: pinned.length > 0, error: `No OpenRouter API key is configured. ${OPENROUTER_KEY_HINT}` };
  const catalog = await fetchOpenRouterCatalog();
  const byId = new Map(catalog.models.map((m) => [m.id, m]));
  const models = pinned.length > 0 ? pinned : catalog.models.map((m) => m.id);
  const labels: Record<string, string> = {};
  const capabilities: Record<string, LmstudioModelCapabilities> = {};
  for (const id of models) {
    const known = byId.get(id);
    if (known && known.name !== id) labels[id] = known.name;
    capabilities[id] = capabilitiesOf(known);
  }
  return { up: true, models, pinned: pinned.length > 0, labels, capabilities, ...(catalog.error ? { error: catalog.error } : {}) };
}

export async function openRouterModelCapabilities(model: string): Promise<LmstudioModelCapabilities> {
  const catalog = await fetchOpenRouterCatalog();
  return capabilitiesOf(catalog.models.find((m) => m.id === model));
}

// True when the catalog says the model cannot call tools. An unknown model or
// an unreachable catalog counts as tool-capable.
export async function openRouterModelLacksTools(model: string): Promise<boolean> {
  try { return (await openRouterModelCapabilities(model)).tools === false; } catch { return false; }
}

// ── Request options ──

// Arco's effort levels onto OpenRouter's. `none` sends nothing, so the model's
// own default applies; so does a model that does not advertise reasoning.
export function openRouterReasoning(effort: EffortLevel | undefined, supportsReasoning: boolean): { effort: string } | undefined {
  if (!supportsReasoning || !effort || effort === 'none') return undefined;
  if (effort === 'max' || effort === 'ultra') return { effort: 'xhigh' };
  return { effort };
}

export function openRouterRequestOptions(config: Pick<WorkerConfig, 'effort' | 'openrouterParams' | 'workflowId'>, capabilities: LmstudioModelCapabilities | undefined): Record<string, unknown> {
  // Asks for cost and cached-token counts in the final usage event.
  const out: Record<string, unknown> = { usage: { include: true } };
  // One key per conversation keeps every request of a tab on the vendor that
  // holds its prompt cache, from the first turn. OpenRouter still falls back
  // to another vendor when that one fails; no vendor order is set.
  if (config.workflowId) out.session_id = `arco-${config.workflowId}`.slice(0, 256);
  const reasoning = openRouterReasoning(config.effort, capabilities?.thinking === true);
  if (reasoning) out.reasoning = reasoning;
  const { disableTools: _disableTools, leanContext: _leanContext, ...sampling } = sanitizeOpenRouterParams(config.openrouterParams) ?? {};
  Object.assign(out, sampling);
  return out;
}

export function openRouterToolsDisabled(config: Pick<WorkerConfig, 'openrouterParams'>): boolean {
  return sanitizeOpenRouterParams(config.openrouterParams)?.disableTools === true;
}

// ── Prompt caching ──

type Part = { type: string; text?: string; cache_control?: { type: 'ephemeral' }; [key: string]: unknown };
interface CacheableMessage { role: string; content: string | Part[]; [key: string]: unknown }
const EPHEMERAL = { type: 'ephemeral' as const };

function withBreakpoint<T extends CacheableMessage>(message: T): T | null {
  if (typeof message.content === 'string') {
    return message.content.length > 0 ? { ...message, content: [{ type: 'text', text: message.content, cache_control: EPHEMERAL }] } : null;
  }
  // The marker goes on the last text part; a message of images only has none.
  let index = -1;
  for (let i = message.content.length - 1; i >= 0; i--) {
    const part = message.content[i];
    if (part.type === 'text' && typeof part.text === 'string' && part.text.length > 0) { index = i; break; }
  }
  if (index < 0) return null;
  return { ...message, content: message.content.map((part, i) => i === index ? { ...part, cache_control: EPHEMERAL } : part) };
}

// Returns a copy of `messages` with at most three cache_control breakpoints.
// The stored messages are never changed, so their bytes stay identical from
// one request to the next and a breakpoint can move without rewriting history.
//
//   1. the system prompt;
//   2. first request of a turn: the last message of the prior history, which
//      the next turn replays unchanged;
//      later requests (tool rounds): the last message the previous request
//      sent, which that request wrote to the cache;
//   3. tool rounds only: the last message of this request, so the next round
//      reads this round's tool results from the cache.
//
// `historyEnd` is the count of leading messages that are system prompt plus
// prior history. `previousEnd` is the message count of the previous request in
// this turn, or 0 for the first. A message with no text takes no marker; the
// nearest earlier message with text takes it.
export function withOpenRouterCacheBreakpoints<T extends CacheableMessage>(messages: readonly T[], historyEnd: number, previousEnd = 0): T[] {
  const out = [...messages];
  const marked = new Set<number>();
  const mark = (from: number, floor: number): void => {
    for (let i = Math.min(from, out.length - 1); i >= floor; i--) {
      if (marked.has(i)) return;
      const next = withBreakpoint(out[i]);
      if (next) { out[i] = next; marked.add(i); return; }
    }
  };
  const start = out[0]?.role === 'system' ? 1 : 0;
  if (start === 1) mark(0, 0);
  if (previousEnd > 0) {
    mark(previousEnd - 1, start);
    mark(out.length - 1, previousEnd);
  } else {
    mark(historyEnd - 1, start);
  }
  return out;
}

// ── Errors ──

export function describeOpenRouterHttpError(status: number, detail: string): string {
  let message = '';
  try {
    const parsed = JSON.parse(detail) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === 'string') message = parsed.error.message;
  } catch { message = detail; }
  message = message.replace(/\s+/g, ' ').trim().slice(0, 300);
  const suffix = message ? ` OpenRouter said: ${message}` : '';
  if (status === 401) return `OpenRouter rejected the API key (HTTP 401). The key is invalid, disabled or revoked. ${OPENROUTER_KEY_HINT}${suffix}`;
  if (status === 402) return `OpenRouter reports insufficient credits (HTTP 402). Add credits or raise the key's limit at openrouter.ai, then send again.${suffix}`;
  if (status === 403) return `OpenRouter refused the request (HTTP 403). The key may not be allowed to use this model, or the input was flagged.${suffix}`;
  if (status === 404) return `OpenRouter has no endpoint for this model (HTTP 404). Check the model slug, or pick another model.${suffix}`;
  if (status === 408) return `OpenRouter timed out waiting for the model (HTTP 408). Send again.${suffix}`;
  if (status === 429) return `OpenRouter rate limit reached (HTTP 429). Wait and send again.${suffix}`;
  if (status >= 500) return `OpenRouter or the model's host failed (HTTP ${status}). Send again, or pick another model.${suffix}`;
  return `OpenRouter HTTP ${status}.${suffix}`;
}

// ── Key check ──

// GET <base>/key answers 200 for a live key and 401 for a bad one. A proxy
// without that route falls back to /models, which at least proves the endpoint
// answers with this key attached.
export async function testOpenRouterKey(candidate?: string): Promise<{ ok: boolean; message: string; label?: string }> {
  const base = await resolveOpenRouterBase();
  if (!base.ok) return { ok: false, message: base.error };
  const key = candidate ?? (await resolveOpenRouterKey()).key;
  if (!key) return { ok: false, message: `No OpenRouter API key is configured. ${OPENROUTER_KEY_HINT}` };
  const headers = { Authorization: `Bearer ${key}`, 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': OPENROUTER_TITLE };
  const get = (path: string) => requestWithDeadline(undefined, CATALOG_TIMEOUT_MS, (signal) => fetch(`${base.baseUrl}${path}`, { headers, signal }));
  try {
    let res = await get('/key');
    if (res.status === 404 || res.status === 405) {
      res = await get('/models');
      if (res.ok) return { ok: true, message: 'The endpoint answered with this key. It has no key check, so the key itself is not confirmed until a turn runs.' };
    }
    if (res.ok) {
      const json = await res.json().catch(() => null) as { data?: { label?: unknown } } | null;
      const label = typeof json?.data?.label === 'string' ? json.data.label.slice(0, 80) : undefined;
      return { ok: true, message: 'OpenRouter accepted the key.', ...(label ? { label: redactOpenRouterKey(label, key) } : {}) };
    }
    const detail = await res.text().catch(() => '');
    return { ok: false, message: redactOpenRouterKey(describeOpenRouterHttpError(res.status, detail), key) };
  } catch (err) {
    return { ok: false, message: redactOpenRouterKey(`OpenRouter is not reachable at ${base.baseUrl}: ${err instanceof Error ? err.message : String(err)}`, key) };
  }
}

// ── Provider ──

const MAX_TOOL_TURNS = (() => {
  const n = parseInt(process.env.ARCO_OPENROUTER_MAX_TOOL_TURNS ?? '', 10);
  return Number.isFinite(n) && n > 0 && n <= 500 ? n : 100;
})();

export const OPENROUTER_CONNECTION: OpenAIHttpConnection = {
  name: 'openrouter', label: 'OpenRouter', base: getOpenRouterBase, probe: probeOpenRouter,
  chatWeb: true, toolResultPolicy: 'runtime', hosted: true, maxToolTurns: MAX_TOOL_TURNS,
  headers: openRouterHeaders,
  modelCapabilities: openRouterModelCapabilities,
  requestOptions: openRouterRequestOptions,
  shapeMessages: (messages, historyEnd, previousEnd) => withOpenRouterCacheBreakpoints(messages as CacheableMessage[], historyEnd, previousEnd),
  toolsDisabled: openRouterToolsDisabled,
  describeHttpError: describeOpenRouterHttpError,
  redact: async (text) => redactOpenRouterKey(text, (await resolveOpenRouterKey()).key),
};

export const OpenRouterProvider: Provider = {
  create(id, config) {
    return new OpenAIHttpWorkerProcess(id, config, OPENROUTER_CONNECTION);
  },
};
