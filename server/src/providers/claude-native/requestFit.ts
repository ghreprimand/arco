// Whether the next Claude Native request fits the model's context window, and
// what stands in for a tool result that does not. Pure: the worker measures,
// compacts and sends (worker.ts fitNextRequest).

import { imageBase64TokenCost, MAX_IMAGE_PIXEL_TOKENS } from '../../imageTokens.js';
import { toolResultText, type ToolResultContent } from './imageRead.js';
import { isServerToolResultType, pendingServerTools } from './retainedContext.js';

// Left free of the window: the reply needs room, and count_tokens omits the
// server-tool definitions.
export const REQUEST_FIT_SHARE = 0.98;

// `high` is meant to exceed the real count for ordinary text, code and base64,
// so a request under it needs no count_tokens call. `typical` is for choosing
// what to shrink, and for the decision when no count is available.
export type EstimateKind = 'high' | 'typical';
const BYTES_PER_TOKEN: Record<EstimateKind, number> = { high: 2, typical: 4 };
const TOKENS_PER_PDF_PAGE: Record<EstimateKind, number> = { high: 5_000, typical: 3_000 };

export function estimateRequestTokens(value: unknown, kind: EstimateKind): number {
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8') / BYTES_PER_TOKEN[kind];
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + estimateRequestTokens(item, kind), 0);
  if (!value || typeof value !== 'object') return 1;
  const block = value as Record<string, unknown>;
  const source = block.source as { type?: string; data?: unknown } | undefined;
  if (block.type === 'image') return source?.type === 'base64' && typeof source.data === 'string' ? imageBase64TokenCost(source.data) : MAX_IMAGE_PIXEL_TOKENS;
  if (block.type === 'document' && source?.type === 'base64') {
    // A PDF the provider fetched has no page count here. No high estimate can
    // show that it fits, so the request is counted.
    const known = typeof block.arcoPages === 'number' && block.arcoPages > 0;
    if (!known && kind === 'high') return Infinity;
    return (known ? block.arcoPages as number : 100) * TOKENS_PER_PDF_PAGE[kind];
  }
  let sum = 2;
  for (const [key, child] of Object.entries(block)) {
    // A thinking signature is not prompt text.
    if (key !== 'signature') sum += 1 + estimateRequestTokens(child, kind);
  }
  return sum;
}

// The provider's own rejection of a request larger than the window. The
// numbers are returned when it gives them. The SDK keeps the provider's text
// in the error body, for a stream error one level deeper.
export function promptTooLong(err: unknown): { tokens?: number; limit?: number } | null {
  const e = (err ?? {}) as { message?: string; error?: { message?: string; error?: { message?: string } } };
  const message = [e.error?.error?.message, e.error?.message, e.message].filter((m) => typeof m === 'string').join('\n');
  const exact = /prompt is too long(?::\s*(\d+) tokens > (\d+) maximum)?/i.exec(message);
  if (exact) return exact[1] ? { tokens: Number(exact[1]), limit: Number(exact[2]) } : {};
  const sum = /input length and `?max_tokens`? exceed context limit:\s*(\d+) \+ (\d+) > (\d+)/i.exec(message);
  return sum ? { tokens: Number(sum[1]), limit: Number(sum[3]) - Number(sum[2]) } : null;
}

// What the model gets instead of a result that does not fit. It says the call
// already ran, so nothing with a side effect is run twice, and how to get the
// content in smaller pieces.
export function oversizedResultReceipt(toolName: string, input: unknown, content: ToolResultContent, savedPath?: string): string {
  const fields = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const target = ['file_path', 'path', 'command', 'pattern', 'url', 'query', 'id'].map((key) => fields[key]).find((v): v is string => typeof v === 'string' && v.length > 0);
  const media = Array.isArray(content) && content.some((b) => b.type !== 'text');
  const bytes = media ? 0 : Buffer.byteLength(toolResultText(content), 'utf8');
  const what = `${toolName || 'Tool'}${target ? ` ${target.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`;
  const recover = media ? 'Request the file again with fewer pages or images at a time.'
    : toolName === 'Read' ? 'Read the file again in smaller ranges with offset and limit.'
    : savedPath ? `The full text is saved at ${savedPath}; read it in ranges with offset and limit.`
    : 'If the content is needed, ask for a smaller part of it.';
  return `[Arco receipt: ${what} ran, but its result (${media ? 'images or PDF pages' : `${Math.ceil(bytes / 1024)} KB`}) did not fit the context window and was left out. Do not repeat a call that changes something. ${recover}]`;
}

type Message = { role?: string; content?: unknown };
type Block = Record<string, unknown> & { type?: string };
const blocksOf = (message: Message | undefined): Block[] => (Array.isArray(message?.content) ? message.content as Block[] : []);

// Whether a reply ends with server results no later text or call follows. The
// provider's usage does not include them yet.
export function endsWithServerResult(content: readonly { type?: string }[]): boolean {
  const last = content.at(-1)?.type;
  return typeof last === 'string' && isServerToolResultType(last);
}

// Web calls made together with a local tool wait for the local result: the
// provider runs them inside the next request, where only it sees their size.
// When it rejects that request, the calls without a result are taken out and
// the agent is told, so sending again does not repeat them. Local calls keep
// their results. Returns how many were taken out.
export function dropPendingServerCalls(messages: Message[], start: number): number {
  if (pendingServerTools(messages, start).length === 0) return 0;
  const answered = new Set(messages.flatMap((m) => blocksOf(m)).filter((b) => isServerToolResultType(b.type ?? '')).map((b) => b.tool_use_id));
  const dropped: Block[] = [];
  for (let i = Math.max(0, start); i < messages.length; i++) {
    if (messages[i].role !== 'assistant') continue;
    const blocks = blocksOf(messages[i]);
    const kept = blocks.filter((b) => b.type !== 'server_tool_use' || answered.has(b.id));
    if (kept.length === blocks.length) continue;
    dropped.push(...blocks.filter((b) => !kept.includes(b)));
    messages[i].content = kept.length > 0 ? kept : [{ type: 'text', text: '[web calls left out]' }];
  }
  const names = dropped.map((b) => {
    const input = (b.input ?? {}) as { url?: unknown; query?: unknown };
    const target = typeof input.url === 'string' ? input.url : typeof input.query === 'string' ? input.query : '';
    return `${String(b.name)}${target ? ` ${target.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`;
  });
  const note = { type: 'text', text: `[Arco receipt: these web calls returned more than the context window can hold, so none of their results are here: ${names.join('; ')}. The other tools of that step ran and their results are above; do not run them again. Do not repeat these web calls together. If the content is needed, read one source at a time and only the part you need, for example with read_url and its pages or limit.]` };
  const last = messages.at(-1)!;
  if (last.role === 'user') last.content = [...(typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : blocksOf(last)), note];
  else messages.push({ role: 'user', content: [note] });
  return dropped.length;
}
