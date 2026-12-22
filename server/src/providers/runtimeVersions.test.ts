import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A prepared engine with its package manifest, as setup leaves it.
const root = mkdtempSync(path.join(tmpdir(), 'arco-strata-target-'));
after(() => rmSync(root, { recursive: true, force: true }));
const engine = path.join(root, 'engine'); mkdirSync(engine);
const file = (name: string, body = '') => { const p = path.join(root, name); writeFileSync(p, body); return p; };
const base = 'http://127.0.0.1:18731';
const exe = path.join(engine, 'strata'); writeFileSync(exe, '');
const config = file('profile.json', JSON.stringify({ model_name: 'm', exe, tokenizer: file('tok'), args: ['--max-context', '4096', '--pack', file('pack'), '--native', file('native'), '--ple-gguf', file('ple')] }));
process.env.ARCO_STRATA_PROFILES = file('profiles.json', JSON.stringify({ baseUrl: base, launcher: { python: file('python'), script: file('script') }, profiles: [{ id: 'p', model: 'm', label: 'M', unit: 'strata@p.service', config }] }));
const { installedStrataTarget } = await import('./runtimeVersions.js');

test('the installed Strata package names the system and build an update must match', async () => {
  writeFileSync(path.join(engine, 'engine-component.json'), JSON.stringify({ platform: 'linux-x86_64', backend: 'hip', variant: 'rx7900', version: '0.1.84' }));
  assert.deepEqual(await installedStrataTarget(base, 'linux-x86_64'), { platform: 'linux-x86_64', backend: 'hip', variant: 'rx7900' });
  writeFileSync(path.join(engine, 'engine-component.json'), JSON.stringify({ platform: 'linux-x86_64', backend: 'sycl' }));
  assert.deepEqual(await installedStrataTarget(base, 'linux-x86_64'), { platform: 'linux-x86_64', backend: 'sycl', variant: '' });
  // A local build without a manifest, and no prepared engine at all, still name the host.
  unlinkSync(path.join(engine, 'engine-component.json'));
  writeFileSync(path.join(engine, 'BUILD.json'), JSON.stringify({ version: '0.1.38', backend: 'hip' }));
  assert.deepEqual(await installedStrataTarget(base, 'windows-x86_64'), { platform: 'windows-x86_64', backend: 'hip' });
  assert.deepEqual(await installedStrataTarget('http://127.0.0.1:1', 'macos-arm64'), { platform: 'macos-arm64' });
});
