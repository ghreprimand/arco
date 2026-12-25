import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';

const home = mkdtempSync(join(tmpdir(), 'arco-openrouter-home-'));
installIsolatedTestHome(home);
delete process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_BASE_URL;

const shared = await import('@arco/shared');
const auth = await import('./openrouterAuth.js');
const openrouter = await import('./openrouter.js');
const history = await import('./openrouterHistory.js');
const { compactOpenRouterHistory } = await import('./openrouterCompaction.js');
const { OpenAIHttpWorkerProcess } = await import('./lmstudio.js');
const { createProviderProcess } = await import('./index.js');
const { isLocalModelProvider } = await import('./localModelControl.js');
const { scrubSecrets } = await import('../diagnostics/supportBundle.js');
const { supportsManualCompact } = await import('../manualCompactCapability.js');

// Assembled at run time so no key-shaped literal is committed.
const fixtureKey = (body: string) => ['sk', 'or', 'v1', body.repeat(4)].join('-');
const KEY = fixtureKey('fixture0');
const ENV_KEY = fixtureKey('fromenv0');
const REVOKED_KEY = fixtureKey('revoked0');

// A loopback stand-in for the OpenRouter API. Each test sets `reply`.
interface Seen { path: string; headers: IncomingMessage['headers']; body: any }
const seen: Seen[] = [];
let reply: (request: Seen, res: ServerResponse) => void | Promise<void> = (_request, res) => { res.writeHead(404).end(); };
let server: Server;
const sse = (res: ServerResponse, events: unknown[]) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
  res.end('data: [DONE]\n\n');
};
test.before(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString();
      const request = { path: req.url ?? '', headers: req.headers, body: text ? JSON.parse(text) : undefined };
      seen.push(request);
      void reply(request, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${port}/api/v1`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(home, { recursive: true, force: true });
});

const MODELS = { data: [
  { id: 'vendor/agent', name: 'Agent', context_length: 200000, architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools', 'reasoning'] },
  { id: 'vendor/writer', name: 'Writer', context_length: 32000, architecture: { input_modalities: ['text'] }, supported_parameters: ['temperature', 'include_reasoning'] },
  { id: 'vendor/plain', context_length: 'big', supported_parameters: ['tools'] },
] };
const serveModels = (request: Seen, res: ServerResponse): boolean => {
  if (!request.path.endsWith('/models')) return false;
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(MODELS));
  return true;
};

test('the key is stored owner-only beside other sign-ins and is never reported', async () => {
  const file = join(process.env.ARCO_HOME!, 'auth.json');
  mkdirSync(process.env.ARCO_HOME!, { recursive: true });
  writeFileSync(file, JSON.stringify({ claude: { kept: true } }), { mode: 0o600 });
  assert.deepEqual(await auth.openRouterKeyStatus(), { configured: false, source: 'none' });
  process.env.OPENROUTER_API_KEY = ENV_KEY;
  assert.deepEqual(await auth.openRouterKeyStatus(), { configured: true, source: 'env' });
  assert.equal(await auth.saveOpenRouterKey('two words'), false);
  assert.equal(await auth.saveOpenRouterKey(` ${KEY}\n`, 1234), true);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved, { claude: { kept: true }, openrouter: { apiKey: KEY, updatedAt: 1234 } });
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  const status = await auth.openRouterKeyStatus();
  assert.deepEqual(status, { configured: true, source: 'stored', updatedAt: 1234 });
  assert.equal(JSON.stringify(status).includes(KEY), false);
  assert.equal((await auth.resolveOpenRouterKey()).key, KEY);
  assert.equal(auth.redactOpenRouterKey(`upstream echoed ${KEY}`, KEY), 'upstream echoed [redacted]');
  assert.equal(scrubSecrets(`Authorization: Bearer ${KEY}`).includes('fixture0fixture0'), false);
  await auth.clearOpenRouterKey();
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { claude: { kept: true } });
  assert.equal((await auth.resolveOpenRouterKey()).source, 'env');
  delete process.env.OPENROUTER_API_KEY;
  await auth.saveOpenRouterKey(KEY);
});

test('the base URL must be https or loopback http', () => {
  const ok = (raw: string) => shared.validateOpenRouterBaseUrl(raw);
  assert.deepEqual(ok('https://openrouter.ai/api/v1/'), { ok: true, baseUrl: 'https://openrouter.ai/api/v1' });
  for (const allowed of ['http://127.0.0.1:8080/v1', 'http://localhost:1/v1', 'http://[::1]:9/v1']) assert.equal(ok(allowed).ok, true, allowed);
  for (const refused of ['http://openrouter.ai/api/v1', 'http://192.168.1.10:8080/v1', 'http://127.0.0.1.example.com/v1', 'ftp://127.0.0.1/v1', ['https://user:pass', 'example.com/v1'].join('@'), 'https://example.com/v1?key=1', 'not a url', '']) {
    assert.equal(ok(refused).ok, false, refused);
  }
});

test('request options are clamped, and unset or unsupported ones are left out', () => {
  assert.deepEqual(shared.sanitizeOpenRouterParams({ temperature: 9, min_p: '0.2', repetition_penalty: -1, frequency_penalty: -5, dry_multiplier: 1, disableTools: 'yes' }),
    { temperature: 2, min_p: 0.2, repetition_penalty: 0, frequency_penalty: -2 });
  assert.equal(shared.sanitizeOpenRouterParams({ temperature: '', min_p: 'abc', disableTools: false }), undefined);
  assert.deepEqual(openrouter.openRouterRequestOptions({ effort: 'high', openrouterParams: { temperature: 0.7, disableTools: true } } as any, { tools: true, vision: false, thinking: true }),
    { usage: { include: true }, reasoning: { effort: 'high' }, temperature: 0.7 });
  assert.deepEqual(openrouter.openRouterRequestOptions({ effort: 'none' } as any, { tools: true, vision: false, thinking: true }), { usage: { include: true } });
  assert.deepEqual(openrouter.openRouterRequestOptions({ effort: 'high' } as any, { tools: true, vision: false, thinking: false }), { usage: { include: true } });
  assert.deepEqual(openrouter.openRouterReasoning('max', true), { effort: 'xhigh' });
  // One routing key per tab; Lean context is Arco's own switch and is not sent.
  assert.deepEqual(openrouter.openRouterRequestOptions({ effort: 'none', workflowId: 'tab-1', openrouterParams: { leanContext: true } } as any, undefined), { usage: { include: true }, session_id: 'arco-tab-1' });
  assert.deepEqual(shared.sanitizeOpenRouterParams({ leanContext: true, disableTools: false }), { leanContext: true });
});

test('the catalog reads context, vision, tool and reasoning support', async () => {
  reply = (request, res) => { serveModels(request, res); };
  openrouter.clearOpenRouterCatalogCache();
  seen.length = 0;
  const catalog = await openrouter.fetchOpenRouterCatalog();
  assert.deepEqual(catalog.models, [
    { id: 'vendor/agent', name: 'Agent', numCtx: 200000, vision: true, tools: true, reasoning: true },
    { id: 'vendor/writer', name: 'Writer', numCtx: 32000, vision: false, tools: false, reasoning: true },
    { id: 'vendor/plain', name: 'vendor/plain', vision: false, tools: true, reasoning: false },
  ]);
  await openrouter.fetchOpenRouterCatalog();
  assert.equal(seen.length, 1, 'a second read inside five minutes uses the cached list');
  assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`);
});

