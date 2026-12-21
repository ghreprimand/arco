// ARCHIVE (docs/CLIENT.md) - open the standalone explorer window.
//
// PRIMARY: `window.open` popup. It opens in the SAME browser instance that
// already renders the workspace, so it inherits that window's per-monitor DPI /
// display scaling automatically. A server-spawned `brave --app=` window is a
// fresh process that latches onto ONE scale factor and never re-scales per
// monitor — so it can render too large on one display and too small on another.
// The popup also opens on the user's own machine (correct for remote/tunnelled
// use), whereas a server-side spawn would open on the server.
//
// The popup is chromeless-ish (no tabs/toolbar) in Chromium-family + Firefox and
// is not blocker-affected when triggered from a click (this always is).
//
// FALLBACK: only if the popup is refused (returns null) do we ask the server to
// spawn a chromeless `--app=` window; last resort is a plain new tab.

const EXPLORER_URL = '/?app=explorer';

export type PlanAttachTarget = { kind: 'workflow' | 'cluster'; id: string; cwd: string; name: string };

// `lens` picks the landing lens (`&lens=plans` → the PLANS library,
// `&lens=storage` → STORAGE with the `cwd` project opened). An already-open
// explorer window is re-navigated to it, not duplicated.
export async function openArchive(lens?: 'plans' | 'storage', cwd?: string, target?: PlanAttachTarget): Promise<void> {
  const params = new URLSearchParams({ ...(lens ? { lens } : {}), ...(cwd ? { cwd } : {}), ...(target ? { targetKind: target.kind, targetId: target.id, targetName: target.name, targetCwd: target.cwd } : {}) });
  const url = `${EXPLORER_URL}${params.size ? `&${params}` : ''}`;
  // Same-browser popup — inherits correct per-monitor DPI. Named so a second
  // click focuses the existing window instead of stacking duplicates.
  const win = window.open(url, 'arco-explorer', 'popup,width=1400,height=900');
  if (win) { win.focus(); return; }

  // Popup refused (rare for a user gesture) → server-spawned chromeless window.
  try {
    const res = await fetch(`/api/explorer/open?${params}`, { method: 'POST' });
    const body = (await res.json()) as { ok?: boolean };
    if (body.ok) return;
  } catch {
    /* fall through to a plain tab */
  }
  window.open(url, '_blank');
}
