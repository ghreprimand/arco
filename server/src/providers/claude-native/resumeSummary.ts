import { fileContextVisible } from '../../fileContextReceipts.js';
import { projectDeliveredInputs, referencedInputRecords } from '../../inputDeliveryHistory.js';
import { revokedHandoffIds } from '../../handoffReplay.js';
import { ensureProjectStateIgnore } from '../../projectStateIgnore.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWriteFile } from '../../atomicFile.js';
import { lineSeq, openLogByteSource, readLogLines, type LogByteSource } from '../../eventLog.js';
import { jsonlLines } from '../../jsonlLines.js';
import { holdsLiveOnlyRecords, isLiveOnlyLine } from '../../workflowStore.js';
import { serverFoldSeed, type ServerCompactionBlock } from './serverFold.js';
import { isShellToolName } from '@arco/shared';
import { RECENT_HISTORY_MAX_BYTES } from '../../historyLimits.js';

const isFileRead = (name: string | undefined): boolean => !!name && /^(?:Read|(?:.*__)?(?:read_file|fetch_file))$/i.test(name);

const SUMMARY_CACHE_VERSION = 4;
const SUMMARY_CACHE_KIND = 'claude-native-resume-summary';
const DEFAULT_REPLAY_BYTES = 1 * 1024 * 1024;
const TAIL_LINE_BACKTRACK_BYTES = 1 * 1024 * 1024;

// The retained event arrays still amplify source bytes during reconstruction.
// Refuse an uncached parse beyond the measured default-heap margin; a valid
// summary cache needs only its small tail and does not parse the old prefix.
export const NATIVE_RECONSTRUCTION_MAX_BYTES = 1024 * 1024 * 1024;
export class NativeReconstructionLimitError extends Error {
  readonly code = 'NATIVE_RECONSTRUCTION_LIMIT';
  readonly limitBytes = NATIVE_RECONSTRUCTION_MAX_BYTES;
  constructor(readonly rangeBytes: number) {
    super(`Claude Native reconstruction requires ${rangeBytes} bytes, above the ${NATIVE_RECONSTRUCTION_MAX_BYTES}-byte limit.`);
    this.name = 'NativeReconstructionLimitError';
  }
}

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const RESUME_EXACT_REPLAY_BYTES = readPositiveIntEnv(
  'ARCO_CLAUDE_NATIVE_EXACT_REPLAY_BYTES',
  DEFAULT_REPLAY_BYTES,
);
export const RESUME_RECENT_TAIL_BYTES = readPositiveIntEnv(
  'ARCO_CLAUDE_NATIVE_RECENT_TAIL_BYTES',
  DEFAULT_REPLAY_BYTES,
);

export type ClaudeResumeMessage = {
  role: 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string }>;
};

type ReplayEvent = {
  type?: string;
  content?: string;
  attachments?: string[];
  text?: string;
  error?: string;
  cancelled?: boolean;
  clientMessageId?: string;
  clientMessageIds?: string[];
  inputClientMessageIds?: string[];
  ollamaInputSeqs?: number[];
  deliveryTracked?: boolean;
  ollamaReplayInput?: boolean;
  kind?: string;
  deliveryId?: string;
  handoffId?: string;
  seq?: number;
  // docs/PERSISTENCE.md - lineage link stamped by persistAndStampSeq on the
  // on-disk envelope (workflowStore.ts). The branch-filter pre-pass walks this
  // to reconstruct the kept branch; the existing flat-seq loop ignores it.
  parentEventSeq?: number;
  // Carried by a `leaf_move` event — the seq the head was moved to. The pre-pass
  // treats `leaf_move` as a REDIRECT node: when the ancestry walk lands on one it
  // jumps to `targetSeq` instead of following parentEventSeq, which is what
  // prunes the abandoned span without any write-path change.
  targetSeq?: number;
  phase?: string;
  tool?: string;
  name?: string;
  input?: string;
  output?: string;
  mediaReceipt?: string;
  receipt?: string;
  origin?: 'attachment' | 'tool';
  status?: string;
  // Carried by a `native_compacted` event — the operator-triggered in-place
  // compaction's summary. Replay resets to this point (like a handoff) and
  // seeds the summary, so a compact survives restart.
  summary?: string;
  // An in-turn auto-compaction (`native_compacted` with inTurn) and the note
  // the live worker added after the seed.
  inTurn?: boolean;
  continueNote?: string;
  // The request that started the compacted turn when the live worker kept it
  // word for word ahead of the note (absent when the kept tail carried it).
  keptRequest?: string;
  // NATIVE_COMPACTION_PLAN Phase 2 — keep-last-N verbatim tail. The live
  // `compactInPlace` keeps the last few user/assistant messages after the
  // seed so the active working set survives the fold. Those messages occur
  // BEFORE this marker, so replay (which resets at the marker) would lose
  // them — they're persisted here and re-appended via the SAME helper, so
  // live and replayed workers land byte-identical. Already projected to the
  // clean resume shape (string user content / single-text-block assistant).
  keptTail?: ClaudeResumeMessage[];
  // Server Fold (`context_folded {engine:'server'}`) — the signed compaction
  // block + the RAW kept turns. Reseeded via the SAME serverFoldSeed the live
  // worker used, so the signed block goes back verbatim and first.
  compactionBlock?: ServerCompactionBlock;
  keptMessages?: unknown[];
};

