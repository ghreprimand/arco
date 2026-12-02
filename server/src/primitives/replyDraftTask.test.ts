import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CompareRequestMessage, ServerMessage } from '@arco/shared';
import type { WebSocket } from 'ws';
import type { WorkerManager } from '../workers/WorkerManager.js';
import type { Session, WorkflowState } from '../workflows/types.js';
import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';
import assert from 'node:assert/strict';
const home = mkdtempSync(join(tmpdir(), 'arco-compare-'));
installIsolatedTestHome(home);
const { buildReplyDraftTask, readOnlyFileTools } = await import('./runCompare.js');
const { workflows } = await import('../server/state.js');
const { handleCompareRequest, handleCompareSynthesize, resolveCompareLegs } = await import('../ws/compareHandlers.js');
after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('the reply-draft task carries the material and the question, and says whether tools exist', () => {
  const off = buildReplyDraftTask('What do I tell it?', 'worker: shall I refactor now?', false);
  assert.match(off, /Draft the reply the operator could send/);
  assert.match(off, /shall I refactor now\?/);
  assert.match(off, /What do I tell it\?/);
  assert.match(off, /You have no tools/);
  assert.match(buildReplyDraftTask('', 'material', true), /read-only tools/);
  assert.match(buildReplyDraftTask('', 'material', true), /none given/);
});
test('file access is read-only: no write, shell or web tools for any provider', () => {
  for (const provider of ['claude', 'ollama', 'llamacpp', 'lmstudio', 'strata', 'deepseek']) {
    const tools = readOnlyFileTools(provider);
    assert.deepEqual(tools, ['Read', 'Grep', 'Glob']);
  }
  assert.deepEqual(readOnlyFileTools('codex'), []);
  assert.deepEqual(readOnlyFileTools('cursor'), []);
});

test('Compare retains account homes in leg order when resolutions finish out of order', async () => {
  let release!: () => void;
  const first = new Promise<void>(resolve => { release = resolve; });
  const pending = resolveCompareLegs([{ provider: 'codex', providerAccountRef: 'first' }, { provider: 'other' }, { provider: 'codex', providerAccountRef: 'second' }], async ref => {
    if (ref === 'first') await first;
    else release();
    return { profile: { id: ref! }, codexHome: `home-${ref}` };
  });
  const result = await pending;
  assert.deepEqual(result.codexHomes, ['home-first', undefined, 'home-second']);
  assert.deepEqual(result.resolvedLegs.map(leg => leg.providerAccountRef), ['first', undefined, 'second']);
  await assert.rejects(resolveCompareLegs([{ provider: 'codex', providerAccountRef: 'missing' }], async () => ({ profile: { id: 'other' }, codexHome: 'home-other' })), /unavailable/);
  const fallbackResolver = async (ref?: string) => ref === 'valid' ? { profile: { id: 'valid' }, codexHome: 'home-valid' } : { profile: { id: 'other' }, codexHome: 'home-other' };
  await assert.rejects(resolveCompareLegs([{ provider: 'codex' }], fallbackResolver, 'missing'), /unavailable/);
  const override = await resolveCompareLegs([{ provider: 'codex', providerAccountRef: 'valid' }], fallbackResolver, 'missing');
  assert.deepEqual(override.codexHomes, ['home-valid']);
  const defaults = await resolveCompareLegs([{ provider: 'codex' }], fallbackResolver);
  assert.deepEqual(defaults.codexHomes, ['home-other']);
  const { TERMINAL_CODEX_ACCOUNT } = await import('@arco/shared');
  const terminal = await resolveCompareLegs([{ provider: 'codex', providerAccountRef: undefined as string | undefined }], async ref => { assert.equal(ref, TERMINAL_CODEX_ACCOUNT); return null; }, TERMINAL_CODEX_ACCOUNT);
  assert.deepEqual(terminal.codexHomes, [undefined]);
  assert.equal(terminal.resolvedLegs[0].providerAccountRef, TERMINAL_CODEX_ACCOUNT);
});


function compareFixture(manager: WorkerManager, selected: string) {
  const id = randomUUID();
  const messages: ServerMessage[] = [];
  const listeners = new Set<(event: ServerMessage) => void>();
  const ws = { readyState: 1, bufferedAmount: 0, send(raw: string) {
    const event = JSON.parse(raw);
    messages.push(event);
    for (const notify of listeners) notify(event);
  } } as WebSocket;
  const config = { workingDirectory: home, claudeTransport: 'native', providerAccountRef: selected } as WorkflowState['config'];
  workflows.set(id, { config, primary: { provider: 'claude' }, manager } as WorkflowState);
  return {
    id, ws, config, messages,
    request: (legs: CompareRequestMessage['legs'], fileAccess = false) => handleCompareRequest(ws, {} as Session, {
      type: 'compare_request', workflowId: id, prompt: 'Draft an answer', purpose: 'reply-draft', legs, blind: true, fileAccess,
    }),
    waitFor<K extends ServerMessage['type']>(type: K): Promise<Extract<ServerMessage, { type: K }>> {
      const existing = messages.find(event => event.type === type);
      if (existing) return Promise.resolve(existing as Extract<ServerMessage, { type: K }>);
      return new Promise(resolve => {
        const notify = (event: ServerMessage) => {
          if (event.type !== type) return;
          listeners.delete(notify);
          resolve(event as Extract<ServerMessage, { type: K }>);
        };
        listeners.add(notify);
      });
    },
    close: () => { manager.killAll?.(); workflows.delete(id); },
  };
}

