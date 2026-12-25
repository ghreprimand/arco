import { CodexLateCommandLine } from './CodexLateCommand';
import { useVoicePanelOpener } from '../voice/panels';
import { ContextMeter } from './ContextMeter';
import { PrimaryStatus } from './PrimaryStatus';
import { useEffect, useRef, useState } from 'react';
import { ChatPanel } from './ChatPanel';
import { TerminalInput } from './TerminalInput';
import { TasksPanel } from './TasksPanel';
import { RightPanel } from './RightPanel';
import { PlanCandidateBanner } from './PlanCandidateBanner';
import { RuntimeStateBanner } from './RuntimeStateBanner';
import { Panel } from './primitives/Panel';
import { useAppStore } from '../stores/appStore';
import { TaskChildComposer } from './TaskChildComposer';
import { ProjectStateNotice } from './ProjectStateNotice';
import type { JobState } from '../stores/appStore';
import type { ProviderName, ModelName, EffortLevel, WorkflowConfig, ReviewContextRef, PreviewCaptureKind, PreviewViewport, ArcoSkillRef, BakeoffAttemptSpec } from '@arco/shared';
import { isIsolatedAccessMode } from '@arco/shared';
import type { McpSenders } from './RightPanel/McpRegistrySection';
import type { TaskLedgerPatch } from './RightPanel/types';
import type { UploadResult } from '../utils/uploadAttachment';
import { readRangeFraction, useLayout, writeRangeFraction } from '../layout/layoutRange';
import { PanelStrip, SlideOut } from '../layout/SlideOut';
import { usePhonePanelRequests, usePhoneStore } from '../stores/phoneStore';
import { useOutputNavigationOpener } from '../utils/outputNavigation';