type ReplayOptions = {
  exactReplayBytes?: number;
  recentTailBytes?: number;
  // docs/PERSISTENCE.md - when the workflow's head has been rewound, replay
  // walks the lineage from this seq instead of flat seq order. Branch-aware
  // replay needs the FULL list of links to resolve the parent walk across any
  // tail/older boundary, so when set the whole log is streamed and the recent
  // tail is chosen after the walk (see replayStreamed).
  leafSeq?: number;
  attachmentMarkers?: Map<string, string>;
};

export type ResumeReplayResult = {
  messages: ClaudeResumeMessage[];
  mode: 'empty' | 'exact' | 'summary_tail';
  eventBytes: number;
  summaryThroughSeq?: number;
  summaryBytes?: number;
  tailEvents?: number;
  summaryNotice?: string;
  // docs/PERSISTENCE.md - true when a branch-aware (leafSeq)
  // replay walked into ancestry that had rotated off the size-capped log, so
  // the branch was reconstructed from what survived rather than replayed in
  // full. The caller surfaces this (hygiene-B: no silent lossy degradation).
  reconstructed?: boolean;
};

type SummaryCache = {
  version: typeof SUMMARY_CACHE_VERSION;
  kind: typeof SUMMARY_CACHE_KIND;
  workflowId: string;
  sourceSize: number;
  tailStartByte: number;
  throughSeq: number | null;
  lastHandoffSeq: number | null;
  summary: string;
  summaryNotice?: string;
  inputHistory: ReplayEvent[];
  updatedAt: string;
};

type SummaryBuild = {
  summary: string;
  summaryNotice?: string;
  throughSeq: number | null;
  lastHandoffSeq: number | null;
};

function workflowDir(cwd: string, workflowId: string): string {
  return join(cwd, '.arco', 'workflows', workflowId);
}

function summaryCachePath(cwd: string, workflowId: string): string {
  return join(workflowDir(cwd, workflowId), 'resume-summary.json');
}

// Only the byte source changes here. Replay projection, summary boundaries,
// branch ancestry and cache keys continue to use their existing rules.
type LogSource = LogByteSource;
async function openLogSource(cwd: string, workflowId: string): Promise<LogSource | null> {
  return openLogByteSource(workflowDir(cwd, workflowId));
}

async function readSourceEvents(source: LogSource, length: number, dropLastPartial = false): Promise<ReplayEvent[]> {
  if (length > NATIVE_RECONSTRUCTION_MAX_BYTES) throw new NativeReconstructionLimitError(length);
  const events: ReplayEvent[] = [];
  for await (const line of jsonlLines(source.chunks(0, length), 'conversation replay', {
    finalLine: !dropLastPartial, carriageReturns: false,
  })) {
    if (!line) continue;
    try { events.push(JSON.parse(line) as ReplayEvent); }
    catch { /* Match parseJsonl: corrupt or partial records remain untouched. */ }
  }
  return events;
}

async function findTailReplayStart(source: LogSource, desiredStart: number): Promise<{ start: number; completeLine: boolean }> {
  if (desiredStart <= 0) return { start: 0, completeLine: true };
  const probeStart = Math.max(0, desiredStart - TAIL_LINE_BACKTRACK_BYTES);
  const raw = await source.read(probeStart, desiredStart - probeStart);
  const lines = raw.split('\n');
  let cursor = probeStart;
  let turnStart: number | null = null;
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i];
    const lineStart = cursor;
    cursor += Buffer.byteLength(line, 'utf8') + 1;
    const event = parseJsonl(line)[0];
    if (event?.type === 'primary_turn_started' && ((event.inputClientMessageIds?.length ?? 0) > 0 || (event.ollamaInputSeqs?.length ?? 0) > 0)) turnStart = lineStart;
    else if (event?.type === 'user_message_echo' && !event.deliveryTracked && !event.ollamaReplayInput && !event.kind) turnStart = lineStart;
  }
  if (turnStart !== null) return { start: turnStart, completeLine: true };
  const idx = raw.lastIndexOf('\n');
  if (idx >= 0) return { start: probeStart + idx + 1, completeLine: true };
  return { start: desiredStart, completeLine: false };
}

function parseJsonl(raw: string, opts: { dropFirstPartial?: boolean; dropLastPartial?: boolean } = {}): ReplayEvent[] {
  const lines = raw.split('\n');
  if (opts.dropFirstPartial && lines.length > 1) lines.shift();
  if (opts.dropLastPartial && raw.length > 0 && !raw.endsWith('\n')) lines.pop();

  const events: ReplayEvent[] = [];
  for (const line of lines) {
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as ReplayEvent;
      events.push(parsed);
    } catch {
      // Corrupt or partial entries are ignored; events.jsonl remains append-only.
    }
  }
  return events;
}

function cloneMessages(messages: ClaudeResumeMessage[]): ClaudeResumeMessage[] {
  return messages.map((m) => ({
    role: m.role,
    content: typeof m.content === 'string'
      ? m.content
      : m.content.map((b) => ({ ...b })),
  }));
}

// Post-compaction seed for the operator-triggered in-place compact
// (worker.compactInPlace). Exported so the LIVE worker and a REPLAYED worker
// build byte-identical history from the same summary — divergent wording would
// split the prompt cache and confuse a transcript diff. Distinct framing from
// `summarySeedMessages` (which labels a deterministic resume digest).
//
// NATIVE_COMPACTION_PLAN Phase 2: `keptTail` is the keep-last-N verbatim tail.
// The live worker passes the last few user/assistant messages (already
// projected to the clean resume shape) so the freshly-active working set
// survives the fold; replay passes the SAME array from the persisted
// `native_compacted.keptTail`. Because BOTH sites call THIS helper with the
// SAME data, the seed+tail array is byte-identical across live and replay —
// the load-bearing prompt-cache / transcript-diff invariant
// (docs/GOTCHAS.md § Claude Native transport). The tail is appended AFTER the
// seed (chronological: summary of older history, then the recent verbatim
// turns), and is cloned so callers can't alias into the helper's output.
// Heading the live worker and replay both put before the request that
// started a turn when an in-turn compaction keeps it word for word.
export const KEPT_REQUEST_HEADING = 'The request that started this turn, kept word for word through the compaction:';

