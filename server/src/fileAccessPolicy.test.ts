import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

// Direct invocation is isolated too; imports that capture HOME happen below.
// Match the canonical paths returned by confinement, including symlinked temp roots.
const fixture = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'arco-file-policy-')));
const home = path.join(fixture, 'home');
const project = path.join(fixture, 'mount', 'project');
const outside = path.join(fixture, 'media');
const customProvider = path.join(fixture, 'provider');
for (const dir of [home, project, outside, customProvider, path.join(home, '.codex')]) mkdirSync(dir, { recursive: true });
process.env.ARCO_HOME = path.join(fixture, 'state');
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.CODEX_HOME = customProvider;
process.env.ARCO_UPLOADS_DIR = path.join(fixture, 'uploads');
const { UPSTREAM_STATE_DIRECTORY } = await import('./envAliases.js');
const { assertSpellingSafe, assertSafePath, isProtectedRoot, confinedPath, safeDirectory, createReadAccessContext } = await import('./fileAccessPolicy.js');
const { resolveBoundCwd } = await import('./http/writeConfinement.js');
const { patchSettings } = await import('./settings.js');
const { resolveBrowserRead, listBrowserDirectory, resolveWorkflowDocument } = await import('./http/readConfinement.js');
const { workflowCwds } = await import('./server/state.js');
const { resolveMediaInput, resolveMediaOutputDir } = await import('./media/ffmpeg.js');
const { SCRATCH_ROOT } = await import('./media/scratch.js');
const { readFileForExplorer } = await import('./http/fileRead.js');
after(() => rmSync(fixture, { recursive: true, force: true }));

function file(name: string, contents = 'fixture'): string {
  mkdirSync(path.dirname(name), { recursive: true });
  writeFileSync(name, contents);
  return name;
}
const inside = file(path.join(project, 'document.txt'));
const external = file(path.join(outside, 'clip.wav'));
const credential = file(path.join(home, '.codex', 'auth.json'));
const customCredential = file(path.join(customProvider, 'session.txt'));
symlinkSync(inside, path.join(project, 'inside-link'));
symlinkSync(outside, path.join(project, 'escape'));
symlinkSync(customProvider, path.join(project, 'provider-link'));

test('project roots work outside HOME; content grants do not come from arbitrary cwd', async () => {
  await patchSettings({ defaultWorkingDirectory: project });
  assert.equal(await resolveBrowserRead(inside), inside);
  assert.equal(await resolveBrowserRead('document.txt', project), inside);
  assert.equal((await readFileForExplorer(inside)).type, 'text');
  await assert.rejects(resolveBrowserRead(external));
  await assert.rejects(resolveBrowserRead(external, outside));
  await assert.rejects(resolveBrowserRead('document.txt'));
  await assert.rejects(resolveBrowserRead(inside, project, 'unknown-workflow'));
});

test('canonical containment accepts inward links and denies outward and provider links', async () => {
  assert.equal(confinedPath(path.join(project, 'inside-link'), [project]), inside);
  assert.throws(() => confinedPath(path.join(project, 'escape', 'clip.wav'), [project]));
  assert.throws(() => confinedPath(path.join(project, 'provider-link', 'session.txt'), [project]));
  assert.throws(() => confinedPath(project, [project]));
  assert.throws(() => confinedPath(path.join(project, '..', '..', 'media', 'clip.wav'), [project]));
  const alias = path.join(fixture, 'project-alias');
  symlinkSync(project, alias);
  assert.equal(confinedPath(path.join(alias, 'document.txt'), [alias]), inside);
  assert.equal(confinedPath(inside, [alias]), inside);
});

test('a symlinked temporary parent returns canonical paths and leaves Library protected', () => {
  const parentAlias = path.join(fixture, 'temporary-parent');
  symlinkSync(path.join(fixture, 'mount'), parentAlias);
  const spelledProject = path.join(parentAlias, 'project');
  const spelledFile = path.join(spelledProject, 'document.txt');
  assert.equal(safeDirectory(spelledProject), realpathSync(project));
  assert.equal(confinedPath(spelledFile, [spelledProject]), realpathSync(inside));
  const library = path.join(home, 'Library');
  mkdirSync(library);
  assert.throws(() => safeDirectory(library));
  assert.equal(safeDirectory(fixture), realpathSync(fixture));
});

