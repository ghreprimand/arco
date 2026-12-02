import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';
const root=mkdtempSync(join(tmpdir(),'arco-config-save-'));installIsolatedTestHome(root);
const {workflows}=await import('../server/state.js');
const {handleUpdatePrimaryConfig}=await import('./updatePrimaryConfig.js');
const {settleProjectWrites}=await import('../testSupport/projectWrites.js');
const {trackRecallFixture}=await import('../testSupport/recallFixture.test-support.js');
const closeRecall=trackRecallFixture();
after(async () => {
  await settleProjectWrites();
  await closeRecall();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
function fixture(cwd?:string) {
  const sent:any[]=[];const ws={readyState:1,send:(payload:string)=>sent.push(JSON.parse(payload))} as any;
  const wf={config:{name:'fixture',workingDirectory:cwd},primary:{provider:'claude',model:'sonnet',effort:'low'},observers:new Set([ws]),bootMaterialized:true} as any;
  const id=crypto.randomUUID();workflows.set(id,wf);
  return {id,wf,sent,update:(patch:any)=>handleUpdatePrimaryConfig(ws,{} as any,{type:'update_primary_config',workflowId:id,...patch}),close:()=>workflows.delete(id)};
}
test('B124 validates the proposed north star before changing any settings',async()=>{
  const f=fixture();try {
    await f.update({goal:'new direction',goalRun:{enabled:true,total:3}});
    assert.equal(f.wf.config.goal,'new direction');assert.equal(f.wf.config.goalRun?.enabled,true);
    const before=structuredClone(f.wf.config);f.sent.length=0;
    await f.update({goal:'',goalRun:{enabled:true,total:3},model:'opus'});
    assert.ok(f.sent.some(m=>m.type==='error'));assert.deepEqual(f.wf.config,before);assert.equal(f.wf.primary.model,'sonnet');
  } finally {f.close();}
});
test('B125 unavailable metadata produces an explicit temporary-setting outcome',async()=>{
  for(const patch of [{model:'opus'},{goal:'new goal'},{codexTransport:'cli'}]) {
    const f=fixture(join(root,crypto.randomUUID()));try {
      await f.update(patch);
      assert.ok(f.sent.some(m=>m.type==='error'&&/not saved|could not (?:be )?save/i.test(m.message)));
      assert.ok(f.sent.some(m=>m.type==='system_notice'&&/temporary/i.test(m.content)));
      assert.equal(f.sent.some(m=>m.type==='goal_set'),false);
    } finally {f.close();}
  }
});

test('Claude rejects malformed effort updates before changing live or saved settings',async()=>{
  const f=fixture();try {
    const config=structuredClone(f.wf.config), primary=structuredClone(f.wf.primary);
    for(const effort of ['invalid','ultra','none',23,null]) {
      f.sent.length=0;
      await f.update({effort,model:'opus',goal:'different goal',autoCompaction:{enabled:true,thresholdPercent:80}});
      assert.deepEqual(f.wf.primary,primary);assert.deepEqual(f.wf.config,config);
      assert.equal(f.sent.length,1);assert.equal(f.sent[0].type,'error');
      assert.match(f.sent[0].message,/Claude effort must be.*no settings were changed/);
    }
    await f.update({effort:'max'});assert.equal(f.wf.primary.effort,'max');assert.equal(f.wf.config.primaryEffort,'max');
    f.wf.primary.provider='codex';await f.update({effort:'ultra'});assert.equal(f.wf.primary.effort,'ultra');
  } finally {f.close();}
});


test('invalid saved effort is repaired on recovery and rejected on a later update', async () => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { readMeta, workflowConfigFromMeta } = await import('../workflowMeta.js');
  const { derivePrimaryConfig } = await import('./turnEngine.js');
  const id = crypto.randomUUID(), cwd = join(root, 'invalid-effort');
  const dir = join(cwd, '.arco', 'workflows', id); await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'meta.json'), JSON.stringify({ workflowId: id, name: 'fixture', cwd, primaryProvider: 'claude', primaryModel: 'sonnet', primaryEffort: 'normal', cliSessions: [] }));
  const saved = await readMeta(cwd, id); assert.ok(saved);
  const config = workflowConfigFromMeta(saved, cwd);
  assert.equal(config.primaryEffort, 'medium');
  assert.equal(derivePrimaryConfig(config).effort, 'medium');
  const stale = { ...config, primaryEffort: 'normal' } as any;
  assert.equal(derivePrimaryConfig(stale).effort, 'medium');
  assert.equal(stale.primaryEffort, 'medium');
  const restricted = { ...config, primaryModel: 'haiku', primaryEffort: 'max' } as any;
  assert.equal(derivePrimaryConfig(restricted).effort, 'high');
  const f = fixture();
  try {
    await f.update({ effort: 'normal' });
    assert.equal(f.wf.primary.effort, 'low');
    assert.ok(f.sent.some((m) => m.type === 'error'));
    f.sent.length = 0;
    await f.update({ model: 'haiku', effort: 'max' });
    assert.equal(f.wf.primary.model, 'sonnet');
    assert.ok(f.sent.some((m) => m.type === 'error'));
  } finally { f.close(); }
});

