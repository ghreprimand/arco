import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '@arco/shared';
import { capMessages, capSessionChat } from './appStore.js';
import { isStarvedChat } from './memoryTrim.js';
import { clipWorkerPage, indexWorkerPage, mergeWorkerHistory, nextWorkerViewportPage, placeWorkerHistoryRows,
  workerConversationWindow } from '../hooks/useWorkerChatHistory.js';

function msg(id: string, timestamp: number, patch: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    role: 'assistant',
    content: id,
    isStreaming: false,
    timestamp,
    ...patch,
  };
}

test('capMessages keeps newest rows under the configured limit', () => {
  const rows = Array.from({ length: 10 }, (_, i) => msg(`m-${i}`, i));
  const capped = capMessages(rows, { limit: 5 });
  assert.deepEqual(capped.map((m) => m.id), ['m-5', 'm-6', 'm-7', 'm-8', 'm-9']);
});

test('capMessages preserves current-turn and synthetic rows even when older than the window', () => {
  const rows = Array.from({ length: 10 }, (_, i) => msg(`m-${i}`, i));
  rows[0] = msg('streaming', 0, { isStreaming: true });
  rows[1] = msg('queued', 1, { role: 'user', queued: true });
  rows[2] = msg('system', 2, { role: 'system' });
  rows[3] = msg('task', 3, { toolUse: { tool: 'Task', input: {}, toolUseId: 'tool-1' } });
  const capped = capMessages(rows, { limit: 6 });
  assert.deepEqual(capped.map((m) => m.id), ['streaming', 'queued', 'system', 'task', 'm-8', 'm-9']);
});

test('capMessages keeps an explicitly prepended history page visible', () => {
  const older = Array.from({ length: 3 }, (_, i) => msg(`older-${i}`, i));
  const recent = Array.from({ length: 10 }, (_, i) => msg(`recent-${i}`, 100 + i));
  const capped = capMessages([...older, ...recent], { limit: 6, preserveStartCount: older.length });
  assert.deepEqual(capped.map((m) => m.id), ['older-0', 'older-1', 'older-2', 'recent-7', 'recent-8', 'recent-9']);
});

test('capSessionChat keeps the newest JSONL-derived rows by default', () => {
  const rows = Array.from({ length: 10 }, (_, i) => msg(`s-${i}`, i));
  const capped = capSessionChat(rows, { limit: 4 });
  assert.deepEqual(capped.map((m) => m.id), ['s-6', 's-7', 's-8', 's-9']);
});

test('capSessionChat can preserve the oldest loaded page while bounding the hot set', () => {
  const rows = Array.from({ length: 10 }, (_, i) => msg(`s-${i}`, i));
  const capped = capSessionChat(rows, { limit: 6, preserveOldestCount: 2 });
  assert.deepEqual(capped.map((m) => m.id), ['s-0', 's-1', 's-6', 's-7', 's-8', 's-9']);
});

test('capMessages bounds oversized chat message content', () => {
  const giant = 'x'.repeat(400 * 1024);
  const capped = capMessages([msg('giant', 1, { content: giant })]);
  assert.equal(capped.length, 1);
  assert.ok(capped[0]!.content.length < giant.length);
  assert.match(capped[0]!.content, /client-side chat message truncated/);
});

test('capSessionChat bounds large tool-use input fields', () => {
  const giant = 'x'.repeat(100 * 1024);
  const capped = capSessionChat([
    msg('tool', 1, {
      content: '',
      toolUse: {
        tool: 'Write',
        toolUseId: 'tool-1',
        filePath: '/tmp/a.txt',
        input: { file_path: '/tmp/a.txt', content: giant },
      },
    }),
  ]);
  const input = capped[0]!.toolUse!.input as { content: string };
  assert.ok(input.content.length < giant.length);
  assert.match(input.content, /client-side tool input field truncated/);
});

