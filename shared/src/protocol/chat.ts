// ── Chat row types ──

import type { TurnChangesMessage } from './checkpoints.js';
import type { ReviewArtifactReadyMessage } from './reviews.js';
import type { OperatorQuestionState } from './operatorQuestions.js';
import type { AuthRecoveryContext } from './models.js';
import type { PrimaryPhase } from './providers.js';

export type AutomaticMessageKind = 'nudge' | 'auto-pickup' | 'research' | 'subagent';

export interface ChatMessage {
  /** Saved source key for this handoff seed; absent when linking failed. */
  handoffSourceKey?: string;
  id: string;
  // docs/PROTOCOL_CLUSTER.md - peer-sent / peer-received are synthetic
  // role variants the cluster code injects when the WS dispatcher sees a
  // peer_message_sent / peer_message_received event. They render as colored
  // blocks in ChatPanel (color hashed from senderWorkflowId) and never
  // round-trip to the server. Persisted in localStorage like every other
  // chat row, so a reload preserves the visual peer-message timeline.
  role: 'user' | 'assistant' | 'system' | 'peer-sent' | 'peer-received' | 'ctx-divider';
  content: string;
  peerFullContent?: string; // sent mail body; absent for older preview-only records
  automaticKind?: AutomaticMessageKind;
  authRecovery?: AuthRecoveryContext;
  operatorQuestion?: OperatorQuestionState;
  operatorQuestionError?: string;
  historicalQuestion?: boolean;
  isStreaming: boolean;
  // Phase 2 — sender identity for peer-* rows. `senderWorkflowId` is hashed
  // by the renderer to pick a stable color per sender. `senderDisplayName`
  // is the cluster's display-name policy result (8-char wfid prefix today).
  senderWorkflowId?: string;
  senderDisplayName?: string;
  // For peer-sent rows: the recipient's full workflowId so the chat renderer
  // can look up the recipient's current displayName + role from the cluster
  // store. Without this, peer-sent rows can only show the wfid prefix as the
  // "sent to" label.
  targetWorkflowId?: string;
  workerId?: string;
  phase?: PrimaryPhase;
  attachments?: string[];
  timestamp: number;
  // Operator sent this mid-turn and it's waiting in the server's interjection
  // queue. Cleared when the matching entry appears in sessionChat (Claude
  // has actually processed it). Rendered with a `[QUEUED]` pill.
  queued?: boolean;
  // Phase 4 — operator's intent for a queued message. 'steer' is "do this
  // now / change direction"; 'follow-up' is "after the current task lands."
  // Drives the queue-strip pill label. Phases 5–7 wire real mid-turn
  // delivery for steer per provider; Phase 4 ships visible/rebindable only.
  // Absent on non-queued chat rows.
  queueKind?: 'steer' | 'follow-up' | 'interrupt';
  // When set, this row renders as a compact tool-call pill instead of a chat
  // bubble. Sourced from Claude session JSONL tool_use blocks so the operator
  // sees what the agent did between text turns (and can click through to any
  // file the tool touched). `content` stays empty for pill rows.
  toolUse?: {
    tool: string;
    input: unknown;
    filePath?: string;
    toolUseId: string;
  };
  // Client render marker grouping all text from one primary turn, including
  // segments separated by peer messages, tools or steering. Plan capture can
  // reassemble the reply without including the intervening peer content.
  parentTurnId?: string;
  // Persisted render anchors from the workflow event log. Sequence orders
  // local events; sender timestamps do not establish receive order.
  eventSeq?: number;
  eventEndSeq?: number;
  /** Saved text that exceeds the scrollback row budget is readable in parts. */
  savedTextLength?: number;
  turnStartedAt?: number;
  turnChanges?: TurnChangesMessage;
}

export function formatContextAction(actionType: string, triggerType: string, detailText?: string): string {
  const triggerLabel: Record<string, string> = {
    'operator': 'operator',
    'auto-threshold': 'auto-threshold',
    'model': 'model',
    'recovery': 'recovery',
    'api': 'anthropic',
  };
  const actionLabel: Record<string, string> = {
    'clear_thinking': 'clear thinking',
    'clear_tool_uses': 'clear tool uses',
    'compact': 'compact',
    'sandbox_redirect': 'sandbox redirect',
    'first_edit_gate': 'first edit gate',
    'prune_orphan_tool_use': 'prune orphan tool_use',
    'scrub_empty_text_blocks': 'scrub empty text blocks',
    'strip_trailing_thinking': 'strip trailing thinking',
    'system_delta': 'system prompt update appended',
    'tool_set_change': 'tool set change appended',
    'thinking_dropped_by_api': 'thinking dropped by API',
    'strip_thinking_binding_mismatch': 'strip thinking (binding mismatch)',
  };
  const action = actionLabel[actionType] ?? actionType;
  const trigger = triggerLabel[triggerType] ?? triggerType;
  const detail = detailText ? ` · ${detailText}` : '';
  return `${action} (${trigger})${detail}`;
}

export const questionMessageId = (requestId: string) => `operator-question-${requestId}`;

export function operatorQuestionChatRow(question: OperatorQuestionState, eventSeq?: number): ChatMessage {
  const content = `[${question.provider.toUpperCase()} QUESTION · ${question.status}] `
    + question.questions.map(q => q.question).join('\n');
  return { id: questionMessageId(question.requestId), role: 'system', content,
    operatorQuestion: question, timestamp: question.createdAt, isStreaming: false, eventSeq };
}

export function reviewArtifactChatRow(event: ReviewArtifactReadyMessage, eventSeq?: number): ChatMessage {
  return { id: `review-${event.reviewId}`, role: 'system',
    content: event.error ? `[REVIEW] Failed: ${event.error}` : `[REVIEW ${event.verdict ?? 'DONE'}] ${event.artifactName}`,
    timestamp: event.completedAt, isStreaming: false, eventSeq };
}
