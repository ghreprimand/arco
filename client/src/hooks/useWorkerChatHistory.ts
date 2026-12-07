import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage } from '@arco/shared';
import { orderConversation } from '../utils/eventTranscript';
import { isHandoffSeed } from '../utils/handoffSeeds';

const AUTOMATIC_HISTORY_MS = 24 * 60 * 60 * 1000;
const RECENT_PAGES = 2;
const HISTORY_PROGRESS_MS = 1_000;
const REVISITED_PAGES = 4;

interface Range {
  from: number;
  before: number;
}

interface Page extends Range {
  rows: ChatMessage[];
  newestTurnAt?: number;
  turnStarts: { seq: number; at: number }[];
}

interface IndexedPage extends Range {
  positions: { row: ChatMessage; height: number; handoffSeed: boolean }[];
}

export interface HistoryPosition {
  before: number;
  height: number;
  handoffSeed: boolean;
  placeholder: boolean;
  loaded: boolean;
}

interface History {
  source: string;
  automaticComplete: boolean;
  automatic: IndexedPage[];
  opened: IndexedPage[];
  recent: Page[];
  revisited: Page[];
}

export interface ConversationGap {
  before: number;
  key: string;
}

function mergeRanges(ranges: Range[], next: Range): Range[] {
  const merged: Range[] = [];
  for (const range of [...ranges, { from: next.from, before: next.before }].sort((a, b) => a.from - b.from)) {
    const prior = merged.at(-1);
    if (prior && range.from <= prior.before) prior.before = Math.max(prior.before, range.before);
    else merged.push({ ...range });
  }
  return merged;
}

function turnStamp(row: ChatMessage): string | undefined {
  if (row.role === 'system' && row.content.length <= 80 && row.content.startsWith('[TURN · ') && row.content.endsWith(']')) {
    return `turn:${row.timestamp}:${row.content}`;
  }
}

function rowKey(row: ChatMessage): string {
  if (row.operatorQuestion) return row.id;
  if (row.role === 'system' && row.content.startsWith('[REVIEW')) {
    return `review:${row.timestamp}:${row.content.split('\n', 1)[0]}`;
  }
  return row.eventSeq === undefined ? row.id : `${row.role}:${row.eventSeq}`;
}

// Longest suffix of the first fragment which is a prefix of the second.
// Delimiters are unnecessary, so an arbitrary transcript string is safe.
function textOverlap(left: string, right: string): number {
  const size = Math.min(left.length, right.length);
  if (!size) return 0;
  const prefix = new Uint32Array(size);
  for (let i = 1, match = 0; i < size; i++) {
    while (match && right[i] !== right[match]) match = prefix[match - 1];
    if (right[i] === right[match]) match++;
    prefix[i] = match;
  }
  let match = 0;
  for (let i = left.length - size; i < left.length; i++) {
    while (match && left[i] !== right[match]) match = prefix[match - 1];
    if (left[i] === right[match]) match++;
  }
  return match;
}

const extent = (row: ChatMessage) => row.eventEndSeq ?? row.eventSeq ?? 0;

