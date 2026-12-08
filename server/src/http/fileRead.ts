import { openCheckedFile } from '../checkedFile.js';
import type { FileHandle } from 'fs/promises';
import { extname, resolve } from 'path';
import { MAX_TEXT_SIZE, MAX_IMAGE_SIZE } from '../server/constants.js';

export const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

export async function readFileForExplorer(path: string) {
  const handle = await openCheckedFile(path);
  try { return await readExplorerHandle(path, handle, (await handle.stat()).size); }
  finally { await handle.close(); }
}

// Use the handle that passed authorization and stop at the inspected length,
// even if the producer appends bytes while the preview is loading.
export async function readExplorerHandle(path: string, handle: FileHandle, size: number) {
  const mime = IMAGE_MIME[extname(path).toLowerCase()];
  if (size > (mime ? MAX_IMAGE_SIZE : MAX_TEXT_SIZE)) return { type: 'too-large' as const, size, kind: mime ? 'image' : 'text' };
  const buffer = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(buffer, offset, size - offset, offset);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  const bytes = buffer.subarray(0, offset);
  if (mime) return { type: 'image' as const, dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, size: offset };
  if (bytes.subarray(0, 8192).includes(0)) return { type: 'binary' as const, size: offset };
  return { type: 'text' as const, content: bytes.toString('utf8'), size: offset };
}

// Media playback uses the same exact output id and bounded download handle.
export function readGeminiPreview(file: string, handle: FileHandle, size: number, ctx: { cwd: string; workflowId: string }, id: string) {
  const ext = extname(file).toLowerCase();
  const type = ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.opus'].includes(ext) ? 'audio'
    : ['.mp4', '.webm', '.mov'].includes(ext) ? 'video' : null;
  if (type) return { type, size, url: '/api/outputs/file?' + new URLSearchParams({ cwd: ctx.cwd, workflowId: ctx.workflowId, id }) };
  return readExplorerHandle(file, handle, size);
}

// Claude CLI stores historical transcripts at
//   ~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl
// Encoding replaces every non-[A-Za-z0-9-] char with `-`, not just `/` — see
// sessionJsonl.ts::resolveSessionJsonlPath for the canonical rule. The old
// regex here only replaced `/`, so any cwd containing `_`, `.`, or whitespace
// (e.g. `Sample_Project`) silently mapped to a non-existent directory
// and the Resume picker + transcript endpoints returned empty.
export function encodeProjectDir(cwd: string): string {
  return resolve(cwd).replace(/[^A-Za-z0-9-]/g, '-');
}
