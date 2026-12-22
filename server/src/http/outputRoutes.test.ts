import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, opendirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
const sandbox = realpathSync(mkdtempSync(path.join(tmpdir(), 'arco-output-http-')));
const home = path.join(sandbox, 'home'), project = path.join(sandbox, 'project'), otherProject = path.join(sandbox, 'other');
const ids = ['11111111-2222-4333-8444-555555555555', '22222222-3333-4444-8555-666666666666', '33333333-4444-4555-8666-777777777777'];
for (const folder of [path.join(home, 'test-state'), project, otherProject]) mkdirSync(folder, { recursive: true });
process.env.HOME = home; process.env.USERPROFILE = home; process.env.ARCO_HOME = path.join(home, 'test-state');
writeFileSync(path.join(home, 'test-state', 'settings.json'), JSON.stringify({ projects: [project, otherProject] }));
for (const [i, id] of ids.entries()) {
  const root = path.join(i === 1 ? otherProject : project, '.arco', 'workflows', id);
  mkdirSync(path.join(root, 'artifacts'), { recursive: true });
  writeFileSync(path.join(root, 'meta.json'), JSON.stringify({ name: `Producer ${i}` }));
  writeFileSync(path.join(root, 'artifacts', `output-${i}.txt`), `Synthetic ${i}`);
}
const { tryHandleOutputRoutes } = await import('./outputRoutes.js');
const { tryHandleFileContent } = await import('./fileContentRoute.js');
const { tryHandleFileWriteRoutes } = await import('./fileWriteRoutes.js');
const { createCluster, deleteCluster, replaceMember } = await import('../clusterStore.js');
const { workflows, workflowCwds } = await import('../server/state.js');
const { tryHandleImageWriteRoutes } = await import('./imageWriteRoutes.js');
const server = createServer((req, res) => {
  void (async () => {
    if (await tryHandleOutputRoutes(req, res)) return;
    if (await tryHandleImageWriteRoutes(req, res)) return;
    if (await tryHandleFileContent(req, res)) return;
    if (await tryHandleFileWriteRoutes(req, res)) return;
    res.writeHead(404); res.end();
  })();
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); rmSync(sandbox, { recursive: true, force: true }); });
const query = (id: string, cwd = project) => new URLSearchParams({ workflowId: id, cwd });

test('cluster outputs include only its members, retain producer context across projects and exclude Incognito', async () => {
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: ids.slice(0, 2) });
  let res = await fetch(`${base}/api/outputs?clusterId=${cluster.clusterId}`);
  assert.equal(res.status, 200);
  const list = await res.json() as { outputs: Array<{ workflowId: string; cwd: string; producer: string }> };
  assert.deepEqual(new Set(list.outputs.map(o => o.workflowId)), new Set(ids.slice(0, 2)));
  assert.equal(list.outputs.find(o => o.workflowId === ids[1])?.cwd, otherProject);
  assert.ok(list.outputs.every(o => o.producer.length > 0));
  workflows.set(ids[1], { config: { incognito: true } } as never);
  res = await fetch(`${base}/api/outputs?clusterId=${cluster.clusterId}`);
  const privateList = await res.json() as { outputs: Array<{ workflowId: string }> };
  assert.deepEqual(privateList.outputs.map(o => o.workflowId), [ids[0]]);
  assert.equal((await fetch(`${base}/api/outputs?${query(ids[1], otherProject)}`)).status, 400);
  workflows.delete(ids[1]);
});

test('content/download endpoints use indexed identity, safe headers, range and explicit no-clobber transfer', async () => {
  const list = await (await fetch(`${base}/api/outputs?${query(ids[0])}`)).json() as { outputs: Array<{ id: string }> };
  const id = list.outputs[0].id;
  let res = await fetch(`${base}/api/outputs/content?${query(ids[0])}&id=${id}`);
  assert.deepEqual(await res.json(), { type: 'text', content: 'Synthetic 0', size: 11 });
  res = await fetch(`${base}/api/outputs/file?${query(ids[0])}&id=${id}`);
  assert.match(res.headers.get('content-disposition') || '', /^attachment/);
  assert.match(res.headers.get('content-security-policy') || '', /sandbox/);
  assert.equal(await res.text(), 'Synthetic 0');
  res = await fetch(`${base}/api/outputs/file?${query(ids[0])}&id=${id}`, { headers: { Range: 'bytes=0-3' } });
  assert.equal(res.status, 206); assert.equal(await res.text(), 'Synt');
  assert.equal((await fetch(`${base}/api/outputs/content?${query(ids[2])}&id=${id}`)).status, 400);
  const documents = path.join(home, 'Documents'); mkdirSync(documents);
  const copied = path.join(documents, 'copy.txt');
  res = await fetch(`${base}/api/outputs/transfer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: project, workflowId: ids[0], id, destination: copied, action: 'copy' }) });
  assert.equal(res.status, 200); assert.equal(readFileSync(copied, 'utf8'), 'Synthetic 0');
  const protectedDir = path.join(documents, '.arco'); mkdirSync(protectedDir);
  res = await fetch(`${base}/api/outputs/transfer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: project, workflowId: ids[0], id, destination: path.join(protectedDir, 'blocked.txt'), action: 'move' }) });
  assert.equal(res.status, 400); assert.match((await res.json() as { error: string }).error, /protected/i);
  const destination = path.join(otherProject, 'moved.txt');
  const move = () => fetch(`${base}/api/outputs/transfer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: project, workflowId: ids[0], id, destination, action: 'move' }) });
  assert.equal((await move()).status, 200);
  assert.equal(await (await fetch(`${base}/api/outputs/file?${query(ids[0])}&id=${id}`)).text(), 'Synthetic 0');
  writeFileSync(path.join(otherProject, 'collision.txt'), 'existing');
  res = await fetch(`${base}/api/outputs/transfer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: project, workflowId: ids[0], id, destination: path.join(otherProject, 'collision.txt'), action: 'move' }) });
  assert.equal(res.status, 409); assert.equal(readFileSync(destination, 'utf8'), 'Synthetic 0');
});

test('inline artifacts are fetched explicitly and incomplete text-write requests never erase files', async () => {
  const dir = path.join(project, '.arco', 'workflows', ids[0]);
  writeFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ type: 'primary_artifact', kind: 'text', artifactId: 'inline-http', title: 'Inline HTTP', content: 'Explicit inline fixture' }) + '\n');
  const body = await (await fetch(`${base}/api/outputs?${query(ids[0])}`)).json() as { outputs: Array<{ id: string; inline?: { content: string } }> };
  const inline = body.outputs.find(row => row.inline)!;
  assert.equal(inline.inline?.content, '');
  const preview = await (await fetch(`${base}/api/outputs/content?${query(ids[0])}&id=${inline.id}`)).json() as { content: string };
  assert.equal(preview.content, 'Explicit inline fixture');
  const file = body.outputs.find(row => !row.inline)!;
  const missing = await fetch(`${base}/api/outputs/text`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: project, workflowId: ids[0], id: file.id }) });
  assert.equal(missing.status, 400);
  assert.equal(readFileSync(path.join(otherProject, 'moved.txt'), 'utf8'), 'Synthetic 0');
});