test('capMessages keeps user and assistant rows on a long chat full of system rows', () => {
  const rows: ChatMessage[] = [];
  for (let t = 0; t < 300; t++) {
    rows.push(msg(`u-${t}`, t * 4, { role: 'user' }));
    rows.push(msg(`s-${t}-a`, t * 4 + 1, { role: 'system' }));
    rows.push(msg(`a-${t}`, t * 4 + 2));
    rows.push(msg(`s-${t}-b`, t * 4 + 3, { role: 'system' }));
  }
  const capped = capMessages(rows);
  assert.equal(capped.length, 500);
  const ids = new Set(capped.map((m) => m.id));
  assert.ok(ids.has('u-299') && ids.has('a-299'));
  assert.ok(capped.filter((m) => m.role !== 'system').length >= 200);
});

test('capMessages keeps user and assistant rows when every turn also has a tool card', () => {
  const rows: ChatMessage[] = [];
  for (let t = 0; t < 300; t++) {
    rows.push(msg(`u-${t}`, t * 5, { role: 'user', content: `question ${t}` }));
    rows.push(msg(`s-${t}-a`, t * 5 + 1, { role: 'system' }));
    rows.push(msg(`a-${t}`, t * 5 + 2, { content: `answer ${t}` }));
    rows.push(msg(`s-${t}-b`, t * 5 + 3, { role: 'system' }));
    rows.push(msg(`t-${t}`, t * 5 + 4, {
      toolUse: { tool: 'Bash', input: { command: 'echo hi' }, toolUseId: `tool-${t}` },
    }));
  }
  const capped = capMessages(rows);
  assert.equal(capped.length, 500);
  const ids = new Set(capped.map((m) => m.id));
  assert.ok(ids.has('u-299') && ids.has('a-299'));
  assert.ok(capped.filter((m) => m.role !== 'system').length >= 200);
  const userAndAssistant = capped.filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.toolUse));
  assert.ok(userAndAssistant.length >= 100);
});

test('isStarvedChat flags only long chats without user or assistant rows', () => {
  const sys = (n: number) => Array.from({ length: n }, (_, i) => msg(`s-${i}`, i, { role: 'system' }));
  assert.equal(isStarvedChat(sys(120)), true);
  assert.equal(isStarvedChat(sys(20)), false);
  assert.equal(isStarvedChat([...sys(120), msg('a', 999)]), false);
});

test('a busy snapshot restores its authoritative turn start and falls back for older servers', async () => {
  const { useAppStore } = await import('./appStore.js');
  const id='snapshot-timer-fixture';
  useAppStore.getState().createJob(id,{name:'Fixture',workingDirectory:'/fixture',primaryProvider:'claude',primaryModel:'sonnet'} as any);
  const started=Date.now()-1620000;
  (useAppStore.getState().applyWorkflowSnapshot as any)(id,{},true,[],started);
  assert.equal(useAppStore.getState().jobs[id].turnStartedAt,started);
  (useAppStore.getState().applyWorkflowSnapshot as any)(id,{},false,[],started);
  assert.equal(useAppStore.getState().jobs[id].turnStartedAt,undefined);
  const before=Date.now();useAppStore.getState().applyWorkflowSnapshot(id,{},true,[]);
  assert.ok(useAppStore.getState().jobs[id].turnStartedAt! >= before);
});

test('a Claude helper keeps its own measured context across turns, never a usage sum', async () => {
  const { useAppStore } = await import('./appStore.js');
  const id = 'worker-context-fixture';
  useAppStore.getState().createJob(id, { name: 'Fixture', workingDirectory: '/fixture', primaryProvider: 'claude', primaryModel: 'sonnet' } as any);
  const store = useAppStore.getState();
  const summed = { input: 900_000, output: 100, cacheRead: 100_000, cacheCreate: 200_000 };
  store.spawnWorker(id, 'w1', 'sonnet' as any, 'high' as any, 'Review', 'claude');
  store.completeWorker(id, 'w1', 0.1, 1000, summed, undefined);
  assert.equal(useAppStore.getState().jobs[id].workers.w1.lastPromptTokens, undefined);
  store.completeWorker(id, 'w1', 0.1, 1000, summed, undefined, 120_000);
  assert.equal(useAppStore.getState().jobs[id].workers.w1.lastPromptTokens, 120_000);
  store.completeWorker(id, 'w1', 0.1, 1000, summed, undefined, 140_000);
  assert.equal(useAppStore.getState().jobs[id].workers.w1.lastPromptTokens, 140_000);
  store.completeWorker(id, 'w1', 0.1, 1000, summed, undefined, 0);
  assert.equal(useAppStore.getState().jobs[id].workers.w1.lastPromptTokens, 140_000);
});