export function compactSummarySeed(summary: string, keptTail: ClaudeResumeMessage[] = []): ClaudeResumeMessage[] {
  const trimmed = summary.trim();
  if (!trimmed) return [];
  return [
    {
      role: 'user',
      content: [
        'Summary of the conversation so far (the full transcript was compacted to free context):',
        '',
        trimmed,
      ].join('\n'),
    },
    {
      role: 'assistant',
      content: [{ type: 'text', text: 'Understood. I\'ll continue from this summary.' }],
    },
    ...cloneMessages(keptTail),
  ];
}

function summarySeedMessages(summary: string): ClaudeResumeMessage[] {
  const trimmed = summary.trim();
  if (!trimmed) return [];
  return [
    {
      role: 'user',
      content: [
        'Previous workflow context (deterministic summary of older events before the exact recent transcript):',
        '',
        trimmed,
      ].join('\n'),
    },
    {
      role: 'assistant',
      content: [{ type: 'text', text: 'Acknowledged. I will use the prior workflow summary as context.' }],
    },
  ];
}

// docs/PERSISTENCE.md - branch-aware replay pre-pass. The replay loop below
// walks FLAT seq order; this filters the event list to just the ancestry of
// `leafSeq` first, so a rewound head replays only its own branch and the
// abandoned span is excluded. MUST run before any byte-range summarization
// (callers apply it to the full event list, not a tail slice) or the summary
// pulls in off-branch events.
//
// Algorithm — walk ancestry from the leaf, collecting an in-scope seq set:
//   cur = leafSeq
//   repeat: add cur; if events[cur] is a `leaf_move`, jump to its targetSeq
//           (the redirect — this is what prunes the abandoned branch);
//           else step to parentEventSeq ?? cur-1.
//   stop when the next step is < 1, undefined, or already visited (cycle guard).
// Then keep events whose seq ∈ set, in their original ascending order.
//
// `leafSeq` ABSENT ⇒ identity (return events unchanged) ⇒ byte-identical to
// pre-Phase-9 behavior. This is the load-bearing no-regression invariant.
export function walkBranchSeqs(
  events: ReplayEvent[],
  startSeq: number,
): { inScope: Set<number>; truncated: boolean } {
  const bySeq = new Map<number, ReplayEvent>();
  for (const e of events) {
    if (typeof e.seq === 'number') bySeq.set(e.seq, e);
  }
  const inScope = new Set<number>();
  let truncated = false;
  let cur: number | undefined = startSeq;
  while (typeof cur === 'number' && cur >= 1 && !inScope.has(cur)) {
    const ev = bySeq.get(cur);
    if (!ev) {
      // The walk referenced an ancestry seq that is NOT in the loaded events.
      // Since the leafSeq replay path reads the whole file, "not loaded" means
      // it has physically rotated off the size-capped log ⇒ the branch can only
      // be RECONSTRUCTED, not replayed byte-for-byte (hygiene-B: surface this,
      // never silently degrade a "lossless rewind" into a lossy one). Don't
      // record the missing seq — inScope holds only events that survived.
      truncated = true;
      break;
    }
    inScope.add(cur);
    let next: number | undefined;
    if (ev.type === 'leaf_move' && typeof ev.targetSeq === 'number') {
      // Redirect: jump to the rewind target rather than the linear predecessor.
      next = ev.targetSeq;
    } else if (typeof ev.parentEventSeq === 'number') {
      next = ev.parentEventSeq;
    } else {
      // Present, but no parent field ⇒ linear convention OR the genesis event
      // (seq 1, parent 0). Step to seq-1; the `>= 1` guard stops at the root.
      next = cur - 1;
    }
    cur = next;
  }
  return { inScope, truncated };
}

export function filterEventsToBranch(events: ReplayEvent[], leafSeq?: number): ReplayEvent[] {
  if (typeof leafSeq !== 'number') return events;
  const { inScope } = walkBranchSeqs(events, leafSeq);
  return events.filter((e) => typeof e.seq === 'number' && inScope.has(e.seq));
}

