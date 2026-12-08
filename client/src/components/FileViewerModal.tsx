import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { contentSurfaceSize, WorkSurfaceControls } from './workSurface/WorkSurfaceControls';
import { usePhoneLayout } from '../layout/layoutRange';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import 'highlight.js/styles/atom-one-dark.css';
import { CodeEditor, type CodeEditorHandle, type EditorSelection } from './editor/CodeEditor';
import { AiEditAffordance } from './editor/AiEditAffordance';

type FilePayload =
  | { type: 'text'; content: string; size: number; resolvedPath?: string; htmlPreview?: string; downloadUrl?: string }
  | { type: 'image'; dataUrl: string; size: number; resolvedPath?: string; downloadUrl?: string }
  | { type: 'audio' | 'video' | 'pdf'; url: string; size: number; resolvedPath?: string; downloadUrl?: string }
  | { type: 'binary'; size: number; resolvedPath?: string; downloadUrl?: string }
  | { type: 'too-large'; size: number; kind: 'text' | 'image'; resolvedPath?: string }
  | { type: 'choices'; choices: Array<{ workflowId?: string; name: string; resolvedPath?: string; readUrl?: string }>; truncated?: boolean; error?: string; searchMoreUrl?: string }
  | { type: 'error'; error: string; refreshUrl?: string };
type ViewerPayload = FilePayload & { artifactOwner?: string };

interface Props {
  readUrl?: string;
  previewHtml?: boolean;
  initialEditing?: boolean;
  saveRequest?: { url: string; body: Record<string, unknown> };
  path: string;
  onClose: () => void;
  // When the literal path 404s, the server retries inside the workflow's
  // artifacts dir if these are supplied. Lets chat-text filename clicks
  // (which guess at locations) recover when the agent wrote the file as an
  // artifact rather than into the cwd-relative slot we predicted.
  // The viewing workflow authorizes the read; the source identifies the
  // member whose message mentioned the file.
  fallback?: { cwd: string; workflowId: string; sourceWorkflowId?: string; destination?: boolean };
  // A6 — supplied only by callers whose file is known to live under a real
  // workflow cwd (the FILES explorer). Presence enables the Edit/Lock toggle;
  // its cwd is what the server resolves the write against (path-escape guard).
  // Absent ⇒ read-only viewer (chat/history artifacts may sit outside any cwd).
  editContext?: { cwd: string; workflowId?: string };
  // D5 — open scrolled to a specific 1-based line (the Review tab's findings
  // list jumps here). Best-effort: we estimate the offset by line-height
  // against the scroll container rather than instrumenting per-line DOM, which
  // keeps it working across the markdown / code / plain render paths. Absent ⇒
  // open at the top, today's behavior.
  startLine?: number;
  // A note shown above the content, such as a file that changed or was removed
  // while open. RELOAD appears with it when `onReload` is given and there are
  // no unsaved edits; raising `reloadToken` reads the file again in place.
  notice?: string;
  onReload?: () => void;
  reloadToken?: number;
  onSaved?: () => void;
}

// Map file extensions to the highlight.js language tag we wrap them with
// when we render as a fenced code block. Anything not in this table falls
// through to plain <pre>.
const CODE_LANGS: Record<string, string> = {
  ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript',
  py: 'python', rb: 'ruby', rs: 'rust', go: 'go', java: 'java', kt: 'kotlin', swift: 'swift',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash',
  yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini',
  json: 'json', xml: 'xml', html: 'xml', htm: 'xml', svg: 'xml',
  css: 'css', scss: 'scss', less: 'less',
  sql: 'sql', graphql: 'graphql', gql: 'graphql',
  lua: 'lua', php: 'php', pl: 'perl', r: 'r',
  dockerfile: 'dockerfile', makefile: 'makefile', cmake: 'cmake',
  diff: 'diff', patch: 'diff',
};

type RenderKind = 'markdown' | 'code' | 'plain';

