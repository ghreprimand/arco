import { useEffect, useState } from 'react';
import { openArchive } from '../explorer/launch';
import { formatBytes } from '../explorer/storageShared';

const DISMISSED_KEY = 'arco_storage_budget_dismissed_at';
const HIDE_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 15 * 60 * 1000;

const dismissedAt = () => { try { return Number(localStorage.getItem(DISMISSED_KEY)) || 0; } catch { return 0; } };

// Shown in the workbench while Arco's storage is over the disk budget set in
// ARTIFACTS > STORAGE > STORAGE SETTINGS. It reads the last measurement only
// (GET /api/storage/budget never starts a scan), on load, when the window
// regains focus and every 15 minutes. DISMISS hides it in this browser for 24
// hours; it removes nothing.
export function StorageBudgetNotice() {
  const [over, setOver] = useState<{ totalBytes: number; limitBytes: number } | null>(null);
  const [hiddenAt, setHiddenAt] = useState(dismissedAt);
  useEffect(() => {
    let cancelled = false;
    const read = () => {
      fetch('/api/storage/budget')
        .then((r) => r.ok ? r.json() as Promise<{ over?: boolean; totalBytes?: number | null; limitBytes?: number }> : null)
        .then((d) => { if (!cancelled && d) setOver(d.over === true && typeof d.totalBytes === 'number' && typeof d.limitBytes === 'number' ? { totalBytes: d.totalBytes, limitBytes: d.limitBytes } : null); })
        .catch(() => { /* keep the last answer */ });
    };
    read();
    const timer = window.setInterval(read, POLL_MS);
    window.addEventListener('focus', read);
    return () => { cancelled = true; window.clearInterval(timer); window.removeEventListener('focus', read); };
  }, []);
  if (!over || Date.now() - hiddenAt < HIDE_MS) return null;
  const dismiss = () => { const now = Date.now(); try { localStorage.setItem(DISMISSED_KEY, String(now)); } catch { /* still hide for this page */ } setHiddenAt(now); };
  const button = { padding: '3px 10px', fontSize: '10px', letterSpacing: '1.5px', cursor: 'pointer' } as const;
  return (
    <div
      role="status"
      data-help="storage.budget-notice"
      data-storage-budget-notice
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: '6px 12px',
        padding: '5px 12px', background: 'var(--color-bg-sunken)', borderBottom: '1px solid var(--color-warning, var(--color-border-hairline))',
        color: 'var(--color-fg)', fontSize: '12px', flexShrink: 0, overflowWrap: 'anywhere',
      }}
    >
      <span>Arco's storage ({formatBytes(over.totalBytes)}) is over the disk budget of {formatBytes(over.limitBytes)}.</span>
      <button type="button" className="display-font" data-help="storage.budget-notice" onClick={() => { void openArchive('storage'); }} style={button}>OPEN STORAGE</button>
      <button type="button" className="display-font" data-help="storage.budget-notice" aria-label="Dismiss the disk budget notice for 24 hours" onClick={dismiss} style={button}>DISMISS</button>
    </div>
  );
}
