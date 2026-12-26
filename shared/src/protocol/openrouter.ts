// ── OpenRouter: shared shapes and the per-tab parameter boundary ──
//
// OpenRouter is a hosted, OpenAI-compatible API. The key lives only on the
// server; nothing here carries it. Both the client form and the server
// request builder read the same sanitizer so a saved blob and a sent request
// can never disagree about what is in range.

export const OPENROUTER_DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';
export const OPENROUTER_MAX_PINNED_MODELS = 200;

// ── Hosted API providers ──
//
// ALLMODELS (allmodels.io) is a second hosted, OpenAI-compatible API. It
// shares OpenRouter's key storage, base-URL rule, per-tab options, history
// replay and compaction, and differs only in what goes on the wire: a plain
// OpenAI request with a bearer key, and a model name that is passed through
// as typed. Everything the two have in common asks isHostedApiProvider();
// only the request builders ask which one it is.
export const ALLMODELS_DEFAULT_BASE_URL = 'https://api.allmodels.io/oai';
export type HostedApiProvider = 'openrouter' | 'allmodels';
export const HOSTED_API_PROVIDERS = ['openrouter', 'allmodels'] as const satisfies readonly HostedApiProvider[];
export interface HostedApiInfo {
  label: string;
  defaultBaseUrl: string;
  keyEnv: string;
  baseEnv: string;
  // The settings route, and the Settings section id suffix.
  apiPath: string;
}
export const HOSTED_API: Record<HostedApiProvider, HostedApiInfo> = {
  openrouter: { label: 'OpenRouter', defaultBaseUrl: OPENROUTER_DEFAULT_BASE_URL, keyEnv: 'OPENROUTER_API_KEY', baseEnv: 'OPENROUTER_BASE_URL', apiPath: '/api/openrouter' },
  allmodels: { label: 'ALLMODELS', defaultBaseUrl: ALLMODELS_DEFAULT_BASE_URL, keyEnv: 'ALLMODELS_API_KEY', baseEnv: 'ALLMODELS_BASE_URL', apiPath: '/api/allmodels' },
};
export function isHostedApiProvider(value: unknown): value is HostedApiProvider {
  return value === 'openrouter' || value === 'allmodels';
}

// The API key rides every request to the base URL, so an override may only be
// https:// or plain http:// to this machine. Anything else is refused before
// a request is built. There is no fallback to the default: a silently ignored
// override would send traffic somewhere the operator did not choose.
const OPENROUTER_LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
export type OpenRouterBaseResult = { ok: true; baseUrl: string } | { ok: false; error: string };

export function validateHostedApiBaseUrl(raw: unknown, label: string): OpenRouterBaseResult {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return { ok: false, error: `The ${label} base URL is not a valid URL.` };
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return { ok: false, error: `The ${label} base URL is not a valid URL.` }; }
  if (url.username || url.password) return { ok: false, error: `The ${label} base URL must not contain a user name or password.` };
  if (url.search || url.hash) return { ok: false, error: `The ${label} base URL must not contain a query or fragment.` };
  if (url.protocol === 'http:') {
    if (!OPENROUTER_LOOPBACK_HOSTS.includes(url.hostname.toLowerCase())) {
      return { ok: false, error: `The ${label} base URL must use https://. Plain http:// is accepted only for 127.0.0.1, localhost or [::1], so the API key is never sent unencrypted over a network.` };
    }
  } else if (url.protocol !== 'https:') {
    return { ok: false, error: `The ${label} base URL must start with https:// (or http:// for 127.0.0.1, localhost or [::1]).` };
  }
  return { ok: true, baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}` };
}

export function validateOpenRouterBaseUrl(raw: unknown): OpenRouterBaseResult {
  return validateHostedApiBaseUrl(raw, 'OpenRouter');
}

// A model slug is `author/name` with an optional `:variant` suffix. Arco
// accepts any slug of that general shape so a model newer than the cached
// catalog can still be pinned.
export function isOpenRouterModelSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200
    && /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value);
}

// ALLMODELS model names are whatever its endpoint accepts, so the only rule
// is one run of printable characters with no spaces. Arco never checks the
// name against a model list; the endpoint answers for it when a turn runs.
export function isAllModelsModelSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && /^[\x21-\x7e]+$/.test(value);
}

export function isHostedApiModelSlug(provider: HostedApiProvider, value: unknown): value is string {
  return provider === 'allmodels' ? isAllModelsModelSlug(value) : isOpenRouterModelSlug(value);
}

export function sanitizeHostedApiModels(provider: HostedApiProvider, value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const slug = typeof item === 'string' ? item.trim() : '';
    if (isHostedApiModelSlug(provider, slug) && !out.includes(slug)) out.push(slug);
    if (out.length >= OPENROUTER_MAX_PINNED_MODELS) break;
  }
  return out;
}

export function sanitizeOpenRouterModels(value: unknown): string[] {
  return sanitizeHostedApiModels('openrouter', value);
}

export interface OpenRouterCatalogModel {
  id: string;
  name: string;
  numCtx?: number;
  vision: boolean;
  tools: boolean;
  reasoning: boolean;
}

// GET /api/openrouter and GET /api/allmodels. Never includes the key.
export interface OpenRouterStatus {
  configured: boolean;
  source: 'stored' | 'env' | 'none';
  baseUrl: string;
  // Set when the saved or environment base URL was refused.
  baseUrlError?: string;
  pinned: string[];
  updatedAt?: number;
}

export interface OpenRouterCatalogResponse {
  models: OpenRouterCatalogModel[];
  fetchedAt?: number;
  error?: string;
}

// Per-tab and per-member request options. Every field is optional; an unset
// field is left out of the request so the model's own default applies.
export interface OpenRouterParams {
  temperature?: number;
  min_p?: number;
  repetition_penalty?: number;
  frequency_penalty?: number;
  // Text-only: no tools are offered and any tool call is refused.
  disableTools?: boolean;
  // Lean context: the project's knowledge base, the skills list, the plan
  // note, the shared cluster plan and the open-work list are not sent.
  leanContext?: boolean;
}

export const OPENROUTER_PARAM_RANGES = {
  temperature: { min: 0, max: 2, step: 0.05, label: 'Temperature' },
  min_p: { min: 0, max: 1, step: 0.01, label: 'Min P' },
  repetition_penalty: { min: 0, max: 2, step: 0.05, label: 'Repetition penalty' },
  frequency_penalty: { min: -2, max: 2, step: 0.05, label: 'Frequency penalty' },
} as const;
export type OpenRouterSamplingKey = keyof typeof OPENROUTER_PARAM_RANGES;
export const OPENROUTER_SAMPLING_KEYS = Object.keys(OPENROUTER_PARAM_RANGES) as OpenRouterSamplingKey[];

// Unknown keys are dropped, numbers are clamped into range, and anything that
// is not a finite number (blank strings included) is left unset. Returns
// undefined when nothing is set, so callers can store or send nothing.
export function sanitizeOpenRouterParams(value: unknown): OpenRouterParams | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const out: OpenRouterParams = {};
  for (const key of OPENROUTER_SAMPLING_KEYS) {
    const entry = raw[key];
    const number = typeof entry === 'number' ? entry
      : typeof entry === 'string' && entry.trim() !== '' ? Number(entry) : NaN;
    if (!Number.isFinite(number)) continue;
    const { min, max } = OPENROUTER_PARAM_RANGES[key];
    out[key] = Math.min(max, Math.max(min, number));
  }
  if (raw.disableTools === true) out.disableTools = true;
  if (raw.leanContext === true) out.leanContext = true;
  return Object.keys(out).length > 0 ? out : undefined;
}
