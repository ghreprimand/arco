import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';

// The modal imports a highlight stylesheet; a test needs none of it.
const styles = registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: 'export default {};', shortCircuit: true } : next(url, context); } });
const { ReleaseNotes } = await import('./ProviderReleasesModal');
styles.deregister();

test('release notes leave out HTML such as a logo banner instead of showing its source', () => {
  const html = renderToStaticMarkup(<ReleaseNotes body={'<p align="center">\n  <picture><img src="https://example.invalid/logo.png" alt="Strata"></picture>\n</p>\n\n## Strata 0.2.37\n\nEngine package version 0.1.89 <script>alert(1)</script>'} />);
  assert.doesNotMatch(html, /picture|&lt;|<img|<script/);
  assert.match(html, /<h2>Strata 0\.2\.37<\/h2>/);
  assert.match(html, /Engine package version 0\.1\.89/);
});
