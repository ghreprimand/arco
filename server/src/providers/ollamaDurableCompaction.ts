import type { WorkerConfig } from '@arco/shared';
import { projectOllamaHistory, type OllamaHistoryEvent } from './ollamaExecutionHistory.js';
import { readOllamaBoundary, saveOllamaBoundary, ollamaProjectDigest, type OllamaBoundary } from './ollamaBoundaryStore.js';
import { assembleCompacted, compactionSeedMessage, formatCompactionContext, shouldWarnContext, type CompactMessage, type CompactionConfig } from './ollamaRecovery.js';
import { renderTranscript } from '../primitives/exportContext.js';
import { reportCompaction } from '../compactionReport.js';

type Message = CompactMessage;
const cycles = new Map<string, { digest: string; fired: boolean }>();
// Leave room for new evidence in the utility's 24 KB input and for the
// retained tail on the interactive model. Never cut an input or old recap.
const MAX_CONTINUITY_BYTES = 16_000;
const byteLength = (text: string): number => Buffer.byteLength(text, 'utf8');

function deliveredInputs(events: OllamaHistoryEvent[]): string | undefined {
  const records: Array<{ sequence: number; record: string }> = [];
  let bytes = 0;
  for (const event of events) {
    for (const input of event.ollamaInputEchoes ?? []) {
      if (input.ollamaOperatorInput === false || input.automaticKind || input.handoffSourceKey || !input.content.trim()) continue;
      if (bytes + byteLength(input.content) > MAX_CONTINUITY_BYTES) return;
      const record = JSON.stringify({
        source: input.ollamaOperatorInput ? 'operator' : 'historical input (origin unrecorded)',
        text: input.content,
        sequence: input.seq,
      });
      bytes += byteLength(record) + 1;
      if (bytes > MAX_CONTINUITY_BYTES) return;
      records.push({ sequence: input.seq, record });
    }
  }
  // A steer can be delivered before an older queued input in the same batch.
  return records.sort((a, b) => a.sequence - b.sequence).map(({ record }) => record).join('\n');
}

