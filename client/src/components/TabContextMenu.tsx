// docs/PROTOCOL_CLUSTER.md + 2.5 - right-click affordance for cluster
// creation / membership.
//
// Three modes, picked at the top of the modal:
//
//   CREATE WITH EXISTING — original behavior. Multi-pick other Native Claude
//     tabs in the same cwd as the anchor; submit dispatches cluster_create
//     with [anchor, ...selected].
//   ADD TO EXISTING — when at least one cluster shares the anchor's cwd,
//     pick which cluster to join. Submit dispatches cluster_member_add. Only
//     available when the anchor isn't already in a cluster.
//   CREATE WITH FRESH — the default. Pick N (1–4) new workers, each with its
//     own + ADD FRESH choices (FreshMemberForm), and an optional cluster name.
//     Submit dispatches cluster_create_with_fresh_workers with one `members`
//     entry per worker; the server creates N new workflows from the anchor's
//     cwd and settings, applies each entry, then creates the cluster.
//
// The Native-only fence (every member must be Native Claude) is enforced
// server-side in all three paths; the UI scopes candidates so the operator
// doesn't hit the error in the most common cases.

import { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../stores/appStore';
import { clusterDisplayName } from './TabBar';
import { isClusterDirector, isClusterMemberProvider } from '@arco/shared';
import type { ClusterFreshMemberSpec } from '@arco/shared';
import { FreshMemberForm, type FreshMemberValue } from './ClusterRightPanel/FreshMemberForm';

type Mode = 'create-existing' | 'add-existing' | 'create-fresh';

export const CLUSTER_PROVIDER_REFUSAL = 'This menu adds Claude, Codex, Ollama and llama.cpp tabs to a cluster. This tab uses another provider, which cannot receive the cluster peer tools.';
export const CURSOR_TAB_REFUSAL = 'An open Cursor tab cannot join a cluster because its session started without cluster tools. Use CREATE WITH FRESH from another tab or + ADD FRESH in a cluster to create a Cursor member.';
export const LMSTUDIO_TAB_REFUSAL = 'LM Studio tabs cannot join clusters. Cluster membership is supported for Claude, Codex, Ollama, llama.cpp and new Cursor workers.';
const PENDING_TOOLS_NOTICE = 'This tab is working. It gets its cluster tools when the current turn ends.';

interface Props {
  // The tab the operator right-clicked.
  anchorJobId: string;
  // Screen-coords for the modal anchor; not used yet (modal centers) but
  // reserved so we can switch to a popover later.
  position?: { x: number; y: number };
  onClose: () => void;
  onCreateCluster: (cwd: string, memberWorkflowIds: string[]) => void;
  onAddClusterMember: (clusterId: string, workflowId: string) => void;
  onCreateClusterWithFreshWorkers: (
    sourceWorkflowId: string,
    additionalCount: number,
    opts?: { name?: string; members?: ClusterFreshMemberSpec[] },
  ) => void;
}

export function TabContextMenu({
  anchorJobId,
  onClose,
  onCreateCluster,
  onAddClusterMember,
  onCreateClusterWithFreshWorkers,
}: Props) {
  const jobs = useAppStore((s) => s.jobs);
  const settings = useAppStore((s) => s.settings);
  const clusters = useAppStore((s) => s.clusters);

  const anchor = jobs[anchorJobId];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const effectiveClaudeTransport = useMemo(
    () => (job: typeof anchor): 'cli' | 'native' => {
      const tab = job.config.claudeTransport;
      if (tab === 'native' || tab === 'cli') return tab;
      return settings?.claude?.transport === 'native' ? 'native' : 'cli';
    },
    [settings],
  );

  // The server's member list (CLUSTER_MEMBER_PROVIDERS) less Cursor: an open
  // Cursor tab's ACP session was opened without the loopback peer-tools MCP
  // (mcpServers is fixed when the session starts), so it would join as a mute
  // member. Cursor members are added fresh, like ADD EXISTING in the cluster
  // panel (AddWorkerSection) already does.
  const isClusterProvider = (provider: string): boolean => isClusterMemberProvider(provider) && provider !== 'cursor';

  // Candidate same-cwd tabs whose providers can receive cluster peer tools.
  const existingCandidates = useMemo(() => {
    if (!anchor) return [];
    const cwd = anchor.config.workingDirectory;
    return Object.values(jobs).filter((j) => {
      if (j.id === anchor.id) return false;
      if (j.config.workingDirectory !== cwd) return false;
      const provider = j.config.primaryProvider ?? 'claude';
      if (!isClusterProvider(provider)) return false;
      void effectiveClaudeTransport; // both transports accepted; fence loose
      return true;
    });
  }, [jobs, anchor, effectiveClaudeTransport]);

  // Same-cwd clusters that don't already include the anchor (mode: add-existing).
  const addCandidates = useMemo(() => {
    if (!anchor) return [];
    const cwd = anchor.config.workingDirectory;
    return Object.values(clusters).filter((c) => {
      if (c.cwd !== cwd) return false;
      if (c.members.some((m) => m.workflowId === anchor.id)) return false;
      return true;
    });
  }, [clusters, anchor]);

  // The menu opens on CREATE WITH FRESH with one fresh worker; the other modes
  // stay one click away.
  const [mode, setMode] = useState<Mode>('create-fresh');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pickedClusterId, setPickedClusterId] = useState<string>(addCandidates[0]?.clusterId ?? '');
  const [freshCount, setFreshCount] = useState<number>(1);
  const [freshName, setFreshName] = useState<string>('');
  // One value per worker card; cards past freshCount are ignored.
  const [freshValues, setFreshValues] = useState<FreshMemberValue[]>([]);
  const freshShown = freshValues.slice(0, freshCount);
  const directorAt = freshShown.findIndex((v) => isClusterDirector(v?.opts.role));

  if (!anchor) {
    onClose();
    return null;
  }

  // Anchor is eligible to seed/join a cluster if Arco can inject peer
  // tools into its provider.
  const anchorIsNative =
    isClusterProvider(anchor.config.primaryProvider ?? 'claude');

  const anchorInCluster = Object.values(clusters).some((c) =>
    c.members.some((m) => m.workflowId === anchor.id),
  );

  const joiningIds = mode === 'create-existing' ? [anchor.id, ...selected] : [anchor.id];
  const workingTabs = anchorIsNative ? joiningIds.map(id => jobs[id]).filter(job => job?.busy) : [];

  const submit = () => {
    if (!anchorIsNative) return;
    if (mode === 'create-existing') {
      if (selected.size === 0) return;
      onCreateCluster(anchor.config.workingDirectory, [anchor.id, ...selected]);
      onClose();
      return;
    }
    if (mode === 'add-existing') {
      if (!pickedClusterId) return;
      onAddClusterMember(pickedClusterId, anchor.id);
      onClose();
      return;
    }
    // create-fresh — one entry per worker card. Fields a card leaves at the
    // anchor's value are not sent, so the server keeps the anchor's.
    if (freshSubmitBlocked) return;
    const name = freshName.trim();
    onCreateClusterWithFreshWorkers(anchor.id, freshCount, { ...(name ? { name } : {}), members: freshShown.map((v) => v.opts) });
    onClose();
  };

  // Every card must be ready (a model, an available provider and sandbox) and
  // at most one card may be the Director. The server checks the same.
  const freshSubmitBlocked = mode === 'create-fresh'
    && (freshShown.length < freshCount || freshShown.some((v) => !v?.ready) || freshShown.filter((v) => isClusterDirector(v?.opts.role)).length > 1);

  const submitDisabled =
    !anchorIsNative
    || (mode === 'create-existing' && selected.size === 0)
    || (mode === 'add-existing' && !pickedClusterId)
    || (mode === 'add-existing' && anchorInCluster)
    || freshSubmitBlocked;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.45)',
        zIndex: 9000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        data-help="tabbar.context-menu"
        role="dialog"
        aria-modal="true"
        aria-label="Cluster actions"
        onClick={(e) => e.stopPropagation()}
        className="display-font"
        style={{
          // Elevated (not panel) so floating menus share one frosted opacity
          // level with the reader modals — the slider moves them together.
          background: 'var(--color-bg-elevated)',
          border: '1px solid var(--color-border-hairline)',
          padding: '20px 24px',
          width: 'min(640px, calc(100vw / var(--ui-scale, 1) - 24px))',
          minWidth: 0,
          maxHeight: 'calc(100dvh / var(--ui-scale, 1) - 24px)',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          color: 'var(--color-fg)',
          fontSize: '12px',
        }}
      >
        <div style={{ minHeight: 0, overflowY: 'auto', overflowX: 'hidden', overflowWrap: 'anywhere' }}>
        <div style={{ fontSize: '11px', letterSpacing: '1px', color: 'var(--color-accent-primary)', marginBottom: '12px' }}>
          CLUSTER ACTIONS
        </div>
        <div style={{ fontSize: '11px', color: 'var(--color-fg-muted)', marginBottom: '12px' }}>
          Anchor: <span style={{ color: 'var(--color-fg)' }}>{anchor.config.name.toUpperCase()}</span>
          <span style={{ marginLeft: '8px', opacity: 0.6 }}>{anchor.config.workingDirectory}</span>
        </div>

        {/* Mode picker */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '14px' }}>
          <ModeChip active={mode === 'create-existing'} onClick={() => setMode('create-existing')}>
            CREATE WITH EXISTING
          </ModeChip>
          <ModeChip
            active={mode === 'add-existing'}
            onClick={() => setMode('add-existing')}
            disabled={addCandidates.length === 0 || anchorInCluster}
          >
            ADD TO EXISTING
          </ModeChip>
          <ModeChip active={mode === 'create-fresh'} onClick={() => setMode('create-fresh')}>
            CREATE WITH FRESH
          </ModeChip>
        </div>

        <div id="cluster-pending-tools" role="status" aria-live="polite" style={{ color: 'var(--color-warning)', overflowWrap: 'anywhere' }}>
          {workingTabs.map(job => <p key={job.id} style={{ margin: '0 0 12px' }}><strong>{job.config.name}: </strong><span>{PENDING_TOOLS_NOTICE}</span></p>)}
        </div>
        {!anchorIsNative ? (
          <div style={{ color: 'var(--color-warning)', padding: '12px 0' }}>
            {(anchor.config.primaryProvider ?? 'claude') === 'cursor' ? CURSOR_TAB_REFUSAL : anchor.config.primaryProvider === 'lmstudio' ? LMSTUDIO_TAB_REFUSAL : CLUSTER_PROVIDER_REFUSAL}
          </div>
        ) : mode === 'create-existing' ? (
          existingCandidates.length === 0 ? (
            <div style={{ color: 'var(--color-fg-muted)', padding: '12px 0' }}>
              No other Claude, Codex, Ollama or llama.cpp tabs in this cwd. Open a second compatible tab in <span style={{ color: 'var(--color-fg)' }}>{anchor.config.workingDirectory}</span> first, or switch to CREATE WITH FRESH.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '320px', overflowY: 'auto' }}>
              {existingCandidates.map((j) => {
                const checked = selected.has(j.id);
                return (
                  <label
                    key={j.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 8px',
                      border: '1px solid var(--color-border-hairline)',
                      cursor: 'pointer',
                      background: checked ? 'var(--color-accent-primary-a06)' : 'transparent',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = new Set(selected);
                        if (checked) next.delete(j.id);
                        else next.add(j.id);
                        setSelected(next);
                      }}
                    />
                    <span style={{ color: 'var(--color-fg)' }}>{j.config.name.toUpperCase()}</span>
                    <span style={{ marginLeft: 'auto', fontSize: '10px', color: 'var(--color-fg-muted)' }}>{j.id.slice(0, 8)}</span>
                  </label>
                );
              })}
            </div>
          )
        ) : mode === 'add-existing' ? (
          anchorInCluster ? (
            <div style={{ color: 'var(--color-warning)', padding: '12px 0' }}>
              This tab is already a member of a cluster. Detach it first via the cluster's Members tab.
            </div>
          ) : addCandidates.length === 0 ? (
            <div style={{ color: 'var(--color-fg-muted)', padding: '12px 0' }}>
              No clusters in this cwd. Create one via CREATE WITH EXISTING or CREATE WITH FRESH.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '320px', overflowY: 'auto' }}>
              {addCandidates.map((c) => {
                const picked = pickedClusterId === c.clusterId;
                return (
                  <label
                    key={c.clusterId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 8px',
                      border: '1px solid var(--color-border-hairline)',
                      cursor: 'pointer',
                      background: picked ? 'var(--color-accent-primary-a06)' : 'transparent',
                    }}
                  >
                    <input
                      type="radio"
                      name="cluster-pick"
                      checked={picked}
                      onChange={() => setPickedClusterId(c.clusterId)}
                    />
                    <span style={{ color: 'var(--color-fg)' }}>{clusterDisplayName(c).toUpperCase()}</span>
                    <span style={{ marginLeft: 'auto', fontSize: '10px', color: 'var(--color-fg-muted)' }}>
                      {c.members.length} MEMBERS
                    </span>
                  </label>
                );
              })}
            </div>
          )
        ) : (
          // create-fresh
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '11px', color: 'var(--color-fg-muted)', flexWrap: 'wrap' }}>
              <span data-help="cluster.fresh.cluster-name">CLUSTER NAME</span>
              <input
                value={freshName}
                onChange={(e) => setFreshName(e.target.value)}
                placeholder={`(default: ${anchor.config.workingDirectory.split(/[/\\]/).filter(Boolean).pop() ?? ''} · <id>)`}
                maxLength={64}
                aria-label="Cluster name"
                data-help="cluster.fresh.cluster-name"
                style={{
                  flex: 1,
                  minWidth: '140px',
                  background: 'var(--color-bg-sunken)',
                  border: '1px solid var(--color-border-hairline)',
                  color: 'var(--color-fg)',
                  padding: '6px 10px',
                  fontSize: '12px',
                }}
              />
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '11px', color: 'var(--color-fg-muted)', flexWrap: 'wrap' }}>
              <span data-help="cluster.fresh.count">FRESH WORKERS</span>
              <div role="group" aria-label="Fresh workers" style={{ display: 'flex', gap: '6px' }}>
                {[1, 2, 3, 4].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={freshCount === n}
                    data-help="cluster.fresh.count"
                    onClick={() => setFreshCount(n)}
                    className="display-font"
                    style={{
                      padding: '4px 10px',
                      background: freshCount === n ? 'var(--color-accent-primary-a10)' : 'transparent',
                      border: `1px solid ${freshCount === n ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
                      color: freshCount === n ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
                      cursor: 'pointer',
                      fontSize: '11px',
                    }}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <span style={{ marginLeft: 'auto', color: 'var(--color-fg-muted)', fontSize: '10px' }}>
                {`${freshCount + 1} members total (1 anchor + ${freshCount} fresh)`}
              </span>
            </div>
            <div data-testid="create-fresh-anchor" style={{ padding: '6px 8px', border: '1px dashed var(--color-border-hairline)', fontSize: '11px', color: 'var(--color-fg-muted)' }}>
              ANCHOR <span style={{ color: 'var(--color-fg)' }}>{anchor.config.name.toUpperCase()}</span> joins as it is and keeps its conversation.
            </div>
            {Array.from({ length: freshCount }, (_, i) => (
              <section
                key={i}
                aria-label={`Fresh worker ${i + 1}`}
                data-testid={`create-fresh-worker-${i + 1}`}
                style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px', border: '1px solid var(--color-border-hairline)', fontSize: '11px' }}
              >
                <div className="display-font" style={{ fontSize: '10px', letterSpacing: '1px', color: 'var(--color-accent-primary)' }}>
                  FRESH WORKER {i + 1}
                </div>
                <FreshMemberForm
                  templateConfig={anchor.config}
                  clusterDefault={null}
                  testId={`create-fresh-${i + 1}`}
                  directorBlocked={directorAt >= 0 && directorAt !== i}
                  nameMaxLength={64}
                  namePlaceholder={`default: ${(anchor.config.name || 'Worker')} #${i + 2}`}
                  onChange={(value) => setFreshValues((prev) => { const next = [...prev]; next[i] = value; return next; })}
                />
              </section>
            ))}
            <div style={{ fontSize: '10px', color: 'var(--color-fg-muted)' }}>
              Each fresh worker starts from the anchor's folder and settings.
              Change any worker's choices above; the cluster name is separate
              from the worker names.
            </div>
          </div>
        )}

        </div>
        <div style={{ display: 'flex', flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
          <button
            onClick={onClose}
            className="display-font"
            style={{
              padding: '6px 14px',
              background: 'transparent',
              border: '1px solid var(--color-border-hairline)',
              color: 'var(--color-fg-muted)',
              cursor: 'pointer',
              fontSize: '11px',
              letterSpacing: '1px',
            }}
          >
            CANCEL
          </button>
          <button
            onClick={submit}
            aria-describedby={workingTabs.length ? "cluster-pending-tools" : undefined}
            disabled={submitDisabled}
            className="display-font"
            style={{
              padding: '6px 14px',
              background: submitDisabled ? 'transparent' : 'var(--color-accent-primary)',
              border: '1px solid var(--color-accent-primary)',
              color: submitDisabled ? 'var(--color-fg-muted)' : 'var(--color-bg)',
              cursor: submitDisabled ? 'not-allowed' : 'pointer',
              fontSize: '11px',
              letterSpacing: '1px',
            }}
          >
            {mode === 'create-existing' && `CREATE CLUSTER (${selected.size + 1})`}
            {mode === 'add-existing' && 'ADD TO CLUSTER'}
            {mode === 'create-fresh' && `CREATE + ${freshCount} FRESH`}
          </button>
        </div>
      </div>
    </div>
  );
}

function ModeChip({
  active,
  onClick,
  disabled,
  children,
}: {
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="display-font"
      style={{
        padding: '6px 12px',
        background: active ? 'var(--color-accent-primary-a10)' : 'transparent',
        border: `1px solid ${active ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
        borderRadius: '3px',
        color: active ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.4 : 1,
        fontSize: '10px',
        letterSpacing: '1px',
      }}
    >
      {children}
    </button>
  );
}
