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
const { compactDurableOllama, MAX_CONTINUITY_BYTES }=await import('./ollamaDurableCompaction.js');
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
// Insert one completed execution before the active input.
function addTurn(f: ReturnType<typeof fixture>, content: string, text: string, operator = true) {
 const active=f.events.pop()!;const id=`extra-${f.events.length}`;
 const push=(e:object)=>{const seq=f.events.length+1;f.events.push({workflowId:'fixture',seq,...e} as OllamaHistoryEvent);return seq;};
 const input=push({type:'user_message_echo',content,ollamaReplayInput:true,ollamaOperatorInput:operator});
 push({type:'primary_turn_started',ollamaExecutionId:id,ollamaInputSeqs:[input]});
 push({type:'primary_text',phase:'passthrough',text,ollamaExecutionId:id});
 push({type:'primary_complete',ollamaExecutionId:id});push({type:'primary_turn_ended',ollamaExecutionId:id});
 const {seq:_seq,...rest}=active;f.args.context.activeInputSeqs[0]=push(rest);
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
 // A completed turn after the failed attempt re-arms auto-compaction once.
 addTurn(bad,'next request','next answer '.repeat(100));
 await compactDurableOllama({...bad.args,messages:bad.prepare()});
 assert.equal(bad.summaries(),1,bad.notices.join(" / "));assert.ok(readOllamaBoundary(bad.args.cwd,'fixture'));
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

test('manual COMPACT keeps a middle correction and prior recaps across repeated bounded cuts', async (t) => {
  const f = fixture(40);
  const middle = 'Standing correction: always keep the teal label.';
  for (const event of f.events) {
    if (event.type !== 'user_message_echo' || !event.content.startsWith('prompt ')) continue;
    const prompt = event.content.split(' ').slice(0, 2).join(' ');
    event.content = prompt + ' ' + (prompt === 'prompt 10' ? middle + ' ' : '') + 'word '.repeat(51);
    event.ollamaOperatorInput = true;
  }
  const { patchSettings, readSettings, writeSettings } = await import('../settings.js');
  const original = await readSettings();
  t.after(() => writeSettings(original));
  const model = 'fixture:latest';
  const other = 'http://other.invalid';
  const selected = 'http://selected.invalid';
  await patchSettings({ ollama: {
    backends: [{ baseUrl: other, label: 'other' }, { baseUrl: selected, label: 'selected' }],
    modelHostMap: { fixture: ['selected'] },
    compaction: { enabled: false, keepLast: 2 },
  } });
  const endpoints: string[] = [];
  let loaded = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const endpoint = new URL(url);
    if (endpoint.pathname === '/api/tags') return Response.json({ models: [{ name: model }] });
    assert.equal(endpoint.origin, selected);
    endpoints.push(endpoint.pathname);
    if (endpoint.pathname === '/api/show') return Response.json({
      model_info: { 'general.architecture': 'fixture', 'fixture.context_length': 32768 },
    });
    assert.equal(endpoint.pathname, '/api/ps');
    return Response.json({ models: loaded ? [{ name: model, context_length: 16_384 }] : [] });
  });
  const worker = new OllamaWorkerProcess('fixture', {
    provider: 'ollama', model, effort: 'medium', cwd: f.args.cwd,
    workflowId: 'fixture', ollamaReplay: { ...f.args.context, activeInputSeqs: [] },
  } as WorkerConfig);
  const chunks: string[] = [];
  let oversized = false;
  t.mock.method(worker as unknown as { produceCompactionSummary: (chunk: Array<{ content: string }>) => Promise<{text: string; source: string}> }, 'produceCompactionSummary', async (chunk: Array<{ content: string }>) => {
    const text = chunk.map(message => message.content).join('');
    assert.ok(Buffer.byteLength(text) <= 6_050);
    chunks.push(text);
    // Like a utility model, restate operator corrections seen in the chunk.
    const corrections = text.includes(middle) ? ' ' + middle : '';
    return { text: oversized ? 'recap detail '.repeat(1500) : `manual summary chunk ${chunks.length}${corrections}`, source: 'fixture' };
  });
  const compact = () => worker.compactSettledHistory(new AbortController().signal, f.args.emit);

  await compact();
  assert.deepEqual(endpoints, ['/api/show', '/api/ps']);
  assert.equal(readOllamaBoundary(f.args.cwd, 'fixture'), null);
  assert.ok(f.notices.some(notice => notice.includes('window is unknown') && !notice.includes('%')));
  assert.equal(chunks.length, 0);

  loaded = true;
  await compact();
  const saved = readOllamaBoundary(f.args.cwd, 'fixture');
  assert.ok(saved);
  assert.ok(chunks.length > 1);
  assert.ok(chunks[0].includes('prompt 0'));
  assert.ok(chunks.at(-1)?.includes('answer 38'));
  assert.ok(!chunks.join('').includes('answer 39'));
  assert.equal(f.notices.filter(notice => notice.startsWith('ollama_compacted:')).length, 1);
  assert.match(f.notices.at(-1)!, /Estimated history: .* → .* tokens/);
  // Add unrelated completed work after the first cut. The mid-history
  // correction must stay in the rendered seed even after it ages out of the tail.
  const active = f.events.pop()!;
  const push = (event: object) => {
    const seq = f.events.length + 1;
    f.events.push({ workflowId: 'fixture', seq, ...event } as OllamaHistoryEvent);
    return seq;
  };
  for (let i = 0; i < 3; i++) {
    const ollamaExecutionId = `more-${i}`;
    const seq = push({ type: 'user_message_echo', content: `Unrelated update ${i}`, ollamaReplayInput: true, ollamaOperatorInput: true });
    push({ type: 'primary_turn_started', ollamaExecutionId, ollamaInputSeqs: [seq] });
    push({ type: 'primary_text', phase: 'passthrough', text: 'other evidence '.repeat(500), ollamaExecutionId });
    push({ type: 'primary_complete', ollamaExecutionId });
    push({ type: 'primary_turn_ended', ollamaExecutionId });
  }
  // Oversized recap pieces used to defer forever; they now roll into one
  // bounded recap that still opens with the earlier notes.
  oversized = true;
  await compact();
  const second = readOllamaBoundary(f.args.cwd, 'fixture');
  assert.ok(second && second.throughSeq > saved.throughSeq);
  assert.ok(second.summary.startsWith(saved.summary));
  assert.ok(Buffer.byteLength(JSON.stringify(second.summary)) <= MAX_CONTINUITY_BYTES);
  assert.match(f.notices.at(-1)!, /^ollama_compacted: .*rolled into one bounded recap/);
  f.args.context.activeInputSeqs[0] = push({ ...active, seq: f.events.length + 1 });
  f.args.context.policy.enabled = false;
  const next = f.prepare();
  await compactDurableOllama({ ...f.args, messages: next, window: 16_384 });
  const seed = next.find(message => message.content.includes('manual summary'));
  assert.match(seed?.content ?? '', /prompt 0/);
  assert.match(seed?.content ?? '', /prompt 38/);
  assert.ok(seed?.content.includes(middle));
  assert.ok(Buffer.byteLength(seed!.content) <= MAX_CONTINUITY_BYTES);
  assert.ok(next.some(message => message.content.startsWith('other evidence')));
  assert.equal(next.at(-1)?.content, 'current input');
  assert.deepEqual(readOllamaBoundary(f.args.cwd, 'fixture'), second);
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

test('an operator input larger than the continuity budget is condensed and summarized instead of blocking COMPACT', async () => {
  const f = fixture();
  const huge = 'TASK_HEAD ' + '文字'.repeat(6000);
  Object.assign(f.events[0], { content: huge, ollamaOperatorInput: true });
  const events = JSON.stringify(f.events);
  let evidence = '';
  const messages = f.prepare();
  await compactDurableOllama({ ...f.args, forced: true, messages,
    summarize: async older => { evidence = older.map(message => message.content).join('\n'); return { text: 'synthetic summary', source: 'fixture' }; } });
  assert.ok(readOllamaBoundary(f.args.cwd, 'fixture'));
  assert.ok(evidence.includes(huge), 'the full input reaches the summarizer');
  const seed = messages.find(message => message.content.includes('synthetic summary'))!;
  assert.ok(Buffer.byteLength(seed.content) <= MAX_CONTINUITY_BYTES);
  assert.match(seed.content, /"source":"operator","text":"TASK_HEAD [^"]*","sequence":1,"clippedFromBytes":36010/);
  assert.equal(JSON.stringify(f.events), events);
});

test('repeated compactions roll more than 16 KB of operator inputs and recaps into one bounded seed', async () => {
  const f = fixture(2);
  const task = 'TASK: build the report exporter. ';
  for (const event of f.events) if (event.type === 'user_message_echo') event.ollamaOperatorInput = true;
  Object.assign(f.events[0], { content: task + 'detail '.repeat(300) });
  let consolidated = 0, cumulative = 0, rounds = 0;
  const window = 40_000;
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < 6; i++) addTurn(f, `round ${round} directive ${i} ` + 'directive '.repeat(200), `answer ${round}.${i} ` + 'text '.repeat(150));
    const correction = `Correction ${round}: use plan ${round}.`;
    addTurn(f, correction, 'acknowledged');
    addTurn(f, 'recent request', 'recent answer');
    const before = readOllamaBoundary(f.args.cwd, 'fixture');
    const events = JSON.stringify(f.events);
    const messages = f.prepare();
    await compactDurableOllama({ ...f.args, window, forced: true, messages,
      summarize: async () => ({ text: `round ${round} recap ` + 'note '.repeat(1000), source: 'fixture' }),
      consolidate: async (recap, budget) => { consolidated++; assert.ok(budget < recap.length); return `consolidated recap through round ${round}`; } });
    const saved = readOllamaBoundary(f.args.cwd, 'fixture');
    assert.ok(saved && saved.throughSeq > (before?.throughSeq ?? 0), `round ${round} must compact: ${f.notices.join(" / ")}`);
    assert.equal(f.notices.some(n => n.includes('continuity budget')), false);
    const seed = messages.find(message => message.content.startsWith('[Arco auto-compaction]'))!;
    assert.ok(Buffer.byteLength(seed.content) <= MAX_CONTINUITY_BYTES);
    assert.ok(seed.content.includes(task), 'the first operator input stays in the seed');
    assert.ok(seed.content.includes(`"source":"operator","text":"${correction}"`), 'the newest correction stays verbatim');
    assert.equal(JSON.stringify(f.events), events);
    rounds++;
  }
  for (const event of f.events) if (event.type === 'user_message_echo') cumulative += Buffer.byteLength(event.content);
  assert.ok(cumulative > 16_000 * 2);
  assert.equal(rounds, 4);
  assert.ok(consolidated >= 3);
  assert.match(readOllamaBoundary(f.args.cwd, 'fixture')!.summary, /^consolidated recap through round 3/);
});

