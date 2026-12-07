import assert from 'node:assert/strict';
import test from 'node:test';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import type { WorkerConfig } from '@arco/shared';
import { AcpJsonRpcClient } from '../acp/acpJsonRpc.js';
import { CursorPrintProvider } from './print.js';
import { CursorAcpWorker } from './worker.js';
import { installAgyFixture } from '../fixtures/agyFixture.js';
const config={provider:'cursor',model:'auto',effort:'low'} as WorkerConfig;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('ACP preserves UTF-8 at every byte split in text and filenames',()=>{
 const frame=Buffer.from(JSON.stringify({jsonrpc:'2.0',method:'fixture',params:{text:'café 日本語',file:'résumé.ts'}})+'\n');
 for(let split=1;split<frame.length;split++){
  const stdin=new PassThrough(),stdout=new PassThrough();const rpc=new AcpJsonRpcClient(stdin,stdout);let result:any;
  rpc.on('notification',n=>{result=n.params;});stdout.write(frame.subarray(0,split));stdout.write(frame.subarray(split));
  assert.deepEqual(result,{text:'café 日本語',file:'résumé.ts'});rpc.close();
 }
});

test('ACP answers a permission request with a string JSON-RPC id', async () => {
 const stdin = new PassThrough(), stdout = new PassThrough();
 const rpc = new AcpJsonRpcClient(stdin, stdout); let reply = '';
 stdin.on('data', chunk => { reply += chunk.toString(); });
 rpc.onRequest = () => ({ outcome: { outcome: 'cancelled' } });
 stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 'permission-1', method: 'session/request_permission', params: {} }) + '\n');
 await tick();
 assert.deepEqual(JSON.parse(reply), { jsonrpc: '2.0', id: 'permission-1', result: { outcome: { outcome: 'cancelled' } } });
 rpc.close();
});

test('print mode decodes streamed multibyte text without changing result or deltas',t=>{
 const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
 t.mock.method(childProcess,'spawn',()=>child);syncBuiltinESMExports();
 try{const proc=CursorPrintProvider.create('fixture',config);const chunks:string[]=[];let result:any;proc.on('text',t=>chunks.push(t));proc.on('result',r=>{result=r;});proc.spawn('fixture');
 const text='café 日本語';const buf=Buffer.from(text);for(const byte of buf)child.stdout.write(Buffer.from([byte]));child.emit('exit',0,null);child.emit('close',0,null);
 assert.equal(chunks.join(''),text);assert.equal(result.text,text);
 }finally{t.mock.restoreAll();syncBuiltinESMExports();}
});
test('cancelled Cursor compression settles its cancellation timer before a later turn',async(t)=>{
 t.mock.timers.enable({apis:['setTimeout']});const worker=new CursorAcpWorker('fixture',config,undefined);const w=worker as any;let release!:(value:any)=>void;let kills=0;
 Object.assign(w,{bootstrapped:true,sessionId:'session',rpc:{request:()=>new Promise(resolve=>{release=resolve;}),notify:()=>{}},applyModelIfChanged:async()=>{},hardKill:()=>{kills++;}});
 const compact=worker.compressConversation();await tick();let cancelled=false;const cancel=worker.cancelCurrentTurn().then(()=>{cancelled=true;});
 release({stopReason:'cancelled'});await compact;await tick();assert.equal(cancelled,true);
 w.turnActive=true;t.mock.timers.tick(5001);await cancel;assert.equal(kills,0);assert.equal(w.turnActive,true);
});

test('ACP permissions wait for a decision, respect skip-permissions and refuse the identified scheduler', async () => {
 const { requestAcpPermission, resolveAcpPermission, cancelAcpPermissions } = await import('../acp/permissionGate.js');
 const options = [{ kind: 'allow_once', optionId: 'yes' }, { kind: 'reject_once', optionId: 'no' }];
 const params = { toolCall: { title: 'Run command', rawInput: { command: 'printf fixture' } }, options };
 assert.deepEqual(await requestAcpPermission('fixture', params, true), { outcome: { outcome: 'selected', optionId: 'yes' } });
 assert.deepEqual(await requestAcpPermission('fixture', { toolCall: { name: 'schedule', title: 'Set timer' }, options }, true), { outcome: { outcome: 'selected', optionId: 'no' } });
 assert.deepEqual(await requestAcpPermission('fixture', { toolCall: { toolName: 'schedule', title: 'Set timer' }, options }), { outcome: { outcome: 'selected', optionId: 'no' } });
 let settled = false;
 const blocked = requestAcpPermission('fixture', params).then(value => { settled = true; return value; });
 await tick(); assert.equal(settled, false);
 assert.equal(resolveAcpPermission('fixture', 'unknown', 'approve', false), false);
 cancelAcpPermissions('fixture');
 assert.deepEqual(await blocked, { outcome: { outcome: 'selected', optionId: 'no' } });
});

