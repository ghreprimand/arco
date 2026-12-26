// Sealed, compressed log segments (P7.3, docs/STORAGE_PLAN.md).
//
// A conversation folder holds the live log `events.jsonl` (plain NDJSON,
// appended by workflowStore) and, once it has grown past the seal threshold,
// sealed segments `events.<firstSeq>-<lastSeq>.jsonl.br`: Brotli-compressed
// records, sequence numbers zero-padded to 12 digits so name order is sequence
// order. Every reader goes through this module and sees one history: segments
// in order, then the live file, each record once.
//
// Sealing never loses a record. Segments are written to a temporary file,
// flushed and read back before they are renamed into place, and the newest
// sealed record is copied into the new live file so that a release which
// reads only `events.jsonl` still continues the sequence. A segment name is
// never trusted on its own: before a seal drops a live record because a
// segment's name covers it, that segment is decompressed and checked (every
// line parses, sequence numbers rise, the first and last match the name). A
// segment that fails is moved aside (renamed `*.damaged-<time>`, never
// deleted) and its records are sealed again from the live file. Readers skip
// live records only up to the newest sequence number they actually read from
// a segment, or that a checked segment holds.

import { promises as fs, createReadStream, closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync, constants as fsConstants } from 'node:fs';
import { jsonlLines } from './jsonlLines.js';
import { brotliCompress, brotliDecompress, brotliDecompressSync, createBrotliDecompress, constants as zc } from 'node:zlib';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { FileHandle } from 'node:fs/promises';
import { renameWithRetry } from './atomicFile.js';

const compress = promisify(brotliCompress);
const decompress = promisify(brotliDecompress);

export const LIVE_LOG = 'events.jsonl';
export const FORMAT_FILE = 'log-format.json';
// Format 2 = sealed segments. A release that knows only format 1 (plain log)
// refuses nothing; a later release that finds a format above the one it knows
// must refuse to write.
export const LOG_FORMAT = 2;
const SEGMENT_RE = /^events\.(\d{12})-(\d{12})\.jsonl\.br$/;
const SEGMENT_TMP_RE = /^events\.\d{12}-\d{12}\.jsonl\.br\.[0-9a-f-]+\.tmp$/;
const LIVE_TMP_RE = /^events\.jsonl\.[0-9a-f-]+\.tmp$/;
const SEQ_RE = /^\{"seq":(\d+)[,}]/;

export const DEFAULT_SEAL_BYTES = 16 * 1024 * 1024;
export function sealThresholdBytes(): number {
  const raw = Number(process.env.ARCO_EVENT_SEGMENT_BYTES);
  return Number.isFinite(raw) && raw >= 1024 ? Math.floor(raw) : DEFAULT_SEAL_BYTES;
}

export interface Segment { name: string; file: string; firstSeq: number; lastSeq: number }

function pad(n: number): string { return String(n).padStart(12, '0'); }
export function segmentName(firstSeq: number, lastSeq: number): string {
  return `events.${pad(firstSeq)}-${pad(lastSeq)}.jsonl.br`;
}

function parseSegments(dir: string, names: string[]): Segment[] {
  const out: Segment[] = [];
  for (const name of names) {
    const m = SEGMENT_RE.exec(name);
    if (!m) continue;
    out.push({ name, file: path.join(dir, name), firstSeq: Number(m[1]), lastSeq: Number(m[2]) });
  }
  return out.sort((a, b) => a.firstSeq - b.firstSeq || a.lastSeq - b.lastSeq);
}
export async function listSegments(dir: string): Promise<Segment[]> {
  try { return parseSegments(dir, await fs.readdir(dir)); }
  catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err; }
}
export function listSegmentsSync(dir: string): Segment[] {
  try { return parseSegments(dir, readdirSync(dir)); }
  catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err; }
}

// Sequence number of a record line without a full parse when the line has the
// writer's shape (`{"seq":N,...`); falls back to JSON for anything else.
export function lineSeq(line: string): number | null {
  const m = SEQ_RE.exec(line);
  if (m) return Number(m[1]);
  try {
    const v = JSON.parse(line) as { seq?: unknown };
    return typeof v.seq === 'number' ? v.seq : null;
  } catch { return null; }
}

// A segment's content matches its name: every line is JSON, the first record
// carries the name's first sequence number and the highest one is the name's
// last. Logs written before 0.1.5 can repeat a sequence number or go back to
// an older one (a checkpoint record carried its checkpoint's number), so the
// numbers in between are not required to rise; readers order records by
// position (see the effective sequence numbers in workflowStore).
export function segmentTextMatches(seg: Pick<Segment, 'firstSeq' | 'lastSeq'>, text: string): boolean {
  if (!text.endsWith('\n')) return false;
  let first: number | null = null, top = 0;
  for (const line of text.slice(0, -1).split('\n')) {
    let v: unknown;
    try { v = JSON.parse(line); } catch { return false; }
    const seq = v && typeof v === 'object' ? (v as { seq?: unknown }).seq : undefined;
    if (typeof seq !== 'number') continue;
    if (first === null) first = seq;
    if (seq > top) top = seq;
  }
  return first === seg.firstSeq && top === seg.lastSeq;
}

