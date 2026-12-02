import { useState } from 'react';
import type { AuthStatus } from '@arco/shared';
import { checkProviderStatus } from '../../utils/providerStatusCheck';

const buttonStyle = { padding: '6px 10px', background: 'var(--color-accent-primary-a10)', border: '1px solid var(--color-accent-primary)', borderRadius: 3, color: 'var(--color-accent-primary)', cursor: 'pointer', fontSize: 10 };

export function GitHubAuthRow({ status, loginPending, onLogin }: { status?: AuthStatus; loginPending: boolean; onLogin: () => void }) {
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const refresh = async () => {
    setChecking(true);
    const result = await checkProviderStatus('github');
    setCheckFailed(!result);
    setChecking(false);
  };
  const connected = status?.loggedIn === true;
  const missing = status?.githubState === 'missing';
  const signedOut = status?.githubState === 'signed-out';
  const message = status?.error || (connected ? status.email || 'authenticated' : status ? 'GitHub CLI status is unknown.' : 'Checking GitHub CLI status...');
  return <div data-testid="github-auth-row" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 14px', border: '1px solid var(--color-border-hairline)', borderRadius: 4, background: connected ? 'var(--color-accent-primary-a05)' : 'var(--color-bg-sunken)' }}>
    <div style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
      <span className="display-font" style={{ fontSize: 12, letterSpacing: 2, color: connected ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)' }}>GITHUB (gh CLI)</span>
      <span style={{ fontSize: 10, color: connected ? 'var(--color-accent-primary-dim)' : 'var(--color-warning-dim)', overflowWrap: 'anywhere' }}>{message}</span>
      <span style={{ fontSize: 10, color: 'var(--color-fg-muted)' }}>Recommended on Windows: install Git for Windows for local repositories and Git Bash, and GitHub CLI (gh) to connect Arco to GitHub.</span>
      {missing && <a href="https://cli.github.com/" target="_blank" rel="noreferrer">Install GitHub CLI</a>}
      {status && !connected && !missing && !signedOut && !/gh auth status/i.test(message) && <span style={{ fontSize: 10, color: 'var(--color-fg-muted)' }}>Run <code>gh auth status</code> in the Arco server environment, then check again.</span>}
      {checkFailed && <span role="alert">Could not check GitHub CLI status. Check the server connection and try again.</span>}
    </div>
    {connected ? <span className="display-font" style={{ fontSize: 10, letterSpacing: 1, color: 'var(--color-accent-primary)', padding: '4px 10px', border: '1px solid var(--color-accent-primary)', borderRadius: 3 }}>LIVE</span> : <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {signedOut && <button type="button" className="display-font" style={buttonStyle} disabled={loginPending} onClick={onLogin}>{loginPending ? 'WAITING...' : 'LOG IN'}</button>}
      <button type="button" className="display-font" style={buttonStyle} disabled={checking} onClick={() => void refresh()}>{checking ? 'CHECKING...' : 'CHECK CONNECTION'}</button>
    </div>}
  </div>;
}