interface Props {
  job: JobState;
  onRenameWorkflow?: (id: string, name: string, requestId: string) => boolean;
  onSend: (content: string, attachments?: string[], kind?: 'steer' | 'follow-up' | 'interrupt', primitive?: 'docs' | 'git' | 'plan-review', pickedSkills?: Array<{ scope: 'project' | 'global' | 'builtin'; slug: string }>) => boolean | void;
  onCancel: () => void;
  onCompact?: () => void;
  onFold?: (engine?: 'server') => void;
  onSetToolPosture?: (posture: 'full' | 'coding' | 'chat' | 'review') => void;
  onSetProjectTrust?: (cwd: string, decision: 'always' | 'never') => void;
  onCancelQueued: (clientMessageId: string) => void;
  onUpload: (file: File) => Promise<UploadResult>;
  onReview?: (
    reviewer: { provider: ProviderName; model: ModelName; effort: EffortLevel },
    contextRef: ReviewContextRef,
    includeGitDiff: boolean,
  ) => void;
  onCancelReview?: (reviewId: string) => void;
  onCancelHandoff?: (handoffId: string) => void;
  onClearHandoffLock?: (cwd: string, workflowId: string, handoffId?: string) => void;
  onHandoff?: (
    mode: 'quick' | 'fresh-summarizer' | 'original-worker' | 'fresh-agent',
    newPrimary?: { provider: ProviderName; model: ModelName; effort: EffortLevel; providerAccountRef?: string },
    // WP2 — summarizer that writes the handoff (fresh-summarizer mode).
    summarizer?: { provider: ProviderName; model: ModelName; effort: EffortLevel },
  ) => void;
  onSpawn?: (newConfig: WorkflowConfig, newDirection: string, includePlan: boolean) => void;
  onUpdatePrimary?: (update: { model?: ModelName; effort?: EffortLevel; providerAccountRef?: string; autoHandoff?: import('@arco/shared').AutoHandoffConfig; autoFold?: { enabled: boolean; foldAt: number; tailBudget?: number }; autoCompaction?: import('@arco/shared').AutoCompactionPolicy | null; codexTransport?: 'exec' | 'appserver'; codexContextPolicy?: 'max' | 'standard'; claudeTransport?: 'cli' | 'native'; ultracode?: boolean; webSearchMaxUses?: number; claudeNativeCompact?: boolean; claudeNativeForceInterleavedThinkingBeta?: boolean; claudeNativeThinkingDisplay?: 'omitted' | 'summarized' | 'updates'; nativeSubagents?: import('@arco/shared').NativeSubagentPolicy | null; nativeCompactAutoContinue?: boolean; efficiencyToolFilter?: 'off' | 'conservative' | 'aggressive'; efficiencyFactForce?: 'on' | 'off'; efficiencyConfigProtection?: 'on' | 'off'; efficiencySandbox?: 'off' | 'on'; outputStyle?: import('@arco/shared').OutputStyle; goalRun?: { enabled: boolean; total?: number; tokenBudget?: number }; goal?: string; pinnedSkills?: ArcoSkillRef[]; ollamaParams?: Record<string, unknown>; openrouterParams?: import('@arco/shared').OpenRouterParams }) => void;
  onLoadEarlier?: () => void;
  onRecalibrate?: () => void;
  onAttachPlan?: (planId: string) => void;
  onDetachPlan?: () => void;
  // Operator-chosen shortcut from the PlanCandidateBanner: when the active
  // workflow is a cluster member, the banner offers ATTACH TO CLUSTER in
  // addition to the per-worker attach. App.tsx resolves the clusterId and
  // wires this to setClusterPlan.
  onAttachPlanToCluster?: (body: string) => void;
  // BACK TO CLUSTER button in the composer's status row, visible only when
  // the active workflow is a cluster member. Click activates the cluster
  // tab. App.tsx wires it to setActiveCluster.
  onBackToCluster?: () => void;
  // Phase 2.6 — operator clicked PROMOTE TO CLUSTER inside the per-workflow
  // PLAN tab. Only relevant when this workflow is a cluster member. The
  // caller resolves the clusterId from the store; this callback receives
  // the plan body and pipes it through cluster_plan_set.
  onPromoteToCluster?: (body: string) => void;
  onSetPreviewPort?: (port: number, framework?: string) => void;
  onClearPreviewPort?: () => void;
  onPreviewCapture?: (captures?: PreviewCaptureKind[], viewport?: PreviewViewport) => void;
  onReviewCapture?: (reportName: string) => void;
  onArmPlanMode?: () => void;
  // docs/PROVIDERS.md - codebase-memory toggle. Routed App ->
  // WorkflowView → RightPanel → ConfigTab → CodebaseMemorySection.
  onAttachCodebaseMemory?: (workflowId: string, indexPath?: string) => void;
  onDetachCodebaseMemory?: (workflowId: string) => void;
  onTranscriptSend?: (toWorkflowId: string, content: string) => void;
  // docs/ARCHITECTURE.md - Deep Research dispatch + follow-up +
  // cancel. App wires these off requestResearch / cancelResearch / createWorkflow.
  onResearch?: (
    researcher: { provider: ProviderName; model: ModelName; effort: EffortLevel; providerAccountRef?: string },
    topic: string,
    maxRounds: number,
    spawnConfig?: WorkflowConfig,
  ) => void;
  onCancelResearch?: (researchId: string) => void;
  onResearchFollowUp?: (seedArtifactName: string, followUp: string) => void;
  onTaskLedgerCreate?: (workflowId: string, title: string, notes?: string) => void;
  onTaskLedgerUpdate?: (
    workflowId: string,
    id: string,
    patch: TaskLedgerPatch,
  ) => void;
  onTaskLedgerDelete?: (workflowId: string, id: string) => void;
  onTaskLedgerList?: (workflowId: string) => void;
  onTaskWorktreeCreate?: (workflowId: string, id: string) => void;
  onTaskWorktreeRemove?: (workflowId: string, id: string) => void;
  onBakeoffList?: (workflowId: string) => void;
  onBakeoffStart?: (workflowId: string, prompt: string, attempts: BakeoffAttemptSpec[], name?: string) => void;
  onBakeoffPromote?: (workflowId: string, bakeoffId: string, attemptId: string) => void;
  onBakeoffCleanup?: (workflowId: string, bakeoffId: string, attemptIds: string[]) => void;
  onGenesisSeedUpdate?: (workflowId: string, seed: import('@arco/shared').GenesisSeed) => void;
  onGenesisScaffold?: (workflowId: string, root?: string, github?: import('@arco/shared').GenesisGithubParams, publicProject?: boolean) => void;
  onGenesisCreativeArm?: (workflowId: string, disarm?: boolean) => void;
  onGenesisAssistRequest?: (workflowId: string, requestId: string, field: import('@arco/shared').GenesisAssistField, intent: import('@arco/shared').GenesisAssistIntent, seed: import('@arco/shared').GenesisSeed, instruction?: string) => void;
  mcp?: McpSenders;
}

