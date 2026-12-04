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

test('saved global Ollama settings use durable Agent compaction without a worker or cluster override', async () => {
  const { patchSettings, readSettings, writeSettings } = await import('../settings.js');
  const { OllamaWorkerProcess } = await import('../providers/ollama.js');
  const { estimatePromptTokens } = await import('../providers/ollamaTokens.js');
  const { readOllamaBoundary } = await import('../providers/ollamaBoundaryStore.js');
  const { armOllamaForceCompact } = await import('../providers/ollamaForceCompact.js');
  const originalSettings = await readSettings();
  const cwd = join(temp, 'global-settings');
  const id = 'ollama-global-policy';
  mkdirSync(cwd, { recursive: true });
  const ws = { readyState: 1, send: () => {} } as unknown as WebSocket;
  const session = { id: 'fixture', workflowIds: new Set([id]), clusterIds: new Set(), clusterObserved: new Map() } as Session;
  const notices: string[] = [];
  let completed = 0;
  const manager = {
    async spawn(spec: { task: string; systemPrompt?: string; appendSystemPrompt?: string }, emit: (event: unknown) => void, options: WorkerConfig) {
      if (completed >= 3) {
        assert.ok(options.ollamaReplay);
        assert.equal(options.ollamaReplay.policy, undefined, 'the worker must use saved settings');
        const worker = new OllamaWorkerProcess(id, { ...options, systemPrompt: spec.systemPrompt, appendSystemPrompt: spec.appendSystemPrompt });
        const compact = worker as unknown as {
          buildMessages: (prompt: string) => Promise<Array<{ role: 'user' | 'system' | 'assistant' | 'tool'; content: string }>>;
          maybeCompact: (...args: unknown[]) => Promise<void>;
        };
        worker.on('system_notice', (notice: string) => notices.push(notice));
        const stack = await compact.buildMessages(spec.task);
        const backend = { baseUrl: 'fixture' };
        const numCtx = Math.ceil(estimatePromptTokens({ messages: stack }) / 0.65);
        const cache = {
          modelCache: new Map(), showCache: new Map([['fixture', { numCtx }]]),
          resolvedModelByBase: new Map([['fixture', 'fixture']]), lastChosen: null,
        };
        const before = readOllamaBoundary(cwd, id);
        await compact.maybeCompact(stack, undefined, [backend], {}, cache);
        if (completed === 3) {
          assert.ok(readOllamaBoundary(cwd, id), `65% fill must compact under the saved 61% threshold. Notices: ${notices.join(', ')}`);
        } else {
          assert.deepEqual(readOllamaBoundary(cwd, id), before, 'saved Off must suppress automatic compaction');
          armOllamaForceCompact(id);
          await compact.maybeCompact(stack, undefined, [backend], {}, cache);
          assert.ok(readOllamaBoundary(cwd, id)!.throughSeq > before!.throughSeq, 'COMPACT still works while saved Off');
          const seed = stack.find(message => message.content.startsWith('[Arco auto-compaction]'));
          assert.match(seed?.content ?? '', /Correction: use blue\./);
        }
      }
      const text = 'fixture evidence '.repeat(180);
      emit({ type: 'worker_text', text });
      emit({ type: 'worker_complete', costUsd: 0, durationMs: 1 });
      completed++;
      return { text, costUsd: 0, durationMs: 1 };
    },
    getWorkerPid: () => undefined,
  };
  const wf = {
    config: { name: 'fixture', workingDirectory: cwd, primaryProvider: 'ollama', primaryModel: 'fixture', primaryEffort: 'medium' },
    primary: { provider: 'ollama', model: 'fixture', effort: 'medium', skipPermissions: false },
    manager, busy: false, observers: new Set([ws]), queue: { steering: [], followUp: [] },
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
  const send = (content: string) => engine.handleUserMessage(ws, session, id, content, `input-${completed}`,
    undefined, false, undefined, undefined, undefined, { operatorInitiated: true });
  try {
    await patchSettings({ ollama: { compaction: { enabled: true, threshold: 0.61, warn: 0.55, keepLast: 2 } } });
    await send('Initial task: use red.');
    await send('Correction: use blue.');
    await send('Keep the correction.');
    await send('Continue.');
    await patchSettings({ ollama: { compaction: { enabled: false, threshold: 0.61, warn: 0.55, keepLast: 2 } } });
    await send('Continue once more.');
    assert.equal(completed, 5);
    assert.equal(notices.filter(notice => notice.includes('threshold 61%')).length, 2);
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
