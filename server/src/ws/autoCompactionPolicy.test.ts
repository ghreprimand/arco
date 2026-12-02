import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';
import { test, after } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
const fakeHome = mkdtempSync(join(tmpdir(), 'arco-policy-check-'));
installIsolatedTestHome(fakeHome);
const { claimBusy, releaseBusy, revokeBusy, initTurnEngine, maybeAutoCompactPolicy, freshAutoCompactionPercent } = await import('./turnEngine.js');
after(() => rmSync(fakeHome, { recursive:true, force:true }));
import type { WorkflowState, Session } from '../workflows/types.js';
import type { WebSocket } from 'ws';

const fakeSocket = {} as WebSocket;
const fakeSession = {} as Session;
function workflow(): WorkflowState {
  return { busy: false, config: { kind: 'workflow', autoCompaction: { enabled: true, thresholdPercent: 80 } }, primary: { provider: 'codex' }, primarySessionId: 'thread-a' } as unknown as WorkflowState;
}
const reading = { percent: 81, provider: 'codex', sessionId: 'thread-a' };

test('fresh eligible policy attempts once until a confirmed drop or new session', async () => {
  let attempts = 0;
  initTurnEngine({ previewAutoDetect: {} as never, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {}, handleCompactWorkflow: async (_ws, _session, _msg, guard) => { attempts++; assert.ok(await guard!(() => 99)); } });
  const wf = workflow(); const token = claimBusy(wf); releaseBusy(wf, token);
  const run = (r: typeof reading | undefined) => maybeAutoCompactPolicy('fixture', wf, '', wf.config.autoCompaction!, r, token, fakeSocket, fakeSession);
  assert.equal(await run(undefined), false);
  assert.equal(await run({ ...reading, percent: NaN }), false);
  assert.equal(await run({ ...reading, percent: 79 }), false);
  assert.equal(await run(reading), true);
  assert.equal(await run(reading), false);
  assert.equal(attempts, 1);
  assert.equal(await run({ ...reading, percent: 60 }), false);
  assert.equal(await run(reading), true);
  assert.equal(attempts, 2);
});

test('stale or revoked claims and changed sessions cannot start a compact', async () => {
  let attempts = 0;
  initTurnEngine({ previewAutoDetect: {} as never, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {}, handleCompactWorkflow: async () => { attempts++; } });
  const wf = workflow(); const token = claimBusy(wf); releaseBusy(wf, token);
  revokeBusy(wf);
  assert.equal(await maybeAutoCompactPolicy('fixture', wf, '', wf.config.autoCompaction!, reading, token, fakeSocket, fakeSession), true);
  assert.equal(attempts, 0);
});

test('account/session change during preflight refuses mutation and consumes the attempt', async () => {
  let accepted = 0;
  const wf = workflow();
  initTurnEngine({ previewAutoDetect: {} as never, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {}, handleCompactWorkflow: async (_ws, _session, _msg, guard) => {
    wf.primarySessionId = 'thread-b';
    if (await guard!(() => { accepted++; return 1; })) assert.fail('stale session was accepted');
  } });
  const token = claimBusy(wf); releaseBusy(wf, token);
  assert.equal(await maybeAutoCompactPolicy('fixture',wf,'',wf.config.autoCompaction!,reading,token,fakeSocket,fakeSession),true);
  assert.equal(accepted,0);
});

test('an explicit disabled policy or unknown session never calls the compact handler', async () => {
  let attempts = 0;
  initTurnEngine({ previewAutoDetect: {} as never, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {}, handleCompactWorkflow: async () => { attempts++; } });
  const wf = workflow(); const token=claimBusy(wf); releaseBusy(wf,token);
  assert.equal(await maybeAutoCompactPolicy('fixture',wf,'',{enabled:false,thresholdPercent:80},reading,token,fakeSocket,fakeSession),false);
  wf.primarySessionId = undefined;
  assert.equal(await maybeAutoCompactPolicy('fixture',wf,'',{enabled:true,thresholdPercent:80},{...reading,sessionId:undefined},token,fakeSocket,fakeSession),false);
  assert.equal(attempts,0);
});

test('only fresh supported turn measurements can trigger threshold policy', () => {
  assert.equal(freshAutoCompactionPercent('codex','appserver',{lastPromptTokens:800,modelContextWindow:1000}),undefined);
  assert.equal(freshAutoCompactionPercent('codex','appserver',{lastPromptTokens:800,modelContextWindow:2000,freshContextWindow:1000}),80);
  assert.equal(freshAutoCompactionPercent('claude','native',{lastPromptTokens:800,modelContextWindow:1000}),80);
  for (const numerator of [0,-1,NaN,Infinity]) assert.equal(freshAutoCompactionPercent('claude','native',{lastPromptTokens:numerator,modelContextWindow:1000}),undefined);
  for (const window of [0,-1,NaN,Infinity]) assert.equal(freshAutoCompactionPercent('codex','appserver',{lastPromptTokens:800,freshContextWindow:window}),undefined);
  assert.equal(freshAutoCompactionPercent('codex','exec',{lastPromptTokens:800,freshContextWindow:1000}),undefined);
  assert.equal(freshAutoCompactionPercent('claude','native',{error:'cancelled',lastPromptTokens:800,modelContextWindow:1000}),undefined);
});