test('cache breakpoints mark the system prompt and the last stable message without changing history', () => {
  const messages = [
    { role: 'system', content: 'rules' },
    { role: 'user', content: 'first' }, { role: 'assistant', content: 'answer' },
    { role: 'user', content: 'now' },
  ];
  const before = JSON.stringify(messages);
  const first = openrouter.withOpenRouterCacheBreakpoints(messages, 3, 0);
  const marked = (list: any[]) => list.map((m, i) => Array.isArray(m.content) && m.content.some((p: any) => p.cache_control) ? i : -1).filter((i) => i >= 0);
  assert.deepEqual(marked(first), [0, 2]);
  assert.deepEqual(first[2].content, [{ type: 'text', text: 'answer', cache_control: { type: 'ephemeral' } }]);
  assert.equal(JSON.stringify(messages), before);
  const round = [...messages, { role: 'assistant', content: '', tool_calls: [{}] }, { role: 'tool', content: 'file text' }];
  assert.deepEqual(marked(openrouter.withOpenRouterCacheBreakpoints(round, 3, 4)), [0, 3, 5]);
});

function worker(config: Record<string, unknown>) {
  const instance: any = new OpenAIHttpWorkerProcess('fixture', { cwd: home, model: 'vendor/agent', effort: 'medium', interactionMode: 'agent', skipPermissions: true, ...config } as any, openrouter.OPENROUTER_CONNECTION);
  const events: Array<{ type: string; value: any }> = [];
  for (const type of ['error', 'result', 'thinking', 'system_notice']) instance.on(type, (value: unknown) => events.push({ type, value }));
  instance.abortController = new AbortController();
  return { instance, events };
}

