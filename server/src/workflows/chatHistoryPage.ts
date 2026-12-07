import { formatContextAction, operatorQuestionChatRow, questionMessageId, reviewArtifactChatRow } from '@arco/shared';
import type { ChatMessage, PrimaryPhase, ServerMessage } from '@arco/shared';
import { getHeadSeq, streamWorkflowEvents } from '../workflowStore.js';

const TURNS_PER_PAGE = 16;
export const WORKER_CHAT_PAGE_BYTES = 2 * 1024 * 1024;
const ROW_BYTES = WORKER_CHAT_PAGE_BYTES / 4;
const PAGE_ROWS = 256;
const PAGE_BUDGET = WORKER_CHAT_PAGE_BYTES - 4096;
// Match the live chat character cap. Escaped text can reach the wire limit
// sooner. The smaller limit guarantees space for JSON and row metadata.
const INLINE_TEXT_LIMIT = 256 * 1024;
const SAFE_TEXT_LENGTH = 80 * 1024;
const TEXT_PART_LENGTH = 32 * 1024;


type StoredEvent = ServerMessage & { seq: number; eventTs?: number };

interface Turn {
  from: number;
  timestamp?: number;
  rows: ChatMessage[];
  bytes: number;
  partial: boolean;
  started?: boolean;
}

export interface WorkerChatPage {
  rows: ChatMessage[];
  /** Half-open sequence range scanned for this response. */
  from: number;
  before: number;
  oldestTurnAt?: number;
  newestTurnAt?: number;
  turnStarts: { seq: number; at: number }[];
  /** The oldest turn continues before this page. */
  continued?: boolean;
}

