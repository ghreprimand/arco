import { DEFAULT_CLAUDE_NATIVE_ACCOUNT } from '@arco/shared';
import type { CSSProperties } from 'react';
import { useAppStore } from '../stores/appStore';
import { nativeAccountStatus } from '../utils/claudeAuth';

export function ClaudeNativeAccountPicker({ value, onChange, disabled, style, labelStyle }: {
  value?: string;
  onChange?: (accountRef: string) => void;
  disabled?: boolean;
  style?: CSSProperties;
  labelStyle?: CSSProperties;
}) {
  const settings = useAppStore(s => s.settings);
  const auth = useAppStore(s => s.authStatus?.claude);
  const profiles = settings?.providerAccounts?.claudeNative ?? [];
  const selected = value ?? DEFAULT_CLAUDE_NATIVE_ACCOUNT;
  const legacy = settings?.providerAccounts?.claude?.find(profile => profile.id === selected);
  const missing = selected !== DEFAULT_CLAUDE_NATIVE_ACCOUNT && (!profiles.some(p => p.id === selected) || !!legacy);
  const accounts = [{ id: DEFAULT_CLAUDE_NATIVE_ACCOUNT, label: 'Default' }, ...profiles.filter(profile =>
    !settings?.providerAccounts?.claude?.some(old => old.id === profile.id))];
  return <label data-help="claude-native.account-picker" style={{ display: 'grid', gap: 4, minWidth: 0 }}>
    <span className="display-font" style={{ color: 'var(--color-fg-muted)', fontFamily: 'var(--font-display)', ...labelStyle }}>CLAUDE NATIVE ACCOUNT</span>
    <select value={selected} disabled={disabled || !onChange} onChange={e => onChange?.(e.target.value)}
      style={{ width: '100%', minWidth: 0, color: 'var(--color-fg)', background: 'var(--color-bg-input)', border: '1px solid var(--color-border-hairline)', fontFamily: 'var(--font-body)', fontSize: '11px', ...style }}>
      {missing && <option value={selected} disabled>{legacy ? `${legacy.label} (old label)` : 'Unavailable account'}</option>}
      {accounts.map(({ id, label }) => {
        const status = nativeAccountStatus(auth, id);
        return <option key={id} value={id}>{label}{status?.state === 'missing' ? ' (signed out)' : status?.state === 'needs-attention' ? ' (sign-in needed)' : ''}</option>;
      })}
    </select>
  </label>;
}
