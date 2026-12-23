import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeFilename, resolveChatFilePath, linkTextFiles, fileUrlToPath, chatLinkTarget, parseInlineCodeLink } from './chatFileLinks';
test('Windows drive and UNC filenames pass recognition and prose linking', () => {
  for (const path of [String.raw`D:\Projects\fixture\report.md`, String.raw`\\fixture-server\share\report.md`]) {
    assert.equal(looksLikeFilename(path), true);
    const seen: string[] = [];
    linkTextFiles('Open ' + path + ' now.', name => resolveChatFilePath(name, '/projects/fixture'), name => { seen.push(name); return name; });
    assert.deepEqual(seen, [path]);
  }
});

test('a local file URL link resolves to its path for the authorized viewer; web links do not', () => {
  // Gemini links its artifacts as file URLs; the viewer request maps a session path to the workflow copy.
  const session = '/srv/fixture-profile/.gemini/antigravity-cli/brain/0f0e0d0c-0b0a-4908-8706-050403020100';
  assert.equal(resolveChatFilePath(`file://${session}/review.html`, '/projects/fixture'), `${session}/review.html`);
  assert.equal(resolveChatFilePath(`file://${session}/media/chart%20one.png`, '/projects/fixture'), `${session}/media/chart one.png`);
  assert.equal(resolveChatFilePath('file:///projects/fixture/docs/guide.md', '/projects/fixture'), '/projects/fixture/docs/guide.md');
  assert.equal(fileUrlToPath('file:///C:/fixture/report.md'), 'C:/fixture/report.md');
  assert.equal(fileUrlToPath('file://fixture-host/share/report.md'), null, 'another host is not a local file');
  assert.equal(resolveChatFilePath('file://fixture-host/share/report.md', '/projects/fixture'), null);
  assert.equal(resolveChatFilePath('https://example.com/review.html', '/projects/fixture'), null, 'web links stay web links');
});

test('a file URL drops a line fragment but keeps escaped # and % in the name', () => {
  assert.equal(fileUrlToPath('file:///projects/fixture/doc.md#L10-L20'), '/projects/fixture/doc.md');
  assert.equal(fileUrlToPath('file:///projects/fixture/notes%20%231%20at%2050%25.md#L3'), '/projects/fixture/notes #1 at 50%.md');
  assert.equal(fileUrlToPath('file://fixture-host/share/doc.md#L1'), null, 'another host is not a local file');
  assert.equal(fileUrlToPath('file:///projects/fixture/doc.md?raw=1'), null, 'a query is refused');
  assert.equal(fileUrlToPath('file:///projects/fixture/doc.md#L1?raw=1'), null, 'a query after a fragment is refused');
});

test('an inline code span holding only one link or web address is read as that link', () => {
  assert.deepEqual(parseInlineCodeLink(' [shot.jpg](file:///p/my%20shot.jpg) '), { kind: 'file', label: 'shot.jpg', target: 'file:///p/my%20shot.jpg' });
  assert.deepEqual(parseInlineCodeLink('[rel.md](./rel.md)'), { kind: 'file', label: 'rel.md', target: './rel.md' });
  assert.deepEqual(parseInlineCodeLink('[site](https://example.com/)'), { kind: 'web', label: 'site', href: 'https://example.com/' });
  assert.deepEqual(parseInlineCodeLink('https://example.com/?v=2'), { kind: 'web', label: 'https://example.com/?v=2', href: 'https://example.com/?v=2' });
  assert.deepEqual(parseInlineCodeLink('[c.md](C:/p/c.md)'), { kind: 'file', label: 'c.md', target: 'C:/p/c.md' });
  for (const text of ['see [a.md](file:///a.md)', '[x](javascript:alert)', '[x](javascript:alert(1))', 'javascript:alert(1)',
    '[d](data:text/html,x)', '[a](b)\n[c](d)', 'https://example.com/\nnext', 'https://', 'bare.md', '[a](https://)']) {
    assert.equal(parseInlineCodeLink(text), null, text);
  }
});

test('a file URL link is decoded once, so escaped # and % stay in the filename', () => {
  const href = 'file:///projects/fixture/notes%20%23%201%20at%2050%25.md';
  assert.equal(resolveChatFilePath(chatLinkTarget(href), '/projects/fixture'), '/projects/fixture/notes # 1 at 50%.md');
  assert.equal(chatLinkTarget('docs/my%20guide.md'), 'docs/my guide.md', 'other link targets are still decoded');
});

test('a Gemini session link is not replaced by a same-named file from the written-files index', () => {
  const link = 'file:///srv/fixture-profile/.gemini/antigravity-cli/brain/0f0e0d0c-0b0a-4908-8706-050403020100/review.html';
  const other = '/projects/fixture/.arco/workflows/wf/artifacts/gemini-artifacts/aaaaaaaa-0b0a-4908-8706-050403020100/review.html';
  const index = { byBasename: new Map([['review.html', other]]), byTail: new Map([['review.html', other]]) };
  assert.equal(resolveChatFilePath(chatLinkTarget(link), '/projects/fixture', index), '/srv/fixture-profile/.gemini/antigravity-cli/brain/0f0e0d0c-0b0a-4908-8706-050403020100/review.html');
});


test('an absolute path is not replaced by an unrelated indexed basename', () => {
  const index = { byBasename: new Map([['report.md', '/other/report.md']]), byTail: new Map([['report.md', '/other/report.md']]) };
  assert.equal(resolveChatFilePath('/actual/report.md', '/project', index), '/actual/report.md');
});
