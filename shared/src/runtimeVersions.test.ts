import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareLlamacppBuild } from './runtimeVersions.js';
test('llama.cpp update comparison uses builds across old and new version formats', () => {
  assert.equal(compareLlamacppBuild('0.9.0, build 12110', '1.0.0, build 11000'), 1);
  assert.equal(compareLlamacppBuild('9037 (bbeb89d76)', '0.1.2-dev (build 10549, commit b2e5e9b28)'), -1);
  assert.equal(compareLlamacppBuild('0.9.0, build 12110', 'b12110'), 0);
  assert.equal(compareLlamacppBuild('0.9.0, build 12110', 'b12111'), -1);
  assert.equal(compareLlamacppBuild('0.9.0', 'b12111'), undefined);
});

test('a Strata engine update counts only packages for the installed system and build', async () => {
  const { strataEngineReleaseVersion, strataPlatform } = await import('./runtimeVersions.js');
  const pkg = (platform: string, backend: string, variant: string, version: string) => ({ platform, backend, variant, version });
  const feed = { schema_version: 1, feed: 'strata-updates', engine: { packages: [
    pkg('linux-x86_64', 'cuda', 'cuda12', '0.1.84'), pkg('linux-x86_64', 'cuda', 'cuda13', '0.1.86'), pkg('linux-x86_64', 'hip', 'rx7900', '0.1.84'),
    pkg('windows-x86_64', 'cuda', 'cuda12', '0.1.84'), pkg('macos-arm64', 'metal', '', '0.1.89'),
  ] } };
  const release = { tag_name: 'v0.2.37', body: 'Engine package version 0.1.89' };
  assert.equal(strataPlatform('linux', 'x64'), 'linux-x86_64');
  assert.equal(strataPlatform('win32', 'x64'), 'windows-x86_64');
  assert.equal(strataPlatform('darwin', 'arm64'), 'macos-arm64');
  // Another system's newer package is not an update here.
  assert.equal(strataEngineReleaseVersion(feed, release, { platform: 'windows-x86_64' }), '0.1.84');
  assert.equal(strataEngineReleaseVersion(feed, release, { platform: 'macos-arm64', backend: 'metal', variant: '' }), '0.1.89');
  assert.equal(strataEngineReleaseVersion(feed, release, { platform: 'freebsd-x86_64' }), undefined);
  // Backend and variant narrow when the feed has them, and are ignored when it does not.
  assert.equal(strataEngineReleaseVersion(feed, release, { platform: 'linux-x86_64' }), '0.1.86');
  assert.equal(strataEngineReleaseVersion(feed, release, { platform: 'linux-x86_64', backend: 'cuda', variant: 'cuda12' }), '0.1.84');
  assert.equal(strataEngineReleaseVersion(feed, release, { platform: 'linux-x86_64', backend: 'hip', variant: 'unknown' }), '0.1.84');
  assert.equal(strataEngineReleaseVersion(feed, release, { platform: 'linux-x86_64', backend: 'sycl' }), '0.1.86');
  // Without a target the old behavior stays: the newest package.
  assert.equal(strataEngineReleaseVersion(feed, release), '0.1.89');
});
