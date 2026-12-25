import type { IncomingMessage, ServerResponse } from 'node:http';
import { OPENROUTER_DEFAULT_BASE_URL, sanitizeOpenRouterModels, validateOpenRouterBaseUrl, type OpenRouterCatalogResponse, type OpenRouterStatus } from '@arco/shared';
import { patchSettings, readSettings } from '../settings.js';
import { clearOpenRouterCatalogCache, fetchOpenRouterCatalog, openRouterPinnedModels, testOpenRouterKey } from '../providers/openrouter.js';
import { clearOpenRouterKey, normalizeOpenRouterKey, openRouterKeyStatus, saveOpenRouterKey } from '../providers/openrouterAuth.js';
import { resolveOpenRouterBase } from '../providers/openrouterBase.js';

// The OpenRouter settings surface. The ordinary cookie and origin gates run in
// the router before this. No response ever carries the API key, a part of it,
// or its length: a saved key can be replaced, tested or cleared, not read.

const MAX_BODY_BYTES = 64 * 1024;

export async function openRouterStatus(): Promise<OpenRouterStatus> {
  const [key, base, pinned] = await Promise.all([openRouterKeyStatus(), resolveOpenRouterBase(), openRouterPinnedModels()]);
  return {
    configured: key.configured, source: key.source,
    baseUrl: base.ok ? base.baseUrl : OPENROUTER_DEFAULT_BASE_URL,
    ...(base.ok ? {} : { baseUrlError: base.error }),
    pinned,
    ...(key.updatedAt ? { updatedAt: key.updatedAt } : {}),
  };
}

export async function tryHandleOpenRouterRoutes(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== '/api/openrouter' && url.pathname !== '/api/openrouter/models') return false;
  res.setHeader('Cache-Control', 'no-store');
  const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); return true; };
  try {
    if (url.pathname === '/api/openrouter/models') {
      if (req.method !== 'GET') return send(405, { error: 'Use GET.' });
      const catalog: OpenRouterCatalogResponse = await fetchOpenRouterCatalog({ force: url.searchParams.get('refresh') === '1' });
      return send(200, catalog);
    }
    if (req.method === 'GET') return send(200, await openRouterStatus());
    if (req.method !== 'POST') return send(405, { error: 'Use GET or POST.' });
    const chunks: Buffer[] = []; let bytes = 0;
    for await (const chunk of req) { bytes += chunk.length; if (bytes > MAX_BODY_BYTES) return send(413, { error: 'Request too large.' }); chunks.push(Buffer.from(chunk)); }
    let body: { action?: unknown; apiKey?: unknown; models?: unknown; baseUrl?: unknown };
    try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return send(400, { error: 'Invalid JSON.' }); }
    if (!body || typeof body !== 'object') return send(400, { error: 'Invalid request.' });

    if (body.action === 'save-key') {
      const key = normalizeOpenRouterKey(body.apiKey);
      if (!key) return send(400, { error: 'Paste the API key only: one line, no spaces or quotes.' });
      await saveOpenRouterKey(key);
      clearOpenRouterCatalogCache();
      return send(200, { status: await openRouterStatus(), test: await testOpenRouterKey() });
    }
    if (body.action === 'clear-key') {
      await clearOpenRouterKey();
      clearOpenRouterCatalogCache();
      return send(200, { status: await openRouterStatus() });
    }
    if (body.action === 'test-key') {
      // Tests the saved or environment key; a key is never tested unsaved, so
      // the result always describes the key that turns will use.
      return send(200, { status: await openRouterStatus(), test: await testOpenRouterKey() });
    }
    if (body.action === 'set-models') {
      if (!Array.isArray(body.models)) return send(400, { error: 'models must be a list of model slugs.' });
      const models = sanitizeOpenRouterModels(body.models);
      const rejected = body.models.filter((m) => typeof m !== 'string' || !models.includes(m.trim()));
      if (rejected.length > 0) return send(400, { error: `Not a model slug: ${String(rejected[0]).slice(0, 80)}. Use the form author/model, for example anthropic/claude-sonnet-4.5.` });
      const current = (await readSettings()).openrouter ?? {};
      await patchSettings({ openrouter: { ...(current.baseUrl ? { baseUrl: current.baseUrl } : {}), models } });
      return send(200, { status: await openRouterStatus() });
    }
    if (body.action === 'set-base') {
      const raw = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
      const current = (await readSettings()).openrouter ?? {};
      if (raw) {
        const base = validateOpenRouterBaseUrl(raw);
        if (!base.ok) return send(400, { error: base.error });
        await patchSettings({ openrouter: { ...(current.models ? { models: current.models } : {}), baseUrl: base.baseUrl } });
      } else {
        // Blank restores OPENROUTER_BASE_URL or the default.
        await patchSettings({ openrouter: { ...(current.models ? { models: current.models } : {}) } });
      }
      clearOpenRouterCatalogCache();
      return send(200, { status: await openRouterStatus() });
    }
    return send(400, { error: 'Unknown action.' });
  } catch (err) {
    // Errors here come from the file system or settings, never from a key.
    return send(500, { error: err instanceof Error ? err.message : String(err) });
  }
}