// Checked segments, by path, size and modification time. A segment this
// process wrote is entered when its read-back matched.
const checked = new Map<string, boolean>();
function checkKey(file: string, st: { size: number; mtimeMs: number }): string { return `${file}\0${st.size}\0${st.mtimeMs}`; }
function remember(key: string, ok: boolean): boolean {
  if (checked.size > 4096) checked.clear();
  checked.set(key, ok);
  return ok;
}
export async function segmentIsSound(seg: Segment): Promise<boolean> {
  let key: string;
  try { key = checkKey(seg.file, await fs.stat(seg.file)); } catch { return false; }
  const known = checked.get(key);
  if (known !== undefined) return known;
  let text: string;
  try { text = (await decompress(await fs.readFile(seg.file))).toString('utf8'); } catch { return remember(key, false); }
  return remember(key, segmentTextMatches(seg, text));
}
export function segmentIsSoundSync(seg: Segment): boolean {
  let key: string;
  try { key = checkKey(seg.file, statSync(seg.file)); } catch { return false; }
  const known = checked.get(key);
  if (known !== undefined) return known;
  let text: string;
  try { text = brotliDecompressSync(readFileSync(seg.file)).toString('utf8'); } catch { return remember(key, false); }
  return remember(key, segmentTextMatches(seg, text));
}
// Newest sequence number held by a segment that passed the check (0 when
// none did). Tail and head readers drop live records only up to this.
function trustedThroughSync(segments: Segment[]): number {
  for (let i = segments.length - 1; i >= 0; i--) if (segmentIsSoundSync(segments[i])) return segments[i].lastSeq;
  return 0;
}
async function trustedThrough(segments: Segment[]): Promise<number> {
  for (let i = segments.length - 1; i >= 0; i--) if (await segmentIsSound(segments[i])) return segments[i].lastSeq;
  return 0;
}
// Highest sequence number in a segment's text (older logs do not always end
// on their highest number).
function lastSeqIn(text: string): number {
  let top = 0;
  for (const line of text.split('\n')) {
    if (!line) continue;
    const seq = lineSeq(line);
    if (seq !== null && seq > top) top = seq;
  }
  return top;
}

// The live file can start with records that are already in segments: the copy
// of the newest sealed record that every seal leaves, or, after a seal that
// stopped before it replaced the live file, every record it sealed. Those live
// lines are identical to the sealed ones and are not shown twice. A live
// record with an old number that a release before 0.1.5 wrote after a seal (a
// REVERT TO HERE, or a restart right after a checkpoint) is a different line;
// it is in no segment and always stays. Lines are matched by content, each
// sealed copy once, against the segments whose names reach the live file's
// first record. Matching stops at the first live record that is not a copy.
//
// A live record whose number lies in a segment that could not be read or
// failed its check stays the only copy: the seal seals it again, and readers
// keep it unless they read a higher number from a later segment (as before
// sealed copies were matched by content). Records below `skippedThrough` are
// in segments a reader skipped on purpose (`fromSeq`); their callers drop
// them either way.
export class SealedCopies {
  private counts = new Map<string, number>();
  private gaps: Array<{ firstSeq: number; lastSeq: number }> = [];
  private leading = true;
  readThrough = 0;
  skippedThrough = 0;
  // The first record's number in the live file; segments ending below it
  // cannot hold a copy of a live record.
  constructor(readonly liveFirstSeq: number | null) {}
  reaches(seg: Pick<Segment, 'lastSeq'>): boolean { return this.liveFirstSeq !== null && seg.lastSeq >= this.liveFirstSeq; }
  addLine(line: string): void { if (line) this.counts.set(line, (this.counts.get(line) ?? 0) + 1); }
  addText(text: string): void { for (const line of text.split('\n')) this.addLine(line); }
  addGap(seg: Pick<Segment, 'firstSeq' | 'lastSeq'>): void { this.gaps.push({ firstSeq: seg.firstSeq, lastSeq: seg.lastSeq }); }
  noteRead(seq: number | null): void { if (seq !== null && seq > this.readThrough) this.readThrough = seq; }
  // A sealed copy of this line, consumed when found.
  take(line: string): boolean {
    const n = this.counts.get(line);
    if (!n) return false;
    if (n === 1) this.counts.delete(line); else this.counts.set(line, n - 1);
    return true;
  }
  inGap(seq: number): boolean { return this.gaps.some((g) => g.firstSeq <= seq && seq <= g.lastSeq); }
  // True when a reader should not show this live line (it is already shown
  // from a segment).
  drop(line: string): boolean {
    if (!this.leading) return false;
    const seq = lineSeq(line);
    if (seq === null) return false;
    if (this.take(line)) return true;
    if (seq <= this.skippedThrough) return true;
    if (this.inGap(seq)) return seq <= this.readThrough;
    this.leading = false;
    return false;
  }
  // The live text without the lines readers do not show.
  filterText(text: string): string {
    const kept: string[] = [];
    for (const line of text.split('\n')) if (line && !this.drop(line)) kept.push(line);
    return kept.length ? kept.join('\n') + (text.endsWith('\n') ? '\n' : '') : '';
  }
}
export function firstSeqOfText(text: string): number | null {
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    const seq = end > start ? lineSeq(text.slice(start, end)) : null;
    if (seq !== null) return seq;
    start = end + 1;
  }
  return null;
}
async function firstLiveSeq(file: string): Promise<number | null> {
  const fh = await openLive(file);
  if (!fh) return null;
  try {
    for await (const line of handleLines(fh, file)) { const seq = lineSeq(line); if (seq !== null) return seq; }
    return null;
  } finally { await fh.close(); }
}