// Project a saved turn without invoking the live WS handler. Old turn events
// must never update the active composer, activity counters or question state.
function turnProjection(turn: Turn, reviews: WeakMap<ChatMessage, string>) {
  const append = (row: ChatMessage) => {
    boundRow(row);
    turn.rows.push(row);
    turn.bytes += rowBytes(row);
    return row;
  };
  const replace = (row: ChatMessage, patch: Partial<ChatMessage>) => {
    turn.bytes -= rowBytes(row);
    Object.assign(row, patch);
    boundRow(row);
    turn.bytes += rowBytes(row);
  };
  const streams = new Map<PrimaryPhase, ChatMessage>();
  const tools = new Set<string>();
  let turnStartedAt: number | undefined;
  let parentTurnId: string | undefined;
  let previousSpeed: Extract<ServerMessage, { type: 'primary_complete' }>['genSpeed'];
  const project = (event: StoredEvent) => {
    const { seq, eventTs } = event;
    const add = (role: ChatMessage['role'], content: string, fields: Partial<ChatMessage> = {}) => {
      const row: ChatMessage = {
        id: `history-${seq}`, role, content,
        timestamp: eventTs ?? turnStartedAt ?? turn.timestamp ?? 0,
        eventSeq: seq, isStreaming: false, ...fields,
      };
      if ((content.length > INLINE_TEXT_LIMIT || (content.length > SAFE_TEXT_LENGTH
        && Buffer.byteLength(JSON.stringify(content)) > ROW_BYTES - 4096)) && savedEventText(event) === content) {
        row.savedTextLength = content.length;
        row.content = content.slice(0, textBoundary(content, 4096));
      }
      return append(row);
    };
    switch (event.type) {
      case 'user_message_echo':
        if (event.kind === 'steer') streams.delete('passthrough');
        add('user', event.content, {
          ...(event.clientMessageId ? { id: event.clientMessageId } : {}),
          timestamp: event.timestamp || eventTs || 0,
          attachments: event.attachments, automaticKind: event.automaticKind,
          handoffSourceKey: event.handoffSourceKey, queueKind: event.kind,
        });
        break;
      case 'primary_turn_started':
        turnStartedAt = event.startedAt;
        turn.timestamp = event.startedAt;
        turn.started = true;
        parentTurnId = `turn-${event.workflowId}-${seq}`;
        streams.clear();
        break;
      case 'primary_text': {
        const open = streams.get(event.phase);
        if (open && !open.savedTextLength && turn.rows.includes(open)
          && open.content.length + event.text.length <= SAFE_TEXT_LENGTH) {
          replace(open, { content: open.content + event.text, eventEndSeq: seq });
        } else {
          const row = add('assistant', event.text, {
            id: `primary-${event.workflowId}-${event.phase}-${seq}`, phase: event.phase,
            parentTurnId, turnStartedAt, eventEndSeq: seq,
          });
          streams.set(event.phase, row);
        }
        break;
      }
      case 'primary_tool_use': {
        const id = event.toolUseId ?? event.itemId;
        if (!id || !tools.has(id)) streams.clear();
        if (id && !tools.has(id) && event.provider === 'antigravity-cli' && event.tool === 'invoke_subagent') {
          let input: unknown = {};
          try { input = JSON.parse(event.input || '{}'); } catch { /* Details may be absent. */ }
          add('assistant', '', { id: `gemini-subagent::${id}`, toolUse: { tool: event.tool, toolUseId: id, input } });
        }
        if (id) {
          tools.add(id);
          if (tools.size > 500) tools.delete(tools.values().next().value!);
        }
        break;
      }
      case 'primary_complete':
        streams.delete(event.phase);
        previousSpeed = event.genSpeed;
        break;
      case 'primary_turn_ended':
        streams.clear();
        if (turnStartedAt && event.endedAt > turnStartedAt) {
          const seconds = (event.endedAt - turnStartedAt) / 1000;
          const minutes = Math.floor(seconds / 60);
          const remainder = (seconds % 60).toFixed(1);
          const speed = previousSpeed && previousSpeed.decodeTokens > 0 && previousSpeed.decodeMs >= 50
            ? previousSpeed.decodeTokens * 1000 / previousSpeed.decodeMs : null;
          add('system', `[TURN · ${minutes ? `${minutes}m ` : ''}${remainder}s${speed === null ? '' : ` · ${speed < 10 ? speed.toFixed(1) : Math.round(speed)} tok/s`}]`, { timestamp: event.endedAt });
        }
        parentTurnId = undefined;
        turnStartedAt = undefined;
        previousSpeed = undefined;
        break;
      case 'turn_cancelled':
        streams.clear();
        add('system', `[TURN CANCELLED: ${event.reason}]`);
        break;
      case 'ctx_action':
        if (event.action !== 'turn_notice') {
          streams.clear();
          add('ctx-divider', formatContextAction(event.action, event.trigger, event.detail));
        }
        break;
      case 'conversation_changed':
        streams.clear();
        add('system', event.note);
        break;
      case 'handoff_artifact_ready':
        if (!event.error && !event.cancelled) {
          streams.clear();
          add('system', `[HANDOFF SAVED] ${event.artifactName}`);
        }
        break;
      case 'handoff_complete': {
        streams.clear();
        const count = event.archived.turnCount;
        add('system', event.draft
          ? '[HANDOFF] Session rotated. Review the draft and send it when ready.'
          : `[HANDOFF] Session rotated: previous session archived (${count} turn${count === 1 ? '' : 's'}). New session ready.`,
        { timestamp: event.completedAt });
        break;
      }
      case 'operator_question': {
        streams.clear();
        const question = event.question;
        const existing = turn.rows.find(row => row.id === questionMessageId(question.requestId));
        if (existing) {
          if (existing.operatorQuestion?.status === 'pending' || question.status !== 'pending') {
            replace(existing, operatorQuestionChatRow(question, existing.eventSeq));
          }
        } else append({ ...operatorQuestionChatRow(question, seq), historicalQuestion: true });
        break;
      }
      case 'review_artifact_ready': {
        streams.clear();
        const row = append(reviewArtifactChatRow(event, seq));
        if (!event.error && event.artifactName) reviews.set(row, event.artifactName);
        break;
      }
      case 'system_notice':
        streams.clear();
        add('system', event.content, { authRecovery: event.authRecovery });
        break;
      case 'peer_message_sent':
        streams.clear();
        add('peer-sent', event.contentPreview, {
          id: `peer-sent-${event.msgId}`, peerFullContent: event.content,
          senderWorkflowId: event.from, senderDisplayName: event.to.slice(0, 8),
          targetWorkflowId: event.to, turnStartedAt,
        });
        break;
      case 'peer_message_received':
        streams.clear();
        add('peer-received', event.content, {
          id: `peer-recv-${event.msgId}`, senderWorkflowId: event.from,
          senderDisplayName: event.fromName, turnStartedAt,
        });
        break;
      case 'turn_changes':
        if (event.fileCount > 0) {
          streams.clear();
          add('system', '', { id: `turn-changes-${event.checkpointSeq}`, timestamp: event.timestamp, turnChanges: event });
        }
        break;
    }
  };
  return project;
}