test('a turn sends the key and attribution, keeps the prefix byte-stable over a tool round, and reads reasoning, cached tokens and cost', async () => {
  writeFileSync(join(home, 'note.txt'), 'the note text');
  openrouter.clearOpenRouterCatalogCache();
  let round = 0;
  reply = (request, res) => {
    if (serveModels(request, res)) return;
    round++;
    if (round === 1) return sse(res, [
      { choices: [{ delta: { reasoning: 'thinking it over', reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'thinking ', signature: 'sig' }] } }] },
      { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'it over' }], tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'Read', arguments: JSON.stringify({ file_path: join(home, 'note.txt') }) } }] }, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 900, completion_tokens: 10, cost: 0.002, prompt_tokens_details: { cached_tokens: 0 } } },
    ]);
    return sse(res, [
      { choices: [{ delta: { content: 'It says the note text.' }, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 20, cost: 0.001, prompt_tokens_details: { cached_tokens: 880 } } },
    ]);
  };
  seen.length = 0;
  const { instance, events } = worker({
    systemPrompt: 'You are the agent.', appendSystemPrompt: 'USER: earlier question\n\nAGENT: earlier answer',
    openrouterParams: { temperature: 0.4 },
  });
  await instance.run('read note.txt');
  const errors = events.filter((e) => e.type === 'error');
  assert.deepEqual(errors, []);
  const calls = seen.filter((s) => s.path.endsWith('/chat/completions'));
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.headers.authorization, `Bearer ${KEY}`);
    assert.equal(call.headers['http-referer'], 'https://github.com/ghreprimand/arco');
    assert.equal(call.headers['x-title'], 'Arco');
    assert.equal(call.body.temperature, 0.4);
    assert.deepEqual(call.body.reasoning, { effort: 'medium' });
    assert.ok(call.body.tools.some((tool: any) => tool.function.name === 'Read'));
    assert.equal('min_p' in call.body, false);
  }
  // Append-only: with the cache markers removed, the first request is a
  // byte-for-byte prefix of the second.
  const plain = (messages: any[]) => messages.map((m) => Array.isArray(m.content) && m.content.length === 1 && m.content[0].type === 'text' ? { ...m, content: m.content[0].text } : m);
  const [first, second] = calls.map((call) => plain(call.body.messages));
  assert.equal(JSON.stringify(second.slice(0, first.length)), JSON.stringify(first));
  assert.equal(first[0].role, 'system');
  assert.equal(first.length, 4);
  const marks = (messages: any[]) => messages.map((m, i) => Array.isArray(m.content) && m.content.some((p: any) => p.cache_control?.type === 'ephemeral') ? i : -1).filter((i) => i >= 0);
  assert.deepEqual(marks(calls[0].body.messages), [0, 2], 'system prompt and last prior-history message');
  assert.deepEqual(marks(calls[1].body.messages), [0, 3, 5], 'system prompt, last message already sent, newest tool result');
  // The tool round returns the reasoning it was given, merged and unchanged.
  assert.deepEqual(second[4].reasoning_details, [{ type: 'reasoning.text', index: 0, text: 'thinking it over', signature: 'sig' }]);
  assert.match(second[5].content, /the note text/);
  assert.ok(events.some((e) => e.type === 'thinking'));
  const result = events.find((e) => e.type === 'result')!.value;
  assert.equal(result.usage.input_tokens, 1000);
  assert.equal(result.usage.cache_read_input_tokens, 880);
  assert.ok(Math.abs(result.costUsd - 0.003) < 1e-9);
  assert.equal(result.modelContextWindow ?? instance.modelContextWindow, 200000);
});

