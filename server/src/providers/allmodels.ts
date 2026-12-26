import { isHostedApiModelSlug, sanitizeHostedApiModels, sanitizeOpenRouterParams, type EffortLevel, type OpenRouterCatalogModel, type WorkerConfig } from '@arco/shared';
import { readSettings } from '../settings.js';
import { OpenAIHttpWorkerProcess, type LmstudioModelCapabilities, type OpenAIHttpConnection } from './lmstudio.js';
import { cachedHostedCatalog, fetchHostedCatalog, openRouterToolsDisabled, rememberHostedCatalog, type HostedCatalogSource } from './openrouter.js';
import { redactOpenRouterKey, resolveOpenRouterKey } from './openrouterAuth.js';
import { getOpenRouterBase, resolveOpenRouterBase } from './openrouterBase.js';
import { requestWithDeadline } from './requestDeadline.js';
import type { Provider } from './types.js';

// ALLMODELS (allmodels.io): a hosted, OpenAI-compatible API. It runs on the
// same HTTP worker, key store, history replay and compaction as OpenRouter.
// This file holds what differs, which is the wire format:
//   - the only credential header is `Authorization: Bearer <key>`;
//   - the request body is a plain OpenAI chat completion: no session_id, no
//     usage.include, no cache_control parts, and reasoning_effort for EFFORT;
//   - the model name is sent exactly as typed. The model list is optional:
//     it feeds the pickers and the context size, a turn never asks for it,
//     and every name works whether or not the list holds it.

export const ALLMODELS_KEY_HINT = 'Save an ALLMODELS API key in Settings > Providers & models > ALLMODELS.';
const KEY_TEST_TIMEOUT_MS = 15_000;

// The context window of a model the list does not size: it is what the
// context meter and automatic compaction measure against. A model with a
// smaller window needs COMPACT sooner than the meter suggests;
// ARCO_ALLMODELS_CONTEXT_WINDOW sets another size.
export const ALLMODELS_DEFAULT_CONTEXT_WINDOW = 128_000;
export function allModelsContextWindow(): number {
  const n = parseInt(process.env.ARCO_ALLMODELS_CONTEXT_WINDOW ?? '', 10);
  return Number.isFinite(n) && n >= 4096 && n <= 4_000_000 ? n : ALLMODELS_DEFAULT_CONTEXT_WINDOW;
}

export async function allModelsHeaders(): Promise<Record<string, string>> {
  const { key } = await resolveOpenRouterKey('allmodels');
  if (!key) throw new Error(`No ALLMODELS API key is configured. ${ALLMODELS_KEY_HINT}`);
  return { Authorization: `Bearer ${key}` };
}

// ── Model list ──

// A plain OpenAI list: { data: [{ id }] }, with a few optional fields other
// OpenAI-compatible hosts add. A capability the list does not state counts
// as present, and the context size is kept only when reported.
export function parseAllModelsModels(json: unknown): OpenRouterCatalogModel[] {
  const data = Array.isArray(json) ? json : (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: OpenRouterCatalogModel[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    const m = entry as {
      id?: unknown; name?: unknown; context_length?: unknown; max_model_len?: unknown; max_context_len?: unknown;
      top_provider?: { context_length?: unknown } | null; architecture?: { input_modalities?: unknown } | null; supported_parameters?: unknown;
    } | null;
    if (!m || typeof m.id !== 'string' || !isHostedApiModelSlug('allmodels', m.id) || seen.has(m.id)) continue;
    seen.add(m.id);
    const numCtx = [m.context_length, m.max_model_len, m.max_context_len, m.top_provider?.context_length]
      .find((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0);
    const modalities = Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities : null;
    const parameters = Array.isArray(m.supported_parameters) ? m.supported_parameters : null;
    out.push({
      id: m.id,
      name: typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 200) : m.id,
      ...(numCtx ? { numCtx } : {}),
      vision: modalities ? modalities.includes('image') : true,
      tools: parameters ? parameters.includes('tools') : true,
      reasoning: parameters ? parameters.includes('reasoning') || parameters.includes('include_reasoning') || parameters.includes('reasoning_effort') : true,
    });
  }
  return out;
}

// GET <base>/models with the bearer key and nothing else.
const ALLMODELS_CATALOG: HostedCatalogSource = {
  provider: 'allmodels', label: 'ALLMODELS', parse: parseAllModelsModels,
  headers: (key): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {}),
};