const TRUNCATION = '\n[Chat row truncated. The full record remains in saved history.]';
function capText(text: string): string {
  if (text.length <= SAFE_TEXT_LENGTH) return text;
  return text.slice(0, textBoundary(text, SAFE_TEXT_LENGTH - TRUNCATION.length)) + TRUNCATION;
}

function rowBytes(row: ChatMessage): number {
  return Buffer.byteLength(JSON.stringify(row)) + 1;
}

function boundRow(row: ChatMessage): void {
  if (row.content.length <= INLINE_TEXT_LIMIT && rowBytes(row) <= ROW_BYTES) return;
  // Path lists and tool input can be much larger than the display text.
  // Keep a readable receipt at the original position in the conversation.
  delete row.attachments;
  delete row.turnChanges;
  delete row.toolUse;
  delete row.authRecovery;
  delete row.peerFullContent;
  delete row.operatorQuestion;
  if (!row.content) row.content = 'Saved row details' + TRUNCATION;
  else if (row.content.length > INLINE_TEXT_LIMIT || rowBytes(row) > ROW_BYTES) row.content = capText(row.content);
}

function savedEventText(event: StoredEvent): string | undefined {
  switch (event.type) {
    case 'user_message_echo':
    case 'system_notice':
    case 'peer_message_received':
      return event.content;
    case 'primary_text':
      return event.text;
    case 'conversation_changed':
      return event.note;
    case 'peer_message_sent':
      return event.contentPreview;
  }
}

function textBoundary(text: string, position: number): number {
  const char = text.charCodeAt(position);
  const prior = text.charCodeAt(position - 1);
  return char >= 0xdc00 && char <= 0xdfff && prior >= 0xd800 && prior <= 0xdbff ? position - 1 : position;
}

export async function readWorkerChatText(cwd: string, workflowId: string, seq: number, part: number, signal?: AbortSignal) {
  if (!Number.isSafeInteger(seq) || seq < 1 || !Number.isSafeInteger(part) || part < 0) return;
  for await (const message of streamWorkflowEvents(cwd, workflowId, seq)) {
    signal?.throwIfAborted();
    const event = message as StoredEvent;
    if (event.seq !== seq) break;
    const content = savedEventText(event);
    if (content === undefined || part >= Math.ceil(content.length / TEXT_PART_LENGTH)) break;
    const start = textBoundary(content, part * TEXT_PART_LENGTH);
    const end = textBoundary(content, Math.min(content.length, (part + 1) * TEXT_PART_LENGTH));
    return { text: content.slice(start, end), parts: Math.ceil(content.length / TEXT_PART_LENGTH) };
  }
}

type ReviewReader = (name: string, bytes: number) => Promise<string | undefined>;

export async function readWorkerChatPage(
  cwd: string, workflowId: string, beforeSeq?: number, signal?: AbortSignal, readReview?: ReviewReader,
): Promise<WorkerChatPage> {
  const head = await getHeadSeq(cwd, workflowId);
  const before = Math.min(beforeSeq ?? head + 1, head + 1);
  // Skip older sealed segments when a page contains complete turn boundaries.
  // Widen the read for a turn straddling the lookbehind.
  for (let width = 4096; ; width *= 2) {
    const lower = Math.max(0, before - width);
    signal?.throwIfAborted();
    const result = await scanPage(cwd, workflowId, before, lower, signal);
    if (!result) continue;
    const { page, reviews } = result;
    await settleQuestions(cwd, workflowId, page, head, signal);
    let bytes = page.rows.reduce((total, row) => total + rowBytes(row), 0);
    while (bytes > PAGE_BUDGET && page.rows.length > 1) {
      bytes -= rowBytes(page.rows.shift()!);
      page.from = page.rows[0].eventSeq!;
      page.continued = true;
    }
    if (readReview) {
      for (const row of page.rows) {
        const artifact = reviews.get(row);
        const available = Math.min(READ_REVIEW_BYTES, Math.floor((PAGE_BUDGET - bytes) / 6));
        if (!artifact || available < 1024) continue;
        signal?.throwIfAborted();
        const body = await readReview(artifact, available);
        if (!body) continue;
        const expanded = { ...row, content: `${row.content}\n\n${body}` };
        const growth = rowBytes(expanded) - rowBytes(row);
        if (bytes + growth <= PAGE_BUDGET) {
          row.content = expanded.content;
          bytes += growth;
        }
      }
    }
    return page;
  }
}

