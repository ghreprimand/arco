import { canRevealInTree } from './treeReveal';
import { useEffect, useMemo, useState } from 'react';
import { formatRelativeTime } from '../components/RightPanel/format';
import { mergeItems, rollupProjects, type ArtifactEntry, type DocEntry, type ProjectItem, type ProjectSummary } from './types';

// ARCHIVE (docs/CLIENT.md) - the project-artifact home. NOT a generic
// file browser: it answers "what docs + artifacts have I got across my projects,
// and where do I read them?" It merges TWO server read-models:
//
//   documents  — the .md/doc files written FOR a project, in its real tree
//                (Reports/*.md, root *.md, docs/*.md) — /api/explorer/docs
//   artifacts  — .arco workflow artifacts (Review/handoff/research outputs)
//                — /api/explorer/artifacts
//
// Two levels: HOME (recent-across-all strip + project cards) and PROJECT (drill
// into one project's merged docs+artifacts, filter box, viewer on click). Real
// project docs also get OPEN IN TREE (reveal); .arco artifacts are viewer-only.
// Pure HTTP; refetches on `focusTick` (poll-on-focus, §5).

interface Props {
  focusTick: number;
  treeRoot?: string | null;
  onOpen: (path: string, project?: string, readUrl?: string) => void;
  onRevealInTree: (path: string) => void;
}

const RECENT_STRIP = 10;

function subdirOf(rel: string): string {
  rel = rel.replace(/\\/g, '/');
  const i = rel.lastIndexOf('/');
  return i === -1 ? '·' : rel.slice(0, i) + '/';
}

interface LoadedEntries<T> {
  entries: T[];
  projects?: Array<Pick<ProjectSummary, 'cwd' | 'project'>>;
  partial?: boolean;
  error?: string;
}

async function loadEntries<T>(url: string, label: string): Promise<LoadedEntries<T>> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error('List unavailable');
    const body = await response.json();
    if (!Array.isArray(body?.entries)) throw new Error('Invalid list response');
    return { entries: body.entries, partial: body.partial === true, projects: Array.isArray(body.projects) ? body.projects : undefined };
  } catch {
    return { entries: [], error: `${label} could not be loaded. Refocus this window to retry.` };
  }
}

// A refresh replaces the list only when it succeeds. A failed refresh keeps the
// rows of the last successful load, through any number of failures in a row,
// and shows the error beside them; there is no list to keep the first time.
export function keepOnFailure<T>(previous: LoadedEntries<T> | null, next: LoadedEntries<T>): LoadedEntries<T> {
  return next.error && previous ? { ...previous, error: next.error } : next;
}

