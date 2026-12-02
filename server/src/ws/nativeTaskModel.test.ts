import assert from 'node:assert/strict';
import test from 'node:test';
import { closeSync, existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Exercise the callback registered by the real server entry point, with only
// fixture workers and an ephemeral loopback listener in the child process.
test('Native Task model and separate goal-run budget agree across live state, UI config and metadata',()=>{
 const root=mkdtempSync(join(tmpdir(),'arco-task-model-'));const home=join(root,'home'),cwd=join(root,'project'),report=join(root,'report.json');mkdirSync(home);mkdirSync(cwd);
 const url=(relative:string)=>new URL(relative,import.meta.url).href;
 const code=`
 const fs=await import('node:fs');const path=await import('node:path');
 const {randomUUID}=await import('node:crypto');
 process.chdir(process.env.ARCO_TASK_FIXTURE_CWD);
 globalThis.fetch=async()=>{throw Error('fixture network disabled');};
 const {WorkerManager}=await import(${JSON.stringify(url('../workers/WorkerManager.ts'))});
 WorkerManager.prototype.spawn=async function(spec,emit){emit({type:'worker_text',text:'fixture child answer'});emit({type:'worker_complete',costUsd:0,durationMs:1});return {id:spec.id,text:'fixture child answer',costUsd:0,durationMs:1};};
 try{
  await import(${JSON.stringify(url('../index.ts'))});
  const {workflows,workflowCwds,sessions}=await import(${JSON.stringify(url('../server/state.ts'))});
  const {ClaudeNativeProvider}=await import(${JSON.stringify(url('../providers/claude-native/index.ts'))});
  const {initWorkflowStore}=await import(${JSON.stringify(url('../workflowStore.ts'))});
  const {persistInitialMeta,derivePrimaryConfig}=await import(${JSON.stringify(url('./turnEngine.ts'))});
  const {readMeta}=await import(${JSON.stringify(url('../workflowMeta.ts'))});
  const {settleProjectWrites}=await import(${JSON.stringify(url('../testSupport/projectWrites.ts'))});
  const id=randomUUID(),cwd=process.cwd(),messages=[];
  const ws={readyState:1,bufferedAmount:0,send:raw=>messages.push(JSON.parse(raw))};
  const budget={enabled:true,total:4,remaining:2,tokensUsed:17};
  const config={goal:'Fixture direction',goalRun:budget,name:'Fixture parent',workingDirectory:cwd,primaryProvider:'claude',primaryModel:'haiku',primaryEffort:'low',claudeTransport:'native'};
  const parent={config,primary:derivePrimaryConfig(config),manager:new WorkerManager(),busy:false,observers:new Set([ws]),queue:{steering:[],followUp:[]},previewHistory:[],lastContextPercent:0};
  workflows.set(id,parent);workflowCwds.set(id,cwd);sessions.set(ws,{id:'fixture',workflowIds:new Set([id]),clusterIds:new Set(),clusterObserved:new Map()});
  await initWorkflowStore(cwd,id);await persistInitialMeta(cwd,id,config,parent.primary);
  const turn=ClaudeNativeProvider.create('fixture-parent',{provider:'claude',model:'haiku',effort:'low',workflowId:id,cwd,tools:[]});
  const handle=await turn.worker.taskHandler({parentWorkflowId:id,description:'Fixture Task',prompt:'Fixture work',subagentType:'fixture',model:'sonnet'});
  await handle.finalText;await settleProjectWrites();
  const child=workflows.get(handle.childWorkflowId);const meta=await readMeta(cwd,handle.childWorkflowId);const emitted=messages.find(m=>m.type==='workflow_created'&&m.workflowId===handle.childWorkflowId);
  fs.writeFileSync(process.env.ARCO_TASK_FIXTURE_REPORT,JSON.stringify({live:child.primary.model,config:child.config.primaryModel,emitted:emitted.config.primaryModel,persisted:meta.primaryModel,childGoal:child.config.goal,liveBudget:child.config.goalRun??null,emittedBudget:emitted.config.goalRun??null,persistedBudget:meta.goalRun??null,parentBudget:parent.config.goalRun}));process.exit(0);
 }catch(error){fs.writeFileSync(process.env.ARCO_TASK_FIXTURE_REPORT,JSON.stringify({error:String(error),stack:error?.stack}));process.exit(2);}
 `;
 const env:NodeJS.ProcessEnv={HOME:home,USERPROFILE:home,ARCO_HOME:join(home,'.arco'),CODEX_HOME:join(home,'.codex'),CLAUDE_CONFIG_DIR:join(home,'.claude'),XDG_CONFIG_HOME:join(home,'.config'),XDG_DATA_HOME:join(home,'.local','share'),XDG_CACHE_HOME:join(home,'.cache'),PATH:root,ARCO_PORT:'0',ARCO_HOST:'localhost',ARCO_UPDATE_CHECK:'0',ARCO_TEST:'1',ARCO_TEST_NO_AUTO_TURN_DISPATCH:'1',ARCO_TASK_FIXTURE_CWD:cwd,ARCO_TASK_FIXTURE_REPORT:report};
 for(const key of ['SystemRoot','SYSTEMROOT','windir','WINDIR','ComSpec','COMSPEC','PATHEXT'])if(process.env[key]!==undefined)env[key]=process.env[key];
 const stdoutFile=join(root,'stdout.log'),stderrFile=join(root,'stderr.log');
 let outFd:number|undefined,errFd:number|undefined;
 try{
  outFd=openSync(stdoutFile,'w');errFd=openSync(stderrFile,'w');
  const result=spawnSync(process.execPath,['--conditions','development','--import','tsx','--input-type=module','-e',code],{cwd:process.cwd(),env,stdio:['ignore',outFd,errFd],timeout:30000,killSignal:'SIGKILL'});
  closeSync(outFd);outFd=undefined;closeSync(errFd);errFd=undefined;
  const hasReport=existsSync(report);const rawReport=hasReport?readFileSync(report,'utf8'):'';
  if(result.error||result.signal||result.status!==0||!hasReport){
   const stdout=existsSync(stdoutFile)?readFileSync(stdoutFile,'utf8').slice(-2000):'';
   const stderr=existsSync(stderrFile)?readFileSync(stderrFile,'utf8').slice(-2000):'';
   assert.fail(`fixture child failed: ${JSON.stringify({status:result.status,signal:result.signal,error:result.error?.message,hasReport,report:rawReport.slice(-1000),stdout,stderr})}`);
  }
  const value=JSON.parse(rawReport);assert.deepEqual(value,{live:'sonnet',config:'sonnet',emitted:'sonnet',persisted:'sonnet',childGoal:'Fixture direction',liveBudget:null,emittedBudget:null,persistedBudget:null,parentBudget:{enabled:true,total:4,remaining:2,tokensUsed:17}});
 }finally{
  if(outFd!==undefined)try{closeSync(outFd);}catch{}
  if(errFd!==undefined)try{closeSync(errFd);}catch{}
  rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
});
