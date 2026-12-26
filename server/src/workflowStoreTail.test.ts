// replayTailEvents — the tail-first replay a never-seen (mirrored) tab gets
// instead of a seq-0 full replay (2026-10-14 OOM).
//
// Run: npm run test:replay-tail -w server

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { brotliCompressSync } from 'zlib';
import { replayTailEvents } from './workflowStore.js';

const fixtureDirs: string[] = [];
after(async () => { for (const dir of fixtureDirs) await fs.rm(dir, { recursive: true, force: true }); });

async function seed(lines: object[]): Promise<{ cwd: string; wfid: string }> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'arco-replay-tail-'));
  fixtureDirs.push(cwd);
  const wfid = randomUUID();
  const dir = path.join(cwd, '.arco', 'workflows', wfid);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'events.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return { cwd, wfid };
}

function turn(seq: number, pad: string): object[] {
  return [
    { seq, ts: seq, type: 'user_message_echo', workflowId: 'x', content: `turn ${seq}` },
    { seq: seq + 1, ts: seq, type: 'primary_text_delta', workflowId: 'x', text: pad },
    { seq: seq + 2, ts: seq, type: 'primary_complete', workflowId: 'x' },
  ];
}

test('small log: full replay, not truncated, ts stripped', async () => {
  const { cwd, wfid } = await seed([...turn(1, 'a'), ...turn(4, 'b')]);
  const r = await replayTailEvents(cwd, wfid, 1024 * 1024);
  assert.equal(r.truncated, false);
  assert.deepEqual(r.events.map((e) => (e as unknown as { seq: number }).seq), [1, 2, 3, 4, 5, 6]);
  assert.equal('ts' in (r.events[0] as object), false);
});

test('big log: window starts at a turn boundary, never mid-turn', async () => {
  const lines: object[] = [];
  for (let i = 0; i < 200; i++) lines.push(...turn(1 + i * 3, 'x'.repeat(500)));
  const { cwd, wfid } = await seed(lines);
  const r = await replayTailEvents(cwd, wfid, 20 * 1024);
  assert.equal(r.truncated, true);
  assert.ok(r.events.length > 0 && r.events.length < lines.length);
  assert.equal((r.events[0] as { type: string }).type, 'user_message_echo');
  const seqs = r.events.map((e) => (e as unknown as { seq: number }).seq);
  assert.equal(seqs[seqs.length - 1], 600, 'reaches the head');
  for (let i = 1; i < seqs.length; i++) assert.equal(seqs[i], seqs[i - 1] + 1, 'contiguous');
});

test('missing log: empty', async () => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'arco-replay-tail-'));
  fixtureDirs.push(cwd);
  const r = await replayTailEvents(cwd, randomUUID(), 1024);
  assert.deepEqual(r, { events: [], truncated: false });
});

// The layout a real log had after a release that wrote a full task-board copy
// to the first cluster member's log on every cluster subscribe: a sealed
// segment that holds the recent turns and ends in a board copy, and a live
// file that starts with the seal's copy of that record and holds nothing but
// further board copies, more than the whole replay window.
async function seedBoardCopies(extra: object[] = []): Promise<{ cwd: string; wfid: string; turns: number; liveBytes: number }> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'arco-replay-tail-'));
  fixtureDirs.push(cwd);
  const wfid = randomUUID();
  const dir = path.join(cwd, '.arco', 'workflows', wfid);
  await fs.mkdir(dir, { recursive: true });
  const tasks = Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, title: 'x'.repeat(380) }));
  const board = (seq: number) => JSON.stringify({ seq, ts: seq, parentEventSeq: seq - 1, type: 'task_ledger_snapshot', workflowId: wfid, cwd, tasks });
  const sealed: string[] = [];
  let seq = 13054, turns = 0;
  while (seq < 14270) {
    turns++;
    sealed.push(JSON.stringify({ seq: seq++, ts: seq, type: 'user_message_echo', workflowId: wfid, content: `prompt ${turns}`, timestamp: seq }));
    sealed.push(JSON.stringify({ seq: seq++, ts: seq, type: 'primary_turn_started', workflowId: wfid, startedAt: seq }));
    for (let i = 0; i < 20; i++) sealed.push(JSON.stringify({ seq: seq++, ts: seq, type: 'primary_text', workflowId: wfid, phase: 'passthrough', text: `reply ${turns}.${i} ` }));
    sealed.push(JSON.stringify({ seq: seq++, ts: seq, type: 'primary_turn_ended', workflowId: wfid, endedAt: seq + 5000 }));
  }
  while (seq < 14281) sealed.push(board(seq++));
  const last = board(14281);
  sealed.push(last);
  await fs.writeFile(path.join(dir, 'events.000000013054-000000014281.jsonl.br'), brotliCompressSync(Buffer.from(sealed.join('\n') + '\n')));
  await fs.writeFile(path.join(dir, 'log-format.json'), '{"format":2}\n');
  const live = [last];
  for (let i = 1; i <= 94; i++) live.push(board(14281 + i));
  for (const [i, event] of extra.entries()) live.push(JSON.stringify({ seq: 14376 + i, ts: 14376 + i, ...event, workflowId: wfid }));
  const text = live.join('\n') + '\n';
  await fs.writeFile(path.join(dir, 'events.jsonl'), text);
  return { cwd, wfid, turns, liveBytes: Buffer.byteLength(text) };
}

