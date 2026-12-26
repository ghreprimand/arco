import { isHostedApiProvider } from '@arco/shared';
import { ClaudeNativeAccountPicker } from '../ClaudeNativeAccountPicker';
import { useClaudeNativeCatalogFor } from '../../hooks/useClaudeNativeCatalog';
import { selectedClaudeTransport } from '../../utils/claudeAuth';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  CLAUDE_MODELS,
  DEFAULT_CODEX_MODEL,
  GEMINI_MEMBER_CHOICE_NOTE,
  ROLE_PRESETS,
  clusterDirectorProblem,
  isClusterDirector,
  presetForText,
  type ClusterMemberAccessMode,
  type ClusterMemberProvider,
  type ClusterStatePayload,
  type EffortLevel,
  type ModelName,
  type TranscriptWorkerPreview,
} from '@arco/shared';
import { useAppStore } from '../../stores/appStore';
import { useCodexCatalogFor } from '../../hooks/useCodexCatalog';
import { effortsForModel } from '../../utils/format';
import { capDefaultEffort } from '../../utils/effortDefaults';
import { defaultModelForProvider, modelsForProvider, useModelCatalogs } from '../../utils/modelCatalog';
import { MemberSettingsFields } from './MemberSettingsFields';
import { memberProviderAvailable } from '../WorkflowCreator/memberProviders';
import { requestTranscriptWorker } from '../../utils/transcriptWorkerRequest';
import { memberSettingsFrom, memberTuning, type MemberSettings } from './memberSettings';
import { ScratchCloseDialog } from '../ScratchCloseDialog';
import { OpenRouterModelInput } from '../OpenRouterFields';

const menuStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  background: 'var(--color-bg-sunken)',
  color: 'var(--color-accent-primary)',
  border: '1px solid var(--color-border-hairline)',
  borderRadius: '3px',
  padding: '4px 7px',
  outline: 'none',
  cursor: 'pointer',
  fontFamily: 'var(--font-code)',
  fontSize: '11px',
  letterSpacing: '0.5px',
  colorScheme: 'dark',
};

