import { SkillActivityIndicator } from './SkillActivityIndicator';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import type { ChatMessage as ChatMessageType } from '@arco/shared';
import { ChatMessage } from './ChatMessage';
import { CheckpointActions } from './CheckpointActions';
import { PriorSessionsSection } from './PriorSessionsSection';
import { isHandoffSeed } from './HandoffSeedPill';
import { useAppStore, type JobState } from '../stores/appStore';
import { useChatFollowStore } from '../stores/chatFollowStore';
import { projectChatMessages } from '../utils/displayMessages';
import { orderConversation } from '../utils/eventTranscript';
import type { WrittenFilesIndex } from '../utils/chatFileLinks';
import { mergeWorkerHistory, nextWorkerViewportPage, placeWorkerHistoryRows, useWorkerChatHistory,
  workerConversationWindow, workerRowEstimate, type ConversationGap } from '../hooks/useWorkerChatHistory';
import { SavedChatTextDialog } from './SavedChatTextDialog';

// One virtualized row. Either a real chat message, or the synthetic
// "prior sessions" collapse pill. Stored as a discriminated union so the
// virtualizer can size/key/render each kind without role-sniffing at
// render time.
type ChatRow =
  | { kind: 'message'; key: string; message: ChatMessageType }
  | { kind: 'prior-sessions-pill'; key: 'prior-sessions' }
  | { kind: 'history-placeholder'; key: string; message: ChatMessageType; height: number; before: number }
  | { kind: 'history-gap'; key: string; gap: ConversationGap };


interface Props {
  job: JobState;
  onCancelQueued?: (clientMessageId: string) => void;
  onLoadEarlier?: () => void;
  // Present when this chat is a cluster member pane — enables the transcript
  // peer→task bridge (§10.7 follow-up). Only clusterId is needed; the rest of
  // the cluster is read lazily from the store at click time.
  clusterContext?: { clusterId: string; name: string };
  presentation?: 'workbench' | 'chat';
  // Chat-presentation row actions (ChatModeView). Both must be referentially
  // stable — ChatMessage is memoised and every prop it takes has to be.
  onEditMessage?: (text: string, attachments?: string[]) => void;
  onRetryMessage?: (text: string, attachments?: string[]) => void;
}

