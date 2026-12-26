import assert from 'node:assert/strict';
import test from 'node:test';
import { connectionCatalog } from './connectionCatalog.js';

test('Connections metadata reveals only allowlisted key presence, never secret values or paths',()=>{
  const env={ARCO_DEPLOYMENT:'docker',OPENAI_API_KEY:'synthetic-never-display',ANTHROPIC_API_KEY:'another-secret',OPENROUTER_API_KEY:'hosted-secret',ALLMODELS_API_KEY:'second-hosted-secret',UNRELATED_SECRET:'must-not-appear',HOME:'/synthetic/private-home'};
  const catalog=connectionCatalog(env);
  assert.equal(catalog.deployment,'docker');
  assert.deepEqual(catalog.environmentKeys,['ANTHROPIC_API_KEY','OPENAI_API_KEY','OPENROUTER_API_KEY','ALLMODELS_API_KEY']);
  const encoded=JSON.stringify(catalog);
  for(const secret of ['synthetic-never-display','another-secret','hosted-secret','second-hosted-secret','must-not-appear','/synthetic/private-home'])assert.ok(!encoded.includes(secret));
  assert.equal(catalog.providers.length,12);
  assert.equal(new Set(catalog.providers.map(p=>p.id)).size,12);
  assert.deepEqual(new Set(catalog.providers.map(p=>p.kind)),new Set(['plan','local','tool','api']));
  for(const p of catalog.providers)assert.ok(p.settingsSection && p.prerequisite && p.recovery);
});