test('text-only mode offers no tools and refuses a tool call', async () => {
  reply = (request, res) => {
    if (serveModels(request, res)) return;
    sse(res, [{ choices: [{ delta: { content: 'Prose only.', tool_calls: [{ index: 0, id: 'c', type: 'function', function: { name: 'Bash', arguments: '{"command":"id"}' } }] }, finish_reason: 'tool_calls' }] }]);
  };
  seen.length = 0;
  const { instance, events } = worker({ model: 'vendor/agent', workflowId: 'wf-member', clusterId: 'cluster-1', clusterTaskBoardAttached: true, openrouterParams: { disableTools: true } });
  await instance.run('write a line');
  const calls = seen.filter((s) => s.path.endsWith('/chat/completions'));
  assert.equal(calls.length, 1, 'the refused call starts no tool round');
  assert.equal('tools' in calls[0].body, false);
  assert.ok(events.some((e) => e.type === 'system_notice' && /refused Bash/.test(String(e.value))));
  assert.equal(events.some((e) => /does not support tool use/.test(String(e.value))), false, 'the chosen switch adds no notice');
  assert.ok(events.some((e) => e.type === 'result'));
});

test('a model the catalog lists without tool support is sent no tools and says so once', async () => {
  openrouter.clearOpenRouterCatalogCache();
  reply = (request, res) => {
    if (serveModels(request, res)) return;
    sse(res, [{ choices: [{ delta: { content: 'Prose only.' }, finish_reason: 'stop' }] }]);
  };
  seen.length = 0;
  const { instance, events } = worker({ model: 'vendor/writer', workflowId: 'wf-member', clusterId: 'cluster-1', clusterTaskBoardAttached: true });
  await instance.run('write a line');
  const calls = seen.filter((s) => s.path.endsWith('/chat/completions'));
  assert.equal(calls.length, 1);
  assert.equal('tools' in calls[0].body, false);
  assert.equal(events.filter((e) => e.type === 'system_notice' && /does not support tool use/.test(String(e.value))).length, 1);
  assert.ok(events.some((e) => e.type === 'result'));
  assert.equal(await openrouter.openRouterModelLacksTools('vendor/writer'), true);
  assert.equal(await openrouter.openRouterModelLacksTools('vendor/unknown'), false);
});

test('a rejected key gives an actionable error that never contains the key', async () => {
  reply = (request, res) => {
    if (serveModels(request, res)) return;
    res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: `No auth for ${request.headers.authorization}` } }));
  };
  const { instance, events } = worker({});
  await instance.run('hello');
  const error = String(events.find((e) => e.type === 'error')?.value);
  assert.match(error, /rejected the API key \(HTTP 401\).*Settings > Providers & models > OpenRouter/);
  assert.equal(error.includes(KEY), false);
  assert.equal((await openrouter.testOpenRouterKey()).ok, false);
});