test('registration, settings and broad HOME cannot authorize protected state', async () => {
  for (const dir of [path.parse(project).root, path.dirname(credential), customProvider, path.join(project, 'provider-link')]) {
    assert.throws(() => safeDirectory(dir));
  }
  await patchSettings({ defaultWorkingDirectory: customProvider });
  assert.equal((await resolveBoundCwd(customProvider, undefined)).ok, false);
  await patchSettings({ defaultWorkingDirectory: project });
  for (const p of [credential, customCredential, file(path.join(project, '.env')), path.join(home, '.arco', 'settings.json')]) {
    assert.throws(() => confinedPath(p, [home, project, customProvider]));
    await assert.rejects(resolveBrowserRead(p, home));
  }
  const example = file(path.join(project, '.env.example'));
  assert.equal(confinedPath(example, [project]), example);
});

test('picker navigation reveals ordinary directories without granting their files', async () => {
  const result = await listBrowserDirectory(fixture, true);
  assert.ok(result.entries.some((e) => e.name === 'media'));
  assert.ok(!result.entries.some((e) => e.name === 'provider'));
  await assert.rejects(listBrowserDirectory(path.dirname(credential), true));
  await assert.rejects(listBrowserDirectory(outside, false));
  await assert.rejects(listBrowserDirectory(path.parse(project).root, true));
  const listing = await listBrowserDirectory(project, false);
  assert.ok(listing.entries.some((e) => e.name === 'inside-link'));
  assert.ok(!listing.entries.some((e) => e.name === 'escape'));
  const nested = path.join(project, 'nested');
  mkdirSync(nested);
  symlinkSync(inside, path.join(nested, 'sibling-link'));
  assert.ok((await listBrowserDirectory(nested, false)).entries.some((e) => e.name === 'sibling-link'));
});

test('bound workflows, saved artifacts, uploads and scratch retain narrow access', async () => {
  workflowCwds.set('fixture-workflow', project);
  assert.equal(await resolveBrowserRead('document.txt', outside, 'fixture-workflow'), inside);
  const artifact = file(path.join(project, '.arco', 'workflows', 'fixture-workflow', 'artifacts', 'report.md'));
  assert.equal(await resolveBrowserRead('report.md', project, 'fixture-workflow'), artifact);
  assert.equal(await resolveWorkflowDocument(project, 'saved-workflow', 'artifacts', 'saved.md').catch(() => null), null);
  const saved = file(path.join(project, '.arco', 'workflows', 'saved-workflow', 'artifacts', 'saved.md'));
  assert.equal(await resolveWorkflowDocument(project, 'saved-workflow', 'artifacts', 'saved.md'), saved);
  await assert.rejects(resolveWorkflowDocument(project, '../../escape', 'artifacts', 'saved.md'));
  const events = file(path.join(project, '.arco', 'workflows', 'fixture-workflow', 'events.jsonl'));
  await assert.rejects(resolveBrowserRead(events, project));
  const scratch = file(path.join(SCRATCH_ROOT, 'fixture', 'clip.wav'));
  const upload = file(path.join(process.env.ARCO_UPLOADS_DIR!, 'fixture.png'));
  assert.equal(await resolveBrowserRead(scratch), scratch);
  assert.equal(await resolveBrowserRead(upload), upload);
  workflowCwds.delete('fixture-workflow');
});