export async function compactDurableOllama(args: {
  messages: Message[]; context: NonNullable<WorkerConfig['ollamaReplay']>; cwd: string; workflowId: string;
  config: CompactionConfig; window: number | undefined;
  parse: (transcript: string) => Message[];
  estimate: (messages: Message[]) => number;
  summarize: (messages: Message[], continuity: string) => Promise<{ text: string; source: string }>;
  emit: (notice: string) => void;
  signal?: AbortSignal;
  forced?: boolean;
}): Promise<void> {
  const { messages, context, config, cwd, workflowId, parse, emit } = args;
  const policy = context.policy ?? { enabled: config.enabled, thresholdPercent: config.contextFillThreshold * 100 };
  if ((!policy.enabled && !args.forced) || !context.stillOwner() || args.signal?.aborted) return;
  const history = projectOllamaHistory(context.events, workflowId, context.activeInputSeqs, true);
  if (!history.valid) { emit(`Ollama auto-compaction deferred: ${history.reason}; original history remains available.`); return; }
  const cuts = history.cuts;
  const parsed = new Map<number, Message[]>();
  const cutMessages = (cut: (typeof cuts)[number]): Message[] => {
    let value = parsed.get(cut.throughSeq);
    if (!value) { value = parse(renderTranscript(cut.events, { preserveThinking: true, separateFileContext: true }).trim()); parsed.set(cut.throughSeq, value); }
    return value;
  };
  const start = messages.findIndex(m => m.role !== 'system');
  const matches = (prefix: Message[]) => start >= 0 && prefix.length > 0 && JSON.stringify(messages.slice(start, start + prefix.length)) === JSON.stringify(prefix);
  const stored = readOllamaBoundary(cwd, workflowId);
  let prior: OllamaBoundary | null = null;
  let priorCount = 0;
  let priorSeed: Message | undefined;
  if (stored) {
    const matching = cuts.find(c => stored.sessionEpoch === history.epoch && c.throughSeq === stored.throughSeq && c.digest === stored.digest);
    if (matching && matches(cutMessages(matching))) {
      const inputs = deliveredInputs(matching.events);
      if (inputs === undefined || byteLength(stored.summary) > MAX_CONTINUITY_BYTES) {
        emit('Ollama saved summary exceeds the continuity budget; original history is retained.');
        return;
      }
      const seed = compactionSeedMessage(stored.summary, stored.foldedCount, inputs);
      if (byteLength(seed.content) > MAX_CONTINUITY_BYTES || (args.window && args.estimate([seed]) >= args.window)) {
        emit('Ollama saved summary exceeds the continuity budget; original history is retained.');
        return;
      }
      messages.splice(start, cutMessages(matching).length, seed);
      prior = stored; priorCount = cutMessages(matching).length; priorSeed = seed;
    } else emit('Ollama saved summary did not match its execution history; original history is retained.');
  }
  const used = args.estimate(messages), window = args.window;
  if (!Number.isFinite(window) || !window || window <= 0 || !Number.isFinite(used) || used <= 0) return;
  const threshold = policy.thresholdPercent / 100;
  if (!args.forced && !context.policy && shouldWarnContext(used, window, config.warnThreshold, threshold)) {
    const percent = Math.round(used / window * 100);
    emit(`Ollama context ~${percent}% full (${used.toLocaleString()}/${window} tok). Approaching the auto-compaction threshold. Consider HANDOFF for a higher-fidelity summary.`);
  }
  const cycleKey = JSON.stringify([cwd, workflowId, history.epoch]);
  const digest = prior?.digest ?? '';
  let cycle = cycles.get(cycleKey);
  if (!cycle || cycle.digest !== digest) {
    cycle = { digest, fired: !!prior };
    if (cycles.size >= 1024) cycles.delete(cycles.keys().next().value!);
    cycles.set(cycleKey, cycle);
  }
  if (used / window < threshold - 0.05) cycle.fired = false;
  if (!args.forced && (used / window < threshold || cycle.fired)) return;
  const historyCount = parse(renderTranscript(history.events, { preserveThinking: true, separateFileContext: true }).trim()).length;
  const available = cuts.filter(c => !prior || c.throughSeq > prior.throughSeq);
  const limit = Math.max(0, historyCount - config.keepLastMessages);
  const priorSummary = prior?.summary ?? '';
  // Reserve room for a fresh recap before deciding how far back to cut.
  const inputByteLimit = MAX_CONTINUITY_BYTES - 1024;
  const inputTokenLimit = window - Math.min(256, Math.floor(window / 16));
  let low = 0, high = available.length - 1;
  let candidate: (typeof cuts)[number] | undefined;
  let candidateInputs = '';
  let withinTail = false;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2), cut = available[middle];
    if (cutMessages(cut).length <= limit) {
      withinTail = true;
      const inputs = deliveredInputs(cut.events);
      if (inputs !== undefined) {
        const seed = compactionSeedMessage(priorSummary, cutMessages(cut).length, inputs);
        if (byteLength(seed.content) <= inputByteLimit && args.estimate([seed]) < inputTokenLimit) {
          candidate = cut; candidateInputs = inputs; low = middle + 1;
          continue;
        }
      }
    }
    high = middle - 1;
  }
  const defer = () => emit('Ollama auto-compaction deferred: operator inputs and recaps exceed the continuity budget. Original history remains available.');
  if (!candidate) {
    if (withinTail) { cycle.fired = true; defer(); }
    else emit('Ollama auto-compaction deferred: no additional closed execution prefix fits outside the retained tail.');
    return;
  }
  const evidence = cutMessages(candidate).slice(priorCount);
  const older = priorSeed ? [priorSeed, ...evidence] : evidence;
  if (!matches(older)) { emit('Ollama auto-compaction deferred: replay messages did not match the execution prefix.'); return; }
  // One attempt per high-water cycle, including failed or ineffective summaries.
  cycle.fired = true;
  const continuity = formatCompactionContext(priorSummary, candidateInputs);
  const summary = await args.summarize(evidence, continuity);
  if (args.signal?.aborted || !context.stillOwner() || !summary.text.trim()) return;
  if (byteLength(priorSummary) + byteLength(summary.text) > MAX_CONTINUITY_BYTES) { defer(); return; }
  const recap = [priorSummary, summary.text].filter(Boolean).join('\n\n---\n\n');
  const foldedCount = cutMessages(candidate).length;
  const seed = compactionSeedMessage(recap, foldedCount, candidateInputs);
  if (byteLength(seed.content) > MAX_CONTINUITY_BYTES || args.estimate([seed]) >= window) { defer(); return; }
  const next: OllamaBoundary = { version: 2, projectDigest: ollamaProjectDigest(cwd), workflowId,
    sessionEpoch: history.epoch, throughSeq: candidate.throughSeq, digest: candidate.digest,
    summary: recap, foldedCount };
  try {
    const saved = await saveOllamaBoundary(cwd, next, () => !args.signal?.aborted && context.stillOwner(), () => { emit(`ollama_compacted: summarized ${next.foldedCount} history messages via ${summary.source} at ${Math.round(used / window * 100)}% context (threshold ${policy.thresholdPercent}%). Original events remain recoverable.`); reportCompaction({ workflowId, source: 'ollama' }); });
    if (!saved) { emit('Ollama auto-compaction deferred: cancellation or a newer summary prevented the save.'); return; }
  } catch { emit('Ollama auto-compaction failed to save its summary boundary; original events remain intact.'); return; }
  if (args.signal?.aborted || !context.stillOwner()) return;
  const after = assembleCompacted({ system: messages.slice(0, start), older, tail: messages.slice(start + older.length) }, recap, config);
  after[start] = seed;
  messages.splice(0, messages.length, ...after);
  cycle.digest = next.digest;
  cycle.fired = args.estimate(messages) / window >= threshold - 0.05;
}