test('OpenRouter turns run side by side and are not local models', async () => {
  assert.equal(isLocalModelProvider('openrouter'), false);
  assert.ok(createProviderProcess('direct', { provider: 'openrouter', cwd: home } as any) instanceof OpenAIHttpWorkerProcess, 'not wrapped in the local queue');
  let open = 0, peak = 0;
  const waiting: Array<() => void> = [];
  reply = (request, res) => {
    if (serveModels(request, res)) return;
    open++; peak = Math.max(peak, open);
    waiting.push(() => { open--; sse(res, [{ choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] }]); });
    if (waiting.length === 2) for (const finish of waiting.splice(0)) finish();
  };
  const a = worker({}), b = worker({});
  await Promise.all([a.instance.run('one'), b.instance.run('two')]);
  assert.equal(peak, 2, 'the second request was sent while the first was still open');
  assert.deepEqual([...a.events, ...b.events].filter((e) => e.type === 'error'), []);
});

test('a compaction saves a durable summary and later turns replay summary plus the turns after it', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'arco-openrouter-project-'));
  const workflowId = '11111111-2222-4333-8444-555555555555';
  mkdirSync(join(cwd, '.arco', 'workflows', workflowId), { recursive: true });
  const turn = (seq: number, question: string, answer: string) => [
    { type: 'user_message_echo', workflowId, content: question, seq },
    { type: 'primary_text', workflowId, phase: 'passthrough', text: answer, seq: seq + 1 },
    { type: 'primary_complete', workflowId, seq: seq + 2 },
  ] as any[];
  const events = [...turn(1, 'Use tabs, never spaces. Fix parser.ts.', 'Fixed the parser with tabs. '.repeat(40)), ...turn(4, 'Now add a test.', 'Added parser.test.ts. '.repeat(40))];
  assert.equal(supportsManualCompact('openrouter'), true);
  assert.deepEqual(shared.resolveProviderAutoCompaction(undefined, undefined, 'openrouter', '', false), { enabled: true, thresholdPercent: 90 });
  try {
    openrouter.clearOpenRouterCatalogCache();
    seen.length = 0;
    reply = (request, res) => {
      if (serveModels(request, res)) return;
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: 'TASK: fix parser.ts\nCORRECTIONS AND CONSTRAINTS: tabs, never spaces' } }] }));
    };
    const result = await compactOpenRouterHistory({ cwd, workflowId, model: 'vendor/agent', events, chat: false, stillOwner: () => true, now: 99 });
    assert.equal(result.ok, true, JSON.stringify(result));
    const request = seen.find((s) => s.path.endsWith('/chat/completions'))!;
    assert.equal('tools' in request.body, false, 'the summary request offers no tools');
    assert.equal(request.body.stream, false);
    assert.match(JSON.stringify(request.body.messages), /Use tabs, never spaces/);
    const file = join(cwd, '.arco', 'workflows', workflowId, 'openrouter-compact-boundary.json');
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    const boundary = history.readOpenRouterBoundary(cwd, workflowId)!;
    assert.equal(boundary.throughSeq, 6);
    assert.equal(boundary.foldedTurns, 2);

    const later = [...events, ...turn(7, 'Run it.', 'It passes.')];
    const projected = history.projectOpenRouterHistory(later, boundary);
    assert.deepEqual(projected.events.map((e: any) => e.seq), [7, 8, 9]);
    assert.equal(projected.boundary?.summary, boundary.summary);
    assert.deepEqual(history.compactSummaryMessages(boundary.summary), history.compactSummaryMessages(boundary.summary), 'the summary messages are the same bytes on every turn');
    assert.equal(later.length, 9, 'the saved transcript is untouched');

    // A stale request cannot replace the newer summary, and a revoked one is not saved.
    assert.equal(await history.saveOpenRouterBoundary(cwd, { ...boundary, throughSeq: 3, foldedTurns: 1 }, () => true), false);
    assert.equal(await history.saveOpenRouterBoundary(cwd, { ...boundary, throughSeq: 9, foldedTurns: 3 }, () => false), false);
    // A handoff starts a new conversation: the old summary no longer applies.
    const handedOff = [...later, { type: 'handoff_complete', workflowId, seq: 10 } as any, ...turn(11, 'fresh', 'ok')];
    assert.equal(history.projectOpenRouterHistory(handedOff, boundary).boundary, undefined);
    assert.equal((await compactOpenRouterHistory({ cwd, workflowId, model: 'vendor/agent', events, chat: false, stillOwner: () => true })).ok, false, 'nothing new to fold');
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('the next turn sends the saved summary in place of the folded history', async () => {
  reply = (request, res) => { if (!serveModels(request, res)) sse(res, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }]); };
  seen.length = 0;
  const { instance } = worker({ systemPrompt: 'You are the agent.', openrouterCompactSummary: 'TASK: fix parser.ts', appendSystemPrompt: 'USER: Run it.\n\nAGENT: It passes.' });
  await instance.run('next');
  const messages = seen.find((s) => s.path.endsWith('/chat/completions'))!.body.messages;
  assert.deepEqual(messages.map((m: any) => m.role), ['system', 'user', 'assistant', 'user', 'assistant', 'user']);
  assert.match(JSON.stringify(messages[1].content), /\[Arco conversation summary\][^]*TASK: fix parser\.ts/);
});