const READ_REVIEW_BYTES = 64 * 1024;

async function settleQuestions(cwd: string, workflowId: string, page: WorkerChatPage, head: number, signal?: AbortSignal): Promise<void> {
  const pending = new Map(page.rows.filter(row => row.operatorQuestion?.status === 'pending').map(row => [row.id, row]));
  if (!pending.size) return;
  for await (const message of streamWorkflowEvents(cwd, workflowId, page.from)) {
    signal?.throwIfAborted();
    if ((message as StoredEvent).seq > head || !pending.size) break;
    if (message.type !== 'operator_question' || message.question.status === 'pending') continue;
    const id = questionMessageId(message.question.requestId);
    const row = pending.get(id);
    if (!row || (message as StoredEvent).seq < (row.eventSeq ?? 0)) continue;
    Object.assign(row, operatorQuestionChatRow(message.question, row.eventSeq));
    boundRow(row);
    pending.delete(id);
  }
}

function newTurn(from: number, timestamp?: number): Turn {
  return { from, timestamp, rows: [], bytes: 0, partial: false };
}

async function scanPage(cwd: string, workflowId: string, before: number, lower: number, signal?: AbortSignal) {
  const reviews = new WeakMap<ChatMessage, string>();
  const turns: Turn[] = [];
  let turn = newTurn(lower);
  let project = turnProjection(turn, reviews);
  let retainedBytes = 0;
  let retainedRows = 0;
  let continuation = lower > 0;
  for await (const message of streamWorkflowEvents(cwd, workflowId, lower)) {
    signal?.throwIfAborted();
    const event = message as StoredEvent;
    if (event.seq >= before) break;
    // An echo supplies the start for legacy events. A subsequent execution
    // can start without an ordinary echo when it drains queued input.
    const ordinaryEcho = event.type === 'user_message_echo' && !event.kind && event.automaticKind !== 'subagent';
    const nextExecution = event.type === 'primary_turn_started' && (turn.started || turn.timestamp === undefined);
    if (ordinaryEcho || nextExecution) {
      turns.push(turn);
      retainedBytes += turn.bytes;
      retainedRows += turn.rows.length;
      turn = newTurn(event.seq, ordinaryEcho ? event.timestamp || event.eventTs : undefined);
      project = turnProjection(turn, reviews);
    }
    project(event);

    // Whole turns are preferred. A large turn alone returns its latest rows
    // and an exclusive cursor at the next row so no portion is unreachable.
    while (turn.rows.length > PAGE_ROWS || turn.bytes > PAGE_BUDGET) {
      turn.bytes -= rowBytes(turn.rows.shift()!);
      turn.partial = true;
    }
    while (turns.length && (turns.length >= TURNS_PER_PAGE || retainedBytes + turn.bytes > PAGE_BUDGET
      || retainedRows + turn.rows.length > PAGE_ROWS || turn.partial)) {
      const discarded = turns.shift()!;
      retainedBytes -= discarded.bytes;
      retainedRows -= discarded.rows.length;
      continuation = false;
    }
  }
  if (continuation) return undefined;
  turns.push(turn);
  const oldest = turns[0];
  const page: WorkerChatPage = {
    rows: turns.flatMap(t => t.rows),
    from: oldest.partial ? oldest.rows[0].eventSeq! : oldest.from,
    before,
    oldestTurnAt: turns.find(t => t.timestamp !== undefined)?.timestamp,
    newestTurnAt: turns.findLast(t => t.timestamp !== undefined)?.timestamp,
    turnStarts: turns.flatMap(t => t.timestamp === undefined ? [] : [{ seq: t.from, at: t.timestamp }]),
    ...(oldest.partial ? { continued: true } : {}),
  };
  return { page, reviews };
}