// Settings and its REFRESH button. A failure comes back as `error` beside
// the last good list; nothing else depends on this request.
export async function fetchAllModelsCatalog(opts: { force?: boolean; now?: number } = {}): Promise<{ models: OpenRouterCatalogModel[]; fetchedAt?: number; error?: string }> {
  const { key } = await resolveOpenRouterKey('allmodels');
  if (!key) return { models: [], error: `No ALLMODELS API key is configured. ${ALLMODELS_KEY_HINT}` };
  return fetchHostedCatalog(ALLMODELS_CATALOG, opts);
}

// What a turn is told about its model. The list never rules anything out:
// tools are offered, images are sent and EFFORT is passed on for every model,
// so Text-only stays the operator's choice. The endpoint refuses what the
// model cannot do, and the turn shows its answer. Only a reported context
// size is taken from the list.
export function allModelsCapabilities(listed?: Pick<OpenRouterCatalogModel, 'numCtx'>): LmstudioModelCapabilities {
  return { tools: true, vision: true, thinking: true, numCtx: listed?.numCtx ?? allModelsContextWindow() };
}

// Reads the list already held and makes no request, so a turn never waits
// for /models and never depends on it.
export async function allModelsModelCapabilities(model: string): Promise<LmstudioModelCapabilities> {
  return allModelsCapabilities((await cachedHostedCatalog('allmodels')).models.find((m) => m.id === model));
}

export async function allModelsFavoriteModels(): Promise<string[]> {
  return sanitizeHostedApiModels('allmodels', (await readSettings()).allmodels?.models);
}

// `up` means a turn can be attempted: a key and a usable base URL, whatever
// /models answers. The picker list is the saved favorites, or the model list
// already held while there are none. No request is made here, because a turn
// calls this too; `refresh` (the status poll) starts one in the background
// when the list is due, and the next poll shows its result.
export async function probeAllModels(opts: { refresh?: boolean } = {}): Promise<{
  up: boolean; models: string[]; pinned?: boolean; labels?: Record<string, string>;
  capabilities?: Record<string, LmstudioModelCapabilities>; error?: string;
}> {
  const base = await resolveOpenRouterBase('allmodels');
  if (!base.ok) return { up: false, models: [], error: base.error };
  const { key } = await resolveOpenRouterKey('allmodels');
  const favorites = await allModelsFavoriteModels();
  if (!key) return { up: false, models: favorites, pinned: favorites.length > 0, error: `No ALLMODELS API key is configured. ${ALLMODELS_KEY_HINT}` };
  if (opts.refresh) void fetchAllModelsCatalog().catch(() => undefined);
  const catalog = await cachedHostedCatalog('allmodels');
  const byId = new Map(catalog.models.map((m) => [m.id, m]));
  const models = favorites.length > 0 ? favorites : catalog.models.map((m) => m.id);
  const labels: Record<string, string> = {};
  const capabilities: Record<string, LmstudioModelCapabilities> = {};
  for (const id of models) {
    const known = byId.get(id);
    if (known && known.name !== id) labels[id] = known.name;
    capabilities[id] = allModelsCapabilities(known);
  }
  return { up: true, models, pinned: favorites.length > 0, labels, capabilities };
}

// ── Request options ──

// Standard OpenAI reasoning_effort. `none` sends nothing, so the model's own
// default applies.
export function allModelsReasoningEffort(effort: EffortLevel | undefined): string | undefined {
  if (!effort || effort === 'none') return undefined;
  if (effort === 'max' || effort === 'ultra') return 'max';
  return effort === 'xhigh' ? 'high' : effort;
}

// Only what the operator set is sent: an unset sampling field is absent.
export function allModelsRequestOptions(config: Pick<WorkerConfig, 'effort' | 'openrouterParams'>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const effort = allModelsReasoningEffort(config.effort);
  if (effort) out.reasoning_effort = effort;
  const { disableTools: _disableTools, leanContext: _leanContext, ...sampling } = sanitizeOpenRouterParams(config.openrouterParams) ?? {};
  Object.assign(out, sampling);
  return out;
}

