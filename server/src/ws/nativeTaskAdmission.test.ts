import assert from 'node:assert/strict';
import test from 'node:test';
import { closeSync, existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const url=(relative:string)=>new URL(relative,import.meta.url).href;

function runServerFixture(code: string): unknown {
 const root=mkdtempSync(join(tmpdir(),'arco-task-model-'));const home=join(root,'home'),cwd=join(root,'project'),report=join(root,'report.json');
 const stdoutFile=join(root,'stdout.log'),stderrFile=join(root,'stderr.log');
 mkdirSync(home);mkdirSync(cwd);
 const env:NodeJS.ProcessEnv={HOME:home,USERPROFILE:home,ARCO_HOME:join(home,'.arco'),CODEX_HOME:join(home,'.codex'),CLAUDE_CONFIG_DIR:join(home,'.claude'),XDG_CONFIG_HOME:join(home,'.config'),XDG_DATA_HOME:join(home,'.local','share'),XDG_CACHE_HOME:join(home,'.cache'),PATH:root,ARCO_PORT:'0',ARCO_HOST:'localhost',ARCO_UPDATE_CHECK:'0',ARCO_TEST:'1',ARCO_TEST_NO_AUTO_TURN_DISPATCH:'1',ARCO_TASK_FIXTURE_CWD:cwd,ARCO_TASK_FIXTURE_REPORT:report};
 for(const key of ['SystemRoot','SYSTEMROOT','windir','WINDIR','ComSpec','COMSPEC','PATHEXT'])if(process.env[key]!==undefined)env[key]=process.env[key];
 let outFd:number|undefined,errFd:number|undefined;
 try {
  outFd=openSync(stdoutFile,'w');errFd=openSync(stderrFile,'w');
  // Use SIGKILL and file-backed stdio: server/src/index.ts traps SIGTERM, and
  // piped stdio can wait on grandchildren while blocking --test-timeout.
  const result=spawnSync(process.execPath,['--conditions','development','--import','tsx','--input-type=module','-e',code],{cwd:process.cwd(),env,stdio:['ignore',outFd,errFd],timeout:30000,killSignal:'SIGKILL'});
  closeSync(outFd);outFd=undefined;closeSync(errFd);errFd=undefined;
  const hasReport=existsSync(report);
  const rawReport=hasReport?readFileSync(report,'utf8'):'';
  if(result.error||result.signal||result.status!==0||!hasReport){
   const stdout=existsSync(stdoutFile)?readFileSync(stdoutFile,'utf8').slice(-2000):'';
   const stderr=existsSync(stderrFile)?readFileSync(stderrFile,'utf8').slice(-2000):'';
   assert.fail(`fixture child failed: ${JSON.stringify({status:result.status,signal:result.signal,error:result.error?.message,hasReport,report:rawReport.slice(-1000),stdout,stderr})}`);
  }
  return JSON.parse(rawReport);
 } finally {
  if(outFd!==undefined)try{closeSync(outFd);}catch{}
  if(errFd!==undefined)try{closeSync(errFd);}catch{}
  rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
}

// Exercise the callback registered by the real server entry point, with only
// fixture workers and an ephemeral loopback listener in the child process.
test('registered Native Task callback enforces queue, turn budget, fixed model and context guards',()=>{
 const code=`
 const fs=await import('node:fs');const path=await import('node:path');
 const {randomUUID}=await import('node:crypto');const assert=(await import('node:assert/strict')).default;const children=[];
 process.chdir(process.env.ARCO_TASK_FIXTURE_CWD);
 globalThis.fetch=async()=>{throw Error('fixture network disabled');};
 const {WorkerManager}=await import(${JSON.stringify(url('../workers/WorkerManager.ts'))});
 WorkerManager.prototype.spawn=async function(spec,emit,options){return await new Promise(resolve=>children.push({spec,emit,options,resolve}));};
 try{
  const {handleNativeChildMessage,rejectGenericTaskChildMessage,openNativeTaskView}=await import(${JSON.stringify(url('../index.ts'))});
  const {workflows,workflowCwds,sessions}=await import(${JSON.stringify(url('../server/state.ts'))});
  const {ClaudeNativeProvider}=await import(${JSON.stringify(url('../providers/claude-native/index.ts'))});
  const {initWorkflowStore}=await import(${JSON.stringify(url('../workflowStore.ts'))});
  const {persistInitialMeta,derivePrimaryConfig}=await import(${JSON.stringify(url('./turnEngine.ts'))});
  const {readMeta}=await import(${JSON.stringify(url('../workflowMeta.ts'))});
  const {settleProjectWrites}=await import(${JSON.stringify(url('../testSupport/projectWrites.ts'))});
  const id=randomUUID(),cwd=process.cwd(),messages=[];
  const ws={readyState:1,bufferedAmount:0,send:raw=>messages.push(JSON.parse(raw))};
  const config={name:'Fixture parent',workingDirectory:cwd,primaryProvider:'claude',primaryModel:'haiku',primaryEffort:'low',claudeTransport:'native'};
  const parent={config,primary:derivePrimaryConfig(config),manager:new WorkerManager(),busy:false,observers:new Set([ws]),queue:{steering:[],followUp:[]},previewHistory:[],lastContextPercent:0};
  workflows.set(id,parent);workflowCwds.set(id,cwd);sessions.set(ws,{id:'fixture',workflowIds:new Set([id]),clusterIds:new Set(),clusterObserved:new Map()});
  await initWorkflowStore(cwd,id);await persistInitialMeta(cwd,id,config,parent.primary);
  const turn=ClaudeNativeProvider.create('fixture-parent',{provider:'claude',model:'haiku',effort:'low',workflowId:id,cwd,tools:[]});
  const handler=turn.worker.taskHandler;
  const turnSignal=new AbortController().signal;
  const policy={maxRunning:1,maxStarts:2,model:'haiku'};
  const args={parentWorkflowId:id,description:'Fixture Task',prompt:'Fixture work',model:'sonnet',turnSignal,policy};
  const first=await handler(args);
  const until=async check=>{for(let n=0;n<200&&!check();n++)await new Promise(r=>setTimeout(r,5));assert.ok(check());};
  await until(()=>children.length===1);
  const {broadcastWorkflow}=await import(${JSON.stringify(url('../server/broadcast.ts'))});
  broadcastWorkflow(id,{type:'task_started',workflowId:id,taskId:first.taskId,toolUseId:'fixture-tool',childWorkflowId:first.childWorkflowId,description:'Fixture Task',startedAt:Date.now()});
  await openNativeTaskView(ws,sessions.get(ws),id,first.taskId,first.childWorkflowId,0);
  assert.ok(messages.some(m=>m.type==='workflow_created'&&m.taskView?.taskId===first.taskId));
  const countBefore=messages.filter(m=>m.type==='workflow_created'&&m.taskView).length;
  await openNativeTaskView(ws,sessions.get(ws),id,'wrong-task',first.childWorkflowId,0);
  assert.equal(messages.filter(m=>m.type==='workflow_created'&&m.taskView).length,countBefore);
  assert.equal(children.length,1);
  parent.config.claudeNativeTaskDisabled=true;
  assert.equal(await rejectGenericTaskChildMessage(ws,{type:'user_message',workflowId:id,content:'ordinary'}),false);
  delete parent.config.claudeNativeTaskDisabled;
  const steer={type:'task_child_message',workflowId:id,taskId:first.taskId,childWorkflowId:first.childWorkflowId,content:'fixture correction',clientMessageId:'correction'};
  handleNativeChildMessage(ws,{...steer,taskId:'wrong',clientMessageId:'wrong'});
  assert.ok(messages.some(m=>m.type==='task_child_message_rejected'&&m.workflowId===first.childWorkflowId&&m.clientMessageId==='wrong'));
  assert.deepEqual(children[0].options.drainSteer(),[]);
  workflows.delete(id);
  handleNativeChildMessage(ws,{...steer,clientMessageId:'missing-parent'});
  assert.ok(messages.some(m=>m.type==='task_child_message_rejected'&&m.workflowId===first.childWorkflowId&&m.clientMessageId==='missing-parent'));
  workflows.set(id,parent);
  assert.equal(await rejectGenericTaskChildMessage(ws,{type:'user_message',workflowId:first.childWorkflowId,content:'generic',clientMessageId:'generic'}),true);
  handleNativeChildMessage(ws,steer);
  assert.deepEqual(children[0].options.drainSteer().map(x=>x.content),['fixture correction']);
  children[0].options.onSteerDelivered();
  assert.ok(messages.some(m=>m.type==='queued_messages_drained'&&m.clientMessageIds.includes('correction')));
  handleNativeChildMessage(ws,{...steer,content:'too late',clientMessageId:'late'});
  assert.equal(children[0].options.drainSteer()[0].content,'too late');
  let secondReady=false;
  let markSecondQueued;
  const queued=new Promise(resolve=>{markSecondQueued=resolve;});
  const pending=handler({...args,onQueued:markSecondQueued}).then(h=>{secondReady=true;return h;});
  // Model validation awaits before reserving a place. Wait for this call to
  // reach admission before asking a different call to prove the budget.
  const queuedModel=await Promise.race([
    queued,
    pending.then(()=>assert.fail('Second Task started before reaching the queue')),
  ]);
  assert.equal(queuedModel,'haiku');
  await assert.rejects(handler(args),/limit of 2/);
  await new Promise(r=>setTimeout(r,10));assert.equal(secondReady,false);assert.equal(children.length,1);
  const finish=n=>{children[n].emit({type:'worker_text',text:'fixture answer'});children[n].emit({type:'worker_complete',costUsd:0,durationMs:1});children[n].resolve({id:children[n].spec.id,text:'fixture answer',costUsd:0,durationMs:1});};
  const firstChild=workflows.get(first.childWorkflowId);first.cancel();await assert.rejects(first.finalText,/AbortError/);
  assert.ok(messages.some(m=>m.type==='system_notice'&&m.content.includes('too late')));
  handleNativeChildMessage(ws,{...steer,content:'after completion',clientMessageId:'after'});
  assert.ok(messages.some(m=>m.type==='task_child_message_rejected'&&m.workflowId===first.childWorkflowId&&m.clientMessageId==='after'));
  workflows.delete(first.childWorkflowId);
  handleNativeChildMessage(ws,{...steer,content:'removed',clientMessageId:'removed'});
  assert.ok(messages.some(m=>m.type==='task_child_message_rejected'&&m.workflowId===first.childWorkflowId&&m.clientMessageId==='removed'));
  workflows.set(first.childWorkflowId,firstChild);
  assert.deepEqual(children[0].options.drainSteer(),[]);
  await new Promise(r=>setTimeout(r,10));assert.equal(secondReady,false);assert.equal(children.length,1);
  finish(0);
  const second=await pending;await until(()=>children.length===2);
  assert.equal(await rejectGenericTaskChildMessage(ws,{type:'user_message',workflowId:first.childWorkflowId,content:'settled generic'}),true);
  finish(1);await second.finalText;
  assert.equal(workflows.get(first.childWorkflowId).primary.model,'haiku');
  assert.equal(workflows.get(second.childWorkflowId).config.primaryModel,'haiku');
  await assert.rejects(handler(args),/limit of 2/);
  await assert.rejects(handler({...args,turnSignal:new AbortController().signal,policy:{...policy,model:'fixture-model-unavailable'}}),/unavailable/);
  assert.equal(children.length,2);
  parent.config.kind='chat';await assert.rejects(handler(args),/Task not available/);delete parent.config.kind;
  parent.config.claudeNativeTaskDisabled=true;await assert.rejects(handler(args),/Task not available/);delete parent.config.claudeNativeTaskDisabled;
  const clusters=await import(${JSON.stringify(url('../clusterStore.ts'))});
  const cluster=await clusters.createCluster({cwd,memberWorkflowIds:[id,randomUUID()]});
  await assert.rejects(handler(args),/Task not available/);
  await settleProjectWrites();
  fs.writeFileSync(process.env.ARCO_TASK_FIXTURE_REPORT,JSON.stringify({started:children.length,model:'haiku',queue:true,budget:true,guards:true}));process.exit(0);
 }catch(error){fs.writeFileSync(process.env.ARCO_TASK_FIXTURE_REPORT,JSON.stringify({error:String(error),stack:error?.stack}));process.exit(2);}
 `;
 assert.deepEqual(runServerFixture(code),{started:2,model:'haiku',queue:true,budget:true,guards:true});
});

test('STOP discards messages received before async WebSocket admission completes', () => {
 const code = `
 const { promises: fs, writeFileSync } = await import('node:fs');
 const { join } = await import('node:path');
 const assert = (await import('node:assert/strict')).default;
 const report = process.env.ARCO_TASK_FIXTURE_REPORT;
 process.chdir(process.env.ARCO_TASK_FIXTURE_CWD);
 globalThis.fetch = async () => { throw Error('fixture network disabled'); };
 try {
   const { admitWorkflowMessage } = await import(${JSON.stringify(url('../index.ts'))});
   const { handleCancel } = await import(${JSON.stringify(url('./workflowHandlers.ts'))});
   const { workflows } = await import(${JSON.stringify(url('../server/state.ts'))});
   const cwd = process.cwd();
   const workflowId = 'admission-stop-fixture';
   const meta = join(cwd, '.arco', 'workflows', workflowId, 'meta.json');
   const messages = [], delivered = [];
   const ws = { readyState: 1, bufferedAmount: 0, send: raw => messages.push(JSON.parse(raw)) };
   workflows.set(workflowId, {
     config: { workingDirectory: cwd }, primary: { provider: 'codex' }, busy: true,
     manager: { killAll() {} }, queue: { steering: [], followUp: [] },
   });
   let entered, release;
   const reading = new Promise(resolve => { entered = resolve; });
   const held = new Promise(resolve => { release = resolve; });
   const readFile = fs.readFile;
   fs.readFile = async (...args) => {
     if (args[0] === meta) { entered(); await held; }
     return readFile(...args);
   };
   const admit = clientMessageId => admitWorkflowMessage(ws, {
     type: 'user_message', workflowId, clientMessageId, content: 'Fixture correction',
     interjection: true, kind: 'interrupt',
   }, async () => { delivered.push(clientMessageId); });

   const beforeStop = admit('before-stop');
   await reading;
   const waitingForAdmission = admit('also-before-stop');
   handleCancel(ws, workflowId);
   assert.ok(messages.some(message => message.type === 'turn_cancelled'));
   const afterStop = admit('after-stop');
   release();
   await Promise.all([beforeStop, waitingForAdmission, afterStop]);

   assert.deepEqual(delivered, ['after-stop']);
   const cancelled = messages.filter(message => message.type === 'queued_message_cancelled').map(message => message.clientMessageId);
   assert.deepEqual(cancelled, ['before-stop', 'also-before-stop']);
   writeFileSync(report, JSON.stringify({ cancelled, delivered }));
   process.exit(0);
 } catch (error) {
   writeFileSync(report, JSON.stringify({ error: String(error), stack: error?.stack }));
   process.exit(2);
 }
 `;
 assert.deepEqual(runServerFixture(code), {
  cancelled: ['before-stop', 'also-before-stop'], delivered: ['after-stop'],
 });
});