export function ChatPanel({ job, onCancelQueued, onLoadEarlier, clusterContext, presentation = 'workbench', onEditMessage, onRetryMessage }: Props) {
  const pendingToolsText = 'This tab is working. It gets its cluster tools when the current turn ends.';
  const announcedTools = useRef({ id: job.id, seen: new Set(job.messages.map(message => message.id)) });
  const [toolsAnnouncement, setToolsAnnouncement] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    const prior = announcedTools.current;
    if (prior.id !== job.id) {
      announcedTools.current = { id: job.id, seen: new Set(job.messages.map(message => message.id)) };
      setToolsAnnouncement(null);
      return;
    }
    for (const message of job.messages) {
      if (!prior.seen.has(message.id) && message.role === 'system' && message.content === pendingToolsText) {
        setToolsAnnouncement({ id: message.id, text: pendingToolsText });
      }
      prior.seen.add(message.id);
    }
  }, [job.id, job.messages]);
  // Debounce the pill click so a double-tap doesn't fire two pages.
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  // Prior-sessions collapse state. Default collapsed so the chat window
  // starts pinned to the current agent's transcript — prior sessions only
  // reveal when the operator explicitly opts in.
  const [priorSessionsExpanded, setPriorSessionsExpanded] = useState(false);
  // Jump-to-bottom button visibility. Separate from the pinned-to-bottom
  // ref (which is load-bearing for auto-scroll and can't trigger renders
  // per scroll event) — this state only flips on threshold crossings, so
  // the scroll handler stays cheap.
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // ResizeObserver target — the inner wrapper whose height equals
  // `virtualizer.getTotalSize()`. When it grows (new message OR streaming
  // delta OR row re-measure), the observer pins scroll to bottom if the
  // operator was already there. Replaces per-render scrollToIndex effects.
  const innerRef = useRef<HTMLDivElement>(null);
  // Track whether the user is pinned to the bottom. If so, new content
  // auto-scrolls; if they've scrolled up to read history, we leave them alone.
  const pinnedToBottom = useRef(true);
  const lastPinnedEnd = useRef<number | undefined>(undefined);
  const pinScroll = (el: HTMLDivElement) => {
    const end = Math.max(0, el.scrollHeight - el.clientHeight);
    lastPinnedEnd.current = end;
    el.scrollTop = end;
  };
  const followRequest = useChatFollowStore((s) => s.request?.workflowId === job.id ? s.request.seq : 0);

  // Phase 1 context robustness — for Claude sessions, render from sessionChat
  // (populated by the session JSONL watcher). System notices + active streaming
  // from job.messages are layered on top. For non-Claude or sessions without
  // JSONL data yet, fall back to job.messages unchanged.
  //
  // Memoized so the reference is stable across parent re-renders (e.g. the
  // composer auto-growing on keystroke). Without the memo, every keystroke
  // produces a new `displayMessages` array, the auto-scroll effects downstream
  // fire, and the virtualizer's scroll recalc causes one-line jitter in chat.
  const preserveHistoryScroll = useRef<() => void>(() => {});
  const workerAccess = useAppStore(s => Object.values(s.clusters)
    .flatMap(cluster => cluster.members)
    .find(member => member.workflowId === job.id));
  const isClusterWorker = !!workerAccess && (!workerAccess.accessMode || workerAccess.accessMode === 'standard')
    && !job.config.incognito && job.config.kind !== 'chat';
  const historyAnchor = useRef<{ key: string; offset: number } | undefined>(undefined);
  const [tailDetached, setTailDetached] = useState(false);
  const setPinned = useCallback((pinned: boolean) => {
    pinnedToBottom.current = pinned;
    if (pinned) historyAnchor.current = undefined;
    if (isClusterWorker) setTailDetached(!pinned);
  }, [isClusterWorker]);
  const pinnedClusterTail = isClusterWorker && !tailDetached;
  const workerHistory = useWorkerChatHistory(job.id, job.config.workingDirectory, job.snapshotReceived === true,
    isClusterWorker, () => preserveHistoryScroll.current(), job.busy ? job.turnStartedAt : undefined);
  const [savedText, setSavedText] = useState<{ workflowId: string; seq: number }>();
  const displayMessages = useMemo(() => {
    const messages = workerHistory.rows ? mergeWorkerHistory(job.messages, workerHistory.rows) : job.messages;
    return projectChatMessages({ ...job, messages }, presentation, isClusterWorker);
  }, [job.sessionChat, job.messages, workerHistory.rows, presentation, isClusterWorker]);
  const combinedHistory = useMemo(() => placeWorkerHistoryRows(displayMessages, workerHistory.positions ?? []),
    [displayMessages, workerHistory.positions]);
  const flashTarget = useAppStore((s) => s.flashTarget?.jobId === job.id ? s.flashTarget : null);
  const { readJump } = workerHistory;
  const [jumpResult, setJumpResult] = useState<{ target: typeof flashTarget; row: ChatMessageType }>();
  const jumpMissing = Boolean(flashTarget && !displayMessages.some(row => row.id === flashTarget.messageId));
  useEffect(() => {
    if (!isClusterWorker || !jumpMissing || !flashTarget?.eventSeq || !job.snapshotReceived) return;
    const controller = new AbortController();
    void readJump(flashTarget.messageId, flashTarget.eventSeq, controller.signal).then(row => {
      if (row && !controller.signal.aborted) setJumpResult({ target: flashTarget, row });
    });
    return () => controller.abort();
  }, [isClusterWorker, jumpMissing, flashTarget, job.snapshotReceived, readJump]);
  const jumpRow = jumpMissing && jumpResult?.target === flashTarget ? jumpResult.row : undefined;
  const foldInput = useMemo(() => jumpRow ? orderConversation([...combinedHistory.messages, jumpRow]) : combinedHistory.messages,
    [combinedHistory.messages, jumpRow]);
  const [windowAt, setWindowAt] = useState(Date.now);
  const [cachedOpened, setCachedOpened] = useState<{ workflowId: string; at: number; seq?: number }>();
  const opened = cachedOpened?.workflowId === job.id ? cachedOpened : workerHistory.opened;
  const activeAt = job.busy ? job.turnStartedAt : undefined;
  const folded = useMemo(() => isClusterWorker ? workerConversationWindow(foldInput,
    workerHistory.starts ?? [], Math.max(windowAt, Date.now()), activeAt, opened, flashTarget?.messageId) : undefined,
    [isClusterWorker, foldInput, workerHistory.starts, windowAt, activeAt, opened?.seq, opened?.at, flashTarget?.messageId]);
  useEffect(() => {
    if (!isClusterWorker) return;
    const refresh = () => { preserveHistoryScroll.current(); setWindowAt(Date.now()); };
    const timer = window.setTimeout(refresh, Math.max(0, Math.min(60_000, (folded?.expiresAt ?? Infinity) - Date.now())));
    window.addEventListener('focus', refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', refresh); };
  }, [isClusterWorker, folded?.expiresAt, windowAt]);
  const historyTimeline = useMemo(() => folded ? { ...combinedHistory, messages: folded.messages } : combinedHistory,
    [combinedHistory, folded]);
  const savedBefore = workerHistory.before === undefined ? undefined
    : opened ? workerHistory.before : Math.min(folded?.before ?? workerHistory.before, workerHistory.head ?? Infinity);
  const earlierBefore = savedBefore !== undefined && savedBefore > 0 ? savedBefore : undefined;
  const cachedEarlier = savedBefore === 0 || workerHistory.failed === null ? folded?.earlier : undefined;
  const historyGap: ConversationGap | undefined = earlierBefore !== undefined || cachedEarlier
    ? { before: earlierBefore ?? 0, key: 'cluster-earlier-turns' } : undefined;

  // RETRY anchor for the chat presentation: the id of the last assistant row
  // and the operator message that produced it. Only that row gets the action,
  // so the transcript isn't littered with retry buttons for answers that have
  // already been built on. Both values are primitives, keeping ChatMessage's
  // memo intact.
  const retryAnchor = useMemo(() => {
    if (presentation !== 'chat' || !onRetryMessage) return null;
    for (let i = displayMessages.length - 1; i >= 0; i--) {
      const m = displayMessages[i];
      if (m.role !== 'assistant' || m.toolUse || m.isStreaming) continue;
      for (let j = i - 1; j >= 0; j--) {
        const prior = displayMessages[j];
        // An image-only prompt is still the prompt: skipping empty-text rows
        // made RETRY resend an older, unrelated message.
        if (prior.role === 'user' && !prior.toolUse && (prior.content.trim() || (prior.attachments?.length ?? 0) > 0)) {
          return { messageId: m.id, text: prior.content, attachments: prior.attachments };
        }
      }
      return null;
    }
    return null;
  }, [displayMessages, presentation, onRetryMessage]);

  // Filename → absolute path index built from every Read/Write/Edit tool call
  // in the workflow. Powers the chat-text "click any filename to open" feature
  // in ChatMessage: if the agent writes `# project-shape-audit.md` in its reply,
  // we resolve to whichever path the worker last touched. Last-write-wins so
  // a renamed-then-rewritten file points at the new location. Only basenames
  // are indexed; full paths are looked up by prefix-match too so an agent
  // writing `reports/audit.md` matches a Write to `<cwd>/reports/audit.md`.
  // Files in this workflow's artifacts folder (from the Outputs listing), so a
  // filename inside a sentence links only when it is a file that exists.
  const artifactCwd = presentation === 'chat' ? undefined : job.config.workingDirectory;
  const [artifactFiles, setArtifactFiles] = useState<Array<{ name: string; path: string }>>([]);
  const lastMessageId = displayMessages.length ? displayMessages[displayMessages.length - 1].id : '';
  useEffect(() => {
    if (!artifactCwd || job.busy) return;
    const ac = new AbortController();
    fetch(`/api/outputs?${new URLSearchParams({ cwd: artifactCwd, workflowId: job.id })}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!body || !Array.isArray(body.outputs)) return;
        setArtifactFiles(body.outputs.filter((o: { path?: string; name?: string; missing?: boolean }) => o.path && o.name && !o.missing).map((o: { path: string; name: string }) => ({ name: o.name, path: o.path })));
      })
      .catch(() => undefined);
    return () => ac.abort();
  }, [artifactCwd, job.id, job.busy, lastMessageId]);
  const priorWrittenFiles = useRef<WrittenFilesIndex | undefined>(undefined);
  const writtenFiles = useMemo(() => {
    const byBasename = new Map<string, string>();
    const byTail = new Map<string, string>();
    const ambiguousBasenames = new Set<string>();
    const ambiguousTails = new Set<string>();
    const addUnique = (map: Map<string, string>, ambiguous: Set<string>, key: string, value: string) => {
      if (ambiguous.has(key)) return;
      const previous = map.get(key);
      if (previous && previous !== value) { map.delete(key); ambiguous.add(key); }
      else map.set(key, value);
    };
    for (const fp of job.writtenFilePaths ?? []) {
      const base = fp.split(/[\\/]/).pop() || '';
      if (base) { addUnique(byBasename, ambiguousBasenames, base, fp); addUnique(byTail, ambiguousTails, base, fp); }
    }
    for (const m of displayMessages) {
      const fp = m.toolUse?.filePath;
      if (typeof fp !== 'string' || !fp) continue;
      const base = fp.split(/[\\/]/).pop() || '';
      if (base) addUnique(byBasename, ambiguousBasenames, base, fp);
      // Index "trailing-N-segments" → full path so a chat reference like
      // `reports/audit.md` resolves even when the recorded path is absolute.
      const segs = fp.split(/[\\/]/).filter(Boolean);
      for (let i = 1; i <= Math.min(segs.length, 4); i++) {
        addUnique(byTail, ambiguousTails, segs.slice(-i).join('/'), fp);
      }
    }
    for (const o of artifactFiles) {
      addUnique(byBasename, ambiguousBasenames, o.name, o.path);
      addUnique(byTail, ambiguousTails, o.name, o.path);
    }
    const prior = priorWrittenFiles.current;
    const same = (first: ReadonlyMap<string, string>, second: ReadonlyMap<string, string>) =>
      first.size === second.size && [...first].every(([name, path]) => second.get(name) === path);
    if (prior && same(byBasename, prior.byBasename) && same(byTail, prior.byTail)) return prior;
    return priorWrittenFiles.current = { byBasename, byTail };
  }, [displayMessages, artifactFiles, job.writtenFilePaths]);

  // §10.7 follow-up — transcript peer→task bridge. The MAILBOX modal's → TASK
  // only catches the undelivered window; once a peer message is delivered it
  // lives here in the transcript, so cluster members get the same promote path.
  // Subscribe to just this cluster's board mode (cheap) to decide whether the
  // affordance shows; read members / boardKey / wsSendRaw lazily at click time
  // so the chat doesn't re-render on every cluster_state push. Same shape as
  // ClusterRightPanel.onMakeTaskFromMessage — first member is the cwd anchor,
  // sender tagged via a workflow link for provenance.
  const clusterId = clusterContext?.clusterId;
  const boardAttached = useAppStore((s) =>
    clusterId ? (s.clusters[clusterId]?.taskBoardMode ?? 'none') !== 'none' : false,
  );
  const onMakeTaskFromPeer = useMemo(() => {
    if (!clusterId || !boardAttached) return undefined;
    return (content: string, fromWorkflowId: string) => {
      const st = useAppStore.getState();
      const cluster = st.clusters[clusterId];
      if (!cluster || cluster.taskBoardMode === 'none' || !st.wsSendRaw) return;
      const anchor = cluster.members[0]?.workflowId;
      if (!anchor) return;
      const fromName = cluster.members.find((m) => m.workflowId === fromWorkflowId)?.displayName ?? fromWorkflowId.slice(0, 8);
      const firstLine = content.split('\n').map((s) => s.trim()).find(Boolean) ?? content.trim();
      const title = firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine;
      st.wsSendRaw({
        type: 'task_ledger_create',
        workflowId: anchor,
        ...(cluster.taskBoardKey ? { boardKey: cluster.taskBoardKey } : {}),
        title,
        notes: `From peer ${fromName}:\n\n${content}`,
        links: [{ kind: 'workflow', ref: fromWorkflowId }],
      });
    };
  }, [clusterId, boardAttached]);

  // Handoff-aware row composition. If any HandoffSeedPill markers appear in
  // the transcript, everything up to and including the most recent one is
  // collapsed into a single "PRIOR SESSIONS" pill at the top — the default
  // chat view is just the current agent's conversation. Expanding the pill
  // re-inlines the full history (intermediate seeds still render as their
  // own pills inside, so stacked handoffs remain navigable).
  //
  // Detection is the same stable prefix `HandoffSeedPill` uses; if the
  // server changes that seed string this grouping silently goes dormant and
  // the chat falls back to the pre-compression flat view.
  const { visibleRows, priorMessageCount, handoffCount } = useMemo(() => {
    const { messages, positions } = historyTimeline;
    const seedIdxs: number[] = [];
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!isClusterWorker && m.role === 'user' && !m.toolUse && (positions.get(m.id)?.handoffSeed || isHandoffSeed(m.content))) {
        seedIdxs.push(i);
      }
    }
    const withGaps = (items: ChatMessageType[]) => {
      const rows: ChatRow[] = historyGap ? [{ kind: 'history-gap', key: historyGap.key, gap: historyGap }] : [];
      for (const message of items) {
        const position = positions.get(message.id);
        if (position?.placeholder) rows.push({ kind: 'history-placeholder', key: message.id, message,
          height: position.height, before: position.before });
        else rows.push({ kind: 'message', key: message.id, message });
      }
      return rows;
    };
    if (seedIdxs.length === 0) {
      return { visibleRows: withGaps(messages), priorMessageCount: 0, handoffCount: 0 };
    }
    const lastSeedIdx = seedIdxs[seedIdxs.length - 1];
    // Prior region includes the last seed itself — the seed marks the
    // boundary, not the first message of the new session.
    const prior = messages.slice(0, lastSeedIdx + 1);
    const current = messages.slice(lastSeedIdx + 1);
    const pillRow: ChatRow = { kind: 'prior-sessions-pill', key: 'prior-sessions' };
    const rows: ChatRow[] = [
      pillRow,
      ...(priorSessionsExpanded
        ? withGaps(prior)
        : []),
      ...withGaps(current),
    ];
    return {
      visibleRows: rows,
      // Human-meaningful count — exclude tool_use pills from the label so
      // "12 messages" reflects conversational turns, not the raw row total
      // that would inflate on a turn with many Read/Grep calls.
      priorMessageCount: prior.filter((m) => !m.toolUse && !m.turnChanges).length,
      handoffCount: seedIdxs.length,
    };
  }, [historyTimeline, priorSessionsExpanded, isClusterWorker, historyGap?.before]);

  const tailRange: typeof defaultRangeExtractor = useCallback(range => {
    if (!pinnedClusterTail) return defaultRangeExtractor(range);
    // On mount the offset can still refer to the estimated head. Render the
    // tail's overscan anyway, then use the range once it reaches the tail.
    const end = range.count - 1;
    const start = Math.max(0, (range.endIndex === end ? range.startIndex : end) - range.overscan);
    return Array.from({ length: end - start + 1 }, (_, index) => start + index);
  }, [pinnedClusterTail]);
  const virtualizer = useVirtualizer({
    count: visibleRows.length,
    getScrollElement: () => scrollRef.current,
    // Per-row estimates. The old flat `() => 120` was badly wrong for most
    // rows — assistant markdown bubbles are typically 250–600px and tool
    // pills are ~36px, so scrolling an off-screen row into view caused a
    // `getTotalSize()` jump of hundreds of pixels that shifted every row's
    // `vi.start` mid-scroll (the jitter). Role-specific estimates shrink
    // the estimate-vs-real delta, which together with a higher `overscan`
    // lets most rows be pre-measured before the operator sees them.
    estimateSize: (index) => {
      const row = visibleRows[index];
      if (!row) return 120;
      if (row.kind === 'history-placeholder') return row.height;
      return row.kind === 'message' ? workerRowEstimate(row.message) : 44;
    },
    // Bumped from 6 to 16 so more off-screen rows get their real size
    // recorded before they enter the viewport during scroll-back, which
    // reduces residual jitter when the estimator is still off for a
    // particular row (long assistant answer, unexpectedly tall markdown).
    overscan: 16,
    rangeExtractor: tailRange,
    // Stable key so measurement caches follow the logical row even when a
    // sort re-orders the array. Without this, new `session_entry` insertions
    // (common post-handoff: seed bubble + tool_uses + assistant reply all
    // land at once) shift every item's index and attribute stale heights to
    // the wrong rows, leaving ghost gaps in the render.
    getItemKey: (index) => visibleRows[index]?.key ?? index,
  });
  // At the tail, this pane already pins its own scroll. Letting the
  // virtualizer also correct the offset on measurement moves it for a frame.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = pinnedClusterTail ? () => false : undefined;
  const virtualItems = virtualizer.getVirtualItems();
  const anchoredSuffix = pinnedClusterTail && (virtualItems[0]?.index ?? 0) > 0;
  const viewportTop = virtualizer.scrollOffset ?? 0;
  const viewportBottom = viewportTop + (virtualizer.scrollRect?.height ?? 0);
  const viewportItems = virtualItems.filter(item => item.end > viewportTop && item.start < viewportBottom);
  const viewportPage = nextWorkerViewportPage(viewportItems
    .map(item => historyTimeline.positions.get(visibleRows[item.index]?.key)), workerHistory.failedPages);
  const placeholderStatus = viewportItems.find(item => visibleRows[item.index]?.kind === 'history-placeholder')?.key;
  const { readVisible, viewportLoading } = workerHistory;
  useEffect(() => {
    if (viewportPage !== undefined && !viewportLoading) void readVisible(viewportPage);
  }, [viewportPage, viewportLoading, readVisible]);

  const totalSize = virtualizer.getTotalSize();
  preserveHistoryScroll.current = () => {
    const el = scrollRef.current;
    if (!el || pinnedToBottom.current || historyAnchor.current) return;
    const paneTop = el.getBoundingClientRect().top;
    for (const item of virtualizer.getVirtualItems()) {
      const row = visibleRows[item.index];
      if (row?.kind !== 'message' && row?.kind !== 'history-placeholder') continue;
      const box = el.querySelector(`[data-index="${item.index}"]`)?.getBoundingClientRect();
      if (box && box.bottom > paneTop) {
        historyAnchor.current = { key: row.key, offset: box.top - paneTop };
        break;
      }
    }
  };
  useLayoutEffect(() => {
    const anchor = historyAnchor.current;
    const el = scrollRef.current;
    if (!anchor || !el) return;
    const index = visibleRows.findIndex(row => row.key === anchor.key);
    if (index < 0) { historyAnchor.current = undefined; return; }
    const node = el.querySelector(`[data-index="${index}"]`);
    if (node) {
      el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset;
    } else {
      const planned = virtualizer.getOffsetForIndex(index, 'start')?.[0];
      if (planned !== undefined) el.scrollTop = planned - anchor.offset;
    }
  }, [visibleRows, totalSize, virtualizer]);

  // Phase 8 — HISTORY → ChatPanel scroll-and-flash. HistoryTab calls
  // store.flashChatMessage when the operator selects a row mapped to a chat
  // message id; we react by scrolling that row into view + applying a 2s
  // accent border. Effect re-runs when `at` is bumped so a second click on
  // the same row re-fires the flash.
  const [flashedKey, setFlashedKey] = useState<string | null>(null);
  const handledFlash = useRef<typeof flashTarget>(null);
  useEffect(() => {
    if (!flashTarget || flashTarget.jobId !== job.id || handledFlash.current === flashTarget) return;
    const idx = visibleRows.findIndex(
      (r) => r.kind === 'message' && r.message.id === flashTarget.messageId,
    );
    if (idx < 0) {
      if (!priorSessionsExpanded && displayMessages.some((m) => m.id === flashTarget.messageId)) setPriorSessionsExpanded(true);
      return;
    }
    handledFlash.current = flashTarget;
    historyAnchor.current = undefined;
    virtualizer.scrollToIndex(idx, { align: 'center' });
    setPinned(false);
    setFlashedKey(visibleRows[idx].key);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flashTarget, job.id, priorSessionsExpanded, visibleRows]);

  useEffect(() => {
    if (!flashedKey) return;
    const timer = window.setTimeout(() => setFlashedKey(null), 2000);
    return () => window.clearTimeout(timer);
  }, [flashedKey, flashTarget]);

  // Track scroll-position mode (pinned vs. detached). 40px slack so small
  // jitter doesn't flip us out of pinned-mode. The jump-to-bottom button
  // uses a separate, larger threshold (200px) so it only appears once the
  // operator has meaningfully scrolled up to read history, not on a few
  // pixels of drift from a re-measure.
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const end = Math.max(0, el.scrollHeight - el.clientHeight);
    const distanceFromBottom = end - el.scrollTop;
    // A resize can emit a scroll event during initial placement. The
    // operator's wheel, touch, keyboard and scrollbar gestures detach first.
    if (!isClusterWorker || !pinnedToBottom.current || lastPinnedEnd.current === end) setPinned(distanceFromBottom < 40);
    setShowJumpToBottom(distanceFromBottom > 200);
  };

  const handleJumpToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight - el.clientHeight, behavior: 'smooth' });
    // Pre-set pinned and hide the button so the UI reflects intent
    // immediately; onScroll will re-confirm once the smooth scroll lands.
    setPinned(true);
    setShowJumpToBottom(false);
  };

  // Preserve scroll position when earlier pages prepend content above. Capture
  // scrollHeight before the click; after the new messages land and re-render,
  // shift scrollTop by the growth delta so the operator stays anchored on
  // whatever they were reading. Without this the view snaps to the top.
  const preScrollHeight = useRef<number | null>(null);
  const handleLoadEarlier = () => {
    if (!onLoadEarlier || loadingEarlier) return;
    preScrollHeight.current = scrollRef.current?.scrollHeight ?? null;
    setPinned(false);
    setLoadingEarlier(true);
    onLoadEarlier();
    // Self-clear after a second — responses are fast (local file read / in-mem
    // queue pop) and a stuck spinner would hide a legit retry opportunity.
    window.setTimeout(() => setLoadingEarlier(false), 1000);
  };

  useLayoutEffect(() => {
    if (preScrollHeight.current === null) return;
    const el = scrollRef.current;
    if (!el) return;
    const delta = el.scrollHeight - preScrollHeight.current;
    if (delta > 0) el.scrollTop = el.scrollTop + delta;
    preScrollHeight.current = null;
  }, [job.sessionChat, job.messages]);

  // Auto-scroll pinned-to-bottom. Keyed on `virtualizer.getTotalSize()` (which
  // changes on new messages AND on row re-measurements — including streaming
  // deltas inside an existing row, because @tanstack/react-virtual's internal
  // ResizeObserver re-measures and bumps totalSize, forcing a re-render) plus
  // `displayMessages.length` as belt-and-suspenders. Uses imperative
  // `scrollTop = scrollHeight - clientHeight` rather than
  // `virtualizer.scrollToIndex`, because the latter computes a target offset
  // from cached row sizes that can be stale while `measureElement` is still
  // settling on the growing row's real height — that stale-offset jump is the
  // streaming-jitter we saw before. `scrollHeight` is always the DOM's real
  // current content height, so the scroll correction is atomic with the paint.
  // Belt: a ResizeObserver catches any height change that didn't round-trip
  // through React state (defensive — shouldn't be necessary in practice).
  useLayoutEffect(() => {
    if (!followRequest) return;
    // Voice selection/send is the same intent as JUMP TO BOTTOM, including
    // when this panel was already mounted and detached while reading history.
    preScrollHeight.current = null;
    setPinned(true);
    setShowJumpToBottom(false);
    const el = scrollRef.current;
    if (el) pinScroll(el);
  }, [job.id, followRequest, setPinned]);
  useLayoutEffect(() => {
    if (!pinnedToBottom.current) return;
    const el = scrollRef.current;
    if (el) pinScroll(el);
  }, [totalSize, visibleRows.length, pinnedClusterTail]);

  useEffect(() => {
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el || !inner) return;
    const ro = new ResizeObserver(() => {
      if (!pinnedToBottom.current) return;
      pinScroll(el);
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  // Unpin the instant the operator starts a scroll-up gesture. `onScroll`
  // alone races with the streaming-content ResizeObserver: within the same
  // frame the observer can read `pinnedToBottom=true` and yank the scroll
  // back to bottom before the browser's scroll event has fired to flip the
  // flag. Wheel / touchstart / key-based scroll intents arrive *before* the
  // scroll itself, so unpinning here wins the race. We only unpin on upward
  // intent (negative wheel delta, scrolling keys) — downward wheel that
  // lands back at the bottom is then re-pinned by onScroll's < 40px check.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      historyAnchor.current = undefined;
      if (e.deltaY < 0) setPinned(false);
    };
    const onTouchStart = () => {
      historyAnchor.current = undefined;
      setPinned(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(e.key) && e.target === el) {
        historyAnchor.current = undefined;
      }
      if (e.key === 'PageUp' || e.key === 'ArrowUp' || e.key === 'Home') {
        setPinned(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.target === el && e.offsetX >= el.clientWidth) {
        historyAnchor.current = undefined;
        setPinned(false);
      }
    };
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('keydown', onKeyDown);
    };
  }, [setPinned]);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
    {presentation === 'workbench' && <SkillActivityIndicator workflowId={job.id} clusterId={clusterId} />}
    <div
      style={{
        flex: 1,
        minHeight: 0,
        overflow: 'clip',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
    <div role="status" aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>{toolsAnnouncement && <span key={toolsAnnouncement.id}>{toolsAnnouncement.text}</span>}</div>
    <div
      ref={scrollRef}
      onScroll={onScroll}
      data-help="chat.panel"
      style={{
        flex: 1,
        overflowY: 'auto',
        overflowAnchor: isClusterWorker ? 'none' : undefined,
        padding: '16px 20px',
        position: 'relative',
        zIndex: 5,
      }}
    >
      {visibleRows.length === 0 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
          <span className="display-font" style={{ fontSize: '12px', color: 'var(--color-fg-muted)', letterSpacing: '2px' }}>
            {isClusterWorker && workerHistory.before === undefined && workerHistory.failed !== null
              ? 'Loading saved turns…' : 'Send a message to begin'}
          </span>
        </div>
      )}
      {job.hasEarlierSessionHistory && onLoadEarlier && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '8px 0 12px' }}>
          <span data-help="chat.load-earlier" style={{ display: 'inline-flex' }}>
          <button
            onClick={handleLoadEarlier}
            disabled={loadingEarlier}
            className="display-font"
            style={{
              background: 'transparent',
              border: '1px solid var(--color-fg-muted)',
              color: 'var(--color-fg-muted)',
              padding: '6px 14px',
              fontSize: '11px',
              letterSpacing: '1.5px',
              cursor: loadingEarlier ? 'default' : 'pointer',
              opacity: loadingEarlier ? 0.5 : 1,
            }}
          >
            {loadingEarlier ? 'LOADING…' : '↑ LOAD EARLIER MESSAGES'}
          </button>
          </span>
        </div>
      )}
      {workerHistory.failed === null && (
        <button type="button" data-help="chat.load-earlier" className="display-font" onClick={workerHistory.retry}>
          Could not load saved turns. Retry
        </button>
      )}
      <div ref={innerRef} style={{ height: pinnedClusterTail && !anchoredSuffix ? undefined : totalSize, width: '100%', maxWidth: presentation === 'chat' ? '860px' : undefined, margin: presentation === 'chat' ? '0 auto' : undefined, position: 'relative' }}>
        <div style={anchoredSuffix ? { position: 'absolute', bottom: 0, width: '100%' } : undefined}>
        {virtualItems.map((vi) => {
          const row = visibleRows[vi.index];
          if (!row) return null;
          return (
            <div
              key={row.key}
              ref={row.kind === 'history-placeholder' ? undefined : virtualizer.measureElement}
              data-index={vi.index}
              style={{
                ...(pinnedClusterTail
                  ? { minHeight: row.kind === 'history-placeholder' ? row.height : undefined }
                  : { position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vi.start}px)` }),
                // Phase 8 — flash highlight when HistoryTab selected the
                // matching event. Border-only so layout doesn't shift.
                ...(flashedKey === row.key
                  ? {
                      outline: '2px solid var(--color-accent-primary)',
                      outlineOffset: '-2px',
                      transition: 'outline-color 0.4s ease',
                    }
                  : {}),
              }}
            >
              {row.kind === 'prior-sessions-pill' ? (
                <PriorSessionsSection
                  messageCount={priorMessageCount}
                  handoffCount={handoffCount}
                  expanded={priorSessionsExpanded}
                  onToggle={() => setPriorSessionsExpanded((v) => !v)}
                />
              ) : row.kind === 'history-gap' ? (
                <div data-help="chat.load-earlier" style={{ padding: '6px 12px', textAlign: 'center' }}>
                  <button type="button" className="display-font" aria-disabled={workerHistory.pending !== undefined}
                    onClick={() => {
                      if (workerHistory.pending !== undefined) return;
                      setPinned(false);
                      if (row.gap.before > 0) void workerHistory.load(row.gap.before);
                      else if (cachedEarlier) {
                        preserveHistoryScroll.current();
                        setCachedOpened({ workflowId: job.id, at: cachedEarlier.at });
                      }
                    }}>
                    {workerHistory.pending === row.gap.before ? 'Loading earlier turns…'
                      : workerHistory.failed === row.gap.before ? 'Retry loading earlier turns' : 'Show earlier turns'}
                  </button>
                </div>
              ) : row.kind === 'history-placeholder' ? (
                row.key === placeholderStatus && (
                  <div style={{ height: Math.min(row.height, 44), display: 'grid', placeItems: 'center' }}>
                    {workerHistory.failedPages.has(row.before)
                      ? <button type="button" onClick={() => workerHistory.retryPage(row.before)}>Retry loading saved turns</button>
                      : <span role="status" style={{ color: 'var(--color-fg-muted)' }}>Loading saved turns…</span>}
                  </div>
                )
              ) : row.message.turnChanges ? (
                <div data-help="chat.turn-changes" style={{ padding: '4px 12px' }}>
                  <CheckpointActions workflowId={job.id} cwd={job.config.workingDirectory} busy={!!job.busy}
                    entry={{ seq: row.message.eventSeq ?? 0, category: 'checkpoint', label: 'Turn changes', checkpointSeq: row.message.turnChanges.checkpointSeq, checkpointRef: row.message.turnChanges.fromRef, summary: `before this turn (${row.message.turnChanges.fileCount} files)` }}
                    turn={{ endRef: row.message.turnChanges.toRef, fileCount: row.message.turnChanges.fileCount, added: row.message.turnChanges.added, removed: row.message.turnChanges.removed, binaryFiles: row.message.turnChanges.binaryFiles, paths: row.message.turnChanges.paths, pathsTruncated: row.message.turnChanges.pathsTruncated, otherWriters: row.message.turnChanges.otherWriters, skippedLargeFiles: row.message.turnChanges.skippedLargeFiles }} />
                </div>
              ) : (
                <>
                  <ChatMessage
                    message={row.message}
                    jobId={job.id}
                    jobCwd={presentation === 'chat' ? undefined : job.config.workingDirectory}
                    writtenFiles={writtenFiles}
                    animate={!isClusterWorker}
                    onCancelQueued={onCancelQueued}
                    onMakeTask={onMakeTaskFromPeer}
                    presentation={presentation}
                    onEditMessage={onEditMessage}
                    onRetryMessage={onRetryMessage}
                    retryText={retryAnchor?.messageId === row.message.id ? retryAnchor.text : undefined}
                    retryAttachments={retryAnchor?.messageId === row.message.id ? retryAnchor.attachments : undefined}
                  />
                  {row.message.savedTextLength && row.message.eventSeq !== undefined && (
                    <button type="button" data-help="chat.saved-text" style={{ margin: '0 12px 12px' }}
                      onClick={() => setSavedText({ workflowId: job.id, seq: row.message.eventSeq! })}>
                      Read full saved message
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
        </div>
      </div>
    </div>
      {savedText?.workflowId === job.id && (
        <SavedChatTextDialog cwd={job.config.workingDirectory} workflowId={job.id} seq={savedText.seq}
          onClose={() => setSavedText(undefined)} />
      )}
      {showJumpToBottom && (
        <button
          type="button"
          onClick={handleJumpToBottom}
          data-help="chat.jump-to-bottom"
          title="Jump to latest message"
          className="display-font"
          style={{
            position: 'absolute',
            bottom: '16px',
            right: '20px',
            padding: '6px 12px',
            border: '1px solid var(--color-accent-primary-dim)',
            borderRadius: '3px',
            background: 'var(--color-bg)',
            color: 'var(--color-accent-primary)',
            cursor: 'pointer',
            fontSize: '10px',
            letterSpacing: '1.5px',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.4)',
            zIndex: 10,
          }}
        >
          ↓ NEWEST
        </button>
      )}
      {/* NATIVE_COMPACTION_PLAN Phase 3 — CLI-grade compaction takeover. While
          the Native worker is mid-summarization (native_compacting → cleared on
          native_compacted / failure / cancel), the whole chat area dims behind a
          prominent "Compacting conversation…" overlay so the tab reads as "busy
          compacting, not working on your task": distinct from the small
          ctx_action divider. Composer send is greyed separately in TerminalInput. */}
      {job.compacting && (
        <div
          data-help="chat.compacting"
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 20,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '14px',
            background: 'color-mix(in srgb, var(--color-bg) 82%, transparent)',
            backdropFilter: 'blur(2px)',
          }}
        >
          <div
            className="display-font"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              fontSize: '14px',
              letterSpacing: '2px',
              color: 'var(--color-accent-primary)',
            }}
          >
            <span
              aria-hidden
              style={{
                width: '16px',
                height: '16px',
                border: '2px solid var(--color-accent-primary-dim)',
                borderTopColor: 'var(--color-accent-primary)',
                borderRadius: '50%',
                animation: 'arco-spin 0.8s linear infinite',
              }}
            />
            COMPACTING CONVERSATION…
          </div>
          <div style={{ fontSize: '11px', letterSpacing: '1px', color: 'var(--color-fg-muted)', textAlign: 'center', maxWidth: '320px' }}>
            {typeof job.compactingFoldedTurns === 'number'
              ? `Folding ${job.compactingFoldedTurns} turn${job.compactingFoldedTurns === 1 ? '' : 's'} into a summary. This tab is busy compacting: not working on your task.`
              : 'Folding earlier history into a summary. This tab is busy compacting: not working on your task.'}
          </div>
        </div>
      )}
    </div>
    </div>
  );
}