test('a complete saved answer supersedes a cached prefix or suffix and keeps a newer live continuation', () => {
  const saved = msg('complete', 10, { content: 'one two three', eventSeq: 10, eventEndSeq: 12 });
  const prefix = msg('cached', 10, { content: 'one two', eventSeq: 10, eventEndSeq: 11 });
  const suffix = msg('suffix', 11, { content: 'two three', eventSeq: 11, eventEndSeq: 12 });
  const live = msg('live', 11, { content: 'two three four', eventSeq: 11, eventEndSeq: 13, isStreaming: true });
  assert.deepEqual(mergeWorkerHistory([prefix, suffix], [saved]), [saved]);
  assert.deepEqual(mergeWorkerHistory([live], [saved]), [{ ...saved, content: 'one two three four', eventEndSeq: 13, isStreaming: true }]);
});

test('a cached reply whose range covers turns it never received does not hide their saved replies', () => {
  // The browser fell behind while turn A was open, was sent no records for
  // the turns between, and appended the live text of turn C to the same row.
  const cached = msg('primary-a', 10, { content: 'A1 C2 C3', eventSeq: 10, eventEndSeq: 43, phase: 'passthrough' });
  const reply = (id: string, content: string, eventSeq: number, eventEndSeq = eventSeq) =>
    msg(id, eventSeq, { content, eventSeq, eventEndSeq, phase: 'passthrough' });
  const b = reply('saved-b', 'B1 B2', 20, 22);
  const c1 = reply('saved-c1', 'C1 ', 40);
  const c2 = reply('saved-c2', 'C2 ', 41, 42);
  // The newest pages load first: the start of the cached row is not covered.
  assert.deepEqual(mergeWorkerHistory([cached], [b, c1, c2]).map(row => [row.eventSeq, row.content]),
    [[10, 'A1 '], [20, 'B1 B2'], [40, 'C1 '], [41, 'C2 '], [43, 'C3']]);
  // With its own turn loaded, only the text newer than the saved rows stays.
  const a = reply('saved-a', 'A1 A2', 10, 11);
  assert.deepEqual(mergeWorkerHistory([cached], [a, b, c1, c2]).map(row => row.content), ['A1 A2', 'B1 B2', 'C1 ', 'C2 ', 'C3']);
  // The saved window can end before the live text does: that text follows the
  // saved rows and keeps streaming, and the part a saved row supplies is left out.
  const open = { ...cached, isStreaming: true };
  const tail = (rows: ReturnType<typeof msg>[]) => mergeWorkerHistory([open], rows).map(row => [row.eventSeq, row.content, row.isStreaming]);
  assert.deepEqual(tail([a, b, c1]), [[10, 'A1 A2', false], [20, 'B1 B2', false], [40, 'C1 ', false], [41, 'C2 C3', true]]);
  // Without its own turn loaded the two runs cannot be told apart: all of it stays with the live end.
  assert.deepEqual(tail([b, c1]), [[20, 'B1 B2', false], [40, 'C1 ', false], [41, 'A1 C2 C3', true]]);
  // A cached first answer that is only a prefix of the saved one is still a copy.
  assert.deepEqual(mergeWorkerHistory([reply('primary-a', 'A1 ', 10)], [a]), [a]);
  // A cached row that holds every saved reply in its range stays one row.
  const whole = { ...cached, content: 'A1 A2B1 B2C1 C2 C3' };
  assert.deepEqual(mergeWorkerHistory([whole], [a, b, c1, c2]), [whole]);
});