// ── Errors ──

export function describeAllModelsHttpError(status: number, detail: string): string {
  let message = '';
  try {
    const parsed = JSON.parse(detail) as { error?: { message?: unknown } | string; message?: unknown };
    const inner = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message;
    if (typeof inner === 'string') message = inner;
  } catch { message = detail; }
  message = message.replace(/\s+/g, ' ').trim().slice(0, 300);
  const suffix = message ? ` ALLMODELS said: ${message}` : '';
  if (status === 401) return `ALLMODELS rejected the API key (HTTP 401). The key is invalid, disabled or revoked. ${ALLMODELS_KEY_HINT}${suffix}`;
  if (status === 402) return `ALLMODELS reports insufficient credits (HTTP 402). Add credits to the account, then send again.${suffix}`;
  if (status === 403) return `ALLMODELS refused the request (HTTP 403). The key may not be allowed to use this model.${suffix}`;
  if (status === 404) return `ALLMODELS has no such model or endpoint (HTTP 404). Check the model name and the base URL.${suffix}`;
  if (status === 429) return `ALLMODELS rate limit reached (HTTP 429). Wait and send again.${suffix}`;
  if (status >= 500) return `ALLMODELS or the model's host failed (HTTP ${status}). Send again, or pick another model.${suffix}`;
  return `ALLMODELS HTTP ${status}.${suffix}`;
}

// ── Key check ──

// GET <base>/models with the bearer key and nothing else. A list in the
// answer is kept, so the pickers have it without a second request.
export async function testAllModelsKey(): Promise<{ ok: boolean; message: string }> {
  const base = await resolveOpenRouterBase('allmodels');
  if (!base.ok) return { ok: false, message: base.error };
  const { key } = await resolveOpenRouterKey('allmodels');
  if (!key) return { ok: false, message: `No ALLMODELS API key is configured. ${ALLMODELS_KEY_HINT}` };
  try {
    const res = await requestWithDeadline(undefined, KEY_TEST_TIMEOUT_MS, (signal) => fetch(`${base.baseUrl}/models`, { headers: { Authorization: `Bearer ${key}` }, signal }));
    if (res.ok) {
      rememberHostedCatalog(ALLMODELS_CATALOG, base.baseUrl, await res.json().catch(() => null));
      return { ok: true, message: 'ALLMODELS answered with this key.' };
    }
    const detail = await res.text().catch(() => '');
    return { ok: false, message: redactOpenRouterKey(describeAllModelsHttpError(res.status, detail), key) };
  } catch (err) {
    return { ok: false, message: redactOpenRouterKey(`ALLMODELS is not reachable at ${base.baseUrl}: ${err instanceof Error ? err.message : String(err)}`, key) };
  }
}

// ── Provider ──

const MAX_TOOL_TURNS = (() => {
  const n = parseInt(process.env.ARCO_ALLMODELS_MAX_TOOL_TURNS ?? '', 10);
  return Number.isFinite(n) && n > 0 && n <= 500 ? n : 100;
})();

export const ALLMODELS_CONNECTION: OpenAIHttpConnection = {
  name: 'allmodels', label: 'ALLMODELS', base: () => getOpenRouterBase('allmodels'), probe: probeAllModels,
  chatWeb: true, toolResultPolicy: 'runtime', hosted: true, maxToolTurns: MAX_TOOL_TURNS,
  headers: allModelsHeaders,
  modelCapabilities: allModelsModelCapabilities,
  requestOptions: allModelsRequestOptions,
  toolsDisabled: openRouterToolsDisabled,
  describeHttpError: describeAllModelsHttpError,
  redact: async (text) => redactOpenRouterKey(text, (await resolveOpenRouterKey('allmodels')).key),
};

export const AllModelsProvider: Provider = {
  create(id, config) {
    return new OpenAIHttpWorkerProcess(id, config, ALLMODELS_CONNECTION);
  },
};
