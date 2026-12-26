import type { HostedApiProvider, ServerMessage } from '@arco/shared';
import { renderTranscript } from '../primitives/exportContext.js';
import { parseRenderedTranscript } from './ollama.js';
import { hostedApiClient } from './hostedApi.js';
import { redactOpenRouterKey, resolveOpenRouterKey } from './openrouterAuth.js';
import { getOpenRouterBase } from './openrouterBase.js';
import {
  compactSummaryMessages, openRouterProjectDigest, projectOpenRouterHistory, readOpenRouterBoundary, saveOpenRouterBoundary,
  OPENROUTER_MAX_SUMMARY_BYTES, type OpenRouterBoundary,
} from './openrouterHistory.js';
import { requestWithDeadline } from './requestDeadline.js';

// One compaction of an idle OpenRouter or ALLMODELS conversation: a single request with no
// tools asks the tab's own model to summarize the history, and the summary is
// saved as a boundary. Nothing in the visible transcript changes.

const SUMMARY_TIMEOUT_MS = 5 * 60_000;
const SUMMARY_MAX_TOKENS = 8192;
// Rough conversion for sizing the request; the vendor counts exactly.
const CHARS_PER_TOKEN = 3;

export const OPENROUTER_SUMMARY_SYSTEM = [
  'You write the working summary of a conversation between an operator and an AI agent. The summary will replace the conversation, so the agent continues from it alone.',
  'Write plain text under these headings, in this order, leaving out a heading that has nothing under it:',
  'TASK: what the operator asked for, in their words where the wording matters.',
  'CORRECTIONS AND CONSTRAINTS: every correction, preference, rule or refusal the operator gave. Never drop one.',
  'DECISIONS: what was decided and why, including options that were rejected.',
  'FILES AND COMMANDS: files read, created or changed (with paths), commands run, and results that still matter.',
  'STATE: what is finished and verified, and how it was verified.',
  'OPEN WORK: what remains, the next step, and anything the agent is waiting on.',
  'LATEST EXCHANGE: the most recent request and the reply to it, close to verbatim.',
  'Keep exact names, paths, numbers, identifiers and error text. Do not add advice, greetings or anything that was not in the conversation. Do not call tools.',
].join('\n');
const SUMMARY_REQUEST = 'Write the summary of the conversation above now.';

export type OpenRouterCompactionResult =
  | { ok: true; foldedTurns: number; beforeChars: number; afterChars: number; window?: number; boundary: OpenRouterBoundary }
  | { ok: false; reason: string };

export interface OpenRouterCompactionArgs {
  cwd: string;
  workflowId: string;
  // Which hosted API the summary request goes to. Default OpenRouter.
  provider?: HostedApiProvider;
  model: string;
  events: Array<ServerMessage & { seq?: number }>;
  // True for a Chat tab: its transcript is rendered the way its turns see it.
  chat: boolean;
  stillOwner: () => boolean;
  signal?: AbortSignal;
  now?: number;
}

// The replay text for an OpenRouter turn, from events projectOpenRouterHistory
// returned. Shared with the turn engine so a compaction summarizes exactly
// what a turn would have sent.
export function renderOpenRouterTranscript(events: ServerMessage[], chat: boolean): string {
  return renderTranscript(events, { preserveThinking: false, attachmentOnly: chat, stablePrefix: true, projected: true }).trim();
}