test('the settings routes save, test, pin and clear without ever returning the key', async () => {
  const { tryHandleOpenRouterRoutes } = await import('../http/openrouterRoutes.js');
  reply = (request, res) => {
    if (serveModels(request, res)) return;
    if (request.path.endsWith('/key')) {
      const good = request.headers.authorization === `Bearer ${KEY}`;
      res.writeHead(good ? 200 : 401, { 'Content-Type': 'application/json' }).end(JSON.stringify(good ? { data: { label: 'fixture key' } } : { error: { message: 'User not found.' } }));
      return;
    }
    res.writeHead(404).end();
  };
  const api = createServer((req, res) => { void tryHandleOpenRouterRoutes(req, res).then((handled) => { if (!handled) res.writeHead(404).end(); }); });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  const post = async (body: unknown) => {
    const res = await fetch(`${base}/api/openrouter`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    assert.equal(text.includes(KEY), false, 'no reply carries the key');
    return { status: res.status, body: JSON.parse(text) };
  };
  try {
    await auth.clearOpenRouterKey();
    assert.equal((await (await fetch(`${base}/api/openrouter`)).json()).source, 'none');
    assert.equal((await post({ action: 'save-key', apiKey: 'has spaces' })).status, 400);
    const bad = await post({ action: 'save-key', apiKey: REVOKED_KEY });
    assert.equal(bad.body.test.ok, false);
    assert.match(bad.body.test.message, /rejected the API key/);
    const saved = await post({ action: 'save-key', apiKey: KEY });
    assert.deepEqual([saved.body.status.configured, saved.body.status.source, saved.body.test.ok], [true, 'stored', true]);
    assert.equal((await post({ action: 'set-base', baseUrl: 'http://example.com/v1' })).status, 400);
    assert.equal((await post({ action: 'set-models', models: ['not a slug'] })).status, 400);
    assert.deepEqual((await post({ action: 'set-models', models: ['vendor/writer', 'custom/model:free'] })).body.status.pinned, ['vendor/writer', 'custom/model:free']);
    const probe = await openrouter.probeOpenRouter();
    assert.deepEqual([probe.models, probe.pinned], [['vendor/writer', 'custom/model:free'], true]);
    assert.equal(readFileSync(join(process.env.ARCO_HOME!, 'settings.json'), 'utf8').includes(KEY), false, 'the key is not a setting');
    assert.equal((await (await fetch(`${base}/api/openrouter/models`)).json()).models.length, 3);
    assert.equal((await post({ action: 'clear-key' })).body.status.source, 'none');
  } finally { await new Promise((resolve) => api.close(resolve)); await auth.saveOpenRouterKey(KEY); }
});