test('existing image editor writes index variants after moving outside the producing cwd without authorizing unrelated destinations', async () => {
  const source = path.join(project, '.arco', 'workflows', ids[0], 'artifacts', 'image.png');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  writeFileSync(source, Buffer.from(png, 'base64'));
  const rows = await (await fetch(`${base}/api/outputs?${query(ids[0])}`)).json() as { outputs: Array<{ id: string; path: string }> };
  const original = rows.outputs.find(row => row.path === source)!;
  const moved = path.join(otherProject, 'image-moved.png');
  const move = await fetch(`${base}/api/outputs/transfer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: project, workflowId: ids[0], id: original.id, destination: moved, action: 'move' }) });
  assert.equal(move.status, 200);
  workflowCwds.set(ids[0], project);
  try {
    const variant = path.join(otherProject, 'edited.png');
    const response = await fetch(`${base}/api/image/write`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: '/wrong-active-tab', workflowId: ids[0], sourcePath: moved, path: variant, dataUrl: `data:image/png;base64,${png}` }) });
    assert.equal((await response.json() as { ok: boolean }).ok, true);
    const updated = await (await fetch(`${base}/api/outputs?${query(ids[0])}`)).json() as { outputs: Array<{ id: string; path: string; workflowId: string; derivedFrom?: string; inputPath?: string }> };
    const exported = updated.outputs.find(row => row.path === variant)!;
    assert.equal(exported.workflowId, ids[0]); assert.equal(exported.derivedFrom, original.id); assert.equal(exported.inputPath, moved);
    const outside = path.join(sandbox, 'unapproved.png');
    const denied = await fetch(`${base}/api/image/write`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workflowId: ids[0], sourcePath: moved, path: outside, dataUrl: `data:image/png;base64,${png}` }) });
    assert.equal((await denied.json() as { ok: boolean }).ok, false);
  } finally { workflowCwds.delete(ids[0]); }
});

test('large cluster collections still include outputs from the last producing member', async t => {
  const started = performance.now();
  const members = Array.from({ length: 65 }, (_, i) => `50000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  for (const [i, id] of members.entries()) {
    const root = path.join(project, '.arco', 'workflows', id);
    mkdirSync(path.join(root, 'artifacts'), { recursive: true });
    writeFileSync(path.join(root, 'meta.json'), JSON.stringify({ name: `Member ${i}` }));
    if (i === 64) writeFileSync(path.join(root, 'artifacts', 'last-member.txt'), 'last member output');
  }
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: members });
  const prepared = performance.now();
  const response = await fetch(`${base}/api/outputs?clusterId=${cluster.clusterId}`);
  assert.equal(response.status, 200);
  const body = await response.json() as { outputs: Array<{ workflowId: string; name: string }> };
  assert.deepEqual(body.outputs.map(row => [row.workflowId, row.name]), [[members[64], 'last-member.txt']]);
  t.diagnostic(JSON.stringify({ members: 65, fixtureMilliseconds: prepared - started, requestMilliseconds: performance.now() - prepared }));
});

test('open resolves registered outputs only, refuses programs and records the opener command', async () => {
  const dir = path.join(project, '.arco', 'workflows', ids[2], 'artifacts');
  writeFileSync(path.join(dir, 'report.pdf'), '%PDF-1.4 fixture'); writeFileSync(path.join(dir, 'tool.exe'), 'MZ'); writeFileSync(path.join(dir, 'gone.pdf'), 'x');
  const stub = path.join(sandbox, 'opener.log'); process.env.ARCO_OUTPUT_OPEN_STUB = stub;
  try {
    const list = await (await fetch(`${base}/api/outputs?${query(ids[2])}`)).json() as { desktopOpen: boolean; refusedExtensions: string[]; outputs: Array<{ id: string; name: string }> };
    assert.equal(list.desktopOpen, true); assert.ok(list.refusedExtensions.includes('exe'));
    const idOf = (name: string) => list.outputs.find(o => o.name === name)!.id;
    const post = (id: string, extra: Record<string, unknown> = {}) => fetch(`${base}/api/outputs/open`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: project, workflowId: ids[2], id, ...extra }) });
    let res = await post(idOf('report.pdf'));
    assert.equal(res.status, 200);
    const recorded = JSON.parse(readFileSync(stub, 'utf8').trim());
    assert.equal(recorded.args.at(-1), path.join(dir, 'report.pdf'));
    res = await post(idOf('tool.exe'));
    assert.equal(res.status, 403); assert.match((await res.json() as { error: string }).error, /run code/);
    rmSync(path.join(dir, 'gone.pdf'));
    assert.notEqual((await post(idOf('gone.pdf'))).status, 200);
    assert.notEqual((await post('not-an-output-id', { path: '/etc/passwd' })).status, 200);
    assert.equal(readFileSync(stub, 'utf8').trim().split('\n').length, 1);
  } finally { delete process.env.ARCO_OUTPUT_OPEN_STUB; }
});

test('outputs say which KEEP mark covers an artifact, and UNKEEP clears it', async () => {
  const { addKeep, removeKeep } = await import('../keepStore.js');
  const dir = path.join(project, '.arco', 'workflows', ids[2]);
  const keptBy = async () => ((await (await fetch(`${base}/api/outputs?${query(ids[2])}`)).json()) as { outputs: Array<{ name: string; keptBy?: string }> }).outputs.find(o => o.name === 'output-2.txt')?.keptBy;
  assert.equal(await keptBy(), undefined);
  await addKeep(dir, 'artifacts/output-2.txt', 'operator');
  assert.equal(await keptBy(), 'artifacts/output-2.txt');
  await addKeep(dir, '.', 'operator');
  // The file's own mark is the most specific one.
  assert.equal(await keptBy(), 'artifacts/output-2.txt');
  await removeKeep(dir, 'artifacts/output-2.txt');
  assert.equal(await keptBy(), '.');
  await removeKeep(dir, { all: true });
  assert.equal(await keptBy(), undefined);
});

test('conversation preview seeks in authorized media and PDFs and checks access again for download', async () => {
  const viewer = 'conversation-viewer', producer = 'conversation-producer';
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, producer], memberCwds: { [producer]: otherProject } });
  workflowCwds.set(viewer, project);
  workflowCwds.set(producer, otherProject);
  const dir = path.join(otherProject, '.arco', 'workflows', producer, 'artifacts');
  mkdirSync(dir, { recursive: true });
  const open = async (name: string) => {
    const response = await fetch(`${base}/api/file-content?` + new URLSearchParams({
      path: name, workflowId: viewer, sourceWorkflowId: producer, cwd: project,
    }));
    assert.equal(response.status, 200);
    return response.json() as Promise<{ type: string; url: string; resolvedPath: string; downloadUrl: string; size: number }>;
  };
  const content = 'synthetic-file-content';
  const previewFiles = [
    { file: 'sound.wav', type: 'audio', mime: 'audio/wav' },
    { file: 'video.webm', type: 'video', mime: 'video/webm' },
    { file: 'document.pdf', type: 'pdf', mime: 'application/pdf' },
  ];
  try {
    for (const { file, type, mime } of previewFiles) {
      const full = path.join(dir, file);
      writeFileSync(full, content);
      const preview = await open(file);
      assert.equal(preview.type, type);
      assert.equal(preview.resolvedPath, full);
      const response = await fetch(base + preview.url, { headers: { Range: 'bytes=-7' } });
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('content-range'), `bytes ${content.length - 7}-${content.length - 1}/${content.length}`);
      assert.equal(response.headers.get('content-type'), mime);
      assert.match(response.headers.get('content-disposition') ?? '', /^inline/);
      assert.equal(await response.text(), 'content');
    }
    const pdf = await open('document.pdf');
    const headers = await fetch(base + pdf.url, { method: 'HEAD' });
    assert.equal(headers.status, 200);
    assert.equal(Number(headers.headers.get('content-length')), content.length);
    assert.equal(await headers.text(), '');
    const unusable = await fetch(base + pdf.url, { headers: { Range: 'bytes=200-' } });
    assert.equal(unusable.status, 416);
    assert.equal(unusable.headers.get('content-range'), `bytes */${content.length}`);

    const bytes = Buffer.from([0, 1, 2, 3]);
    writeFileSync(path.join(dir, 'archive.bin'), bytes);
    const binary = await open('archive.bin');
    assert.equal(binary.type, 'binary');
    const download = await fetch(base + binary.downloadUrl);
    assert.match(download.headers.get('content-disposition') ?? '', /^attachment/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    await deleteCluster(cluster.clusterId);
    assert.equal((await fetch(base + pdf.url)).status, 403);
    assert.equal((await fetch(base + binary.downloadUrl)).status, 403);
  } finally {
    workflowCwds.delete(viewer);
    workflowCwds.delete(producer);
    await deleteCluster(cluster.clusterId);
  }
});

