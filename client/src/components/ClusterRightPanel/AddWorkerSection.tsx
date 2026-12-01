import { useMemo, useState } from 'react';
import { useAppStore } from '../../stores/appStore';
import { isClusterDirector } from '@arco/shared';
import type { ClusterStatePayload } from '@arco/shared';
import { FreshMemberForm, type AddFreshOptions, type FreshMemberValue } from './FreshMemberForm';

export type { AddFreshOptions } from './FreshMemberForm';

// Phase 2.5.1 — in-cluster add-worker affordance. Lives above the member
// list in the Members sub-tab. Two modes:
//   FRESH — spawn N (1–4) new workflows inheriting the cluster's template
//   EXISTING — pick a same-cwd standalone Native tab to join
// Native fence enforced server-side. The picker is collapsed by default;
// clicking either mode button expands it inline.
export function AddWorkerSection({
  cluster,
  onAddFresh,
  onAddExisting,
}: {
  cluster: ClusterStatePayload;
  // optional `opts` triple overrides provider/model/effort on
  // freshly spawned cluster members. Undefined fields → inherit-from-template.
  onAddFresh?: (
    clusterId: string,
    count: number,
    opts?: AddFreshOptions,
  ) => void;
  onAddExisting?: (clusterId: string, workflowId: string) => void;
}) {
  const jobs = useAppStore((s) => s.jobs);
  const clusters = useAppStore((s) => s.clusters);
  const settings = useAppStore((s) => s.settings);
  const [mode, setMode] = useState<'idle' | 'fresh' | 'existing'>('idle');
  const [count, setCount] = useState(1);
  const hasDirector = cluster.members.some((m) => isClusterDirector(m.role));
  const templateConfig = jobs[cluster.members[0]?.workflowId ?? '']?.config;
  const [fresh, setFresh] = useState<FreshMemberValue>({ opts: {}, ready: false });
  const submitDisabled = !fresh.ready || (isClusterDirector(fresh.opts.role) && (hasDirector || count > 1));

  const memberIds = useMemo(() => new Set(cluster.members.map((m) => m.workflowId)), [cluster.members]);

  // Same-cwd standalone tabs whose providers can receive cluster peer tools.
  const candidates = useMemo(() => {
    const allClusterMembers = new Set<string>();
    for (const c of Object.values(clusters)) {
      for (const m of c.members) allClusterMembers.add(m.workflowId);
    }
    return Object.values(jobs).filter((j) => {
      if (j.config.workingDirectory !== cluster.cwd) return false;
      const provider = j.config.primaryProvider ?? 'claude';
      // Cursor is fresh-only for cluster membership (Phase 6). A standalone
      // Cursor tab's ACP session was opened WITHOUT the loopback peer-tools MCP
      // (mcpServers is fixed at session/new), so joining it here would produce a
      // member that can't peer_send/peer_read until its worker respawns — a mute
      // member, which we don't ship. Fresh Cursor members (spawned already
      // inside the cluster) get the MCP at bootstrap and work immediately.
      if (provider !== 'claude' && provider !== 'codex' && provider !== 'ollama' && provider !== 'llamacpp') return false;
      if (memberIds.has(j.id)) return false;
      if (allClusterMembers.has(j.id)) return false;
      // Both Claude transports + both Codex transports accepted; local
      // providers use Arco's in-process tool runtime.
      void settings;
      return true;
    });
  }, [jobs, clusters, cluster.cwd, memberIds, settings]);

  return (
    <div
      style={{
        padding: '8px',
        border: '1px solid var(--color-border-hairline)',
        background: 'var(--color-bg)',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      }}
    >
      <div style={{ display: 'flex', gap: '6px' }}>
        {onAddFresh && (
          <button
            onClick={() => setMode(mode === 'fresh' ? 'idle' : 'fresh')}
            data-help="cluster.add-fresh"
            className="display-font"
            style={{
              flex: 1,
              padding: '6px 8px',
              background: mode === 'fresh' ? 'var(--color-accent-primary-a06)' : 'transparent',
              border: '1px solid ' + (mode === 'fresh' ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'),
              color: mode === 'fresh' ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
              cursor: 'pointer',
              fontSize: '10px',
              letterSpacing: '1px',
            }}
          >
            + ADD FRESH
          </button>
        )}
        {onAddExisting && (
          <button
            onClick={() => setMode(mode === 'existing' ? 'idle' : 'existing')}
            disabled={candidates.length === 0}
            data-help="cluster.add-existing"
            className="display-font"
            style={{
              flex: 1,
              padding: '6px 8px',
              background: mode === 'existing' ? 'var(--color-accent-primary-a06)' : 'transparent',
              border: '1px solid ' + (mode === 'existing' ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'),
              color: candidates.length === 0
                ? 'var(--color-fg-subtle, var(--color-fg-muted))'
                : mode === 'existing' ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
              cursor: candidates.length === 0 ? 'not-allowed' : 'pointer',
              fontSize: '10px',
              letterSpacing: '1px',
              opacity: candidates.length === 0 ? 0.5 : 1,
            }}
            title={candidates.length === 0 ? 'No same-cwd standalone Native tabs available' : undefined}
          >
            + ADD EXISTING ({candidates.length})
          </button>
        )}
      </div>
      {mode === 'fresh' && onAddFresh && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '11px' }}>
          <FreshMemberForm templateConfig={templateConfig} clusterDefault={cluster.autoCompaction ?? null} testId="add-fresh"
            directorBlocked={hasDirector || count > 1} onChange={setFresh} />
          {/* Row 2 — COUNT + SPAWN button */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '1px' }}>COUNT</span>
            <input
              type="number"
              min={1}
              max={4}
              data-help="cluster.fresh.count"
              value={count}
              onChange={(e) => setCount(Math.max(1, Math.min(4, parseInt(e.target.value, 10) || 1)))}
              style={{
                width: '60px',
                background: 'var(--color-bg)',
                color: 'var(--color-fg)',
                border: '1px solid var(--color-border-hairline)',
                padding: '4px 6px',
                fontSize: '11px',
                fontFamily: 'var(--font-code)',
              }}
            />
            <button
              onClick={() => {
                if (submitDisabled) return;
                onAddFresh(cluster.clusterId, count, fresh.opts);
                setMode('idle');
              }}
              disabled={submitDisabled}
              data-help="cluster.spawn"
              className="display-font"
              style={{
                marginLeft: 'auto',
                padding: '4px 10px',
                background: submitDisabled ? 'transparent' : 'var(--color-accent-primary)',
                border: submitDisabled ? '1px solid var(--color-border-hairline)' : 'none',
                color: submitDisabled ? 'var(--color-fg-muted)' : 'var(--color-bg)',
                cursor: submitDisabled ? 'not-allowed' : 'pointer',
                fontSize: '10px',
                letterSpacing: '1px',
              }}
              title={submitDisabled ? 'Pick a model for the new provider' : undefined}
            >
              SPAWN
            </button>
          </div>
        </div>
      )}
      {mode === 'existing' && onAddExisting && (
        <div data-help="cluster.add-existing-pick" style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '180px', overflowY: 'auto' }}>
          {candidates.map((j) => (
            <button
              key={j.id}
              onClick={() => { onAddExisting(cluster.clusterId, j.id); setMode('idle'); }}
              className="display-font"
              style={{
                textAlign: 'left',
                padding: '6px 8px',
                background: 'transparent',
                border: '1px solid var(--color-border-hairline)',
                color: 'var(--color-fg)',
                cursor: 'pointer',
                fontSize: '10px',
                letterSpacing: '0.5px',
              }}
            >
              {j.config.name.toUpperCase()}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
