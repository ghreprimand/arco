import { after, test } from 'node:test';
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { linkTextFiles, projectlessConversationFileUrl, resolveChatFilePath, type WrittenFilesIndex } from '../utils/chatFileLinks';

const empty = (): WrittenFilesIndex => ({ byBasename: new Map(), byTail: new Map() });
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith('.css') ? { format: 'module', source: 'export default {};', shortCircuit: true } : next(url, context);
  },
});
after(() => styles.deregister());

function renderChatFileLink(element: React.ReactElement): string {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'React');
  Object.defineProperty(globalThis, 'React', { configurable: true, value: React });
  try { return renderToStaticMarkup(element); }
  finally {
    if (previous) Object.defineProperty(globalThis, 'React', previous);
    else Reflect.deleteProperty(globalThis, 'React');
  }
}

test('relative names are sent as written, never joined onto the project folder', () => {
  assert.equal(resolveChatFilePath('audit.md', '/work/proj'), 'audit.md');
  assert.equal(resolveChatFilePath('./notes/a.md', '/work/proj'), './notes/a.md');
  assert.equal(resolveChatFilePath('audit.md', undefined), null);
});

test('Windows absolute paths are kept as they are', () => {
  assert.equal(resolveChatFilePath('C:\\Users\\me\\report.md', 'D:\\proj'), 'C:\\Users\\me\\report.md');
  assert.equal(resolveChatFilePath('D:/x/report.md', '/work/proj'), 'D:/x/report.md');
  assert.equal(resolveChatFilePath('\\\\host\\share\\r.md', '/work/proj'), '\\\\host\\share\\r.md');
});

test('the written-files index matches Windows separators', () => {
  const index = empty();
  index.byBasename.set('audit.md', 'C:\\p\\reports\\audit.md');
  index.byTail.set('reports/audit.md', 'C:\\p\\reports\\audit.md');
  assert.equal(resolveChatFilePath('reports\\audit.md', 'C:\\p', index), 'C:\\p\\reports\\audit.md');
  assert.equal(resolveChatFilePath('audit.md', 'C:\\p', index), 'C:\\p\\reports\\audit.md');
});

async function render(content: string, index: WrittenFilesIndex): Promise<string> {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const globals = Object.getOwnPropertyDescriptors(globalThis);
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document },
    localStorage: { configurable: true, value: dom.window.localStorage }, IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
  });
  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    const resolve = (name: string, strict: boolean) => {
      if (strict && !index.byBasename.has(name)) return null;
      return resolveChatFilePath(name, '/work/proj', index);
    };
    const tree = content.split('\n\n').map((para, i) => createElement('p', { key: i }, linkTextFiles(para, resolve, (p, label, key) => createElement('span', { key, title: p }, label))));
    await act(async () => root.render(createElement('div', null, ...tree)));
    return Array.from(dom.window.document.querySelectorAll('span[title]')).map((e) => `${e.textContent}=>${e.getAttribute('title')}`).join('|');
  } finally {
    await act(async () => root.unmount());
    for (const key of ['window', 'document', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT']) {
      if (globals[key]) Object.defineProperty(globalThis, key, globals[key]); else delete (globalThis as Record<string, unknown>)[key];
    }
  }
}

test('a filename alone on a plain line links, even when nothing wrote it', async () => {
  const links = await render('Report ready:\n\nsummary.md\n\ndone', empty());
  assert.equal(links, 'summary.md=>summary.md');
});

test('a filename inside a sentence links only when it is a known file', async () => {
  const index = empty();
  index.byBasename.set('known.md', '/work/proj/.arco/workflows/wf/artifacts/known.md');
  const links = await render('See known.md and also other.md for details.', index);
  assert.equal(links, 'known.md=>/work/proj/.arco/workflows/wf/artifacts/known.md');
});

test('Antigravity replies use the ordinary agent label', async () => {
  const { assistantLabel } = await import('./chatMessageLabel');
  assert.equal(assistantLabel(false, true, true), assistantLabel(false, false, false));
});

test('a projectless Chat requests only the exact recorded Gemini target with its viewer identity', () => {
  const path = '/fixture/.gemini/antigravity-cli/brain/22222222-2222-4222-8222-222222222222/nested/review.html';
  const url = new URL(projectlessConversationFileUrl(path, 'saved-chat')!, 'http://localhost');
  assert.equal(url.pathname, '/api/file-content');
  assert.deepEqual(Object.fromEntries(url.searchParams), { path, workflowId: 'saved-chat', exact: '1', previewHtml: '1' });
  assert.equal(projectlessConversationFileUrl('review.html', 'saved-chat'), undefined);
});

test('a projectless Chat requests an absolute conversation destination with its viewer identity', () => {
  const path = '/fixture/export/review.html';
  const url = new URL(projectlessConversationFileUrl(path, 'saved-chat')!, 'http://localhost');
  assert.deepEqual(Object.fromEntries(url.searchParams), { path, workflowId: 'saved-chat', destination: '1', previewHtml: '1' });
});

test('an operator reference link renders its destination instead of a filename label', async () => {
  const { ChatMessage } = await import('./ChatMessage');
  const content = '[same-name.png][chosen]\n\n[chosen]: ./website/images/chosen%20photo.png';
  const html = renderChatFileLink(createElement(ChatMessage, {
    message: { id: 'reference', role: 'user', content, timestamp: 1, isStreaming: false },
    jobId: 'fixture', jobCwd: '/workspace/fixture',
  }));
  assert.match(html, /title="\.\/website\/images\/chosen photo\.png"[^>]*>same-name\.png<\/span>/);
  assert.doesNotMatch(html, /title="same-name\.png"/);
});

