import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

// Keep the real viewer/save lifecycle; replace rendering-only integrations.
async function viewer() {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./FileViewerModal.tsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    loader: { '.css': 'empty' },
    plugins: [{ name: 'viewer-fixtures', setup(build) {
      build.onResolve({ filter: /\.css$/ }, args => ({ path: args.path, namespace: 'style' }));
      build.onLoad({ filter: /.*/, namespace: 'style' }, () => ({ contents: '' }));
      build.onResolve({ filter: /^react$/, namespace: 'fixture' }, args => ({ path: args.path, external: true }));
      build.onResolve({ filter: /(?:CodeEditor|AiEditAffordance|WorkSurfaceControls)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path.endsWith('CodeEditor')
        ? `const React = require('react'); exports.CodeEditor = React.forwardRef((p, ref) => React.createElement('textarea', {value:p.value, readOnly:p.readOnly, onInput:e=>p.onChange(e.target.value)}));`
        : args.path.endsWith('WorkSurfaceControls')
          ? `const React = require("react"); exports.contentSurfaceSize = {}; exports.WorkSurfaceControls = p => React.createElement("span", {"data-size-key": p.storageKey});`
          : `exports.AiEditAffordance = () => null;` }));
    } }],
  });
  const module = { exports: {} as { FileViewerModal: React.ComponentType<any> } };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  return module.exports.FileViewerModal;
}

test('B150: edits made during a pending save stay visible and require another save', async () => {
  const Component = await viewer();
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost' });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const install = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator']) install(key, (dom.window as any)[key]);
  install('IS_REACT_ACT_ENVIRONMENT', true);
  let resolveSave!: (value: Response) => void;
  const writes: string[] = [];
  install('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      writes.push(JSON.parse(init.body as string).content);
      return new Promise<Response>(resolve => { resolveSave = resolve; });
    }
    return Response.json({ type: 'text', content: 'initial', size: 7 });
  });
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => { root.render(React.createElement(Component, { path: 'fixture.txt', editContext: { cwd: '/projects/fixture' }, initialEditing: true, onClose() {} })); });
    const edit = async (text: string) => act(async () => {
      const input = dom.window.document.querySelector('textarea')!;
      input.value = text;
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    const save = () => [...dom.window.document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'SAVE')!;
    await edit('submitted');
    await act(async () => { save().click(); });
    assert.deepEqual(writes, ['submitted']);
    await edit('new unsaved text');
    await act(async () => { resolveSave(Response.json({ ok: true })); });
    assert.equal(dom.window.document.querySelector('textarea')?.value, 'new unsaved text');
    assert.equal(save().disabled, false);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator', 'IS_REACT_ACT_ENVIRONMENT', 'fetch']) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else delete (globalThis as any)[key];
    }
  }
});

test('Escape closes the viewer and leaves a panel underneath open', async () => {
  const Component = await viewer();
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost' });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const install = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator']) install(key, (dom.window as any)[key]);
  install('IS_REACT_ACT_ENVIRONMENT', true);
  install('fetch', async () => Response.json({ type: 'text', content: 'initial', size: 7 }));
  // The panel under the viewer, with the rule SlideOut uses: it was mounted
  // first, listens on window, and closes unless the event is already handled.
  let panelCloses = 0;
  dom.window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) panelCloses += 1; });
  let viewerCloses = 0;
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => { root.render(React.createElement(Component, { path: 'fixture.txt', onClose() { viewerCloses += 1; } })); });
    await act(async () => {
      dom.window.document.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    assert.equal(viewerCloses, 1);
    assert.equal(panelCloses, 0);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator', 'IS_REACT_ACT_ENVIRONMENT', 'fetch']) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else delete (globalThis as any)[key];
    }
  }
});


