import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sandbox=mkdtempSync(join(tmpdir(),'arco-catalog-fallback-'));
const keys=['HOME','USERPROFILE','ARCO_HOME','CLAUDE_CONFIG_DIR','XDG_CONFIG_HOME','PATH'] as const;
const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
for(const key of keys) process.env[key]=sandbox;
const {getCatalog}=await import('./claude-native/catalog.js');
const {getCodexCatalog}=await import('./codex-appserver/catalog.js');
const {getCursorCatalog}=await import('./cursor/catalog.js');
test.after(()=>{for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}rmSync(sandbox,{recursive:true,force:true});});
test('Native catalog requests without credentials return an empty unavailable catalog', async (t) => {
  // An unauthenticated request returns immediately without a provider refresh.
  // Its timestamp is local to that response, even during concurrent reads.
  let now = Date.now();
  t.mock.method(Date, 'now', () => ++now);
  const results = await Promise.all([getCatalog(true), getCatalog(true)]);
  for (const snapshot of results) {
    assert.deepEqual(snapshot.models, []);
    assert.equal(snapshot.fresh, false);
    assert.ok(Number.isFinite(snapshot.fetchedAt));
  }
});

for (const [name, read] of [
  ['Codex', () => getCodexCatalog(true, sandbox)],
  ['Cursor', () => getCursorCatalog(true)],
] as const) {
  test(`${name} concurrent unavailable catalog reads both resolve to the same fallback`, async () => {
    const [first, second] = await Promise.all([read(), read()]);
    assert.deepEqual(first, second);
    assert.equal(first.fresh, false);
  });
}
