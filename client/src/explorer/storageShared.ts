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
