import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FileHandle } from 'node:fs/promises';
import { openCheckedFile } from '../checkedFile.js';
import { createReadAccessContext, FileAccessError } from '../fileAccessPolicy.js';
import { geminiScratchKey, geminiSessionKey, openGeminiArtifact, openGeminiScratch, recordedGeminiSession, refreshGeminiArtifacts } from '../providers/antigravity/artifacts.js';
import { getClusterIdForWorkflow } from '../clusterStore.js';
import { workflows } from '../server/state.js';
import { outputContext } from '../outputs.js';
import { conversationSearchPass, conversationOutputContext, conversationPeerIds, conversationScope, externalConversationAsset, externalConversationFile, geminiScratchScopeError, resolveConversationFile, workflowFileLocation, workflowProjectError, workflowScopeError, type ConversationScope, type FileMatch } from './conversationFiles.js';
import { sendFileBytes } from './fileBytes.js';
import { IMAGE_MIME, readExplorerHandle } from './fileRead.js';
import { resolveBrowserRead } from './readConfinement.js';
import { resolveBoundCwd } from './writeConfinement.js';
import { buildHtmlFilePreview, MEDIA_PREVIEW_MIME } from './htmlFilePreview.js';

const PREVIEW_MIME: Record<string, string> = { ...MEDIA_PREVIEW_MIME, '.pdf': 'application/pdf' };
type GeminiOutputContext = Awaited<ReturnType<typeof outputContext>>;

const ROUTE = '/api/file-content';

function json(res: ServerResponse, status: number, body: unknown): true {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
  return true;
}

