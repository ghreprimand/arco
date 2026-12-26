import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { HOSTED_API, isHostedApiModelSlug, type HostedApiProvider, type OpenRouterCatalogModel, type OpenRouterCatalogResponse, type OpenRouterStatus } from '@arco/shared';
import { refreshAuthStatus } from '../utils/providerStatusCheck';

// Settings > Providers & models > OpenRouter, and the same key controls in
// Connections (`keyOnly`). The key field is write-only: the server never sends
// a saved key back, so the field is always empty after a save.
// `provider="allmodels"` shows the same block for ALLMODELS, which has no
// catalog: its model list is the saved favorites, typed in by name.

interface Reply { status?: OpenRouterStatus; test?: { ok: boolean; message: string; label?: string }; error?: string }
const MAX_ROWS = 60;

const box: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 14px', border: '1px solid var(--color-border-hairline)', borderRadius: 4, background: 'var(--color-bg-sunken)', fontSize: '11px', minWidth: 0 };
const heading: CSSProperties = { fontSize: '10px', letterSpacing: '2px', color: 'var(--color-accent-primary-dim)' };
const muted: CSSProperties = { color: 'var(--color-fg-muted)', fontSize: '10px', lineHeight: 1.5 };
const button: CSSProperties = { padding: '6px 10px', minHeight: 28, cursor: 'pointer', color: 'var(--color-accent-primary-dim)', background: 'var(--color-bg-elevated)', border: '1px solid var(--color-border-hairline)', borderRadius: 3, fontSize: '10px', letterSpacing: '1px' };
const input: CSSProperties = { flex: '1 1 180px', minWidth: 0, background: 'var(--color-bg-input)', border: '1px solid var(--color-border-hairline)', borderRadius: 3, color: 'var(--color-fg)', fontFamily: 'var(--font-code)', fontSize: '11px', padding: '6px 8px' };
const row: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', minWidth: 0 };

