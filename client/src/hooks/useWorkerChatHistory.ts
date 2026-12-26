import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage } from '@arco/shared';
import { orderConversation } from '../utils/eventTranscript';
import { isHandoffSeed } from '../utils/handoffSeeds';

const DEFAULT_TURNS = 20;
const LOCAL_PAGE_TURNS = 16;

interface TurnStart {
  seq?: number;
  at: number;
}
const RECENT_PAGES = 2;
const REVISITED_PAGES = 4;

interface Range {
  from: number;
  before: number;
}

interface Page extends Range {
  rows: ChatMessage[];
  newestTurnAt?: number;
  turnStarts: (TurnStart & { seq: number })[];
}

interface IndexedPage extends Range {
  turnStarts: TurnStart[];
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
  before: number;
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

const SAVED_ROW_CUT = '[Chat row truncated. The full record remains in saved history.]';

// A cached reply normally holds the text of every saved reply inside its
// sequence range, and those saved rows are dropped as copies. A browser that
// missed records while a turn was open (a reconnect that replayed nothing)
// kept appending later text to the same row, so its range grew across turns
// whose text it never received. Its text is then two runs: one that follows
// the row's first record, and one that ends at its last record. The saved
// rows inside the range are kept, and the cached row is cut to the text they
// do not supply: text older than the first saved row stays at the row's
// start, and text newer than the last saved row follows them, still
// streaming when the row was. Text is left out only where a saved row is
// found to hold it; where the two runs cannot be told apart, all of it stays.
function withoutBorrowedRange(group: ChatMessage[], saved: ReadonlySet<ChatMessage>): ChatMessage[] {
  let pieces: Map<ChatMessage, ChatMessage[]> | undefined;
  // A saved row the server shortened cannot be compared with cached text.
  const cut = (row: ChatMessage) => !!row.savedTextLength || row.content.endsWith(SAVED_ROW_CUT);
  for (let i = 0; i < group.length; i++) {
    const cached = group[i];
    const end = extent(cached);
    if (saved.has(cached) || cached.savedTextLength || end === cached.eventSeq) continue;
    const inside: ChatMessage[] = [];
    for (let j = i + 1; j < group.length && group[j].eventSeq! <= end; j++) {
      if (saved.has(group[j]) && extent(group[j]) <= end) inside.push(group[j]);
    }
    const text = cached.content;
    let cursor = 0;
    if (!inside.some(row => {
      if (cut(row)) return false;
      const at = text.indexOf(row.content, cursor);
      if (at >= 0) cursor = at + row.content.length;
      return at < 0;
    })) continue;
    const top = Math.max(...inside.map(extent));
    const startCovered = inside[0].eventSeq === cached.eventSeq;
    // The run after the row's first record. With the row's start loaded it
    // is a prefix of the saved text. Otherwise it runs up to the first saved
    // row found whole, or cannot be told from the later run.
    let next = startCovered ? 0 : inside.findIndex(row => !cut(row) && text.includes(row.content));
    const anchored = next >= 0;
    cursor = anchored && !startCovered ? text.indexOf(inside[next].content) : 0;
    let before = text.slice(0, cursor);
    for (; anchored && next < inside.length && !cut(inside[next]); next++) {
      const part = inside[next].content;
      if (text.startsWith(part, cursor)) { cursor += part.length; continue; }
      let same = 0;
      while (cursor + same < text.length && same < part.length && text[cursor + same] === part[same]) same++;
      cursor += same;
      next++;
      break;
    }
    // The run that ends at the row's last record: what follows the last
    // saved row found whole, or the end of the last saved row.
    let after = text.slice(cursor);
    let found = -1;
    let from = cursor;
    let previous: ChatMessage | undefined = inside[next - 1];
    let lead = '';
    for (const row of inside.slice(Math.max(next, 0))) {
      const at = cut(row) ? -1 : text.indexOf(row.content, from);
      if (at >= 0) {
        if (found < 0) lead = previous?.content.endsWith(text.slice(cursor, at)) ? '' : text.slice(cursor, at);
        from = found = at + row.content.length;
      } else if (found < 0) previous = row;
    }
    const last = inside[inside.length - 1];
    if (found >= 0) after = lead + text.slice(found);
    else if (anchored && !cut(last)) after = after.slice(textOverlap(last.content, after));
    const kept: ChatMessage[] = [];
    if (end === top) {
      // Every later record is inside the saved rows; only older text is new.
      if (!anchored) before = text;
      after = '';
    }
    if (before.trim()) kept.push({ ...cached, content: before, eventEndSeq: cached.eventSeq, isStreaming: false });
    if (end > top && (after.trim() || cached.isStreaming)) {
      kept.push({ ...cached, id: `${cached.id}::after-${top}`, content: after, eventSeq: top + 1, eventEndSeq: end });
    }
    (pieces ??= new Map()).set(cached, kept);
  }
  return pieces ? group.flatMap(row => pieces.get(row) ?? [row]) : group;
}

export function mergeWorkerHistory(live: ChatMessage[], earlier: ChatMessage[]): ChatMessage[] {
  if (!earlier.length) return live;
  const other = new Map<string, ChatMessage>();
  const replies = new Map<string, ChatMessage[]>();
  const saved = new Set(earlier);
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
  // The log can record one message more than once under a later sequence,
  // for example mail announced again after a restart. An id is one row in the
  // pane, so keep the first record. Two rows sharing an id leave stale copies
  // of the row painted over the conversation.
  const merged: ChatMessage[] = [];
  const placed = new Map<string, number>();
  for (const row of other.values()) {
    const at = placed.get(row.id);
    if (at === undefined) placed.set(row.id, merged.push(row) - 1);
    else if ((row.eventSeq ?? Infinity) < (merged[at].eventSeq ?? Infinity)) merged[at] = row;
  }
  const inOrder = (a: ChatMessage, b: ChatMessage) => a.eventSeq! - b.eventSeq! || extent(b) - extent(a)
    || Number(b.isStreaming) - Number(a.isStreaming) || b.content.length - a.content.length;
  for (const group of replies.values()) {
    group.sort(inOrder);
    const rows = withoutBorrowedRange(group, saved);
    if (rows !== group) rows.sort(inOrder);
    let current: ChatMessage | undefined;
    for (const row of rows) {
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
  return { from: page.from, before: page.before, turnStarts: page.turnStarts, positions: page.rows.map(row => ({
    row: { id: row.id, role: row.role, content: turnStamp(row) ? row.content : '', isStreaming: false, timestamp: row.timestamp,
      eventSeq: row.eventSeq, turnStartedAt: row.turnStartedAt, queueKind: row.queueKind },
    height: workerRowEstimate(row),
    handoffSeed: row.role === 'user' && isHandoffSeed(row.content),
  })) };
}

export function clipWorkerPage(page: Page, remaining: number) {
  const oldest = page.turnStarts.at(-remaining);
  const from = Math.max(page.from, oldest?.seq ?? page.from);
  // A page can begin inside its oldest turn. Count a turn only when the page
  // includes its start, and keep paging through it until the window is full.
  const completed = page.turnStarts.filter(turn => turn.seq >= from).length;
  const done = from === 0 || completed === remaining;
  return { page: { ...page, from, rows: page.rows.filter(row => row.eventSeq! >= from) }, completed, done };
}

/** The view's turn limit applies after the transcript sources are combined. */
export function workerConversationWindow(
  rows: ChatMessage[], savedStarts: TurnStart[], activeAt?: number,
  opened?: TurnStart, jumpId?: string,
) {
  const startsBySeq = new Map<number, TurnStart>();
  const startsByTime = new Map<number, TurnStart>();
  for (const row of rows) {
    if (row.role !== 'user' || row.queued || row.queueKind || row.automaticKind === 'subagent' || row.toolUse) continue;
    const start = { seq: row.eventSeq, at: row.turnStartedAt ?? row.timestamp };
    if (start.seq !== undefined) startsBySeq.set(start.seq, start);
    else startsByTime.set(start.at, start);
  }
  const savedTimes = new Set(savedStarts.map(start => start.at));
  for (const start of savedStarts) if (start.seq !== undefined) startsBySeq.set(start.seq, { ...start });
  // An execution can begin from queued input without a new ordinary prompt.
  // Live replies carry the provider start before the saved page is available.
  let lastStart: TurnStart | undefined;
  let lastExecution: number | undefined;
  for (const row of rows) {
    if (row.role === 'user' && !row.queueKind) {
      lastStart = row.eventSeq === undefined ? startsByTime.get(row.timestamp) : startsBySeq.get(row.eventSeq);
    }
    const at = row.role === 'assistant' && !row.toolUse ? row.turnStartedAt : undefined;
    if (at === undefined || at === lastExecution) continue;
    if (!savedTimes.has(at)) {
      if (lastStart) {
        if (lastStart.seq === undefined) startsByTime.delete(lastStart.at);
        lastStart.at = at;
        if (lastStart.seq === undefined) startsByTime.set(at, lastStart);
      } else {
        const key = Number(row.parentTurnId?.split('-').at(-1));
        const seq = row.eventSeq !== undefined && Number.isSafeInteger(key) && key > 0 && key <= row.eventSeq
          ? key : row.eventSeq;
        const start = { seq, at };
        if (seq === undefined) startsByTime.set(at, start);
        else startsBySeq.set(seq, start);
      }
    }
    lastStart = undefined;
    lastExecution = at;
  }
  // Session-only and cached prompts sometimes have no seq. Exact timestamp
  // matches share the saved turn. Distinct legacy prompts remain navigable.
  const sequenced = [...startsBySeq.values()].sort((a, b) => a.seq! - b.seq!);
  for (const start of sequenced) startsByTime.delete(start.at);
  const turns = [...sequenced, ...startsByTime.values()].sort((a, b) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0));
  const defaultFloor = Math.max(0, turns.length - DEFAULT_TURNS);
  const recent = new Set(turns.slice(defaultFloor));
  const atOrBefore = (starts: TurnStart[], n: number, key: 'at' | 'seq') => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (starts[mid][key]! <= n) low = mid + 1;
      else high = mid;
    }
    return starts[low - 1];
  };
  const owner = (row: ChatMessage) => {
    if (row.eventSeq !== undefined && sequenced.length) return atOrBefore(sequenced, row.eventSeq, 'seq');
    return atOrBefore(turns, row.turnStartedAt ?? row.timestamp, 'at');
  };
  const jump = jumpId ? rows.find(row => row.id === jumpId) : undefined;
  const jumpTurn = jump && owner(jump);
  const earlier = opened ? turns.filter(turn => turn.at < opened.at) : turns.slice(0, defaultFloor);
  const messages = rows.filter(row => {
    if (row === jump || row.isStreaming || (row.operatorQuestion?.status === 'pending' && !row.historicalQuestion)) return true;
    const turn = owner(row);
    if (turn && (turn === jumpTurn || recent.has(turn))) return true;
    if (activeAt !== undefined && (row.turnStartedAt === activeAt
      || turn && turn === atOrBefore(turns, activeAt, 'at'))) return true;
    if (opened && (opened.seq !== undefined && row.eventSeq !== undefined
      ? row.eventSeq >= opened.seq : row.timestamp >= opened.at)) return true;
    return !turn;
  });
  return { messages, before: turns[defaultFloor]?.seq, earlier: earlier[Math.max(0, earlier.length - LOCAL_PAGE_TURNS)] };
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
  const preserve = useRef(preserveScroll);
  preserve.current = preserveScroll;