test('a message recorded more than once in saved history is one row at its first place', () => {
  const sent = msg('peer-sent-m1', 100, { role: 'peer-sent', content: 'note', eventSeq: 14 });
  const repeat = { ...sent, eventSeq: 31 };
  const again = { ...sent, eventSeq: 58 };
  const reply = msg('reply', 101, { content: 'answer', eventSeq: 20, eventEndSeq: 21 });
  // Pages arrive newest first, and the live copy can predate sequence stamps.
  const pages = mergeWorkerHistory([sent, reply], mergeWorkerHistory([repeat], [again]));
  const merged = mergeWorkerHistory([{ ...sent, eventSeq: undefined }], pages);
  assert.deepEqual(merged.filter(row => row.id === sent.id), [sent]);
  assert.equal(new Set(merged.map(row => row.id)).size, merged.length);
});

test('history pages keep one turn duration and the existing row identity', () => {
  const stamp = msg('legacy-turn', 100, { role: 'system', content: '[TURN · 1.2s]' });
  const saved = { ...stamp, id: 'history-10', eventSeq: 10 };
  const another = { ...saved, id: 'history-15', eventSeq: 15, timestamp: 105 };
  const page = indexWorkerPage({ from: 10, before: 16, rows: [saved, another], turnStarts: [] });
  const indexed = placeWorkerHistoryRows([stamp], [{ ...page, loaded: false }]);
  assert.deepEqual(indexed.messages.map(row => row.id), ['legacy-turn', 'history-15']);
  assert.equal(indexed.positions.get(stamp.id)?.placeholder, false);
  const merged = mergeWorkerHistory([stamp], [saved, another]);
  assert.deepEqual(merged, [{ ...stamp, eventSeq: 10 }, another]);
  const live = { ...stamp, content: '[TURN · 1.2s · 25 tok/s]', eventSeq: 10 };
  assert.deepEqual(mergeWorkerHistory([live], [saved, another]), [live, another]);
});

test('scrolling requests an uncached interior page and leaves manual expansion at the turn limit', () => {
  const prompt = (seq: number) => msg(String(seq), seq, { eventSeq: seq, role: 'user' });
  const page = (from: number, before: number, rows: ChatMessage[]) => ({
    from, before, rows, turnStarts: rows.map(row => ({ seq: row.eventSeq!, at: row.timestamp })),
  });
  const oldest = clipWorkerPage(page(10, 40, [prompt(10), prompt(20), prompt(30)]), 2);
  assert.equal(oldest.done, true);
  const pages = [oldest.page, page(40, 60, [prompt(40), prompt(50)]), page(60, 100, [prompt(60), prompt(80)]),
    page(100, 110, [prompt(100)])];
  const indexes = pages.map((p, index) => ({ ...indexWorkerPage(p), loaded: index >= 2 }));
  const before = placeWorkerHistoryRows([prompt(5), prompt(40), prompt(60), prompt(80), prompt(100)], indexes);
  assert.deepEqual(before.messages.map(row => row.id), ['5', '20', '30', '40', '50', '60', '80', '100']);
  const interior = before.messages.slice(2, 6).map(row => before.positions.get(row.id));
  assert.equal(nextWorkerViewportPage([interior[1], interior[2], interior[3]], new Set()), 60);
  assert.equal(before.messages.find(row => row.id === '50')?.content, '');
  assert.equal(before.positions.get('40')?.placeholder, false);
  const after = placeWorkerHistoryRows([...before.messages.filter(row => row.content), prompt(50)],
    indexes.map(index => index.before === 60 ? { ...index, loaded: true } : index));
  assert.equal(after.messages.find(row => row.id === '50')?.content, '50');
  assert.equal(nextWorkerViewportPage([after.positions.get('50')], new Set()), undefined);
});

test('cluster history reads only the requested newest whole turns', () => {
  const page = {
    from: 1, before: 8, rows: [1, 2, 3, 4, 5, 6, 7].map(seq => msg(String(seq), seq, { eventSeq: seq })),
    turnStarts: [{ seq: 1, at: 10 }, { seq: 3, at: 20 }, { seq: 6, at: 30 }],
  };
  const clipped = clipWorkerPage(page, 1);
  assert.equal(clipped.done, true);
  assert.deepEqual(clipped.page.rows.map(row => row.eventSeq), [6, 7]);
  const partial = clipWorkerPage({ ...page, from: 7, rows: [page.rows[6]], turnStarts: [page.turnStarts[2]] }, 1);
  assert.equal(partial.completed, 0);
  assert.equal(partial.done, false);
});