export class SegmentReadError extends Error {
  constructor(readonly file: string, cause: unknown) {
    super(`Sealed log segment ${path.basename(file)} could not be read`);
    this.cause = cause;
  }
}
function reportUnreadable(err: unknown): void {
  console.error(`[arco] ${err instanceof Error ? err.message : String(err)}; skipping it, the rest of the history stays readable`);
}

async function* segmentLines(seg: Segment): AsyncGenerator<string> {
  const input = createReadStream(seg.file, { highWaterMark: 64 * 1024 });
  const decompressed = createBrotliDecompress();
  // An error opening or reading the file (a segment removed or replaced since
  // it was listed) reaches the reader below instead of going unhandled.
  input.on('error', (err) => decompressed.destroy(err));
  try {
    for await (const line of jsonlLines(input.pipe(decompressed), seg.file)) if (line) yield line;
  } catch (err) {
    throw new SegmentReadError(seg.file, err);
  } finally {
    input.destroy(); decompressed.destroy();
  }
}

async function openLive(file: string): Promise<FileHandle | null> {
  try { return await fs.open(file, 'r'); }
  catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null; throw err; }
}

async function* handleLines(fh: FileHandle, source: string): AsyncGenerator<string> {
  const input = fh.createReadStream({ autoClose: false, highWaterMark: 64 * 1024 });
  try { for await (const line of jsonlLines(input, source)) if (line) yield line; }
  finally { input.destroy(); }
}

async function* liveLines(file: string): AsyncGenerator<string> {
  const fh = await openLive(file);
  if (!fh) return;
  try { yield* handleLines(fh, file); } finally { await fh.close(); }
}

// Every record line in sequence order: sealed segments, then the live file.
// `fromSeq` skips whole segments that end at or before it (callers still
// filter individual lines, as they did on the plain log). An unreadable
// segment is reported and skipped; its records show as a gap.
//
// A seal can finish while this runs. The live file is opened (and so pinned)
// before the segment list is read a second time: whichever live file is
// pinned, every record not in a listed segment is in it, and the live records
// that are copies of sealed ones are not shown again (see SealedCopies). A
// later live record with an old number, written by a release before 0.1.5, is
// never in a segment and stays.
export async function* readLogLines(dir: string, opts: { fromSeq?: number } = {}): AsyncGenerator<string> {
  const fromSeq = opts.fromSeq ?? 0;
  const done = new Set<string>();
  // Peeked before the segments are listed: a seal that finishes meanwhile only
  // raises the live file's first number, so no needed segment is left out.
  const copies = new SealedCopies(await firstLiveSeq(path.join(dir, LIVE_LOG)));
  async function* drainSegments(): AsyncGenerator<string> {
    for (const seg of await listSegments(dir)) {
      if (done.has(seg.name)) continue;
      done.add(seg.name);
      // Records below fromSeq are dropped by the callers either way. A segment
      // ending at fromSeq is still read: an older log can repeat its last
      // number, and that record counts as the next one.
      if (seg.lastSeq < fromSeq) { copies.skippedThrough = Math.max(copies.skippedThrough, seg.lastSeq); continue; }
      const reaches = copies.reaches(seg);
      try {
        for await (const line of segmentLines(seg)) {
          copies.noteRead(lineSeq(line));
          if (reaches) copies.addLine(line);
          yield line;
        }
      }
      catch (err) {
        if (!(err instanceof SegmentReadError)) throw err;
        reportUnreadable(err);
        if (reaches) copies.addGap(seg);
      }
    }
  }
  yield* drainSegments();
  const fh = await openLive(path.join(dir, LIVE_LOG));
  try {
    yield* drainSegments();
    if (!fh) return;
    for await (const line of handleLines(fh, path.join(dir, LIVE_LOG))) if (!copies.drop(line)) yield line;
  } finally { await fh?.close(); }
}