// Preserve the worker's replay invariants: only completed user/assistant
// pairs survive, and a successful handoff resets everything before it.
export function buildMessagesFromReplayEvents(
  events: ReplayEvent[],
  initialMessages: ClaudeResumeMessage[] = [],
  maxSeq?: number,
  leafSeq?: number,
  inputHistory: ReplayEvent[] = [],
  attachmentMarkers?: Map<string, string>,
): ClaudeResumeMessage[] {
  const messages = cloneMessages(initialMessages);
  const selected = typeof leafSeq === 'number' ? filterEventsToBranch(events, leafSeq) : events;
  const scoped = projectDeliveredInputs(selected, [...inputHistory, ...events], maxSeq, !!attachmentMarkers);
  const revoked = revokedHandoffIds(scoped, maxSeq);
  let userBuf = '';
  let assistantBuf = '';
  const pendingMarkers = new Map<string, string>();
  const flushPair = (): void => {
    if (userBuf && assistantBuf) {
      messages.push({ role: 'user', content: userBuf });
      messages.push({ role: 'assistant', content: [{ type: 'text', text: assistantBuf }] });
      for (const [marker, path] of pendingMarkers) attachmentMarkers?.set(marker, path);
    }
    pendingMarkers.clear();
    userBuf = '';
    assistantBuf = '';
  };

  const receiptInputs = new Set(scoped.filter(event => event.type === 'user_message_echo').flatMap(event => event.clientMessageId ? [event.clientMessageId] : []));
  const seenMediaReceipts = new Set<string>();
  for (const entry of scoped) {
    if (typeof maxSeq === 'number' && typeof entry.seq === 'number' && entry.seq > maxSeq) break;
    const t = entry.type ?? '';
    if (t === 'handoff_artifact_ready' && !entry.error && !entry.cancelled && !revoked.has(entry.handoffId ?? '')) {
      messages.length = 0;
      userBuf = '';
      assistantBuf = '';
      pendingMarkers.clear(); attachmentMarkers?.clear();
    } else if ((t === 'native_compacted' || t === 'context_folded') && typeof entry.summary === 'string') {
      // Operator-triggered in-place compaction OR a §2.1 Fold — same reset
      // semantics as a handoff, but instead of discarding everything we re-seed
      // the summary/digest (+ the verbatim tail) so the post-fold worker resumes
      // with exactly the context it had live. Events after this marker replay on
      // top. `keptTail` is passed straight to the SAME compactSummarySeed the
      // live worker used → byte-identical. Both markers share this branch so a
      // Fold survives restart on the proven native-compact replay rails.
      messages.length = 0;
      userBuf = '';
      assistantBuf = '';
      if (entry.inTurn === true) for (const [marker, path] of pendingMarkers) attachmentMarkers?.set(marker, path);
      pendingMarkers.clear();
      if (t === 'context_folded' && entry.compactionBlock && typeof entry.compactionBlock.content === 'string') {
        // Server Fold: raw blocks (thinking/tool) in the kept turns — the
        // text-only ClaudeResumeMessage type can't express them, hence the cast.
        const kept = Array.isArray(entry.keptMessages) ? entry.keptMessages : [];
        for (const m of serverFoldSeed(entry.compactionBlock, kept)) messages.push(m as unknown as ClaudeResumeMessage);
        continue;
      }
      const tail = Array.isArray(entry.keptTail) ? entry.keptTail : [];
      for (const m of compactSummarySeed(entry.summary, tail)) messages.push(m);
      // An in-turn compaction lands in the middle of a turn: the live worker
      // added its note (joined to the tail's last user message when there is
      // one) and the turn's later text answered it. Rebuild that user side so
      // the rest of the turn pairs with it.
      if (t === 'native_compacted' && entry.inTurn === true && typeof entry.continueNote === 'string') {
        const continueText = typeof entry.keptRequest === 'string' && entry.keptRequest.length > 0
          ? `${KEPT_REQUEST_HEADING}\n\n${entry.keptRequest}\n\n${entry.continueNote}`
          : entry.continueNote;
        const last = messages[messages.length - 1];
        if (last && last.role === 'user' && messages.length > 2) {
          messages.pop();
          const text = typeof last.content === 'string' ? last.content : last.content.map((b) => b.text).join('');
          userBuf = `${text}\n\n${continueText}`;
        } else {
          userBuf = continueText;
        }
      }
    } else if (t === 'user_message_echo' && typeof entry.content === 'string') {
      const joinsCurrent = entry.kind === 'steer' && userBuf && !assistantBuf;
      if (!joinsCurrent) flushPair();
      const content = [entry.content, ...(entry.attachments ?? []).map(path => {
        if (!attachmentMarkers) return `[attached file: ${path}; use Read to inspect again]`;
        const marker = `[[arco-attachment-${randomUUID()}]]`; pendingMarkers.set(marker, path); return marker;
      })].filter(Boolean).join('\n');
      if (joinsCurrent) userBuf += '\n\n' + content;
      else userBuf = content;
    } else if (!attachmentMarkers && t === 'file_context' && typeof entry.receipt === 'string' && userBuf && fileContextVisible(entry, receiptInputs)) {
      if (!seenMediaReceipts.has(entry.receipt)) {
        seenMediaReceipts.add(entry.receipt);
        const receipt = entry.receipt.slice(0, 4096);
        if (entry.origin === 'attachment') userBuf += `\n\n${receipt}`;
        else assistantBuf += `\n\n${receipt}\n\n`;
      }
    } else if ((!attachmentMarkers || !isFileRead(entry.tool ?? entry.name)) && t === 'primary_tool_use' && entry.status === 'completed' && entry.mediaReceipt && userBuf) {
      if (!seenMediaReceipts.has(entry.mediaReceipt)) {
        seenMediaReceipts.add(entry.mediaReceipt);
        const tool = entry.tool ?? entry.name ?? 'unknown tool';
        assistantBuf += `\n\n[${tool} media receipt: ${entry.mediaReceipt}; source input: ${entry.input ?? '{}'}; re-run ${tool} with that input to inspect again.]\n\n`;
      }
    } else if (!attachmentMarkers && t === 'primary_tool_use' && (entry.tool ?? entry.name) === 'Read' && entry.status === 'completed' && (entry.output?.startsWith('image: ') || entry.output?.startsWith('document: ')) && userBuf) {
      assistantBuf += `\n\n[Read image receipt: ${entry.output}; use Read to inspect again.]\n\n`;
    } else if (t === 'primary_text' && typeof entry.text === 'string' && userBuf) {
      assistantBuf += entry.text;
    } else if ((t === 'primary_complete' || t === 'worker_complete') && userBuf) {
      flushPair();
    }
  }
  flushPair();
  return messages;
}