export function mergeWorkerHistory(live: ChatMessage[], earlier: ChatMessage[]): ChatMessage[] {
  if (!earlier.length) return live;
  const other = new Map<string, ChatMessage>();
  const replies = new Map<string, ChatMessage[]>();
  // Old cached duration rows lack an event sequence. Match only that format
  // by its timestamp and text, keeping the cached row ID for the viewport.
  const savedStamps = new Map<string, number>();
  for (const row of earlier) {
    const stamp = turnStamp(row);
    if (stamp && row.eventSeq !== undefined) savedStamps.set(stamp, row.eventSeq);
  }
  for (const message of [...earlier, ...live]) {
    const stamp = message.eventSeq === undefined ? turnStamp(message) : undefined;
    const eventSeq = stamp ? savedStamps.get(stamp) : undefined;
    const row = eventSeq === undefined ? message : { ...message, eventSeq };
    if (row.role === 'assistant' && !row.toolUse && row.eventSeq !== undefined) {
      const phase = row.phase ?? 'passthrough';
      const group = replies.get(phase) ?? [];
      group.push(row);
      replies.set(phase, group);
      continue;
    }
    const key = rowKey(row);
    const prior = other.get(key);
    if (row.operatorQuestion && prior?.operatorQuestion) {
      const state = row.operatorQuestion.status === 'pending' && prior.operatorQuestion.status !== 'pending' ? prior : row;
      const eventSeq = Math.min(prior.eventSeq ?? Infinity, row.eventSeq ?? Infinity);
      other.set(key, { ...state, eventSeq: Number.isFinite(eventSeq) ? eventSeq : undefined });
    } else if (prior?.savedTextLength && row.content.length < prior.savedTextLength) {
      continue;
    } else if (!key.startsWith('review:') || !prior || prior.content.length <= row.content.length) {
      other.set(key, row);
    }
  }
  const merged: ChatMessage[] = [...other.values()];
  for (const group of replies.values()) {
    group.sort((a, b) => a.eventSeq! - b.eventSeq! || extent(b) - extent(a) || Number(b.isStreaming) - Number(a.isStreaming) || b.content.length - a.content.length);
    let current: ChatMessage | undefined;
    for (const row of group) {
      if (!current) { current = row; continue; }
      if (row.eventSeq! <= extent(current)) {
        if (current.savedTextLength || row.savedTextLength) {
          const saved = current.savedTextLength ? current : row;
          const other = current === saved ? row : current;
          if (other.eventSeq === saved.eventSeq && other.content.length >= saved.savedTextLength!) current = other;
          else {
            current = saved;
            if (extent(other) > extent(saved)) merged.push(other);
          }
          continue;
        }
        if (extent(row) <= extent(current)) {
          if (row.isStreaming && extent(row) === extent(current)) current = { ...current, isStreaming: true };
          continue;
        }
        const overlap = textOverlap(current.content, row.content);
        if (overlap) {
          current = { ...current, content: current.content + row.content.slice(overlap),
            eventEndSeq: extent(row), isStreaming: row.isStreaming };
          continue;
        }
      }
      merged.push(current);
      current = row;
    }
    if (current) merged.push(current);
  }
  return merged;
}

function retainWorkerPage<T extends Range>(pages: T[], page: T, limit: number): T[] {
  return [...pages.filter(prior => prior.before !== page.before), page].slice(-limit);
}

export function workerRowEstimate(row: ChatMessage): number {
  if (row.toolUse) return 36;
  if (row.role === 'system') return 44;
  if (row.role === 'user') return 80;
  return Math.max(90, Math.min(640, 70 + Math.floor(row.content.length / 3)));
}

export function indexWorkerPage(page: Page): IndexedPage {
  return { from: page.from, before: page.before, positions: page.rows.map(row => ({
    row: { id: row.id, role: row.role, content: turnStamp(row) ? row.content : '', isStreaming: false, timestamp: row.timestamp,
      eventSeq: row.eventSeq, turnStartedAt: row.turnStartedAt, queueKind: row.queueKind },
    height: workerRowEstimate(row),
    handoffSeed: row.role === 'user' && isHandoffSeed(row.content),
  })) };
}

export function clipWorkerPage(page: Page, cutoff: number | undefined): { page: Page; reachedCutoff: boolean } {
  if (cutoff === undefined) return { page, reachedCutoff: false };
  const older = page.turnStarts.findLastIndex(turn => turn.at < cutoff);
  if (older < 0) return { page, reachedCutoff: false };
  const from = Math.max(page.from, page.turnStarts[older + 1]?.seq ?? page.before);
  return { page: { ...page, from, rows: page.rows.filter(row => row.eventSeq! >= from) }, reachedCutoff: true };
}

export function placeWorkerHistoryRows(messages: ChatMessage[], indexed: (IndexedPage & { loaded: boolean })[]) {
  const positions = new Map<string, HistoryPosition>();
  if (!indexed.length) return { messages, positions };
  const retained = new Map<string, ChatMessage>();
  for (const row of messages) {
    retained.set(row.id, row);
    if (row.eventSeq !== undefined) retained.set(`${row.role}:${row.eventSeq}`, row);
    const stamp = turnStamp(row);
    if (stamp) retained.set(stamp, row);
  }
  const placeholders: ChatMessage[] = [];
  for (const page of indexed) {
    for (const { row, height, handoffSeed } of page.positions) {
      if (row.eventSeq! < page.from) continue;
      const stamp = turnStamp(row);
      const cached = retained.get(row.id) ?? retained.get(`${row.role}:${row.eventSeq}`) ?? (stamp ? retained.get(stamp) : undefined);
      if (page.loaded && !cached) continue;
      if (!cached && !positions.has(row.id)) placeholders.push(row);
      positions.set(cached?.id ?? row.id, { before: page.before, height, handoffSeed, placeholder: !cached, loaded: page.loaded });
    }
  }
  return { messages: placeholders.length ? orderConversation([...messages, ...placeholders]) : messages, positions };
}