// The whole history as one NDJSON text (each record once, newline-terminated).
// Same memory profile as reading a plain log with readFile.
export async function readLogText(dir: string): Promise<string> {
  const parts: string[] = [];
  for await (const line of readLogLines(dir)) parts.push(line);
  return parts.length ? parts.join('\n') + '\n' : '';
}

// Byte offsets retain the old resume reader's accounting: raw file bytes for
// a plain log, or the newline-normalized, overlap-filtered readLogText bytes
// when segments exist. Ranges stream without concatenating the whole log.
export interface LogByteSource {
  size: number;
  chunks(start: number, length: number): AsyncGenerator<Buffer>;
  read(start: number, length: number): Promise<string>;
  close(): Promise<void>;
}
export async function openLogByteSource(dir: string): Promise<LogByteSource | null> {
  let size = 0;
  let chunks: LogByteSource['chunks'];
  let close: LogByteSource['close'] = async () => {};
  if ((await listSegments(dir)).length) {
    for await (const line of readLogLines(dir)) size += Buffer.byteLength(line, 'utf8') + 1;
    chunks = async function* (start, length) {
      const end = Math.min(size, start + length);
      let position = 0;
      for await (const line of readLogLines(dir)) {
        const next = position + Buffer.byteLength(line, 'utf8') + 1;
        if (next > start && position < end) {
          const buffer = Buffer.from(line + '\n', 'utf8');
          const from = Math.max(0, start - position), through = Math.min(buffer.length, end - position);
          for (let offset = from; offset < through; offset += 64 * 1024) {
            yield buffer.subarray(offset, Math.min(through, offset + 64 * 1024));
          }
        }
        position = next;
        if (position >= end) break;
      }
    };
  } else {
    const file = path.join(dir, LIVE_LOG);
    const fh = await openLive(file);
    if (!fh) return null;
    try {
      const stat = await fh.stat();
      if (!stat.isFile()) throw new Error(`Expected a history file at ${file}`);
      size = stat.size;
    } catch (err) {
      await fh.close();
      throw err;
    }
    close = () => fh.close();
    chunks = async function* (start, length) {
      const end = Math.min(size, start + length);
      for (let position = start; position < end;) {
        const buffer = Buffer.alloc(Math.min(64 * 1024, end - position));
        const { bytesRead } = await fh.read(buffer, 0, buffer.length, position);
        if (!bytesRead) break;
        position += bytesRead;
        yield buffer.subarray(0, bytesRead);
      }
    };
  }
  return { size, chunks, close, read: async (start, length) => {
    const parts: Buffer[] = [];
    for await (const chunk of chunks(start, length)) parts.push(chunk);
    return Buffer.concat(parts).toString('utf8');
  } };
}

function decompressSegmentSync(seg: Segment): string {
  try { return brotliDecompressSync(readFileSync(seg.file)).toString('utf8'); }
  catch (err) { throw new SegmentReadError(seg.file, err); }
}

function liveTextSync(file: string): { text: string; size: number } {
  try { const text = readFileSync(file, 'utf8'); return { text, size: Buffer.byteLength(text) }; }
  catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { text: '', size: 0 }; throw err; }
}

export function readLogTextSync(dir: string): string {
  // The live file is read first: a seal finishing meanwhile then only adds
  // segments holding copies of live records, which are matched below.
  const live = liveTextSync(path.join(dir, LIVE_LOG)).text;
  const copies = new SealedCopies(firstSeqOfText(live));
  let out = '';
  for (const seg of listSegmentsSync(dir)) {
    let text = '';
    try { text = decompressSegmentSync(seg); }
    catch (err) { reportUnreadable(err); if (copies.reaches(seg)) copies.addGap(seg); }
    out += text;
    copies.noteRead(lastSeqIn(text));
    if (copies.reaches(seg)) copies.addText(text);
  }
  return out + copies.filterText(live);
}

// The last `maxBytes` of the history, possibly starting mid-record (callers
// drop the first line when `truncated`, as they did on the plain log). Reads
// only the live file's tail when it is long enough; otherwise prepends the
// newest segments. The live file is pinned before segments are listed (see
// readLogLines).
export async function readLogTail(dir: string, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  const fh = await openLive(path.join(dir, LIVE_LOG));
  let live = '';
  try {
    if (fh) {
      const size = (await fh.stat()).size;
      if (size >= maxBytes) {
        const buf = Buffer.alloc(maxBytes);
        const { bytesRead } = await fh.read(buf, 0, maxBytes, size - maxBytes);
        return { text: buf.subarray(0, bytesRead).toString('utf8'), truncated: true };
      }
      const buf = Buffer.alloc(size);
      const { bytesRead } = await fh.read(buf, 0, size, 0);
      live = buf.subarray(0, bytesRead).toString('utf8');
    }
  } finally { await fh?.close(); }
  const segments = await listSegments(dir);
  // Sound segments only, as below; a damaged one is a gap (see SealedCopies).
  const copies = new SealedCopies(firstSeqOfText(live));
  copies.readThrough = await trustedThrough(segments);
  const texts = new Map<string, string>();
  for (const seg of segments) {
    if (!copies.reaches(seg)) continue;
    let text: string | null = null;
    if (await segmentIsSound(seg)) {
      try { text = await segmentText(seg); } catch (err) { if (!(err instanceof SegmentReadError)) throw err; }
    }
    if (text === null) copies.addGap(seg); else { copies.addText(text); texts.set(seg.name, text); }
  }
  let text = copies.filterText(live);
  let i = segments.length - 1;
  // A damaged segment is reported and skipped; older sound ones still count,
  // as in the full reader.
  while (i >= 0 && Buffer.byteLength(text) < maxBytes) {
    if (!(await segmentIsSound(segments[i]))) { reportUnreadable(new SegmentReadError(segments[i].file, 'content does not match its name')); i--; continue; }
    try { text = (texts.get(segments[i].name) ?? await segmentText(segments[i])) + text; }
    catch (err) { if (!(err instanceof SegmentReadError)) throw err; reportUnreadable(err); }
    i--;
  }
  return clipTail(text, maxBytes, i >= 0);
}