test('a bound tab and the project document list can open Git-confirmed worktree files', async () => {
  const main = path.join(home, 'worktree-project');
  const linked = path.join(fixture, 'linked checkout');
  mkdirSync(main);
  const git = (...args: string[]) => execFileSync('git', ['-C', main, ...args], { stdio: 'pipe' });
  git('init', '-b', 'main');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'core.hooksPath=none',
    'commit', '--allow-empty', '-m', 'Fixture');
  git('worktree', 'add', '-b', 'review', linked);
  workflowCwds.set('worktree-main', main);
  const knownProjects = file(path.join(process.env.ARCO_HOME!, 'known-cwds.json'), JSON.stringify([main]));
  try {
    const document = file(path.join(linked, 'branch-note.md'), 'Branch fixture');
    const protectedFile = file(path.join(linked, 'credentials.txt'));
    const privateArtifact = file(path.join(linked, '.arco', 'workflows', 'other', 'artifacts', 'note.md'));
    const siblingEscape = path.join(linked, 'escape.md');
    symlinkSync(external, siblingEscape, 'file');

    const selected = await resolveBrowserRead(document, outside, 'worktree-main');
    assert.equal((await readFileForExplorer(selected) as { content?: string }).content, 'Branch fixture');
    assert.equal(await resolveBrowserRead(path.relative(main, document), main, 'worktree-main'), selected);
    const parentAlias = path.join(fixture, 'worktree-parent-alias');
    symlinkSync(fixture, parentAlias, 'junction');
    const aliased = await resolveBrowserRead(path.join(parentAlias, 'linked checkout', 'branch-note.md'), main, 'worktree-main');
    assert.equal(realpathSync.native(aliased), realpathSync.native(selected));
    await assert.rejects(resolveBrowserRead(document));
    await assert.rejects(resolveBrowserRead(document, outside));
    await assert.rejects(resolveBrowserRead(protectedFile, main, 'worktree-main'));
    await assert.rejects(resolveBrowserRead(privateArtifact, main, 'worktree-main'));
    await assert.rejects(resolveBrowserRead(siblingEscape, main, 'worktree-main'));
    await assert.rejects(listBrowserDirectory(linked, false));

    const { collectDocsPage } = await import('./explorerDocs.js');
    const { scanBudget } = await import('./projectScan.js');
    // The routes keep their short production deadlines. This fixture asserts
    // what a completed scan includes, so it uses a budget a slow hosted runner
    // cannot exhaust, and a partial page fails with what was actually seen.
    const generous = () => scanBudget(50_000, 60_000);
    const seen = (page: { partial: boolean; entries: { rel: string; branch?: string }[] }) =>
      JSON.stringify({ partial: page.partial, entries: page.entries.map(({ rel, branch }) => ({ rel, branch })) });
    const overview = await collectDocsPage({ budget: generous() });
    assert.equal(overview.partial, false, seen(overview));
    // Git for Windows may expand an 8.3 alias that Node kept in the fixture path.
    const projectRoot = realpathSync.native(main);
    assert.ok(overview.projects?.some(project => realpathSync.native(project.cwd) === projectRoot),
      'a project with only a sibling document remains selectable');
    assert.deepEqual(overview.entries, []);
    const page = await collectDocsPage({ project: main, budget: generous() });
    assert.equal(page.partial, false, seen(page));
    assert.deepEqual(page.entries.map(({ branch, cwd, rel }) => ({ branch, cwd: realpathSync.native(cwd), rel })), [
      { branch: 'review', cwd: projectRoot, rel: 'branch-note.md' },
    ], seen(page));
    const listed = await resolveBrowserRead(page.entries[0].path, page.entries[0].cwd);
    assert.equal(realpathSync.native(listed), realpathSync.native(selected));

    const mainDocument = file(path.join(main, 'main-note.md'));
    workflowCwds.set('worktree-linked', linked);
    const openedMain = await resolveBrowserRead(mainDocument, linked, 'worktree-linked');
    assert.equal(realpathSync.native(openedMain), realpathSync.native(mainDocument));
    workflowCwds.delete('worktree-linked');

    git('worktree', 'remove', '--force', linked);
    file(document, 'Ordinary replacement directory');
    await assert.rejects(resolveBrowserRead(document, main, 'worktree-main'));
    const removed = await collectDocsPage({ project: main, budget: generous() });
    assert.equal(removed.partial, false, seen(removed));
    assert.ok(removed.entries.every(item => !item.branch), seen(removed));
  } finally {
    workflowCwds.delete('worktree-main');
    workflowCwds.delete('worktree-linked');
    rmSync(knownProjects);
  }
});