test('local Markdown images keep their decoded target and defer to an enclosing link', async () => {
  const { ChatMessage } = await import('./ChatMessage');
  const content = '![Image label](file:///workspace/fixture/my%20%231.png)\n\n[![Thumbnail](./small.png)](./large.png)\n\n[![Web destination](./other-small.png)](https://example.com/picture)';
  const html = renderChatFileLink(createElement(ChatMessage, {
    message: { id: 'image', role: 'assistant', content, timestamp: 1, isStreaming: false },
    jobId: 'fixture', jobCwd: '/workspace/fixture',
  }));
  assert.match(html, /title="\/workspace\/fixture\/my #1\.png"[^>]*>Image label<\/span>/);
  assert.match(html, /title="\.\/large\.png"[^>]*><span>Thumbnail<\/span>/);
  assert.match(html, /href="https:\/\/example\.com\/picture"[^>]*><span>Web destination<\/span>/);
  assert.doesNotMatch(html, /title="\.\/(?:other-)?small\.png"|<img/);
});

test('Markdown links retain their formatted labels without creating extra file links', async () => {
  const { ChatMessage } = await import('./ChatMessage');
  const content = [
    '### [`heading.png`](./site/heading-target.png)',
    '[**`quoted.png`**](./site/chosen.png)',
    '[`web.png`](https://example.com/picture)',
    '[`refused.png`](file://example.com/picture.png)',
    '[`empty.png`]()',
    '`bare.png`',
  ].join('\n\n');
  const html = renderChatFileLink(createElement(ChatMessage, {
    message: { id: 'formatted', role: 'assistant', content, timestamp: 1, isStreaming: false },
    jobId: 'fixture', jobCwd: '/workspace/fixture',
  }));
  const doc = new JSDOM(html).window.document;
  const links = Array.from(doc.querySelectorAll('a, [role="link"]'));
  assert.deepEqual(links.map(link => [link.textContent, link.getAttribute('title') ?? link.getAttribute('href')]), [
    ['heading.png', './site/heading-target.png'],
    ['quoted.png', './site/chosen.png'],
    ['web.png', 'https://example.com/picture'],
    ['bare.png', 'bare.png'],
  ]);
  assert.ok(links[0].querySelector('code'));
  assert.ok(links[1].querySelector('strong > code'));
  assert.ok(links[2].querySelector('code'));
  assert.deepEqual(Array.from(doc.querySelectorAll('code')).map(code => code.textContent),
    ['heading.png', 'quoted.png', 'web.png', 'refused.png', 'empty.png', 'bare.png']);
});

test('an inline code span holding one whole link opens it; fenced blocks and other code stay plain', async () => {
  const { ChatMessage } = await import('./ChatMessage');
  const content = [
    '`[my shot.jpg](file:///workspace/fixture/my%20shot.jpg)`',
    '`[doc.md](file:///workspace/fixture/doc.md#L10-L20)`',
    '`[rel.md](./rel.md)`',
    '`[site](https://example.com/)`',
    '`https://example.com/?v=2`',
    '`[remote.md](file://other-host/remote.md)`',
    '`[x](javascript:alert)`',
    '`see [mixed.md](file:///workspace/fixture/mixed.md)`',
    '`bare.png`',
    '[`[inner.md](./inner.md)`](./outer.md)',
    '```\n[plain.md](file:///workspace/fixture/plain.md)\nhttps://example.com/plain\n```',
    '```md\n[tagged.md](./tagged.md)\n```',
  ].join('\n\n');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const globals = Object.getOwnPropertyDescriptors(globalThis);
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document },
    localStorage: { configurable: true, value: dom.window.localStorage }, IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
    React: { configurable: true, value: React },
  });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const opened: Array<{ path: string; destination?: boolean }> = [];
  try {
    await act(async () => root.render(createElement(ChatMessage, {
      message: { id: 'inline-links', role: 'assistant', content, timestamp: 1, isStreaming: false },
      jobId: 'fixture', jobCwd: '/workspace/fixture', onOpenFile: (target) => { opened.push(target); },
    })));
    const doc = dom.window.document;
    const links = Array.from(doc.querySelectorAll('a, [role="link"]'));
    assert.deepEqual(links.map(link => [link.textContent, link.getAttribute('title') ?? link.getAttribute('href')]), [
      ['my shot.jpg', '/workspace/fixture/my shot.jpg'],
      ['doc.md', '/workspace/fixture/doc.md'],
      ['rel.md', './rel.md'],
      ['site', 'https://example.com/'],
      ['https://example.com/?v=2', 'https://example.com/?v=2'],
      ['bare.png', 'bare.png'],
      ['[inner.md](./inner.md)', './outer.md'],
    ]);
    for (const web of links.filter(link => link.tagName === 'A')) {
      assert.equal(web.getAttribute('target'), '_blank');
      assert.equal(web.getAttribute('rel'), 'noopener noreferrer');
      assert.equal(web.parentElement?.tagName, 'CODE');
    }
    for (const file of links.slice(0, 3)) {
      await act(async () => { file.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    }
    assert.deepEqual(opened, [
      { path: '/workspace/fixture/my shot.jpg', destination: true },
      { path: '/workspace/fixture/doc.md', destination: true },
      { path: './rel.md', destination: true },
    ]);
    assert.equal(doc.querySelectorAll('pre a, pre [role="link"]').length, 0, 'fenced blocks stay plain code');
    assert.ok(Array.from(doc.querySelectorAll('code')).some(code => code.textContent === '[remote.md](file://other-host/remote.md)'));
  } finally {
    await act(async () => root.unmount());
    for (const key of ['window', 'document', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT', 'React']) {
      if (globals[key]) Object.defineProperty(globalThis, key, globals[key]); else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