// The last `maxBytes` of the records `keep` accepts, in the same shape as
// readLogTail. For a log that holds large records a reader does not want (the
// task-board copies written through 0.2.13): the plain tail of such a log can
// be all copies and no conversation. The live file is read in full, line by
// line, and at most `maxBytes` of kept lines stay in memory; segments are
// prepended, newest first, while the kept lines are short of `maxBytes`.
export async function readLogTailOf(dir: string, maxBytes: number, keep: (line: string) => boolean): Promise<{ text: string; truncated: boolean }> {
  const file = path.join(dir, LIVE_LOG);
  // Peeked before the live file is pinned and the segments are listed, as in
  // readLogLines: a seal finishing meanwhile only raises this number.
  const copies = new SealedCopies(await firstLiveSeq(file));
  const fh = await openLive(file);
  const window: string[] = [];
  let bytes = 0, filled = false;
  let segments: Segment[] = [];
  const texts = new Map<string, string>();
  try {
    segments = await listSegments(dir);
    copies.readThrough = await trustedThrough(segments);
    for (const seg of segments) {
      if (!copies.reaches(seg)) continue;
      let text: string | null = null;
      if (await segmentIsSound(seg)) {
        try { text = await segmentText(seg); } catch (err) { if (!(err instanceof SegmentReadError)) throw err; }
      }
      if (text === null) copies.addGap(seg); else { copies.addText(text); texts.set(seg.name, text); }
    }
    if (fh) for await (const line of handleLines(fh, file)) {
      if (copies.drop(line) || !keep(line)) continue;
      window.push(line);
      bytes += Buffer.byteLength(line) + 1;
      // One line more than fits stays, so the cut below lands inside it.
      while (window.length > 1 && bytes - (Buffer.byteLength(window[0]) + 1) >= maxBytes) {
        bytes -= Buffer.byteLength(window.shift()!) + 1;
        filled = true;
      }
    }
  } finally { await fh?.close(); }
  let text = window.length ? window.join('\n') + '\n' : '';
  let i = segments.length - 1;
  while (i >= 0 && bytes < maxBytes) {
    if (!(await segmentIsSound(segments[i]))) { reportUnreadable(new SegmentReadError(segments[i].file, 'content does not match its name')); i--; continue; }
    try {
      const kept = (texts.get(segments[i].name) ?? await segmentText(segments[i])).split('\n').filter((line) => line && keep(line));
      if (kept.length) { const part = kept.join('\n') + '\n'; text = part + text; bytes += Buffer.byteLength(part); }
    } catch (err) { if (!(err instanceof SegmentReadError)) throw err; reportUnreadable(err); }
    i--;
  }
  return clipTail(text, maxBytes, i >= 0 || filled);
}

function clipTail(text: string, maxBytes: number, more: boolean): { text: string; truncated: boolean } {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > maxBytes) return { text: bytes.subarray(bytes.length - maxBytes).toString('utf8'), truncated: true };
  return { text, truncated: more };
}

async function segmentText(seg: Segment): Promise<string> {
  const parts: string[] = [];
  for await (const line of segmentLines(seg)) parts.push(line);
  return parts.length ? parts.join('\n') + '\n' : '';
}