  useEffect(() => {
    setPending(undefined);
    setFailed(undefined);
    setFailedPages(new Set());
    setViewportLoading(false);
    if (!ready || !enabled) return;
    const controller = new AbortController();
    void (async () => {
      let before: number | undefined;
      let remaining = DEFAULT_TURNS;
      let head = 0;
      const automatic: IndexedPage[] = [];
      const recent: Page[] = [];
      const publish = (automaticComplete: boolean) => {
        preserve.current();
        setHistory(previous => ({
          source, before: head, automaticComplete, automatic, recent,
          opened: previous?.source === source ? previous.opened : [],
          revisited: previous?.source === source ? previous.revisited : [],
        }));
      };
      try {
        while (!controller.signal.aborted) {
          const response = await readWorkerPage(cwd, workflowId, before, controller.signal);
          if (controller.signal.aborted) return;
          if (before === undefined) head = response.before;
          const { page, completed, done } = clipWorkerPage(response, remaining);
          remaining -= completed;
          if (page.from < page.before) {
            automatic.push(indexWorkerPage(page));
            if (recent.length < RECENT_PAGES) recent.push(page);
          }
          if (done) {
            // Keep cached live content interactive while assembling the saved
            // window. Publish once so older rows cannot shift the pane twice.
            publish(true);
            return;
          }
          before = page.from;
          // Let the virtualized chat paint and accept input between pages.
          await new Promise(resolve => window.setTimeout(resolve, 0));
        }
      } catch {
        if (!controller.signal.aborted) {
          if (automatic.length) publish(false);
          setFailed(null);
        }
      }
    })();
    return () => {
      controller.abort();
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
    let from = current.before;
    let rows: ChatMessage[] = [];
    for (const [before, position] of indexed) {
      from = Math.min(from, position.from);
      const page = bodies.get(before);
      if (page) rows = mergeWorkerHistory(page.rows.filter(row => row.eventSeq! >= position.from), rows);
      positions.push({ ...position, loaded: !!page });
    }
    return { from, rows, positions, starts: positions.flatMap(page => page.turnStarts) };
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

  const readJump = useCallback(async (id: string, seq: number, signal: AbortSignal) => {
    try {
      const page = await readWorkerPage(cwd, workflowId, seq + 1, signal);
      return page.rows.find(row => row.id === id);
    } catch {
      return undefined;
    }
  }, [cwd, workflowId]);
  const earliest = visible?.from ?? current?.before;
  const opened = current?.opened.reduce<IndexedPage | undefined>((oldest, page) =>
    !oldest || page.from < oldest.from ? page : oldest, undefined);
  return {
    rows: visible?.rows, positions: visible?.positions, starts: visible?.starts,
    before: current?.automaticComplete ? earliest : undefined, head: current?.before,
    opened: opened && { seq: opened.from, at: opened.turnStarts[0]?.at ?? opened.positions[0]?.row.timestamp ?? -Infinity },
    pending, failed, load, readJump, retry: () => setRetry(value => value + 1),
    readVisible, viewportLoading, failedPages, retryPage: (before: number) => setFailedPages(previous => {
      const next = new Set(previous);
      next.delete(before);
      return next;
    }),
  };
}