test('ACP does not treat a descriptive Git tool title as a scheduler', async () => {
 const { requestAcpPermission } = await import('../acp/permissionGate.js');
 const toolCall = { kind: 'execute', title: "git commit -m 'Document the fixture schedule'" };
 const options = [{ kind: 'allow_once', optionId: 'yes' }, { kind: 'reject_once', optionId: 'no' }];
 assert.deepEqual(await requestAcpPermission('fixture', { toolCall, options }, true), { outcome: { outcome: 'selected', optionId: 'yes' } });
});

test('ACP sends free-form inputs from an unknown operation through the normal SAFE gate', async () => {
 const { requestAcpPermission, cancelAcpPermissions } = await import('../acp/permissionGate.js');
 const toolCall = { title: 'Send message', rawInput: { content: 'Read the cron and automation guide.' } };
 const options = [{ kind: 'allow_once', optionId: 'yes' }, { kind: 'reject_once', optionId: 'no' }];
 let settled = false;
 const result = requestAcpPermission('fixture', { toolCall, options }).then(value => { settled = true; return value; });
 try {
  await tick();
  assert.equal(settled, false);
 } finally { cancelAcpPermissions('fixture'); }
 assert.deepEqual(await result, { outcome: { outcome: 'selected', optionId: 'no' } });
});

// A stopped agy child can hold its working folder for a moment on Windows, so removal retries and
// names the folder if it still cannot be removed.
function removeFixture(rmSync: (path: string, options: object) => void, dir: string) {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 }); }
  catch (error) { console.error('fixture folder still in use:', dir, error); throw error; }
}