test('runtime uploads allow direct files without exposing other runtime state', () => {
  const state = process.env.ARCO_HOME!;
  const uploads = path.join(state, 'uploads');
  const picture = file(path.join(uploads, 'picture.png'));
  const auth = file(path.join(state, 'auth.json'));
  const settings = path.join(state, 'settings.json');
  const nested = file(path.join(uploads, 'nested', 'picture.png'));
  const secret = file(path.join(uploads, '.env'));
  const alias = path.join(fixture, 'state-alias');
  symlinkSync(state, alias, 'dir');
  assert.equal(confinedPath(picture, [uploads]), picture);
  assert.equal(confinedPath(path.join(alias, 'uploads', 'picture.png'), [path.join(alias, 'uploads')]), picture);
  for (const target of [auth, settings, nested, secret]) {
    assert.throws(() => assertSafePath(target));
  }
  assert.throws(() => confinedPath(path.join(alias, 'settings.json'), [alias]));
  const escape = path.join(uploads, 'linked-settings');
  symlinkSync(settings, escape);
  assert.throws(() => confinedPath(escape, [uploads]));
  assert.throws(() => assertSafePath(path.join(project, '.arco', 'uploads', 'picture.png')));
});

test('media requires explicit finite roots and checks outputs, scratch and secrets equally', () => {
  const confined = { cwd: project, unconfined: false };
  assert.equal(resolveMediaInput(confined, inside), inside);
  assert.throws(() => resolveMediaInput(confined, external));
  assert.throws(() => resolveMediaInput({ ...confined, unconfined: true }, external));
  const granted = { ...confined, unconfined: true, allowedRoots: [outside] };
  assert.equal(resolveMediaInput(granted, external), external);
  assert.equal(resolveMediaOutputDir(granted, outside, external), outside);
  assert.throws(() => resolveMediaOutputDir(confined, outside, inside));
  assert.throws(() => resolveMediaInput(granted, path.join(project, 'escape', 'clip.wav')));
  for (const p of [credential, customCredential]) assert.throws(() => resolveMediaInput({ unconfined: true, allowedRoots: [home, customProvider] }, p));
  const scratchEscape = path.join(SCRATCH_ROOT, 'fixture', 'escaped.wav');
  symlinkSync(external, scratchEscape);
  assert.throws(() => resolveMediaInput(confined, scratchEscape));
});

test('OS pseudo-files stay denied regardless of caller roots', () => {
  if (process.platform !== 'win32') {
    assert.throws(() => confinedPath('/proc/self/environ', ['/proc', '/']));
    assert.throws(() => confinedPath('/dev/zero', ['/dev']));
    assert.throws(() => safeDirectory('/etc'));
  }
});