export function OpenRouterControls({ keyOnly = false, provider = 'openrouter' }: { keyOnly?: boolean; provider?: HostedApiProvider }) {
  const info = HOSTED_API[provider];
  const label = info.label;
  const hasCatalog = provider === 'openrouter';
  const [status, setStatus] = useState<OpenRouterStatus | null>(null);
  const [catalog, setCatalog] = useState<OpenRouterCatalogResponse | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [baseDraft, setBaseDraft] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const loadCatalog = useCallback(async (refresh = false) => {
    if (keyOnly || !hasCatalog) return;
    try {
      const res = await fetch(`/api/openrouter/models${refresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
      if (res.ok) setCatalog(await res.json() as OpenRouterCatalogResponse);
    } catch { /* keep the previous list */ }
  }, [keyOnly, hasCatalog]);
  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch(info.apiPath, { cache: 'no-store' });
      if (!res.ok) return;
      const next = await res.json() as OpenRouterStatus;
      setStatus(next);
      setBaseDraft((current) => current || next.baseUrl);
    } catch { /* keep the previous status */ }
  }, [info.apiPath]);
  useEffect(() => { void loadStatus(); void loadCatalog(); }, [loadStatus, loadCatalog]);

  const post = async (label: string, body: Record<string, unknown>): Promise<Reply | null> => {
    setBusy(label); setNote(null);
    try {
      const res = await fetch(info.apiPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const reply = await res.json() as Reply;
      if (!res.ok) { setNote({ ok: false, text: reply.error || 'The request failed.' }); return null; }
      if (reply.status) setStatus(reply.status);
      if (reply.test) setNote({ ok: reply.test.ok, text: reply.test.label ? `${reply.test.message} Key label: ${reply.test.label}.` : reply.test.message });
      // The pickers and the top bar read the shared status.
      void refreshAuthStatus();
      return reply;
    } catch (err) {
      setNote({ ok: false, text: err instanceof Error ? err.message : String(err) });
      return null;
    } finally { setBusy(''); }
  };

  const saveKey = async () => {
    const reply = await post('SAVING', { action: 'save-key', apiKey: keyDraft });
    if (reply) { setKeyDraft(''); void loadCatalog(true); }
  };
  const clearKey = async () => {
    if (await post('CLEARING', { action: 'clear-key' })) setNote({ ok: true, text: status?.source === 'stored' ? `The saved key was removed from this machine. Revoke it at ${hasCatalog ? 'openrouter.ai' : 'allmodels.io'} if it should no longer work anywhere.` : 'No saved key.' });
  };
  const setPinned = (models: string[]) => post('SAVING', { action: 'set-models', models });
  const pinned = status?.pinned ?? [];
  const toggle = (id: string) => void setPinned(pinned.includes(id) ? pinned.filter((m) => m !== id) : [...pinned, id]);

  const byId = useMemo(() => new Map((catalog?.models ?? []).map((m) => [m.id, m])), [catalog]);
  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    const all = catalog?.models ?? [];
    return q ? all.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) : all;
  }, [catalog, q]);
  const custom = query.trim();
  const canAddCustom = isHostedApiModelSlug(provider, custom) && !pinned.includes(custom) && !byId.has(custom);
  const badges = (m: OpenRouterCatalogModel | undefined) => m
    ? [m.tools ? 'tools' : 'no tools', m.vision ? 'vision' : '', m.reasoning ? 'reasoning' : '', m.numCtx ? `${Math.round(m.numCtx / 1000)}k` : ''].filter(Boolean).join(' · ')
    : 'not in the current list';

  const sourceText = !status ? 'Checking...'
    : status.source === 'stored' ? `A key is saved on this machine${status.updatedAt ? ` (${new Date(status.updatedAt).toLocaleDateString()})` : ''}.`
    : status.source === 'env' ? `Using ${info.keyEnv} from the server environment. A key saved here takes its place.`
    : 'No key yet.';

  return (
    <div data-help={`settings.${provider}`} data-testid={`${provider}-controls`} style={box}>
      <strong className="display-font" style={{ ...heading, fontWeight: 'normal' }}>{label.toUpperCase()}</strong>
      <div role="status" data-testid={`${provider}-key-status`}>{sourceText}</div>
      <div style={row}>
        <input
          type="password" value={keyDraft} autoComplete="off" spellCheck={false} aria-label={`${label} API key`}
          placeholder={status?.configured ? 'Paste a new key to replace it' : hasCatalog ? 'Paste an API key (sk-or-...)' : 'Paste an API key'}
          onChange={(e) => setKeyDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && keyDraft.trim()) void saveKey(); }}
          style={input} data-testid={`${provider}-key-input`}
        />
        <button type="button" className="display-font" style={button} disabled={!!busy || !keyDraft.trim()} onClick={() => void saveKey()}>SAVE KEY</button>
        <button type="button" className="display-font" style={button} disabled={!!busy || !status?.configured} onClick={() => void post('TESTING', { action: 'test-key' })}>TEST KEY</button>
        <button type="button" className="display-font" style={button} disabled={!!busy || status?.source !== 'stored'} onClick={() => void clearKey()}>CLEAR KEY</button>
        {busy && <span role="status" style={muted}>{busy}...</span>}
      </div>
      {note && <div role={note.ok ? 'status' : 'alert'} data-testid={`${provider}-note`} style={{ color: note.ok ? 'var(--color-success)' : 'var(--color-danger)', overflowWrap: 'anywhere' }}>{note.text}</div>}
      <small style={muted}>The key is kept in Arco's protected sign-in file, readable only by this user. It is never shown again, never written to settings and never included in a support bundle. Usage is billed by {label}.</small>

      {!keyOnly && <>
        <label htmlFor={`${provider}-base`} className="display-font" style={heading}>ENDPOINT</label>
        <div style={row}>
          <input id={`${provider}-base`} value={baseDraft} spellCheck={false} onChange={(e) => setBaseDraft(e.target.value)} style={input} />
          <button type="button" className="display-font" style={button} disabled={!!busy || baseDraft.trim() === (status?.baseUrl ?? '')}
            onClick={() => void post('SAVING', { action: 'set-base', baseUrl: baseDraft }).then((reply) => { if (reply?.status) { setBaseDraft(reply.status.baseUrl); void loadCatalog(true); } })}>SAVE</button>
          <button type="button" className="display-font" style={button} disabled={!!busy}
            onClick={() => void post('SAVING', { action: 'set-base', baseUrl: '' }).then((reply) => { if (reply?.status) { setBaseDraft(reply.status.baseUrl); void loadCatalog(true); } })}>DEFAULT</button>
        </div>
        {status?.baseUrlError && <div role="alert" style={{ color: 'var(--color-danger)' }}>{status.baseUrlError}</div>}
        <small style={muted}>Must be https://. Plain http:// is accepted only for 127.0.0.1, localhost or [::1], so the key is never sent unencrypted over a network.</small>

        {!hasCatalog && <>
          <label htmlFor="allmodels-favorite" className="display-font" style={heading}>FAVORITE MODELS ({pinned.length})</label>
          {pinned.length === 0
            ? <div style={muted}>No favorites: every model field takes a typed model name. Save the names you use to pick them from a list.</div>
            : <ul aria-label="Favorite ALLMODELS models" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {pinned.map((id) => (
                <li key={id} style={{ ...row, justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere', color: 'var(--color-accent-primary)' }}>{id}</span>
                  <button type="button" className="display-font" style={button} disabled={!!busy} aria-label={`Remove ${id}`} onClick={() => toggle(id)}>REMOVE</button>
                </li>
              ))}
            </ul>}
          <div style={row}>
            <input id="allmodels-favorite" value={query} spellCheck={false} autoCapitalize="none" autoCorrect="off" placeholder="Type a model name to save it" onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && canAddCustom) { void setPinned([...pinned, custom]); setQuery(''); } }} style={input} data-testid="allmodels-favorite-input" />
            <button type="button" className="display-font" style={button} disabled={!!busy || !canAddCustom} onClick={() => { void setPinned([...pinned, custom]); setQuery(''); }}>ADD</button>
          </div>
          <small style={muted}>A name is sent to ALLMODELS as typed. Arco does not check it against a model list, so a wrong name fails when a turn runs.</small>
        </>}
        {hasCatalog && <>
        <div className="display-font" style={heading}>PINNED MODELS ({pinned.length})</div>
        {pinned.length === 0
          ? <div style={muted}>Nothing pinned: model pickers list the whole OpenRouter catalog and accept any typed slug. Pin the models you use to get a short list.</div>
          : <ul aria-label="Pinned OpenRouter models" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {pinned.map((id) => (
              <li key={id} style={{ ...row, justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ color: 'var(--color-accent-primary)' }}>{id}</span> <small style={muted}>{badges(byId.get(id))}</small></span>
                <button type="button" className="display-font" style={button} disabled={!!busy} aria-label={`Unpin ${id}`} onClick={() => toggle(id)}>UNPIN</button>
              </li>
            ))}
          </ul>}

        <label htmlFor="openrouter-search" className="display-font" style={heading}>CATALOG{catalog?.models.length ? ` (${catalog.models.length})` : ''}</label>
        <div style={row}>
          <input id="openrouter-search" type="search" value={query} spellCheck={false} placeholder="Search by name or slug, or type author/model to add it" onChange={(e) => setQuery(e.target.value)} style={input} data-testid="openrouter-search" />
          {canAddCustom && <button type="button" className="display-font" style={button} disabled={!!busy} onClick={() => { void setPinned([...pinned, custom]); setQuery(''); }}>PIN {custom}</button>}
          <button type="button" className="display-font" style={button} onClick={() => void loadCatalog(true)}>REFRESH</button>
        </div>
        {catalog?.error && <div role="alert" style={{ color: 'var(--color-warning)', overflowWrap: 'anywhere' }}>{catalog.error}</div>}
        {(q || (catalog?.models.length ?? 0) > 0) && (
          <ul aria-label="OpenRouter catalog" data-testid="openrouter-catalog" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 260, overflowY: 'auto' }}>
            {matches.slice(0, MAX_ROWS).map((m) => (
              <li key={m.id} style={{ ...row, justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{m.name} <small style={muted}>{m.id} · {badges(m)}</small></span>
                <button type="button" className="display-font" style={button} disabled={!!busy} aria-pressed={pinned.includes(m.id)} aria-label={`${pinned.includes(m.id) ? 'Unpin' : 'Pin'} ${m.id}`} onClick={() => toggle(m.id)}>{pinned.includes(m.id) ? 'UNPIN' : 'PIN'}</button>
              </li>
            ))}
            {matches.length === 0 && <li style={muted}>No model matches. A full slug (author/model) can still be pinned.</li>}
            {matches.length > MAX_ROWS && <li style={muted}>Showing {MAX_ROWS} of {matches.length}. Type more to narrow the list.</li>}
          </ul>
        )}
        </>}
      </>}
    </div>
  );
}
