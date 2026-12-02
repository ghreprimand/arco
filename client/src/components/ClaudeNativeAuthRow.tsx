import { useEffect, useRef, useState } from 'react';
import { useClaudeNativeLogin } from '../hooks/useClaudeNativeLogin';
import { NativeLoginControls } from './NativeLoginControls';
import type { ArcoSettings, AuthStatusByProvider, ClaudeNativeAuthStatus, ProviderAccountProfile } from '@arco/shared';
import { useAppStore } from '../stores/appStore';
import { nativeAccountStatus, nativeAuthText } from '../utils/claudeAuth';

// Claude Native sign-in shares its flow lifecycle with inline recovery. POST /api/auth/claude-native/login kicks off PKCE; on a
// machine where the local callback (port 53692) can bind, the operator's
// browser hits it directly. When EADDRINUSE / sandbox-block lands, we
// surface a manual-paste field so the operator can hand back the
// redirected URL.
export function ClaudeNativeAuthRow({ profile, connections = false }: { profile?: ProviderAccountProfile; connections?: boolean }) {
  const accountRef = profile?.id;
  const path = '/api/auth/claude-native';
  const query = accountRef ? `?account=${encodeURIComponent(accountRef)}` : '';
  const observed = useAppStore(s => nativeAccountStatus(s.authStatus?.claude, accountRef));
  const [status, setStatus] = useState<ClaudeNativeAuthStatus | null>(null);
  const [busy, setBusy] = useState<'logout' | null>(null);
  const latestStatus = observed && (!status || observed.checkedAt >= status.checkedAt) ? observed : status;
  const login = useClaudeNativeLogin(`native-account:${accountRef ?? 'default'}`, undefined, latestStatus?.binding, accountRef);
  const [error, setError] = useState<string | null>(null);

  const request = useRef(0);
  const refresh = async () => {
    const id = ++request.current;
    try {
      const res = await fetch(path + query, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as ClaudeNativeAuthStatus;
      if (id === request.current) setStatus(data);
    } catch { /* leave stale */ }
  };

  useEffect(() => { void refresh(); return () => { request.current++; }; }, [accountRef]);

  useEffect(() => { if (login.session?.flow?.status === 'complete') void refresh(); }, [login.session?.flow?.id, login.session?.flow?.status]);

  const logout = async () => {
    if (busy) return;
    setBusy('logout');
    setError(null);
    try {
      const res = await fetch(path + '/logout' + query, { method: 'POST' });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || `HTTP ${res.status}`);
        return;
      }
      await refresh();
      void fetch('/api/auth-status', { cache: 'no-store' }).then(async response => {
        if (response.ok) useAppStore.getState().setAuthStatus(await response.json() as AuthStatusByProvider);
      }).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setBusy(null); }
  };

  const nativeNeedsAttention = latestStatus?.state === 'needs-attention';
  const subline = !latestStatus ? 'Checking Native credentials...' : nativeAuthText(latestStatus);

  return (
    <div style={{ padding: '8px 10px', border: '1px solid var(--color-border-hairline)', borderRadius: '3px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span className="display-font" style={{ fontSize: '11px', letterSpacing: '1.5px', color: 'var(--color-accent-primary)' }}>
            {profile?.label ?? 'CLAUDE NATIVE (DEFAULT)'}
          </span>
          <span style={{ fontSize: '10px', color: latestStatus?.credentialsPresent ? 'var(--color-accent-primary-dim)' : 'var(--color-warning-dim)', fontFamily: 'var(--font-body)' }}>
            {subline}
          </span>
          {latestStatus?.expiresAt && <span style={{ fontSize: '10px', color: 'var(--color-fg-muted)' }}>Local expiry metadata: {new Date(latestStatus.expiresAt).toLocaleString()}</span>}
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          {latestStatus?.credentialsPresent && (
            <button onClick={logout} disabled={!!busy} className="display-font" style={{ padding: '4px 10px', fontSize: '10px', letterSpacing: '1px', background: 'transparent', border: '1px solid var(--color-border-hairline)', color: 'var(--color-fg-muted)', borderRadius: '3px', cursor: busy ? 'default' : 'pointer' }}>
              {busy === 'logout' ? '...' : 'LOGOUT'}
            </button>
          )}
          {(!latestStatus?.credentialsPresent || nativeNeedsAttention) && (
            <button data-testid={connections && !profile ? 'claude-native-signin' : undefined} onClick={() => { void login.start(); }} disabled={!!busy || login.session?.busy} className="display-font" style={{ padding: '4px 10px', fontSize: '10px', letterSpacing: '1px', background: 'transparent', border: '1px solid var(--color-accent-primary)', color: 'var(--color-accent-primary)', borderRadius: '3px', cursor: busy ? 'default' : 'pointer' }}>
              {login.session?.busy ? 'STARTING...' : connections && !profile ? 'SIGN IN FOR NATIVE' : 'LOGIN'}
            </button>
          )}
        </div>
      </div>
      <NativeLoginControls key={login.session?.flow?.id} login={login} />
      {error && (
        <div style={{ fontSize: '10px', color: 'var(--color-warning-dim)', fontFamily: 'var(--font-body)' }}>
          {error}
        </div>
      )}
    </div>
  );
}

export function ClaudeNativeAccounts({ connections = false }: { connections?: boolean }) {
  const settings = useAppStore(s => s.settings);
  const [edit, setEdit] = useState<{ id?: string; label: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const profiles = settings?.providerAccounts?.claudeNative ?? [];
  const save = async () => {
    if (!edit || saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/auth/claude-native/profiles', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(edit),
      });
      const data = await res.json() as ArcoSettings & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not save Claude Native account.');
      useAppStore.getState().setSettings(data);
      setEdit(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save Claude Native account.');
    } finally { setSaving(false); }
  };
  return <section data-help="claude-native.accounts" aria-label="Claude Native accounts" style={{ display: 'grid', gap: 8, minWidth: 0 }}>
    <ClaudeNativeAuthRow connections={connections} />
    {profiles.map(profile => <div key={profile.id} aria-label={`Claude Native account ${profile.label}`} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <ClaudeNativeAuthRow profile={profile} />
      <button type="button" disabled={saving} onClick={() => { setError(''); setEdit({ id: profile.id, label: profile.label }); }}>RENAME ACCOUNT</button>
    </div>)}
    {edit ? <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 6 }}>
      <label style={{ display: 'grid', gap: 4, minWidth: 0 }}>
        Account name
        <input style={{ width: '100%', minWidth: 0 }} value={edit.label} maxLength={32} disabled={saving}
          onChange={event => setEdit({ ...edit, label: event.target.value })}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save(); } }} />
      </label>
      <button type="button" disabled={saving || !edit.label.trim()} onClick={() => void save()}>SAVE ACCOUNT</button>
      <button type="button" disabled={saving} onClick={() => { setEdit(null); setError(''); }}>CANCEL</button>
    </div> : <button type="button" style={{ justifySelf: 'start' }} disabled={profiles.length >= 8}
      onClick={() => setEdit({ label: '' })}>ADD NATIVE ACCOUNT</button>}
    {error && <span role="alert">{error}</span>}
  </section>;
}