export function readLogTailSync(dir: string, maxBytes: number): { text: string; truncated: boolean } {
  const file = path.join(dir, LIVE_LOG);
  let fd = -1;
  try { fd = openSync(file, fsConstants.O_RDONLY); }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
  let live = '';
  if (fd >= 0) {
    try {
      const size = fstatSync(fd).size;
      const want = Math.min(size, maxBytes);
      const buf = Buffer.alloc(want);
      const n = readSync(fd, buf, 0, want, size - want);
      if (size >= maxBytes) return { text: buf.subarray(0, n).toString('utf8'), truncated: true };
      live = buf.subarray(0, n).toString('utf8');
    } finally { closeSync(fd); }
  }
  const segments = listSegmentsSync(dir);
  const copies = new SealedCopies(firstSeqOfText(live));
  copies.readThrough = trustedThroughSync(segments);
  const texts = new Map<string, string>();
  for (const seg of segments) {
    if (!copies.reaches(seg)) continue;
    let text: string | null = null;
    if (segmentIsSoundSync(seg)) { try { text = decompressSegmentSync(seg); } catch { /* reported below */ } }
    if (text === null) copies.addGap(seg); else { copies.addText(text); texts.set(seg.name, text); }
  }
  let text = copies.filterText(live);
  let i = segments.length - 1;
  while (i >= 0 && Buffer.byteLength(text) < maxBytes) {
    if (!segmentIsSoundSync(segments[i])) { reportUnreadable(new SegmentReadError(segments[i].file, 'content does not match its name')); i--; continue; }
    try { text = (texts.get(segments[i].name) ?? decompressSegmentSync(segments[i])) + text; } catch (err) { reportUnreadable(err); }
    i--;
  }
  return clipTail(text, maxBytes, i >= 0);
}

// The first `maxBytes` of the history (synchronous; for head readers such as
// session titles). Decompresses at most the oldest segments needed.
export function readLogHeadSync(dir: string, maxBytes: number): string {
  const segments = listSegmentsSync(dir);
  let text = '';
  const parts: Array<{ seg: Segment; part: string | null }> = [];
  for (const seg of segments) {
    let part: string | null = null;
    try { part = decompressSegmentSync(seg); } catch (err) { reportUnreadable(err); }
    parts.push({ seg, part });
    text += part ?? '';
    if (Buffer.byteLength(text) >= maxBytes) return Buffer.from(text).subarray(0, maxBytes).toString('utf8');
  }
  const file = path.join(dir, LIVE_LOG);
  let live = '';
  let fd = -1;
  try { fd = openSync(file, fsConstants.O_RDONLY); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
  if (fd >= 0) {
    try {
      const want = maxBytes - Buffer.byteLength(text) + 1024 * 1024; // room for the copied sealed record
      const buf = Buffer.alloc(Math.max(0, want));
      const n = readSync(fd, buf, 0, buf.length, 0);
      live = buf.subarray(0, n).toString('utf8');
    } finally { closeSync(fd); }
  }
  const copies = new SealedCopies(firstSeqOfText(live));
  for (const { seg, part } of parts) {
    if (part !== null) copies.noteRead(lastSeqIn(part));
    if (!copies.reaches(seg)) continue;
    if (part === null) copies.addGap(seg); else copies.addText(part);
  }
  text += copies.filterText(live);
  return Buffer.from(text).subarray(0, maxBytes).toString('utf8');
}

// Newest sealed sequence number (0 when nothing is sealed). Read from file
// names only: sequence recovery uses it so that a number is never reused,
// even one named by a damaged segment. Readers do not use it to drop records.
export async function sealedThroughSeq(dir: string): Promise<number> {
  const segments = await listSegments(dir);
  // Segments are listed by their first number; a log written before 0.1.5
  // can have one with lower numbers after another.
  return segments.reduce((n, seg) => Math.max(n, seg.lastSeq), 0);
}
// Highest sequence number any segment name has ever claimed, including
// segments moved aside as damaged (`*.damaged-<time>`), so sequence recovery
// never hands out a number a segment name already used.
const NAMED_RE = /^events\.\d{12}-(\d{12})\.jsonl\.br(?:\.damaged-\d+)?$/;
export async function highestNamedSeq(dir: string): Promise<number> {
  let names: string[] = [];
  try { names = await fs.readdir(dir); } catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0; throw err; }
  let max = 0;
  for (const name of names) { const m = NAMED_RE.exec(name); if (m) max = Math.max(max, Number(m[1])); }
  return max;
}
export async function firstSealedSeq(dir: string): Promise<number | null> {
  const segments = await listSegments(dir);
  return segments.length ? segments[0].firstSeq : null;
}

export async function readLogFormat(dir: string): Promise<number> {
  try {
    const v = JSON.parse(await fs.readFile(path.join(dir, FORMAT_FILE), 'utf8')) as { format?: unknown };
    return typeof v.format === 'number' ? v.format : 1;
  } catch { return 1; }
}

async function fsyncDir(dir: string): Promise<void> {
  // Directories cannot be opened for fsync on Windows; the rename is still
  // atomic there.
  if (process.platform === 'win32') return;
  const fh = await fs.open(dir, 'r');
  try { await fh.sync(); } finally { await fh.close(); }
}

