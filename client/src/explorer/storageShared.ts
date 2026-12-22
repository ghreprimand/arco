// Shared by the STORAGE lens, MEMORY > USAGE and the disk-budget notice: byte
// formatting, the storage action request and the EMPTY SCRATCH wording, so
// every place that offers the action says the same thing.

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB']; let value = n / 1024; let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(1)} ${units[unit]}`;
}

// The server's own words for a failed request, when it sent any.
export async function responseError(response: Response, fallback: string): Promise<string> {
  const data = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null;
  if (typeof data?.message === 'string' && data.message) return data.message;
  if (typeof data?.error === 'string' && data.error) return data.error;
  return `${fallback} (HTTP ${response.status})`;
}

// An operator storage action. The caller has already asked for confirmation.
export async function storageAction(action: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await fetch(`/api/storage/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, confirm: true }) });
  if (!r.ok) throw new Error(await responseError(r, 'The request failed'));
  return await r.json().catch(() => ({})) as Record<string, unknown>;
}

export const EMPTY_SCRATCH_EFFECT = 'EMPTY SCRATCH removes only the files in that conversation\'s scratch folder (.arco/workflows/<id>/scratch/) that are not marked KEEP. Project files, artifacts, plans and conversation history are not touched.';
export const SCRATCH_GIT_WARNING = 'Scratch holds a Git repository or worktree. Check that its work is merged or pushed before emptying.';

export function emptyScratchQuestion(title: string, bytes: number, hasGit?: boolean): string {
  return [
    `Empty the scratch folder of "${title}" (${formatBytes(bytes)})?`,
    'Only unkept files inside its scratch folder are removed. Project files, artifacts, plans, conversation history and KEEP items stay. This cannot be undone.',
    ...(hasGit ? [`Warning: ${SCRATCH_GIT_WARNING}`] : []),
  ].join('\n\n');
}

export function emptiedScratchText(title: string, result: Record<string, unknown>): string {
  const kept = Number(result.keptItems) || 0;
  return `Emptied scratch of "${title}" (${formatBytes(Number(result.removedBytes) || 0)})${kept ? `; ${kept} kept ${kept === 1 ? 'item stays' : 'items stay'}` : ''}.`;
}

// EMPTY CLOSED SCRATCH: one confirmed pass over a project. The server applies
// the same rules again and reports what it actually did.
export interface ClosedScratchSummary { eligible: number; eligibleBytes: number; skippedOpen: number; skippedKept: number; skippedGit: number; skippedGitBytes: number }
interface ScratchRow { id: string; open: boolean; busy?: boolean; scratchBytes?: number; scratchKeptBytes?: number; scratchHasGit?: boolean; keep?: { readable: boolean; whole: boolean } }

// From a project report's conversation rows (MEMORY > USAGE).
export function closedScratchSummary(rows: ScratchRow[]): ClosedScratchSummary {
  const out: ClosedScratchSummary = { eligible: 0, eligibleBytes: 0, skippedOpen: 0, skippedKept: 0, skippedGit: 0, skippedGitBytes: 0 };
  for (const w of rows) {
    const bytes = w.scratchBytes ?? 0;
    if (bytes <= 0) continue;
    if (w.open || w.busy) { out.skippedOpen++; continue; }
    if (w.keep && !w.keep.readable) continue;
    if (w.keep?.whole) { out.skippedKept++; continue; }
    if (w.scratchHasGit) { out.skippedGit++; out.skippedGitBytes += bytes; continue; }
    // Scratch that holds only kept files has nothing to empty.
    const unkept = bytes - (w.scratchKeptBytes ?? 0);
    if (unkept <= 0) continue;
    out.eligible++; out.eligibleBytes += unkept;
  }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function emptyClosedScratchQuestion(project: string, s: ClosedScratchSummary): string {
  const skipped = [
    s.skippedKept ? `${plural(s.skippedKept, 'conversation is', 'conversations are')} skipped because ${s.skippedKept === 1 ? 'it is' : 'they are'} marked KEEP.` : '',
    s.skippedGit ? `${plural(s.skippedGit, 'conversation', 'conversations')} with a Git repository or worktree in scratch (${formatBytes(s.skippedGitBytes)}) ${s.skippedGit === 1 ? 'is' : 'are'} skipped; inspect ${s.skippedGit === 1 ? 'it' : 'them'} and use EMPTY SCRATCH on each.` : '',
  ].filter(Boolean);
  return [
    `Empty the scratch folders of ${plural(s.eligible, 'closed conversation', 'closed conversations')} in ${project} (${formatBytes(s.eligibleBytes)})?`,
    'Untouched: open and working conversations, artifacts, plans, task boards, conversation history, KEEP items and project files. This cannot be undone.',
    ...skipped,
  ].join('\n\n');
}

export function emptiedClosedScratchText(project: string, r: Record<string, unknown>): string {
  const n = (k: string) => Number(r[k]) || 0;
  const skipped = [
    n('skippedOpen') ? `${n('skippedOpen')} open or working` : '',
    n('skippedKept') ? `${n('skippedKept')} kept` : '',
    n('skippedGit') ? `${n('skippedGit')} holding Git (${formatBytes(n('skippedGitBytes'))})` : '',
  ].filter(Boolean);
  const failures = Array.isArray(r.failures) ? r.failures as Array<{ workflowId?: string; message?: string }> : [];
  return [
    `Emptied scratch of ${plural(n('emptiedWorkflows'), 'closed conversation', 'closed conversations')} in ${project}: ${formatBytes(n('freedBytes'))} freed${n('kept') ? `, ${plural(n('kept'), 'kept item stays', 'kept items stay')}` : ''}.`,
    skipped.length ? `Skipped: ${skipped.join(', ')}.` : '',
    n('failed') ? `${plural(n('failed'), 'conversation', 'conversations')} could not be emptied completely: ${failures.map((f) => `${String(f.workflowId ?? '').slice(0, 8)} ${f.message ?? ''}`.trim()).join('; ')}.` : '',
  ].filter(Boolean).join(' ');
}