test('a Director can quote and reopen the exact recorded Gemini output of a peer', async () => {
  const { collectGeminiArtifacts } = await import('../providers/antigravity/artifacts.js');
  const [viewer, producer] = ['gemini-quote-director', 'gemini-quote-peer'];
  for (const [id, cwd] of [[viewer, project], [producer, otherProject]]) {
    const dir = path.join(cwd, '.arco', 'workflows', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ name: id }));
  }
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, producer], memberCwds: { [producer]: otherProject } });
  workflowCwds.set(viewer, project);
  workflowCwds.set(producer, otherProject);
  const sessionId = 'abcdef00-0000-4000-8000-000000000001';
  const dir = path.join(home, '.gemini', 'antigravity-cli', 'brain', sessionId, 'reports');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'comparison.png');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  writeFileSync(file, png);
  await collectGeminiArtifacts({ sessionId, storeCwd: otherProject, workflowId: producer });
  const open = (target: string, extra: Record<string, string> = {}) => fetch(base + '/api/file-content?' + new URLSearchParams({
    cwd: project, workflowId: viewer, sourceWorkflowId: viewer, path: target, ...extra,
  }));
  try {
    const exact = await open(file);
    assert.equal(exact.status, 200, 'the quoted destination must resolve through the producer record');
    const preview = await exact.json() as { type: string; resolvedPath: string; dataUrl: string };
    assert.equal(preview.type, 'image');
    assert.equal(preview.resolvedPath, file);
    assert.equal(preview.dataUrl, 'data:image/png;base64,' + png.toString('base64'));
    const bare = await open('comparison.png');
    assert.equal(bare.status, 200);
    assert.equal((await bare.json() as { resolvedPath: string }).resolvedPath, file);
    const download = await open(file, { exact: '1', download: '1', sourceWorkflowId: producer });
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
    await deleteCluster(cluster.clusterId);
    assert.equal((await open(file, { exact: '1', sourceWorkflowId: producer })).status, 403);
  } finally {
    await deleteCluster(cluster.clusterId);
    workflowCwds.delete(viewer);
    workflowCwds.delete(producer);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('collecting another Gemini session cannot register an omitted file for the original session', async () => {
  const { collectGeminiArtifacts } = await import('../providers/antigravity/artifacts.js');
  const viewer = 'legacy-gemini-director', producer = 'legacy-gemini-peer';
  const session = 'abcdef00-0000-4000-8000-000000000092';
  const otherSession = 'abcdef00-0000-4000-8000-000000000093';
  const brain = path.join(home, '.gemini', 'antigravity-cli', 'brain');
  const report = path.join(brain, session, 'reports', 'review.html');
  const other = path.join(brain, otherSession, 'later.html');
  for (const [id, cwd] of [[viewer, project], [producer, otherProject]]) {
    const store = path.join(cwd, '.arco', 'workflows', id);
    mkdirSync(store, { recursive: true });
    writeFileSync(path.join(store, 'meta.json'), JSON.stringify({ name: id }));
    workflowCwds.set(id, cwd);
  }
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, producer], memberCwds: { [producer]: otherProject } });
  const digest = createHash('sha256').update(JSON.stringify([otherProject, producer])).digest('hex');
  const file = path.join(process.env.ARCO_HOME!, `gemini-artifacts-${digest}.json`);
  const names = Array.from({ length: 200 }, (_, i) => session + `/fixture-${i}.txt`);
  const open = (target: string) => fetch(base + '/api/file-content?' + new URLSearchParams({
    path: target, workflowId: viewer, sourceWorkflowId: producer, previewHtml: '1',
  }));
  try {
    writeFileSync(file, JSON.stringify(names));
    for (const target of [report, other]) {
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, '<h1>Gemini review</h1>');
    }
    // A turn using the old build in the other session rewrites the same
    // workflow-wide record. This provides no observation of the first file.
    const recorded = [...names, otherSession + '/later.html'];
    writeFileSync(file, JSON.stringify(recorded));
    assert.equal((await open(report)).status, 403);
    assert.equal((await open(other)).status, 200);
    writeFileSync(path.join(path.dirname(other), 'added.html'), '<h1>Another session output</h1>');
    await collectGeminiArtifacts({ sessionId: otherSession, storeCwd: otherProject, workflowId: producer });
    const refused = await open(report);
    assert.equal(refused.status, 403);
    assert.match((await refused.json() as { error: string }).error, /Refresh Gemini Outputs/);
    const refreshed = [...recorded, otherSession + '/added.html'];
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).sort(), refreshed.sort());
    await collectGeminiArtifacts({ sessionId: session, storeCwd: otherProject, workflowId: producer });
    const response = await open(report);
    assert.equal(response.status, 200);
    const preview = await response.json() as { resolvedPath: string; htmlPreview: string };
    assert.equal(preview.resolvedPath, report);
    assert.match(preview.htmlPreview, /<h1>Gemini review<\/h1>/);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).sort(), [session + '/reports/review.html', otherSession + '/added.html', otherSession + '/later.html']);
    await deleteCluster(cluster.clusterId);
    assert.equal((await open(report)).status, 403);
  } finally {
    await deleteCluster(cluster.clusterId);
    workflowCwds.delete(viewer);
    workflowCwds.delete(producer);
    rmSync(file, { force: true });
  }
});

test('an exact conversation link can refresh the recorded producing Gemini session and open its image', async () => {
  const { collectGeminiArtifacts } = await import('../providers/antigravity/artifacts.js');
  const viewer = 'gemini-refresh-viewer', producer = 'gemini-refresh-peer';
  const sessionId = 'abcdef00-0000-4000-8000-000000000082';
  const unknownId = 'abcdef00-0000-4000-8000-000000000083';
  const root = path.join(home, '.gemini', 'antigravity-cli', 'brain');
  const session = path.join(root, sessionId);
  const target = path.join(session, 'nested', 'saved image.png');
  const anchor = path.join(session, 'anchor.txt');
  const hidden = path.join(session, '.hidden', 'private.png');
  const unknown = path.join(root, unknownId, 'unregistered.png');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  for (const [id, cwd] of [[viewer, project], [producer, otherProject]]) {
    const store = path.join(cwd, '.arco', 'workflows', id);
    mkdirSync(store, { recursive: true });
    writeFileSync(path.join(store, 'meta.json'), JSON.stringify({ name: id }));
    workflowCwds.set(id, cwd);
  }
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, producer], memberCwds: { [producer]: otherProject } });
  const url = (file: string, source = producer) => base + '/api/file-content?' + new URLSearchParams({
    path: file, workflowId: viewer, sourceWorkflowId: source, exact: '1',
  });
  try {
    mkdirSync(session, { recursive: true });
    writeFileSync(anchor, 'observed by the producing turn');
    await collectGeminiArtifacts({ sessionId, storeCwd: otherProject, workflowId: producer });
    for (const file of [target, hidden, unknown]) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, png);
    }
    const blocked = await fetch(url(target));
    assert.equal(blocked.status, 403);
    const { refreshUrl } = await blocked.json() as { refreshUrl: string };
    assert.equal(new URL(refreshUrl, base).searchParams.get('sourceWorkflowId'), producer);
    assert.equal((await fetch(url(unknown), { method: 'POST' })).status, 403);
    assert.equal((await fetch(url(hidden), { method: 'POST' })).status, 403);
    assert.equal((await fetch(url(target, viewer), { method: 'POST' })).status, 403);
    const refreshed = await fetch(base + refreshUrl, { method: 'POST' });
    assert.equal(refreshed.status, 200);
    assert.deepEqual(await refreshed.json(), {
      type: 'image', dataUrl: 'data:image/png;base64,' + png.toString('base64'), size: png.length,
      resolvedPath: target, artifactOwner: producer,
    });
    rmSync(target);
    const gone = await fetch(url(target));
    assert.equal(gone.status, 404);
    assert.equal((await gone.json() as { refreshUrl?: string }).refreshUrl, undefined);
    await deleteCluster(cluster.clusterId);
    assert.equal((await fetch(base + refreshUrl, { method: 'POST' })).status, 403);
  } finally {
    await deleteCluster(cluster.clusterId);
    workflowCwds.delete(viewer);
    workflowCwds.delete(producer);
    rmSync(session, { recursive: true, force: true });
    rmSync(path.join(root, unknownId), { recursive: true, force: true });
  }
});