async function writeDurable(dir: string, finalName: string, data: Buffer | string, tmpName: string, verify?: (tmp: string) => Promise<void>): Promise<void> {
  const tmp = path.join(dir, tmpName);
  const fh = await fs.open(tmp, 'wx', 0o600);
  try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
  if (verify) {
    try { await verify(tmp); } catch (err) { await fs.rm(tmp, { force: true }); throw err; }
  }
  // Windows briefly refuses a rename over a file a reader holds open, and
  // keeps refusing while the reader stays. The temporary file never stays.
  try { await renameWithRetry(tmp, path.join(dir, finalName)); }
  catch (err) { await fs.rm(tmp, { force: true }).catch(() => undefined); throw err; }
  await fsyncDir(dir);
}

async function removeLeftovers(dir: string): Promise<void> {
  let names: string[] = [];
  try { names = await fs.readdir(dir); } catch { return; }
  for (const name of names) {
    if (SEGMENT_TMP_RE.test(name) || LIVE_TMP_RE.test(name)) await fs.rm(path.join(dir, name), { force: true });
  }
}

// liveReplaced false: the segments are in place but the live file could not be
// replaced yet (Windows refuses a rename over a file a reader holds open). The
// live file stays complete, readers skip what is sealed, and the next seal
// replaces it.
export interface SealResult { segments: string[]; sealedRecords: number; liveBytes: number; movedAside: string[]; liveReplaced: boolean }

// Test seam: runs just before the live file is replaced.
export const sealTestHooks: { beforeLiveReplace?: () => Promise<void> } = {};

// A segment whose content does not match its name is renamed out of the
// segment list (kept on disk for inspection, never deleted).
async function moveAside(seg: Segment): Promise<string> {
  const name = `${seg.name}.damaged-${Date.now()}`;
  await renameWithRetry(seg.file, path.join(path.dirname(seg.file), name));
  console.error(`[arco] sealed log segment ${seg.name} does not match its name; moved aside as ${name}, its records are sealed again from the live log`);
  return name;
}