export function summarizeClaudeNativePriorTurns(events: ReplayEvent[], laterEvents: ReplayEvent[] = [], attachmentOnly = false): SummaryBuild {
  const revoked = revokedHandoffIds([...events, ...laterEvents]);
  interface Turn {
    userText: string;
    toolCounts: Map<string, number>;
    filesRead: Set<string>;
    filesWritten: Set<string>;
    bashCmds: string[];
    finalReply: string;
    mediaReceipts: string[];
  }

  const turns: Turn[] = [];
  let throughSeq: number | null = null;
  let lastHandoffSeq: number | null = null;
  // Latest operator compaction's summary, if one falls in the older-than-tail
  // portion of a >1MB log. Resets prior turns (the summary already condensed
  // them) and is prepended to the regenerated summary so it isn't lost.
  let compactSummary: string | null = null;
  // Phase 2 keep-tail text from that same compaction (advisory digest only —
  // the byte-identical path is compactSummarySeed in buildMessagesFromReplayEvents;
  // this digest is the lossy >1MB fallback, where we just don't want the kept
  // verbatim turns to vanish from the operator-visible summary).
  let compactTail: string | null = null;

  const projected = projectDeliveredInputs(events, [...events, ...laterEvents]);
  const receiptInputs = new Set(projected.filter(event => event.type === 'user_message_echo').flatMap(event => event.clientMessageId ? [event.clientMessageId] : []));
  for (const ev of projected) {
    if (typeof ev.seq === 'number') throughSeq = ev.seq;
    if (ev.type === 'handoff_artifact_ready' && !ev.error && !ev.cancelled && !revoked.has(ev.handoffId ?? '')) {
      turns.length = 0;
      lastHandoffSeq = typeof ev.seq === 'number' ? ev.seq : throughSeq;
      compactSummary = null;
      compactTail = null;
      continue;
    }
    if ((ev.type === 'native_compacted' || ev.type === 'context_folded') && typeof ev.summary === 'string') {
      turns.length = 0;
      compactSummary = ev.summary;
      compactTail = Array.isArray(ev.keptTail) && ev.keptTail.length > 0
        ? ev.keptTail
            .map((m) => {
              const text = typeof m.content === 'string'
                ? m.content
                : m.content.map((b) => b.text).join('');
              return `**${m.role}:** ${text.replace(/\s+/g, ' ').trim().slice(0, 400)}`;
            })
            .join('\n')
        : null;
      continue;
    }
    if (ev.type === 'user_message_echo') {
      turns.push({
        userText: (ev.content ?? '').trim(),
        toolCounts: new Map<string, number>(),
        filesRead: new Set<string>(),
        filesWritten: new Set<string>(),
        bashCmds: [],
        finalReply: '',
        mediaReceipts: [],
      });
      continue;
    }
    const cur = turns[turns.length - 1];
    if (!cur) continue;
    if (!attachmentOnly && ev.type === 'file_context' && typeof ev.receipt === 'string' && fileContextVisible(ev, receiptInputs)) {
      if (!cur.mediaReceipts.includes(ev.receipt)) cur.mediaReceipts.push(ev.receipt.slice(0, 2048));
    } else if (ev.type === 'primary_text' && typeof ev.text === 'string') {
      cur.finalReply += ev.text;
    } else if ((!attachmentOnly || !isFileRead(ev.tool ?? ev.name)) && ev.type === 'primary_tool_use') {
      const name = ev.tool ?? ev.name ?? 'unknown';
      cur.toolCounts.set(name, (cur.toolCounts.get(name) ?? 0) + 1);
      if (typeof ev.input !== 'string') continue;
      try {
        const args = JSON.parse(ev.input) as Record<string, unknown>;
        if ((name === 'Read' || name === 'NotebookEdit') && typeof args.file_path === 'string') {
          cur.filesRead.add(args.file_path);
        }
        if ((name === 'Write' || name === 'Edit') && typeof args.file_path === 'string') {
          cur.filesWritten.add(args.file_path);
        }
        if (isShellToolName(name) && typeof args.command === 'string') {
          cur.bashCmds.push(args.command.split('\n')[0].slice(0, 120));
        }
      } catch {
        // Tool input is advisory in the summary; malformed JSON is skipped.
      }
    }
  }

  if (turns.length === 0 && !compactSummary) return { summary: '', throughSeq, lastHandoffSeq };

  const renderPrefix = (summary = compactSummary, tail = compactTail): string => {
    const lines: string[] = [];
    if (compactSummary) {
      lines.push('## Earlier context (operator-compacted)');
      lines.push('');
      lines.push(summary?.trim() ?? '');
      if (tail) {
        lines.push('');
        lines.push('### Recent verbatim turns kept at that compaction');
        lines.push(tail);
      }
      if (turns.length > 0) lines.push('');
    }
    if (turns.length > 0) lines.push('## Prior turns in this workflow (auto-summary)');
    return lines.join('\n');
  };
  let prefix = renderPrefix();
  const notes = turns.map((t, i) => {
    const lines: string[] = [];
    const head = t.userText.length > 120 ? t.userText.slice(0, 120) + '...' : t.userText;
    lines.push('');
    lines.push(`### Turn ${i + 1}: ${head}`);
    if (t.toolCounts.size > 0) {
      const counts: string[] = [];
      for (const [k, v] of t.toolCounts) counts.push(`${k}x${v}`);
      lines.push(`- Tools: ${counts.join(', ')}`);
    }
    if (t.filesWritten.size > 0) {
      lines.push(`- Files written: ${[...t.filesWritten].join(', ')}`);
    }
    for (const receipt of t.mediaReceipts.slice(-4)) lines.push(`  Saved file context: ${receipt.replace(/\s+/g, ' ')}`);
    if (t.filesRead.size > 0) {
      const reads = [...t.filesRead];
      const shown = reads.slice(0, 8);
      const extra = reads.length > 8 ? ` (+${reads.length - 8} more)` : '';
      lines.push(`- Files read: ${shown.join(', ')}${extra}`);
    }
    if (t.bashCmds.length > 0) {
      const shown = t.bashCmds.slice(-6);
      lines.push(`- Bash: ${shown.map((c) => '`' + c + '`').join('; ')}`);
    }
    if (t.finalReply.trim().length > 0) {
      const reply = t.finalReply.trim().replace(/\s+/g, ' ').slice(0, 240);
      lines.push(`- Assistant reply: "${reply}${t.finalReply.length > 240 ? '...' : ''}"`);
    }
    return lines.join('\n');
  });
  const noteBytes = notes.map(note => Buffer.byteLength(note, 'utf8') + 1);
  let retainedBytes = noteBytes.reduce((sum, bytes) => sum + bytes, 0);
  if (Buffer.byteLength(prefix, 'utf8') + retainedBytes <= RECENT_HISTORY_MAX_BYTES) {
    return { summary: [prefix, ...notes].join('\n'), throughSeq, lastHandoffSeq };
  }

  let omitted = 0;
  let shortened = false;
  const notice = () => `Earlier context: ${omitted} oldest turn note${omitted === 1 ? '' : 's'} ${omitted === 1 ? 'was' : 'were'} left out${shortened ? ' and compacted context was shortened' : ''} to stay within 128 KiB.`;
  const prefixBytes = Buffer.byteLength(prefix, 'utf8');
  while (omitted < notes.length && prefixBytes + 1 + Buffer.byteLength(notice(), 'utf8') + retainedBytes > RECENT_HISTORY_MAX_BYTES) {
    retainedBytes -= noteBytes[omitted++];
  }
  if (prefixBytes + 1 + Buffer.byteLength(notice(), 'utf8') > RECENT_HISTORY_MAX_BYTES) {
    // The compacted context itself can be larger than the budget. Preserve its
    // kept-tail digest first, then as much summary text as fits, without cutting
    // a UTF-8 character. The same notice discloses this exceptional shortening.
    shortened = true;
    const budget = RECENT_HISTORY_MAX_BYTES - Buffer.byteLength(notice(), 'utf8') - 1;
    const clip = (text: string, bytes: number): string => {
      const encoded = Buffer.from(text, 'utf8');
      let end = Math.min(encoded.length, Math.max(0, bytes));
      while (end > 0 && (encoded[end] & 0xc0) === 0x80) end--;
      return encoded.subarray(0, end).toString('utf8');
    };
    const tailPrefix = renderPrefix('', compactTail);
    if (Buffer.byteLength(tailPrefix, 'utf8') <= budget) {
      prefix = renderPrefix(clip(compactSummary?.trim() ?? '', budget - Buffer.byteLength(tailPrefix, 'utf8')), compactTail);
    } else {
      const overhead = Buffer.byteLength(renderPrefix('', 'x'), 'utf8') - 1;
      prefix = renderPrefix('', clip(compactTail ?? '', budget - overhead));
    }
  }
  const summaryNotice = notice();
  return { summary: [prefix, summaryNotice, ...notes.slice(omitted)].join('\n'), summaryNotice, throughSeq, lastHandoffSeq };
}