test('Codex Compare legs use the ordinary login from a tab bound to Claude Native', { timeout: 5_000 }, async () => {
  const calls: Array<Parameters<WorkerManager['spawn']>> = [];
  const manager = {
    async spawn(...args: Parameters<WorkerManager['spawn']>) {
      calls.push(args);
      return { id: args[0].id, text: 'Fixture reply', costUsd: 0, durationMs: 1 };
    },
  } as WorkerManager;
  const fixture = compareFixture(manager, 'native-1234567890abcdef12345678');
  const codexLeg = { provider: 'codex', model: 'gpt-5-codex', effort: 'low' } as const;
  try {
    await fixture.request([codexLeg, codexLeg]);
    assert.equal(fixture.messages.find(event => event.type === 'error'), undefined);
    const started = await fixture.waitFor('compare_started');
    await fixture.waitFor('compare_complete');
    await handleCompareSynthesize(fixture.ws, { type: 'compare_synthesize', workflowId: fixture.id,
      compareId: started.compareId, synthesizerLegIndex: 0 });
    assert.equal(calls.length, 3);
    for (const [spec, , options] of calls) {
      assert.equal(spec.provider, 'codex');
      assert.equal(options?.providerAccountRef, undefined);
      assert.equal(options?.codexHome, undefined);
    }
  } finally {
    fixture.close();
  }
});

test('Native Compare drafts and synthesis use the selected profile with a fresh tool-free request', { timeout: 5_000 }, async t => {
  const { WorkerManager } = await import('../workers/WorkerManager.js');
  const { DEFAULT_CLAUDE_NATIVE_ACCOUNT } = await import('@arco/shared');
  const { saveClaudeNativeProfile } = await import('../settings.js');
  const { saveTokens } = await import('../providers/claude-native/auth.js');
  const settings = await saveClaudeNativeProfile('Second');
  const selected = settings.providerAccounts!.claudeNative![0].id;
  const model = 'claude-sonnet-4-6';
  const grant = { refreshToken: 'fixture-refresh', expiresAt: Date.now() + 3_600_000, obtainedAt: 1, tokenType: 'Bearer', scope: 'fixture' };
  await saveTokens({ ...grant, accessToken: 'fixture-default' });
  await saveTokens({ ...grant, accessToken: 'fixture-selected' }, selected);

  const requests: Array<{ authorization: string | null; body: { messages: unknown[]; tools?: unknown[] } }> = [];
  const fetch = t.mock.method(globalThis, 'fetch', async (raw: string | URL | Request, init?: RequestInit) => {
    const url = new URL(raw instanceof Request ? raw.url : raw);
    assert.equal(url.hostname, 'api.anthropic.com');
    if (url.pathname === '/v1/messages/count_tokens') return Response.json({ input_tokens: 4 });
    assert.equal(url.pathname, '/v1/messages');
    requests.push({ authorization: new Headers(init?.headers).get('Authorization'), body: JSON.parse(String(init?.body)) });
    const usage = { input_tokens: 4, output_tokens: 1 };
    const events = [
      { type: 'message_start', message: { type: 'message', role: 'assistant', id: 'fixture', model, content: [], usage } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Fixture answer' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage },
      { type: 'message_stop' },
    ];
    return new Response(events.map(e => `event: ${e.type}
data: ${JSON.stringify(e)}

`).join(''),
      { headers: { 'Content-Type': 'text/event-stream' } });
  });

  const fixture = compareFixture(new WorkerManager(), selected);
  const claudeLeg = { provider: 'claude', model, effort: 'low', providerAccountRef: selected } as const;
  try {
    await fixture.request([claudeLeg, claudeLeg], true);
    assert.match(fixture.messages.find(event => event.type === 'error')?.message ?? '', /uses text only/);
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(fixture.messages.some(event => event.type === 'compare_started'), false);
    fixture.messages.length = 0;

    await fixture.request([claudeLeg, { ...claudeLeg, providerAccountRef: undefined }]);
    assert.equal(fixture.messages.find(event => event.type === 'error'), undefined);
    const started = await fixture.waitFor('compare_started');
    assert.deepEqual(started.legs.map(leg => leg.providerAccountRef), [selected, selected]);
    assert.equal((await fixture.waitFor('compare_complete')).succeededLegs, 2);

    fixture.config.providerAccountRef = DEFAULT_CLAUDE_NATIVE_ACCOUNT;
    fixture.messages.length = 0;
    await handleCompareSynthesize(fixture.ws, { type: 'compare_synthesize', workflowId: fixture.id,
      compareId: started.compareId, synthesizerLegIndex: 0 });
    const synthesis = await fixture.waitFor('compare_leg_complete');
    assert.equal(synthesis.text, 'Fixture answer');
    assert.deepEqual(requests.map(({ authorization }) => authorization), Array(3).fill('Bearer fixture-selected'));
    for (const { body } of requests) {
      assert.equal(body.messages.length, 1);
      assert.equal(body.tools?.length ?? 0, 0);
    }
  } finally {
    fixture.close();
  }
});
