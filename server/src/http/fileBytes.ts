import type { FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';

export async function sendFileBytes(req: IncomingMessage, res: ServerResponse, handle: FileHandle,
  size: number, name: string, mime?: string): Promise<void> {
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  // A multipart or malformed range is ignored. Browsers seek with one byte
  // range, including open-ended ranges and suffixes (the tail of a PDF).
  const partial = !!(range && (range[1] || range[2]));
  const start = !partial ? 0 : range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = partial && range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (partial && (start > end || start >= size)) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  const encodedName = encodeURIComponent(Buffer.from(name).toString())
    .replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  res.writeHead(partial ? 206 : 200, {
    'Content-Type': mime ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    // Native PDF viewers need an unsandboxed same-origin frame. The body
    // still has a fixed PDF content type and cannot be sniffed as HTML.
    'Content-Security-Policy': mime === 'application/pdf' ? "default-src 'none'; frame-ancestors 'self'" : "sandbox; default-src 'none'",
    'Content-Disposition': `${mime ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`,
    'Accept-Ranges': 'bytes',
    'Content-Length': partial ? end - start + 1 : size,
    ...(partial ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  });
  if (req.method === 'HEAD' || !size) res.end();
  else await pipeline(handle.createReadStream({ autoClose: false, emitClose: false, start, end }), res);
}
