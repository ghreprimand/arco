import { createElement, Fragment, type ReactNode } from 'react';

// Heuristic for "this string is a filename": ends in a 1–8-char alpha-leading
// extension, allowed body chars are word/dot/slash/dash. URLs are rejected by
// resolveChatFilePath before we get here. False positives are tolerable —
// clicking a non-file just opens FileViewerModal which renders a clean error.
const FILENAME_SOURCE = String.raw`(?:[A-Za-z]:)?[\w./\\_-]+\.[A-Za-z][A-Za-z0-9]{0,7}`;
const FILENAME_RE = new RegExp(`^${FILENAME_SOURCE}$`);

export function looksLikeFilename(s: string | undefined | null): boolean {
  if (!s) return false;
  const trimmed = s.trim();
  if (trimmed.length < 3 || trimmed.length > 200) return false;
  return FILENAME_RE.test(trimmed);
}

const MARKDOWN_FILE_REF_RE =
  /`[\w./_-]+\.[A-Za-z][A-Za-z0-9]{0,7}`|\[[^\]]+\]\((?!https?:|mailto:|#)[^)]+\.[A-Za-z][A-Za-z0-9]{0,7}[^)]*\)/i;
const LOCAL_FILE_DEFINITION_RE =
  /^[ \t]{0,3}\[[^\]\r\n]+\]:[ \t]*<?(?![ \t<]|https?:|mailto:|#)[^\r\n<>]+\.[A-Za-z][A-Za-z0-9]{0,7}(?=[> \t\r\n]|$)/im;

export function hasMarkdownFileRef(text: string): boolean {
  return MARKDOWN_FILE_REF_RE.test(text) || LOCAL_FILE_DEFINITION_RE.test(text);
}

// Index of files the agent has touched via Read/Write/Edit tool calls in the
// current workflow. Built upstream from displayMessages (see ChatPanel).
// `byBasename` keys on the bare filename (`audit.md`); `byTail` keys on
// trailing-N-segments (`reports/audit.md`) so partial paths resolve too.
export interface WrittenFilesIndex {
  byBasename: Map<string, string>;
  byTail: Map<string, string>;
}

// Resolve a path string from chat markdown to an absolute filesystem path
// the /api/file-content endpoint can serve. Resolution order:
//   1. Index of files the agent actually touched (most reliable).
//   2. Absolute path as-is.
//   3. cwd-relative join (last-resort heuristic — may 404 if the agent put
//      the file somewhere else; the server-side fallback in /api/file-content
//      then tries the workflow's artifacts dir before giving up).
// Returns null for things we can't or shouldn't open (URLs, anchors, ~/…).
// A local `file:` URL as a path: `file:///a/b` -> `/a/b`, `file:///C:/a` ->
// `C:/a`. A trailing `#fragment` such as `#L10-L20` names a place in the file
// and is dropped; an escaped `%23` stays part of the name. A URL naming another
// host, one with a query, or one that does not decode, is null.
export function fileUrlToPath(url: string): string | null {
  const match = /^file:\/\/(localhost)?(\/[^?#]*)(?:#[^?#]*)?$/i.exec(url.trim());
  if (!match) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(match[2]); } catch { return null; }
  return /^\/[A-Za-z]:[\\/]/.test(decoded) ? decoded.slice(1) : decoded;
}

// The text of a Markdown link target to resolve. A `file:` URL is decoded once,
// by fileUrlToPath, so an escaped `%23` or `%25` in a filename survives; any
// other target is decoded here because Markdown encodes spaces and the like.
export function chatLinkTarget(href: string): string {
  if (/^file:/i.test(href)) return href;
  try { return decodeURIComponent(href); } catch { return href; }
}

export type InlineCodeLink =
  | { kind: 'file'; label: string; target: string }
  | { kind: 'web'; label: string; href: string };

const INLINE_MARKDOWN_LINK_RE = /^\[([^\[\]\r\n]+)\]\(([^)\s\r\n]+)\)$/;
const INLINE_WEB_URL_RE = /^https?:\/\/[^\s<>]+$/i;

function webUrl(text: string): string | null {
  try {
    const url = new URL(text);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? text : null;
  } catch {
    return null;
  }
}

// An inline code span that holds nothing but one Markdown link or one web
// address. Agents often wrap a whole link in backticks; the span then reads as
// code but should still open. A file target is returned unresolved, for the
// caller to pass through chatLinkTarget and resolveChatFilePath. Anything
// else, including surrounding text or another scheme, is null.
export function parseInlineCodeLink(text: string): InlineCodeLink | null {
  if (/[\r\n]/.test(text)) return null;
  const trimmed = text.trim();
  const link = INLINE_MARKDOWN_LINK_RE.exec(trimmed);
  if (link) {
    const [, label, target] = link;
    if (/^https?:/i.test(target)) {
      const href = webUrl(target);
      return href ? { kind: 'web', label, href } : null;
    }
    // Another scheme (`javascript:`, `data:`, `mailto:`) is not a file; a
    // one-letter prefix is a Windows drive.
    if (/^[a-z][a-z0-9+.-]+:/i.test(target) && !/^file:/i.test(target)) return null;
    return { kind: 'file', label, target };
  }
  if (INLINE_WEB_URL_RE.test(trimmed)) {
    const href = webUrl(trimmed);
    return href ? { kind: 'web', label: trimmed, href } : null;
  }
  return null;
}

const GEMINI_OUTPUT_PATH_RE = /[\\/]\.gemini[\\/]antigravity-cli[\\/]brain[\\/]/i;

export function projectlessConversationFileUrl(file: string, workflowId: string): string | undefined {
  if (!file.startsWith('/') && !WINDOWS_ABSOLUTE_RE.test(file)) return undefined;
  const params = new URLSearchParams({ path: file, workflowId, previewHtml: '1' });
  if (GEMINI_OUTPUT_PATH_RE.test(file)) params.set('exact', '1');
  else params.set('destination', '1');
  return `/api/file-content?${params}`;
}

export function resolveChatFilePath(
  raw: string,
  cwd: string | undefined,
  index?: WrittenFilesIndex,
): string | null {
  let t = raw.trim();
  if (!t) return null;
  if (/^file:/i.test(t)) {
    const local = fileUrlToPath(t);
    if (!local) return null;
    t = local;
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return null; // http://, file://, etc.
  if (t.startsWith('#') || t.startsWith('mailto:')) return null;
  if (t.startsWith('~/')) return null;

  // A link into an Antigravity session folder names one session's file. The
  // viewer request reads that session's registered file (docs/OUTPUTS.md); a
  // same-named file of another session in the index must not stand in for it.
  if (GEMINI_OUTPUT_PATH_RE.test(t)) return t;

  // An explicit path identifies a particular file and must not be replaced by
  // an unrelated indexed file with the same basename.
  if (t.startsWith('/') || WINDOWS_ABSOLUTE_RE.test(t)) return t;

  if (index) {
    const stripped = t.startsWith('./') ? t.slice(2) : t;
    const tailHit = index.byTail.get(stripped.replace(/\\/g, '/'));
    if (tailHit) return tailHit;
    const base = stripped.split(/[\\/]/).pop() || '';
    const baseHit = index.byBasename.get(base);
    if (baseHit) return baseHit;
  }

  if (!cwd) return null;
  // Relative names are sent as written. The server resolves them against the
  // bound project folder and then the workflow's artifacts folder, and reports
  // the path it actually read; the viewer never shows a guessed join.
  return t;
}

const WINDOWS_ABSOLUTE_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;

const FILENAME_TOKEN_RE = new RegExp(String.raw`(?<![\w./\\:-])(${FILENAME_SOURCE})(?![\w-])`, 'g');

// Link filenames inside prose text: a whole line that is one filename links
// (the viewer reports a missing file), while a filename inside a sentence links
// only when it matches a file the agent wrote or the workflow's artifacts.
export function linkTextFiles(
  node: ReactNode,
  resolve: (name: string, strict: boolean) => string | null,
  render: (filePath: string, label: ReactNode, key: string) => ReactNode,
): ReactNode {
  if (Array.isArray(node)) return node.map((n, i) => (typeof n === 'string' ? createElement(Fragment, { key: i }, linkTextFiles(n, resolve, render)) : n));
  if (typeof node !== 'string') return node;
  const out: ReactNode[] = [];
  node.split('\n').forEach((line, li, lines) => {
    const whole = line.trim();
    const wholePath = whole && looksLikeFilename(whole) ? resolve(whole, false) : null;
    if (wholePath) {
      const at = line.indexOf(whole);
      if (at > 0) out.push(line.slice(0, at));
      out.push(render(wholePath, whole, `l${li}`));
      const rest = line.slice(at + whole.length);
      if (rest) out.push(rest);
    } else {
      let last = 0;
      for (const m of line.matchAll(FILENAME_TOKEN_RE)) {
        const p = looksLikeFilename(m[1]) ? resolve(m[1], true) : null;
        if (!p) continue;
        const at = m.index ?? 0;
        if (at > last) out.push(line.slice(last, at));
        out.push(render(p, m[1], `l${li}t${at}`));
        last = at + m[1].length;
      }
      out.push(last ? line.slice(last) : line);
    }
    if (li < lines.length - 1) out.push('\n');
  });
  return out.length === 1 ? out[0] : createElement(Fragment, null, ...out);
}

