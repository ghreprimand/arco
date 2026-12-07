import { useCallback } from 'react';
import { CodexLateCommandLine, runningCodexCommand } from './CodexLateCommand';
import { ContextMeter } from './ContextMeter';
import { PrimaryStatus } from './PrimaryStatus';
// docs/PROTOCOL_CLUSTER.md - one cluster member's chat + composer.
//
// Wraps the existing ChatPanel + TerminalInput so per-member rendering reuses
// every transcript invariant (handoff/spawn pill collapse, Claude JSONL
// merge, queued-message dedup).
//
// Slice 6a — the per-tab primitive bar (REVIEW / HANDOFF / SPAWN / PLAN
// MODE / DOCS / GIT / RECALIBRATE / UPDATE-PRIMARY) IS now rendered in
// MemberPane, threaded through from App.tsx → ClusterTab → here so primitives
// stay reachable after the TabBar restructure hides member tabs from the top
// row. Behavior is unchanged from standalone-workflow primitives —
// HANDOFF still does what HANDOFF does, SPAWN still creates a standalone
// workflow (incorrect for cluster intent but reachable). Cluster-aware
// primitive behavior (SPAWN-into-this-cluster, HANDOFF preserves
// membership, REVIEW understands peer rows) is captured in
// docs/PROTOCOL_CLUSTER.md (master refactor row 6b).

import type { ClusterComposerControls } from './ClusterComposerButtons';
import type { SpawnMemberIdentity } from '@arco/shared';
import { ChatPanel } from './ChatPanel';
import { TerminalInput } from './TerminalInput';
import { PlanCandidateBanner } from './PlanCandidateBanner';
import { RuntimeStateBanner } from './RuntimeStateBanner';
import { AccountBadge, accountBadgeForJob } from './TabBar';
import { useAppStore } from '../stores/appStore';
import { useLayout } from '../layout/layoutRange';
import type { JobState } from '../stores/appStore';
import type { ProviderName, ModelName, EffortLevel, WorkflowConfig, ReviewContextRef } from '@arco/shared';
import type { UploadResult } from '../utils/uploadAttachment';

interface Props {
  job: JobState;
  researchProject?: boolean;
  // Identity strip
  displayName: string;
  status: 'idle' | 'busy';
  role?: string;
  // Slice 6a — focused-pane visual highlight. The bottom-row member tab
  // click sets clusterFocusedMember; we mirror the same id here so the
  // pane border/header brighten when the operator targets it.
  focused: boolean;
  // Wire these straight to the App.tsx-level helpers; the cluster tab plumbs
  // through the workflowId.
  onSend: (content: string, attachments?: string[], kind?: 'steer' | 'follow-up' | 'interrupt', primitive?: 'docs' | 'git' | 'plan-review', pickedSkills?: Array<{ scope: 'project' | 'global' | 'builtin'; slug: string }>) => boolean | void;
  onAttachPlan?: (planId: string) => void;
  onAttachToCluster?: (body: string) => void;
  onCancel: () => void;
  onCancelQueuedForMember: (workflowId: string, clientMessageId: string) => void;
  onUpload: (file: File) => Promise<UploadResult>;
  onLoadEarlier?: () => void;
  // Slice 6a — primitive callbacks threaded from App.tsx, all keyed on this
  // member's workflowId at the App level. Optional so the pane still works
  // if a future surface omits any of them.
  onReview?: (
    reviewer: { provider: ProviderName; model: ModelName; effort: EffortLevel },
    contextRef: ReviewContextRef,
    includeGitDiff: boolean,
  ) => void;
  onHandoff?: (
    mode: 'quick' | 'fresh-summarizer' | 'original-worker' | 'fresh-agent',
    newPrimary?: { provider: ProviderName; model: ModelName; effort: EffortLevel; providerAccountRef?: string },
    // WP2 — summarizer that writes the handoff (fresh-summarizer mode).
    summarizer?: { provider: ProviderName; model: ModelName; effort: EffortLevel },
  ) => void;
  onSpawn?: (newConfig: WorkflowConfig, newDirection: string, includePlan: boolean, joinClusterId?: string, memberIdentity?: SpawnMemberIdentity) => void;
  onCompact?: () => void;
  // Phase 2.5b — set when this pane is mounted inside a cluster tab. Drives
  // the SpawnDialog "Spawn into cluster" checkbox.
  clusterContext?: { clusterId: string; name: string };
  clusterControls?: ClusterComposerControls;
  onRecalibrate?: () => void;
  onUpdatePrimary?: (update: { model?: ModelName; effort?: EffortLevel; goal?: string }) => void;
  onArmPlanMode?: () => void;
  onTranscriptSend?: (toWorkflowId: string, content: string) => void;
  onReviewViaMember?: (
    reviewerWorkflowId: string,
    contextRef: ReviewContextRef,
    includeGitDiff: boolean,
  ) => void;
}