export async function compactOpenRouterHistory(args: OpenRouterCompactionArgs): Promise<OpenRouterCompactionResult> {
  const { cwd, workflowId, model, events, stillOwner, signal } = args;
  if (!model.trim()) return { ok: false, reason: 'no model is selected for this tab' };
  const history = projectOpenRouterHistory(events, readOpenRouterBoundary(cwd, workflowId), args.chat);
  if (history.turns === 0) return { ok: false, reason: history.boundary ? 'nothing has been said since the last compaction' : 'there is no completed reply to summarize yet' };
  const prior = history.boundary;
  const turns = parseRenderedTranscript(renderOpenRouterTranscript(history.events, args.chat));
  if (turns.length === 0) return { ok: false, reason: 'there is no completed reply to summarize yet' };
  const seed = prior ? compactSummaryMessages(prior.summary) : [];
  const beforeChars = [...seed, ...turns].reduce((sum, message) => sum + message.content.length, 0);

  let base: string, headers: Record<string, string>;
  const provider = args.provider ?? 'openrouter';
  const client = hostedApiClient(provider);
  try { base = await getOpenRouterBase(provider); headers = await client.headers(); }
  catch (err) { return { ok: false, reason: err instanceof Error ? err.message : String(err) }; }
  const { key } = await resolveOpenRouterKey(provider);
  const window = (await client.modelCapabilities(model)).numCtx;

  // The request must fit the model: the oldest turns after any earlier summary
  // are left out when it would not, and the summarizer is told so.
  let kept = turns;
  let omitted = 0;
  if (window) {
    const budget = Math.max(4096, Math.floor((window - SUMMARY_MAX_TOKENS) * 0.8)) * CHARS_PER_TOKEN;
    let size = beforeChars + OPENROUTER_SUMMARY_SYSTEM.length;
    while (kept.length > 2 && size > budget) { size -= kept[0].content.length; kept = kept.slice(1); omitted++; }
  }
  const messages = [
    { role: 'system', content: OPENROUTER_SUMMARY_SYSTEM },
    ...seed,
    ...(omitted > 0 ? [{ role: 'user', content: `[Arco note] ${omitted} older message(s) were too long to include here and are missing from this request. Say so under OPEN WORK.` }] : []),
    ...kept,
    { role: 'user', content: SUMMARY_REQUEST },
  ];

  let summary = '';
  try {
    const res = await requestWithDeadline(signal, SUMMARY_TIMEOUT_MS, (abort) => fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ model, messages, stream: false, max_tokens: SUMMARY_MAX_TOKENS }),
      signal: abort,
    }));
    if (!res.ok) return { ok: false, reason: redactOpenRouterKey(client.describeHttpError(res.status, await res.text().catch(() => '')), key) };
    const json = await res.json() as { choices?: Array<{ message?: { content?: unknown } }>; error?: { message?: unknown } };
    if (json.error) return { ok: false, reason: redactOpenRouterKey(`${client.label} stopped the summary: ${String(json.error.message ?? 'unknown error').slice(0, 300)}`, key) };
    const content = json.choices?.[0]?.message?.content;
    summary = typeof content === 'string' ? content.trim()
      : Array.isArray(content) ? content.map((part) => typeof (part as { text?: unknown })?.text === 'string' ? (part as { text: string }).text : '').join('').trim() : '';
  } catch (err) {
    if (signal?.aborted) return { ok: false, reason: 'cancelled' };
    return { ok: false, reason: redactOpenRouterKey(`the summary request failed: ${err instanceof Error ? err.message : String(err)}`, key) };
  }
  if (!stillOwner() || signal?.aborted) return { ok: false, reason: 'cancelled' };
  if (!summary) return { ok: false, reason: 'the model returned an empty summary' };
  if (Buffer.byteLength(summary, 'utf8') > OPENROUTER_MAX_SUMMARY_BYTES) return { ok: false, reason: 'the model returned a summary larger than Arco keeps' };
  const afterChars = compactSummaryMessages(summary).reduce((sum, message) => sum + message.content.length, 0);
  if (afterChars >= beforeChars) return { ok: false, reason: 'the summary would not be shorter than the history it replaces' };

  const boundary: OpenRouterBoundary = {
    version: 1, projectDigest: openRouterProjectDigest(cwd), workflowId,
    sessionEpoch: history.epoch, throughSeq: history.lastSeq, summary,
    foldedTurns: (prior?.foldedTurns ?? 0) + history.turns, createdAt: args.now ?? Date.now(),
  };
  let saved = false;
  try { saved = await saveOpenRouterBoundary(cwd, boundary, () => !signal?.aborted && stillOwner()); }
  catch { return { ok: false, reason: 'the summary could not be saved' }; }
  if (!saved) return { ok: false, reason: 'cancelled, or a newer summary was saved first' };
  return { ok: true, foldedTurns: history.turns, beforeChars, afterChars, ...(window ? { window } : {}), boundary };
}