test('Gemini auto-compacts from fresh retained context once per threshold crossing', async () => {
  let attempts = 0;
  initTurnEngine({ previewAutoDetect: {} as never, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {}, handleCompactWorkflow: async (_ws, _session, _msg, guard, _detail, onSuccess) => {
    assert.ok(await guard!(() => 99));
    attempts++;
    onSuccess?.();
  } });
  const wf = { ...workflow(), primary: { provider: 'antigravity-cli' } } as WorkflowState;
  const token = claimBusy(wf);
  releaseBusy(wf, token);
  const run = (tokens: number) => {
    const percent = freshAutoCompactionPercent('antigravity-cli', '', { lastPromptTokens: tokens, modelContextWindow: 1000 })!;
    return maybeAutoCompactPolicy('fixture', wf, '', wf.config.autoCompaction!, { ...reading, provider: 'antigravity-cli', percent }, token, fakeSocket, fakeSession);
  };
  assert.equal(await run(700), false);
  assert.equal(await run(830), true);
  assert.equal(await run(840), false);
  assert.equal(await run(700), false);
  assert.equal(await run(820), true);
  assert.equal(attempts, 2);
});

test('automatic compaction does not dispatch an isolated Gemini researcher', async () => {
  const { createCluster } = await import('../clusterStore.js');
  const id = 'b85ed748-e108-43fd-bdb8-f35393332fb3';
  const cwd = mkdtempSync(join(fakeHome, 'research-'));
  await createCluster({ cwd, memberWorkflowIds: [id, '16ef5d55-acc5-444e-9a79-40c53d9fd24b'], memberAccessModes: { [id]: 'researcher' } });
  const wf = { ...workflow(), primary: { provider: 'antigravity-cli' } } as WorkflowState;
  const token = claimBusy(wf);
  releaseBusy(wf, token);
  initTurnEngine({
    previewAutoDetect: {} as never, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {},
    handleCompactWorkflow: async () => { assert.fail('automatic compaction must not dispatch a fenced Gemini session'); },
  });
  assert.equal(await maybeAutoCompactPolicy(id, wf, cwd, wf.config.autoCompaction!, { ...reading, provider: 'antigravity-cli' }, token, fakeSocket, fakeSession), false);
});

test('unknown fold readings cannot trigger a history mutation', async () => {
  const { maybeAutoFold } = await import('./turnEngine.js');
  const wf = {busy:false,config:{kind:'workflow',claudeTransport:'native',autoFold:{enabled:true,foldAt:60}},primary:{provider:'claude'},lastContextBudgetPct:NaN} as unknown as WorkflowState;
  let attempted=false;
  assert.equal(await maybeAutoFold('fixture',wf,undefined,()=>{attempted=true;}),false);
  assert.equal(attempted,false);
});


test('new tabs keep auto-handoff disabled unless explicitly enabled', async () => {
  const { applyAutoHandoffDefault, deriveAutoHandoff, applyClaudeNativeCompactDefault } = await import('./turnEngine.js');
  const config = { name: 'fixture', primaryModel: 'fixture', primaryEffort: 'medium' } as import('@arco/shared').WorkflowConfig;
  assert.equal(deriveAutoHandoff(config).enabled, false);
  assert.equal(deriveAutoHandoff(config).afterCompactions, 5);
  applyAutoHandoffDefault(config, { afterCompactions: 7 });
  assert.deepEqual(config.autoHandoff, { enabled: false, afterCompactions: 7, warnAt: 75, autoAt: 90 });
  const explicit = { ...config, autoHandoff: { enabled: true, afterCompactions: 3 } };
  applyAutoHandoffDefault(explicit, { enabled: false });
  assert.equal(explicit.autoHandoff.enabled, true);
  applyClaudeNativeCompactDefault(explicit);
  assert.equal(explicit.claudeNativeCompact, false);
});

test('successful automatic compactions keep re-arming and repeated high readings produce one notice', async () => {
  const { workflows } = await import('../server/state.js');
  const { resetAutoCompactionCycle } = await import('./turnEngine.js');
  const sent: Array<{ type: string; content?: string }> = [];
  const ws = { readyState: 1, send: (payload: string) => sent.push(JSON.parse(payload)) } as unknown as WebSocket;
  const wf = workflow(); wf.observers = new Set([ws]); wf.config.incognito = true;
  workflows.set('fixture', wf);
  let attempts = 0; let success = true;
  initTurnEngine({ previewAutoDetect: {} as never, handleCreateWorkflow: async () => {}, handleHandoffRequest: async () => {}, handleCompactWorkflow: async (_ws, _session, _msg, guard, _detail, onSuccess) => {
    attempts++; assert.ok(await guard!(() => 99)); if (success) onSuccess?.();
  } });
  const run = (percent: number) => { const token = claimBusy(wf); releaseBusy(wf, token); return maybeAutoCompactPolicy('fixture', wf, '', wf.config.autoCompaction!, { ...reading, percent }, token, ws, fakeSession); };
  try {
    const notices = () => sent.filter(m => m.type === 'system_notice' && m.content?.includes('last 3 turns')).length;
    for (let i = 0; i < 3; i++) assert.equal(await run(90), true);
    assert.equal(notices(), 0);
    assert.equal(await run(99), true);
    assert.equal(notices(), 1);
    assert.equal(await run(99), true);
    assert.equal(notices(), 1);
    assert.equal(attempts, 5);
    assert.equal(await run(79), false);
    for (let i = 0; i < 4; i++) assert.equal(await run(90), true);
    assert.equal(notices(), 2);
    success = false;
    assert.equal(await run(90), true);
    assert.equal(await run(90), false);
    assert.equal(attempts, 10);
    resetAutoCompactionCycle(wf);
    assert.equal(await run(90), true);
    assert.equal(attempts, 11);
  } finally { workflows.delete('fixture'); }
});
