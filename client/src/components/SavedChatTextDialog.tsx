import { useEffect, useRef, useState } from 'react';
import { DialogShell } from './DialogShell';

interface Props {
  cwd: string;
  workflowId: string;
  seq: number;
  onClose: () => void;
}

export function SavedChatTextDialog({ cwd, workflowId, seq, onClose }: Props) {
  const [part, setPart] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ text: string; parts: number }>();
  const [failed, setFailed] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({
      path: cwd, workflowId, view: 'worker-chat-text', seq: String(seq), part: String(part),
    });
    void (async () => {
      try {
        const response = await fetch(`/api/workflows/events?${query}`, { signal: controller.signal });
        if (!response.ok) throw new Error('Saved message unavailable');
        const data = await response.json();
        if (!controller.signal.aborted) {
          setResult(data);
          if (body.current) body.current.scrollTop = 0;
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => controller.abort();
  }, [cwd, workflowId, seq, part, retry]);

  const move = (next: number) => {
    if (!result || next < 0 || next >= result.parts) return;
    setResult(undefined);
    setPart(next);
  };
  return (
    <DialogShell title="Saved message" onClose={onClose} size="viewer" bodyRef={body} dataHelp="chat.saved-text"
      status={<span role="status">{failed ? 'Could not load this part.' : result ? `Part ${part + 1} of ${result.parts}` : 'Loading saved message…'}</span>}
      actions={failed ? <button type="button" onClick={() => { setFailed(false); setRetry(value => value + 1); }}>Retry</button> : (
        <>
          <button type="button" aria-disabled={!result || part === 0} onClick={() => move(part - 1)}>Previous part</button>
          <button type="button" aria-disabled={!result || part + 1 === result.parts} onClick={() => move(part + 1)}>Next part</button>
        </>
      )}>
      {result && <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{result.text}</pre>}
    </DialogShell>
  );
}