// Phase 4 Lite layout: resizable 2/3 (chat) + 1/3 (tabbed right pane).
// Width is stored as a 0–1 fraction of the container in localStorage so the
// splitter survives reloads. REVIEW/HANDOFFS/SPAWN buttons near the composer
// arrive in Phases 5–7.
const WIDTH_KEY = 'arco.sidePanelWidth';
const MIN_FRACTION = 0.2;
const MAX_FRACTION = 0.55;
const DEFAULT_FRACTION = 0.34;
// Window-size layout (client/src/layout/layoutRange.ts): the medium range
// starts at a fixed width until the operator drags the splitter there; each
// range keeps its own position. Narrow folds the panel into a strip.
const MEDIUM_RIGHT_PX = 360;
const RIGHT_STRIP = [
  { id: 'files', label: 'FILES' },
  { id: 'plan', label: 'PLAN' },
  { id: 'knowledge', label: 'KNOWLEDGE' },
  { id: 'more', label: 'MORE' },
];

export function WorkflowView({ job, onRenameWorkflow, onSend, onCancel, onCompact, onFold, onSetToolPosture, onSetProjectTrust, onCancelQueued, onUpload, onReview, onCancelReview, onCancelHandoff, onClearHandoffLock, onHandoff, onSpawn, onUpdatePrimary, onLoadEarlier, onRecalibrate, onAttachPlan, onDetachPlan, onAttachPlanToCluster, onBackToCluster, onPromoteToCluster, onSetPreviewPort, onClearPreviewPort, onPreviewCapture, onReviewCapture, onArmPlanMode, onAttachCodebaseMemory, onDetachCodebaseMemory, onTranscriptSend, onResearch, onCancelResearch, onResearchFollowUp, onTaskLedgerCreate, onTaskLedgerUpdate, onTaskLedgerDelete, onTaskLedgerList, onTaskWorktreeCreate, onTaskWorktreeRemove, onBakeoffList, onBakeoffStart, onBakeoffPromote, onBakeoffCleanup, onGenesisSeedUpdate, onGenesisScaffold, onGenesisCreativeArm, onGenesisAssistRequest, mcp }: Props) {
  // I3 — focus mode hides the right panel (+ splitter), giving the chat the
  // full width. Reversible: toggling off restores the persisted split fraction.
  const focusMode = useAppStore((s) => s.focusMode);
  const [taskListOpen, setTaskListOpen] = useState(false);
  const parentTask = useAppStore((s) => {
    const view = job.taskView;
    return view ? s.jobs[view.parentWorkflowId]?.taskChildren?.[view.taskId] : undefined;
  });
  const wsSendRaw = useAppStore((s) => s.wsSendRaw);
  const childView = !!job.taskView && parentTask?.childWorkflowId === job.id;
  const childCanSteer = childView && parentTask?.phase === 'running' && job.config.claudeNativeTaskDisabled === true;
  const taskEntries = Object.values(job.taskChildren ?? {});
  const taskRunning = taskEntries.filter((task) => task.phase === 'running').length;
  const taskQueued = taskEntries.filter((task) => task.phase === 'queued').length;
  const taskFailed = taskEntries.filter((task) => task.phase === 'error').length;
  const isolatedMember = useAppStore((s) => Object.values(s.clusters).some((c) => c.members.some((m) => m.workflowId === job.id && isIsolatedAccessMode(m.accessMode))));
  const { range: widthRange, phone } = useLayout();
  // Mobile view: the header's PANELS sheet asks for one of this tab's
  // panels; it opens full width, in focus mode too (docs/CLIENT.md "Mobile view").
  useEffect(() => {
    if (!phone || childView) return;
    // MORE reopens the panel at its last tab, which the named entries and the panel's own tabs already do on a phone.
    usePhoneStore.getState().setPanels(RIGHT_STRIP.filter((item) => item.id !== 'more'));
    return () => usePhoneStore.getState().setPanels([]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone, !!childView]);
  const widthRangeRef = useRef(widthRange);
  widthRangeRef.current = widthRange;
  const [byRange, setByRange] = useState<Partial<Record<string, number | null>>>({});
  const saved = widthRange in byRange ? byRange[widthRange] ?? null : readRangeFraction(WIDTH_KEY, widthRange, MIN_FRACTION, MAX_FRACTION);
  const rightFixedPx = saved === null && widthRange === 'medium' ? MEDIUM_RIGHT_PX : null;
  const rightFraction = saved ?? DEFAULT_FRACTION;
  // Reads only refs and stable setters, so the drag effect below may keep it.
  const setRightFraction = (value: number) => {
    const r = widthRangeRef.current;
    writeRangeFraction(WIDTH_KEY, r, value);
    setByRange((m) => ({ ...m, [r]: value }));
  };
  const [slide, setSlide] = useState<string | null>(null);
  const [tabRequest, setTabRequest] = useState<{ tab: string; n: number } | null>(null);
  useEffect(() => { if (widthRange !== 'narrow') setSlide(null); }, [widthRange]);
  usePhonePanelRequests(phone, RIGHT_STRIP.map((item) => item.id), (id) => {
    if (id !== 'more') setTabRequest((prev) => ({ tab: id, n: (prev?.n ?? 0) + 1 }));
    setSlide(id);
  }, () => setSlide(null));
  const narrow = widthRange === 'narrow';
  // View in Outputs: the narrow layout opens the side panel slide-out first.
  useOutputNavigationOpener([job.id], narrow && !focusMode, () => setSlide('files'));
  useVoicePanelOpener(job.id, narrow || focusMode, () => {
    if (focusMode) useAppStore.getState().setFocusMode(false);
    if (narrow) setSlide('files');
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    function onMove(e: MouseEvent) {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const frac = (rect.right - e.clientX) / rect.width;
      if (!Number.isFinite(frac)) return;
      const clamped = Math.max(MIN_FRACTION, Math.min(MAX_FRACTION, frac));
      setRightFraction(clamped);
    }
    // Always restore body styles, even if our flag is somehow already cleared.
    // The previous version only reset under `if (draggingRef.current)`, which
    // failed when the drag-end was missed (mouseup outside the window, alt-tab,
    // window blur during drag) — body.style.userSelect stayed stuck on 'none'
    // and the entire chat became uncopyable until reload.
    function endDrag() {
      draggingRef.current = false;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    }
    function onVisibility() {
      if (document.hidden) endDrag();
    }
    // On mount, defensively clear in case a prior instance left styles stuck
    // (e.g. Vite HMR mid-drag, or a previous broken cleanup before this fix).
    if (document.body.style.userSelect === 'none') document.body.style.userSelect = '';
    if (document.body.style.cursor === 'col-resize') document.body.style.cursor = '';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', endDrag);
    // Capture-phase pointerup catches releases other handlers might have
    // stopPropagation'd before bubble reaches us.
    window.addEventListener('pointerup', endDrag, true);
    window.addEventListener('pointercancel', endDrag, true);
    window.addEventListener('blur', endDrag);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', endDrag);
      window.removeEventListener('pointerup', endDrag, true);
      window.removeEventListener('pointercancel', endDrag, true);
      window.removeEventListener('blur', endDrag);
      document.removeEventListener('visibilitychange', onVisibility);
      endDrag();
    };
  }, []);

  const startDrag = () => {
    draggingRef.current = true;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div ref={containerRef} style={{ flex: 1, display: 'flex', minHeight: 0, position: 'relative' }}>
        {/* LEFT — chat + composer. Full width in focus mode. */}
        <div
          style={{
            flex: (focusMode || childView) ? '1 1 100%' : narrow || rightFixedPx !== null ? '1 1 0%' : `1 1 ${(1 - rightFraction) * 100}%`,
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            minHeight: 0,
          }}
        >
          {/* Mobile view: the phone header already names the conversation and its
              state, so this line shows only while a turn runs, for its activity. */}
          {(!phone || job.busy) && <div className="display-font" data-testid="conversation-header" style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, padding: '8px 12px', borderBottom: '1px solid var(--color-border-hairline)', fontSize: '10px' }}>{job.busy && <PrimaryStatus job={job} />}<span data-help="worker.header.ctx" style={{ marginLeft: 'auto', flexShrink: 0 }}><ContextMeter job={job} onRecalibrate={onRecalibrate} /></span></div>}
          <CodexLateCommandLine job={job} header />
          {/* `no-frost`: the chat column is a transparent transcript scaffold,
              not a glass content panel. Under frosted-glass mode the generic
              `.arco-panel` backdrop-filter blur would soften the ambient
              shader (e.g. matrix rain) behind the chat: the glyphs read blurry.
              Opting out keeps the rain crisp here (matching the cluster
              transcript, which isn't a Panel at all) while real content panels
              still frost. See matrix.css § frosted opt-out. */}
          <Panel className="no-frost" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <ChatPanel job={job} onCancelQueued={onCancelQueued} onLoadEarlier={onLoadEarlier} />
          </Panel>
          {!childView && <ProjectStateNotice cwd={job.config.workingDirectory ?? ''} skip={isolatedMember} />}
          {!childView && <PlanCandidateBanner job={job} onAttachPlan={onAttachPlan} onAttachToCluster={onAttachPlanToCluster} onSend={onSend} />}
          <RuntimeStateBanner job={job} onCancel={onCancel} />
          {taskEntries.length > 0 && <div style={{ position: 'relative', minWidth: 0 }} data-help="runtime.subagent-list">
            {taskListOpen && <div role="region" aria-label="Sub-agents" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setTaskListOpen(false); } }} style={{ position: 'absolute', bottom: '100%', left: 0, right: 0, maxHeight: 'min(calc(55vh / var(--ui-scale, 1)), 420px)', overflowY: 'auto', zIndex: 50, background: 'var(--color-bg-panel)', border: '1px solid var(--color-border)' }}>
              <TasksPanel job={job} />
              {(taskRunning + taskQueued > 0) && <button type="button" onClick={() => { for (const task of taskEntries) if (task.phase === 'running' || task.phase === 'queued') wsSendRaw?.({ type: 'cancel', workflowId: job.id, taskId: task.taskId }); }}>CANCEL ALL</button>}
            </div>}
            <button type="button" aria-expanded={taskListOpen} onClick={() => setTaskListOpen(!taskListOpen)} style={{ width: '100%', display: 'flex', justifyContent: 'space-between', whiteSpace: 'nowrap', overflow: 'hidden', fontSize: '9px', padding: '4px 2px', gap: 4 }}><span>SUB-AGENTS {taskListOpen ? '▾' : '▸'}</span><span>{taskRunning} RUN · {taskQueued} QUEUE · {taskFailed} FAILED</span></button>
          </div>}
          {childView ? <TaskChildComposer job={job} canSteer={childCanSteer} send={wsSendRaw} /> : <TerminalInput
            job={job}
            onSend={onSend}
            onCancel={onCancel}
            onCompact={onCompact}
            onFold={onFold}
            onSetToolPosture={onSetToolPosture}
            onSetProjectTrust={onSetProjectTrust}
            onCancelQueued={onCancelQueued}
            onUpload={onUpload}
            onReview={onReview}
            onHandoff={onHandoff}
            onSpawn={onSpawn}
            onUpdatePrimary={onUpdatePrimary}
            onArmPlanMode={onArmPlanMode}
            onBackToCluster={onBackToCluster}
            onTranscriptSend={onTranscriptSend}
            onResearch={onResearch}
          />}
        </div>

        {/* SPLITTER — hidden in focus mode (no right panel to resize). */}
        {!focusMode && !childView && !narrow && (
        <div
          onMouseDown={startDrag}
          role="separator"
          aria-orientation="vertical"
          title="Drag to resize"
          style={{
            flex: '0 0 4px',
            cursor: 'col-resize',
            background: 'var(--color-border-hairline)',
            transition: 'background 0.15s',
          }}
          onMouseEnter={(e) => { (e.currentTarget as HTMLDivElement).style.background = 'var(--color-accent-primary-a20, var(--color-accent-primary-dim))'; }}
          onMouseLeave={(e) => { (e.currentTarget as HTMLDivElement).style.background = 'var(--color-border-hairline)'; }}
        />
        )}

        {!focusMode && !childView && narrow && !phone && <PanelStrip items={RIGHT_STRIP} active={slide} onOpen={(id) => {
          if (id !== 'more') setTabRequest((prev) => ({ tab: id, n: (prev?.n ?? 0) + 1 }));
          setSlide(id);
        }} />}

        {/* RIGHT — tabbed side panel. Hidden in focus mode; a slide-out in the narrow range. */}
        {(!focusMode || (phone && slide)) && !childView && (!narrow || slide) && (() => { const rightBody = (
        <div
          style={{
            flex: narrow ? 1 : rightFixedPx !== null ? `0 0 ${rightFixedPx}px` : `1 1 ${rightFraction * 100}%`,
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            minHeight: 0,
          }}
        >
          <RightPanel
            job={job}
            tabRequest={tabRequest}
            onRenameWorkflow={onRenameWorkflow}
            onUpdatePrimary={onUpdatePrimary}
            onCancelReview={onCancelReview}
            onSend={onSend}
            onCancelHandoff={onCancelHandoff}
            onClearHandoffLock={onClearHandoffLock}
            onAttachPlan={onAttachPlan}
            onDetachPlan={onDetachPlan}
            onPromoteToCluster={onPromoteToCluster}
            onSpawn={onSpawn}
            onReview={onReview}
            onSetPreviewPort={onSetPreviewPort}
            onClearPreviewPort={onClearPreviewPort}
            onPreviewCapture={onPreviewCapture}
            onReviewCapture={onReviewCapture}

            onAttachCodebaseMemory={onAttachCodebaseMemory}
            onDetachCodebaseMemory={onDetachCodebaseMemory}
            onCancelResearch={onCancelResearch}
            onResearchFollowUp={onResearchFollowUp}
            onTaskLedgerCreate={onTaskLedgerCreate}
            onTaskLedgerUpdate={onTaskLedgerUpdate}
            onTaskLedgerDelete={onTaskLedgerDelete}
            onTaskLedgerList={onTaskLedgerList}
            onTaskWorktreeCreate={onTaskWorktreeCreate}
            onTaskWorktreeRemove={onTaskWorktreeRemove}
            onBakeoffList={onBakeoffList}
            onBakeoffStart={onBakeoffStart}
            onBakeoffPromote={onBakeoffPromote}
            onBakeoffCleanup={onBakeoffCleanup}
            onGenesisSeedUpdate={onGenesisSeedUpdate}
            onGenesisScaffold={onGenesisScaffold}
            onGenesisCreativeArm={onGenesisCreativeArm}
            onGenesisAssistRequest={onGenesisAssistRequest}
            mcp={mcp}
          />
        </div>
        );
        return narrow ? <SlideOut side="right" width={phone ? '100%' : '400px'} full={phone} label="SIDE PANEL" onClose={() => setSlide(null)} testId="right-panel-slide-out">{rightBody}</SlideOut> : rightBody;
        })()}
      </div>
    </div>
  );
}