export function ArtifactsLens({ focusTick, treeRoot, onOpen, onRevealInTree }: Props) {
  const [docs, setDocs] = useState<LoadedEntries<DocEntry> | null>(null);
  const [artifacts, setArtifacts] = useState<LoadedEntries<ArtifactEntry> | null>(null);
  const [projectDocs, setProjectDocs] = useState<LoadedEntries<DocEntry> | null>(null);
  const [selectedCwd, setSelectedCwd] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    // Refocus and REFRESH update in place: the current lists stay on screen
    // until the new ones arrive, so scroll position and the open project stay.
    let cancelled = false;
    loadEntries<DocEntry>('/api/explorer/docs', 'Project documents')
      .then(result => { if (!cancelled) setDocs(previous => keepOnFailure(previous, result)); });
    loadEntries<ArtifactEntry>('/api/explorer/artifacts', 'Workflow artifacts')
      .then(result => { if (!cancelled) setArtifacts(previous => keepOnFailure(previous, result)); });
    return () => { cancelled = true; };
  }, [focusTick]);

  // Opening another project starts its list afresh; a refresh keeps it.
  useEffect(() => { setProjectDocs(null); }, [selectedCwd]);
  useEffect(() => {
    let cancelled = false;
    if (selectedCwd) loadEntries<DocEntry>(`/api/explorer/docs?project=${encodeURIComponent(selectedCwd)}`, 'Project documents')
      .then(result => { if (!cancelled) setProjectDocs(previous => keepOnFailure(previous, result)); });
    return () => { cancelled = true; };
  }, [selectedCwd, focusTick]);
  const items = useMemo(() => mergeItems(artifacts?.entries ?? [], docs?.entries ?? []), [artifacts, docs]);
  const currentDocs = selectedCwd ? projectDocs : docs;
  const status = <div data-help="header.archive" style={{ fontSize: '12px', color: 'var(--color-fg-muted)', marginBottom: '10px' }}>
    {artifacts === null ? <div>Loading artifacts...</div> : artifacts.error
      ? <div role="status">{artifacts.error}</div> : artifacts.entries.length === 0 ? <div>No artifacts found.</div> : null}
    {currentDocs === null ? <div>Loading project documents...</div> : currentDocs.error
      ? <div role="status">{currentDocs.error}</div> : currentDocs.entries.length === 0 ? <div>No project documents found.</div> : null}
    {currentDocs?.partial && <div>{selectedCwd
      ? 'Some project documents were outside this scan.'
      : 'Showing the newest ' + currentDocs.entries.length + '; open a project for more.'}</div>}
  </div>;

  const projects = useMemo(() => rollupProjects(items, docs?.projects), [items, docs?.projects]);
  const recent = useMemo(() => items.slice(0, RECENT_STRIP), [items]);
  const selected = projects.find(p => p.cwd === selectedCwd);
  const scopedItems = useMemo(() => {
    if (!selectedCwd) return [];
    if (!projectDocs || projectDocs.error) return items.filter(it => it.cwd === selectedCwd);
    return mergeItems((artifacts?.entries ?? []).filter(it => it.cwd === selectedCwd), projectDocs.entries.filter(doc => doc.cwd === selectedCwd));
  }, [selectedCwd, projectDocs, artifacts, items]);
  const projectItems = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return scopedItems.filter(it => !q || [it.name, it.rel, it.tabTitle, it.branch].some(value => value?.toLowerCase().includes(q)));
  }, [scopedItems, filter]);

  // ── PROJECT view ──────────────────────────────────────────────────────────
  if (selected) {
    return (
      <div style={colStyle}>
        {status}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
          <button onClick={() => { setSelectedCwd(null); setFilter(''); }} className="display-font" style={backBtnStyle}>← ALL PROJECTS</button>
          <div style={{ overflow: 'hidden' }}>
            <div className="display-font glow-text-cyan" style={{ fontSize: '17px', letterSpacing: '1px' }}>{selected.project}</div>
            <div style={{ fontSize: '12px', color: 'var(--color-fg-muted)' }} title={selected.cwd}>
              {countLabel(rollupProjects(scopedItems)[0] ?? selected)} · {selected.cwd}
            </div>
          </div>
        </div>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by filename, folder, branch, or tab title…" style={filterInputStyle} />
        <div style={{ flex: 1, overflowY: 'auto', marginTop: '10px' }}>
          {projectItems.length === 0 ? (
            <Centered text={filter ? 'Nothing matches that filter.' : 'No documents or artifacts in this project.'} />
          ) : (
            projectItems.map((it) => <ItemRow key={it.path} item={it} treeRoot={treeRoot} onOpen={onOpen} onRevealInTree={onRevealInTree} />)
          )}
        </div>
      </div>
    );
  }

  // ── HOME view ─────────────────────────────────────────────────────────────
  return (
    <div style={colStyle}>
        {status}
      {recent.length > 0 && (
        <section style={{ marginBottom: '22px' }}>
          <SectionLabel>RECENT · ALL PROJECTS</SectionLabel>
          <div style={{ marginTop: '8px' }}>
            {recent.map((it) => <ItemRow key={it.path} item={it} treeRoot={treeRoot} onOpen={onOpen} onRevealInTree={onRevealInTree} showProject />)}
          </div>
        </section>
      )}

      <section style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <SectionLabel>PROJECTS ({projects.length})</SectionLabel>
        {projects.length === 0 && docs !== null && artifacts !== null ? (
          <Centered text="No documents or artifacts found yet. Write a doc, run a Review, or generate a file in a project: it'll appear here after a refresh." />
        ) : (
          <div style={cardGridStyle}>
            {projects.map((p) => (
              <button key={p.cwd} onClick={() => setSelectedCwd(p.cwd)} style={cardStyle} className="archive-project-card">
                <div className="display-font" style={{ fontSize: '15px', letterSpacing: '0.5px', color: 'var(--color-accent-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.project}
                </div>
                {p.count > 0 && <div style={{ fontSize: '12px', color: 'var(--color-fg-muted)', marginTop: '5px' }}>{countLabel(p)}</div>}
                {p.lastMtime > 0 && <div style={{ fontSize: '11px', color: 'var(--color-fg-muted)', marginTop: '3px', opacity: 0.8 }}>updated {formatRelativeTime(p.lastMtime)}</div>}
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function countLabel(p: ProjectSummary): string {
  const parts: string[] = [];
  if (p.docCount) parts.push(`${p.docCount} doc${p.docCount === 1 ? '' : 's'}`);
  if (p.artifactCount) parts.push(`${p.artifactCount} artifact${p.artifactCount === 1 ? '' : 's'}`);
  return parts.join(' · ') || '0 files';
}

function ItemRow({ item, treeRoot, onOpen, onRevealInTree, showProject }: { item: ProjectItem; treeRoot?: string | null; onOpen: Props['onOpen']; onRevealInTree: (p: string) => void; showProject?: boolean }) {
  const meta = [
    ...(item.kind === 'doc'
      ? [item.branch, showProject ? undefined : subdirOf(item.rel ?? '')]
      : [item.tabTitle, item.provider]),
    formatRelativeTime(item.mtime),
  ].filter(Boolean).join(' · ');
  return (
    <div className="archive-row" style={rowStyle} title={item.path}>
      <button onClick={() => onOpen(item.path, item.branch ? item.cwd : undefined, item.readUrl)} style={rowMainBtn}>
        <span style={{ width: '18px', flexShrink: 0, color: item.kind === 'doc' ? 'var(--color-accent-primary-dim)' : 'var(--color-accent-secondary-dim)', fontSize: '12px' }}>
          {item.kind === 'doc' ? '▤' : '⌸'}
        </span>
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-accent-secondary-dim)' }}>{item.name}</span>
        <span title={meta} style={{ fontSize: '12px', color: 'var(--color-fg-muted)', maxWidth: '55%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {showProject && <span style={{ color: 'var(--color-accent-primary-dim)' }}>{item.project} · </span>}
          {meta}
        </span>
      </button>
      {!item.readUrl && !item.branch && canRevealInTree(item.path, treeRoot) && (
        <button data-help="header.archive" onClick={() => onRevealInTree(item.path)} className="display-font" title="Reveal in the file tree" style={revealBtn}>⊞</button>
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="display-font" style={{ fontSize: '12px', letterSpacing: '2px', color: 'var(--color-accent-primary)' }}>{children}</div>;
}

function Centered({ text }: { text: string }) {
  return (
    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-fg-muted)', fontSize: '13px', fontStyle: 'italic', padding: '24px', textAlign: 'center', lineHeight: 1.6 }}>
      {text}
    </div>
  );
}

const colStyle: React.CSSProperties = { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '18px 20px', overflow: 'hidden' };
const cardGridStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(220px, 100%), 1fr))', gap: '12px', marginTop: '12px', overflowY: 'auto', paddingBottom: '8px', alignContent: 'start' };
const cardStyle: React.CSSProperties = { textAlign: 'left', background: 'var(--color-bg-panel)', border: '1px solid var(--color-border-hairline)', borderRadius: '5px', padding: '14px' , cursor: 'pointer' };
const rowStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: '4px', width: '100%', borderBottom: '1px solid var(--color-border-hairline)' };
const rowMainBtn: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0, textAlign: 'left', background: 'transparent', border: 'none', color: 'var(--color-fg)', cursor: 'pointer', fontFamily: 'var(--font-body)', fontSize: '14px', padding: '9px 4px' };
const revealBtn: React.CSSProperties = { background: 'transparent', border: '1px solid var(--color-border-hairline)', borderRadius: '3px', color: 'var(--color-accent-primary-dim)', cursor: 'pointer', fontSize: '13px', padding: '3px 8px', flexShrink: 0 };
const filterInputStyle: React.CSSProperties = { background: 'var(--color-bg-panel)', border: '1px solid var(--color-border-hairline)', borderRadius: '4px', color: 'var(--color-fg)', fontFamily: 'var(--font-body)', fontSize: '14px', padding: '8px 12px', outline: 'none' };
const backBtnStyle: React.CSSProperties = { background: 'transparent', border: '1px solid var(--color-border-hairline)', borderRadius: '3px', color: 'var(--color-accent-primary-dim)', cursor: 'pointer', fontSize: '12px', letterSpacing: '1px', padding: '6px 11px', flexShrink: 0 };