export async function tryHandleFileContent(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (req.url?.split('?')[0] !== ROUTE || !['GET', 'HEAD', 'POST'].includes(req.method || '')) return false;
  const refreshing = req.method === 'POST';
  const params = new URL(req.url, 'http://localhost').searchParams;
  const asked = params.get('path') || '';
  const cwd = params.get('cwd') || '';
  const viewer = params.get('workflowId') || '';
  const source = params.get('sourceWorkflowId') || '';
  const legacyOwner = params.get('artifactOwner') || '';
  const destination = params.get('destination') === '1';
  const previewHtml = params.get('previewHtml') === '1';
  const download = params.get('download') === '1';
  const bytes = download || params.get('bytes') === '1';
  const explicit = destination || previewHtml;
  const exact = bytes || params.get('exact') === '1';
  if (req.method === 'HEAD' && !bytes) return false;

  const selectedUrl = (match: FileMatch, mode?: 'bytes' | 'download') => {
    const query = new URLSearchParams({ path: match.path, exact: '1' });
    if (cwd) query.set('cwd', cwd);
    if (viewer) query.set('workflowId', viewer);
    if (match.workflowId) query.set('sourceWorkflowId', match.workflowId);
    if (match.workflowTree || match.geminiScratch) query.set('destination', '1');
    if (!mode && previewHtml) query.set('previewHtml', '1');
    if (mode) query.set(mode, '1');
    return ROUTE + '?' + query;
  };
  const respond = async (match: FileMatch, handle: FileHandle, size: number, scope?: ConversationScope, gemini?: GeminiOutputContext): Promise<true> => {
    const extension = path.extname(match.path).toLowerCase();
    const mime = PREVIEW_MIME[extension];
    if (bytes) {
      const byteMime = mime ?? (match.external || match.workflowTree || match.geminiScratch ? IMAGE_MIME[extension] : undefined);
      if (!download && !byteMime) throw new FileAccessError();
      await sendFileBytes(req, res, handle, size, path.basename(match.path), download ? undefined : byteMime);
      return true;
    }
    const payload = mime
      ? { type: mime === 'application/pdf' ? 'pdf' : mime.split('/')[0], size, url: selectedUrl(match, 'bytes') }
      : extension === '.tga'
        ? { type: 'binary' as const, size }
        : await readExplorerHandle(match.path, handle, size);
    const html = previewHtml && 'content' in payload && payload.type === 'text' && (extension === '.html' || extension === '.htm');
    const htmlPreview = html ? await buildHtmlFilePreview(payload.content, match.path, async (file) => {
      if (match.external) return openCheckedFile(await externalConversationAsset(file, path.dirname(match.path)));
      if (match.geminiScratch) {
        const asset = await openGeminiScratch(file);
        if (asset.tree === match.geminiScratch) return asset.handle;
        await asset.handle.close();
        throw new FileAccessError();
      }
      if (gemini) {
        const key = geminiSessionKey(file);
        if (!key || !match.workflowId) throw new FileAccessError();
        return (await openGeminiArtifact(gemini.cwd, match.workflowId, { key, path: file })).handle;
      }
      // A document can live in another member's artifacts or a Git-confirmed
      // worktree. Its directory alone grants no additional authority.
      if (scope && match.workflowId) {
        const ownerScope = { ...scope, source: await scope.member(match.workflowId) };
        const asset = (await resolveConversationFile(file, ownerScope, {
          exact: true, sourceKnown: true, legacyOwner: '', allowWorkflowFiles: Boolean(match.workflowTree),
        })).matches[0];
        if (asset?.path !== file || asset.workflowId !== match.workflowId || asset.workflowTree !== match.workflowTree) throw new FileAccessError();
      } else if (await resolveBrowserRead(file, cwd, viewer) !== file) throw new FileAccessError();
      return openCheckedFile(file);
    }).catch(() => '') : undefined;
    return json(res, 200, { ...payload, resolvedPath: match.path,
      ...(html ? { htmlPreview } : {}),
      ...(match.artifact ? { artifactOwner: match.name } : {}),
      ...(match.external || match.workflowTree || match.geminiScratch || mime || html || payload.type === 'binary' || payload.type === 'too-large' ? { downloadUrl: selectedUrl(match, 'download') } : {}),
    });
  };

  try {
    if ((source && !viewer) || (legacyOwner && (exact || destination)) || (exact && !path.isAbsolute(asked))) throw new FileAccessError();
    const key = geminiSessionKey(asked);
    if (refreshing && (!key || !source || !exact || bytes)) throw new FileAccessError();
    // Session scratch is unregistered. Only an explicit link reaches it, and
    // without one the path stays refused like the rest of the provider home.
    const scratch = key === null && explicit && !refreshing && Boolean(viewer) && !legacyOwner && path.isAbsolute(asked)
      && geminiScratchKey(asked) !== undefined;
    if (!scratch && key !== undefined && (!key || !viewer || legacyOwner || !path.isAbsolute(asked))) throw new FileAccessError();

    let match: FileMatch;
    const config = workflows.get(viewer)?.config;
    const projectlessConversation = !!config && (config.kind === 'chat' || (config.kind !== 'cluster' && !config.workingDirectory))
      && !getClusterIdForWorkflow(viewer) && (!source || source === viewer) && (destination || exact);
    // The client marks every Gemini path exact, including a first click.
    const staleSourcePath = scratch || (!exact && key === undefined && explicit && path.isAbsolute(asked)) ? asked : undefined;
    const scope = viewer ? await conversationScope(viewer, source, staleSourcePath).catch(err => {
      // Older call sites can read a tracked output of a saved workflow even
      // when it has no live tab. Keep the narrow tracked-output lookup below.
      if (err instanceof FileAccessError && !legacyOwner && (!source || (key && source === viewer) || projectlessConversation)) return undefined;
      throw err;
    }) : undefined;

    if (refreshing && !scope && source !== viewer) throw new FileAccessError();

    if (scratch) {
      if (!scope || !scope.canReadWorkflowFiles(viewer)) throw geminiScratchScopeError();
      const opened = await openGeminiScratch(asked);
      try {
        return await respond({ path: opened.file, workflowId: scope.viewerOnly ? viewer : scope.source.workflowId, geminiScratch: opened.tree },
          opened.handle, opened.info.size, scope);
      } finally { await opened.handle.close(); }
    }

    if (key) {
      // A quoted link can name another current member's output. A selected
      // preview or download stays pinned to the owner confirmed at resolution.
      const ids = scope ? [scope.source.workflowId, ...(exact && source ? [] : conversationPeerIds(scope))] : [viewer];
      const recovery: string[] = [];
      let recordedUnavailable = false;
      let missing = false;
      for (const id of ids) {
        const ctx = await (scope
          ? scope.member(id).then(conversationOutputContext)
          : outputContext(cwd, id)).catch(() => null);
        if (!ctx) continue;
        const open = () => openGeminiArtifact(ctx.cwd, id, { key, path: asked }).catch(err => {
          if (['ENOENT', 'ENOTDIR'].includes(err.code)) missing = true;
          else if (!(err instanceof FileAccessError)) throw err;
          return undefined;
        });
        let opened = await open();
        if (!opened && !bytes && !missing) {
          const session = await recordedGeminiSession(ctx.cwd, id, key, asked);
          if (session?.recorded) recordedUnavailable = true;
          else if (session && refreshing) {
            // The collector rechecks ownership inside its manifest lock.
            await refreshGeminiArtifacts({ sessionId: session.sessionId, storeCwd: ctx.cwd, workflowId: id });
            opened = await open();
          } else if (session) recovery.push(id);
        }
        if (!opened) continue;
        try {
          return await respond({ path: opened.file, workflowId: id, artifact: true, name: ctx.producer }, opened.handle, opened.info.size, scope, ctx);
        } finally { await opened.handle.close(); }
      }
      if (missing) return json(res, 404, { type: 'error', error: `File not found: ${asked}` });
      if (recordedUnavailable) return json(res, 403, {
        type: 'error', error: 'This recorded Gemini file does not pass the current file checks.',
      });
      if (!refreshing && recovery.length === 1) return json(res, 403, {
        type: 'error',
        error: 'This file is unavailable in the recorded Gemini outputs. Refresh Gemini Outputs to look for it again.',
        refreshUrl: selectedUrl({ path: asked, workflowId: recovery[0] }),
      });
      return json(res, 403, { type: 'error',
        error: refreshing
          ? 'The Gemini output is still unavailable after refresh. Check that the file exists and can be registered.'
          : 'Gemini file is unavailable from this conversation. If it belongs to a saved Gemini session, run a turn in the producing session to refresh its Outputs, then reopen the full link.',
      });
    }

    if (scope) {
      const pass = conversationSearchPass(params.get('searchPass'));
      const found = await resolveConversationFile(asked, scope, { exact, sourceKnown: Boolean(source), legacyOwner, pass, destination, allowExternal: true, allowWorkflowFiles: explicit });
      const locations = found.searched.map(root => root.artifacts ? `${root.member.name} artifacts (${root.dir})` : root.dir);
      if (found.recordedMembers.length) locations.push(`recorded Gemini outputs for ${found.recordedMembers.join(', ')}`);
      const search = locations.length ? ` Searched: ${[...new Set(locations)].join(', ')}.` : '';
      const incomplete = `Search incomplete: ${asked}.${search}`;
      if (!exact && (found.matches.length > 1 || found.nextPass !== undefined || ((pass > 0 || found.truncated) && found.matches.length > 0))) {
        if (found.nextPass !== undefined) params.set('searchPass', String(found.nextPass));
        return json(res, 200, {
          type: 'choices',
          choices: found.matches.map(item => ({
            workflowId: item.workflowId, name: item.name ?? 'Project', resolvedPath: item.path, readUrl: selectedUrl(item),
          })),
          ...(found.truncated ? { truncated: true, error: incomplete } : {}),
          ...(found.nextPass !== undefined ? { searchMoreUrl: ROUTE + '?' + params } : {}),
        });
      }
      const chosen = found.matches[0];
      if (!chosen) {
        const error = found.truncated
          ? incomplete + ' Search reached its limit. Use a more specific path.'
          : `File not found: ${asked}.${search}`;
        return json(res, 404, { type: 'error', error });
      }
      match = chosen;
    } else {
      if (legacyOwner) throw new FileAccessError();
      if (explicit && workflowFileLocation(asked)) {
        if (config?.kind === 'chat' || config?.incognito) {
          throw workflowScopeError();
        }
        throw workflowProjectError();
      }
      let target = asked;
      if (destination && !path.isAbsolute(asked)) {
        const bound = await resolveBoundCwd(cwd, viewer);
        if (!bound.ok) throw new FileAccessError();
        target = path.resolve(bound.cwd, asked);
      }
      try {
        match = { path: await resolveBrowserRead(target, cwd, viewer) };
      } catch (err) {
        if (!(err instanceof FileAccessError) || !projectlessConversation || !path.isAbsolute(asked)) throw err;
        match = await externalConversationFile(target, await createReadAccessContext());
      }
      if (explicit && workflowFileLocation(match.path)) {
        if (config?.kind === 'chat' || config?.incognito) throw workflowScopeError();
        throw workflowProjectError();
      }
      if (exact && match.path !== asked) return json(res, 404, { type: 'error', error: `File not found: ${asked}.` });
    }

    if (match.gemini) {
      if (!scope || !match.workflowId) throw new FileAccessError();
      const ctx = await conversationOutputContext(await scope.member(match.workflowId));
      const key = geminiSessionKey(match.path);
      if (!key) throw new FileAccessError();
      const { handle, info } = await openGeminiArtifact(ctx.cwd, ctx.workflowId, { key, path: match.path });
      try { return await respond(match, handle, info.size, scope, ctx); }
      finally { await handle.close(); }
    }
    const handle = await openCheckedFile(match.path);
    try { return await respond(match, handle, (await handle.stat()).size, scope); }
    finally { await handle.close(); }
  } catch (err) {
    if (res.headersSent) { res.destroy(); return true; }
    const code = (err as NodeJS.ErrnoException).code;
    const message = code === 'ENOENT' || code === 'ENOTDIR' ? `File not found: ${asked}` : (err instanceof Error ? err.message : String(err));
    return json(res, code === 'EACCES' ? 403 : 404, { type: 'error', error: message });
  }
}
