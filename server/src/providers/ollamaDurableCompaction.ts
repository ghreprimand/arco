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
  records.sort((a, b) => a.sequence - b.sequence);
  return records.map(({ record }) => record).join('\n');
}

export async function compactDurableOllama(args: {
  messages: Message[]; context: NonNullable<WorkerConfig['ollamaReplay']>; cwd: string; workflowId: string;
  config: CompactionConfig; window: number | undefined;
  parse: (transcript: string) => Message[];
  estimate: (messages: Message[]) => number;
  summarize: (messages: Message[], continuity: string, recapBudget: number) => Promise<{ text: string; source: string } | null>;
  emit: (notice: string) => void;
  signal?: AbortSignal;
  forced?: boolean;
  settled?: boolean;
  projected?: ReturnType<typeof projectOllamaHistory>;
}): Promise<void> {
  const { messages, context, config, cwd, workflowId, parse, emit } = args;
  const policy = context.policy ?? { enabled: config.enabled, thresholdPercent: config.contextFillThreshold * 100 };
  if (!context.stillOwner() || args.signal?.aborted) return;
  const mayCreateCut = policy.enabled || args.forced;
  const stored = readOllamaBoundary(cwd, workflowId);
  if (!mayCreateCut && !stored) return;
  const label = args.forced ? 'Ollama manual compaction' : 'Ollama auto-compaction';
  const history = args.projected ?? projectOllamaHistory(context.events, workflowId, context.activeInputSeqs, true, args.settled);
  const nextAction = args.settled ? ' Use HANDOFF if the conversation needs to continue now.' : '';
  if (!history.valid) { emit(`${label} deferred: ${history.reason}. Original history remains available.${nextAction}`); return; }
  const cuts = history.cuts;
  // Bound scratch space even when the search checks several large prefixes.
  let parsed: { throughSeq: number; messages: Message[] } | undefined;
  const cutMessages = (cut: (typeof cuts)[number]): Message[] => {
    if (parsed?.throughSeq !== cut.throughSeq) {
      parsed = { throughSeq: cut.throughSeq,
        messages: parse(renderTranscript(cut.events, { preserveThinking: true, separateFileContext: true }).trim()) };
    }
    return parsed.messages;
  };
  const start = messages.findIndex(m => m.role !== 'system');
  const matches = (prefix: Message[]) => start >= 0 && prefix.length > 0 && messages.length - start >= prefix.length
    && prefix.every((message, index) => JSON.stringify(message) === JSON.stringify(messages[start + index]));
  let prior: OllamaBoundary | null = null;
  let priorCount = 0;
  let priorSeed: Message | undefined;
  if (stored) {
    const matching = cuts.find(c => stored.sessionEpoch === history.epoch && c.throughSeq === stored.throughSeq && c.digest === stored.digest);
    if (matching && matches(cutMessages(matching))) {
      const inputs = deliveredInputs(matching.events);
      if (inputs === undefined || byteLength(stored.summary) > MAX_CONTINUITY_BYTES) {
        emit(`${label} deferred: the saved summary exceeds the continuity budget. Original history is retained.${nextAction}`);
        return;
      }
      const seed = compactionSeedMessage(stored.summary, stored.foldedCount, inputs);
      if (byteLength(seed.content) > MAX_CONTINUITY_BYTES || (args.window && args.estimate([seed]) >= args.window)) {
        emit(`${label} deferred: the saved summary exceeds the continuity budget. Original history is retained.${nextAction}`);
        return;
      }
      messages.splice(start, cutMessages(matching).length, seed);
      prior = stored; priorCount = cutMessages(matching).length; priorSeed = seed;
    } else emit('Ollama saved summary did not match its execution history; original history is retained.');
  }
  // Off suppresses new cuts, including after resume. A validated cut still
  // shapes every Agent request even when no new compaction is requested.
  if (!mayCreateCut) return;
  const used = args.estimate(messages), window = args.window;
  if (!Number.isFinite(window) || !window || window <= 0) {
    if (args.settled) emit(`${label} deferred: the effective context window is unknown (estimated history: ${used.toLocaleString()} tokens). Check the model's context setting or start it on its configured host, then click COMPACT again.`);
    return;
  }
  if (!Number.isFinite(used) || used <= 0) {
    if (args.settled) emit(`${label} deferred: there is no completed history to summarize. Continue the conversation, then click COMPACT again.`);
    return;
  }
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
  const historyCount = args.settled ? messages.length + priorCount - (priorSeed ? 1 : 0)
    : parse(renderTranscript(history.events, { preserveThinking: true, separateFileContext: true }).trim()).length;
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
  const defer = () => emit(`${label} deferred: operator inputs and recaps exceed the continuity budget. Original history remains available. Consider HANDOFF.`);
  if (!candidate) {
    if (withinTail) { cycle.fired = true; defer(); }
    else emit(`${label} deferred: no additional closed execution prefix fits outside the retained tail. Continue the conversation before trying COMPACT again, or use HANDOFF if the recent messages fill the window.`);
    return;
  }
  const evidence = cutMessages(candidate).slice(priorCount);
  const older = priorSeed ? [priorSeed, ...evidence] : evidence;
  if (!matches(older)) { emit(`${label} deferred: replay messages did not match the execution prefix.${nextAction}`); return; }
  // One attempt per high-water cycle, including failed or ineffective summaries.
  cycle.fired = true;
  const continuity = formatCompactionContext(priorSummary, candidateInputs);
  const foldedCount = cutMessages(candidate).length;
  const currentSeedBytes = byteLength(compactionSeedMessage(priorSummary, foldedCount, candidateInputs).content);
  const summary = await args.summarize(evidence, continuity, MAX_CONTINUITY_BYTES - currentSeedBytes);
  if (args.signal?.aborted || !context.stillOwner()) return;
  if (!summary) { defer(); return; }
  if (!summary.text.trim()) {
    emit(`${label} deferred: no usable summary was produced. Original history remains available.${nextAction}`);
    return;
  }
  if (byteLength(priorSummary) + byteLength(summary.text) > MAX_CONTINUITY_BYTES) { defer(); return; }
  const recap = [priorSummary, summary.text].filter(Boolean).join('\n\n---\n\n');
  const seed = compactionSeedMessage(recap, foldedCount, candidateInputs);
  if (byteLength(seed.content) > MAX_CONTINUITY_BYTES || args.estimate([seed]) >= window) { defer(); return; }
  const next: OllamaBoundary = { version: 2, projectDigest: ollamaProjectDigest(cwd), workflowId,
    sessionEpoch: history.epoch, throughSeq: candidate.throughSeq, digest: candidate.digest,
    summary: recap, foldedCount };
  const tail = messages.slice(start + older.length);
  const after = args.settled
    ? [...messages.slice(0, start), seed, ...tail]
    : assembleCompacted({ system: messages.slice(0, start), older, tail }, recap, config);
  after[start] = seed;
  const afterUsed = args.estimate(after);
  if (args.settled && afterUsed >= used) {
    emit(`${label} deferred: the recap would not reduce the estimated history (${used.toLocaleString()} → ${afterUsed.toLocaleString()} tokens). Continue the conversation or use HANDOFF.`);
    return;
  }
  const stillNearThreshold = afterUsed / window >= threshold - 0.05;
  try {
    const saved = await saveOllamaBoundary(cwd, next, () => !args.signal?.aborted && context.stillOwner(), () => {
      if (!args.settled) messages.splice(0, messages.length, ...after);
      cycle.digest = next.digest;
      cycle.fired = stillNearThreshold;
      const trigger = args.forced ? 'manual COMPACT' : `threshold ${policy.thresholdPercent}%`;
      if (args.settled) {
        emit(`ollama_compacted: saved a recap of ${next.foldedCount} history messages via ${summary.source}. Estimated history: ${used.toLocaleString()} → ${afterUsed.toLocaleString()} tokens (${Math.round(used / window * 100)}% → ${Math.round(afterUsed / window * 100)}% of the ${window.toLocaleString()}-token window). Recent messages and the original transcript are kept.`);
      } else emit(`ollama_compacted: summarized ${next.foldedCount} history messages via ${summary.source} at ${Math.round(used / window * 100)}% context (${trigger}). Original events remain recoverable.`);
      reportCompaction({ workflowId, source: 'ollama' });
    });
    if (!saved) emit(`${label} deferred: cancellation or a newer summary prevented the save.${nextAction}`);
  } catch {
    emit(`${label} failed to save its summary boundary; original events remain intact.${nextAction}`);
  }
}
