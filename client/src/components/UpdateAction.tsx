import { createPortal } from 'react-dom';
import { checkBuild } from '../buildCheck';
import { confirmationSurfaceSize, WorkSurfaceControls } from './workSurface/WorkSurfaceControls';
import { useEffect, useId, useRef, useState } from 'react';
import { useAppUpdateStore } from '../stores/appUpdateStore';

type State = { mode: 'service' | 'foreground' | 'docker'; platform?: string; packaged?: boolean; result: { outcome: string; message?: string; attemptId?: string } | null };
export function UpdateAction({ latest, url, autoConfirm = false }: { latest: string | null; url: string | null; autoConfirm?: boolean }) {
  const surface = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State | null>(null);
  const [lookup, setLookup] = useState<'checking' | 'failed'>('checking');
  const [retry, setRetry] = useState(0);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [resultMessage, setResultMessage] = useState('');
  const [fallback, setFallback] = useState(false);
  const resultSurfaceId = useId();
  const ownsResult = useAppUpdateStore((s) => s.resultSurfaces[0] === resultSurfaceId);
  const updating = useAppUpdateStore((s) => s.updating);
  const hasState = state !== null;
  useEffect(() => {
    if (!hasState) return;
    // An open control owns the result instead of the global notice. Starting an
    // update moves ownership to the exact control whose button was pressed.
    useAppUpdateStore.getState().showResultAt(resultSurfaceId);
    return () => useAppUpdateStore.getState().removeResultSurface(resultSurfaceId);
  }, [hasState, resultSurfaceId]);
  // null means the start request is in flight; a string fences later polls to
  // that attempt. A new page can display any result the server still reports.
  const startedAttempt = useRef<string | null | undefined>(undefined);
  // Publish only real changes of this instance's own flag. Its initial false is
  // not a change (a second effect run under StrictMode must not publish either),
  // so a newly mounted instance never clears an update another one started.
  const published = useRef(false);
  useEffect(() => {
    if (pending === published.current) return;
    published.current = pending;
    useAppUpdateStore.getState().setUpdating(pending);
  }, [pending]);
  const asked = useRef(false);
  useEffect(() => {
    if (autoConfirm && !asked.current && state?.mode === 'service' && latest) { asked.current = true; setConfirm(latest); }
  }, [autoConfirm, state, latest]);
  useEffect(() => {
    if (confirm !== null && confirm !== latest) setConfirm(null);
  }, [confirm, latest]);
  useEffect(() => {
    let live = true; let request = 0;
    let controller: AbortController | undefined;
    const refresh = async () => {
      if (controller) return;
      const sequence = ++request;
      const current = new AbortController();
      controller = current;
      const timeout = setTimeout(() => current.abort(), 8000);
      try {
        const response = await fetch('/api/update-manager', { signal: current.signal });
        if (!response.ok) throw new Error('Install mode unavailable');
        const next = await response.json() as State;
        if (!live || sequence !== request) return;
        if (!next || !['service', 'foreground', 'docker'].includes(next.mode)) throw new Error('Install mode unavailable');
        setState(next);
        if (next.result?.outcome === 'running') { setResultMessage(''); setPending(true); }
        else if (next.result?.outcome === 'updated' || next.result?.outcome === 'failed' || next.result?.outcome === 'unchanged') {
          if (startedAttempt.current === null || (startedAttempt.current && next.result.attemptId !== startedAttempt.current)) return;
          if (next.result.outcome === 'updated' && startedAttempt.current) void checkBuild();
          startedAttempt.current = undefined;
          useAppUpdateStore.getState().setUpdating(false);
          setPending(false); setMessage(''); setResultMessage(next.result.message || (next.result.outcome === 'updated' ? 'Update complete.' : next.result.outcome === 'unchanged' ? 'Already on the newest release.' : 'Update failed.'));
        } else setResultMessage('');
      } catch {
        if (live && sequence === request) {
          if (!pending && !useAppUpdateStore.getState().updating) setState(null);
          setConfirm(null); setLookup('failed');
        }
      } finally { clearTimeout(timeout); if (controller === current) controller = undefined; }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, pending ? 2000 : 30_000);
    return () => { live = false; controller?.abort(); clearInterval(timer); };
  }, [pending, retry]);
  const start = async () => {
    useAppUpdateStore.getState().showResultAt(resultSurfaceId, true);
    startedAttempt.current = null;
    setConfirm(null); setPending(true); setFallback(false); setResultMessage(''); setMessage('Starting update. Arco will reconnect after restart.');
    try {
      const response = await fetch('/api/update-manager', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedLatest: latest }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not start update.');
      startedAttempt.current = typeof result.attemptId === 'string' ? result.attemptId : undefined;
    } catch (error) { startedAttempt.current = undefined; setPending(false); setFallback(true); setMessage(error instanceof Error ? error.message : 'Could not start update.'); }
  };
  if (pending || updating) return <div data-help="settings.update-action" style={{ marginTop: 8 }}>
    <div role="status">{message || 'Update in progress. Arco will reconnect after restart.'}</div>
  </div>;
  if (!state) return <div data-help="settings.update-action" style={{ marginTop: 8 }}>
    <div role="status">{lookup === 'checking' ? 'Checking how Arco is installed...' : 'Could not check how Arco is installed.'}</div>
    <p>If installed with npm, finish active turns, then run <code>arco update</code> in a separate terminal on the Arco host and follow its restart instructions. For other installations, see Update instructions.</p>
    <button type="button" onClick={() => { setLookup('checking'); setRetry(value => value + 1); }}>RETRY</button>{' '}
    <a href="https://github.com/ghreprimand/arco/blob/main/docs/OPERATIONS.md#updating-arco" target="_blank" rel="noopener noreferrer">Update instructions</a>
  </div>;
  const dockerTag = latest && /^v\d+\.\d+\.\d+$/.test(latest) ? latest : null;
  const command = state.mode === 'docker'
    ? dockerTag ? `git fetch --tags origin && git checkout --detach ${dockerTag} && docker compose up -d --build` : null
    : state.packaged ? 'arco update' : 'npm run arco:update';
  const powershellCommand = state.mode === 'docker' && dockerTag ? `git fetch --tags origin; if ($LASTEXITCODE -eq 0) { git checkout --detach ${dockerTag}; if ($LASTEXITCODE -eq 0) { docker compose up -d --build } }` : null;
  const copy = (value: string) => {
    if (!navigator.clipboard) { setMessage('Could not copy the command.'); return; }
    void navigator.clipboard.writeText(value).then(() => setMessage('Command copied.'), () => setMessage('Could not copy the command.'));
  };
  return <div data-help="settings.update-action" style={{ marginTop: 8 }}>
    {state.mode === 'service' && latest ? <button type="button" disabled={pending} onClick={() => setConfirm(latest)}>UPDATE AND RESTART</button> : <>
      {state.mode === 'foreground' && state.platform === 'win32' && <div>Stop Arco before updating, then run {state.packaged ? 'arco start' : 'npm start'}.</div>}
      {state.mode === 'foreground' && state.platform === 'darwin' && <div>Restart the foreground process or the configured launchd job after updating.</div>}
      {command ? <><code>{command}</code>{' '}
      <button type="button" onClick={() => copy(command)}>COPY COMMAND</button>{powershellCommand && <button type="button" onClick={() => copy(powershellCommand)}>COPY POWERSHELL COMMAND</button>}</> : <span>Check for a release to get the Docker update command.</span>}
    </>}
    {fallback && <div><code>{state.packaged ? 'arco update' : 'npm run arco:update'}</code>{' '}<button type="button" onClick={() => copy(state.packaged ? 'arco update' : 'npm run arco:update')}>COPY COMMAND</button></div>}
    {message && <div role="status">{message}</div>}
    {ownsResult && resultMessage && <div role="status">{resultMessage}</div>}
    {confirm !== null && confirm === latest && createPortal(<div role="dialog" aria-modal="true" aria-label="Confirm update" style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div ref={surface} style={{ background: 'var(--color-bg-elevated)', color: 'var(--color-fg)', border: '1px solid var(--color-border)', padding: 20, ...confirmationSurfaceSize }}>
        <WorkSurfaceControls surface={surface} storageKey="update-confirm" />
        <p>Update to {latest} and restart Arco? Running turns will stop.</p>
        {url && <p><a href={url} target="_blank" rel="noopener noreferrer">Release notes</a></p>}
        <button type="button" onClick={() => void start()}>UPDATE AND RESTART</button>{' '}
        <button type="button" onClick={() => setConfirm(null)}>CANCEL</button>
      </div>
    </div>, document.body)}
  </div>;
}
