import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync,mkdirSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session,WorkflowState } from '../workflows/types.js';
import type { ServerMessage,WorkerConfig } from '@arco/shared';
import type WebSocket from 'ws';
const temp=mkdtempSync(join(tmpdir(),'arco-ollama-execution-'));installIsolatedTestHome(temp);
const engine=await import('./turnEngine.js');
const { workflows,workflowCwds }=await import('../server/state.js');
const { initWorkflowStore,replayEvents,flushAll }=await import('../workflowStore.js');
const { settleProjectWrites } = await import('../testSupport/projectWrites.js');
const { trackRecallFixture } = await import('../testSupport/recallFixture.test-support.js');
const closeRecall = trackRecallFixture();
const { projectOllamaHistory }=await import('../providers/ollamaExecutionHistory.js');
const { acquireCheckoutWriter }=await import('../checkoutOwnership.js');

test('saved global Ollama settings use durable Agent compaction without a worker or cluster override', async (t) => {
  const { patchSettings, readSettings, writeSettings } = await import('../settings.js');
  const { WorkerManager } = await import('../workers/WorkerManager.js');
  const { readOllamaBoundary } = await import('../providers/ollamaBoundaryStore.js');
  const { handleCompactWorkflow } = await import('./compactHandlers.js');
  const originalSettings = await readSettings();
  const cwd = join(temp, 'global-settings');
  const id = 'ollama-global-policy';
  const baseUrl = 'http://ollama-global-policy.invalid';
  const model = 'fixture:latest';
  mkdirSync(cwd, { recursive: true });

  const notices: string[] = [];
  const ws = { readyState: 1, send: (data: string) => {
    const message = JSON.parse(data) as ServerMessage;
    if (message.type === 'system_notice') notices.push(message.content);
  } } as unknown as WebSocket;
  const session = { id: 'fixture', workflowIds: new Set([id]), clusterIds: new Set(), clusterObserved: new Map() } as Session;
  const requests: Array<Array<{ role: string; content: string }>> = [];
  let numCtx: number | undefined;
  let chatGate: { entered: () => void; release: Promise<void> } | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string, options?: RequestInit) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, baseUrl);
    switch (endpoint.pathname) {
      case '/api/tags': return Response.json({ models: [{ name: model }] });
      case '/api/show': return Response.json({ parameters: numCtx ? `num_ctx ${numCtx}` : '', capabilities: ['tools'] });
      case '/api/ps': return Response.json({ models: [] });
      case '/api/version': return Response.json({ version: 'fixture' });
      case '/api/chat':
        requests.push(JSON.parse(String(options?.body)).messages);
        if (chatGate) { chatGate.entered(); await chatGate.release; }
        return new Response(JSON.stringify({ message: { content: 'fixture evidence '.repeat(180) }, done: true }) + '\n');
      default: assert.fail(`Unexpected Ollama fixture request: ${endpoint.pathname}`);
    }
  });

  const wf = {
    config: { name: 'fixture', workingDirectory: cwd, primaryProvider: 'ollama', primaryModel: model, primaryEffort: 'medium' },
    primary: { provider: 'ollama', model, effort: 'medium', skipPermissions: false },
    manager: new WorkerManager(), busy: false, observers: new Set([ws]), queue: { steering: [], followUp: [] },
    autoHandoff: { enabled: false, afterCompactions: 5, compactions: 0, fired: false },
    bgTracker: { noteBgHint: () => {}, attachParent: () => {}, detachParent: () => {} },
  } as unknown as WorkflowState;
  workflows.set(id, wf);
  workflowCwds.set(id, cwd);
  await initWorkflowStore(cwd, id);
  engine.initTurnEngine({
    previewAutoDetect: { noteAgentText: () => {}, notePotentialDevServerStart: () => {} } as never,
    handleCreateWorkflow: async () => {},
    handleHandoffRequest: async () => { throw Error('auto-handoff is off'); },
  });
  const send = async (content: string) => {
    const index = requests.length;
    await engine.handleUserMessage(ws, session, id, content, `input-${index}`,
      undefined, false, undefined, undefined, undefined, { operatorInitiated: true });
    assert.equal(requests.length, index + 1, `Expected one Ollama request for ${content}. Notices: ${notices.join(', ')}`);
    const messages = requests[index];
    assert.ok(messages.findLast(message => message.role === 'user')?.content.includes(content),
      `Expected the latest user message to contain ${content}`);
    return messages.find(message => message.content.startsWith('[Arco auto-compaction]'))?.content;
  };
  const readBoundary = () => readOllamaBoundary(cwd, id);
  const setAutoCompaction = (enabled: boolean) =>
    patchSettings({ ollama: { baseUrl, compaction: { enabled, threshold: 0.61, warn: 0.55, keepLast: 2 } } });
  try {
    await setAutoCompaction(true);
    await send('Initial task: use red.');
    const estimate = notices.find(notice => notice.startsWith('Ollama pre-turn estimate'));
    assert.match(estimate ?? '', /input tokens\.$/);
    assert.ok(!estimate?.includes('%'));
    numCtx = 32768;
    await send('Correction: use blue.');
    await send('Keep the correction.');
    assert.equal(readBoundary(), null);

    // Build replayable history first, then exercise the saved threshold in a smaller window.
    numCtx = 13000;
    const firstSeed = await send('Continue.');
    const firstBoundary = readBoundary();
    assert.ok(firstBoundary, `Expected a saved boundary under the 61% threshold with num_ctx ${numCtx}. Notices: ${notices.join(', ')}`);
    assert.ok(firstSeed, 'the first compacted request must include a summary');
    assert.ok(firstSeed.includes(JSON.stringify(firstBoundary.summary)), 'the first compacted request must use the saved summary');
    assert.match(firstSeed, /Correction: use blue\./);

    await setAutoCompaction(false);
    assert.equal(await send('Continue with Auto-compaction off.'), firstSeed, 'saved Off must reuse the summary');
    assert.deepEqual(readBoundary(), firstBoundary, 'saved Off must suppress new automatic cuts');

    const request = () => handleCompactWorkflow(ws, session, { type: 'compact_workflow', workflowId: id });
    let markEntered!: () => void;
    let unblock!: () => void;
    const entered = new Promise<void>(resolve => { markEntered = resolve; });
    const release = new Promise<void>(resolve => { unblock = resolve; });
    chatGate = { entered: markEntered, release };
    const running = send('Final correction: keep using blue.');
    try {
      await entered;
      await request();
      await request();
      assert.deepEqual(readBoundary(), firstBoundary, 'queued compaction cannot modify a running turn');
      assert.equal(notices.filter(notice => notice.includes('compaction queued')).length, 1);
    } finally {
      chatGate = undefined;
      unblock();
      await running;
    }
    // The compacted notice is sent before the queued compaction releases
    // wf.busy in its finally block. A send while busy is queued for the idle
    // drain instead of running here, so wait for both.
    await t.waitFor(() => {
      assert.equal(notices.filter(notice => notice.startsWith('ollama_compacted:')).length, 2);
      assert.equal(wf.busy, false, 'the queued compaction must release the tab before the next send');
    });
    assert.equal(requests.length, 6, 'manual compaction cannot send a synthetic primary request');
    const nextSeed = await send('Continue after COMPACT.');
    const nextBoundary = readBoundary();
    assert.ok(nextBoundary && nextBoundary.throughSeq > firstBoundary.throughSeq,
      `COMPACT must advance the boundary while saved Off. Notices: ${notices.join(', ')}`);
    assert.ok(nextSeed, 'the manual compaction request must include a summary');
    assert.ok(nextSeed.includes(JSON.stringify(nextBoundary.summary)), 'the manual request must use the updated summary');
    assert.match(nextSeed, /Correction: use blue\./);
    assert.equal(notices.filter(notice => notice.startsWith('ollama_compacted:')).length, 2);
    assert.equal(notices.filter(notice => notice.includes('(threshold 61%)')).length, 1);
    assert.equal(notices.filter(notice => notice.includes('Estimated history:')).length, 1);
  } finally {
    await writeSettings(originalSettings);
    workflows.delete(id);
    workflowCwds.delete(id);
    await settleProjectWrites();
  }
});

