import type { WorkflowOutput } from '@arco/shared';

const keyOf = (output: WorkflowOutput) => `${output.workflowId}:${output.id}`;

// Merge a refreshed Outputs list into the one on screen (docs/CLIENT.md
// "Outputs"). Items that are still listed keep their place, and keep their
// object when nothing about them changed, so a background refresh never moves
// the row being read. New items go first; items no longer listed drop out.
// Returns `previous` itself when nothing changed.
export function reconcileOutputs(previous: WorkflowOutput[], next: WorkflowOutput[]): WorkflowOutput[] {
  if (!previous.length) return next;
  const fresh = new Map(next.map(output => [keyOf(output), output]));
  const known = new Set(previous.map(keyOf));
  let changed = false;
  const kept: WorkflowOutput[] = [];
  for (const old of previous) {
    const now = fresh.get(keyOf(old));
    if (!now) { changed = true; continue; }
    if (JSON.stringify(now) === JSON.stringify(old)) kept.push(old);
    else { kept.push(now); changed = true; }
  }
  const added = next.filter(output => !known.has(keyOf(output)));
  return changed || added.length ? [...added, ...kept] : previous;
}

// What happened to the file open in the preview since it was opened.
export function previewChange(open: WorkflowOutput, list: WorkflowOutput[]): 'removed' | 'changed' | null {
  const now = list.find(output => keyOf(output) === keyOf(open));
  if (!now || now.missing) return 'removed';
  return now.updatedAt > open.updatedAt ? 'changed' : null;
}