test('a combined Native config save validates the selected account before exposing or persisting it', async (t) => {
  const { getCatalog } = await import('../providers/claude-native/catalog.js');
  const { saveTokens } = await import('../providers/claude-native/auth.js');
  const { DEFAULT_CLAUDE_NATIVE_ACCOUNT } = await import('@arco/shared');
  const { saveClaudeNativeProfile } = await import('../settings.js');
  const { readMeta, writeMeta, workflowConfigFromMeta } = await import('../workflowMeta.js');
  const { derivePrimaryConfig } = await import('./turnEngine.js');
  const settings = await saveClaudeNativeProfile('Second');
  const second = settings.providerAccounts!.claudeNative![0].id;
  const model = 'claude-sonnet-fixture';
  const tokens = { refreshToken: 'fixture-refresh', expiresAt: Date.now() + 3_600_000, obtainedAt: 1, tokenType: 'Bearer', scope: 'fixture' };
  await saveTokens({ ...tokens, accessToken: 'fixture-default' });
  await saveTokens({ ...tokens, accessToken: 'fixture-second' }, second);
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const authorization = new Headers(options.headers).get('Authorization');
    assert.ok(authorization === 'Bearer fixture-default' || authorization === 'Bearer fixture-second');
    const effort = authorization === 'Bearer fixture-default' ? 'max' : 'low';
    return Response.json({ data: [{ id: model, display_name: 'Sonnet fixture', created_at: '2026-01-01',
      capabilities: { effort: { [effort]: { supported: true } } } }] });
  });
  assert.equal((await getCatalog(true)).fresh, true);
  assert.equal((await getCatalog(true, second)).fresh, true);

  const cwd = join(root, 'native-account-save');
  const f = fixture(cwd);
  try {
    Object.assign(f.wf.config, { providerAccountRef: DEFAULT_CLAUDE_NATIVE_ACCOUNT, claudeTransport: 'native' });
    f.wf.primary.effort = 'max';
    f.wf.queue = { steering: [], followUp: [] };
    await writeMeta(cwd, { workflowId: f.id, name: 'fixture', cwd, createdAt: 1, lastActiveAt: 1, primaryProvider: 'claude', primaryModel: 'sonnet',
      primaryEffort: 'max', claudeTransport: 'native', providerAccountRef: DEFAULT_CLAUDE_NATIVE_ACCOUNT, cliSessions: [] } as never);

    const before = await readMeta(cwd, f.id);
    const patch = { providerAccountRef: second, model, autoCompaction: { enabled: true, thresholdPercent: 80 } };
    await f.update({ ...patch, effort: 'max' });
    assert.match(f.sent.find(message => message.type === 'error')?.message ?? '', /Claude effort must be low/);
    assert.equal(f.wf.config.providerAccountRef, DEFAULT_CLAUDE_NATIVE_ACCOUNT);
    assert.equal(f.wf.primary.model, 'sonnet');
    assert.equal(f.wf.config.autoCompaction, undefined);
    assert.deepEqual(await readMeta(cwd, f.id), before);

    await f.update({ ...patch, effort: 'low' });
    assert.equal(f.wf.config.providerAccountRef, second);
    assert.equal(f.wf.primary.model, model);
    assert.equal(f.wf.primary.effort, 'low');
    assert.equal(f.wf.busy, false);
    assert.deepEqual(f.wf.config.autoCompaction, patch.autoCompaction);
    const saved = await readMeta(cwd, f.id);
    assert.ok(saved);
    assert.equal(saved.providerAccountRef, second);
    assert.equal(saved.primaryModel, model);
    assert.equal(saved.primaryEffort, 'low');
    assert.deepEqual(saved.autoCompaction, patch.autoCompaction);
    assert.equal(derivePrimaryConfig(workflowConfigFromMeta(saved, cwd)).effort, 'low');
  } finally {
    f.close();
    await settleProjectWrites();
  }
});