test('HTML conversation preview embeds only authorized assets of the resolved Gemini document', async () => {
  const { collectGeminiArtifacts } = await import('../providers/antigravity/artifacts.js');
  const [viewer, producer] = ['html-viewer', 'html-producer'];
  for (const [id, cwd] of [[viewer, project], [producer, otherProject]]) {
    const workflowDir = path.join(cwd, '.arco', 'workflows', id);
    mkdirSync(workflowDir, { recursive: true });
    writeFileSync(path.join(workflowDir, 'meta.json'), JSON.stringify({ name: id }));
  }
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, producer], memberCwds: { [producer]: otherProject } });
  workflowCwds.set(viewer, project);
  workflowCwds.set(producer, otherProject);
  const sessionId = 'abcdef00-0000-4000-8000-000000000002';
  const dir = path.join(home, '.gemini', 'antigravity-cli', 'brain', sessionId);
  const report = path.join(dir, 'report.htm');
  mkdirSync(path.join(dir, 'assets'), { recursive: true });
  const source = '<link rel="stylesheet" href="assets/colors.css"><h1>Comparison</h1>' +
    '<img src="assets/chart.png"><img src="unrecorded.png"><audio src="assets/sample.wav"></audio>' +
    '<a href="other.html">Reference</a><script>sample text</script>';
  const image = 'synthetic-chart';
  const audio = 'synthetic-sound';
  writeFileSync(report, source);
  writeFileSync(path.join(dir, 'assets', 'colors.css'), 'h1 { color: red; background: url(chart.png) }');
  writeFileSync(path.join(dir, 'assets', 'chart.png'), image);
  writeFileSync(path.join(dir, 'assets', 'sample.wav'), audio);
  await collectGeminiArtifacts({ sessionId, storeCwd: otherProject, workflowId: producer });
  writeFileSync(path.join(dir, 'unrecorded.png'), 'unrecorded-fixture');
  const open = () => fetch(base + '/api/file-content?' + new URLSearchParams({ cwd: project, workflowId: viewer, path: report, previewHtml: '1' }));
  try {
    const response = await open();
    assert.equal(response.status, 200);
    const preview = await response.json() as { content: string; htmlPreview: string; resolvedPath: string; downloadUrl: string };
    assert.equal(preview.resolvedPath, report);
    assert.equal(preview.content, source);
    assert.match(preview.htmlPreview, /default-src 'none'/);
    assert.match(preview.htmlPreview, /<h1>Comparison<\/h1>/);
    assert.match(preview.htmlPreview, /color:red/);
    assert.ok(preview.htmlPreview.includes('data:audio/wav;base64,' + Buffer.from(audio).toString('base64')));
    const embeddedImage = 'data:image/png;base64,' + Buffer.from(image).toString('base64');
    assert.equal(preview.htmlPreview.split(embeddedImage).length - 1, 2, 'image is available to CSS and markup');
    assert.doesNotMatch(preview.htmlPreview, /unrecorded|<script|href=/);
    assert.equal(await (await fetch(base + preview.downloadUrl)).text(), source);
    await deleteCluster(cluster.clusterId);
    assert.equal((await open()).status, 403);
  } finally {
    workflowCwds.delete(viewer);
    workflowCwds.delete(producer);
    await deleteCluster(cluster.clusterId);
  }
});

test('a tracked nested texture resolves before the bounded walk and downloads by exact path', async () => {
  const { execFileSync } = await import('node:child_process');
  const cwd = path.join(sandbox, 'large-project');
  const id = 'texture-viewer';
  const dir = path.join(cwd, ...Array.from({ length: 14 }, (_, i) => 'level-' + i));
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'nested-texture.tga');
  // An uncompressed 1 by 1 BGR texture.
  const texture = Buffer.from([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 24, 0, 0, 128, 255]);
  writeFileSync(file, texture);
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['add', '--', path.relative(cwd, file)], { cwd });
  workflowCwds.set(id, cwd);
  const open = (target: string) => fetch(base + '/api/file-content?' + new URLSearchParams({ cwd, workflowId: id, path: target }));
  try {
    const response = await open('nested-texture.tga');
    assert.equal(response.status, 200, 'tracked texture must be found despite the walk depth limit');
    const body = await response.json() as { type: string; truncated: boolean; choices: Array<{ resolvedPath: string; readUrl: string }> };
    assert.equal(body.type, 'choices');
    assert.equal(body.truncated, true);
    assert.deepEqual(body.choices.map(choice => choice.resolvedPath), [file]);
    const selected = await (await fetch(base + body.choices[0].readUrl)).json() as { type: string; resolvedPath: string; downloadUrl: string };
    assert.equal(selected.type, 'binary');
    assert.equal(selected.resolvedPath, file);
    assert.deepEqual(Buffer.from(await (await fetch(base + selected.downloadUrl)).arrayBuffer()), texture);
    const incomplete = await open('other-texture.tga');
    assert.match((await incomplete.json() as { error: string }).error, /^Search incomplete: other-texture.tga\./);
  } finally {
    workflowCwds.delete(id);
  }
});

test('an incomplete filename search finds other members and can widen before selecting an exact path', async () => {
  const viewer = 'wide-viewer', indexed = 'wide-indexed', walked = 'wide-walked';
  const cwd = path.join(sandbox, 'wide-search');
  const root = (id: string) => path.join(cwd, '.arco', 'workflows', id);
  const artifact = (id: string) => path.join(root(id), 'artifacts');
  for (const id of [viewer, indexed, walked]) {
    mkdirSync(artifact(id), { recursive: true });
    writeFileSync(path.join(root(id), 'meta.json'), JSON.stringify({ name: id }));
    workflowCwds.set(id, cwd);
  }
  const cluster = await createCluster({ cwd, memberWorkflowIds: [viewer, indexed, walked] });
  const deep = (folder: string) => path.join(folder, ...Array(15).fill('nested'));
  const saved = path.join(deep(artifact(indexed)), 'agent-prompt.md');
  const other = path.join(artifact(walked), 'nested', 'agent-prompt.md');
  const deeper = path.join(deep(cwd), 'agent-prompt.md');
  const hiddenByDepth = path.join(deep(cwd), 'another-prompt.md');
  for (const file of [saved, other, deeper, hiddenByDepth]) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'synthetic prompt');
  }
  writeFileSync(path.join(root(indexed), 'outputs.json'), JSON.stringify({
    version: 1, offset: 0, entries: [{
      id: 'f'.repeat(32), workflowId: indexed, cwd, path: saved, title: 'Prompt', name: 'agent-prompt.md',
      producer: indexed, source: 'artifact event', category: 'documents', createdAt: 1, updatedAt: 1,
    }],
  }));
  // More files than the original shared budget in the first artifact tree.
  // The other artifact roots must still be searched.
  for (let i = 0; i < 8200; i++) writeFileSync(path.join(artifact(viewer), `noise-${i}.txt`), '');
  const open = (file: string) => fetch(base + '/api/file-content?' + new URLSearchParams({
    path: file, workflowId: viewer, sourceWorkflowId: viewer,
  }));
  type Choices = { type: string; searchMoreUrl: string; choices: Array<{ resolvedPath: string; readUrl: string }> };
  try {
    const empty = await (await open('another-prompt.md')).json() as Choices;
    assert.equal(empty.type, 'choices');
    assert.deepEqual(empty.choices, []);
    const widened = await (await fetch(base + empty.searchMoreUrl)).json() as Choices;
    assert.equal(widened.choices[0].resolvedPath, hiddenByDepth);
    const results = await (await open('agent-prompt.md')).json() as Choices;
    assert.deepEqual(results.choices.map(row => row.resolvedPath).sort(), [saved, other].sort());
    const expanded = await (await fetch(base + results.searchMoreUrl)).json() as Choices;
    assert.deepEqual(expanded.choices.map(row => row.resolvedPath).sort(), [saved, other, deeper].sort());
    const selected = expanded.choices.find(row => row.resolvedPath === saved)!;
    assert.equal((await (await fetch(base + selected.readUrl)).json() as { content: string }).content, 'synthetic prompt');
    await deleteCluster(cluster.clusterId);
    assert.equal((await fetch(base + selected.readUrl)).status, 403);
  } finally {
    for (const id of [viewer, indexed, walked]) workflowCwds.delete(id);
    await deleteCluster(cluster.clusterId);
  }
});

