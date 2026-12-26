import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';

const home = mkdtempSync(join(tmpdir(), 'arco-allmodels-home-'));
installIsolatedTestHome(home);
for (const name of ['OPENROUTER_API_KEY', 'OPENROUTER_BASE_URL', 'ALLMODELS_API_KEY', 'ALLMODELS_BASE_URL', 'ARCO_ALLMODELS_CONTEXT_WINDOW']) delete process.env[name];

const shared = await import('@arco/shared');
const auth = await import('./openrouterAuth.js');
const { resolveOpenRouterBase } = await import('./openrouterBase.js');
const allmodels = await import('./allmodels.js');
const { compactOpenRouterHistory } = await import('./openrouterCompaction.js');
const { OpenAIHttpWorkerProcess } = await import('./lmstudio.js');
const { createProviderProcess } = await import('./index.js');
const { isLocalModelProvider } = await import('./localModelControl.js');
const { supportsManualCompact } = await import('../manualCompactCapability.js');

// Assembled at run time so no key-shaped literal is committed.
const fixtureKey = (body: string) => ['am', 'test', body.repeat(4)].join('-');
const KEY = fixtureKey('fixture1');
const ENV_KEY = fixtureKey('fromenv1');
const OTHER_KEY = fixtureKey('router01');
// A name with no author part: OpenRouter's slug rule would refuse it.
const MODEL = 'plain-model.v2:latest';

// A loopback stand-in for the ALLMODELS API. Each test sets `reply`.
interface Seen { method: string; path: string; headers: IncomingMessage['headers']; body: any }
const seen: Seen[] = [];
let reply: (request: Seen, res: ServerResponse) => void | Promise<void> = (_request, res) => { res.writeHead(404).end(); };
let server: Server;
let upstream = '';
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
      const request = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: text ? JSON.parse(text) : undefined };
      seen.push(request);
      void reply(request, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  upstream = `http://127.0.0.1:${(server.address() as { port: number }).port}/oai`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(home, { recursive: true, force: true });
});

function worker(config: Record<string, unknown>) {
  const instance: any = new OpenAIHttpWorkerProcess('fixture', { cwd: home, model: MODEL, effort: 'none', interactionMode: 'agent', skipPermissions: true, ...config } as any, allmodels.ALLMODELS_CONNECTION);
  const events: Array<{ type: string; value: any }> = [];
  for (const type of ['error', 'result', 'thinking', 'system_notice']) instance.on(type, (value: unknown) => events.push({ type, value }));
  instance.abortController = new AbortController();
  return { instance, events };
}

test('the ALLMODELS key has its own entry, its own environment variable, and is never reported', async () => {
  const file = join(process.env.ARCO_HOME!, 'auth.json');
  mkdirSync(process.env.ARCO_HOME!, { recursive: true });
  writeFileSync(file, JSON.stringify({ claude: { kept: true } }), { mode: 0o600 });
  await auth.saveOpenRouterKey(OTHER_KEY, 1);
  assert.deepEqual(await auth.openRouterKeyStatus('allmodels'), { configured: false, source: 'none' }, 'an OpenRouter key is not an ALLMODELS key');
  process.env.OPENROUTER_API_KEY = ENV_KEY;
  assert.equal((await auth.resolveOpenRouterKey('allmodels')).source, 'none', 'nor is OPENROUTER_API_KEY');
  delete process.env.OPENROUTER_API_KEY;
  process.env.ALLMODELS_API_KEY = ENV_KEY;
  assert.deepEqual(await auth.openRouterKeyStatus('allmodels'), { configured: true, source: 'env' });
  assert.equal(await auth.saveOpenRouterKey('two words', 2, 'allmodels'), false);
  assert.equal(await auth.saveOpenRouterKey(` ${KEY}\n`, 1234, 'allmodels'), true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { claude: { kept: true }, openrouter: { apiKey: OTHER_KEY, updatedAt: 1 }, allmodels: { apiKey: KEY, updatedAt: 1234 } });
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  const status = await auth.openRouterKeyStatus('allmodels');
  assert.deepEqual(status, { configured: true, source: 'stored', updatedAt: 1234 });
  assert.equal(JSON.stringify(status).includes(KEY), false);
  assert.equal((await auth.resolveOpenRouterKey('allmodels')).key, KEY);
  assert.equal((await auth.resolveOpenRouterKey()).key, OTHER_KEY, 'the OpenRouter key is unchanged');
  await auth.clearOpenRouterKey('allmodels');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { claude: { kept: true }, openrouter: { apiKey: OTHER_KEY, updatedAt: 1 } });
  assert.equal((await auth.resolveOpenRouterKey('allmodels')).key, ENV_KEY);
  delete process.env.ALLMODELS_API_KEY;
  await auth.saveOpenRouterKey(KEY, 1234, 'allmodels');
});