// Seal the live log of one conversation folder. The caller must make sure
// nothing appends to the live file while this runs (workflowStore runs it in
// the conversation's flush chain). Records go into segments of at most
// `segmentBytes` of text each.
//
// A live record is dropped only when it is a copy of a record in a segment
// that passes the content check. Every other live record is sealed into new
// segments, which never overlap an existing one. The live file is replaced
// only after every new segment is in place.
export async function sealLiveLog(dir: string, segmentBytes = sealThresholdBytes()): Promise<SealResult | null> {
  const file = path.join(dir, LIVE_LOG);
  try { await fs.lstat(file); } catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null; throw err; }
  if (await readLogFormat(dir) > LOG_FORMAT) throw new Error('This conversation log uses a newer storage format; update Arco to write to it.');
  await removeLeftovers(dir);
  let segments = await listSegments(dir);
  const written: string[] = [], movedAside: string[] = [];
  let records = 0, coveredAny = false, liveRecords = 0;
  let chunk: string[] = [], chunkBytes = 0, chunkFirst = 0, chunkLast = 0, chunkTopLine = '';
  // The leading live records that are copies of records in sound segments
  // (the copied newest record, or all of them after an interrupted seal) are
  // dropped; every other record is sealed (see SealedCopies). Logs written
  // before 0.1.5 can repeat a number or go back to an older one; such a record
  // is never in a segment and is sealed like any new one. A new segment starts
  // only at a record with a higher number than every one before it, so
  // segment names keep file order.
  const copies = new SealedCopies(await firstLiveSeq(file));
  const damaged: Segment[] = [], moved = new Set<Segment>();
  for (const seg of segments) {
    if (!copies.reaches(seg)) continue;
    let text: string | null = null;
    if (await segmentIsSound(seg)) { try { text = await segmentText(seg); } catch (err) { if (!(err instanceof SegmentReadError)) throw err; } }
    if (text === null) damaged.push(seg); else copies.addText(text);
  }
  let leading = true, maxSeen = 0;
  // The newest record that is sealed (in a sound segment or a new one); it is
  // copied into the new live file.
  let topSeq = 0, topLine = '';
  const noteTop = (seq: number, line: string) => { if (seq > topSeq) { topSeq = seq; topLine = line; } };
  // Lines without a sequence number travel with the records around them; any
  // left at the very end stay in the live file.
  let pendingNoSeq: string[] = [];
  const flush = async () => {
    if (!chunk.length) return;
    const text = chunk.join('\n') + '\n';
    const data = await compress(Buffer.from(text, 'utf8'), { params: {
      [zc.BROTLI_PARAM_QUALITY]: 5, [zc.BROTLI_PARAM_LGWIN]: 24, [zc.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(text),
    } });
    const name = segmentName(chunkFirst, chunkLast);
    // Read the segment back before it is renamed into place.
    await writeDurable(dir, name, data, `${name}.${randomUUID()}.tmp`, async (tmp) => {
      const back = (await decompress(await fs.readFile(tmp))).toString('utf8');
      if (back !== text) throw new Error(`Sealed log segment ${name} did not read back correctly`);
    });
    try { remember(checkKey(path.join(dir, name), await fs.stat(path.join(dir, name))), true); } catch { /* checked again on use */ }
    written.push(name);
    segments.push({ name, file: path.join(dir, name), firstSeq: chunkFirst, lastSeq: chunkLast });
    records += chunk.length;
    noteTop(chunkLast, chunkTopLine);
    chunk = []; chunkBytes = 0; chunkFirst = 0; chunkLast = 0; chunkTopLine = '';
  };
  for await (const line of liveLines(file)) {
    const seq = lineSeq(line);
    if (seq === null) { pendingNoSeq.push(line); continue; }
    liveRecords++;
    const forward = seq > maxSeen;
    maxSeen = Math.max(maxSeen, seq);
    if (leading) {
      if (copies.take(line)) {
        // Already sealed (the copied record, or an interrupted seal).
        await flush();
        pendingNoSeq = [];
        coveredAny = true;
        noteTop(seq, line);
        continue;
      }
      const bad = damaged.find((seg) => seg.firstSeq <= seq && seq <= seg.lastSeq);
      if (bad) {
        // Its records are sealed again from the live file.
        if (!moved.has(bad)) {
          movedAside.push(await moveAside(bad));
          moved.add(bad);
          segments = segments.filter((seg) => seg !== bad);
        }
      } else {
        leading = false;
        // A record from before 0.1.5 with an old number would start a segment
        // whose name sorts before existing ones. Nothing is sealed then; the
        // live file stays complete and every reader shows it in order.
        if (!chunk.length && segments.some((seg) => seg.firstSeq >= seq)) {
          throw new Error(`the live log starts with older records numbered ${seq} that cannot be sealed after the existing segments; it stays a plain file`);
        }
      }
    }
    const add = [...pendingNoSeq, line];
    pendingNoSeq = [];
    const addBytes = add.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);
    if (chunk.length && forward && chunkBytes + addBytes > segmentBytes) await flush();
    if (!chunk.length) chunkFirst = seq;
    chunk.push(...add); chunkBytes += addBytes;
    if (seq > chunkLast || !chunkTopLine) { chunkLast = Math.max(chunkLast, seq); chunkTopLine = line; }
  }
  await flush();
  // Nothing new to seal and the live file holds at most the copied record.
  if (!written.length && (!coveredAny || liveRecords <= 1)) return null;
  if (await readLogFormat(dir) < LOG_FORMAT) {
    await writeDurable(dir, FORMAT_FILE, JSON.stringify({ format: LOG_FORMAT }) + '\n', `${FORMAT_FILE}.${randomUUID()}.tmp`);
  }
  const rest = pendingNoSeq.length ? pendingNoSeq.join('\n') + '\n' : '';
  const nextLive = topLine + '\n' + rest;
  try {
    await sealTestHooks.beforeLiveReplace?.();
    await writeDurable(dir, LIVE_LOG, nextLive, `${LIVE_LOG}.${randomUUID()}.tmp`);
  } catch (err) {
    console.error(`[arco] sealed log segments are in place, but the live log could not be replaced yet (${(err as NodeJS.ErrnoException).code ?? 'error'}); it stays complete and the next seal replaces it`);
    let liveBytes = 0;
    try { liveBytes = (await fs.stat(file)).size; } catch { /* gone */ }
    return { segments: written, sealedRecords: records, liveBytes, movedAside, liveReplaced: false };
  }
  return { segments: written, sealedRecords: records, liveBytes: Buffer.byteLength(nextLive), movedAside, liveReplaced: true };
}

// Write the whole history back to one plain events.jsonl and remove the
// segments and the format marker (operator-run export before a downgrade).
// The plain file is complete and checked before anything is removed.
export async function unsealLog(dir: string): Promise<{ records: number; segments: number } | null> {
  const segments = await listSegments(dir);
  if (!segments.length) return null;
  const parts: string[] = [];
  let records = 0;
  // Only the live records that are copies of sealed ones are left out; a
  // record with an old number written before 0.1.5 is kept in its place.
  const copies = new SealedCopies(await firstLiveSeq(path.join(dir, LIVE_LOG)));
  for (const seg of segments) {
    const reaches = copies.reaches(seg);
    for await (const line of segmentLines(seg)) { parts.push(line); records++; if (reaches) copies.addLine(line); }
  }
  for await (const line of liveLines(path.join(dir, LIVE_LOG))) {
    if (copies.drop(line)) continue;
    parts.push(line); records++;
  }
  const text = parts.join('\n') + '\n';
  await writeDurable(dir, LIVE_LOG, text, `${LIVE_LOG}.${randomUUID()}.tmp`);
  const check = await fs.readFile(path.join(dir, LIVE_LOG), 'utf8');
  if (check !== text) throw new Error('The exported log did not read back correctly; sealed segments were kept.');
  for (const seg of segments) await fs.rm(seg.file, { force: true });
  await fs.rm(path.join(dir, FORMAT_FILE), { force: true });
  return { records, segments: segments.length };
}
