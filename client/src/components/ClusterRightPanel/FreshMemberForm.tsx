import { isHostedApiProvider } from '@arco/shared';
import { useAppStore } from '../../stores/appStore';
import { ClaudeNativeAccountPicker } from '../ClaudeNativeAccountPicker';
import { selectedClaudeTransport } from '../../utils/claudeAuth';
import { useEffect, useLayoutEffect, useState } from 'react';
import { GEMINI_MEMBER_CHOICE_NOTE, ROLE_PRESETS, presetForText, isClusterDirector, clusterDirectorProblem } from '@arco/shared';
import type { AutoCompactionPolicy, ClusterMemberAccessMode, ClusterMemberProvider, ClusterMemberTuning, WorkflowConfig } from '@arco/shared';
import { CursorModelSelect } from '../CursorModelSelect';
import { OpenRouterModelInput } from '../OpenRouterFields';
import { MemberSettingsFields } from './MemberSettingsFields';
import { useFreshMemberPicker } from './useFreshMemberPicker';
import { memberSettingsFrom, memberTuning, type MemberSettings } from './memberSettings';

export type AddFreshOptions = { provider?: ClusterMemberProvider; model?: string; effort?: string; providerAccountRef?: string; accessMode?: ClusterMemberAccessMode; name?: string; role?: string; webAccess?: boolean; claudeTransport?: 'native' | 'cli' } & ClusterMemberTuning;

// What the form currently asks for. `ready` is false while the choice cannot
// be submitted (no model, provider unavailable, sandbox unavailable, or a
// Director role where another Director is not allowed).
export interface FreshMemberValue { opts: AddFreshOptions; ready: boolean }