test('the ALLMODELS base URL defaults to its own endpoint and must be https or loopback http', async () => {
  assert.deepEqual(await resolveOpenRouterBase('allmodels'), { ok: true, baseUrl: 'https://api.allmodels.io/oai' });
  process.env.OPENROUTER_BASE_URL = 'https://elsewhere.example/v1';
  assert.deepEqual(await resolveOpenRouterBase('allmodels'), { ok: true, baseUrl: 'https://api.allmodels.io/oai' }, 'OPENROUTER_BASE_URL does not move ALLMODELS');
  delete process.env.OPENROUTER_BASE_URL;
  process.env.ALLMODELS_BASE_URL = 'http://example.com/oai';
  const refused = await resolveOpenRouterBase('allmodels');
  assert.equal(refused.ok, false);
  assert.match((refused as { error: string }).error, /^The ALLMODELS base URL must use https:\/\//);
  assert.equal((await allmodels.probeAllModels()).up, false);
  process.env.ALLMODELS_BASE_URL = `${upstream}/`;
  assert.deepEqual(await resolveOpenRouterBase('allmodels'), { ok: true, baseUrl: upstream });
  assert.equal(shared.isHostedApiModelSlug('allmodels', MODEL), true);
  assert.equal(shared.isHostedApiModelSlug('openrouter', MODEL), false);
  assert.equal(shared.isHostedApiModelSlug('allmodels', 'two words'), false);
});

test('a turn sends a plain OpenAI request: bearer key only, the model as typed, and only the options that were set', async () => {
  writeFileSync(join(home, 'note.txt'), 'the note text');
  let round = 0;
  reply = (_request, res) => {
    round++;
    if (round === 1) return sse(res, [
      { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'hm' }], tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'Read', arguments: JSON.stringify({ file_path: join(home, 'note.txt') }) } }] }, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 900, completion_tokens: 10 } },
    ]);
    return sse(res, [
      { choices: [{ delta: { content: 'It says the note text.' }, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 20 } },
    ]);
  };
  seen.length = 0;
  const { instance, events } = worker({
    workflowId: 'wf-allmodels', systemPrompt: 'You are the agent.', appendSystemPrompt: 'USER: earlier question\n\nAGENT: earlier answer',
    openrouterParams: { min_p: 0.05 },
  });
  await instance.run('read note.txt');
  assert.deepEqual(events.filter((e) => e.type === 'error'), []);
  assert.deepEqual(seen.map((s) => s.path), ['/oai/chat/completions', '/oai/chat/completions'], 'no /models request before or during the turn');
  for (const call of seen) {
    assert.equal(call.headers.authorization, `Bearer ${KEY}`);
    assert.equal(call.headers['content-type'], 'application/json');
    assert.equal('http-referer' in call.headers, false);
    assert.equal('x-title' in call.headers, false);
    assert.equal(call.body.model, MODEL);
    assert.equal(call.body.min_p, 0.05);
    for (const absent of ['temperature', 'repetition_penalty', 'frequency_penalty', 'reasoning_effort', 'reasoning', 'session_id', 'usage']) assert.equal(absent in call.body, false, absent);
    assert.deepEqual(call.body.stream_options, { include_usage: true });
    assert.ok(call.body.tools.some((tool: any) => tool.function.name === 'Read'));
    assert.equal(JSON.stringify(call.body).includes('cache_control'), false);
    assert.equal(JSON.stringify(call.body).includes('reasoning_details'), false);
    for (const message of call.body.messages) if (message.role !== 'tool') assert.equal(typeof message.content, 'string');
  }
  const result = events.find((e) => e.type === 'result')!.value;
  assert.equal(result.usage.input_tokens, 1000);
  assert.equal(result.modelContextWindow ?? instance.modelContextWindow, 128000, 'a stand-in window, so the meter and auto-compaction have something to measure against');

  // EFFORT is standard reasoning_effort; Max and Ultra are sent as max.
  assert.deepEqual(allmodels.allModelsRequestOptions({ effort: 'high', openrouterParams: { temperature: 3, disableTools: true, leanContext: true } }), { reasoning_effort: 'high', temperature: 2 });
  assert.deepEqual(['none', 'low', 'medium', 'max', 'ultra'].map((effort) => allmodels.allModelsReasoningEffort(effort as any)), [undefined, 'low', 'medium', 'max', 'max']);
  assert.deepEqual(allmodels.allModelsRequestOptions({ effort: 'none' }), {});
});

