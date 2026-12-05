import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { WorkerConfig } from '@arco/shared';
import type { OllamaHistoryEvent } from './ollamaExecutionHistory.js';
const root=mkdtempSync(join(tmpdir(),'arco-ollama-durable-'));
installIsolatedTestHome(root);
const { compactDurableOllama }=await import('./ollamaDurableCompaction.js');
const { readOllamaBoundary,saveOllamaBoundary,ollamaProjectDigest }=await import('./ollamaBoundaryStore.js');
const { OllamaWorkerProcess,parseRenderedTranscript }=await import('./ollama.js');
const { projectOllamaHistory }=await import('./ollamaExecutionHistory.js');
const { renderTranscript }=await import('../primitives/exportContext.js');
const { defaultCompactionConfig, deterministicDigest }=await import('./ollamaRecovery.js');
after(()=>rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
let fixtureCount=0;
function fixture(turnCount=12, fileReceipt=false) {
 const cwd=join(root,`project-${++fixtureCount}`),workflowId='fixture';mkdirSync(cwd,{recursive:true});
 const events:OllamaHistoryEvent[]=[];const add=(e:object)=>events.push({workflowId,seq:events.length+1,...e} as OllamaHistoryEvent);
 for(let i=0;i<turnCount;i++) {
  const input=events.length+1;
  add({type:'user_message_echo',content:`prompt ${i} `+'word '.repeat(150),ollamaReplayInput:true,clientMessageId:`i${i}`});
  add({type:'primary_turn_started',ollamaExecutionId:`t${i}`,ollamaInputSeqs:[input]});
  if (fileReceipt && i===0) add({type:'file_context',origin:'tool',receipt:'AUTHENTIC_FILE: actual saved reference',files:[]});
  add({type:'primary_text',phase:'passthrough',text:`answer ${i} `+'text '.repeat(150),ollamaExecutionId:`t${i}`});
  add({type:'primary_complete',ollamaExecutionId:`t${i}`});
  add({type:'primary_turn_ended',ollamaExecutionId:`t${i}`});
 }
 const activeInputSeqs=[events.length+1];add({type:'user_message_echo',content:'current input',ollamaReplayInput:true,clientMessageId:'current'});
 let owner=true, summaries=0;const notices:string[]=[];
 const context={events,activeInputSeqs,policy:{enabled:true,thresholdPercent:50},stillOwner:()=>owner};
 const prepare=()=>[{role:'system' as const,content:'fixture system'},...parseRenderedTranscript(renderTranscript(projectOllamaHistory(events,workflowId,activeInputSeqs,true).events,{preserveThinking:true,separateFileContext:true})),{role:'user' as const,content:'current input'}];
 const config={...defaultCompactionConfig(),keepLastMessages:2};
 const args={context,cwd,workflowId,config,window:4000,parse:parseRenderedTranscript,estimate:(messages: Array<{content?:string}>)=>messages.reduce((n,m)=>n+(m.content?.length??0)/4,0),summarize:async()=>{summaries++;return {text:'synthetic summary',source:'fixture'};},emit:(notice:string)=>notices.push(notice)};
 return {args,prepare,events,notices,revoke:()=>{owner=false;},summaries:()=>summaries};
}
test('a manual summary is reused with Auto-compaction off, including in a fresh process',async()=>{
 const f=fixture(),raw=JSON.stringify(f.events),messages=f.prepare();
 f.args.context.policy.enabled=false;
 await compactDurableOllama({...f.args,messages,forced:true});
 const saved=readOllamaBoundary(f.args.cwd,'fixture');assert.ok(saved);assert.equal(f.summaries(),1);
 assert.equal(messages.filter(m=>m.content.includes('synthetic summary')).length,1);assert.equal(messages.at(-1)?.content,'current input');assert.equal(JSON.stringify(f.events),raw);
 const restarted=f.prepare();await compactDurableOllama({...f.args,messages:restarted});assert.deepEqual(restarted,messages);assert.equal(f.summaries(),1);
 const code=`const {readFileSync}=await import('node:fs');const input=JSON.parse(readFileSync(0,'utf8'));const {compactDurableOllama}=await import('./server/src/providers/ollamaDurableCompaction.ts');const {parseRenderedTranscript}=await import('./server/src/providers/ollama.ts');await compactDurableOllama({...input,parse:parseRenderedTranscript,estimate:messages=>messages.reduce((n,m)=>n+(m.content?.length??0)/4,0),summarize:()=>{throw Error('restart must reuse the saved summary');},emit:()=>{},context:{...input.context,stillOwner:()=>true}});process.stdout.write(JSON.stringify(input.messages));`;
 const input={cwd:f.args.cwd,workflowId:'fixture',context:f.args.context,messages:f.prepare(),config:f.args.config,window:4000};
 const payload=JSON.stringify(input);assert.ok(payload.length>32767,'fixture must exercise input larger than the Windows command-line limit');
 const child=spawnSync(process.execPath,['--conditions','development','--import','tsx','--input-type=module','-e',code],{cwd:process.cwd(),env:process.env,input:payload,encoding:'utf8'});
 assert.ifError(child.error);assert.equal(child.status,0,child.stderr);assert.deepEqual(JSON.parse(child.stdout),messages);
});
test('legacy identity, changed source and unknown context never publish guessed summaries',async()=>{
 for(const mode of ['legacy','unknown','changed']) {
  const f=fixture();if(mode==='changed')await compactDurableOllama({...f.args,messages:f.prepare()});
  const before=readOllamaBoundary(f.args.cwd,'fixture');
  if(mode==='legacy')delete f.events[0].ollamaReplayInput;
  if(mode==='changed')Object.assign(f.events[2],{text:'changed source'});
  const messages=f.prepare();await compactDurableOllama({...f.args,messages,window:mode==='unknown'?undefined:4000});
  assert.deepEqual(readOllamaBoundary(f.args.cwd,'fixture'),before);assert.equal(messages.some(m=>m.content.includes('synthetic summary')),false);
 }
});
test('STOP while summary is pending cannot publish or install a boundary',async()=>{
 const f=fixture(),messages=f.prepare(),raw=JSON.stringify(messages);let finish!:(x:{text:string;source:string})=>void;
 const waiting=new Promise<{text:string;source:string}>(resolve=>{finish=resolve;});
 const pending=compactDurableOllama({...f.args,messages,summarize:()=>waiting});f.revoke();finish({text:'cancelled',source:'fixture'});await pending;
 assert.equal(readOllamaBoundary(f.args.cwd,'fixture'),null);assert.equal(JSON.stringify(messages),raw);assert.equal(f.notices.some(n=>n.startsWith('ollama_compacted:')),false);
});
test('failed save and ineffective summary cannot create retry loops',async()=>{
 const f=fixture();let attempts=0;
 const summarize=async()=>{attempts++;return {text:'large '.repeat(10000),source:'fixture'};};
 await compactDurableOllama({...f.args,messages:f.prepare(),summarize});await compactDurableOllama({...f.args,messages:f.prepare(),summarize});assert.equal(attempts,1);
 const bad=fixture();const messages=bad.prepare(),raw=JSON.stringify(messages);
 // Invalid bounded summary is refused by the store, without altering messages.
 let failed=0;const fail=async()=>{failed++;return {text:'',source:'fixture'};};
 await compactDurableOllama({...bad.args,messages,summarize:fail});await compactDurableOllama({...bad.args,messages:bad.prepare(),summarize:fail});
 assert.equal(failed,1);assert.equal(JSON.stringify(messages),raw);assert.equal(readOllamaBoundary(bad.args.cwd,'fixture'),null);
});
test('newer boundary, project and workflow identities are enforced',async()=>{
 const f=fixture();await compactDurableOllama({...f.args,messages:f.prepare()});const saved=readOllamaBoundary(f.args.cwd,'fixture')!;
 assert.equal(await saveOllamaBoundary(f.args.cwd,{...saved,throughSeq:saved.throughSeq-1},()=>true),false);
 assert.equal(await saveOllamaBoundary(f.args.cwd,{...saved,throughSeq:saved.throughSeq+1},()=>false),false);
 const other=fixture();const file=join('.arco','workflows','fixture','ollama-compact-boundary.json');mkdirSync(join(other.args.cwd,'.arco','workflows','fixture'),{recursive:true});copyFileSync(join(f.args.cwd,file),join(other.args.cwd,file));
 assert.equal(readOllamaBoundary(other.args.cwd,'fixture'),null);assert.equal(readOllamaBoundary(f.args.cwd,'other'),null);
 assert.notEqual(ollamaProjectDigest(f.args.cwd),ollamaProjectDigest(other.args.cwd));
 const newer={...saved,throughSeq:saved.throughSeq+10};await Promise.all([saveOllamaBoundary(f.args.cwd,newer,()=>true),saveOllamaBoundary(f.args.cwd,{...saved,throughSeq:saved.throughSeq+2},()=>true)]);
 assert.equal(readOllamaBoundary(f.args.cwd,'fixture')?.throughSeq,newer.throughSeq);
 assert.ok(readFileSync(join(f.args.cwd,file),'utf8').includes('synthetic summary'));
});
test('real Ollama pre-dispatch path honors enabled and explicit off policies using cached metadata only',async()=>{
 const f=fixture();const config={provider:'ollama',model:'fixture',effort:'medium',cwd:f.args.cwd,workflowId:'fixture',ollamaReplay:f.args.context} as WorkerConfig;
 const worker=new OllamaWorkerProcess('fixture',config) as unknown as {maybeCompactAgent:(...args:unknown[])=>Promise<void>;produceCompactionSummary:()=>Promise<{text:string;source:string}>};
 worker.produceCompactionSummary=async()=>({text:'adapter summary',source:'fixture'});
 const metadata={numCtx:4000};
 const messages=f.prepare();await worker.maybeCompactAgent(messages,undefined,'fixture','fixture',metadata);assert.ok(readOllamaBoundary(f.args.cwd,'fixture'));
 const off=fixture();off.args.context.policy.enabled=false;const disabled=new OllamaWorkerProcess('off',{...config,cwd:off.args.cwd,ollamaReplay:off.args.context}) as unknown as typeof worker;
 disabled.produceCompactionSummary=async()=>{throw Error('explicit Off must never summarize');};await disabled.maybeCompactAgent(off.prepare(),undefined,'fixture','fixture',metadata);assert.equal(readOllamaBoundary(off.args.cwd,'fixture'),null);
});

test('filesystem save failure leaves request and raw history unchanged',async()=>{
 const f=fixture(),messages=f.prepare(),raw=JSON.stringify(messages),events=JSON.stringify(f.events);
 mkdirSync(join(f.args.cwd,'.arco','workflows','fixture','ollama-compact-boundary.json'),{recursive:true});
 await compactDurableOllama({...f.args,messages});
 assert.equal(JSON.stringify(messages),raw);assert.equal(JSON.stringify(f.events),events);
 assert.equal(readOllamaBoundary(f.args.cwd,'fixture'),null);assert.ok(f.notices.some(n=>n.includes('failed to save')));assert.equal(f.notices.some(n=>n.startsWith('ollama_compacted:')),false);
});

test('durable prefix replacement preserves retained native tool pairs and current input',async()=>{
 const f=fixture(),messages=f.prepare();
 const call={role:'assistant' as const,content:'',tool_calls:[{function:{name:'fixture',arguments:{value:'x'}}}]};
 const result={role:'tool' as const,content:'result'};messages.splice(-1,0,call,result);
 await compactDurableOllama({...f.args,messages});
 assert.ok(readOllamaBoundary(f.args.cwd,'fixture'));assert.deepEqual(messages.slice(-3),[call,result,{role:'user',content:'current input'}]);
});

test('long histories select a closed prefix without rebuilding every candidate transcript',async()=>{
 const f=fixture(512);let parses=0;
 await compactDurableOllama({...f.args,messages:f.prepare(),parse:(text)=>{parses++;return parseRenderedTranscript(text);}});
 assert.ok(readOllamaBoundary(f.args.cwd,'fixture'));assert.ok(parses<20,`prefix parsing must stay bounded; saw ${parses}`);
});


test('manual compact uses the same durable boundary even below threshold or with auto off', async () => {
 const f=fixture(); f.args.context.policy.enabled=false; f.args.context.policy.thresholdPercent=95;
 const messages=f.prepare();
 await compactDurableOllama({...f.args,messages,forced:true});
 assert.ok(readOllamaBoundary(f.args.cwd,'fixture'));
 assert.equal(f.summaries(),1);
});

test('manual COMPACT waits for the selected backend window and retries a deferred request', async (t) => {
  const f = fixture();
  f.args.context.policy.enabled = false;
  const model = 'fixture:latest';
  const other = 'http://other.invalid';
  const selected = 'http://selected.invalid';
  const backends = [
    { baseUrl: other, label: 'other', weight: 1 },
    { baseUrl: selected, label: 'selected', weight: 1 },
  ];
  const cache = () => ({
    modelCache: new Map(backends.map(({ baseUrl }) => [baseUrl, [model]])),
    showCache: new Map([[other, { numCtx: 8192, capabilities: [] }], [selected, { archCtx: 32768, capabilities: [] }]]),
    resolvedModelByBase: new Map(backends.map(({ baseUrl }) => [baseUrl, model])),
    lastChosen: null,
  });
  const worker = new OllamaWorkerProcess('fixture', {
    provider: 'ollama', model, effort: 'medium', cwd: f.args.cwd,
    workflowId: 'fixture', ollamaReplay: f.args.context,
  } as WorkerConfig);
  const transport = worker as unknown as {
    abortController: AbortController;
    streamWithFailover: (...args: unknown[]) => Promise<{ ok: boolean } | null>;
    produceCompactionSummary: () => Promise<{ text: string; source: string }>;
  };
  transport.abortController = new AbortController();
  transport.produceCompactionSummary = async () => ({ text: 'manual summary', source: 'fixture' });
  worker.on('system_notice', (notice: string) => f.notices.push(notice));
  const endpoints: string[] = [];
  const sent: Array<{ model: string; messages: ReturnType<typeof f.prepare>; options: { num_ctx?: number } }> = [];
  let loaded = false;
  t.mock.method(globalThis, 'fetch', async (url: string, options?: RequestInit) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, selected);
    endpoints.push(endpoint.pathname);
    if (endpoint.pathname === '/api/ps') return Response.json({
      models: [{ name: 'other:latest', context_length: 8192 }, ...(loaded ? [{ name: model, context_length: 4000 }] : [])],
    });
    if (endpoint.pathname === '/api/version') return Response.json({ version: 'fixture' });
    assert.equal(endpoint.pathname, '/api/chat');
    sent.push(JSON.parse(String(options?.body)));
    return new Response(JSON.stringify({ message: { content: 'done' }, done: true }) + '\n');
  });
  const { armOllamaForceCompact } = await import('./ollamaForceCompact.js');
  const dispatch = () => transport.streamWithFailover(backends, { fixture: ['selected'] }, f.prepare(), undefined, cache(), true);
  armOllamaForceCompact('fixture');

  assert.equal((await dispatch())?.ok, true);
  assert.deepEqual(endpoints, ['/api/ps', '/api/version', '/api/chat', '/api/ps']);
  assert.deepEqual(sent[0].messages, f.prepare());
  assert.equal(sent[0].options.num_ctx, undefined);
  assert.equal(readOllamaBoundary(f.args.cwd, 'fixture'), null);
  assert.ok(f.notices.some(notice => notice.includes('COMPACT is still armed')));

  loaded = true;
  endpoints.length = 0;
  assert.equal((await dispatch())?.ok, true);
  assert.deepEqual(endpoints, ['/api/ps', '/api/version', '/api/chat']);
  assert.equal(sent[1].model, model);
  assert.equal(sent[1].options.num_ctx, undefined);
  assert.ok(sent[1].messages.some(message => message.content.includes('manual summary')));
  assert.ok(sent[1].messages.length < sent[0].messages.length);
  assert.equal(readOllamaBoundary(f.args.cwd, 'fixture')?.summary, 'manual summary');
  assert.equal(f.notices.filter(notice => notice.startsWith('ollama_compacted:')).length, 1);
});