async function readSummaryCache(path: string, workflowId: string, sourceSize: number, tailStartByte: number): Promise<SummaryCache | null> {
  try {
    const raw = await fs.readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SummaryCache>;
    if (
      parsed.version === SUMMARY_CACHE_VERSION &&
      parsed.kind === SUMMARY_CACHE_KIND &&
      parsed.workflowId === workflowId &&
      parsed.sourceSize === sourceSize &&
      parsed.tailStartByte === tailStartByte &&
      typeof parsed.summary === 'string' && Buffer.byteLength(parsed.summary, 'utf8') <= RECENT_HISTORY_MAX_BYTES && Array.isArray(parsed.inputHistory)
      && (parsed.summaryNotice === undefined || typeof parsed.summaryNotice === 'string')
      && parsed.inputHistory.every(event => (event?.type === 'user_message_echo' && typeof event.content === 'string') || (event?.type === 'queued_messages_drained' && typeof event.deliveryId === 'string'))
    ) {
      return parsed as SummaryCache;
    }
  } catch {
    // Missing or stale cache is rebuilt below.
  }
  return null;
}

async function writeSummaryCache(cwd: string, path: string, cache: SummaryCache): Promise<void> {
  try {
    ensureProjectStateIgnore(cwd);
    // Advisory: a stale or missing cache is rebuilt, so this skips the fsync.
    // The atomic rename still matters — a torn file would be re-parsed as
    // garbage on every resume until something overwrote it.
    await atomicWriteFile(path, JSON.stringify(cache, null, 2), { durability: 'advisory' });
  } catch {
    // Resume should not fail because the advisory cache could not be written.
  }
}