function classifyFile(path: string, content: string): { kind: RenderKind; lang?: string } {
  const name = (path.split('/').pop() || '').toLowerCase();
  if (name === 'dockerfile') return { kind: 'code', lang: 'dockerfile' };
  if (name === 'makefile') return { kind: 'code', lang: 'makefile' };
  const ext = name.includes('.') ? name.split('.').pop()! : '';
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx') return { kind: 'markdown' };
  if (ext in CODE_LANGS) return { kind: 'code', lang: CODE_LANGS[ext] };
  // Look for a shebang — many script files have no extension
  if (content.startsWith('#!')) {
    const line = content.slice(0, 120).split('\n')[0];
    if (/(bash|sh|zsh)/.test(line)) return { kind: 'code', lang: 'bash' };
    if (/python/.test(line)) return { kind: 'code', lang: 'python' };
    if (/node/.test(line)) return { kind: 'code', lang: 'javascript' };
  }
  return { kind: 'plain' };
}

export function FileViewerModal({ path, onClose, fallback, editContext, startLine, readUrl, previewHtml, saveRequest, initialEditing = false, notice, onReload, reloadToken, onSaved }: Props) {
  const surface = useRef<HTMLDivElement>(null);
  const phone = usePhoneLayout();
  const [payload, setPayload] = useState<ViewerPayload | null>(null);
  const [rawMode, setRawMode] = useState(false);
  const [artifactChoice, setArtifactChoice] = useState<string | null>(null);
  const [choiceUrl, setChoiceUrl] = useState<string | null>(null);
  const [searchUrl, setSearchUrl] = useState<string | null>(null);
  const refreshController = useRef<AbortController | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  useEffect(() => { setArtifactChoice(null); setChoiceUrl(null); setSearchUrl(null); setMediaError(false); }, [path, fallback?.workflowId, fallback?.cwd, fallback?.sourceWorkflowId, fallback?.destination]);
  // A6 editing state. `editing` flips the buffer writable + reveals Save;
  // default is Locked (read-only). `buffer` holds the live edit; `loadedText`
  // is the last-saved/loaded baseline so the dirty flag is a simple compare.
  const [editing, setEditing] = useState(false);
  const [buffer, setBuffer] = useState('');
  const currentBuffer = useRef(buffer);
  currentBuffer.current = buffer;
  const [loadedText, setLoadedText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // A7 — live editor selection + an imperative handle for the AI-edit Accept
  // splice. `wholeDoc` flips when SELECT ALL is used (whole-document edit).
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const [selection, setSelection] = useState<EditorSelection>({ from: 0, to: 0, text: '' });
  const [wholeDoc, setWholeDoc] = useState(false);
  // D5 — the read-only scroll container, used for the startLine jump.
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  const applyPayload = useCallback((next: ViewerPayload) => {
    setPayload(next);
    // Seed the edit baseline from text payloads; reset edit UI on (re)load.
    if (next.type === 'text') {
      setBuffer(next.content);
      setLoadedText(next.content);
      if (next.htmlPreview !== undefined) setRawMode(false);
    }
    setEditing(initialEditing && next.type === 'text');
    setSaveError(null);
  }, [initialEditing]);

  useEffect(() => {
    setRefreshing(false);
    return () => {
      refreshController.current?.abort();
      refreshController.current = null;
    };
  }, [path, fallback?.cwd, fallback?.workflowId, fallback?.sourceWorkflowId, readUrl]);

  async function refreshGeminiOutputs() {
    if (payload?.type !== 'error' || !payload.refreshUrl || refreshController.current) return;
    const controller = new AbortController();
    refreshController.current = controller;
    setRefreshing(true);
    try {
      const response = await fetch(payload.refreshUrl, { method: 'POST', signal: controller.signal });
      const next = await response.json() as ViewerPayload;
      if (!controller.signal.aborted) applyPayload(next);
    } catch {
      if (!controller.signal.aborted) applyPayload({ ...payload, error: 'Gemini Outputs could not be refreshed. Try again.' });
    } finally {
      if (refreshController.current === controller) refreshController.current = null;
      if (!controller.signal.aborted) setRefreshing(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ path });
    if (previewHtml) params.set('previewHtml', '1');
    if (fallback) {
      params.set('cwd', fallback.cwd);
      params.set('workflowId', fallback.workflowId);
      if (fallback.sourceWorkflowId) params.set('sourceWorkflowId', fallback.sourceWorkflowId);
      if (fallback.destination) params.set('destination', '1');
      if (artifactChoice) params.set('artifactOwner', artifactChoice);
    }
    fetch(choiceUrl || searchUrl || readUrl || `/api/file-content?${params.toString()}`)
      .then((r) => r.json() as Promise<ViewerPayload>)
      .then((p) => { if (!cancelled) applyPayload(p); })
      .catch((e) => { if (!cancelled) applyPayload({ type: 'error', error: String(e) }); });
    return () => { cancelled = true; };
  }, [path, fallback?.cwd, fallback?.workflowId, fallback?.sourceWorkflowId, fallback?.destination, readUrl, previewHtml, applyPayload, artifactChoice, choiceUrl, searchUrl, reloadToken]);

  const dirty = editing && buffer !== loadedText;

  // Confirm-on-close-if-dirty so an accidental backdrop/Esc click doesn't
  // silently drop unsaved hand-edits.
  const attemptClose = () => {
    if (dirty && !window.confirm('You have unsaved edits. Discard them and close?')) return;
    onClose();
  };

  // The viewer is the topmost layer wherever it opens, so Escape belongs to it
  // alone. Listening on document runs before the window listeners of a panel
  // underneath (a narrow-layout SlideOut), and marking the event handled makes
  // them leave it; a declined discard prompt keeps both open. A dialog above
  // the viewer captures Escape first and never reaches this.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      attemptClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // attemptClose closes over `dirty`; re-bind when it changes so the confirm
    // gate reflects current buffer state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, onClose]);

  // D5 — once a text payload has rendered, scroll to the requested line.
  // Estimate the y-offset by line-height: instrumenting per-line DOM would
  // mean owning the highlighter's output across three render paths (markdown /
  // code fence / plain pre), so an estimate keyed off the rendered scroll
  // height is the pragmatic, cross-render choice. rAF lets the markdown/
  // highlight pass paint before we measure. Editing mode owns its own scroll
  // (CodeMirror), so we skip the jump there.
  useEffect(() => {
    if (!startLine || startLine < 1 || editing) return;
    if (payload?.type !== 'text') return;
    const el = scrollBodyRef.current;
    if (!el) return;
    const lineCount = Math.max(1, payload.content.split('\n').length);
    const raf = requestAnimationFrame(() => {
      const target = el.scrollHeight * ((startLine - 1) / lineCount);
      // Bias up by ~a third of the viewport so the target line sits near the
      // top third rather than flush against the very top edge.
      el.scrollTop = Math.max(0, target - el.clientHeight / 3);
    });
    return () => cancelAnimationFrame(raf);
  }, [startLine, payload, editing]);

  // Show the path the server actually read; until it answers, or when it
  // could not read the file, show only what was asked for.
  const shownPath = (payload && 'resolvedPath' in payload && payload.resolvedPath) || path;
  const filename = path.split(/[\\/]/).pop() || path;

  const canEdit = !!editContext && payload?.type === 'text';

  const handleSave = async () => {
    if (!editContext) return;
    setSaving(true);
    setSaveError(null);
    try {
      const r = await fetch(saveRequest?.url || '/api/files/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cwd: editContext.cwd,
          ...(editContext.workflowId ? { wfid: editContext.workflowId } : {}),
          path,
          content: buffer,
          ...(saveRequest?.body ?? {}),
        }),
      });
      const body = (await r.json()) as { ok?: boolean; error?: string };
      if (!r.ok || !body.ok) {
        setSaveError(body.error || `save failed (${r.status})`);
        return;
      }
      // The response acknowledges the submitted buffer, not later edits.
      setLoadedText(buffer);
      setPayload((p) => (p && p.type === 'text' ? { ...p, content: buffer, size: new Blob([buffer]).size } : p));
      setEditing(currentBuffer.current !== buffer);
      onSaved?.();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  // Portal to document.body so `position: fixed` escapes any transformed
  // ancestor. Chat rows live inside the virtualizer's `transform: translateY`
  // container, which otherwise becomes the containing block for fixed
  // descendants — clipping the modal into the row's local coord space.
  const body = typeof document !== 'undefined' ? document.body : null;
  if (!body) return null;

  const classification = useMemo(() => {
    if (payload?.type !== 'text') return null;
    const c = classifyFile(path, payload.content);
    // JSON: pretty-print for readability before syntax highlighting
    if (c.kind === 'code' && c.lang === 'json') {
      try {
        const pretty = JSON.stringify(JSON.parse(payload.content), null, 2);
        return { ...c, prettyContent: pretty };
      } catch { /* not valid JSON: highlight raw */ }
    }
    return c;
  }, [payload, path]);

  // Keep defaults in a CSS variable: saved dimensions and maximize/restore
  // can override width without losing the current formatted/raw reset target.
  useLayoutEffect(() => {
    const el = surface.current;
    if (!el) return;
    const reading = scrollBodyRef.current?.querySelector<HTMLElement>('[data-document-column]');
    const measure = () => {
      let width = String(contentSurfaceSize.width);
      if (reading && !rawMode && !editing && (classification?.kind === 'markdown' || classification?.kind === 'plain')) {
        const column = Number.parseFloat(window.getComputedStyle(reading).maxWidth);
        const wideTable = [...reading.querySelectorAll('table')].some(table => table.scrollWidth > Math.min(column, reading.clientWidth) + 1);
        if (Number.isFinite(column) && !wideTable) width = `min(calc(96vw / var(--ui-scale, 1)), ${column + 38}px)`;
      }
      el.style.setProperty('--file-viewer-width', width);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (reading) observer?.observe(reading);
    window.addEventListener('resize', measure);
    window.addEventListener('arco:ui-scale', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); window.removeEventListener('arco:ui-scale', measure); };
  }, [payload, classification, rawMode, editing]);

  const html = payload?.type === 'text' ? payload.htmlPreview : undefined;
  const showHtml = !!html && !rawMode && !editing;
  const canFormat = html !== undefined ? !!html : classification && classification.kind !== 'plain';
  const mediaKind = !phone && (payload?.type === 'audio' || payload?.type === 'video') ? payload.type : null;
  const surfaceKind = mediaKind || 'document';
  const mediaSize: React.CSSProperties = mediaKind === 'audio'
    ? { width: 'min(calc(96vw / var(--ui-scale, 1)), 38em)', height: 'auto' }
    : mediaKind === 'video'
      ? { width: 'min(calc(90vw / var(--ui-scale, 1)), 100em)', height: 'calc(85vh / var(--ui-scale, 1))' }
      : {};

  return createPortal(
    <div
      onClick={attemptClose}
      data-phone-dialog={phone && html !== undefined ? 'full' : undefined}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.75)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: 'calc(2vw / var(--ui-scale, 1))',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glow-border"
        key={surfaceKind}
        ref={surface}
        data-dialog-surface="viewer"
        style={{
          ...contentSurfaceSize,
          width: 'var(--file-viewer-width, min(calc(90vw / var(--ui-scale, 1)), 140em))',
          ...mediaSize,
          background: 'var(--color-bg)',
          border: '1px solid var(--color-border-bright)',
          borderRadius: '6px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '10px 16px',
            borderBottom: '1px solid var(--color-border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexShrink: 0,
          }}
        >
          <div style={{ minWidth: 0, overflow: 'auto' }}>
            <div
              className="display-font glow-text-cyan"
              style={{ fontSize: '12px', letterSpacing: '1px' }}
            >
              {filename}{payload?.artifactOwner ? ` - ${payload.artifactOwner}` : ''}
            </div>
            <div
              style={{
                fontSize: '10px',
                color: 'var(--color-fg-muted)',
                marginTop: '2px',
                overflowWrap: 'anywhere',
                whiteSpace: 'normal',
                userSelect: 'text',
              }}
              title={shownPath}
            >
              {shownPath}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '6px', flexShrink: html === undefined ? 0 : 1, flexWrap: html === undefined ? undefined : 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
            <WorkSurfaceControls key={surfaceKind} storageKey={mediaKind ? `file-viewer-${mediaKind}` : 'file-viewer'} surface={surface} />
            {dirty && (
              <span
                title="Unsaved edits"
                style={{ color: 'var(--color-warning)', fontSize: '10px', letterSpacing: '0.5px' }}
                className="display-font"
              >
                ● UNSAVED
              </span>
            )}
            {canEdit && (
              <button
                onClick={() => {
                  // Flipping back to Lock with unsaved edits: confirm discard,
                  // then restore the loaded baseline so the buffer matches disk.
                  if (editing) {
                    if (dirty && !window.confirm('Discard unsaved edits?')) return;
                    setBuffer(loadedText);
                    setEditing(false);
                  } else {
                    setRawMode(false); // editing always uses the code surface
                    setEditing(true);
                  }
                  setSaveError(null);
                }}
                data-help="fileviewer.toggle-edit"
                className="display-font"
                title={editing ? 'Lock the file (read-only)' : 'Edit this file'}
                style={{
                  background: editing ? 'var(--color-accent-primary-a10)' : 'transparent',
                  border: '1px solid var(--color-border-hairline)',
                  borderRadius: '3px',
                  color: 'var(--color-accent-primary-dim)',
                  cursor: 'pointer',
                  fontSize: '10px',
                  padding: '4px 10px',
                  letterSpacing: '1px',
                }}
              >
                {editing ? 'LOCK' : 'EDIT'}
              </button>
            )}
            {editing && (
              <button
                onClick={handleSave}
                disabled={saving || !dirty}
                className="display-font"
                title={dirty ? 'Save changes to disk' : 'No changes to save'}
                style={{
                  background: 'transparent',
                  border: '1px solid var(--color-border-hairline)',
                  borderRadius: '3px',
                  color: dirty ? 'var(--color-success)' : 'var(--color-fg-muted)',
                  cursor: saving || !dirty ? 'default' : 'pointer',
                  fontSize: '10px',
                  padding: '4px 10px',
                  letterSpacing: '1px',
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving ? 'SAVING…' : 'SAVE'}
              </button>
            )}
            {editing && editContext?.workflowId && (
              <button
                onClick={() => { const sel = editorRef.current?.selectAll(); if (sel) { setSelection(sel); setWholeDoc(true); } }}
                data-help="aiedit.selectall"
                className="display-font"
                title="Select the whole document for a whole-doc AI edit"
                style={{
                  background: 'transparent',
                  border: '1px solid var(--color-border-hairline)',
                  borderRadius: '3px',
                  color: 'var(--color-accent-primary-dim)',
                  cursor: 'pointer',
                  fontSize: '10px',
                  padding: '4px 10px',
                  letterSpacing: '1px',
                }}
              >
                SELECT ALL
              </button>
            )}
            {canFormat && !editing && (
              <button
                onClick={() => setRawMode(!rawMode)}
                data-help={html === undefined ? 'fileviewer.toggle-raw' : 'fileviewer.toggle-html'}
                className="display-font"
                title={html !== undefined ? (rawMode ? 'Show HTML preview' : 'Show HTML source') : (rawMode ? 'Switch to formatted view' : 'Switch to raw view')}
                style={{
                  background: 'transparent',
                  border: '1px solid var(--color-border-hairline)',
                  borderRadius: '3px',
                  color: 'var(--color-accent-primary-dim)',
                  cursor: 'pointer',
                  fontSize: '10px',
                  padding: '4px 10px',
                  letterSpacing: '1px',
                }}
              >
                {html !== undefined ? (rawMode ? 'PREVIEW' : 'SOURCE') : (rawMode ? 'FORMATTED' : 'RAW')}
              </button>
            )}
            <button
              onClick={attemptClose}
              className="display-font"
              style={{
                background: 'transparent',
                border: '1px solid var(--color-border-hairline)',
                borderRadius: '3px',
                color: 'var(--color-accent-primary-dim)',
                cursor: 'pointer',
                fontSize: '14px',
                width: '26px',
                height: '26px',
              }}
            >
              ×
            </button>
          </div>
        </div>

        {saveError && (
          <div
            style={{
              padding: '6px 16px',
              borderBottom: '1px solid var(--color-border-hairline)',
              fontSize: '11px',
              color: 'var(--color-danger)',
              flexShrink: 0,
            }}
          >
            Save failed: {saveError}
          </div>
        )}

        {notice && (
          <div role="status" data-testid="file-viewer-notice" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '6px 16px', borderBottom: '1px solid var(--color-border-hairline)', fontSize: '11px', color: 'var(--color-warning)', flexShrink: 0 }}>
            <span style={{ flex: 1, minWidth: 0 }}>{notice}</span>
            {onReload && !dirty && <button type="button" data-help="rightpanel.outputs.reload" onClick={onReload}>RELOAD</button>}
          </div>
        )}

        {/* Editing surface: CodeMirror takes over the whole body. No inner
            padding so the gutter sits flush; the editor scrolls itself. */}
        {editing && payload?.type === 'text' ? (
          <div className="arco-file-body" style={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative' }}>
            <CodeEditor
              ref={editorRef}
              value={buffer}
              language={classification?.kind === 'code' ? classification.lang : classification?.kind === 'markdown' ? 'markdown' : undefined}
              readOnly={false}
              onChange={setBuffer}
              onSelectionChange={(sel) => { setSelection(sel); if (wholeDoc && (sel.from !== 0 || sel.to !== buffer.length)) setWholeDoc(false); }}
            />
            {/* A7 — AI-edit affordance overlay. In-tab only: needs a real
                workflow so the proposal round-trips to THIS buffer. */}
            {editContext?.workflowId && (
              <AiEditAffordance
                workflowId={editContext.workflowId}
                filePath={path}
                buffer={buffer}
                selectionFrom={selection.from}
                selectionTo={selection.to}
                wholeDoc={wholeDoc}
                onAccept={(from, to, replacement) => {
                  const next = editorRef.current?.spliceSelection(from, to, replacement);
                  if (next != null) setBuffer(next);
                  setWholeDoc(false);
                }}
              />
            )}
          </div>
        ) : (
        <div ref={scrollBodyRef} className="arco-file-body" style={{ flex: mediaKind === 'audio' ? '0 1 auto' : 1, minHeight: 0, overflow: 'auto', padding: '14px 18px', ...(mediaKind === 'video' || showHtml ? { display: 'flex', flexDirection: 'column' } : {}) }}>
          {payload === null && (
            <div style={{ color: 'var(--color-fg-muted)', fontSize: '12px', fontStyle: 'italic' }}>
              Loading…
            </div>
          )}

          {showHtml && <iframe title={`HTML preview of ${filename}`} sandbox="" srcDoc={html} style={{ width: '100%', minHeight: 0, flex: 1, border: 0 }} />}
          {html === '' && <p style={infoStyle}>HTML preview unavailable. The source is shown below.</p>}
          {payload?.type === 'text' && !showHtml && (
            html !== undefined || rawMode || !classification || classification.kind === 'plain' ? (
              <pre
                data-document-column
                style={{
                  fontFamily: 'var(--font-body)',
                  fontSize: '12px',
                  lineHeight: '1.6',
                  color: 'var(--color-accent-primary)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  maxWidth: rawMode ? 'none' : '90ch', margin: '0 auto',
                }}
              >
                {payload.content}
              </pre>
            ) : classification.kind === 'markdown' ? (
              <div data-document-column className="arco-markdown" style={{ maxWidth: '90ch', margin: '0 auto' }}>
                <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
                  {payload.content}
                </ReactMarkdown>
              </div>
            ) : (
              // Code files: wrap in a fenced block so react-markdown +
              // rehype-highlight does all the work with the same styles as
              // fenced blocks inside markdown.
              <div className="arco-markdown">
                <ReactMarkdown rehypePlugins={[rehypeHighlight]}>
                  {'```' + (classification.lang ?? '') + '\n' + ('prettyContent' in classification && classification.prettyContent ? classification.prettyContent : payload.content) + '\n```'}
                </ReactMarkdown>
              </div>
            )
          )}

          {payload?.type === 'image' && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <img
                src={payload.dataUrl}
                alt={filename}
                style={{ maxWidth: '100%', maxHeight: 'calc(70vh / var(--ui-scale, 1))', imageRendering: 'auto' }}
              />
            </div>
          )}

          {payload?.type === 'audio' && <audio controls src={payload.url} onError={() => setMediaError(true)} style={{ maxWidth: '100%' }} />}
          {payload?.type === 'video' && <video controls src={payload.url} onError={() => setMediaError(true)} style={mediaKind === 'video' ? { width: '100%', height: '100%', minHeight: 0, flex: '1 1 0', objectFit: 'contain', alignSelf: 'center' } : { maxWidth: '100%' }} />}
          {payload?.type === 'pdf' && <iframe title={filename} src={payload.url} style={{ width: '100%', height: 'calc(70vh / var(--ui-scale, 1))', border: 0 }} />}
          {mediaError && <p style={infoStyle}>This browser cannot play this file. Download it to open it elsewhere.</p>}
          {payload && 'downloadUrl' in payload && (payload.downloadUrl || ('url' in payload && payload.url)) && <p><a href={payload.downloadUrl || ('url' in payload ? payload.url : undefined)} download>DOWNLOAD FILE</a></p>}
          {payload?.type === 'binary' && (
            <div style={infoStyle}>
              Binary file ({formatSize(payload.size)}): no preview available.
            </div>
          )}

          {payload?.type === 'too-large' && (
            <div style={infoStyle}>
              {payload.kind === 'image' ? 'Image' : 'Text'} too large to preview ({formatSize(payload.size)}).
            </div>
          )}

          {payload?.type === 'choices' && (
            <div style={infoStyle}>
              <p>
                {payload.truncated && (payload.searchMoreUrl ? 'Search incomplete. ' : 'Search reached its limit. ')}
                {payload.choices.length > 0 && 'Select a path below to open it. '}
                {payload.searchMoreUrl ? 'Choose SEARCH MORE to look for other matches.'
                  : payload.truncated && 'Use the full path if the file is missing.'}
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '8px' }}>
                {payload.choices.map((choice) => (
                  <button
                    key={choice.readUrl || choice.workflowId || choice.resolvedPath}
                    type="button"
                    onClick={() => { setPayload(null); if (choice.readUrl) setChoiceUrl(choice.readUrl); else if (choice.workflowId) setArtifactChoice(choice.workflowId); }}
                    style={{ background: 'transparent', border: '1px solid var(--color-border-hairline)', borderRadius: '3px', color: 'var(--color-fg)', cursor: 'pointer', minHeight: '40px', padding: '8px 12px', textAlign: 'left' }}
                  >
                    Open {choice.resolvedPath?.split(/[\\/]/).pop() || filename}
                    <span style={{ display: 'block' }}>{choice.name}{choice.workflowId ? ` (${choice.workflowId.slice(0, 8)})` : ''}</span>
                    {choice.resolvedPath && <span style={{ display: 'block', overflowWrap: 'anywhere' }}>{choice.resolvedPath}</span>}
                  </button>
                ))}
                {payload.searchMoreUrl && (
                  <button
                    type="button"
                    data-help="fileviewer.search-more"
                    disabled={searchUrl === payload.searchMoreUrl}
                    onClick={() => setSearchUrl(payload.searchMoreUrl ?? null)}
                    style={{ background: 'transparent', border: '1px solid var(--color-border-hairline)', borderRadius: '3px', color: 'var(--color-fg)', minHeight: '44px', padding: '8px 12px' }}
                  >
                    {searchUrl === payload.searchMoreUrl ? 'SEARCHING…' : 'SEARCH MORE'}
                  </button>
                )}
              </div>
              {payload.error && (
                <details style={{ marginTop: '10px', overflowWrap: 'anywhere' }}>
                  <summary>Search details</summary>
                  <p>{payload.error}</p>
                </details>
              )}
            </div>
          )}

          {payload?.type === 'error' && (
            <div style={{ ...infoStyle, color: 'var(--color-danger)' }}>
              <div role="status">Error: {payload.error}</div>
              {payload.refreshUrl && (
                <button type="button" data-help="fileviewer.refresh-gemini" disabled={refreshing}
                  onClick={() => void refreshGeminiOutputs()} style={{ marginTop: 8, minHeight: 44 }}>
                  {refreshing ? 'REFRESHING…' : 'REFRESH GEMINI OUTPUTS'}
                </button>
              )}
            </div>
          )}
        </div>
        )}

        {payload && 'size' in payload && (
          <div
            className="display-font"
            style={{
              padding: '6px 16px',
              borderTop: '1px solid var(--color-border-hairline)',
              fontSize: '10px',
              color: 'var(--color-fg-muted)',
              letterSpacing: '1px',
              flexShrink: 0,
            }}
          >
            {formatSize(payload.size)}
          </div>
        )}
      </div>
    </div>,
    body,
  );
}

const infoStyle: React.CSSProperties = {
  color: 'var(--color-fg-muted)',
  fontSize: '12px',
  fontStyle: 'italic',
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