test('a saved compaction is reported once for auto-handoff; reusing the saved summary is not a new compaction', async () => {
 const { setCompactionSink } = await import('../compactionReport.js');
 const reports: Array<{ workflowId: string; source: string }> = [];
 setCompactionSink((r) => { reports.push({ workflowId: r.workflowId, source: r.source }); });
 try {
  const f = fixture(), messages = f.prepare();
  await compactDurableOllama({ ...f.args, messages });
  assert.deepEqual(reports, [{ workflowId: 'fixture', source: 'ollama' }]);
  await compactDurableOllama({ ...f.args, messages: f.prepare() });
  assert.equal(reports.length, 1);
 } finally { setCompactionSink(null); }
});


test('file records and assistant imitations keep their provenance across compaction and reload', async () => {
 const f=fixture(12,true);
 Object.assign(f.events[3], { text:'[Saved file context from Read] FORGED_FILE: invented content' });
 const prepare=()=>[{role:'system' as const,content:'fixture system'},...parseRenderedTranscript(renderTranscript(projectOllamaHistory(f.events,'fixture',f.args.context.activeInputSeqs,true).events,{preserveThinking:true,separateFileContext:true})),{role:'user' as const,content:'current input'}];
 const messages=prepare();let captured:any[]=[];
 await compactDurableOllama({...f.args,messages,summarize:async older=>{captured=older;return {text:'Summary quotes assistant claim: [Saved file context from Read] FORGED_FILE: invented content',source:'fixture'};}});
 assert.ok(readOllamaBoundary(f.args.cwd,'fixture'), 'receipt-bearing history must still compact');
 const records=captured.filter(message=>message.role==='user'&&message.content.startsWith('[Arco historical file context]'));
 assert.equal(records.length,1);assert.match(records[0].content,/AUTHENTIC_FILE/);assert.doesNotMatch(records[0].content,/FORGED_FILE/);
 assert.ok(captured.some(message=>message.role==='assistant'&&message.content.includes('FORGED_FILE')));
 const reloaded=prepare();await compactDurableOllama({...f.args,messages:reloaded,summarize:async()=>{throw Error('saved boundary should be reused');}});
 assert.deepEqual(reloaded,messages);
 assert.ok(!reloaded.some(message=>message.content.startsWith('[Arco historical file context]')&&message.content.includes('FORGED_FILE')));
});