test('cluster conversations open the latest 20 whole turns from an all-old timeline and keep earlier turns accessible', () => {
  const weekOld = Date.now() - 8 * 86_400_000;
  const prompts = Array.from({ length: 22 }, (_, i) => msg(`ask-${i}`, weekOld + i * 100, {
    role: 'user', eventSeq: i * 4 + 1,
  }));
  const saved = prompts.map(row => ({ seq: row.eventSeq, at: row.timestamp }));
  const unsequenced = msg('old-session-reply', weekOld + 110, { content: 'Old session' });
  const prelude = msg('prelude', weekOld - 11, { role: 'system' });
  const rows = [
    prelude,
    msg('old-prompt', weekOld - 10, { role: 'user', eventSeq: 0 }),
    unsequenced, ...prompts,
    msg('reply', weekOld + 2_200, { eventSeq: 89 }),
    msg('pending', weekOld - 9, { operatorQuestion: { status: 'pending' } as NonNullable<ChatMessage['operatorQuestion']> }),
  ];
  const visible = workerConversationWindow(rows, saved);
  assert.deepEqual(visible.messages.map(row => row.id), ['prelude', ...prompts.slice(2).map(row => row.id), 'reply', 'pending']);
  assert.equal(visible.before, prompts[2].eventSeq);
  assert.equal(visible.earlier?.seq, 0);
  const jumped = workerConversationWindow(rows, saved, undefined, undefined, 'old-session-reply');
  assert(jumped.messages.includes(prompts[1]));
  assert(jumped.messages.includes(unsequenced));
  const later = workerConversationWindow(rows, saved, prompts[0].timestamp, { seq: 5, at: prompts[1].timestamp });
  assert(later.messages.includes(prompts[0]));
  assert(later.messages.includes(prompts[1]));
  assert(later.messages.includes(unsequenced));
});

test('overlapping composer uploads keep their previews and results with the originating draft', async (t) => {
  const { useAppStore } = await import('./appStore.js');
  const { uploadComposerFiles } = await import('../components/composer/useAttachmentUpload.js');
  type UploadResult = import('../utils/uploadAttachment.js').UploadResult;
  const store = useAppStore.getState();
  const origin = 'upload-origin';
  const other = 'upload-other';
  const privateChat = 'upload-incognito';
  const config = { name: 'Fixture', workingDirectory: '/fixture', primaryProvider: 'claude', primaryModel: 'sonnet', primaryEffort: 'low', skipPermissions: false } as const;
  store.createJob(origin, config);
  store.createJob(other, config);
  store.createJob(privateChat, { ...config, kind: 'chat', incognito: true });
  t.after(() => [origin, other, privateChat].forEach(id => store.removeJob(id)));
  const file = (name: string) => new File(['fixture'], name, { type: 'image/png' });
  const calls = new Map<string, (result: UploadResult) => void>();
  const upload = (f: File) => new Promise<UploadResult>(resolve => calls.set(f.name, resolve));
  const ready = (filename: string) => ({ ok: true, fileId: filename, filename, path: '/fixture/' + filename } as const);

  const first = uploadComposerFiles(origin, [file('keep.png'), file('skip.png')], upload, true);
  const second = uploadComposerFiles(origin, [file('remove.png')], upload, true);
  const third = uploadComposerFiles(origin, [file('fail.png')], upload, true);
  const initial = useAppStore.getState().attachmentUploads[origin].pending;
  assert.equal(initial.length, 4);
  assert.ok(initial.every(item => item.previewUrl?.startsWith('blob:')));
  assert.equal(useAppStore.getState().attachments[origin], undefined);
  store.setActiveJob(other);
  assert.equal(useAppStore.getState().attachmentUploads[other], undefined);

  store.finishAttachmentUpload(origin, initial[1]);
  store.finishAttachmentUpload(origin, initial[2]);
  calls.get('remove.png')!(ready('remove.png'));
  await second;
  assert.ok(useAppStore.getState().attachmentUploads[origin].pending.includes(initial[0]));
  assert.equal(useAppStore.getState().attachments[origin], undefined);

  calls.get('keep.png')!(ready('keep.png'));
  calls.get('fail.png')!({ ok: false, error: 'Upload refused' });
  await Promise.all([first, third]);
  assert.equal(calls.has('skip.png'), false);
  assert.deepEqual(useAppStore.getState().attachments[origin]?.map(a => [a.path, a.previewUrl]), [
    ['/fixture/keep.png', initial[0].previewUrl],
  ]);
  assert.deepEqual(useAppStore.getState().attachmentUploads[origin], { pending: [], error: 'Upload refused' });
  for (const item of initial.slice(1)) await assert.rejects(fetch(item.previewUrl!));
  assert.equal(useAppStore.getState().attachments[other], undefined);
  await uploadComposerFiles(privateChat, [file('private.png')], upload, true);
  assert.equal(calls.has('private.png'), false);

  const closing = uploadComposerFiles(origin, [file('closing.png')], upload, true);
  const preview = useAppStore.getState().attachmentUploads[origin].pending[0].previewUrl;
  store.removeJob(origin);
  calls.get('closing.png')!(ready('closing.png'));
  await closing;
  assert.equal(useAppStore.getState().attachmentUploads[origin], undefined);
  assert.equal(useAppStore.getState().attachments[origin], undefined);
  await assert.rejects(fetch(preview!));
});