export function ReplaceMemberDialog({
  cluster,
  member,
  onClose,
}: {
  cluster: ClusterStatePayload;
  member: ClusterStatePayload['members'][number];
  onClose: () => void;
}) {
  const job = useAppStore((s) => s.jobs[member.workflowId]);
  const wsSendRaw = useAppStore((s) => s.wsSendRaw);
  const settings = useAppStore((s) => s.settings);
  const authStatus = useAppStore((s) => s.authStatus);
  const isProviderEnabled = useAppStore((s) => s.isProviderEnabled);
  const originalProvider = (job?.config.primaryProvider ?? 'claude') as ClusterMemberProvider;
  const originalModel = String(job?.config.primaryModel ?? '');
  const originalEffort = String(job?.config.primaryEffort ?? 'medium');
  const originalAccount = job?.config.providerAccountRef;
  const [provider, setProvider] = useState<ClusterMemberProvider>(originalProvider);
  const [model, setModel] = useState(originalModel);
  // The replacement is new work: its default effort never starts above HIGH.
  const [effort, setEffort] = useState<EffortLevel>(capDefaultEffort(originalEffort as EffortLevel));
  const [account, setAccount] = useState<string | undefined>(originalAccount);
  const [accessMode, setAccessMode] = useState<ClusterMemberAccessMode>(member.accessMode ?? 'standard');
  const [isolatedClaudeTransport, setIsolatedClaudeTransport] = useState<'native' | 'cli'>(job?.config.claudeTransport === 'cli' ? 'cli' : 'native');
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
  // Name, role, work size, focus and tuning start from the old member; the
  // request carries all of them, so nothing is forced to stay.
  const originalName = job?.config.name ?? '';
  const [name, setName] = useState(originalName);
  const [role, setRole] = useState(member.role ?? '');
  const [memberSettings, setMemberSettings] = useState<MemberSettings>(() => memberSettingsFrom(job?.config, { tier: member.tier, focus: member.focus, keepAutoCompaction: true }));
  // The member's settings can arrive just after the dialog opens. They fill
  // the form then, unless a choice has already been made in it.
  const jobLoaded = !!job;
  const openedLoaded = useRef(jobLoaded);
  const touched = useRef(false);
  useEffect(() => {
    if (!jobLoaded || openedLoaded.current || touched.current) return;
    openedLoaded.current = true;
    setProvider(originalProvider);
    setModel(originalModel);
    setEffort(capDefaultEffort(originalEffort as EffortLevel));
    setAccount(originalAccount);
    setName(originalName);
    setMemberSettings(memberSettingsFrom(job?.config, { tier: member.tier, focus: member.focus, keepAutoCompaction: true }));
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [jobLoaded]);
  const otherDirector = cluster.members.some((m) => m.workflowId !== member.workflowId && isClusterDirector(m.role));
  const [historyMode, setHistoryMode] = useState<'none' | 'recent' | 'full'>('none');
  const [historyTurns, setHistoryTurns] = useState('10');
  const [historyResult, setHistoryResult] = useState<{ key: string; preview: TranscriptWorkerPreview } | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const turnCount = Number(historyTurns);
  const validTurns = Number.isInteger(turnCount) && turnCount >= 1 && turnCount <= 50;
  const historyKey = `${cluster.clusterId}:${member.workflowId}:${historyMode}:${historyMode === 'recent' ? historyTurns : '10'}`;
  const historyPreview = historyResult?.key === historyKey ? historyResult.preview : null;
  useEffect(() => {
    let active = true;
    setHistoryError(''); setHistoryResult(null);
    if (historyMode === 'none') { setHistoryLoading(false); return; }
    if (historyMode === 'recent' && !validTurns) { setHistoryLoading(false); setHistoryError('Choose from 1 to 50 turns.'); return; }
    setHistoryLoading(true);
    void requestTranscriptWorker({ type: 'transcript_worker_preview', workflowId: member.workflowId,
      turns: historyMode === 'recent' ? turnCount : 10, includePartial: false, preface: '',
      replacement: { clusterId: cluster.clusterId, mode: historyMode },
    }).then(result => {
      if (!active) return;
      if (!result.preview) throw new Error('The history preview is unavailable. Choose the history mode again.');
      setHistoryResult({ key: historyKey, preview: result.preview });
    }).catch(error => { if (active) setHistoryError(error instanceof Error ? error.message : String(error)); })
      .finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [historyKey]);
  const [transferTasks, setTransferTasks] = useState(true);
  const [scratchOpen, setScratchOpen] = useState(false);
  const codexAccounts = settings?.providerAccounts?.codex ?? [];
  const codexCatalog = useCodexCatalogFor(account);
  const native = provider === 'claude' && selectedClaudeTransport(
    accessMode === 'isolated' ? isolatedClaudeTransport : originalProvider === 'claude' ? job?.config.claudeTransport : undefined,
    settings?.claude?.transport,
    accessMode !== 'isolated' && originalProvider === 'claude' && job?.config.ultracode === true,
  ) === 'native';
  const claude = useClaudeNativeCatalogFor(native ? account : undefined);
  const catalogs = useModelCatalogs({ codex: codexCatalog, claude });
  const { claude: claudeCatalog, cursor: cursorCatalog } = catalogs;

  const modelOptions = useMemo(
    () => modelsForProvider(provider, catalogs).map(String),
    [provider, catalogs],
  );
  const effortOptions = useMemo(
    () => effortsForModel(provider, model, claudeCatalog, codexCatalog),
    [provider, model, claudeCatalog, codexCatalog],
  );

  useEffect(() => {
    if (effortOptions.length > 0 && !effortOptions.includes(effort)) {
      setEffort(capDefaultEffort(effort, provider, model as ModelName, claudeCatalog, codexCatalog));
    }
  }, [effortOptions, effort]);

  const pickProvider = (next: ClusterMemberProvider) => {
    if (accessMode === 'isolated' && !isolatedProvider(next)) return;
    setProvider(next);
    if (next === originalProvider) {
      setModel(originalModel);
      setEffort(capDefaultEffort(originalEffort as EffortLevel));
      setAccount(next === 'codex' || next === 'claude' ? originalAccount : undefined);
      return;
    }
    const first = next === 'claude'
      ? (claudeCatalog?.models?.[0]?.id ?? CLAUDE_MODELS[0])
      : next === 'codex'
        ? (codexCatalog?.models?.find((m) => !m.hidden)?.id ?? DEFAULT_CODEX_MODEL)
        : next === 'ollama'
            ? (authStatus?.ollama?.installedModels?.[0] ?? '')
            : next === 'llamacpp'
              ? (authStatus?.llamacpp?.installedModels?.[0] ?? '')
            : next === 'antigravity-cli'
              ? (authStatus?.['antigravity-cli']?.installedModels?.[0] ?? '')
            : isHostedApiProvider(next)
              ? String(defaultModelForProvider(next, catalogs))
              : (cursorCatalog?.models?.find((m) => m.isDefault)?.id ?? 'auto');
    setModel(first);
    setEffort('medium');
    setAccount(next === 'codex' ? codexAccounts[0]?.id : undefined);
    // Switching providers keeps the chosen history for the new session.
  };

  const pickAccess = (next: ClusterMemberAccessMode) => {
    setAccessMode(next);
    if (next === 'isolated') {
      if (!isolatedProvider(provider)) pickProvider('claude');
      setHistoryMode('none');
      setTransferTasks(false);
    }
  };

  const directorBlocked = isClusterDirector(role) && otherDirector;
  const sandboxUnavailable = accessMode === 'isolated' && ((provider === 'codex' && !sandbox.codex) || (provider === 'cursor' && !sandbox.cursor) || (provider === 'claude' && isolatedClaudeTransport === 'cli' && !sandbox.claudeCli));
  const ready = !sandboxUnavailable && !!model && !directorBlocked && (historyMode === 'none' || (!!historyPreview && !historyLoading && !historyError));
  const submit = () => {
    if (!wsSendRaw || !ready) return;
    wsSendRaw({
      type: 'cluster_member_replace',
      clusterId: cluster.clusterId,
      workflowId: member.workflowId,
      ...(provider !== originalProvider ? { provider } : {}),
      ...(model !== originalModel ? { model } : {}),
      ...(effort !== originalEffort ? { effort } : {}),
      ...((provider === 'codex' || native) && account !== originalAccount ? { providerAccountRef: account } : {}),
      accessMode,
      ...(accessMode === 'isolated' && provider === 'claude' ? { claudeTransport: isolatedClaudeTransport } : {}),
      ...(name.trim() && name.trim() !== originalName ? { name: name.trim() } : {}),
      role: role.trim(),
      ...memberTuning(memberSettings, provider),
      includeHistory: historyMode !== 'none',
      historyMode,
      ...(historyMode !== 'none' ? { historyTurns: historyMode === 'recent' ? turnCount : 10, historyToken: historyPreview!.token } : {}),
      transferActiveTasks: transferTasks,
    });
    onClose();
  };

  return (<>
    <div onChangeCapture={() => { touched.current = true; }} style={{ border: '1px solid var(--color-accent-primary)', padding: '8px', display: 'flex', flexDirection: 'column', gap: '7px' }}>
      <div
        className="display-font"
        data-help="cluster.member-replace"
        style={{ fontSize: '10px', color: 'var(--color-accent-primary)', letterSpacing: '1px' }}
      >
        REPLACE WITH A NEW WORKER
      </div>
      <div style={{ color: 'var(--color-fg-muted)', fontSize: '10px', lineHeight: 1.4 }}>
        Every choice starts from the current member and can be changed. Tab settings not shown here are copied. The provider session and workflow ID are always new.
      </div>
      <label
        className="display-font"
        data-help="cluster.replace.provider"
        style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px' }}
      >
        PROVIDER
        <select
          className="display-font"
          data-help="cluster.replace.provider"
          value={provider}
          onChange={(e) => pickProvider(e.target.value as ClusterMemberProvider)}
          style={menuStyle}
        >
          {(['claude', 'codex', 'ollama', 'llamacpp', 'cursor', ...(provider === 'antigravity-cli' || memberProviderAvailable('antigravity-cli', authStatus, isProviderEnabled) ? ['antigravity-cli'] : []), ...(provider === 'openrouter' || memberProviderAvailable('openrouter', authStatus, isProviderEnabled) ? ['openrouter'] : []), ...(provider === 'allmodels' || memberProviderAvailable('allmodels', authStatus, isProviderEnabled) ? ['allmodels'] : [])] as ClusterMemberProvider[]).map((p) => (
            <option key={p} value={p} disabled={accessMode === 'isolated' && !isolatedUsable(p)}>{p === 'antigravity-cli' ? 'GEMINI' : p.toUpperCase()}</option>
          ))}
        </select>
      </label>
      {provider === 'antigravity-cli' && <div role="note" style={{ fontSize: '10px', lineHeight: 1.4, color: 'var(--color-fg-muted)' }}>{GEMINI_MEMBER_CHOICE_NOTE}</div>}
      <label
        className="display-font"
        data-help="cluster.replace.model"
        style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px' }}
      >
        MODEL
        {isHostedApiProvider(provider) ? <OpenRouterModelInput provider={provider} value={model} onChange={setModel} /> : <select
          className="display-font"
          data-help="cluster.replace.model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          style={menuStyle}
        >
          {modelOptions.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>}
      </label>
      {effortOptions.length > 0 && (
        <label
          className="display-font"
          data-help="cluster.replace.effort"
          style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px' }}
        >
          EFFORT
          <select
            className="display-font"
            data-help="cluster.replace.effort"
            value={effort}
            onChange={(e) => setEffort(e.target.value as EffortLevel)}
            style={menuStyle}
          >
            {effortOptions.map((id) => <option key={id} value={id}>{id.toUpperCase()}</option>)}
          </select>
        </label>
      )}
      {native && <ClaudeNativeAccountPicker value={account}
        onChange={next => { setAccount(next); setModel('sonnet'); }} />}
      {provider === 'codex' && codexAccounts.length > 0 && (
        <label
          className="display-font"
          data-help="cluster.replace.account"
          style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px' }}
        >
          ACCOUNT
          <select
            className="display-font"
            data-help="cluster.replace.account"
            value={account ?? ''}
            onChange={(e) => setAccount(e.target.value || undefined)}
            style={menuStyle}
          >
            {codexAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
      )}
      <label
        className="display-font"
        data-help="cluster.replace.name"
        style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px' }}
      >
        NAME
        <input
          type="text"
          maxLength={64}
          aria-label="Replacement name"
          data-help="cluster.replace.name"
          data-testid="replace-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          style={{ ...menuStyle, cursor: 'text' }}
        />
      </label>
      <div data-help="cluster.replace.role" style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', fontSize: '10px' }}>
        <span className="display-font">ROLE</span>
        {ROLE_PRESETS.map((p) => {
          const active = presetForText(role)?.key === p.key;
          const blocked = isClusterDirector(p.text) && otherDirector;
          return (
            <button
              key={p.key}
              type="button"
              disabled={blocked}
              data-help="cluster.replace.role"
              data-testid={`replace-role-${p.key}`}
              onClick={() => setRole(active ? '' : p.text)}
              title={blocked ? clusterDirectorProblem(['Director', 'Director'])! : p.text}
              className="display-font"
              style={{
                padding: '3px 7px',
                background: active ? 'var(--color-accent-primary-a10)' : 'transparent',
                border: `1px solid ${active ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
                color: active ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
                cursor: blocked ? 'not-allowed' : 'pointer',
                opacity: blocked ? 0.35 : 1,
                fontSize: '9px',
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
          aria-label="Replacement custom role"
          data-help="cluster.replace.role"
          data-testid="replace-role-custom"
          value={presetForText(role) ? '' : role}
          onChange={(e) => setRole(e.target.value)}
          style={{ ...menuStyle, cursor: 'text', minWidth: '100px' }}
        />
      </div>
      <MemberSettingsFields value={memberSettings} onChange={setMemberSettings} provider={provider} clusterDefault={cluster.autoCompaction ?? null} testId="replace" />
      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
        {(['standard', 'blind', 'isolated'] as ClusterMemberAccessMode[]).map((mode) => (
          <button
            key={mode}
            data-help="cluster.replace.access"
            onClick={() => pickAccess(mode)}
            className="display-font"
            style={{
              padding: '3px 7px',
              background: accessMode === mode ? 'var(--color-accent-primary-a10)' : 'transparent',
              border: `1px solid ${accessMode === mode ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
              color: accessMode === mode ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
              fontSize: '9px',
              letterSpacing: '1px',
              cursor: 'pointer',
            }}
          >
            {mode.toUpperCase()}
          </button>
        ))}
      </div>
      <div style={{ color: 'var(--color-fg-muted)', fontSize: '10px', lineHeight: 1.35 }}>
        {accessMode === 'standard'
          ? 'Normal cluster context and project access.'
          : accessMode === 'blind'
            ? 'Project access remains, but only peer_send / peer_read and no cluster coordination context or task tools. A standard member must perform board transitions from mailed completion reports.'
            : 'Private workspace outside the project. No history or task transfer; CLI providers require a working sandbox.'}
      </div>
      {accessMode === 'isolated' && provider === 'claude' && <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44 }}>Claude transport <select style={{ minHeight: 44 }} value={isolatedClaudeTransport} onChange={e => setIsolatedClaudeTransport(e.target.value as 'native' | 'cli')}><option value="native">Claude Native</option><option value="cli" disabled={!sandbox.claudeCli}>Claude CLI{sandbox.claudeCli ? '' : ' (unavailable)'}</option></select></label>}
      {sandboxUnavailable && <div role="status">{provider === 'codex' && sandbox.codexVersionReason ? sandbox.codexVersionReason.replace('Codex researchers', 'Isolated Codex members') : provider === 'cursor' && sandbox.cursorVersionReason ? sandbox.cursorVersionReason : 'Sandbox checking or unavailable. Check the provider, bubblewrap and socat.'}</div>}
      {accessMode === 'isolated' && !sandbox.codex && provider !== 'codex' && <div role="status">{sandbox.codexVersionReason?.replace('Codex researchers', 'Isolated Codex members') ?? 'Codex sandbox checking or unavailable.'}</div>}
      {accessMode === 'isolated' && provider === 'claude' && sandbox.claudeCli === false && <div role="status">Claude CLI sandbox unavailable. Check Claude CLI, bubblewrap and socat.</div>}
      <label
        className="display-font"
        data-help="cluster.replace.history"
        style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', fontSize: '10px', color: 'var(--color-fg)', opacity: accessMode === 'isolated' ? 0.45 : 1 }}
      >
        HISTORY
        <select aria-label="Replacement history" data-help="cluster.replace.history" value={historyMode}
          disabled={accessMode === 'isolated'} onChange={event => setHistoryMode(event.target.value as typeof historyMode)} style={menuStyle}>
          <option value="none">NO HISTORY</option>
          <option value="recent">RECENT HISTORY</option>
          <option value="full">FULL HISTORY</option>
        </select>
      </label>
      {historyMode === 'recent' && <label className="display-font" data-help="cluster.replace.history" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '10px' }}>
        LAST TURNS
        <input aria-label="Recent history turns" type="number" min={1} max={50} step={1} value={historyTurns}
          onChange={event => setHistoryTurns(event.target.value)} style={{ ...menuStyle, flex: '0 1 72px', width: '72px' }} />
        <span style={{ color: 'var(--color-fg-muted)' }}>1 to 50, within 128 KiB</span>
      </label>}
      {historyMode !== 'none' && <div role="status" style={{ fontSize: '10px', lineHeight: 1.4, overflowWrap: 'anywhere', color: historyError || historyPreview?.truncated || historyPreview?.historyFallback ? 'var(--color-warning)' : 'var(--color-fg-muted)' }}>
        {historyLoading ? 'Checking the saved history...' : historyError || (historyPreview && (
          !historyPreview.selectedTurns && historyPreview.truncated
            ? 'No whole recent turn fits the history limit. No earlier history will be copied.'
            : historyMode === 'full' && !historyPreview.historyFallback
              ? `The full prior transcript and action digest fit within 512 KiB (${historyPreview.bytes} bytes).`
              : historyMode === 'full'
                ? historyPreview.truncated
                  ? `Only the most recent ${historyPreview.selectedTurns} of ${historyPreview.availableTurns} turns fit within 512 KiB. Earlier turns will not be copied.`
                  : `The full history exceeds 512 KiB. All ${historyPreview.selectedTurns} turns fit as text and tool/file receipts; the full action digest will not be copied.`
                : historyPreview.selectedTurns < Math.min(turnCount, historyPreview.availableTurns)
                  ? `Only ${historyPreview.selectedTurns} of the requested ${turnCount} turns fit within 128 KiB. Earlier turns will not be copied (${historyPreview.availableTurns} available).`
                  : `The most recent ${historyPreview.selectedTurns} of ${historyPreview.availableTurns} available turns will be copied (${historyPreview.bytes} bytes).`
        ))}
      </div>}
      <label
        className="display-font"
        data-help="cluster.replace.tasks"
        style={{ fontSize: '10px', color: 'var(--color-fg)', opacity: accessMode === 'isolated' ? 0.45 : 1 }}
      >
        <input
          type="checkbox"
          data-help="cluster.replace.tasks"
          checked={transferTasks}
          disabled={accessMode === 'isolated'}
          onChange={(e) => setTransferTasks(e.target.checked)}
          style={{ accentColor: 'var(--color-accent-primary)' }}
        /> TRANSFER ACTIVE TASK ASSIGNMENTS
      </label>
      {historyMode !== 'none' && !!historyPreview?.seed && (
        <div style={{ color: 'var(--color-warning)', fontSize: '10px' }}>
          This starts one visible seed turn and spends a model call. No provider session is reused.
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
        <button
          type="button"
          onClick={onClose}
          data-help="cluster.replace.cancel"
          className="display-font"
          style={{
            padding: '4px 10px',
            background: 'transparent',
            border: '1px solid var(--color-border-hairline)',
            color: 'var(--color-fg-muted)',
            cursor: 'pointer',
            fontSize: '10px',
            letterSpacing: '1px',
          }}
        >
          CANCEL
        </button>
        <button
          type="button"
          onClick={() => setScratchOpen(true)}
          disabled={!ready}
          data-help="cluster.replace.confirm"
          className="display-font"
          style={{
            padding: '4px 10px',
            background: ready ? 'var(--color-accent-primary)' : 'transparent',
            border: ready ? '1px solid var(--color-accent-primary)' : '1px solid var(--color-border-hairline)',
            color: ready ? 'var(--color-bg)' : 'var(--color-fg-muted)',
            cursor: ready ? 'pointer' : 'not-allowed',
            fontSize: '10px',
            letterSpacing: '1px',
          }}
        >
          REPLACE
        </button>
      </div>
    </div>
    {scratchOpen && <ScratchCloseDialog targets={[{ id: member.workflowId, name: member.displayName }]} onCancel={() => setScratchOpen(false)} onContinue={() => { setScratchOpen(false); submit(); }} />}
    </>
  );
}