// The digest of the events before the tail. Chat keeps a reference to every
// earlier attachment, so its files can be restored.
function summarizeOlder(olderEvents: ReplayEvent[], tailEvents: ReplayEvent[], attachmentMarkers?: Map<string, string>): SummaryBuild {
  const built = summarizeClaudeNativePriorTurns(olderEvents, tailEvents, !!attachmentMarkers);
  if (attachmentMarkers) {
    const lastOlderSeq = olderEvents.reduce((max, event) => Math.max(max, event.seq ?? 0), 0);
    const allEvents = [...olderEvents, ...tailEvents];
    const earlier = projectDeliveredInputs(allEvents, allEvents, undefined, true)
      .filter(event => event.type === 'user_message_echo' && typeof event.seq === 'number' && event.seq <= lastOlderSeq);
    const tokens = earlier.flatMap(event => (event.attachments ?? []).map(path => {
      const marker = `[[arco-attachment-${randomUUID()}]]`; attachmentMarkers.set(marker, path); return marker;
    }));
    if (tokens.length) built.summary += `\n\nEarlier attachments:\n${tokens.join('\n')}`;
  }
  return built;
}

const startsTurn = (event: ReplayEvent): boolean =>
  (event.type === 'primary_turn_started' && ((event.inputClientMessageIds?.length ?? 0) > 0 || (event.ollamaInputSeqs?.length ?? 0) > 0))
  || (event.type === 'user_message_echo' && !event.deliveryTracked && !event.ollamaReplayInput && !event.kind);

// Bytes of the text an event adds to the rebuilt messages. Tool output,
// thinking and board copies add none, however large their records are.
function replayTextBytes(event: ReplayEvent): number {
  const size = (value: unknown): number => value === undefined ? 0 : Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  switch (event.type) {
    case 'user_message_echo': return size(event.content);
    case 'primary_text': return size(event.text);
    case 'file_context': return Math.min(4096, size(event.receipt));
    case 'primary_tool_use': return event.mediaReceipt ? size(event.mediaReceipt) + size(event.input) : 0;
    case 'native_compacted':
    case 'context_folded': return size(event.summary) + size(event.keptTail) + size(event.keptMessages) + size(event.keptRequest);
    default: return 0;
  }
}

// Where the exact tail begins: the earliest turn whose text, with everything
// after it, fits `budget`; the newest turn always stays whole. 0 when all of it
// fits, or when a compaction or handoff inside the budget already replaces
// everything before it (the message builder resets there).
function recentTailStart(events: ReplayEvent[], budget: number): number {
  const revoked = revokedHandoffIds(events);
  let bytes = 0;
  let start = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    bytes += replayTextBytes(event);
    if (bytes > budget && start >= 0) return start;
    if (((event.type === 'native_compacted' || event.type === 'context_folded') && typeof event.summary === 'string')
      || (event.type === 'handoff_artifact_ready' && !event.error && !event.cancelled && !revoked.has(event.handoffId ?? ''))) return 0;
    if (startsTurn(event)) start = i;
  }
  return bytes > budget && start >= 0 ? start : 0;
}

