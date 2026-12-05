import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FileHandle } from 'node:fs/promises';
import { openCheckedFile } from '../checkedFile.js';
import { FileAccessError } from '../fileAccessPolicy.js';
import { geminiSessionKey, openGeminiArtifact } from '../providers/antigravity/artifacts.js';
import { outputContext } from '../outputs.js';
import { conversationOutputContext, conversationPeerIds, conversationScope, resolveConversationFile, type FileMatch } from './conversationFiles.js';
import { sendFileBytes } from './fileBytes.js';
import { readExplorerHandle } from './fileRead.js';
import { resolveBrowserRead } from './readConfinement.js';

const PREVIEW_MIME = new Map([
  ['.mp3', 'audio/mpeg'], ['.wav', 'audio/wav'], ['.ogg', 'audio/ogg'], ['.opus', 'audio/ogg'],
  ['.m4a', 'audio/mp4'], ['.aac', 'audio/aac'], ['.oga', 'audio/ogg'], ['.flac', 'audio/flac'],
  ['.mp4', 'video/mp4'], ['.m4v', 'video/mp4'], ['.webm', 'video/webm'], ['.ogv', 'video/ogg'],
  ['.mov', 'video/quicktime'], ['.pdf', 'application/pdf'],
]);

const ROUTE = '/api/file-content';

function json(res: ServerResponse, status: number, body: unknown): true {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
  return true;
}

export async function tryHandleFileContent(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (req.url?.split('?')[0] !== ROUTE || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  const params = new URL(req.url, 'http://localhost').searchParams;
  const asked = params.get('path') || '';
  const cwd = params.get('cwd') || '';
  const viewer = params.get('workflowId') || '';
  const source = params.get('sourceWorkflowId') || '';
  const legacyOwner = params.get('artifactOwner') || '';
  const download = params.get('download') === '1';
  const bytes = download || params.get('bytes') === '1';
  const exact = bytes || params.get('exact') === '1';
  if (req.method === 'HEAD' && !bytes) return false;

  const selectedUrl = (match: FileMatch, mode?: 'bytes' | 'download') => {
    const query = new URLSearchParams({ path: match.path, exact: '1' });
    if (cwd) query.set('cwd', cwd);
    if (viewer) query.set('workflowId', viewer);
    if (match.workflowId) query.set('sourceWorkflowId', match.workflowId);
    if (mode) query.set(mode, '1');
    return ROUTE + '?' + query;
  };
  const respond = async (match: FileMatch, handle: FileHandle, size: number): Promise<true> => {
    const mime = PREVIEW_MIME.get(path.extname(match.path).toLowerCase());
    if (bytes) {
      if (!download && !mime) throw new FileAccessError();
      await sendFileBytes(req, res, handle, size, path.basename(match.path), download ? undefined : mime);
      return true;
    }
    const payload = mime
      ? { type: mime === 'application/pdf' ? 'pdf' : mime.split('/')[0], size, url: selectedUrl(match, 'bytes') }
      : path.extname(match.path).toLowerCase() === '.tga'
        ? { type: 'binary' as const, size }
        : await readExplorerHandle(match.path, handle, size);
    return json(res, 200, { ...payload, resolvedPath: match.path,
      ...(match.artifact ? { artifactOwner: match.name } : {}),
      ...(mime || payload.type === 'binary' || payload.type === 'too-large' ? { downloadUrl: selectedUrl(match, 'download') } : {}),
    });
  };

  try {
    if ((source && !viewer) || (legacyOwner && exact) || (exact && !path.isAbsolute(asked))) throw new FileAccessError();
    const key = geminiSessionKey(asked);
    if (key !== undefined && (!key || !viewer || legacyOwner || !path.isAbsolute(asked))) throw new FileAccessError();

    let match: FileMatch;
    const scope = viewer ? await conversationScope(viewer, source).catch(err => {
      // Older call sites can read a tracked output of a saved workflow even
      // when it has no live tab. Keep the narrow tracked-output lookup below.
      if (err instanceof FileAccessError && !legacyOwner && (!source || (key && source === viewer))) return undefined;
      throw err;
    }) : undefined;

    if (key) {
      // A quoted link can name another current member's output. A selected
      // preview or download stays pinned to the owner confirmed at resolution.
      const ids = scope ? [scope.source.workflowId, ...(exact && source ? [] : conversationPeerIds(scope))] : [viewer];
      for (const id of ids) {
        const ctx = await (scope
          ? scope.member(id).then(conversationOutputContext)
          : outputContext(cwd, id)).catch(() => null);
        if (!ctx) continue;
        const opened = await openGeminiArtifact(ctx.cwd, id, { key, path: asked }).catch(err => {
          if (err instanceof FileAccessError || ['ENOENT', 'ENOTDIR'].includes(err.code)) return undefined;
          throw err;
        });
        if (!opened) continue;
        try {
          return await respond({ path: opened.file, workflowId: id, artifact: true, name: ctx.producer }, opened.handle, opened.info.size);
        } finally { await opened.handle.close(); }
      }
      throw new FileAccessError();
    }

    if (scope) {
      const found = await resolveConversationFile(asked, scope, { exact, sourceKnown: Boolean(source), legacyOwner });
      if (!exact && (found.matches.length > 1 || (found.truncated && found.matches.length > 0))) {
        return json(res, 200, {
          type: 'choices',
          choices: found.matches.map(item => ({
            workflowId: item.workflowId, name: item.name ?? 'Project', resolvedPath: item.path, readUrl: selectedUrl(item),
          })),
          ...(found.truncated ? { truncated: true } : {}),
        });
      }
      const chosen = found.matches[0];
      if (!chosen) {
        const locations = found.searched.map(root => root.artifacts ? `${root.member.name} artifacts (${root.dir})` : root.dir);
        if (found.recordedMembers.length) locations.push(`recorded Gemini outputs for ${found.recordedMembers.join(', ')}`);
        const search = locations.length ? ` Searched: ${[...new Set(locations)].join(', ')}.` : '';
        const error = found.truncated
          ? `Search incomplete: ${asked}.${search} Search reached its limit. Use a more specific path.`
          : `File not found: ${asked}.${search}`;
        return json(res, 404, { type: 'error', error });
      }
      match = chosen;
    } else {
      if (legacyOwner) throw new FileAccessError();
      const resolved = await resolveBrowserRead(asked, cwd, viewer);
      if (exact && resolved !== asked) return json(res, 404, { type: 'error', error: `File not found: ${asked}.` });
      match = { path: resolved };
    }

    if (match.gemini) {
      if (!scope || !match.workflowId) throw new FileAccessError();
      const ctx = await conversationOutputContext(await scope.member(match.workflowId));
      const key = geminiSessionKey(match.path);
      if (!key) throw new FileAccessError();
      const { handle, info } = await openGeminiArtifact(ctx.cwd, ctx.workflowId, { key, path: match.path });
      try { return await respond(match, handle, info.size); }
      finally { await handle.close(); }
    }
    const handle = await openCheckedFile(match.path);
    try { return await respond(match, handle, (await handle.stat()).size); }
    finally { await handle.close(); }
  } catch (err) {
    if (res.headersSent) { res.destroy(); return true; }
    const code = (err as NodeJS.ErrnoException).code;
    const message = code === 'ENOENT' || code === 'ENOTDIR' ? `File not found: ${asked}` : (err instanceof Error ? err.message : String(err));
    return json(res, code === 'EACCES' ? 403 : 404, { type: 'error', error: message });
  }
}
