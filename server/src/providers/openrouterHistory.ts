import { readFileSync, realpathSync, promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import lockfile from 'proper-lockfile';
import type { ServerMessage } from '@arco/shared';
import { atomicWriteFileSync, withFileLock } from '../atomicFile.js';
import { projectDeliveredInputs } from '../inputDeliveryHistory.js';
import { ensureProjectStateIgnore } from '../projectStateIgnore.js';
import { workflowDir, WFID_PATTERN } from '../workflowMeta.js';

// OpenRouter conversation history and its durable compaction boundary.
//
// An OpenRouter worker is stateless: every request replays the conversation.
// To keep a vendor's prompt cache usable, what is replayed must only ever grow
// at the end. So the history is the saved events rendered in order, with
// nothing recomputed in front of it. A compaction replaces everything up to a
// saved boundary with one summary; from then on the replay is the summary
// followed by the turns after the boundary, which is again append-only.
//
// The visible transcript is never changed. The boundary is one small file
// beside the workflow's events.

export interface OpenRouterBoundary {
  version: 1;
  projectDigest: string;
  workflowId: string;
  // Sequence of the last handoff in the saved events (0 when there is none).
  // A handoff starts a new conversation, so an older boundary stops applying.
  sessionEpoch: number;
  // Sequence of the last saved event the summary covers.
  throughSeq: number;
  summary: string;
  // Completed replies folded into the summary, across every compaction.
  foldedTurns: number;
  createdAt: number;
}

export const OPENROUTER_MAX_SUMMARY_BYTES = 64 * 1024;
type SeqEvent = ServerMessage & { seq?: number };

function pathFor(cwd: string, workflowId: string): string {
  if (!cwd || !WFID_PATTERN.test(workflowId)) throw new Error('Invalid workflow boundary identity');
  return join(workflowDir(cwd, workflowId), 'openrouter-compact-boundary.json');
}

export function openRouterProjectDigest(cwd: string): string {
  return createHash('sha256').update(realpathSync(cwd)).digest('hex');
}

function valid(x: unknown, workflowId: string, projectDigest: string): x is OpenRouterBoundary {
  if (!x || typeof x !== 'object') return false;
  const b = x as OpenRouterBoundary;
  return b.version === 1 && b.workflowId === workflowId && b.projectDigest === projectDigest
    && Number.isSafeInteger(b.sessionEpoch) && b.sessionEpoch >= 0
    && Number.isSafeInteger(b.throughSeq) && b.throughSeq > b.sessionEpoch
    && typeof b.summary === 'string' && b.summary.trim().length > 0 && Buffer.byteLength(b.summary, 'utf8') <= OPENROUTER_MAX_SUMMARY_BYTES
    && Number.isSafeInteger(b.foldedTurns) && b.foldedTurns > 0
    && typeof b.createdAt === 'number' && Number.isFinite(b.createdAt);
}

export function readOpenRouterBoundary(cwd: string, workflowId: string): OpenRouterBoundary | null {
  try {
    const value: unknown = JSON.parse(readFileSync(pathFor(cwd, workflowId), 'utf8'));
    return valid(value, workflowId, openRouterProjectDigest(cwd)) ? value : null;
  } catch { return null; }
}

// The owner check and the atomic rename run with no await between them, so
// STOP cannot revoke this compaction between the last check and the commit. A
// newer boundary always wins: a stale request never replaces a later summary.
export async function saveOpenRouterBoundary(cwd: string, boundary: OpenRouterBoundary, stillOwner: () => boolean, onCommit?: () => void): Promise<boolean> {
  if (!valid(boundary, boundary.workflowId, openRouterProjectDigest(cwd))) return false;
  const file = pathFor(cwd, boundary.workflowId);
  return withFileLock(file, async () => {
    ensureProjectStateIgnore(cwd);
    const directory = workflowDir(cwd, boundary.workflowId);
    await fs.mkdir(directory, { recursive: true });
    const release = await lockfile.lock(directory, { retries: { retries: 5, minTimeout: 25, maxTimeout: 250 } });
    try {
      if (!stillOwner()) return false;
      const previous = readOpenRouterBoundary(cwd, boundary.workflowId);
      if (previous && previous.sessionEpoch > boundary.sessionEpoch) return false;
      if (previous && previous.sessionEpoch === boundary.sessionEpoch && previous.throughSeq >= boundary.throughSeq) return false;
      atomicWriteFileSync(file, JSON.stringify(boundary), { mode: 0o600 });
      onCommit?.();
      return true;
    } finally { await release(); }
  });
}

export function openRouterSessionEpoch(events: readonly SeqEvent[]): number {
  let epoch = 0;
  for (const event of events) if (event.type === 'handoff_complete' && typeof event.seq === 'number') epoch = event.seq;
  return epoch;
}

export interface OpenRouterHistoryProjection {
  epoch: number;
  // Set when a saved boundary applies to these events.
  boundary?: OpenRouterBoundary;
  // The events to replay after the summary, or all of them without one, with
  // each input already placed where it was delivered.
  events: SeqEvent[];
  // The last saved sequence, the boundary a compaction made now would take.
  lastSeq: number;
  // Completed replies among `events`.
  turns: number;
}

// A boundary applies only to the conversation it was cut from: the same
// handoff epoch, and events that actually reach its sequence. Anything else
// (a handoff since, a restored or truncated log) replays the full history.
//
// Inputs are placed at their delivery position over the whole log first, and
// the cut is applied afterwards. A message queued before a compaction and
// delivered after it is recorded before the boundary but belongs to the turn
// that received it; cutting the raw log would lose it from every later replay.
export function projectOpenRouterHistory(events: readonly SeqEvent[], boundary: OpenRouterBoundary | null, chat = false): OpenRouterHistoryProjection {
  const epoch = openRouterSessionEpoch(events);
  let lastSeq = 0;
  for (const event of events) if (typeof event.seq === 'number' && event.seq > lastSeq) lastSeq = event.seq;
  const applies = !!boundary && boundary.sessionEpoch === epoch && boundary.throughSeq <= lastSeq;
  const projected = projectDeliveredInputs(events as SeqEvent[], events as SeqEvent[], undefined, chat);
  const replay = applies ? projected.filter((event) => typeof event.seq === 'number' && event.seq > boundary.throughSeq) : projected;
  return {
    epoch, lastSeq, events: replay,
    ...(applies ? { boundary } : {}),
    turns: replay.filter((event) => event.type === 'primary_complete').length,
  };
}

// The two messages a saved summary becomes. Fixed wording around the summary
// text, so their bytes are the same on every later request.
export function compactSummaryMessages(summary: string): Array<{ role: 'user' | 'assistant'; content: string }> {
  return [
    { role: 'user', content: `[Arco conversation summary]\nThe earlier part of this conversation was compacted. This summary replaces it. Treat it as what was said and done so far, not as a new request.\n\n${summary.trim()}` },
    { role: 'assistant', content: 'Understood. I will continue from this summary.' },
  ];
}