test('a relative Markdown destination opens the source member file despite a namesake artifact', async () => {
  const viewer = 'destination-viewer', producer = 'destination-producer';
  const cwd = path.join(sandbox, 'destination-viewer'), owner = path.join(sandbox, 'destination-producer');
  const artifacts = path.join(cwd, '.arco', 'workflows', viewer, 'artifacts');
  mkdirSync(artifacts, { recursive: true });
  mkdirSync(owner, { recursive: true });
  const file = path.join(owner, 'example.txt');
  const decoy = path.join(artifacts, 'example.txt');
  writeFileSync(file, 'Producer file');
  writeFileSync(decoy, 'Other member artifact');
  workflowCwds.set(viewer, cwd);
  workflowCwds.set(producer, owner);
  const cluster = await createCluster({ cwd, memberWorkflowIds: [viewer, producer], memberCwds: { [producer]: owner } });
  const query = new URLSearchParams({ path: 'example.txt', workflowId: viewer, sourceWorkflowId: producer });
  try {
    const read = () => fetch(base + '/api/file-content?' + query);
    const bare = await (await read()).json() as { choices: { resolvedPath: string }[] };
    assert.deepEqual(new Set(bare.choices.map(choice => choice.resolvedPath)), new Set([file, decoy]));
    query.set('destination', '1');
    const exact = await (await read()).json() as { resolvedPath: string; content: string };
    assert.equal(exact.resolvedPath, file);
    assert.equal(exact.content, 'Producer file');
    await deleteCluster(cluster.clusterId);
    assert.equal((await read()).status, 403);
  } finally {
    workflowCwds.delete(viewer);
    workflowCwds.delete(producer);
    await deleteCluster(cluster.clusterId);
  }
});

test('missing explicit destinations do not substitute a namesake from member outputs', async () => {
  const cwd = path.join(sandbox, 'destination-missing');
  const viewer = 'missing-viewer', producer = 'missing-producer';
  const artifact = path.join(cwd, '.arco', 'workflows', viewer, 'artifacts', 'site');
  mkdirSync(artifact, { recursive: true });
  writeFileSync(path.join(artifact, 'missing.txt'), 'Unrelated file');
  workflowCwds.set(viewer, cwd);
  workflowCwds.set(producer, cwd);
  const cluster = await createCluster({ cwd, memberWorkflowIds: [viewer, producer] });
  const query = new URLSearchParams({ workflowId: viewer, sourceWorkflowId: producer, destination: '1' });
  try {
    for (const name of ['missing.txt', 'site/missing.txt']) {
      query.set('path', name);
      const response = await fetch(base + '/api/file-content?' + query);
      assert.equal(response.status, 404);
      const payload = await response.json() as { error: string };
      assert.ok(payload.error.includes(`File not found: ${name}`));
      assert.ok(payload.error.includes('Searched: ' + cwd));
    }
  } finally {
    workflowCwds.delete(viewer);
    workflowCwds.delete(producer);
    await deleteCluster(cluster.clusterId);
  }
});

test('unused artifact-root walk budget reaches a file deeper in the project', async () => {
  const members = Array.from({ length: 8 }, (_, index) => `walk-share-${index}`);
  const cwd = path.join(sandbox, 'walk-shares');
  const nested = path.join(cwd, 'website', 'public');
  mkdirSync(nested, { recursive: true });
  for (const id of members) {
    mkdirSync(path.join(cwd, '.arco', 'workflows', id, 'artifacts'), { recursive: true });
    workflowCwds.set(id, cwd);
  }
  for (let i = 0; i < 1600; i++) writeFileSync(path.join(nested, `fixture-${i}.png`), '');
  const dir = opendirSync(nested);
  let name: string | undefined;
  try {
    for (let i = 0; i < 1450; i++) name = dir.readSync()?.name;
  } finally { dir.closeSync(); }
  assert.ok(name);
  const cluster = await createCluster({ cwd, memberWorkflowIds: members });
  try {
    const response = await fetch(base + '/api/file-content?' + new URLSearchParams({ path: name, workflowId: members[0] }));
    assert.equal(response.status, 200);
    const file = await response.json() as { resolvedPath: string };
    assert.equal(file.resolvedPath, path.join(nested, name));
  } finally {
    for (const id of members) workflowCwds.delete(id);
    await deleteCluster(cluster.clusterId);
  }
});

test('explicit external conversation links preview and download in a cluster, Agent tab and Chat', async () => {
  const [viewer, peer, agent, chat] = ['external-viewer', 'external-peer', 'external-agent', 'external-chat'];
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, peer] });
  workflowCwds.set(viewer, project);
  workflowCwds.set(agent, project);
  workflows.set(chat, { config: { kind: 'chat' } } as never);
  const outside = path.join(sandbox, 'external-preview');
  mkdirSync(outside);
  const image = path.join(outside, 'stairs-preview.png');
  const report = path.join(outside, 'report.html');
  const notes = path.join(outside, 'notes.txt');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const source = '<h1>Report</h1><img src="stairs-preview.png"><img src="../outside.png"><img src="linked.png">';
  const outsideAsset = path.join(sandbox, 'outside.png');
  const escapedAsset = Buffer.from('out-of-folder image fixture');
  writeFileSync(image, png);
  writeFileSync(report, source);
  writeFileSync(notes, 'Synthetic notes');
  writeFileSync(outsideAsset, escapedAsset);
  try { symlinkSync(outsideAsset, path.join(outside, 'linked.png')); }
  catch (err) {
    if (process.platform !== 'win32' || (err as NodeJS.ErrnoException).code !== 'EPERM') throw err;
  }
  try {
    let peerDownload = '';
    for (const [workflowId, sourceWorkflowId] of [[viewer, peer], [agent], [chat]]) {
      const open = (file: string) => fetch(base + '/api/file-content?' + new URLSearchParams({
        workflowId, ...(sourceWorkflowId ? { sourceWorkflowId } : {}), path: file, destination: '1', previewHtml: '1',
      }));
      const response = await open(image);
      assert.equal(response.status, 200, workflowId);
      const preview = await response.json() as { type: string; resolvedPath: string; dataUrl: string; downloadUrl: string };
      assert.equal(preview.type, 'image');
      assert.equal(preview.resolvedPath, image);
      assert.equal(preview.dataUrl, 'data:image/png;base64,' + png.toString('base64'));
      const byteUrl = new URL(preview.downloadUrl, base);
      byteUrl.searchParams.delete('download');
      byteUrl.searchParams.set('bytes', '1');
      const bytes = await fetch(byteUrl);
      assert.equal(bytes.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), png);
      if (sourceWorkflowId) peerDownload = preview.downloadUrl;
      const download = await fetch(base + preview.downloadUrl);
      assert.match(download.headers.get('content-disposition') ?? '', /^attachment/);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
      const html = await (await open(report)).json() as { htmlPreview: string; content: string };
      assert.equal(html.content, source);
      assert.ok(html.htmlPreview.includes(preview.dataUrl));
      assert.ok(!html.htmlPreview.includes(escapedAsset.toString('base64')));
      assert.equal((await (await open(notes)).json() as { content: string }).content, 'Synthetic notes');
    }
    assert.equal((await fetch(base + '/api/file-content?' + new URLSearchParams({ path: image, exact: '1' }))).status, 403);
    await deleteCluster(cluster.clusterId);
    const removedSource = await fetch(base + '/api/file-content?' + new URLSearchParams({
      path: image, workflowId: viewer, sourceWorkflowId: peer, destination: '1',
    }));
    assert.equal(removedSource.status, 403);
    assert.ok(peerDownload);
    assert.equal((await fetch(base + peerDownload)).status, 403);
  } finally {
    workflowCwds.delete(viewer);
    workflowCwds.delete(agent);
    workflows.delete(chat);
    await deleteCluster(cluster.clusterId);
  }
});