test('raw media HTTP grants are global, finite, Range-capable and immediately revocable', async () => {
  const { tryHandleMediaOpsRoutes } = await import('./http/mediaOpsRoutes.js');
  const server = createServer((req, res) => { void tryHandleMediaOpsRoutes(req, res); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const raw = (target: string, range?: string) => fetch(`http://127.0.0.1:${port}/api/media/raw?${new URLSearchParams({ path: target, cwd: project })}`, { headers: range ? { Range: range } : {} });
  try {
    // A repository cannot grant itself extra read authority.
    file(path.join(project, '.arco', 'settings.json'), JSON.stringify({ mediaUnconfined: true, mediaAllowedRoots: [outside] }));
    assert.equal((await raw(external)).status, 403);
    await patchSettings({ mediaUnconfined: true });
    assert.equal((await raw(external)).status, 403);
    await patchSettings({ mediaAllowedRoots: [outside] });
    const response = await raw(external, 'bytes=0-2');
    assert.equal(response.status, 206);
    assert.equal(await response.text(), 'fix');
    assert.equal(response.headers.get('content-range'), 'bytes 0-2/7');
    assert.equal((await raw(credential)).status, 403);
    await patchSettings({ mediaAllowedRoots: [] });
    assert.equal((await raw(external)).status, 403);
    const inProject = await raw(inside);
    assert.equal(inProject.status, 200);
    assert.equal(await inProject.text(), 'fixture');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('runtime aliases and scratch aliases cannot authorize account state', async () => {
  const runtime = process.env.ARCO_HOME!;
  const moved = path.join(fixture, 'runtime-volume');
  file(path.join(runtime, 'provider-accounts', 'fixture', 'session.txt'));
  renameSync(runtime, moved);
  symlinkSync(moved, runtime);
  const privateFile = path.join(moved, 'provider-accounts', 'fixture', 'session.txt');
  assert.throws(() => confinedPath(privateFile, [moved]));
  assert.throws(() => safeDirectory(path.dirname(privateFile)));
  const scratchFile = path.join(SCRATCH_ROOT, 'fixture', 'clip.wav');
  assert.equal(resolveMediaInput({ unconfined: false }, scratchFile), path.join(moved, 'media-scratch', 'fixture', 'clip.wav'));
  rmSync(SCRATCH_ROOT, { recursive: true });
  symlinkSync(path.join(moved, 'provider-accounts'), SCRATCH_ROOT);
  assert.throws(() => resolveMediaInput({ unconfined: false }, path.join(SCRATCH_ROOT, 'fixture', 'session.txt')));
});

test('relocated runtime homes and their aliases keep private state protected', () => {
  const previous = process.env.ARCO_HOME;
  const relocated = path.join(project, 'runtime-home');
  const alias = path.join(project, 'runtime-alias');
  const settings = file(path.join(relocated, 'settings.json'));
  const account = file(path.join(relocated, 'provider-accounts', 'fixture', 'session.txt'));
  const artifact = file(path.join(relocated, 'workflows', 'fixture', 'artifacts', 'report.md'));
  symlinkSync(relocated, alias);
  try {
    for (const runtime of [relocated, alias]) {
      process.env.ARCO_HOME = runtime;
      for (const denied of [settings, account, path.join(alias, 'settings.json'), path.join(alias, 'provider-accounts', 'fixture', 'session.txt')]) {
        assert.throws(() => confinedPath(denied, [project]), `private runtime file: ${path.basename(denied)}`);
        assert.throws(() => resolveMediaInput({ cwd: project, unconfined: true, allowedRoots: [project] }, denied));
      }
      assert.throws(() => safeDirectory(relocated));
      assert.throws(() => safeDirectory(alias));
      assert.equal(confinedPath(artifact, [project]), artifact);
      assert.equal(confinedPath(path.join(alias, 'workflows', 'fixture', 'artifacts', 'report.md'), [project]), artifact);
      assert.equal(confinedPath(inside, [project]), inside);
    }
  } finally {
    if (previous === undefined) delete process.env.ARCO_HOME;
    else process.env.ARCO_HOME = previous;
  }
});

test('upstream state stays private inside project grants and through aliases', () => {
  const legacy = path.join(project, UPSTREAM_STATE_DIRECTORY);
  const secret = file(path.join(legacy, 'provider-accounts', 'fixture', 'session.txt'));
  const alias = path.join(project, 'upstream-state-alias');
  symlinkSync(legacy, alias);
  for (const target of [secret, path.join(alias, 'provider-accounts', 'fixture', 'session.txt')]) {
    assert.throws(() => confinedPath(target, [project]));
    assert.throws(() => resolveMediaInput({ cwd: project, unconfined: true, allowedRoots: [project] }, target));
  }
  assert.throws(() => safeDirectory(legacy));
  assert.throws(() => safeDirectory(alias));
});

test('missing authorized media retains the existing recovery codes without running a model', async () => {
  const access = { cwd: project, unconfined: false };
  const hasCode = (code: string) => (err: unknown) => (err as { code?: string }).code === code;
  assert.throws(() => resolveMediaInput(access, 'missing.wav'), hasCode('input-missing'));
  assert.throws(() => resolveMediaOutputDir(access, path.join(project, 'missing-output'), inside), hasCode('output-dir-missing'));
  const { runDemucsStems } = await import('./media/demucs.js');
  await assert.rejects(runDemucsStems(project, 'missing.wav'), hasCode('input-missing'));
});

// Run Windows lexical checks on every host; no Windows filesystem is needed.
test('Windows temporary project paths stay usable without opening application state', () => {
  const base = path.win32.join('Q:', path.win32.sep, 'fixture', 'AppData');
  assert.doesNotThrow(() => assertSpellingSafe(path.win32.join(base, 'Local', 'Temp', 'project', 'document.txt'), path.win32));
  for (const segments of [
    ['Roaming', 'provider', 'session.txt'], ['Local', 'provider', 'session.txt'],
    ['Local', 'Temp', 'project', '.codex', 'session.txt'],
    ['Local', 'Temp', 'project', '.env'], ['Local', 'Temp', 'project', '.arco', 'settings.json'],
    ['Local', 'Temp-other', 'document.txt'],
    ['Local', 'Temp', 'project', 'AppData', 'provider', 'session.txt'],
  ]) assert.throws(() => assertSpellingSafe(path.win32.join(base, ...segments), path.win32));
});

test('Windows local application root excludes only Temp from its protected subtree', () => {
  const local = path.win32.join('Q:', path.win32.sep, 'fixture', 'AppData', 'Local');
  const temp = path.win32.join(local, 'Temp', 'project', 'document.txt');
  assert.equal(isProtectedRoot(local, temp, path.win32.join(local, 'Temp'), path.win32), false);
  assert.equal(isProtectedRoot(local.toLowerCase(), temp.toUpperCase(), path.win32.join(local, 'Temp'), path.win32), false);
  for (const name of ['', 'provider', 'Temp-other']) {
    assert.equal(isProtectedRoot(local, path.win32.join(local, name), path.win32.join(local, 'Temp'), path.win32), true);
  }
  // A provider configured in Temp keeps its separate, unconditional denial.
  assert.equal(isProtectedRoot(path.win32.dirname(temp), temp, undefined, path.win32), true);
  assert.equal(isProtectedRoot(local, temp, undefined, path.win32), true);
  const appData = path.win32.dirname(local);
  assert.equal(isProtectedRoot(appData, temp, path.win32.join(local, 'Temp'), path.win32), false);
  assert.equal(isProtectedRoot(appData, path.win32.join(appData, 'Roaming', 'session.txt'), path.win32.join(local, 'Temp'), path.win32), true);
});


test('workflow scratch is checked only by the scoped conversation reader and cannot name runtime state', async () => {
  const owner = 'scratch-owner';
  const scratch = path.join(project, '.arco', 'workflows', owner, 'scratch');
  const note = file(path.join(scratch, 'note.txt'));
  const runtime = path.join(home, '.arco', 'workflows', owner, 'scratch');
  const customRuntime = path.join(process.env.ARCO_HOME!, '.arco', 'workflows', owner, 'scratch');
  const access = await createReadAccessContext();
  assert.equal(await access.workflowFile(note, project, project, owner, 'scratch'), note);
  await assert.rejects(access.inspect(note, undefined, 'file'), { code: 'EACCES' });
  await assert.rejects(resolveBrowserRead(note, project), { code: 'EACCES' });
  await assert.rejects(listBrowserDirectory(scratch, false, access), { code: 'EACCES' });
  await assert.rejects(access.workflowFile(file(path.join(scratch, 'nested', '.arco', 'settings.json')), project, project, owner, 'scratch'), { code: 'EACCES' });
  const linkedOwner = 'linked-scratch-owner';
  const linkedRoot = path.join(project, '.arco', 'workflows', linkedOwner, 'scratch');
  mkdirSync(path.dirname(linkedRoot), { recursive: true });
  symlinkSync(scratch, linkedRoot, 'junction');
  await assert.rejects(access.workflowFile(path.join(linkedRoot, 'note.txt'), project, project, linkedOwner, 'scratch'), { code: 'EACCES' });
  const artifacts = path.join(project, '.arco', 'workflows', owner, 'artifacts');
  const image = file(path.join(artifacts, 'chart.png'));
  assert.equal(await access.workflowFile(image, project, project, owner, 'artifacts'), image);
  const nested = file(path.join(artifacts, 'nested', '.arco', 'plans', 'private.md'));
  await assert.rejects(access.workflowFile(nested, project, project, owner, 'artifacts'), { code: 'EACCES' });
  const linkedArtifacts = path.join(project, '.arco', 'workflows', linkedOwner, 'artifacts');
  symlinkSync(artifacts, linkedArtifacts, 'junction');
  await assert.rejects(access.workflowFile(path.join(linkedArtifacts, 'chart.png'), project, project, linkedOwner, 'artifacts'), { code: 'EACCES' });
  const runtimeAlias = file(path.join(process.env.ARCO_HOME!, '.arco', 'workflows', owner, 'artifacts', 'chart.png'));
  await assert.rejects(access.workflowFile(runtimeAlias, process.env.ARCO_HOME!, process.env.ARCO_HOME!, owner, 'artifacts'), { code: 'EACCES' });
  for (const [root, cwd] of [[runtime, home], [customRuntime, process.env.ARCO_HOME!]]) {
    const target = file(path.join(root, 'runtime.txt'));
    await assert.rejects(access.workflowFile(target, cwd, cwd, owner, 'scratch'), { code: 'EACCES' });
  }
});