test('real turn loop persists exact queued input identities and scopes each provider execution',async()=>{
 const cwd=join(temp,'project'),id='ollama-execution';mkdirSync(cwd,{recursive:true});
 const messages:ServerMessage[]=[];let checkpointsComplete!:()=>void;
 const checkpoints=new Promise<void>(resolve=>{checkpointsComplete=resolve;});
 const ws={readyState:1,send:(s:string)=>{messages.push(JSON.parse(s));if(messages.filter(e=>e.type==='checkpoint_created').length===2)checkpointsComplete();}} as unknown as WebSocket;
 const session={id:'fixture',workflowIds:new Set([id]),clusterIds:new Set(),clusterObserved:new Map()} as Session;
 const pending:Array<{options:WorkerConfig;reply:()=>void;task:string}>=[];
 const manager={
  spawn:(spec:{task:string},emit:(event:unknown)=>void,options:WorkerConfig)=>new Promise(resolve=>{
   pending.push({options,task:spec.task,reply:()=>{emit({type:'worker_text',text:'answer '+spec.task});emit({type:'worker_complete',costUsd:0,durationMs:1});resolve({text:'answer',costUsd:0,durationMs:1});}});
  }),getWorkerPid:()=>undefined,
 };
 const wf={config:{name:'fixture',workingDirectory:cwd,primaryProvider:'ollama',primaryModel:'fixture',primaryEffort:'medium',skipPermissions:false,autoCompaction:{enabled:true,thresholdPercent:80},autoHandoff:{enabled:false,afterCompactions:5}},primary:{provider:'ollama',model:'fixture',effort:'medium',skipPermissions:false},manager,busy:false,observers:new Set([ws]),queue:{steering:[],followUp:[]},autoHandoff:{enabled:false,afterCompactions:5,compactions:0,fired:false},bgTracker:{noteBgHint:()=>{},attachParent:()=>{},detachParent:()=>{}}} as unknown as WorkflowState;
 workflows.set(id,wf);workflowCwds.set(id,cwd);await initWorkflowStore(cwd,id);
 engine.initTurnEngine({previewAutoDetect:{noteAgentText:()=>{},notePotentialDevServerStart:()=>{}} as never,handleCreateWorkflow:async()=>{},handleHandoffRequest:async()=>{throw Error('handoff must wait for enabled Ollama policy');}});
 const waitFor=async(n:number)=>{for(let i=0;i<200&&pending.length<n;i++)await new Promise(r=>setTimeout(r,5));assert.equal(pending.length,n);};
 try {
  const run=engine.handleUserMessage(ws,session,id,'first','a',undefined,false,undefined,undefined,undefined,{operatorInitiated:true});await waitFor(1);
  await engine.handleUserMessage(ws,session,id,'follow','f',undefined,true,'follow-up',undefined);
  await engine.handleUserMessage(ws,session,id,'steer','s',undefined,true,'steer',undefined,undefined,{operatorInitiated:true});
  writeFileSync(join(cwd,'first.txt'),'first\n');
  pending[0].reply();await waitFor(2);
  assert.ok(pending[1].task.endsWith('steer\n\nfollow'));
  assert.equal((pending[1].task.match(/steer/g) ?? []).length, 1);
  assert.ok(pending[1].options.ollamaReplay);assert.equal(pending[1].options.ollamaReplay?.activeInputSeqs.length,2);
  const peer = acquireCheckoutWriter([cwd], undefined, {});
  writeFileSync(join(cwd,'second.txt'),'second\n'); peer();
  pending[1].reply();await run;
  let timeout:ReturnType<typeof setTimeout>|undefined;
  try { await Promise.race([checkpoints,new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('Two checkpoint events did not arrive')),15000);})]); }
  finally {if(timeout)clearTimeout(timeout);}
  assert.equal(messages.filter(e=>e.type==='checkpoint_created').length,2);
  const events=await replayEvents(cwd,id,0);const starts=events.filter(e=>e.type==='primary_turn_started');
  const changes=events.filter(e=>e.type==='turn_changes');
  assert.equal(changes.length,2);
  assert.deepEqual(changes.map(e=>e.otherWriters),[false,true]);
  assert.deepEqual(changes.map(e=>e.paths),[['first.txt'],['second.txt']]);
  assert.equal(starts.length,2);assert.ok(starts[0].ollamaExecutionId);assert.notEqual(starts[0].ollamaExecutionId,starts[1].ollamaExecutionId);
  const echoSeq=(content:string)=>(events.find(e=>e.type==='user_message_echo'&&e.content===content) as ServerMessage & {seq:number}).seq;
  assert.deepEqual(starts[1].ollamaInputSeqs,[echoSeq('steer'),echoSeq('follow')]);
  const next={type:'user_message_echo',workflowId:id,seq:Math.max(...events.map(e=>(e as ServerMessage&{seq:number}).seq))+1,content:'next',ollamaReplayInput:true} as unknown as ServerMessage;
  const p=projectOllamaHistory([...events,next],id,[(next as ServerMessage&{seq:number}).seq]);
  assert.equal(p.valid,true,p.reason);assert.deepEqual(p.events.flatMap(e=>e.type==='user_message_echo'?[e.content]:[]),['first','steer\n\nfollow']);
  assert.deepEqual(p.events.flatMap(e => e.ollamaInputEchoes?.map(input => [input.content, input.ollamaOperatorInput]) ?? []),
    [['first', true], ['steer', true], ['follow', false]]);
  for(const start of starts)assert.equal(events.filter(e=>e.type==='primary_complete'&&e.ollamaExecutionId===start.ollamaExecutionId).length,1);
  process.env.ARCO_CHECKPOINT_TOTAL_CAP_BYTES='1';
  const noCapture=engine.handleUserMessage(ws,session,id,'no capture','n',undefined,false,undefined,undefined);
  await waitFor(3); pending[2].reply(); await noCapture;
  assert.equal((await replayEvents(cwd,id,0)).filter(e=>e.type==='turn_changes').length,2);
  delete process.env.ARCO_CHECKPOINT_TOTAL_CAP_BYTES;
  const noEdit=engine.handleUserMessage(ws,session,id,'no edits','z',undefined,false,undefined,undefined);
  await waitFor(4); pending[3].reply(); await noEdit;
  assert.equal((await replayEvents(cwd,id,0)).filter(e=>e.type==='turn_changes').length,2);
 } finally {delete process.env.ARCO_CHECKPOINT_TOTAL_CAP_BYTES;workflows.delete(id);workflowCwds.delete(id);await settleProjectWrites();await closeRecall();rmSync(temp,{recursive:true,force:true});}
});