test('auto-compaction shrinks the retained tail when recent messages hold the context', async () => {
  const f = fixture(8);
  f.args.config = { ...f.args.config, keepLastMessages: 10 };
  const answers = f.events.filter(event => event.type === 'primary_text');
  answers.slice(3).forEach((event, index) => Object.assign(event, { text: `big answer ${index + 3} ` + 'big '.repeat(600) }));
  const events = JSON.stringify(f.events);
  const messages = f.prepare();
  const used = f.args.estimate(messages);
  assert.ok(used / 9000 > 0.5);
  await compactDurableOllama({ ...f.args, messages, window: 9000 });
  const saved = readOllamaBoundary(f.args.cwd, 'fixture');
  assert.ok(saved, 'a full-size tail must not block the cut');
  assert.equal(saved.foldedCount, 12);
  assert.ok(f.notices.at(-1)!.includes('Kept only the last'));
  assert.ok(f.args.estimate(messages) < 9000 * 0.45);
  assert.ok(messages.some(message => message.content.startsWith('big answer 6')));
  assert.ok(messages.some(message => message.content.startsWith('big answer 7')));
  assert.ok(!messages.some(message => message.content.startsWith('big answer 5')));
  assert.equal(messages.at(-1)?.content, 'current input');
  assert.equal(JSON.stringify(f.events), events);
});

