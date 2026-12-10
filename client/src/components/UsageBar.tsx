import { LocalRuntimeIndicator } from './LocalRuntimeStatus';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useAppStore } from '../stores/appStore';
import { formatTokens } from './RightPanel/format';
import { CursorIncludedGauge } from './CursorIncludedGauge';
import { formatResetLabel, formatResetText } from '../utils/usageFormat';
import { DEFAULT_CLAUDE_NATIVE_ACCOUNT, type CodexUsageInfo, type CursorUsageInfo, type UsageInfo } from '@arco/shared';
import { claudeAuthPresentation, nativeAccountStatus, selectedClaudeTransport } from '../utils/claudeAuth';
import { refreshClaudeAllowance } from '../utils/claudeAllowance';
import { dismissProviderHovers, useProviderHover } from './providerPanelState';
import { useKeepInWindow } from '../layout/keepInWindow';
import { providerIndicator, providerRuntime, providerShown, type ProviderIndicator } from './providerIndicator';
import { useStartupStore } from '../stores/startupStore';
import { refreshAuthStatus } from '../utils/providerStatusCheck';

interface Props {
  usage: UsageInfo | null;
}

// I1-followup — live-provider status as a compact inline dot cluster, not a
// dedicated second header row. Each authed/enabled provider is a single colored
// dot + one-letter tag (green ● = live, hollow ○ = ready/idle, red ● = down);
// the rich per-provider detail (Claude session/weekly bars, Codex usage scrape,
// Ollama loaded-model list) still opens on hover, unchanged — only the trigger
// shrank. Lives in the header's row-1 status cluster now, freeing the vertical
// row the boxed LABEL|LIVE pills used to occupy.
export function UsageBar({ usage }: Props) {
  const authStatus = useAppStore((s) => s.authStatus);
  const codexUsage = useAppStore((s) => s.codexUsage);
  const cursorUsage = useAppStore((s) => s.cursorUsage);
  const settings = useAppStore((s) => s.settings);
  const capabilities = useAppStore((s) => s.capabilities);
  const activeConfig = useAppStore(s => {
    const id = s.activeJobId ?? (s.activeClusterId ? s.clusterFocusedMember[s.activeClusterId] : undefined);
    return id ? s.jobs[id]?.config : undefined;
  });
  const claudeConfig = (activeConfig?.primaryProvider ?? 'claude') === 'claude' ? activeConfig : undefined;
  const claudeTransport = selectedClaudeTransport(claudeConfig?.claudeTransport, settings?.claude?.transport, claudeConfig?.ultracode);
  const codexAccount = activeConfig?.primaryProvider === 'codex'
    ? activeConfig.providerAccountRef ?? authStatus?.codex?.accountStatuses?.[0]?.id
    : undefined;
  const claudeAccount = claudeTransport === 'native' ? claudeConfig?.providerAccountRef : undefined;
  const input = { auth: authStatus, capabilities, claudeTransport, codexAccount, claudeAccount };
  // An enabled provider keeps its slot whatever its state; a disabled one
  // disappears, as in the Versions list. These providers show usage only
  // when ready. Antigravity also checks usage to confirm its sign-in.
  const slot = (provider: 'claude' | 'codex' | 'cursor', ready: () => ReactElement) => {
    if (!providerShown(settings, provider)) return null;
    const view = providerIndicator(provider, input);
    return view.state === 'ready' ? ready() : <ProviderNeeds key={provider} view={view} />;
  };

  const antigravity = providerIndicator('antigravity-cli', input);
  const antigravityUnknown = antigravity.state === 'unknown'
    && providerRuntime('antigravity-cli', capabilities, claudeTransport) === 'installed';

  return (
    <div data-help="header.live-status" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
      {slot('claude', () => <ClaudeStatus key={claudeAccount ?? 'global'} usage={claudeAccount ? null : usage} account={claudeAccount} />)}
      {slot('codex', () => <CodexStatus usage={codexUsage} />)}
      {slot('cursor', () => <CursorStatus usage={cursorUsage} />)}
      {providerShown(settings, 'antigravity-cli') && (
        antigravity.state === 'ready' || antigravityUnknown
          ? <AntigravityStatus unknown={antigravityUnknown} />
          : <ProviderNeeds view={antigravity} />
      )}
      <LocalRuntimeIndicator />
    </div>
  );
}