test('ALLMODELS turns are hosted, not local, and compact with the same durable summary', async () => {
  assert.equal(isLocalModelProvider('allmodels'), false);
  assert.ok(createProviderProcess('direct', { provider: 'allmodels', cwd: home } as any) instanceof OpenAIHttpWorkerProcess, 'not wrapped in the local queue');
  assert.equal(supportsManualCompact('allmodels'), true);
  assert.deepEqual(shared.resolveProviderAutoCompaction(undefined, undefined, 'allmodels', '', false), { enabled: true, thresholdPercent: 90 });
  const cwd = mkdtempSync(join(tmpdir(), 'arco-allmodels-project-'));
  const workflowId = '11111111-2222-4333-8444-666666666666';
  mkdirSync(join(cwd, '.arco', 'workflows', workflowId), { recursive: true });
  const events = [
    { type: 'user_message_echo', workflowId, content: 'Use tabs, never spaces. Fix parser.ts.', seq: 1 },
    { type: 'primary_text', workflowId, phase: 'passthrough', text: 'Fixed the parser with tabs. '.repeat(40), seq: 2 },
    { type: 'primary_complete', workflowId, seq: 3 },
  ] as any[];
  try {
    seen.length = 0;
    reply = (_request, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: 'TASK: fix parser.ts' } }] })); };
    const result = await compactOpenRouterHistory({ cwd, workflowId, provider: 'allmodels', model: MODEL, events, chat: false, stillOwner: () => true, now: 99 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(seen.map((s) => s.path), ['/oai/chat/completions']);
    assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`);
    assert.equal('http-referer' in seen[0].headers, false);
    assert.equal(seen[0].body.model, MODEL);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('the ALLMODELS settings route saves, tests with GET /models, keeps favorites and never returns the key', async () => {
  const { tryHandleOpenRouterRoutes } = await import('../http/openrouterRoutes.js');
  reply = (request, res) => {
    const good = request.path === '/oai/models' && request.headers.authorization === `Bearer ${KEY}`;
    res.writeHead(good ? 200 : 401, { 'Content-Type': 'application/json' }).end(JSON.stringify(good ? { data: [] } : { error: { message: `no such key ${request.headers.authorization}` } }));
  };
  const api = createServer((req, res) => { void tryHandleOpenRouterRoutes(req, res).then((handled) => { if (!handled) res.writeHead(404).end(); }); });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  const post = async (body: unknown) => {
    const res = await fetch(`${base}/api/allmodels`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    for (const key of [KEY, ENV_KEY, OTHER_KEY]) assert.equal(text.includes(key), false, 'no reply carries a key');
    return { status: res.status, body: JSON.parse(text) };
  };
  try {
    await auth.clearOpenRouterKey('allmodels');
    assert.equal((await (await fetch(`${base}/api/allmodels`)).json()).source, 'none');
    seen.length = 0;
    const bad = await post({ action: 'save-key', apiKey: ENV_KEY });
    assert.equal(bad.body.test.ok, false);
    assert.match(bad.body.test.message, /ALLMODELS rejected the API key[^]*\[redacted\]/, 'an echoed key is scrubbed');
    const saved = await post({ action: 'save-key', apiKey: KEY });
    assert.deepEqual([saved.body.status.configured, saved.body.status.source, saved.body.test.ok], [true, 'stored', true]);
    assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), ['GET /oai/models', 'GET /oai/models'], 'the key check is one GET /models');
    for (const call of seen) assert.equal('http-referer' in call.headers || 'x-title' in call.headers, false);
    assert.equal((await post({ action: 'set-base', baseUrl: 'http://example.com/oai' })).status, 400);
    assert.equal((await post({ action: 'set-models', models: ['two words'] })).status, 400);
    assert.deepEqual((await post({ action: 'set-models', models: [MODEL, 'vendor/other'] })).body.status.pinned, [MODEL, 'vendor/other']);
    seen.length = 0;
    const probe = await allmodels.probeAllModels();
    assert.deepEqual([probe.up, probe.models], [true, [MODEL, 'vendor/other']]);
    assert.equal(seen.length, 0, 'the probe makes no request');
    const settings = readFileSync(join(process.env.ARCO_HOME!, 'settings.json'), 'utf8');
    assert.equal(settings.includes(KEY), false, 'the key is not a setting');
    assert.deepEqual(JSON.parse(settings).allmodels, { models: [MODEL, 'vendor/other'] });
    assert.equal((await (await fetch(`${base}/api/openrouter`)).json()).pinned.length, 0, 'OpenRouter pins are separate');
    assert.equal((await post({ action: 'clear-key' })).body.status.source, 'none');
    assert.equal((await auth.resolveOpenRouterKey()).key, OTHER_KEY);
  } finally { await new Promise((resolve) => api.close(resolve)); }
});

test('the optional ALLMODELS model list feeds the pickers and the context size, and its failure blocks nothing', async () => {
  const { tryHandleOpenRouterRoutes } = await import('../http/openrouterRoutes.js');
  const { clearOpenRouterCatalogCache } = await import('./openrouter.js');
  const { hostedApiClient } = await import('./hostedApi.js');
  const { patchSettings } = await import('../settings.js');
  const api = createServer((req, res) => { void tryHandleOpenRouterRoutes(req, res).then((handled) => { if (!handled) res.writeHead(404).end(); }); });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const list = async (query = '') => {
    const res = await fetch(`http://127.0.0.1:${(api.address() as { port: number }).port}/api/allmodels/models${query}`);
    const text = await res.text();
    assert.equal(text.includes(KEY), false, 'no reply carries the key');
    return { status: res.status, body: JSON.parse(text) };
  };
  let upstreamStatus = 200;
  reply = (_request, res) => {
    res.writeHead(upstreamStatus, { 'Content-Type': 'application/json' }).end(JSON.stringify(upstreamStatus === 200 ? { data: [
      { id: 'plain-model' },
      { id: 'sized', name: 'Sized model', context_length: 32000, supported_parameters: [], architecture: { input_modalities: ['text'] } },
      { id: 'served', max_model_len: 8192 },
      { id: 'two words' }, { id: 'plain-model' }, { name: 'no id' },
    ] } : { error: { message: 'down' } }));
  };
  try {
    await patchSettings({ allmodels: {} } as never);
    await auth.saveOpenRouterKey(KEY, Date.now(), 'allmodels');
    clearOpenRouterCatalogCache();
    seen.length = 0;

    // Nothing is held yet: the probe a turn uses asks for nothing and is up.
    assert.deepEqual([(await allmodels.probeAllModels()).up, (await allmodels.probeAllModels()).models, seen.length], [true, [], 0]);

    const first = await list();
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.models, [
      { id: 'plain-model', name: 'plain-model', vision: true, tools: true, reasoning: true },
      { id: 'sized', name: 'Sized model', numCtx: 32000, vision: false, tools: false, reasoning: false },
      { id: 'served', name: 'served', numCtx: 8192, vision: true, tools: true, reasoning: true },
    ]);
    assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), ['GET /oai/models']);
    assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`);
    assert.equal('http-referer' in seen[0].headers || 'x-title' in seen[0].headers, false, 'no OpenRouter headers');
    await list();
    assert.equal(seen.length, 1, 'the list is kept for five minutes');

    // The pickers get the list; a turn gets only the reported context size.
    const probe = await allmodels.probeAllModels();
    assert.deepEqual([probe.up, probe.pinned, probe.models, probe.labels], [true, false, ['plain-model', 'sized', 'served'], { sized: 'Sized model' }]);
    assert.deepEqual(probe.capabilities?.sized, { tools: true, vision: true, thinking: true, numCtx: 32000 }, 'a listed model is never switched to text-only');
    assert.equal((await allmodels.allModelsModelCapabilities(MODEL)).numCtx, 128_000, 'an unlisted model keeps the default size');
    assert.equal(await hostedApiClient('allmodels').modelLacksTools('sized'), false);
    assert.equal(seen.length, 1, 'neither the probe nor the capabilities ask /models');

    // A failed refresh keeps the last good list beside the error.
    upstreamStatus = 500;
    const failed = await list('?refresh=1');
    assert.deepEqual([failed.status, failed.body.models.length], [200, 3]);
    assert.match(failed.body.error, /ALLMODELS model list unavailable: \/models HTTP 500/);

    // No list at all: the route still answers, and turns can still start.
    for (const status of [404, 500]) {
      upstreamStatus = status;
      clearOpenRouterCatalogCache();
      const none = await list('?refresh=1');
      assert.deepEqual([none.status, none.body.models], [200, []]);
      assert.match(none.body.error, new RegExp(`/models HTTP ${status}`));
      assert.deepEqual([(await allmodels.probeAllModels()).up, (await allmodels.probeAllModels()).models], [true, []]);
    }
    await patchSettings({ allmodels: { models: [MODEL] } } as never);
    assert.deepEqual([(await allmodels.probeAllModels()).pinned, (await allmodels.probeAllModels()).models], [true, [MODEL]], 'favorites are listed without /models');

    // The key check keeps a list it was given, with no second request.
    upstreamStatus = 200;
    clearOpenRouterCatalogCache();
    await patchSettings({ allmodels: {} } as never);
    seen.length = 0;
    assert.equal((await allmodels.testAllModelsKey()).ok, true);
    assert.deepEqual([(await allmodels.probeAllModels()).models.length, seen.length], [3, 1]);
  } finally {
    await auth.clearOpenRouterKey('allmodels');
    clearOpenRouterCatalogCache();
    await new Promise((resolve) => api.close(resolve));
  }
});
