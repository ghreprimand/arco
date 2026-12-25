import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memberSettingsFrom, memberTuning, memberSettingsShown } from './memberSettings.js';

const config = { outputStyle: 'terse', efficiencyToolFilter: 'aggressive', fastMode: true, autoCompaction: { enabled: true, thresholdPercent: 70 } } as const;

test('ADD WORKERS starts from the template without tier, focus or own auto-compaction', () => {
  assert.deepEqual(memberSettingsFrom(config), { tier: '', focus: '', outputStyle: 'terse', efficiencyToolFilter: 'aggressive', fastMode: true, autoCompaction: null, openrouterParams: {} });
  // No saved style means the default (plain); an explicit normal is kept; 'lite' from before 0.1.5 reads as plain.
  assert.deepEqual(memberSettingsFrom(undefined), { tier: '', focus: '', outputStyle: 'plain', efficiencyToolFilter: 'off', fastMode: false, autoCompaction: null, openrouterParams: {} });
  assert.equal(memberSettingsFrom({ outputStyle: 'normal' }).outputStyle, 'normal');
  assert.equal(memberSettingsFrom({ outputStyle: 'lite' as never }).outputStyle, 'plain');
});

test('REPLACE starts from the old member, auto-compaction included', () => {
  assert.deepEqual(memberSettingsFrom(config, { tier: 'heavy', focus: 'docs', keepAutoCompaction: true }),
    { tier: 'heavy', focus: 'docs', outputStyle: 'terse', efficiencyToolFilter: 'aggressive', fastMode: true, autoCompaction: { enabled: true, thresholdPercent: 70 }, openrouterParams: {} });
});

test('the request carries every value; settings a provider does not use are sent as off', () => {
  const v = memberSettingsFrom(config, { tier: 'heavy', focus: ' docs ', keepAutoCompaction: true });
  assert.deepEqual(memberTuning(v, 'claude'), { tier: 'heavy', focus: 'docs', outputStyle: 'terse', efficiencyToolFilter: 'aggressive', fastMode: true, autoCompaction: { enabled: true, thresholdPercent: 70 }, openrouterParams: {} });
  assert.deepEqual(memberTuning(v, 'codex'), { tier: 'heavy', focus: 'docs', outputStyle: 'terse', efficiencyToolFilter: 'off', fastMode: false, autoCompaction: { enabled: true, thresholdPercent: 70 }, openrouterParams: {} });
  // Every provider applies the output style, so it is sent as chosen.
  assert.deepEqual(memberTuning({ ...v, tier: '', focus: '', autoCompaction: null, openrouterParams: {} }, 'ollama'), { tier: null, focus: '', outputStyle: 'terse', efficiencyToolFilter: 'off', fastMode: false, autoCompaction: null, openrouterParams: {} });
  assert.equal(memberTuning({ ...v, outputStyle: 'normal' }, 'cursor').outputStyle, 'normal');
  // OpenRouter request options go only to an OpenRouter member.
  assert.deepEqual(memberTuning({ ...v, openrouterParams: { temperature: 0.4, disableTools: true } }, 'openrouter').openrouterParams, { temperature: 0.4, disableTools: true });
  assert.deepEqual(memberTuning({ ...v, openrouterParams: { temperature: 0.4 } }, 'claude').openrouterParams, {});
});

test('Antigravity does not offer an output style', () => {
  assert.equal(memberSettingsShown('antigravity-cli').outputStyle, false);
  assert.equal(memberSettingsShown('codex').outputStyle, true);
});