test('turn-start auto-compaction recovers an over-window history through chunked rolling summaries', async () => {
  const f = fixture(30);
  const { estimatePromptTokens } = await import('./ollamaTokens.js');
  const config = { provider: 'ollama', model: 'fixture', effort: 'medium', cwd: f.args.cwd, workflowId: 'fixture', ollamaReplay: f.args.context } as WorkerConfig;
  const worker = new OllamaWorkerProcess('fixture', config) as unknown as { maybeCompactAgent: (...args: unknown[]) => Promise<void>; produceCompactionSummary: (chunk: Array<{ content: string }>) => Promise<{ text: string; source: string }> };
  let chunks = 0;
  worker.produceCompactionSummary = async chunk => {
    chunks++;
    assert.ok(Buffer.byteLength(chunk.map(message => message.content).join('')) <= 6_050);
    return { text: `chunk recap ${chunks} ` + 'detail '.repeat(300), source: 'fixture' };
  };
  const events = JSON.stringify(f.events);
  const messages = f.prepare();
  const window = 4000;
  const used = estimatePromptTokens({ messages });
  assert.ok(used > window * 2, `fixture must exceed the window; saw ${used}`);
  const notices: string[] = [];
  (worker as unknown as { on: (event: string, listener: (notice: string) => void) => void }).on('system_notice', notice => notices.push(notice));
  await worker.maybeCompactAgent(messages, undefined, 'fixture', 'fixture', { numCtx: window });
  const saved = readOllamaBoundary(f.args.cwd, 'fixture');
  assert.ok(saved, notices.join('\n'));
  assert.ok(chunks > 1);
  assert.ok(notices.some(notice => notice === 'Ollama auto-compaction: summarizing history chunk 1.'));
  assert.ok(notices.some(notice => /^ollama_compacted: .*rolled into one bounded recap/.test(notice)));
  assert.ok(Buffer.byteLength(JSON.stringify(saved.summary)) <= saved.continuityBudget!);
  assert.ok(estimatePromptTokens({ messages }) < window * 0.45);
  assert.equal(messages.at(-1)?.content, 'current input');
  assert.equal(JSON.stringify(f.events), events);
});