test('the viewer offers distinct paths and loads the chosen PDF with its authorized URL', async () => {
  const Component = await viewer();
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost' });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const install = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator']) install(key, (dom.window as any)[key]);
  install('IS_REACT_ACT_ENVIRONMENT', true);
  const requests: string[] = [];
  install('fetch', async (url: string) => {
    requests.push(String(url));
    return Response.json(requests.length === 1 ? { type: 'choices', choices: [
      { workflowId: 'member-one', name: 'Member', resolvedPath: '/project/a/report.pdf', readUrl: '/api/file-content?choice=a' },
      { workflowId: 'member-one', name: 'Member', resolvedPath: '/project/b/report.pdf', readUrl: '/api/file-content?choice=b' },
    ] } : { type: 'pdf', size: 123, resolvedPath: '/project/b/report.pdf', url: '/api/stream?choice=b', downloadUrl: '/api/stream?choice=b&download=1' });
  });
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(React.createElement(Component, { path: 'report.pdf', fallback: { cwd: '/project', workflowId: 'viewer', sourceWorkflowId: 'source' }, onClose() {} })));
    assert.match(requests[0], /workflowId=viewer/);
    assert.match(requests[0], /sourceWorkflowId=source/);
    const choices = [...dom.window.document.querySelectorAll('button')].filter(button => button.textContent?.includes('/project/'));
    assert.equal(choices.length, 2);
    await act(async () => choices[1].click());
    assert.equal(requests[1], '/api/file-content?choice=b');
    assert.equal(dom.window.document.querySelector('iframe')?.getAttribute('src'), '/api/stream?choice=b');
    assert.match(dom.window.document.body.textContent || '', /\/project\/b\/report\.pdf/);
    assert.equal(dom.window.document.querySelector('a[download]')?.getAttribute('href'), '/api/stream?choice=b&download=1');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator', 'IS_REACT_ACT_ENVIRONMENT', 'fetch']) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]); else delete (globalThis as any)[key];
    }
  }
});

test('an incomplete search offers to open a single listed result or keep searching', async () => {
  const Component = await viewer();
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost' });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const install = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator']) install(key, (dom.window as any)[key]);
  install('IS_REACT_ACT_ENVIRONMENT', true);
  const requests: string[] = [];
  install('fetch', async (url: string) => {
    requests.push(url);
    return Response.json(requests.length === 1 ? {
      type: 'choices', truncated: true, error: 'Search incomplete: a.txt. Searched: /project.',
      searchMoreUrl: '/api/file-content?searchPass=1',
      choices: [{ name: 'Project', resolvedPath: '/project/a.txt', readUrl: '/api/file-content?choice=a' }],
    } : { type: 'text', content: 'Opened the chosen result.', size: 25 });
  });
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(React.createElement(Component, { path: 'a.txt', onClose() {} })));
    const { document } = dom.window;
    assert.match(document.body.textContent || '', /Search incomplete\. Select a path below to open it\. Choose SEARCH MORE/);
    assert.equal(document.querySelector('details')?.open, false);
    assert.equal(document.querySelector('details summary')?.textContent, 'Search details');
    assert.equal(requests.length, 1);
    const choice = [...document.querySelectorAll('button')].find(button => button.textContent?.includes('/project/a.txt'));
    assert.match(choice?.textContent || '', /^Open a\.txt/);
    await act(async () => choice!.click());
    assert.equal(requests[1], '/api/file-content?choice=a');
    assert.match(document.body.textContent || '', /Opened the chosen result/);
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator', 'IS_REACT_ACT_ENVIRONMENT', 'fetch']) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]); else delete (globalThis as any)[key];
    }
  }
});

async function mediaViewer(type: 'audio' | 'video', check: (document: Document) => void) {
  const Component = await viewer();
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost' });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const install = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator']) install(key, (dom.window as any)[key]);
  install('IS_REACT_ACT_ENVIRONMENT', true);
  install('fetch', async () => Response.json({ type, url: '/media', size: 10, resolvedPath: '/fixture/media' }));
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => { root.render(React.createElement(Component, { path: 'media', onClose() {} })); });
    check(dom.window.document);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const key of ['window', 'document', 'HTMLElement', 'Event', 'navigator', 'IS_REACT_ACT_ENVIRONMENT', 'fetch']) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else delete (globalThis as any)[key];
    }
  }
}

test('audio viewer fits its controls and keeps its own size setting', async () => {
  await mediaViewer('audio', doc => {
    const surface = doc.querySelector<HTMLElement>('[data-dialog-surface="viewer"]')!;
    assert.equal(surface.style.height, 'auto');
    assert.ok(surface.querySelector('audio[controls]'));
    assert.ok(surface.querySelector('[data-size-key="file-viewer-audio"]'));
  });
});

test('video fills its available area without cropping and keeps its own size setting', async () => {
  await mediaViewer('video', doc => {
    const surface = doc.querySelector<HTMLElement>('[data-dialog-surface="viewer"]')!;
    const video = surface.querySelector<HTMLVideoElement>('video[controls]')!;
    assert.equal(video.style.width, '100%');
    assert.equal(video.style.height, '100%');
    assert.equal(video.style.objectFit, 'contain');
    assert.ok(surface.querySelector('[data-size-key="file-viewer-video"]'));
  });
});
