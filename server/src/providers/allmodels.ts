import { sanitizeHostedApiModels, sanitizeOpenRouterParams, type EffortLevel, type WorkerConfig } from '@arco/shared';
import { readSettings } from '../settings.js';
import { OpenAIHttpWorkerProcess, type LmstudioModelCapabilities, type OpenAIHttpConnection } from './lmstudio.js';
import { openRouterToolsDisabled } from './openrouter.js';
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
//   - the model name is sent exactly as typed. Arco keeps no model list for
//     this provider and never asks /models before a turn.

export const ALLMODELS_KEY_HINT = 'Save an ALLMODELS API key in Settings > Providers & models > ALLMODELS.';
const KEY_TEST_TIMEOUT_MS = 15_000;

// Arco has no model list to read a context window from, so one size stands in
// for every model: it is what the context meter and automatic compaction
// measure against. A model with a smaller window needs COMPACT sooner than
// the meter suggests; ARCO_ALLMODELS_CONTEXT_WINDOW sets another size.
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

// Nothing is known about a model, so nothing is ruled out: tools are offered,
// images are sent and EFFORT is passed on. The endpoint refuses what the
// model cannot do, and the turn shows its answer.
export function allModelsCapabilities(): LmstudioModelCapabilities {
  return { tools: true, vision: true, thinking: true, numCtx: allModelsContextWindow() };
}

export async function allModelsFavoriteModels(): Promise<string[]> {
  return sanitizeHostedApiModels('allmodels', (await readSettings()).allmodels?.models);
}

// `up` means a turn can be attempted: a key and a usable base URL. The list
// is the saved favorites only; no request is made.
export async function probeAllModels(): Promise<{
  up: boolean; models: string[]; pinned?: boolean;
  capabilities?: Record<string, LmstudioModelCapabilities>; error?: string;
}> {
  const base = await resolveOpenRouterBase('allmodels');
  if (!base.ok) return { up: false, models: [], error: base.error };
  const { key } = await resolveOpenRouterKey('allmodels');
  const models = await allModelsFavoriteModels();
  if (!key) return { up: false, models, pinned: true, error: `No ALLMODELS API key is configured. ${ALLMODELS_KEY_HINT}` };
  const capabilities: Record<string, LmstudioModelCapabilities> = {};
  for (const id of models) capabilities[id] = allModelsCapabilities();
  return { up: true, models, pinned: true, capabilities };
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

// GET <base>/models with the bearer key and nothing else.
export async function testAllModelsKey(): Promise<{ ok: boolean; message: string }> {
  const base = await resolveOpenRouterBase('allmodels');
  if (!base.ok) return { ok: false, message: base.error };
  const { key } = await resolveOpenRouterKey('allmodels');
  if (!key) return { ok: false, message: `No ALLMODELS API key is configured. ${ALLMODELS_KEY_HINT}` };
  try {
    const res = await requestWithDeadline(undefined, KEY_TEST_TIMEOUT_MS, (signal) => fetch(`${base.baseUrl}/models`, { headers: { Authorization: `Bearer ${key}` }, signal }));
    if (res.ok) return { ok: true, message: 'ALLMODELS answered with this key.' };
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
  modelCapabilities: async () => allModelsCapabilities(),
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