test('server-discovered tabs wait for their first snapshot and report restore refusals', async (t) => {
  const { useAppStore } = await import('./appStore.js');
  const { workspaceRestoreStatus } = await import('./selectors.js');
  const { handleServerMessage } = await import('../ws/handleServerMessage.js');
  const { applyWorkspace } = await import('../ws/workspaceSync.js');
  const { useStartupStore } = await import('./startupStore.js');
  const id = 'restore-refused-fixture';
  const before = useAppStore.getState();
  const synced = useStartupStore.getState().workspaceSynced;
  t.after(() => {
    useAppStore.setState(before, true);
    useStartupStore.getState().setWorkspaceSynced(synced);
  });
  useAppStore.setState({ jobs: {}, connected: true });
  const store = useAppStore.getState();
  const config = { name: 'Fixture', workingDirectory: '', primaryProvider: 'claude', primaryModel: 'sonnet', primaryEffort: 'low', skipPermissions: false } as const;
  applyWorkspace(null, { workflows: [{ workflowId: id, config }], clusters: [] }, true);
  assert.equal(workspaceRestoreStatus(useAppStore.getState()), 'syncing');

  handleServerMessage({ type: 'error', workflowId: id, code: 'workflow_restore_failed', message: 'Restore refused' },
    { wsRef: { current: null }, scheduleReconnect() {} });
  assert.equal(workspaceRestoreStatus(useAppStore.getState()), 'unavailable');
  assert.equal(useAppStore.getState().jobs[id].snapshotReceived, false);

  store.setConnected(false);
  store.setConnected(true);
  assert.equal(workspaceRestoreStatus(useAppStore.getState()), 'syncing');
  store.setSnapshotState(id, 'ready');
  assert.equal(workspaceRestoreStatus(useAppStore.getState()), 'idle');
});

test('a saved cluster copy from before a replacement does not keep the replaced member as a tab on connect', async (t) => {
  const { useAppStore } = await import('./appStore.js');
  const { applyWorkspace } = await import('../ws/workspaceSync.js');
  const { useStartupStore } = await import('./startupStore.js');
  const before = useAppStore.getState();
  const synced = useStartupStore.getState().workspaceSynced;
  t.after(() => {
    useAppStore.setState(before, true);
    useStartupStore.getState().setWorkspaceSynced(synced);
  });
  const config = { name: 'Fixture', workingDirectory: '', primaryProvider: 'claude', primaryModel: 'sonnet', primaryEffort: 'low', skipPermissions: false } as const;
  useAppStore.setState({ jobs: {}, clusters: {}, connected: true });
  const store = useAppStore.getState();
  for (const id of ['director', 'replaced', 'creating']) store.createJob(id, config, undefined, undefined, true);
  const member = (workflowId: string) => ({ workflowId, displayName: workflowId, status: 'idle' as const });
  // What this browser saved before it went away: the member since replaced.
  store.setClusterState('cluster', { clusterId: 'cluster', cwd: '', members: [member('director'), member('replaced')] } as never);
  applyWorkspace(null, { workflows: [], clusters: [{ clusterId: 'cluster', memberIds: ['director', 'current'] }] }, true);
  assert.deepEqual(Object.keys(useAppStore.getState().jobs), ['director']);

  // A live change still keeps a member this browser lists and the server's
  // snapshot does not yet.
  store.createJob('creating', config, undefined, undefined, true);
  store.setClusterState('cluster', { clusterId: 'cluster', cwd: '', members: [member('director'), member('creating')] } as never);
  applyWorkspace(null, { workflows: [], clusters: [{ clusterId: 'cluster', memberIds: ['director', 'current'] }] }, false);
  assert.ok(useAppStore.getState().jobs.creating);
});