export function nextWorkerViewportPage(positions: Iterable<HistoryPosition | undefined>, failed: ReadonlySet<number>): number | undefined {
  // Request the pages a viewport can keep resident. Large viewports may
  // straddle more pages and scrolling then shifts this window.
  const pages = new Map<number, boolean>();
  for (const position of positions) {
    if (!position || pages.has(position.before)) continue;
    pages.set(position.before, position.loaded);
    if (pages.size === REVISITED_PAGES) break;
  }
  for (const [before, loaded] of pages) if (!loaded && !failed.has(before)) return before;
}

export function workerHistoryGaps(rows: ChatMessage[], ranges: Range[]): Map<string, ConversationGap> {
  const gaps = new Map<string, ConversationGap>();
  const head = ranges.at(-1)?.before;
  if (head === undefined) return gaps;
  // Real fetched ranges are the only evidence of coverage. A retained row can
  // place a button in context but cannot certify that an interval was read.
  const older = rows.filter(row => row.eventSeq !== undefined && row.eventSeq < head);
  let checkedThrough = 0;
  let index = 0;
  for (const row of older) {
    const seq = row.eventSeq!;
    while (index < ranges.length && ranges[index].before <= seq) {
      checkedThrough = ranges[index++].before;
    }
    const range = ranges[index];
    if (range && seq >= range.from) {
      if (range.from > checkedThrough) {
        gaps.set(row.id, { before: range.from, key: `gap-before-range-${range.before}` });
      }
      checkedThrough = range.before;
    } else if (row.role === 'user' && !row.queueKind && seq > checkedThrough) {
      gaps.set(row.id, { before: seq, key: `gap-${row.id}` });
    }
  }
  return gaps;
}

async function readWorkerPage(cwd: string, workflowId: string, before: number | undefined, signal: AbortSignal): Promise<Page> {
  const query = new URLSearchParams({ path: cwd, workflowId, view: 'worker-chat' });
  if (before !== undefined) query.set('beforeSeq', String(before));
  const response = await fetch(`/api/workflows/events?${query}`, { signal });
  if (!response.ok) throw new Error('Cannot load saved turns');
  const page: Page = await response.json();
  if (!Number.isSafeInteger(page.from) || !Number.isSafeInteger(page.before)
    || page.from < 0 || page.from >= page.before || (before !== undefined && page.before !== before)
    || !Array.isArray(page.rows) || !Array.isArray(page.turnStarts)) throw new Error('Cannot read saved turns');
  return page;
}