test('a live file full of task-board copies: the replay window reaches the turns in the sealed segment', async () => {
  const { cwd, wfid, turns, liveBytes } = await seedBoardCopies();
  assert.ok(liveBytes > 11 * 1024 * 1024, 'the live file is larger than the window');
  const r = await replayTailEvents(cwd, wfid, 3 * 1024 * 1024);
  const types = new Set(r.events.map((e) => e.type));
  assert.equal(types.has('task_ledger_snapshot'), false, 'a stale board copy is not replayed');
  assert.equal(r.events.filter((e) => e.type === 'user_message_echo').length, turns, 'every recent turn is replayed');
  const seqs = r.events.map((e) => (e as unknown as { seq: number }).seq);
  assert.equal(seqs[0], 13054);
  for (let i = 1; i < seqs.length; i++) assert.ok(seqs[i] > seqs[i - 1], 'numbers rise');
  // The saved-turn pages a cluster conversation loads read the same layout.
  const { readWorkerChatPage } = await import('./workflows/chatHistoryPage.js');
  const page = await readWorkerChatPage(cwd, wfid);
  assert.equal(page.before, 14376);
  assert.equal(page.turnStarts.length, 16);
  assert.equal(page.rows.filter((row) => row.role === 'user').at(-1)?.content, `prompt ${turns}`);
  const earlier = await readWorkerChatPage(cwd, wfid, page.from);
  assert.equal(earlier.before, page.from, 'the next page continues where this one starts');
  assert.equal(earlier.rows.filter((row) => row.role === 'user').at(-1)?.content, `prompt ${turns - 16}`);
});

test('board copies around a new turn: the window is cut by conversation bytes and starts at a turn', async () => {
  const { cwd, wfid, turns } = await seedBoardCopies([
    { type: 'user_message_echo', content: 'newest', timestamp: 1 },
    { type: 'primary_text', phase: 'passthrough', text: 'answer' },
  ]);
  const r = await replayTailEvents(cwd, wfid, 16 * 1024);
  assert.equal(r.truncated, true);
  assert.equal(r.events[0].type, 'user_message_echo');
  assert.equal(r.events.some((e) => e.type === 'task_ledger_snapshot'), false);
  const echoes = r.events.filter((e) => e.type === 'user_message_echo');
  assert.equal((echoes.at(-1) as unknown as { content: string }).content, 'newest');
  assert.ok(echoes.length > 2 && echoes.length < turns, 'older turns from the segment fill the window');
});

test('a full task-board copy or terminal list is delivered but never written to the log', async () => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'arco-replay-tail-'));
  fixtureDirs.push(cwd);
  const wfid = randomUUID();
  const { initWorkflowStore, persistAndStampSeq, flushWorkflowBuffer } = await import('./workflowStore.js');
  await initWorkflowStore(cwd, wfid);
  const board = { type: 'task_ledger_snapshot', workflowId: wfid, cwd, tasks: [] } as never;
  assert.equal(persistAndStampSeq(cwd, wfid, board), board, 'sent as it is, with no number');
  persistAndStampSeq(cwd, wfid, { type: 'terminal_sessions', workflowId: wfid, sessions: [] } as never);
  const kept = persistAndStampSeq(cwd, wfid, { type: 'system_notice', workflowId: wfid, content: 'kept' } as never);
  assert.equal((kept as unknown as { seq: number }).seq, 1);
  await flushWorkflowBuffer(cwd, wfid);
  const lines = (await fs.readFile(path.join(cwd, '.arco', 'workflows', wfid, 'events.jsonl'), 'utf8')).trim().split('\n');
  assert.deepEqual(lines.map((line) => JSON.parse(line).type), ['system_notice']);
});

test('a short conversation among saved board copies is replayed whole, and a drifting log keeps its numbers', async () => {
  const { cwd, wfid, turns } = await seedBoardCopies();
  const whole = await replayTailEvents(cwd, wfid, 64 * 1024 * 1024);
  assert.equal(whole.truncated, false);
  assert.equal((whole.events[0] as unknown as { seq: number }).seq, 13054, 'from the first record, not the first prompt after a cut');
  assert.equal(whole.events.filter((e) => e.type === 'user_message_echo').length, turns);
  assert.equal(whole.events.some((e) => e.type === 'task_ledger_snapshot'), false);

  // Numbers written before 0.1.5 can repeat; readers renumber in file order.
  // A skipped copy still takes its place, so the others match a full read.
  const board = (seq: number) => ({ seq, ts: seq, type: 'task_ledger_snapshot', workflowId: 'x', cwd: '/p', tasks: [] });
  const drifting = await seed([...turn(1, 'a'), board(4), { seq: 4, ts: 4, type: 'checkpoint_created', workflowId: 'x' }, board(5), ...turn(5, 'b')]);
  const { replayEvents } = await import('./workflowStore.js');
  const full = (await replayEvents(drifting.cwd, drifting.wfid, 0)).filter((e) => e.type !== 'task_ledger_snapshot');
  const r = await replayTailEvents(drifting.cwd, drifting.wfid, 1024 * 1024);
  assert.deepEqual(r.events, full);
  assert.deepEqual(r.events.map((e) => (e as unknown as { seq: number }).seq), [1, 2, 3, 5, 7, 8, 9]);
});
