// A reasoning model's structured reasoning arrives as fragments keyed by
// index. The assembled list is sent back unchanged with the assistant message
// during the same turn's tool rounds, which vendors that sign their reasoning
// require. Text-like fields concatenate; every other field keeps its last
// non-null value.
type ReasoningDetail = Record<string, unknown>;
const CONCATENATED = new Set(['text', 'summary', 'data']);

export function mergeReasoningDetails(acc: ReasoningDetail[], delta: unknown): void {
  if (!Array.isArray(delta)) return;
  for (const raw of delta) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as ReasoningDetail;
    const index = typeof item.index === 'number' ? item.index : undefined;
    const last = acc[acc.length - 1];
    const target = index !== undefined
      ? acc.find((entry) => entry.index === index && entry.type === item.type)
      : last && last.type === item.type && last.index === undefined ? last : undefined;
    if (!target) { acc.push({ ...item }); continue; }
    for (const [key, value] of Object.entries(item)) {
      if (value === null || value === undefined) continue;
      if (CONCATENATED.has(key) && typeof value === 'string' && typeof target[key] === 'string') target[key] = (target[key] as string) + value;
      else target[key] = value;
    }
  }
}