// The choices for one new member, shared by + ADD FRESH in the cluster panel
// and by each worker of CREATE WITH FRESH in the tab menu: access, provider,
// model, account, effort, name, role and the member settings. Every value
// starts from the template tab; only values that differ from it are sent,
// except the member settings, which are always sent in full.
export function FreshMemberForm({ templateConfig, clusterDefault, testId, directorBlocked, nameMaxLength = 60, namePlaceholder = 'optional', onChange }: {
  templateConfig: WorkflowConfig | undefined;
  clusterDefault: AutoCompactionPolicy | null;
  testId: string;
  // Director is not offered: the cluster has one, or this request would add several.
  directorBlocked: boolean;
  nameMaxLength?: number;
  namePlaceholder?: string;
  onChange: (value: FreshMemberValue) => void;
}) {
  const [workerName, setWorkerName] = useState('');
  const [workerRole, setWorkerRole] = useState('');
  const [accessMode, setAccessMode] = useState<ClusterMemberAccessMode>('standard');
  const [isolatedClaudeTransport, setIsolatedClaudeTransport] = useState<'native' | 'cli'>('native');
  const [webAccess, setWebAccess] = useState(true);
  const [sandbox, setSandbox] = useState<{ claudeCli?: boolean; codex?: boolean; cursor?: boolean; codexVersionReason?: string; cursorVersionReason?: string }>({});
  // Providers an ISOLATED member can use; Codex and Cursor need a passing sandbox check.
  const isolatedProvider = (p: ClusterMemberProvider) => p === 'claude' || p === 'codex' || p === 'cursor';
  const isolatedUsable = (p: ClusterMemberProvider) => p === 'claude' || (p === 'codex' && !!sandbox.codex) || (p === 'cursor' && !!sandbox.cursor);
  useEffect(() => {
    if (accessMode !== 'isolated') return;
    const controller = new AbortController();
    void fetch('/api/diagnostics/research-sandbox', { signal: controller.signal }).then(r => r.ok ? r.json() : {}).then(setSandbox).catch(() => {});
    return () => controller.abort();
  }, [accessMode]);

  const { provider, model, effort, providerAccountRef, setModel, setEffort, setProviderAccountRef, modelOptions, effortOptions, providerOptions, providerUnavailable, codexAccounts, cursorCatalog, onPickProvider: pickProvider, templateProvider, templateModel, templateEffort, templateAccountRef } = useFreshMemberPicker({ provider: templateConfig?.primaryProvider, model: templateConfig?.primaryModel, effort: templateConfig?.primaryEffort, accountRef: templateConfig?.providerAccountRef });
  // Work size, focus and tuning: the template's tab settings, no tier, focus
  // or own auto-compaction. Sent in full with every request.
  const [memberSettings, setMemberSettings] = useState<MemberSettings>(() => memberSettingsFrom(templateConfig));
  useEffect(() => { setMemberSettings(memberSettingsFrom(templateConfig)); }, [templateProvider, templateModel, templateEffort, templateAccountRef, templateConfig?.outputStyle, templateConfig?.efficiencyToolFilter, templateConfig?.fastMode, JSON.stringify(templateConfig?.openrouterParams ?? {})]); // eslint-disable-line react-hooks/exhaustive-deps
  const onPickProvider = (next: ClusterMemberProvider) => {
    if (accessMode !== 'isolated' || isolatedProvider(next)) pickProvider(next);
  };

  const defaultClaudeTransport = useAppStore(s => s.settings?.claude?.transport);
  const native = provider === 'claude' && selectedClaudeTransport(
    accessMode === 'isolated' ? isolatedClaudeTransport : templateProvider === 'claude' ? templateConfig?.claudeTransport : undefined,
    defaultClaudeTransport,
  ) === 'native';
  const sandboxUnavailable = accessMode === 'isolated' && ((provider === 'codex' && !sandbox.codex) || (provider === 'cursor' && !sandbox.cursor) || (provider === 'claude' && isolatedClaudeTransport === 'cli' && !sandbox.claudeCli));
  // Only forward overrides when they diverge from the template; undefined
  // means "inherit" on the server.
  const opts: AddFreshOptions = { ...memberTuning(memberSettings, provider) };
  if (provider !== templateProvider) opts.provider = provider;
  if (model && model !== String(templateModel)) opts.model = model;
  if (effort && effort !== String(templateEffort)) opts.effort = effort;
  if (native && providerAccountRef) opts.providerAccountRef = providerAccountRef;
  if (provider === 'codex' && providerAccountRef && providerAccountRef !== templateAccountRef) opts.providerAccountRef = providerAccountRef;
  if (accessMode !== 'standard') opts.accessMode = accessMode;
  if (accessMode === 'isolated') { opts.webAccess = webAccess; if (provider === 'claude') opts.claudeTransport = isolatedClaudeTransport; }
  if (workerName.trim()) opts.name = workerName.trim();
  if (workerRole.trim()) opts.role = workerRole.trim();
  const ready = !providerUnavailable && !sandboxUnavailable && !!model && !(isClusterDirector(workerRole) && directorBlocked);
  const key = JSON.stringify([opts, ready]);
  // A layout effect, so the parent holds the new value before the next event:
  // a submit pressed right after a change must send that change.
  useLayoutEffect(() => { onChange({ opts, ready }); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {/* Row 1 — PROVIDER pills + MODEL dropdown + EFFORT pills */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        <span
          data-help="cluster.fresh.access"
          style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '1px' }}
        >
          ACCESS
        </span>
        {(['standard', 'blind', 'isolated'] as ClusterMemberAccessMode[]).map((access) => (
          <button
            key={access}
            data-help="cluster.fresh.access"
            onClick={() => {
              setAccessMode(access);
              if (access === 'isolated' && !isolatedProvider(provider)) onPickProvider('claude');
            }}
            className="display-font"
            title={access === 'standard'
              ? 'Normal cluster context and project access'
              : access === 'blind'
                ? 'Project access, but only mailbox cluster tools and no plan/board/roster context'
                : 'Private scratch workspace outside the project; mailbox tools only'}
            style={{
              padding: '3px 8px',
              background: accessMode === access ? 'var(--color-accent-primary-a10)' : 'transparent',
              border: `1px solid ${accessMode === access ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
              color: accessMode === access ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
              cursor: 'pointer',
              fontSize: '10px',
              letterSpacing: '1px',
            }}
          >
            {access.toUpperCase()}
          </button>
        ))}
      </div>
      {accessMode !== 'standard' && (
        <div style={{ color: 'var(--color-fg-muted)', fontSize: '10px', lineHeight: 1.4 }}>
          {accessMode === 'blind'
            ? 'BLIND hides cluster plan, board, roster, role/focus, coordination doctrine, and task tools. The project cwd remains available; board transitions must be handed back by peer mail.'
            : 'ISOLATED uses a private workspace and mailbox-only cluster access. Claude CLI, Codex and Cursor require a working sandbox.'}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        <span style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '1px' }}>PROVIDER</span>
        {providerOptions.map((p) => (
          <button
            key={p}
            disabled={accessMode === 'isolated' && !isolatedUsable(p)}
            data-help="cluster.fresh.provider"
            onClick={() => onPickProvider(p)}
            className="display-font"
            style={{
              padding: '3px 8px',
              background: provider === p ? 'var(--color-accent-primary-a10)' : 'transparent',
              border: `1px solid ${provider === p ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
              color: provider === p ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
              cursor: accessMode === 'isolated' && !isolatedUsable(p) ? 'not-allowed' : 'pointer',
              opacity: accessMode === 'isolated' && !isolatedUsable(p) ? 0.35 : 1,
              fontSize: '10px',
              letterSpacing: '1px',
            }}
          >
            {p === 'llamacpp' ? 'LLAMA' : p === 'antigravity-cli' ? 'GEMINI' : p.toUpperCase()}
          </button>
        ))}
      </div>
      {provider === 'antigravity-cli' && <div role="note" style={{ color: 'var(--color-fg-muted)', fontSize: '10px', lineHeight: 1.4 }}>{GEMINI_MEMBER_CHOICE_NOTE}</div>}
      {accessMode === 'isolated' && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {provider === 'claude' && <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44 }}>Claude transport <select style={{ minHeight: 44 }} value={isolatedClaudeTransport} onChange={e => setIsolatedClaudeTransport(e.target.value as 'native' | 'cli')}><option value="native">Claude Native</option><option value="cli" disabled={!sandbox.claudeCli}>Claude CLI{sandbox.claudeCli ? '' : ' (unavailable)'}</option></select></label>}
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44 }}><input style={{ width: 22, height: 22 }} type="checkbox" checked={webAccess} onChange={e => setWebAccess(e.target.checked)} /> Web access</label>
      </div>}
      {sandboxUnavailable && <div role="status">{provider === 'codex' && sandbox.codexVersionReason ? sandbox.codexVersionReason.replace('Codex researchers', 'Isolated Codex members') : provider === 'cursor' && sandbox.cursorVersionReason ? sandbox.cursorVersionReason : 'Sandbox checking or unavailable. Check the provider, bubblewrap and socat.'}</div>}
      {accessMode === 'isolated' && !sandbox.codex && provider !== 'codex' && <div role="status">{sandbox.codexVersionReason?.replace('Codex researchers', 'Isolated Codex members') ?? 'Codex sandbox checking or unavailable.'}</div>}
      {accessMode === 'isolated' && provider === 'claude' && sandbox.claudeCli === false && <div role="status">Claude CLI sandbox unavailable. Check Claude CLI, bubblewrap and socat.</div>}
      <div data-help="cluster.fresh.model" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        <span style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '1px' }}>MODEL</span>
        {provider === 'cursor' && cursorCatalog?.models?.length ? (
          // Cursor: family × effort × flags (effort baked into the id, so
          // the EFFORT pills below read "baked into model" for cursor).
          <CursorModelSelect
            value={model}
            onChange={(id) => setModel(id)}
            selectStyle={{
              background: 'var(--color-bg)',
              color: 'var(--color-fg)',
              border: '1px solid var(--color-border-hairline)',
              padding: '3px 6px',
              fontSize: '10px',
              fontFamily: 'var(--font-code)',
              cursor: 'pointer',
            }}
          />
        ) : isHostedApiProvider(provider) ? (
          <OpenRouterModelInput provider={provider} value={model} onChange={setModel} />
        ) : (
          <select
            data-help="cluster.fresh.model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="display-font"
            style={{
              flex: 1,
              minWidth: '120px',
              background: 'var(--color-bg)',
              color: 'var(--color-fg)',
              border: '1px solid var(--color-border-hairline)',
              padding: '3px 6px',
              fontSize: '10px',
              fontFamily: 'var(--font-code)',
            }}
          >
            {modelOptions.length === 0 && <option value="">(no models)</option>}
            {modelOptions.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        )}
      </div>
      {native && <ClaudeNativeAccountPicker value={providerAccountRef} onChange={setProviderAccountRef} />}
      {provider === 'codex' && codexAccounts.length > 0 && (
        <div data-help="cluster.fresh.account" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '1px' }}>ACCOUNT</span>
          {codexAccounts.map((acct) => {
            const short = (acct.shortLabel || acct.label || acct.id).slice(0, 4).toUpperCase();
            return (
              <button
                key={acct.id}
                onClick={() => setProviderAccountRef(acct.id)}
                className="display-font"
                style={{
                  padding: '3px 8px',
                  background: providerAccountRef === acct.id ? 'var(--color-accent-primary-a10)' : 'transparent',
                  border: `1px solid ${providerAccountRef === acct.id ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
                  color: providerAccountRef === acct.id ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
                  cursor: 'pointer',
                  fontSize: '10px',
                  letterSpacing: '1px',
                }}
              >
                {acct.label.toUpperCase()} [{short}]
              </button>
            );
          })}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        <span style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '1px' }}>EFFORT</span>
        {effortOptions.length === 0 && (
          <span className="display-font" style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '0.5px' }}>
            {provider === 'cursor' ? 'BAKED INTO MODEL' : 'LOCAL MODEL'}
          </span>
        )}
        {effortOptions.map((e) => (
          <button
            key={e}
            data-help="cluster.fresh.effort"
            onClick={() => setEffort(e)}
            className="display-font"
            style={{
              padding: '3px 8px',
              background: effort === e ? 'var(--color-accent-primary-a10)' : 'transparent',
              border: `1px solid ${effort === e ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
              color: effort === e ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
              cursor: 'pointer',
              fontSize: '10px',
              letterSpacing: '1px',
            }}
          >
            {e.toUpperCase()}
          </button>
        ))}
      </div>
      {/* Optional identity — NAME and ROLE, applied at creation */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        <span data-help="cluster.fresh.name" style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '1px' }}>NAME</span>
        <input
          type="text"
          maxLength={nameMaxLength}
          placeholder={namePlaceholder}
          aria-label="New worker name"
          data-help="cluster.fresh.name"
          data-testid={`${testId}-name`}
          value={workerName}
          onChange={(e) => setWorkerName(e.target.value)}
          style={{ flex: 1, minWidth: '120px', background: 'var(--color-bg)', color: 'var(--color-fg)', border: '1px solid var(--color-border-hairline)', padding: '4px 6px', fontSize: '11px', fontFamily: 'var(--font-code)' }}
        />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        <span data-help="cluster.fresh.role" style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '1px' }}>ROLE</span>
        {ROLE_PRESETS.map((p) => {
          const active = presetForText(workerRole)?.key === p.key;
          const blocked = isClusterDirector(p.text) && directorBlocked;
          return (
            <button
              key={p.key}
              disabled={blocked}
              data-help="cluster.fresh.role"
              data-testid={`${testId}-role-${p.key}`}
              onClick={() => setWorkerRole(active ? '' : p.text)}
              title={blocked ? clusterDirectorProblem(['Director', 'Director'])! : p.text}
              className="display-font"
              style={{
                padding: '3px 8px',
                background: active ? 'var(--color-accent-primary-a10)' : 'transparent',
                border: `1px solid ${active ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
                color: active ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
                cursor: blocked ? 'not-allowed' : 'pointer',
                opacity: blocked ? 0.35 : 1,
                fontSize: '10px',
                letterSpacing: '1px',
              }}
            >
              {p.label}
            </button>
          );
        })}
        <input
          type="text"
          maxLength={120}
          placeholder="or custom role"
          aria-label="New worker custom role"
          data-help="cluster.fresh.role"
          data-testid={`${testId}-role-custom`}
          value={presetForText(workerRole) ? '' : workerRole}
          onChange={(e) => setWorkerRole(e.target.value)}
          style={{ flex: 1, minWidth: '120px', background: 'var(--color-bg)', color: 'var(--color-fg)', border: '1px solid var(--color-border-hairline)', padding: '4px 6px', fontSize: '11px', fontFamily: 'var(--font-code)' }}
        />
      </div>
      <MemberSettingsFields value={memberSettings} onChange={setMemberSettings} provider={provider} clusterDefault={clusterDefault} testId={testId} />
    </>
  );
}
