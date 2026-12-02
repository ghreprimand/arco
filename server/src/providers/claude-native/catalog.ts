// Phase 7a Track B — Claude model catalog fetched live from Anthropic's
// /v1/models endpoint via the same OAuth subscription scope the worker
// uses. Response is rich (per-model capabilities for effort, thinking
// modes, image/pdf input, structured outputs). Cached in-memory; the
// cached set is the authoritative source for the UI picker.
//
// When auth isn't set up or the fetch fails, the last successful
// snapshot serves as the fallback. On a cold-start with no auth ever
// established, we return an empty list and let the UI fall back to the
// compile-time CLAUDE_MODELS array in shared/.
//
// Refresh cadence: 1 hour. New models surface within that window
// without an Arco restart.

import { loadTokens, nativeCredentialBinding, type ClaudeNativeTokens } from './auth.js';
import { requireClaudeNativeAccount } from '../../providerAccounts.js';
import { ensureLiveTokens } from './oauth.js';
import { CLAUDE_CLI_USER_AGENT } from './wireFingerprint.js';
import {
  DEFAULT_CLAUDE_NATIVE_ACCOUNT,
  claudeAliasFamily,
  CLAUDE_ALIAS_FALLBACK,
  distillCatalogModel,
  type ClaudeCatalogModel,
  type ClaudeCatalogSnapshot,
} from '@arco/shared';

const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;

// Anthropic's /v1/models response shape. Fields documented as of the
// catalog probe response shipped with Phase 7a Track B; new keys added
// to the API response pass through to the client unchanged because we
// model the capabilities object as Record<string, unknown>.
export interface AnthropicModel {
  type: 'model';
  id: string;
  display_name: string;
  created_at: string;
  max_input_tokens: number;
  max_tokens: number;
  capabilities: Record<string, unknown> & {
    effort?: {
      supported?: boolean;
      low?: { supported?: boolean };
      medium?: { supported?: boolean };
      high?: { supported?: boolean };
      xhigh?: { supported?: boolean };
      max?: { supported?: boolean };
    };
    thinking?: {
      supported?: boolean;
      types?: {
        enabled?: { supported?: boolean };
        adaptive?: { supported?: boolean };
      };
    };
    image_input?: { supported?: boolean };
    pdf_input?: { supported?: boolean };
    context_management?: {
      supported?: boolean;
      clear_thinking_20251015?: { supported?: boolean };
      clear_tool_uses_20250919?: { supported?: boolean };
      compact_20260112?: { supported?: boolean };
    };
  };
}

interface CatalogEntry {
  revision?: string;
  snapshot?: ClaudeCatalogSnapshot;
  inFlight?: Promise<ClaudeCatalogSnapshot>;
}
const catalogs = new Map<string, CatalogEntry>();
const cached = (accountRef = DEFAULT_CLAUDE_NATIVE_ACCOUNT) => catalogs.get(accountRef)?.snapshot;

export function forgetCatalog(accountRef: string): void {
  catalogs.delete(accountRef);
}

// Phase 7c-followup — synchronous catalog-capability lookup for the Native
// worker's per-request beta-header construction. Returns `null` when the
// model isn't in the cached catalog (cold-start, fetch failure, or a
// model id the operator typed manually that Anthropic doesn't expose).
// Worker treats `null` conservatively: skip context-management betas
// rather than risk a 400. The catalog refresh is async and hourly; the
// worker reads the in-memory cache only.
export function getCachedModelCapabilities(modelId: string, accountRef?: string): {
  supportsClearThinking: boolean;
  supportsClearToolUses: boolean;
  supportsCompact: boolean;
} | null {
  const m = cached(accountRef)?.models.find((x) => x.id === modelId);
  if (!m) return null;
  return {
    supportsClearThinking: m.supportsClearThinking,
    supportsClearToolUses: m.supportsClearToolUses,
    supportsCompact: m.supportsCompact,
  };
}

// The picker uses the same cached model efforts when a catalog is available.
export function getCachedClaudeModelEfforts(modelId: string, accountRef?: string): ClaudeCatalogModel['supportedEfforts'] | undefined {
  return cached(accountRef)?.models.find((model) => model.id === modelId)?.supportedEfforts;
}