// Resume from a log the byte-range path cannot measure: a rewound conversation
// (only the active branch counts, and finding it needs every link) and a log
// holding the board copies releases through 0.2.13 wrote (they would fill the
// tail and leave no conversation in it). One streamed pass; board copies are
// recognised on the raw line and never parsed, but keep their place in the
// parent chain. The result is the same shape as elsewhere: recent turns exact,
// older ones as the bounded digest. Nothing on disk changes.
async function replayStreamed(dir: string, eventBytes: number, opts: ReplayOptions): Promise<ResumeReplayResult> {
  const branch = typeof opts.leafSeq === 'number';
  const all: ReplayEvent[] = [];
  let keptBytes = 0;
  for await (const line of readLogLines(dir)) {
    if (isLiveOnlyLine(line)) {
      if (!branch) continue;
      const seq = lineSeq(line);
      const parent = /^\{"seq":\d+,"ts":\d+,"parentEventSeq":(\d+),/.exec(line);
      if (seq !== null) all.push({ seq, ...(parent ? { parentEventSeq: Number(parent[1]) } : {}) });
      continue;
    }
    keptBytes += Buffer.byteLength(line, 'utf8') + 1;
    if (keptBytes > NATIVE_RECONSTRUCTION_MAX_BYTES) throw new NativeReconstructionLimitError(keptBytes);
    const event = parseJsonl(line)[0];
    if (!event) continue;
    // Tool output is not replayed, apart from the short media receipts.
    if (event.type === 'primary_tool_use' && event.output && !event.output.startsWith('image: ') && !event.output.startsWith('document: ')) delete event.output;
    all.push(event);
  }
  let events = all;
  let reconstructed = false;
  if (branch) {
    // Start at the physical tail: the newest event is always on the active
    // branch and the latest leaf_move is on its ancestry path, so turns after
    // a rewind are included without advancing leafSeq per turn.
    const tailSeq = all.reduce((max, event) => Math.max(max, event.seq ?? 0), 0);
    const { inScope, truncated } = walkBranchSeqs(all, tailSeq || opts.leafSeq!);
    events = all.filter(event => typeof event.seq === 'number' && inScope.has(event.seq));
    reconstructed = truncated;
  }
  const exactBytes = opts.exactReplayBytes ?? RESUME_EXACT_REPLAY_BYTES;
  const start = recentTailStart(events, exactBytes) === 0 ? 0 : recentTailStart(events, opts.recentTailBytes ?? RESUME_RECENT_TAIL_BYTES);
  const flags = reconstructed ? { reconstructed: true } : {};
  // Input records can sit off the branch slice they were delivered on, so the
  // builder also gets the whole list to resolve them from.
  if (start === 0) {
    return { messages: buildMessagesFromReplayEvents(events, [], undefined, undefined, all, opts.attachmentMarkers), mode: 'exact', eventBytes, ...flags };
  }
  const older = events.slice(0, start), tail = events.slice(start);
  const built = summarizeOlder(older, tail, opts.attachmentMarkers);
  return {
    messages: buildMessagesFromReplayEvents(tail, summarySeedMessages(built.summary), undefined, undefined, all, opts.attachmentMarkers),
    mode: 'summary_tail', eventBytes,
    summaryThroughSeq: built.throughSeq ?? undefined, summaryBytes: built.summary.length, tailEvents: tail.length,
    ...(built.summaryNotice ? { summaryNotice: built.summaryNotice } : {}), ...flags,
  };
}

export async function replayMessagesWithResumePolicy(
  cwd: string,
  workflowId: string,
  maxSeq?: number,
  opts: ReplayOptions = {},
): Promise<ResumeReplayResult> {
  const source = await openLogSource(cwd, workflowId);
  if (!source) return { messages: [], mode: 'empty', eventBytes: 0 };
  try { return await replayFromSource(cwd, workflowId, source, maxSeq, opts); }
  finally { await source.close(); }
}

async function replayFromSource(cwd: string, workflowId: string, source: LogSource, maxSeq: number | undefined, opts: ReplayOptions): Promise<ResumeReplayResult> {
  const stat = { size: source.size };

  const exactReplayBytes = opts.exactReplayBytes ?? RESUME_EXACT_REPLAY_BYTES;
  const recentTailBytes = opts.recentTailBytes ?? RESUME_RECENT_TAIL_BYTES;

  // docs/PERSISTENCE.md - branch-aware replay. `meta.leafSeq` being set
  // signals "branch mode": the head was rewound at least once, so flat replay
  // would pull in abandoned spans.
  if (typeof opts.leafSeq === 'number') {
    if (stat.size > NATIVE_RECONSTRUCTION_MAX_BYTES) throw new NativeReconstructionLimitError(stat.size);
    if (typeof maxSeq !== 'number') return replayStreamed(workflowDir(cwd, workflowId), stat.size, opts);
    // A history cutoff names an exact earlier prefix of the branch.
    const events = await readSourceEvents(source, stat.size);
    const walkStart = events.reduce((max, event) => Math.max(max, event.seq ?? 0), 0) || opts.leafSeq;
    const { truncated } = walkBranchSeqs(events, walkStart);
    return {
      messages: buildMessagesFromReplayEvents(events, [], maxSeq, walkStart, [], opts.attachmentMarkers),
      mode: 'exact',
      eventBytes: stat.size,
      ...(truncated ? { reconstructed: true } : {}),
    };
  }

  if (stat.size <= exactReplayBytes) {
    const events = await readSourceEvents(source, stat.size);
    return {
      messages: buildMessagesFromReplayEvents(events, [], maxSeq, undefined, [], opts.attachmentMarkers),
      mode: 'exact',
      eventBytes: stat.size,
    };
  }

  // A history cutoff must include the selected prefix, even when it is older
  // than the resume tail. Stop streaming as soon as the cutoff is passed.
  if (typeof maxSeq === 'number') {
    const events: ReplayEvent[] = [];
    for await (const line of readLogLines(workflowDir(cwd, workflowId))) {
      const event = parseJsonl(line)[0];
      if (!event) continue;
      if (typeof event.seq === 'number' && event.seq > maxSeq) break;
      events.push(event);
    }
    return {
      messages: buildMessagesFromReplayEvents(events, [], maxSeq, undefined, [], opts.attachmentMarkers),
      mode: 'exact',
      eventBytes: stat.size,
      tailEvents: events.length,
    };
  }

  if (await holdsLiveOnlyRecords(workflowDir(cwd, workflowId))) return replayStreamed(workflowDir(cwd, workflowId), stat.size, opts);

  const desiredTailStartByte = Math.max(0, stat.size - recentTailBytes);
  const tailStart = await findTailReplayStart(source, desiredTailStartByte);
  const tailStartByte = tailStart.start;
  const tailRaw = await source.read(tailStartByte, stat.size - tailStartByte);
  const tailEvents = parseJsonl(tailRaw, { dropFirstPartial: !tailStart.completeLine });

  const cachePath = summaryCachePath(cwd, workflowId);
  let cache = opts.attachmentMarkers ? null : await readSummaryCache(cachePath, workflowId, stat.size, tailStartByte);
  if (!cache) {
    const olderEvents = await readSourceEvents(source, tailStartByte, !tailStart.completeLine);
    const built = summarizeOlder(olderEvents, tailEvents, opts.attachmentMarkers);
    cache = {
      version: SUMMARY_CACHE_VERSION,
      kind: SUMMARY_CACHE_KIND,
      workflowId,
      sourceSize: stat.size,
      tailStartByte,
      throughSeq: built.throughSeq,
      lastHandoffSeq: built.lastHandoffSeq,
      summary: built.summary,
      summaryNotice: built.summaryNotice,
      inputHistory: referencedInputRecords(tailEvents, olderEvents),
      updatedAt: new Date().toISOString(),
    };
    if (!opts.attachmentMarkers) await writeSummaryCache(cwd, cachePath, cache);
  }

  const seed = summarySeedMessages(cache.summary);
  return {
    messages: buildMessagesFromReplayEvents(tailEvents, seed, undefined, undefined, cache.inputHistory, opts.attachmentMarkers),
    mode: 'summary_tail',
    eventBytes: stat.size,
    summaryThroughSeq: cache.throughSeq ?? undefined,
    summaryBytes: cache.summary.length,
    tailEvents: tailEvents.length,
    ...(cache.summaryNotice ? { summaryNotice: cache.summaryNotice } : {}),
  };
}