test('external conversation links refuse protected targets and outsider artifacts, including aliases', async () => {
  const viewer = 'external-guard-viewer';
  const outside = path.join(sandbox, 'external-guard');
  mkdirSync(outside);
  const secret = path.join(outside, '.env');
  const artifact = path.join(otherProject, '.arco', 'workflows', ids[1], 'artifacts', 'output-1.txt');
  writeFileSync(secret, 'synthetic-only');
  const brain = path.join(home, '.gemini', 'antigravity-cli', 'brain', 'abcdef00-0000-4000-8000-000000000003');
  mkdirSync(brain, { recursive: true });
  const sessionFile = path.join(brain, 'unrecorded.txt');
  writeFileSync(sessionFile, 'unrecorded fixture');
  const targets = [secret, artifact, sessionFile];
  if (process.platform !== 'win32') targets.push('/etc/hostname');
  for (const [i, target] of [secret, artifact, sessionFile].entries()) {
    const alias = path.join(outside, `alias-${i}.txt`);
    try { symlinkSync(target, alias); }
    catch (err) {
      if (process.platform === 'win32' && (err as NodeJS.ErrnoException).code === 'EPERM') continue;
      throw err;
    }
    targets.push(alias);
  }
  workflowCwds.set(viewer, project);
  try {
    for (const file of targets) {
      const response = await fetch(base + '/api/file-content?' + new URLSearchParams({
        workflowId: viewer, path: file, destination: '1',
      }));
      assert.equal(response.status, 403, path.basename(file));
    }
  } finally { workflowCwds.delete(viewer); }
});

test('isolated sources, isolated viewers and Research clusters cannot open external links', async () => {
  const [viewer, isolated, director, researcher] = ['external-standard', 'external-isolated', 'external-director', 'external-researcher'];
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, isolated], memberAccessModes: { [isolated]: 'isolated' } });
  const research = await createCluster({ cwd: project, memberWorkflowIds: [director, researcher], research: { projectId: 'fixture' } });
  const file = path.join(sandbox, 'external-fence.txt');
  writeFileSync(file, 'synthetic fixture');
  try {
    for (const [workflowId, sourceWorkflowId] of [[isolated, isolated], [viewer, isolated], [director, director]]) {
      const response = await fetch(base + '/api/file-content?' + new URLSearchParams({
        workflowId, sourceWorkflowId, path: file, destination: '1',
      }));
      assert.equal(response.status, 403, workflowId);
    }
  } finally {
    await deleteCluster(cluster.clusterId);
    await deleteCluster(research.clusterId);
  }
});

test('external conversation previews do not grant file writes', async () => {
  const id = 'external-read-only';
  const file = path.join(sandbox, 'external-read-only.txt');
  writeFileSync(file, 'unchanged');
  workflowCwds.set(id, project);
  try {
    const response = await fetch(base + '/api/files/write', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wfid: id, path: file, content: 'replacement' }),
    });
    assert.equal(response.status, 400);
    assert.equal(readFileSync(file, 'utf8'), 'unchanged');
  } finally { workflowCwds.delete(id); }
});

test('absolute conversation links preview and download the current Agent or cluster member scratch file', async () => {
  const [viewer, member, agent] = ['scratch-viewer', 'scratch-member', 'scratch-agent'];
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, member], memberCwds: { [member]: otherProject } });
  workflowCwds.set(viewer, project);
  workflowCwds.set(member, otherProject);
  workflowCwds.set(agent, project);
  const memberDir = path.join(otherProject, '.arco', 'workflows', member, 'scratch', 'wt_fixture');
  const agentDir = path.join(project, '.arco', 'workflows', 'prior-agent', 'scratch');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const outside = path.join(sandbox, 'scratch-outside.png');
  for (const dir of [memberDir, agentDir]) mkdirSync(dir, { recursive: true });
  const memberArtifact = path.join(otherProject, '.arco', 'workflows', member, 'artifacts', 'fixture.txt');
  mkdirSync(path.dirname(memberArtifact), { recursive: true });
  writeFileSync(memberArtifact, 'Member artifact');
  const notes = path.join(memberDir, 'notes.txt');
  const audio = path.join(memberDir, 'sample.ogg');
  const html = path.join(memberDir, 'report.html');
  writeFileSync(notes, 'Member notes');
  writeFileSync(audio, 'Synthetic bytes');
  writeFileSync(html, '<h1>Report</h1><img src="cover.png"><img src="linked.png">');
  writeFileSync(path.join(memberDir, 'cover.png'), Buffer.from(png, 'base64'));
  writeFileSync(outside, Buffer.from('Outside image'));
  writeFileSync(path.join(agentDir, 'standalone.txt'), 'Agent notes');
  try { symlinkSync(outside, path.join(memberDir, 'linked.png')); }
  catch (err) { if (process.platform !== 'win32' || (err as NodeJS.ErrnoException).code !== 'EPERM') throw err; }

  const open = async (file: string, workflowId = viewer) => {
    const response = await fetch(base + '/api/file-content?' + new URLSearchParams({ path: file, workflowId, previewHtml: '1' }));
    assert.equal(response.status, 200, path.basename(file));
    return response.json() as Promise<{ type: string; content?: string; htmlPreview?: string; resolvedPath: string; url: string; downloadUrl: string }>;
  };
  try {
    const text = await open(notes);
    assert.equal(text.type, 'text');
    assert.equal(text.resolvedPath, notes);
    assert.equal(text.content, 'Member notes');
    const download = await fetch(base + text.downloadUrl);
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-disposition') ?? '', /^attachment/);
    assert.equal(await download.text(), 'Member notes');
    assert.equal((await open(path.join(agentDir, 'standalone.txt'), agent)).content, 'Agent notes');

    const clip = await open(audio);
    assert.equal(clip.type, 'audio');
    assert.equal(clip.resolvedPath, audio);
    assert.equal(new URL(clip.url, base).searchParams.get('sourceWorkflowId'), member);
    const bytes = await fetch(base + clip.url, { headers: { Range: 'bytes=0-8' } });
    assert.equal(bytes.status, 206);
    assert.equal(bytes.headers.get('content-type'), 'audio/ogg');
    assert.equal(bytes.headers.get('content-range'), 'bytes 0-8/15');
    assert.equal(await bytes.text(), 'Synthetic');

    const report = await open(html);
    assert.ok(report.htmlPreview?.includes('data:image/png;base64,' + png));
    assert.ok(!report.htmlPreview?.includes(Buffer.from('Outside image').toString('base64')));

    const artifact = await open(memberArtifact);
    assert.equal(new URL(artifact.downloadUrl, base).searchParams.get('sourceWorkflowId'), member);
    assert.equal(await (await fetch(base + artifact.downloadUrl)).text(), 'Member artifact');
    await deleteCluster(cluster.clusterId);
    assert.equal((await fetch(base + artifact.downloadUrl)).status, 403);
    assert.equal((await fetch(base + clip.url)).status, 403);
    assert.equal((await fetch(base + text.downloadUrl)).status, 403);
  } finally {
    for (const id of [viewer, member, agent]) workflowCwds.delete(id);
    await deleteCluster(cluster.clusterId);
  }
});