export function MemberPane({
  job,
  researchProject = false,
  displayName,
  status,
  role,
  focused,
  onSend,
  onAttachPlan,
  onAttachToCluster,
  onCancel,
  onCancelQueuedForMember,
  onUpload,
  onLoadEarlier,
  onReview,
  onHandoff,
  onSpawn,
  onCompact,
  onRecalibrate,
  onUpdatePrimary,
  onArmPlanMode,
  clusterContext,
  clusterControls,
  onTranscriptSend,
  onReviewViaMember,
}: Props) {
  const workflowId = job.id;
  const onCancelQueued = useCallback((clientMessageId: string) => {
    onCancelQueuedForMember(workflowId, clientMessageId);
  }, [onCancelQueuedForMember, workflowId]);
  const settings = useAppStore((s) => s.settings);
  const accountBadge = accountBadgeForJob(job, settings);
  // Mobile view: the phone header names the member and its state, so this
  // line shows only the running turn's activity.
  const phone = useLayout().phone;
  return (
    <div
      style={{
        flex: '1 1 0',
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        // Slice 6a — focused pane gets a whole-pane accent outline so the
        // eye catches which member the bottom-row click targeted. Right-
        // border-only was too subtle in multi-pane layouts where one pane's
        // right edge sits flush against the next pane's left edge.
        border: focused
          ? '1px solid var(--color-accent-primary)'
          : '1px solid var(--color-border-hairline)',
        // Transparent so the ambient background shader (e.g. matrix rain)
        // shows through behind the transcript, matching the single-workflow
        // ChatPanel column. Message bubbles carry their own backgrounds, so
        // text stays legible; the rain only fills the gaps.
        background: 'transparent',
      }}
    >
      {phone ? (status === 'busy' && <div className="display-font" data-testid="member-pane-activity" style={{ padding: '6px 12px', borderBottom: '1px solid var(--color-border-hairline)', fontSize: '11px', minWidth: 0 }}><PrimaryStatus job={job} /></div>) : <div
        className="display-font"
        style={{
          padding: '8px 12px',
          borderBottom: '1px solid var(--color-border-hairline)',
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'nowrap',
          minWidth: 0,
          gap: '4px 8px',
          fontSize: '11px',
          letterSpacing: '1px',
          background: focused
            ? 'var(--color-accent-primary-a06)'
            : 'transparent',
        }}
      >
        {status === 'busy' && (
          <span
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              background: 'var(--color-accent-primary)',
              animation: 'pulse-glow 1.5s ease-in-out infinite',
            }}
          />
        )}
        <span
          style={{
            color: focused ? 'var(--color-accent-primary)' : 'var(--color-fg)',
            fontWeight: focused ? 600 : 400,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0,
          }}
        >
          {displayName}
        </span>
        {accountBadge && <AccountBadge label={accountBadge} />}
        <span style={{ color: status === 'busy' ? 'var(--color-warning)' : 'var(--color-fg-muted)', fontSize: '10px' }}>
          {status === 'busy' ? 'WORKING' : runningCodexCommand(job) ? 'COMMAND RUNNING' : 'IDLE'}
        </span>
        {status === 'busy' && <PrimaryStatus job={job} />}
        <span data-help="worker.header.ctx" style={{ marginLeft: 'auto', flexShrink: 0, fontSize: '10px' }}><ContextMeter job={job} onRecalibrate={onRecalibrate} /></span>
      </div>}
      <CodexLateCommandLine job={job} header />

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <ChatPanel
          job={job}
          onCancelQueued={onCancelQueued}
          onLoadEarlier={onLoadEarlier}
          clusterContext={clusterContext}
        />
        <RuntimeStateBanner job={job} onCancel={onCancel} />
        {!researchProject && <div data-help="composer.plan"><PlanCandidateBanner job={job} onAttachPlan={onAttachPlan} onAttachToCluster={onAttachToCluster} onSend={onSend} /></div>}
        <TerminalInput
          job={job}
          researchProject={researchProject}
          onSend={(content, attachments, kind, primitive, pickedSkills) => onSend(content, attachments, kind, primitive, pickedSkills)}
          onCancel={onCancel}
          onCancelQueued={onCancelQueued}
          onUpload={onUpload}
          onReview={onReview}
          onHandoff={onHandoff}
          onSpawn={onSpawn}
          onCompact={onCompact}
          onUpdatePrimary={onUpdatePrimary}
          onArmPlanMode={onArmPlanMode}
          clusterContext={clusterContext}
          clusterControls={clusterControls}
          memberRole={role}
          onTranscriptSend={onTranscriptSend}
          onReviewViaMember={onReviewViaMember}
        />
      </div>
    </div>
  );
}