test('automatic cluster history publishes the bounded saved window once and cancels on a member switch', async (t) => {
  const { JSDOM } = await import('jsdom');
  const { act, createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useWorkerChatHistory } = await import('../hooks/useWorkerChatHistory.js');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // Use the test clock for the inter-page yield.
  const timers = new Map<number, boolean>();
  let nextTimer = 0;
  dom.window.setTimeout = (handler, delay) => {
    assert.equal(typeof handler, 'function');
    const id = ++nextTimer;
    timers.set(id, true);
    setTimeout(() => {
      if (timers.delete(id)) (handler as () => void)();
    }, delay);
    return id;
  };
  dom.window.clearTimeout = (id) => { if (id !== undefined) timers.delete(id); };

  const requests: { before: number; signal: AbortSignal; resolve(response: Response): void }[] = [];
  globalThis.fetch = (input, init) => new Promise(resolve => {
    const before = new URL(String(input), 'http://localhost').searchParams.get('beforeSeq');
    requests.push({ before: before === null ? 60 : Number(before), signal: init?.signal as AbortSignal, resolve });
  });
  let view: ReturnType<typeof useWorkerChatHistory> | undefined;
  let scrollPreservations = 0;
  function Harness({ id }: { id: string }) {
    view = useWorkerChatHistory(id, '/fixture', true, true, () => scrollPreservations++);
    return null;
  }
  const root = createRoot(dom.window.document.getElementById('root')!);
  async function deliver(from: number) {
    const request = requests.shift();
    assert.ok(request);
    const { before, resolve } = request;
    const at = Date.now() - 8 * 86_400_000 - before * 60_000;
    await act(async () => resolve(Response.json({
      from, before, rows: [msg('turn-' + from, at, { role: 'user', eventSeq: from })],
      turnStarts: [{ seq: from, at }], newestTurnAt: at,
    })));
    await act(async () => t.mock.timers.tick(0));
  }
  try {
    await act(async () => root.render(createElement(Harness, { id: 'reader' })));
    await deliver(50);
    await deliver(40);
    await deliver(30);
    await deliver(20);
    await deliver(10);
    assert.equal(requests[0]?.before, 10);
    assert.equal(Boolean(view?.positions), false);
    assert.equal(scrollPreservations, 0);
    await deliver(0);
    assert.equal(view?.positions?.length, 6);
    assert.equal(view?.before, 0);
    assert.equal(view?.rows?.length, 2);
    assert.equal(scrollPreservations, 1);

    await act(async () => root.render(createElement(Harness, { id: 'second' })));
    await deliver(50);
    await deliver(40);
    await deliver(30);
    const pending = requests.shift();
    assert.ok(pending);
    const beforeSwitch = scrollPreservations;
    await act(async () => root.render(createElement(Harness, { id: 'third' })));
    assert.equal(pending.signal.aborted, true);
    await act(async () => t.mock.timers.tick(1_000));
    assert.equal(view?.positions, undefined);
    assert.equal(scrollPreservations, beforeSwitch);
  } finally {
    await act(async () => root.unmount());
    t.mock.timers.reset();
    dom.window.close();
    for (const key of [...Object.keys(globals), 'fetch']) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