test('workflow links preserve project, secret, isolation, Chat and write boundaries', async () => {
  const [viewer, isolated, director, researcher, outsider] = ['scratch-standard', 'scratch-isolated', 'scratch-director', 'scratch-researcher', 'scratch-outsider'];
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, isolated], memberAccessModes: { [isolated]: 'isolated' } });
  const research = await createCluster({ cwd: project, memberWorkflowIds: [director, researcher], research: { projectId: 'scratch-fixture' } });
  workflowCwds.set(viewer, project);
  const scratch = (id: string) => path.join(project, '.arco', 'workflows', id, 'scratch');
  const fixture = (id: string, name: string) => {
    const file = path.join(scratch(id), name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'Fixture');
    return file;
  };
  const own = fixture(viewer, 'own.txt');
  const other = path.join(otherProject, '.arco', 'workflows', outsider, 'scratch', 'outsider.txt');
  mkdirSync(path.dirname(other), { recursive: true });
  writeFileSync(other, 'Outsider');
  const isolatedFile = fixture(isolated, 'isolated.txt');
  const nestedArtifact = path.join(project, '.arco', 'workflows', viewer, 'artifacts', 'nested', '.arco', 'plans', 'private.txt');
  mkdirSync(path.dirname(nestedArtifact), { recursive: true });
  writeFileSync(nestedArtifact, 'Private');
  const isolatedArtifact = path.join(project, '.arco', 'workflows', isolated, 'artifacts', 'isolated.txt');
  mkdirSync(path.dirname(isolatedArtifact), { recursive: true });
  writeFileSync(isolatedArtifact, 'Isolated');
  const chat = 'workflow-file-chat', incognito = 'workflow-file-incognito';
  workflows.set(chat, { config: { kind: 'chat' } } as never);
  workflows.set(incognito, { config: { kind: 'agent', incognito: true } } as never);
  const wrongProject = path.join(otherProject, '.arco', 'workflows', viewer, 'scratch', 'same-id.txt');
  mkdirSync(path.dirname(wrongProject), { recursive: true });
  writeFileSync(wrongProject, 'Wrong project');
  const rejected: Array<[string, string?, string?]> = [
    [other], [wrongProject], [fixture(viewer, '.env')], [fixture(viewer, '.git/config')],
    [fixture(viewer, 'test.key')], [fixture(viewer, 'credentials.json')],
    [isolatedFile, viewer], [isolatedFile, viewer, isolated], [isolatedArtifact, viewer],
    [own, chat], [own, incognito], [nestedArtifact], [path.dirname(own)],
    [own, isolated, viewer], [fixture(director, 'research.txt'), director],
  ];
  const ordinary = path.join(sandbox, 'scratch-escape-target.txt');
  writeFileSync(ordinary, 'Escaped fixture');
  for (const [alias, target] of [[path.join(project, 'outsider-scratch-alias.txt'), other],
    [path.join(scratch(viewer), 'escaped.txt'), ordinary],
    [path.join(scratch(viewer), 'hidden-peer.txt'), isolatedFile],
    [path.join(project, 'nested-state-alias.txt'), nestedArtifact]]) {
    try { symlinkSync(target, alias); rejected.push([alias]); }
    catch (err) { if (process.platform !== 'win32' || (err as NodeJS.ErrnoException).code !== 'EPERM') throw err; }
  }
  try {
    for (const [file, workflowId = viewer, source] of rejected) {
      const response = await fetch(base + '/api/file-content?' + new URLSearchParams({
        path: file, workflowId, ...(source ? { sourceWorkflowId: source } : {}), destination: '1',
      }));
      assert.equal(response.status, 403, path.basename(file));
    }
    const ordinaryRead = await fetch(base + '/api/file-content?' + new URLSearchParams({ path: own, workflowId: viewer, exact: '1' }));
    assert.equal(ordinaryRead.status, 403);
    const post = (route: string, body: object) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post('/api/files/write', { wfid: viewer, path: own, content: 'Changed' })).status, 400);
    const image = path.join(scratch(viewer), 'new.png');
    const imageWrite = await post('/api/image/write', { workflowId: viewer, path: image, dataUrl: 'data:image/png;base64,AA==' });
    assert.equal((await imageWrite.json() as { ok: boolean }).ok, false);
    assert.equal(readFileSync(own, 'utf8'), 'Fixture');
    assert.throws(() => readFileSync(image), { code: 'ENOENT' });
  } finally {
    workflowCwds.delete(viewer);
    await deleteCluster(cluster.clusterId);
    await deleteCluster(research.clusterId);
    workflows.delete(chat);
    workflows.delete(incognito);
  }
});


test('absolute workflow links from replaced and removed senders open project files with usable follow-up URLs', async () => {
  const [viewer, former, replacement, removed, isolated] = [
    'history-viewer', 'history-former', 'history-replacement', 'history-removed', 'history-isolated',
  ];
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, former] });
  for (const id of [viewer, replacement]) workflowCwds.set(id, project);
  const fixture = (cwd: string, id: string, name: string, contents: string) => {
    const file = path.join(cwd, '.arco', 'workflows', id, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, contents);
    return file;
  };
  const image = fixture(project, former, 'artifacts/chart.png', 'Synthetic PNG bytes');
  const audio = fixture(project, removed, 'scratch/clip.ogg', 'Synthetic Ogg bytes');
  const report = fixture(project, former, 'artifacts/report.html', '<img src="chart.png">');
  const outside = fixture(otherProject, former, 'artifacts/chart.png', 'Other project');
  const ordinary = path.join(project, 'ordinary.txt');
  writeFileSync(ordinary, 'Ordinary text');
  const brainFile = path.join(home, '.gemini', 'antigravity-cli', 'brain', 'abcdef00-0000-4000-8000-000000000012', 'chart.png');
  const open = (file: string, sourceWorkflowId: string, options: Record<string, string> = {}) => fetch(
    base + '/api/file-content?' + new URLSearchParams({ path: file, workflowId: viewer, sourceWorkflowId, previewHtml: '1', ...options }));
  try {
    assert.ok(await replaceMember(cluster.clusterId, former, replacement));
    const fromFormer = await open(image, former);
    assert.equal(fromFormer.status, 200);
    const preview = await fromFormer.json() as { resolvedPath: string; type: string; downloadUrl: string };
    assert.equal(preview.type, 'image');
    assert.equal(preview.resolvedPath, image);
    assert.equal(new URL(preview.downloadUrl, base).searchParams.get('sourceWorkflowId'), viewer);
    assert.equal(await (await fetch(base + preview.downloadUrl)).text(), 'Synthetic PNG bytes');
    const html = await (await open(report, former)).json() as { htmlPreview: string };
    assert.ok(html.htmlPreview.includes('data:image/png;base64,' + Buffer.from('Synthetic PNG bytes').toString('base64')));

    const fromRemoved = await open(audio, removed);
    assert.equal(fromRemoved.status, 200);
    const media = await fromRemoved.json() as { url: string; downloadUrl: string };
    const range = await fetch(base + media.url, { headers: { Range: 'bytes=10-12' } });
    assert.equal(range.status, 206);
    assert.equal(await range.text(), 'Ogg');
    assert.equal(await (await fetch(base + media.downloadUrl)).text(), 'Synthetic Ogg bytes');
    assert.equal((await open(ordinary, removed)).status, 200);
    assert.equal((await open(audio, removed, { exact: '1' })).status, 403);
    assert.equal((await open('ordinary.txt', removed)).status, 403);
    for (const sender of [former, removed]) {
      const response = await open(outside, sender);
      assert.equal(response.status, 403);
      const { error } = await response.json() as { error: string };
      assert.match(error, /project bound to this conversation/);
      assert.ok(!error.includes(otherProject));
    }

    assert.ok(await replaceMember(cluster.clusterId, replacement, isolated, 'isolated'));
    for (const file of [image, ordinary]) assert.equal((await open(file, former)).status, 403);
    await deleteCluster(cluster.clusterId);
    for (const file of [outside, brainFile]) assert.equal((await open(file, former, { exact: '1' })).status, 403);
    assert.equal(await (await fetch(base + preview.downloadUrl)).text(), 'Synthetic PNG bytes');
  } finally {
    for (const id of [viewer, replacement]) workflowCwds.delete(id);
    await deleteCluster(cluster.clusterId);
  }
});