test('stopping an Antigravity turn ends the ACP child process', async t => {
 const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
 const { tmpdir } = await import('node:os');
 const { join } = await import('node:path');
 const { AntigravityProvider } = await import('../antigravity/index.js');
 const dir = mkdtempSync(join(tmpdir(), 'arco-agy-stop-'));
 const root = join(dir, 'state'); mkdirSync(root);
 // The turn probes `agy --version` before it starts ACP; answer that at once.
 const fixturePath = installAgyFixture(dir, "if (process.argv[2] === '--version') console.log('1.0.0'); else setTimeout(() => {}, 30000);\n");
 const priorPath = process.env.PATH, priorHome = process.env.ARCO_HOME;
 process.env.PATH = fixturePath; process.env.ARCO_HOME = root;
 let pid: number | undefined;
 t.after(() => { process.env.PATH = priorPath; process.env.ARCO_HOME = priorHome; if (pid) { try { process.kill(pid, 'SIGKILL'); } catch {} } removeFixture(rmSync, dir); });
 const proc = AntigravityProvider.create('fixture', { provider: 'antigravity-cli', model: 'gemini-fixture', effort: 'low', cwd: dir, workflowId: 'fixture', interactionMode: 'agent', antigravityInteractive: true });
 proc.on('error', () => {}); proc.spawn('fixture');
 const deadline = Date.now() + 5000;
 while (!proc.pid && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
 pid = proc.pid; assert.ok(pid, 'ACP process started');
 proc.kill();
 const alive = () => { try { process.kill(pid!, 0); return true; } catch { return false; } };
 while (alive() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
 assert.equal(alive(), false, 'ACP process exits after STOP');
});

test('Antigravity does not stream session-load history as a new answer', async t => {
 const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
 const { tmpdir } = await import('node:os');
 const { join } = await import('node:path');
 const { AntigravityProvider } = await import('../antigravity/index.js');
 const dir = mkdtempSync(join(tmpdir(), 'arco-agy-replay-')); const root = join(dir, 'state'); mkdirSync(root);
 const fixturePath = installAgyFixture(dir, `const rl=require('readline').createInterface({input:process.stdin});const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');rl.on('line',line=>{const m=JSON.parse(line);if(m.method==='session/load'){send({jsonrpc:'2.0',method:'session/update',params:{update:{sessionUpdate:'agent_message_chunk',content:{text:'old answer'}}}});send({jsonrpc:'2.0',id:m.id,result:{sessionId:'fixture',configOptions:[{id:'model',options:[{value:'gemini-fixture'}]},{id:'mode',options:[{value:'default'}]}]}})}else if(m.method==='session/prompt'){send({jsonrpc:'2.0',method:'session/update',params:{update:{sessionUpdate:'agent_message_chunk',content:{text:'new answer'}}}});send({jsonrpc:'2.0',id:m.id,result:{stopReason:'end_turn'}})}else send({jsonrpc:'2.0',id:m.id,result:{}})});`);
 const priorPath = process.env.PATH, priorHome = process.env.ARCO_HOME; process.env.PATH = fixturePath; process.env.ARCO_HOME = root;
 t.after(() => { process.env.PATH = priorPath; process.env.ARCO_HOME = priorHome; removeFixture(rmSync, dir); });
 const proc = AntigravityProvider.create('fixture', { provider:'antigravity-cli',model:'gemini-fixture',effort:'low',cwd:dir,workflowId:'fixture',interactionMode:'agent',antigravityInteractive:true,resumeSessionId:'fixture' });
 const chunks: string[] = []; proc.on('text', text => chunks.push(text));
 const result = new Promise<void>((resolve, reject) => { proc.once('result', () => resolve()); proc.once('error', reject); });
 proc.spawn('next'); await result; assert.deepEqual(chunks, ['new answer']);
});

test('Antigravity offers ICO recovery for structured errors or a standalone warning', { timeout: 10000 }, async t => {
  const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { AntigravityProvider } = await import('../antigravity/index.js');
  const dir = mkdtempSync(join(tmpdir(), 'arco-agy-icon-'));
  const root = join(dir, 'state');
  mkdirSync(root);
  const rejection = 'Unsupported mime type: image/x-icon in contents.function_response.inline_data.';
  const warning = '\n⚠ INVALID_ARGUMENT (code 400): ' + rejection +
    ' Only image/*, text/*, video/*, audio/*, and document MIME types are supported in function response parts.\n';
  const fixturePath = installAgyFixture(dir, `
    if (process.argv[2] === '--version') { console.log('1.5.25'); process.exit(0); }
    const rl = require('node:readline').createInterface({ input: process.stdin });
    const send = data => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\\n');
    rl.on('line', line => {
      const m = JSON.parse(line);
      if (m.method === 'session/load') return send({ id: m.id, result: { sessionId: 'previous', configOptions: [
        { id: 'model', options: [{ value: 'gemini-fixture' }] },
        { id: 'mode', options: [{ value: 'default' }] },
      ] } });
      if (m.method !== 'session/prompt') return send({ id: m.id, result: {} });
      const prompt = m.params.prompt[0].text;
      if (prompt === 'structured') return send({ id: m.id, error: { code: -32603, message: ${JSON.stringify(rejection)} } });
      const warning = ${JSON.stringify(warning)};
      const chunks = prompt.startsWith('Explain this example')
        ? ['The example error is quoted below:', warning, 'The icon format was rejected.']
        : [warning.slice(0, 25), warning.slice(25)];
      for (const text of chunks) {
        send({ method: 'session/update', params: { sessionId: 'previous',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
        } });
      }
      send({ id: m.id, result: { stopReason: 'end_turn' } });
    });
  `);
  const priorPath = process.env.PATH, priorHome = process.env.ARCO_HOME;
  process.env.PATH = fixturePath;
  process.env.ARCO_HOME = root;
  t.after(() => {
    process.env.PATH = priorPath;
    if (priorHome === undefined) delete process.env.ARCO_HOME;
    else process.env.ARCO_HOME = priorHome;
    removeFixture(rmSync, dir);
  });
  const turn = async (prompt: string) => {
    const worker = AntigravityProvider.create('fixture', {
      provider: 'antigravity-cli', model: 'gemini-fixture', effort: 'low', cwd: dir,
      workflowId: 'fixture', interactionMode: 'agent', antigravityInteractive: true, resumeSessionId: 'previous',
    });
    const notices: string[] = [];
    const chunks: string[] = [];
    worker.on('system_notice', notice => notices.push(notice));
    worker.on('text', text => chunks.push(text));
    const error = await new Promise<string | undefined>(resolve => {
      worker.once('result', () => resolve(undefined));
      worker.once('error', resolve);
      worker.spawn(prompt);
    });
    return { notices, text: chunks.join(''), error };
  };
  const settled = await turn('continue');
  assert.equal(settled.text, warning);
  assert.equal(settled.error, undefined);
  assert.equal(settled.notices.length, 1);
  assert.match(settled.notices[0], /If this inline ICO warning keeps appearing, use HANDOFF > ORIGINAL WORKER > ROTATE.*Arco's read_file/);
  const rejected = await turn('structured');
  assert.equal(rejected.error, 'JSON-RPC session/prompt failed: ' + rejection);
  assert.deepEqual(rejected.notices, settled.notices);
  const repeated = await turn(warning + 'What happened here?');
  assert.equal(repeated.text, warning);
  assert.deepEqual(repeated.notices, settled.notices);
  const explanation = await turn('Explain this example: ' + warning);
  assert.equal(explanation.text, 'The example error is quoted below:' + warning + 'The icon format was rejected.');
  assert.deepEqual(explanation.notices, []);
});

test('Antigravity returns an operator answer to the active ACP turn', { timeout: 10000 }, async t => {
 const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
 const { tmpdir } = await import('node:os');
 const { join } = await import('node:path');
 const { AntigravityProvider } = await import('../antigravity/index.js');
 const { pendingOperatorQuestions, replyToOperatorQuestion, setOperatorQuestionPublisher } = await import('../codex-appserver/operatorQuestions.js');
 const dir = mkdtempSync(join(tmpdir(), 'arco-agy-question-'));
 const root = join(dir, 'state');
 mkdirSync(root);
 const fixturePath = installAgyFixture(dir, `
   const assert = require('node:assert/strict');
   if (process.argv[2] === '--version') { console.log('1.5.21'); process.exit(0); }
   const rl = require('node:readline').createInterface({ input: process.stdin });
   const send = msg => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
   let promptId;
   rl.on('line', line => {
     const m = JSON.parse(line);
     if (m.method === 'initialize') assert.ok(m.params.clientCapabilities.elicitation.form);
     if (m.method === 'session/new') return send({ id: m.id, result: { sessionId: 'session', configOptions: [
       { id: 'model', options: [{ value: 'gemini-fixture' }] }, { id: 'mode', options: [{ value: 'default' }] },
     ] } });
     if (m.method === 'session/prompt') {
       promptId = m.id;
       return send({ id: 'format', method: 'elicitation/create', params: { sessionId: 'session', mode: 'form', message: 'Which format?',
         requestedSchema: { type: 'object', required: ['format'], properties: {
           format: { type: 'string', oneOf: [{ title: 'Table', const: 'table' }] }, format_other: { type: 'string' },
         } },
       } });
     }
     if (m.id === 'format') {
       assert.deepEqual(m.result, { action: 'accept', content: { format: 'table' } });
       return send({ id: promptId, result: { stopReason: 'end_turn' } });
     }
     send({ id: m.id, result: {} });
   });`);
 const priorPath = process.env.PATH, priorHome = process.env.ARCO_HOME;
 process.env.PATH = fixturePath;
 process.env.ARCO_HOME = root;
 const worker = AntigravityProvider.create('fixture', { provider: 'antigravity-cli', model: 'gemini-fixture', effort: 'low', cwd: dir, workflowId: 'gemini-question', interactionMode: 'agent', antigravityInteractive: true });
 t.after(() => {
   worker.kill();
   setOperatorQuestionPublisher(() => {});
   process.env.PATH = priorPath;
   process.env.ARCO_HOME = priorHome;
   removeFixture(rmSync, dir);
 });
 const result = new Promise<void>((resolve, reject) => { worker.once('result', () => resolve()); worker.on('error', reject); });
 const pending = new Promise<string>((resolve, reject) => {
   setOperatorQuestionPublisher((_workflowId, state) => { if (state.status === 'pending') resolve(state.requestId); });
   worker.once('error', reject);
 });
 worker.spawn('Ask the question.');
 const requestId = await pending;
 const [question] = pendingOperatorQuestions('gemini-question');
 assert.equal(question.provider, 'antigravity-cli');
 assert.deepEqual(question.questions.map(q => q.optional), [false, true]);
 assert.equal(worker.status, 'running');
 assert.deepEqual(await replyToOperatorQuestion('gemini-question', requestId, { format: ['Table'] }), { ok: true });
 await result;
 assert.deepEqual(pendingOperatorQuestions('gemini-question'), []);
});

test('Antigravity refuses noninteractive, non-Gemini and Arco-home launches', async t => {
 const { AntigravityProvider } = await import('../antigravity/index.js');
 const { mkdtempSync, rmSync } = await import('node:fs');
 const { tmpdir } = await import('node:os');
 const { join } = await import('node:path');
 const home = mkdtempSync(join(tmpdir(), 'arco-agy-home-')), previous = process.env.ARCO_HOME;
 process.env.ARCO_HOME = home;
 t.after(() => { if (previous === undefined) delete process.env.ARCO_HOME; else process.env.ARCO_HOME = previous; rmSync(home, { recursive: true, force: true }); });
 const base = { provider:'antigravity-cli', model:'gemini-fixture', effort:'low', cwd:home, workflowId:'fixture', interactionMode:'agent', antigravityInteractive:true } as WorkerConfig;
 const failure = async (config: WorkerConfig) => {
   const proc = AntigravityProvider.create('fixture', config);
   const error = new Promise<string>(resolve => proc.once('error', resolve)); proc.spawn('fixture');
   return error;
 };
 assert.match(await failure({ ...base, antigravityInteractive:false }), /interactive/);
 assert.match(await failure({ ...base, model:'claude-fixture' }), /Gemini/);
 assert.match(await failure({ ...base, antigravityHandoffWriter: true, sandbox: 'read-only', resumeSessionId: 'earlier' }), /handoff/);
 assert.match(await failure(base), /Arco home/);
});

test('Antigravity sends the submitted text and attachment without Arco prompt instructions', async t => {
 const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
 const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
 const { AntigravityProvider } = await import('../antigravity/index.js');
 const dir = mkdtempSync(join(tmpdir(), 'arco-agy-prompt-')), root = join(dir, 'state'); mkdirSync(root);
 const attachment = join(dir, 'note.txt'), capture = join(dir, 'prompt.json'); writeFileSync(attachment, 'ATTACHMENT CONTENT');
 const fixturePath = installAgyFixture(dir, `const fs=require('fs');const rl=require('readline').createInterface({input:process.stdin});rl.on('line',line=>{const m=JSON.parse(line);let result={};if(m.method==='session/new')result={sessionId:'s',configOptions:[{id:'model',options:[{value:'gemini-fixture'}]},{id:'mode',options:[{value:'default'}]}]};if(m.method==='session/prompt'){fs.writeFileSync(${JSON.stringify(capture)},JSON.stringify(m.params.prompt));result={stopReason:'end_turn'}};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n')});`);
 const priorPath=process.env.PATH, priorHome=process.env.ARCO_HOME;process.env.PATH=fixturePath;process.env.ARCO_HOME=root;
 t.after(()=>{process.env.PATH=priorPath;process.env.ARCO_HOME=priorHome;removeFixture(rmSync, dir);});
 const { WorkerManager } = await import('../../workers/WorkerManager.js');
 const manager = new WorkerManager();
 const result = await manager.spawn({id:'fixture',task:'  OPERATOR TEXT\n',provider:'antigravity-cli',model:'gemini-fixture',effort:'low',appendSystemPrompt:'HIDDEN ARCO INSTRUCTIONS'} as any,()=>{}, {cwd:dir,workflowId:'prompt-fixture',interactionMode:'agent',antigravityInteractive:true,outputStyle:'terse',attachments:[attachment]});
 assert.equal(result.error, undefined);
 const sent=JSON.parse(readFileSync(capture,'utf8'));assert.equal(sent[0].text,'  OPERATOR TEXT\n');assert.match(sent[1].text,/ATTACHMENT CONTENT/);assert.doesNotMatch(JSON.stringify(sent),/HIDDEN ARCO INSTRUCTIONS/);
});

test('Antigravity gives interactive sessions scoped MCP and keeps the handoff writer noninteractive', { timeout: 10000 }, async t => {
 const { mkdtempSync, mkdirSync, readFileSync, rmSync } = await import('node:fs');
 const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
 const { AntigravityProvider } = await import('../antigravity/index.js');
 const dir=mkdtempSync(join(tmpdir(),'arco-agy-mcp-')), root=join(dir,'state');mkdirSync(root);const capture=join(dir,'sessions.jsonl');
 const fixturePath = installAgyFixture(dir, `
   const assert = require('node:assert/strict');
   const fs = require('node:fs');
   const writer = process.argv.includes('--agent');
   if (process.argv[2] === '--version') { console.log('1.5.21'); process.exit(0); }
   const rl = require('node:readline').createInterface({ input: process.stdin });
   const send = msg => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
   let promptId;
   rl.on('line', line => {
     const m = JSON.parse(line);
     if (writer && m.method === 'initialize') assert.deepEqual(m.params.clientCapabilities, {});
     if (writer && m.method === 'session/prompt') {
       promptId = m.id;
       send({ id: 'permission', method: 'session/request_permission', params: { sessionId: 's' } });
       return send({ id: 'question', method: 'elicitation/create', params: {
         sessionId: 's', mode: 'form', message: 'Which format?',
         requestedSchema: { type: 'object', properties: { format: { type: 'string' } } },
       } });
     }
     if (m.id === 'permission') {
       assert.deepEqual(m.result, { outcome: { outcome: 'cancelled' } });
       return;
     }
     if (m.id === 'question') {
       assert.equal(m.error?.code, -32601);
       return send({ id: promptId, result: { stopReason: 'end_turn' } });
     }
     let result = {};
     if (m.method === 'session/new' || m.method === 'session/load') {
       fs.appendFileSync(${JSON.stringify(capture)}, JSON.stringify({ method: m.method, params: m.params }) + '\\n');
       result = { sessionId: 's', configOptions: [
         { id: 'model', options: [{ value: 'gemini-fixture' }] }, { id: 'mode', options: [{ value: 'default' }] },
       ] };
     }
     if (m.method === 'session/prompt') result = { stopReason: 'end_turn' };
     send({ id: m.id, result });
   });
 `);
 const priorPath=process.env.PATH,priorHome=process.env.ARCO_HOME;process.env.PATH=fixturePath;process.env.ARCO_HOME=root;
 t.after(()=>{process.env.PATH=priorPath;process.env.ARCO_HOME=priorHome;removeFixture(rmSync, dir);});
 for(const resumeSessionId of [undefined,'previous']){const proc=AntigravityProvider.create('fixture',{provider:'antigravity-cli',model:'gemini-fixture',effort:'low',cwd:dir,workflowId:'mcp-fixture',interactionMode:'agent',antigravityInteractive:true,resumeSessionId} as WorkerConfig);const done=new Promise<void>((resolve,reject)=>{proc.once('result',()=>resolve());proc.once('error',reject)});proc.spawn('hello');await done;}
 const writer = AntigravityProvider.create('writer', { provider: 'antigravity-cli', model: 'gemini-fixture', effort: 'low',
   cwd: dir, workflowId: 'writer-fixture', sandbox: 'read-only', antigravityHandoffWriter: true });
 const written = new Promise<void>((resolve, reject) => { writer.once('result', resolve); writer.once('error', reject); });
 writer.spawn('Summarize the supplied transcript.'); await written;
 const rows=readFileSync(capture,'utf8').trim().split('\n').map(line => JSON.parse(line));const summary = rows.pop(); assert.equal(summary.method, 'session/new'); assert.deepEqual(summary.params.mcpServers, []); assert.notEqual(summary.params.cwd, dir);
 assert.deepEqual(rows.map((r:any)=>r.method),['session/new','session/load']);for(const row of rows){assert.equal(row.params.mcpServers.length,1);assert.equal(row.params.mcpServers[0].type,'http');assert.match(row.params.mcpServers[0].url,/\/mcp\/[0-9a-f]{32}$/);}
});
