import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
const sandbox = realpathSync(mkdtempSync(path.join(tmpdir(), 'arco-gemini-artifacts-')));
const home = path.join(sandbox, 'home'), project = path.join(home, 'project');
const workflowId = '21111111-2222-4333-8444-555555555555';
const sessionId = 'ec610c5f-77ae-4a38-ae0b-b0756c5502a9', otherSession = 'aa610c5f-77ae-4a38-ae0b-b0756c5502a9';
const store = path.join(project, '.arco', 'workflows', workflowId), copies = path.join(store, 'artifacts', 'gemini-artifacts', sessionId);
const appData = path.join(home, '.gemini', 'antigravity-cli'), brain = path.join(appData, 'brain', sessionId);
for (const p of [path.join(home, 'test-state'), path.join(store, 'artifacts'), path.join(brain, '.system_generated', 'logs'), path.join(brain, '.user_uploaded'), path.join(brain, 'scratch'), path.join(brain, 'media'), path.join(appData, 'brain', otherSession)]) mkdirSync(p, { recursive: true });
process.env.HOME = home; process.env.USERPROFILE = home; process.env.ARCO_HOME = path.join(home, 'test-state');
writeFileSync(path.join(home, 'test-state', 'settings.json'), JSON.stringify({ projects: [project], projectRoots: [] }));
writeFileSync(path.join(store, 'meta.json'), JSON.stringify({ name: 'Gemini fixture', cwd: project }));
writeFileSync(path.join(store, 'events.jsonl'), '');
after(() => rmSync(sandbox, { recursive: true, force: true }));
const { collectGeminiArtifacts, openGeminiArtifact, geminiSessionKey } = await import('./artifacts.js');
const outputs = await import('../../outputs.js');

test('only the finished artifacts of the workflow session reach Outputs without a project copy', async () => {
  writeFileSync(path.join(brain, 'walkthrough.md'), 'first');
  writeFileSync(path.join(brain, 'credentials.json'), '{}');
  writeFileSync(path.join(brain, 'walkthrough.md.metadata.json'), '{}');
  writeFileSync(path.join(brain, 'walkthrough.md.resolved.0'), 'snapshot');
  writeFileSync(path.join(brain, 'media', 'chart.png'), 'synthetic image');
  writeFileSync(path.join(brain, '.system_generated', 'logs', 'transcript.jsonl'), 'history');
  writeFileSync(path.join(brain, '.user_uploaded', 'upload.txt'), 'upload');
  writeFileSync(path.join(brain, 'scratch', 'draft.md'), 'scratch');
  writeFileSync(path.join(appData, 'brain', otherSession, 'other.md'), 'another session');
  writeFileSync(path.join(appData, 'installation_id'), 'settings');
  await collectGeminiArtifacts({ sessionId, storeCwd: project, workflowId });
  assert.equal(existsSync(copies), false);
  const list = await outputs.listOutputs(await outputs.outputContext(project, workflowId));
  const walkthrough = list.find(o => o.name === 'walkthrough.md');
  assert.equal(walkthrough?.source, 'Gemini artifact'); assert.equal(walkthrough?.primary, true);
  assert.equal(list.find(o => o.name === 'chart.png')?.primary, true);
  assert.equal(list.length, 2);
});

test('workflow grants are exact and reads reflect changes in the original', async () => {
  const key = sessionId + '/walkthrough.md';
  writeFileSync(path.join(brain, 'walkthrough.md'), 'second');
  const opened = await openGeminiArtifact(project, workflowId, { key });
  try { assert.equal(await opened.handle.readFile('utf8'), 'second'); }
  finally { await opened.handle.close(); }
  await assert.rejects(openGeminiArtifact(project, 'another-workflow', { key }));
  await assert.rejects(openGeminiArtifact(project, workflowId, { key: otherSession + '/walkthrough.md' }));
  await assert.rejects(openGeminiArtifact(project, workflowId, { key: sessionId + '/scratch/draft.md' }));
  writeFileSync(path.join(brain, 'walkthrough.md'), Buffer.alloc(25 * 1024 * 1024 + 1));
  await assert.rejects(openGeminiArtifact(project, workflowId, { key }));
  rmSync(path.join(brain, 'walkthrough.md'));
  await assert.rejects(openGeminiArtifact(project, workflowId, { key }));
});

test('a folder replaced with a link after registration cannot redirect a read', async () => {
  const outside = path.join(sandbox, 'elsewhere');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'chart.png'), 'private');
  renameSync(path.join(brain, 'media'), path.join(brain, 'original'));
  symlinkSync(outside, path.join(brain, 'media'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(openGeminiArtifact(project, workflowId, { key: sessionId + '/media/chart.png' }));
});
test('a mature session keeps earlier outputs and records files past the old per-session limit', async () => {
  const mature = 'bc610c5f-77ae-4a38-ae0b-b0756c5502a9';
  const dir = path.join(appData, 'brain', mature);
  const earlier = 'zz-older/remembered.html';
  mkdirSync(path.join(dir, 'zz-older'), { recursive: true });
  writeFileSync(path.join(dir, earlier), 'earlier');
  const options = { sessionId: mature, storeCwd: project, workflowId };
  assert.equal(await collectGeminiArtifacts(options), true);
  const noise = path.join(dir, 'middle');
  mkdirSync(noise);
  for (let i = 0; i < 200; i++) writeFileSync(path.join(noise, `fixture-${i}.txt`), '');
  const later = 'zz-older/review.html';
  writeFileSync(path.join(dir, later), 'later');
  assert.equal(await collectGeminiArtifacts(options), true);
  for (const relative of [earlier, later]) {
    const { handle } = await openGeminiArtifact(project, workflowId, { key: mature + '/' + relative });
    await handle.close();
  }
});

test('a chat link into a session folder names the session artifact, never hidden or working files', () => {
  const session = `/srv/fixture-profile/.gemini/antigravity-cli/brain/${sessionId}`;
  assert.equal(geminiSessionKey(`${session}/review.html`), `${sessionId}/review.html`);
  assert.equal(geminiSessionKey(['D:', 'fixture-profile', '.gemini', 'antigravity-cli', 'brain', sessionId.toUpperCase(), 'media', 'chart.png'].join('\\')), `${sessionId}/media/chart.png`);
  for (const refused of ['.system_generated/logs/transcript.jsonl', 'review.html.metadata.json', 'scratch/draft.md', '../outside.md', 'a/../b.md'])
    assert.equal(geminiSessionKey(`${session}/${refused}`), null, refused);
  assert.equal(geminiSessionKey('/srv/fixture-profile/project/review.html'), undefined, 'other paths are not session links');
});