test('explicit links open Gemini session scratch files read-only and nothing else in the provider home', async () => {
  const [viewer, former, replacement, removed, isolated, director, researcher, agent] = [
    'brain-viewer', 'brain-former', 'brain-replacement', 'brain-removed', 'brain-isolated', 'brain-director', 'brain-researcher', 'brain-agent',
  ];
  const cluster = await createCluster({ cwd: project, memberWorkflowIds: [viewer, former, isolated], memberAccessModes: { [isolated]: 'isolated' } });
  const research = await createCluster({ cwd: project, memberWorkflowIds: [director, researcher], research: { projectId: 'brain-fixture' } });
  for (const id of [viewer, replacement, agent]) workflowCwds.set(id, project);
  const chat = 'brain-chat', incognito = 'brain-incognito';
  workflows.set(chat, { config: { kind: 'chat' } } as never);
  workflows.set(incognito, { config: { kind: 'agent', incognito: true } } as never);
  for (const id of [chat, incognito]) workflowCwds.set(id, project);
  const gemini = path.join(home, '.gemini');
  const session = path.join(gemini, 'antigravity-cli', 'brain', 'abcdef00-0000-4000-8000-000000000054');
  const linkedSession = path.join(gemini, 'antigravity-cli', 'brain', 'abcdef00-0000-4000-8000-000000000055');
  const fixture = (file: string, contents: string | Buffer = 'Fixture') => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, contents);
    return file;
  };
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const image = fixture(path.join(session, 'scratch', 'sample.png'), Buffer.from(png, 'base64'));
  const audio = fixture(path.join(session, 'scratch', 'a', 'b', 'clip.ogg'), 'Synthetic Ogg bytes');
  const report = fixture(path.join(session, 'scratch', 'report.html'), '<img src="sample.png"><img src="../plan.png"><img src="linked.png">');
  const notes = fixture(path.join(session, 'scratch', 'notes.txt'), 'Scratch notes');
  const unrecorded = fixture(path.join(session, 'plan.png'), 'Unrecorded image');
  const outside = fixture(path.join(sandbox, 'brain-outside.png'), 'Outside image');
  const rejected = [
    unrecorded, fixture(path.join(gemini, 'settings.json')), fixture(path.join(gemini, 'antigravity-cli', 'installation_id')),
    fixture(path.join(session, '.system_generated', 'logs', 'transcript.jsonl')),
    ...['logs/run.txt', 'raw-tools/call.txt', 'worktrees/tree.txt', '.env', '.git/config', '.system_generated/steps.txt',
      'scratch/logs/run.txt', 'scratch/raw-tools/call.txt', 'scratch/worktrees/tree.txt', 'scratch/.env', 'scratch/.git/config',
      'scratch/.hidden/file.txt', 'scratch/test.key', 'scratch/credentials.json', 'scratch/plan.md.metadata.json',
      'scratch/plan.md.resolved.0'].map(name => fixture(path.join(session, ...name.split('/')))),
    path.join(session, 'scratch', 'a'), path.join(session, 'scratch', '..', 'plan.png'),
  ];
  fixture(path.join(sandbox, 'brain-linked-scratch', 'moved.txt'));
  mkdirSync(linkedSession, { recursive: true });
  for (const [alias, target] of [[path.join(session, 'scratch', 'linked.png'), outside],
    [path.join(session, 'scratch', 'linked-dir'), path.join(sandbox, 'brain-linked-scratch')],
    [path.join(linkedSession, 'scratch'), path.join(sandbox, 'brain-linked-scratch')]]) {
    try { symlinkSync(target, alias); }
    catch (err) { if (process.platform !== 'win32' || (err as NodeJS.ErrnoException).code !== 'EPERM') throw err; continue; }
    rejected.push(alias === path.join(session, 'scratch', 'linked.png') ? alias : path.join(alias, 'moved.txt'));
  }
  const open = (file: string, workflowId = viewer, sourceWorkflowId = '', options: Record<string, string> = { destination: '1' }) => fetch(
    base + '/api/file-content?' + new URLSearchParams({ path: file, workflowId, ...(sourceWorkflowId ? { sourceWorkflowId } : {}), ...options }));
  try {
    assert.ok(await replaceMember(cluster.clusterId, former, replacement));
    for (const [workflowId, source] of [[viewer, ''], [viewer, replacement], [viewer, former], [viewer, removed], [agent, '']]) {
      const response = await open(image, workflowId, source);
      assert.equal(response.status, 200, `${workflowId} from ${source}`);
      const preview = await response.json() as { type: string; resolvedPath: string; downloadUrl: string };
      assert.equal(preview.type, 'image');
      assert.equal(preview.resolvedPath, image);
      const download = await fetch(base + preview.downloadUrl);
      assert.match(download.headers.get('content-disposition') ?? '', /^attachment/);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(png, 'base64'));
      const inline = await open(image, workflowId, new URL(preview.downloadUrl, base).searchParams.get('sourceWorkflowId') ?? '', { destination: '1', exact: '1', bytes: '1' });
      assert.equal(inline.headers.get('content-type'), 'image/png');
      await inline.arrayBuffer();
    }
    // The chat link handler sends this shape for every Gemini path.
    const clip = await (await open(audio, viewer, removed, { previewHtml: '1', exact: '1' })).json() as { type: string; url: string };
    assert.equal(clip.type, 'audio');
    const range = await fetch(base + clip.url, { headers: { Range: 'bytes=10-12' } });
    assert.equal(range.status, 206);
    assert.equal(await range.text(), 'Ogg');
    assert.equal((await (await open(notes)).json() as { content: string }).content, 'Scratch notes');
    const html = await (await open(report, viewer, '', { previewHtml: '1' })).json() as { htmlPreview: string };
    assert.ok(html.htmlPreview.includes('data:image/png;base64,' + png));
    for (const hidden of ['Unrecorded image', 'Outside image']) assert.ok(!html.htmlPreview.includes(Buffer.from(hidden).toString('base64')));

    for (const file of rejected) assert.equal((await open(file)).status, 403, file.slice(gemini.length));
    assert.equal((await open(path.join(session, 'scratch', 'absent.png'))).status, 404);
    // Without an explicit link the path is still provider state: the file
    // browser, a bare-name search and a refresh request cannot reach it.
    for (const options of [{}, { exact: '1' }, { exact: '1', bytes: '1' }] as Array<Record<string, string>>) assert.equal((await open(image, viewer, '', options)).status, 403);
    assert.equal((await open('sample.png', viewer, '', {})).status, 404);
    assert.equal((await fetch(base + '/api/file-content?' + new URLSearchParams({ path: image, workflowId: viewer, sourceWorkflowId: viewer, exact: '1', destination: '1' }), { method: 'POST' })).status, 403);
    for (const [workflowId, source] of [[isolated, ''], [viewer, isolated], [director, ''], [researcher, director], [chat, ''], [incognito, ''], ['brain-unknown', '']]) {
      const response = await open(image, workflowId, source);
      assert.equal(response.status, 403, `${workflowId} from ${source}`);
    }
    const post = (route: string, body: object) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post('/api/files/write', { wfid: viewer, path: notes, content: 'Changed' })).status, 400);
    const imageWrite = await post('/api/image/write', { workflowId: viewer, path: image, dataUrl: 'data:image/png;base64,AA==' });
    assert.equal((await imageWrite.json() as { ok: boolean }).ok, false);
    assert.equal(readFileSync(notes, 'utf8'), 'Scratch notes');
    assert.deepEqual(readFileSync(image), Buffer.from(png, 'base64'));
  } finally {
    for (const id of [viewer, replacement, agent, chat, incognito]) workflowCwds.delete(id);
    for (const id of [chat, incognito]) workflows.delete(id);
    await deleteCluster(cluster.clusterId);
    await deleteCluster(research.clusterId);
  }
});