interface AntigravityUsagePool { name: string; percentLeft: number; reset: string | null }

function AntigravityStatus({ unknown }: { unknown: boolean }) {
  const [open, setOpen] = useProviderHover();
  const placeRef = useKeepInWindow();
  const [pools, setPools] = useState<AntigravityUsagePool[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const inFlight = useRef(false);
  const refresh = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const id = ++request.current;
    setLoading(true);
    try {
      const response = await fetch('/api/antigravity-usage');
      const data = response.ok ? await response.json() : null;
      if (id === request.current) {
        const next = Array.isArray(data?.pools) && data.pools.length ? data.pools : null;
        setPools(next);
        setFailed(!next);
        if (next && unknown && !useAppStore.getState().connected) void refreshAuthStatus();
      }
    } catch { if (id === request.current) { setPools(null); setFailed(true); } }
    finally { inFlight.current = false; if (id === request.current) setLoading(false); }
  };
  useEffect(() => { if (open) void refresh(); }, [open]);
  const groups = new Map<string, AntigravityUsagePool[]>();
  for (const pool of pools ?? []) {
    const [family, ...rest] = pool.name.split(' · ');
    const rows = groups.get(family) ?? [];
    const bucket = rest.join(' · ') || family;
    const label = /five[ -]?hour|5[ -]?hour/i.test(bucket) ? 'Five hour' : /weekly/i.test(bucket) ? 'Weekly' : bucket.replace(/\s+Limit(?: Remaining)?$/i, '');
    rows.push({ ...pool, name: label });
    groups.set(family, rows);
  }
  return <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}
    onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
    onFocus={() => setOpen(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}>
    <StatusDot letter="G" name="Antigravity CLI" state={unknown ? 'unknown' : 'live'} expanded={open} onOpen={() => setOpen(true)}
      title={unknown ? 'Antigravity CLI: sign-in status unknown (open for usage)' : 'Antigravity CLI: LIVE (hover for usage)'} />
    {open && <div ref={placeRef} role="group" aria-label="Antigravity CLI usage" style={{ position: 'absolute', top: '100%', right: 0, boxSizing: 'border-box', minWidth: 'min(340px, calc(100vw / var(--ui-scale, 1) - 48px))', padding: '10px 14px', background: 'var(--color-bg-panel)', border: '1px solid var(--color-border-hairline)', borderRadius: '4px', boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)', fontFamily: 'var(--font-content)', zIndex: 30 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '11px', lineHeight: 1.45 }}>
        <UsageTitle name="Antigravity CLI" onRefresh={() => void refresh()} busy={loading} failed={failed} />
        {loading && pools && <span role="status">Updating usage...</span>}
        {loading && !pools ? <span>Loading usage...</span> : pools ? [...groups].map(([family, rows]) => <div key={family} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span>{family}</span>
          {rows.map((row, index) => <UsageRow key={`${row.name}-${index}`} label={row.name} util={100 - row.percentLeft} resetsAt={row.reset} />)}
        </div>) : <>
          <span>{unknown ? 'Usage unavailable. Sign-in status is unknown.' : 'Usage unavailable here; run /usage in agy.'}</span>
          {unknown && <button type="button" className="provider-status-link" onClick={() => {
            dismissProviderHovers();
            useStartupStore.getState().openConnections('antigravity-cli');
          }}>Open Connections</button>}
        </>}
      </div>
    </div>}
  </div>;
}

// A provider that is not ready: the same letter and slot, a dot coloured by
// what it needs, and the need in words on hover, focus and for screen
// readers. When it needs the operator, a click or tap opens its Connections
// entry; while its status is still being checked it only describes itself.
function ProviderNeeds({ view }: { view: ProviderIndicator }) {
  const color = view.state === 'runtime'
    ? 'var(--color-danger)'
    : view.state === 'checking' || view.state === 'unknown'
      ? 'var(--color-fg-muted)'
      : 'var(--color-warning)';
  const label = `${view.name}: ${view.text}`;
  const content = (
    <>
      <span aria-hidden style={{ width: '7px', height: '7px', borderRadius: '50%', boxSizing: 'border-box', background: view.state === 'checking' || view.state === 'unknown' ? 'transparent' : color, border: `1.5px ${view.state === 'sign-in' || view.state === 'rejected' ? 'dashed' : 'solid'} ${color}`, flexShrink: 0, opacity: view.state === 'checking' || view.state === 'unknown' ? 0.6 : 1 }} />
      {view.letter}
    </>
  );
  const style = { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10px', letterSpacing: '0.5px', color, border: 0, padding: 0, background: 'transparent', font: 'inherit', fontFamily: 'var(--font-display)' } as const;
  if (!view.attention) {
    return <span role="img" tabIndex={0} title={label} aria-label={label} data-testid="provider-dot" data-provider={view.provider} data-state={view.state} className="display-font" style={style}>{content}</span>;
  }
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-testid="provider-dot"
      data-provider={view.provider}
      data-state={view.state}
      className="display-font provider-status-link"
      onClick={() => { dismissProviderHovers(); useStartupStore.getState().openConnections(view.provider); }}
      style={{ ...style, cursor: 'pointer' }}
    >
      {content}
    </button>
  );
}

// The compact dot trigger shared by every provider. `live` = filled accent dot,
// `ready` = hollow ring (daemon up but idle), `down` = filled danger dot.
type DotState = 'live' | 'ready' | 'down' | 'unknown';

// One letter per provider, the same everywhere a provider is marked: A Claude
// (Anthropic), C Codex, X Cursor, O Ollama, L llama.cpp. Labels name the
// provider in full.
function StatusDot({ letter, name, state, title, href, expanded, onOpen }: {
  letter: string; name: string; state: DotState; title?: string; href?: string; expanded?: boolean; onOpen?: () => void;
}) {
  const color = state === 'down'
    ? 'var(--color-danger)'
    : state === 'ready'
      ? 'var(--color-accent-primary-dim)'
      : state === 'unknown' ? 'var(--color-fg-muted)' : 'var(--color-accent-secondary)';
  const content = (
    <span
      className="display-font"
      title={title}
      style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10px', letterSpacing: '0.5px', color, cursor: href || onOpen ? 'pointer' : 'default' }}
    >
      <span
        style={{
          width: '7px',
          height: '7px',
          borderRadius: '50%',
          background: state === 'ready' || state === 'unknown' ? 'transparent' : color,
          border: `1.5px solid ${color}`,
          flexShrink: 0,
        }}
      />
      {letter}
    </span>
  );
  if (onOpen) {
    return <button type="button" className="provider-status-link" data-testid="provider-dot"
      aria-label={`${name} status details`} aria-description={title} aria-expanded={expanded} onClick={onOpen}
      style={{ display: 'inline-flex', border: 0, padding: 0, background: 'transparent' }}>{content}</button>;
  }
  if (!href) {
    // Local dots (Ollama) have no external page; keep them keyboard-focusable
    // so the same hover details open on focus as the linked provider dots.
    return (
      <span
        role="button"
        tabIndex={0}
        data-testid="provider-dot"
        aria-label={`${name} status details`}
        style={{ display: 'inline-flex', outline: 'none' }}
      >
        {content}
      </span>
    );
  }
  return (
    <a
      className="provider-status-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="provider-dot"
      aria-label={`${name} usage page`}
      style={{ textDecoration: 'none', display: 'inline-flex' }}
      onClick={(e) => { e.stopPropagation(); dismissProviderHovers(); e.currentTarget.blur(); }}
    >
      {content}
    </a>
  );
}

// Title row shared by the usage dropdowns: provider name and, where a refresh
// is available, one small icon button. Sign-in and diagnostic detail lives in
// Connections and Settings, not here.
function UsageTitle({ name, onRefresh, busy, failed }: { name: string; onRefresh?: () => void; busy?: boolean; failed?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
      <span className="display-font" style={{ fontSize: '11px', letterSpacing: '1.5px', color: 'var(--color-accent-primary)' }}>{name}</span>
      {onRefresh && (
        <button
          type="button"
          onClick={() => { if (!busy) onRefresh(); }}
          aria-disabled={busy || undefined}
          aria-label={`Refresh ${name} usage limits`}
          title={failed ? 'Refresh failed; try again' : 'Refresh usage limits'}
          style={{ padding: '0 6px', lineHeight: 1.4, background: 'transparent', border: '1px solid var(--color-border-hairline)', borderRadius: '3px', color: failed ? 'var(--color-warning)' : 'var(--color-fg-muted)', cursor: busy ? 'default' : 'pointer', fontSize: '12px' }}
        >
          {busy ? '...' : '\u21BB'}
        </button>
      )}
    </div>
  );
}

const CODEX_ANALYTICS_URL = 'https://chatgpt.com/settings/usage?tab=overview';
const CLAUDE_USAGE_URL = 'https://claude.ai/new#settings/usage';
const CURSOR_USAGE_URL = 'https://cursor.com/dashboard?tab=usage';

// Cursor dot — LIVE when logged in. The ACP stream carries no per-turn token
// counts, so the hover card shows the POLLED month-to-date snapshot (same
// `cursorUsage` the Usage-tab card reads), not a live-per-turn meter. Click →
// dashboard. Mirrors CodexStatus.
function CursorStatus({ usage }: { usage: CursorUsageInfo | null }) {
  const [open, setOpen] = useProviderHover();
  const placeRef = useKeepInWindow();
  const cents = usage?.chargedCents ?? 0;
  const pct = usage?.available && typeof usage.totalTokens === 'number'
    ? `${formatTokens(usage.totalTokens)} MTD`
    : null;
  return (
    <div
      style={{ position: 'relative', display: 'flex', alignItems: 'center' }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <StatusDot
        letter="X"
        name="Cursor"
        state="live"
        title={pct ? `Cursor: LIVE · ${pct} (hover for usage, click for dashboard)` : 'Cursor: LIVE (ACP · ~153 models, hover for usage)'}
        href={CURSOR_USAGE_URL}
      />
      {open && (
        <div
          ref={placeRef}
          role="tooltip"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            right: 0,
            boxSizing: 'border-box',
            minWidth: 'min(340px, calc(100vw / var(--ui-scale, 1) - 48px))',
            padding: '10px 14px',
            background: 'var(--color-bg-panel)',
            border: '1px solid var(--color-border-hairline)',
            borderRadius: '4px',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
            fontFamily: 'var(--font-content)',
            zIndex: 30,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '11px', lineHeight: 1.45 }}>
            <UsageTitle name="Cursor" />
            {usage?.included && <CursorIncludedGauge inc={usage.included} compact />}
            {usage?.available ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', fontVariantNumeric: 'tabular-nums' }}>
                <div style={{ color: 'var(--color-fg-default)' }}>
                  {formatTokens(usage.totalTokens ?? 0)} tokens · {usage.eventCount ?? 0} event{usage.eventCount === 1 ? '' : 's'}
                </div>
                <div style={{ fontSize: '10px', color: usage.hardCapped ? 'var(--color-accent-secondary)' : 'var(--color-fg-muted)' }}>
                  {usage.hardCapped
                    ? `included in plan · no overage${cents > 0 ? ` · $${(cents / 100).toFixed(2)} charged` : ''}`
                    : cents > 0
                      ? `$${(cents / 100).toFixed(2)} charged (usage-based overage)`
                      : 'usage-based overage · nothing charged yet'}
                </div>
              </div>
            ) : (
              <span style={{ color: 'var(--color-fg-muted)' }}>
                {usage?.needsLogin
                  ? 'Not signed in to Cursor. Sign in from Connections.'
                  : (usage?.error ?? 'Cursor usage has not loaded yet.')}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CodexStatus({ usage }: { usage: CodexUsageInfo | null }) {
  const [open, setOpen] = useProviderHover();
  const placeRef = useKeepInWindow();
  const accounts = useAppStore((s) => s.settings?.providerAccounts?.codex);
  const [account, setAccount] = useState('');
  const [source, setSource] = useState<'appserver' | 'camoufox'>('appserver');
  const [selectedUsage, setSelectedUsage] = useState<{key: string; data: CodexUsageInfo} | null>(null);
  const params = new URLSearchParams();
  if (account) params.set('account', account);
  if (source === 'camoufox') params.set('source', source);
  const query = params.toString();
  const currentQuery = useRef(query);
  currentQuery.current = query;
  useEffect(() => {
    setSelectedUsage(null);
    if (!query) return;
    let current = true;
    fetch(`/api/codex-usage?${query}`).then(r => { if (!r.ok) throw new Error('Usage request failed'); return r.json() as Promise<CodexUsageInfo>; }).then(data => { if (current) setSelectedUsage({key: query, data}); }).catch(() => { if (current) setSelectedUsage({key: query, data: {available:false, fetchedAt:Date.now(), source:'unavailable', analyticsUrl:CODEX_ANALYTICS_URL, error:'Could not reach the Arco usage endpoint. Try again.'}}); });
    return () => { current = false; };
  }, [query]);
  const displayed = query ? (selectedUsage?.key === query ? selectedUsage.data : null) : usage;
  const [loginState, setLoginState] = useState<'idle' | 'starting' | 'started' | 'error'>('idle');
  const [loginError, setLoginError] = useState('');
  const [retryState, setRetryState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const startLogin = async () => {
    setLoginState('starting');
    setLoginError('');
    try {
      const res = await fetch('/api/codex-usage-login', { method: 'POST' });
      const data = (await res.json()) as { started?: boolean; error?: string };
      setLoginState(data.started ? 'started' : 'error');
      if (!data.started) setLoginError(data.error ?? 'Could not open the browser login.');
      if (data.started) {
        window.setTimeout(() => setLoginState('idle'), 5000);
      }
    } catch {
      setLoginState('error');
      setLoginError('Could not open the browser login.');
    }
  };
  const refreshUsage = async () => {
    setRetryState('loading');
    try {
      const res = await fetch(`/api/codex-usage?force=1${query ? `&${query}` : ''}`);
      const data = await res.json() as CodexUsageInfo;
      if (!res.ok) throw new Error('Usage request failed');
      if (currentQuery.current !== query) { setRetryState('idle'); return; }
      setSelectedUsage({key: query, data});
      if (!query) useAppStore.getState().setCodexUsage(data);
      setRetryState('done');
      window.setTimeout(() => setRetryState('idle'), 2000);
    } catch {
      setRetryState('error');
      window.setTimeout(() => setRetryState('idle'), 3000);
    }
  };
  return (
    <div
      style={{ position: 'relative', display: 'flex', alignItems: 'center' }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    >
      <StatusDot letter="C" name="Codex" state="live" title="Codex: LIVE (hover for usage, click for analytics)" href={CODEX_ANALYTICS_URL} />
      {open && (
        <div
          ref={placeRef}
          role="tooltip"
          style={{
            position: 'absolute',
            top: '100%',
            right: 0,
            boxSizing: 'border-box',
            minWidth: 'min(340px, calc(100vw / var(--ui-scale, 1) - 48px))',
            padding: '10px 14px',
            background: 'var(--color-bg-panel)',
            border: '1px solid var(--color-border-hairline)',
            borderRadius: '4px',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
            fontFamily: 'var(--font-content)',
            zIndex: 30,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '11px', lineHeight: 1.45 }}>
            <UsageTitle name="Codex" onRefresh={refreshUsage} busy={retryState === 'loading'} failed={retryState === 'error'} />
            {(accounts ?? []).length > 0 && <label className="arco-field-label">Account <select className="arco-field" value={account} onChange={e => setAccount(e.target.value)}><option value="">Default Codex account</option>{(accounts ?? []).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>}
            {displayed?.error && <span style={{color:'var(--color-warning)'}}>{displayed.error}</span>}
            {displayed?.available && displayed.rows?.length ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {displayed.rows.map((row, index) => <CodexUsageRow key={`${row.label}-${index}`} row={row} />)}
              </div>
            ) : (
              !displayed?.error && <span style={{ color: 'var(--color-fg-muted)' }}>Waiting for usage limits...</span>
            )}
            <details>
              <summary style={{ cursor: 'pointer', color: 'var(--color-fg-muted)', fontSize: '10px' }}>Source and login</summary>
              <label className="arco-field-label">Source <select className="arco-field" value={source} onChange={e => setSource(e.target.value as 'appserver' | 'camoufox')}><option value="appserver">Codex app-server</option><option value="camoufox">Legacy browser profile</option></select></label>
              {source === 'camoufox' && <span>Browser profile is separate from Codex account selection. <a href="https://github.com/ghreprimand/arco/blob/main/docs/OPERATIONS.md#codex-usage" target="_blank" rel="noopener noreferrer">Setup and login guidance</a></span>}
              {source === 'camoufox' && loginError && <span style={{color:'var(--color-warning)'}}>{loginError}</span>}
              {source === 'camoufox' && <button type="button" onClick={startLogin} disabled={loginState === 'starting'} className="display-font" style={{ alignSelf: 'flex-start', padding: '5px 9px', color: 'var(--color-accent-primary)', border: '1px solid var(--color-accent-primary-dim)', borderRadius: '3px', background: 'transparent', cursor: loginState === 'starting' ? 'default' : 'pointer', fontSize: '10px', letterSpacing: '1.4px' }}>
                {loginState === 'starting' ? 'OPENING CAMOUFOX...' : loginState === 'started' ? 'LOGIN WINDOW OPEN (CLICK TO REOPEN)' : 'LOGIN CAMOUFOX PROFILE'}
              </button>}
            </details>
          </div>
        </div>
      )}
    </div>
  );
}

function CodexUsageRow({ row }: { row: { label: string; value: string } }) {
  const label = row.label;
  const parsed = parseCodexUsageValue(row.value);
  return parsed.usedPercent === null ? <span>{label}: {row.value}</span> : <UsageRow label={label} util={parsed.usedPercent} resetsAt={null} resetText={parsed.resetText} />;
}

function parseCodexUsageValue(value: string): { usedPercent: number | null; resetText?: string } {
  const remaining = value.match(/\b(\d{1,3}(?:\.\d+)?)%\s*remaining\b/i);
  const used = value.match(/\b(\d{1,3}(?:\.\d+)?)%\s*used\b/i);
  const generic = value.match(/\b(\d{1,3}(?:\.\d+)?)%\b/);
  const raw = remaining ? 100 - Number(remaining[1]) : used ? Number(used[1]) : generic ? Number(generic[1]) : null;
  const reset = value.match(/Resets?\s+(.+)$/i)?.[1]?.trim();
  return {
    usedPercent: raw !== null && Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : null,
    ...(reset ? { resetText: `resets ${formatResetText(reset)}` } : {}),
  };
}

// Claude's dot opens session + weekly utilization bars with reset times on
// hover — same content the old boxed pill carried, now behind the compact dot.
function ClaudeStatus({ usage: globalUsage, account }: { usage: UsageInfo | null; account?: string }) {
  const [profileUsage, setProfileUsage] = useState<UsageInfo | null>(null);
  const nativeStatus = useAppStore(s => nativeAccountStatus(s.authStatus?.claude, account));
  const usage = account
    ? profileUsage?.binding?.revision === nativeStatus?.binding.revision || !profileUsage?.binding ? profileUsage : null
    : globalUsage;
  const accountLabel = useAppStore(s => account === DEFAULT_CLAUDE_NATIVE_ACCOUNT ? 'Default'
    : s.settings?.providerAccounts?.claudeNative?.find(p => p.id === account)?.label);
  const [open, setOpen] = useProviderHover();
  const placeRef = useKeepInWindow();
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const [checkError, setCheckError] = useState(false);
  const setUsage = useAppStore(s => s.setUsage);
  const refresh = async () => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true); setCheckError(false);
    try {
      if (account) {
        const response = await fetch(`/api/usage?force=1&account=${encodeURIComponent(account)}`, { cache: 'no-store' });
        if (!response.ok) throw new Error('Allowance check failed');
        setProfileUsage(await response.json() as UsageInfo);
      } else {
        const next = await refreshClaudeAllowance(true);
        if (next) setUsage(next);
      }
    }
    catch { setCheckError(true); }
    finally { checkingRef.current = false; setChecking(false); }
  };
  const auth = useAppStore(s => s.authStatus?.claude);
  const tabTransport = useAppStore(s => s.activeJobId ? s.jobs[s.activeJobId]?.config.claudeTransport : undefined);
  const settingTransport = useAppStore(s => s.settings?.claude?.transport);
  const forceCli = useAppStore(s => {
    const id = s.activeJobId ?? (s.activeClusterId ? s.clusterFocusedMember[s.activeClusterId] : undefined);
    const config = id ? s.jobs[id]?.config : undefined;
    return (config?.primaryProvider ?? 'claude') === 'claude' && config?.ultracode === true;
  });
  const transport = account ? 'native' : selectedClaudeTransport(tabTransport, settingTransport, forceCli);
  const status = claudeAuthPresentation(account && auth ? { ...auth, native: nativeStatus } : auth, transport);
  useEffect(() => {
    if (open && account) void refresh();
  }, [open, account, nativeStatus?.binding.revision]);
  const showUsage = !!(usage && (!usage.error || usage.stale) && (usage.session || usage.weekly));
  const sessionPct = usage?.session ? Math.round(Math.min(Math.max(usage.session.utilization, 0), 100)) : null;
  return (
    <div
      style={{ position: 'relative', display: 'flex', alignItems: 'center' }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={(e) => { if (!e.currentTarget.contains(document.activeElement)) setOpen(false); }}
      onFocus={() => setOpen(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) setOpen(false); }}
    >
      <StatusDot
        letter="A"
        name="Claude"
        state={status.dotState}
        title={`${status.label}: ${transport === 'native' ? status.nativeText : status.cliText}${sessionPct !== null ? `; usage limits session ${sessionPct}%` : ''} (hover for usage limits)`}
        href={CLAUDE_USAGE_URL}
      />
      {open && (
        <div
          ref={placeRef}
          role="tooltip"
          style={{
            position: 'absolute',
            top: '100%',
            right: 0,
            boxSizing: 'border-box',
            minWidth: 'min(340px, calc(100vw / var(--ui-scale, 1) - 48px))',
            padding: '10px 14px',
            background: 'var(--color-bg-panel)',
            border: '1px solid var(--color-border-hairline)',
            borderRadius: '4px',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
            fontFamily: 'var(--font-content)',
            zIndex: 30,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '11px' }}>
            <UsageTitle name={accountLabel ? `Claude Native - ${accountLabel}` : 'Claude'} onRefresh={refresh} busy={checking} failed={checkError} />
          {showUsage && usage ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {usage.session && (
                <UsageRow label="Session" util={usage.session.utilization} resetsAt={usage.session.resetsAt} />
              )}
              {usage.weekly && (
                <UsageRow label="Weekly" util={usage.weekly.utilization} resetsAt={usage.weekly.resetsAt} />
              )}
            </div>
          ) : (
            <span style={{ fontSize: '11px', color: 'var(--color-fg-muted)' }}>
              {usage?.error ?? 'Waiting for usage limits...'}
            </span>
          )}
          </div>
        </div>
      )}
    </div>
  );
}



interface UsageRowProps {
  label: string;
  util: number;
  resetsAt: string | null;
  resetText?: string;
}

function UsageRow({ label, util, resetsAt, resetText }: UsageRowProps) {
  const pct = Math.min(Math.max(util, 0), 100);
  const color = pct >= 80 ? 'var(--color-danger)' : pct >= 50 ? 'var(--color-warning)' : 'var(--color-accent-secondary)';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '11px', fontFamily: 'var(--font-content)' }}>
      <span style={{ color: 'var(--color-fg-default)', minWidth: '54px' }}>{label}</span>
      <div
        style={{
          width: '90px',
          height: '5px',
          background: 'var(--color-accent-primary-a08)',
          borderRadius: '2px',
          overflow: 'hidden',
        }}
      >
        <div style={{ width: `${pct}%`, height: '100%', background: color, transition: 'width 0.3s ease' }} />
      </div>
      <span style={{ color, minWidth: '32px', textAlign: 'right', fontWeight: 600 }}>{pct.toFixed(0)}%</span>
      {(resetsAt || resetText) && (
        <span style={{ color: 'var(--color-fg-muted)', whiteSpace: 'nowrap' }}>
          {resetText ?? `resets ${formatResetLabel(resetsAt!)}`}
        </span>
      )}
    </div>
  );
}