export function useWorkerChatHistory(
  workflowId: string, cwd: string, ready: boolean, enabled: boolean, preserveScroll: () => void,
) {
  const source = JSON.stringify([workflowId, cwd]);
  const [history, setHistory] = useState<History>();
  const [pending, setPending] = useState<number>();
  const [failed, setFailed] = useState<number | null>();
  const [failedPages, setFailedPages] = useState<Set<number>>(new Set());
  const [viewportLoading, setViewportLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const manualRequest = useRef<AbortController | null>(null);
  const viewportRequest = useRef<AbortController | null>(null);
  const hadHistory = useRef<string | undefined>(undefined);
  const preserve = useRef(preserveScroll);
  preserve.current = preserveScroll;

  useEffect(() => {
    setPending(undefined);
    setFailed(undefined);
    setFailedPages(new Set());
    setViewportLoading(false);
    if (!ready || !enabled) return;
    const controller = new AbortController();
    const refresh = hadHistory.current === source;
    let progressTimer: number | undefined;
    const clearProgressTimer = () => {
      window.clearTimeout(progressTimer);
      progressTimer = undefined;
    };
    void (async () => {
      let before: number | undefined;
      let cutoff: number | undefined;
      const automatic: IndexedPage[] = [];
      const recent: Page[] = [];
      const publish = (automaticComplete: boolean) => {
        clearProgressTimer();
        const indexedPages = [...automatic];
        const recentPages = [...recent];
        preserve.current();
        setHistory(previous => ({
          source, automaticComplete, automatic: indexedPages, recent: recentPages,
          opened: previous?.source === source ? previous.opened : [],
          revisited: previous?.source === source ? previous.revisited : [],
        }));
      };
      try {
        while (!controller.signal.aborted) {
          const response = await readWorkerPage(cwd, workflowId, before, controller.signal);
          if (controller.signal.aborted) return;
          if (cutoff === undefined && response.newestTurnAt !== undefined) cutoff = response.newestTurnAt - AUTOMATIC_HISTORY_MS;
          const { page, reachedCutoff } = clipWorkerPage(response, cutoff);
          if (page.from < page.before) {
            automatic.push(indexWorkerPage(page));
            if (recent.length < RECENT_PAGES) recent.push(page);
          }
          const done = page.from === 0 || reachedCutoff;
          if (done || (!refresh && automatic.length <= RECENT_PAGES)) {
            publish(done);
          } else if (!refresh && progressTimer === undefined) {
            // Publish older indexes at most once per interval, even if the next read stalls.
            progressTimer = window.setTimeout(() => publish(false), HISTORY_PROGRESS_MS);
          }
          if (done) {
            hadHistory.current = source;
            return;
          }
          before = page.from;
          // Let the virtualized chat paint and accept input between pages.
          await new Promise(resolve => window.setTimeout(resolve, 0));
        }
      } catch {
        if (!controller.signal.aborted) {
          if (progressTimer !== undefined) publish(false);
          setFailed(null);
        }
      }
    })();
    return () => {
      controller.abort();
      clearProgressTimer();
      manualRequest.current?.abort();
      manualRequest.current = null;
      viewportRequest.current?.abort();
      viewportRequest.current = null;
    };
  }, [source, workflowId, cwd, ready, enabled, retry]);

  const load = async (before: number) => {
    if (!ready || manualRequest.current) return;
    const controller = new AbortController();
    manualRequest.current = controller;
    setPending(before);
    setFailed(undefined);
    try {
      const page = await readWorkerPage(cwd, workflowId, before, controller.signal);
      if (controller.signal.aborted) return;
      preserve.current();
      setHistory(previous => previous?.source === source ? {
        ...previous,
        opened: [...previous.opened.filter(prior => prior.before !== page.before), indexWorkerPage(page)],
        revisited: retainWorkerPage(previous.revisited, page, REVISITED_PAGES),
      } : previous);
    } catch {
      if (!controller.signal.aborted) setFailed(before);
    } finally {
      if (!controller.signal.aborted) {
        setPending(undefined);
        manualRequest.current = null;
      }
    }
  };

  const current = enabled && history?.source === source ? history : undefined;
  const visible = useMemo(() => {
    if (!current) return undefined;
    const indexed = new Map([...current.opened, ...current.automatic].map(page => [page.before, page]));
    const bodies = new Map([...current.revisited, ...current.recent].map(page => [page.before, page]));
    const positions: (IndexedPage & { loaded: boolean })[] = [];
    let ranges: Range[] = [];
    let rows: ChatMessage[] = [];
    for (const [before, position] of indexed) {
      ranges = mergeRanges(ranges, position);
      const page = bodies.get(before);
      if (page) rows = mergeWorkerHistory(page.rows.filter(row => row.eventSeq! >= position.from), rows);
      positions.push({ ...position, loaded: !!page });
    }
    return { ranges, rows, positions };
  }, [current]);
  const readVisible = useCallback(async (before: number) => {
    if (!ready || !enabled || failedPages.has(before) || viewportRequest.current) return;
    const controller = new AbortController();
    viewportRequest.current = controller;
    setViewportLoading(true);
    try {
      const page = await readWorkerPage(cwd, workflowId, before, controller.signal);
      if (controller.signal.aborted) return;
      preserve.current();
      setHistory(previous => previous?.source === source
        ? { ...previous, revisited: retainWorkerPage(previous.revisited, page, REVISITED_PAGES) } : previous);
    } catch {
      if (!controller.signal.aborted) setFailedPages(previous => new Set([...previous, before]));
    } finally {
      if (viewportRequest.current === controller) {
        viewportRequest.current = null;
        setViewportLoading(false);
      }
    }
  }, [ready, enabled, failedPages, cwd, workflowId, source]);

  return {
    rows: visible?.rows, ranges: current?.automaticComplete ? visible?.ranges : undefined, positions: visible?.positions,
    pending, failed, load, retry: () => setRetry(value => value + 1),
    readVisible, viewportLoading, failedPages, retryPage: (before: number) => setFailedPages(previous => {
      const next = new Set(previous);
      next.delete(before);
      return next;
    }),
  };
}