// True once a non-empty catalog has been fetched in this process. Callers use
// it to decide whether an alias resolution is catalog-backed or a static guess.
export function hasCatalogCache(accountRef?: string): boolean {
  return (cached(accountRef)?.models.length ?? 0) > 0;
}

// resolve a family alias ('opus' / 'opus[1m]' / 'sonnet' /
// 'haiku') to the newest concrete id in that family. The Messages API has no
// alias resolution of its own, so sending the alias verbatim 404s; the Native
// worker calls this to get a real id while the tab's configured model stays
// the alias (so it keeps tracking the newest member as new models ship).
//
// Concrete ids pass through untouched. Falls back to CLAUDE_ALIAS_FALLBACK
// when the catalog is cold — a stale-but-real id beats a guaranteed 404.
export function resolveClaudeAliasFromCatalog(modelId: string, accountRef?: string): string {
  const family = claudeAliasFamily(modelId);
  if (!family) return modelId;
  const inFamily = (cached(accountRef)?.models ?? []).filter((m) => m.id.includes(family));
  if (inFamily.length === 0) return CLAUDE_ALIAS_FALLBACK[family];
  // Newest by created_at, not catalog order — /v1/models happens to sort
  // newest-first today, but nothing in the contract promises it.
  const newest = inFamily.reduce((a, b) =>
    (Date.parse(b.createdAt ?? '') || 0) > (Date.parse(a.createdAt ?? '') || 0) ? b : a);
  return newest.id;
}

// Public accessor. Returns the cached snapshot; refreshes if older than
// REFRESH_INTERVAL_MS, in-flight request, or never fetched. Failures
// degrade to the last good cache rather than throwing.
export async function getCatalog(force = false, requestedAccount?: string): Promise<ClaudeCatalogSnapshot> {
  const accountRef = await requireClaudeNativeAccount(requestedAccount);
  const empty = { fetchedAt: Date.now(), models: [], fresh: false };
  const tokens = await loadTokens(accountRef);
  if (!tokens) {
    forgetCatalog(accountRef);
    return empty;
  }
  const revision = nativeCredentialBinding(tokens, accountRef).revision;
  let entry = catalogs.get(accountRef);
  if (!entry || entry.revision !== revision) {
    entry = { revision };
    catalogs.set(accountRef, entry);
  }
  if (!force && entry.snapshot && Date.now() - entry.snapshot.fetchedAt < REFRESH_INTERVAL_MS) return entry.snapshot;
  if (entry.inFlight) return entry.inFlight;
  const current = entry;
  current.inFlight = (async () => {
    try {
      const live = await ensureLiveTokens(accountRef);
      const fresh = await fetchCatalog(live);
      const after = await loadTokens(accountRef);
      if (catalogs.get(accountRef) !== current || nativeCredentialBinding(live, accountRef).revision !== nativeCredentialBinding(after, accountRef).revision) return empty;
      current.revision = nativeCredentialBinding(live, accountRef).revision;
      current.snapshot = fresh;
      return fresh;
    } catch {
      return catalogs.get(accountRef) === current && current.snapshot ? { ...current.snapshot, fresh: false } : empty;
    }
  })().finally(() => { current.inFlight = undefined; });
  return current.inFlight;
}

async function fetchCatalog(tokens: ClaudeNativeTokens): Promise<ClaudeCatalogSnapshot> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/models?limit=1000', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${tokens.accessToken}`,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'claude-code-20250219,oauth-2025-04-20',
        'user-agent': CLAUDE_CLI_USER_AGENT,
        'x-app': 'cli',
      },
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`/v1/models ${resp.status}`);
    const body = await resp.json() as { data?: AnthropicModel[] };
    const raw = Array.isArray(body.data) ? body.data : [];
    // Distil into the picker shape (camelCase displayName, supportedEfforts
    // array, etc.) so the client doesn't need to know Anthropic's wire shape.
    const models: ClaudeCatalogModel[] = raw.map((m) => distillCatalogModel(m));
    return { fetchedAt: Date.now(), models, fresh: true };
  } finally {
    clearTimeout(timer);
  }
}