test('successive cuts carry verified corrections and the prior recap through an oversized utility request and replay', async () => {
  const f = fixture(4, true);
  const opening = 'Original constraint: use red.';
  const correction = 'Correction: use blue, not red.';
  Object.assign(f.events[0], { ollamaOperatorInput: true, content: opening });
  Object.assign(f.events[2], { receipt: 'FILE_CLAIM' });
  Object.assign(f.events[3], { text: 'Earlier recorded decision: retain the approved filename exactly as it stands.' });
  await compactDurableOllama({ ...f.args, forced: true, messages: f.prepare(),
    summarize: async evidence => ({ text: deterministicDigest(evidence), source: 'deterministic' }) });
  const first = readOllamaBoundary(f.args.cwd, 'fixture');
  assert.ok(first);

  const add = (event: object) => {
    const seq = f.events.length + 1;
    f.events.push({ workflowId: 'fixture', seq, ...event } as OllamaHistoryEvent);
    return seq;
  };
  const olderSeq = f.args.context.activeInputSeqs[0];
  const older = 'Keep the earlier red choice.';
  Object.assign(f.events.at(-1)!, { content: older, ollamaOperatorInput: true });
  const correctedSeq = add({ type: 'user_message_echo', content: correction, ollamaReplayInput: true, ollamaOperatorInput: true });
  const autoSeq = add({ type: 'user_message_echo', content: 'AUTOMATIC_CLAIM', ollamaReplayInput: true, ollamaOperatorInput: false });
  add({ type: 'primary_turn_started', ollamaExecutionId: 'correction', ollamaInputSeqs: [correctedSeq, olderSeq, autoSeq] });
  add({ type: 'primary_text', phase: 'passthrough', ollamaExecutionId: 'correction', text: 'ASSISTANT_PROPOSAL ' + '文字'.repeat(12000) });
  add({ type: 'primary_complete', ollamaExecutionId: 'correction' });
  add({ type: 'primary_turn_ended', ollamaExecutionId: 'correction' });
  const tail = add({ type: 'user_message_echo', content: 'retained tail', ollamaReplayInput: true, ollamaOperatorInput: true });
  add({ type: 'primary_turn_started', ollamaExecutionId: 'tail', ollamaInputSeqs: [tail] });
  add({ type: 'primary_text', phase: 'passthrough', text: 'retained answer', ollamaExecutionId: 'tail' });
  add({ type: 'primary_complete', ollamaExecutionId: 'tail' });
  add({ type: 'primary_turn_ended', ollamaExecutionId: 'tail' });
  f.args.context.activeInputSeqs[0] = add({ type: 'user_message_echo', content: 'current input', ollamaReplayInput: true });
  const { runUtilitySummaryJob, UTILITY_DEFAULT_MAX_INPUT_BYTES } = await import('./ollamaUtility.js');
  let requestSent = false;
  const messages = f.prepare();
  await compactDurableOllama({
    ...f.args, messages, forced: true,
    summarize: async (evidence, continuity) => {
      assert.ok(evidence.some(message => message.content.includes('ASSISTANT_PROPOSAL')));
      assert.ok(Buffer.byteLength(evidence.map(message => message.content).join('')) > UTILITY_DEFAULT_MAX_INPUT_BYTES);
      const summary = await runUtilitySummaryJob({
        messages: evidence.map(message => ({ role: message.role === 'user' ? 'user' : 'assistant', content: message.content })),
        continuity,
        config: { model: 'fixture', baseUrl: 'http://fixture.example' },
        fetchImpl: async (_url, init) => {
          if (init?.method !== 'POST') return Response.json({});
          requestSent = true;
          const { messages: sent } = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: string }> };
          const body = sent.slice(1);
          assert.ok(body.reduce((bytes, message) => bytes + Buffer.byteLength(message.content), 0) <= UTILITY_DEFAULT_MAX_INPUT_BYTES);
          assert.match(body[0].content, /Earlier recorded decision/);
          assert.ok(body[0].content.includes(opening));
          assert.ok(body[0].content.indexOf(opening) < body[0].content.indexOf(older));
          assert.ok(body[0].content.indexOf(older) < body[0].content.indexOf(correction));
          assert.doesNotMatch(body[0].content, /FILE_CLAIM|ASSISTANT_PROPOSAL|AUTOMATIC_CLAIM/);
          return Response.json({ message: { content: 'New recap: work continued.' } });
        },
      });
      assert.ok(summary);
      return { text: summary, source: 'utility-model' };
    },
  });
  assert.ok(requestSent);
  const second = readOllamaBoundary(f.args.cwd, 'fixture');
  assert.ok(second && second.throughSeq > first.throughSeq);
  assert.match(second.summary, /Earlier recorded decision.*New recap/s);
  assert.ok(messages[1].content.includes(opening));
  assert.ok(messages[1].content.indexOf(opening) < messages[1].content.indexOf(older));
  assert.ok(messages[1].content.indexOf(older) < messages[1].content.indexOf(correction));
  assert.match(messages[1].content, /"source":"operator","text":"Correction/);
  assert.doesNotMatch(messages[1].content, /FILE_CLAIM|ASSISTANT_PROPOSAL|AUTOMATIC_CLAIM/);
  assert.deepEqual(messages.slice(-3).map(message => message.content), ['retained tail', 'retained answer', 'current input']);
  const replayed = f.prepare();
  await compactDurableOllama({ ...f.args, messages: replayed });
  assert.deepEqual(replayed, messages);
});

test('a cut defers without summarizing when even its first execution cannot preserve the original input', async () => {
  const f = fixture();
  Object.assign(f.events[0], { content: '文字'.repeat(6000), ollamaOperatorInput: true });
  const messages = f.prepare();
  const raw = JSON.stringify(messages);
  await compactDurableOllama({ ...f.args, forced: true, messages });
  assert.equal(f.summaries(), 0);
  assert.equal(readOllamaBoundary(f.args.cwd, 'fixture'), null);
  assert.equal(JSON.stringify(messages), raw);
  assert.ok(f.notices.some(notice => notice.includes('continuity budget')));
});
