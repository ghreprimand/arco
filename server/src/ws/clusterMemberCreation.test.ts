// The four ways to create a cluster member, through their real handlers:
// CREATE WITH FRESH WORKERS (a source tab plus fresh workers), CREATE FROM
// SCRATCH (the creator's member list), ADD WORKERS (ADD FRESH in MEMBERS) and
// REPLACE. Pins the workflow settings each passes for a new member, what each
// accepts and refuses, and the identity a from-scratch member gets. Synthetic
// tabs in a temporary home; the workflow factory is a stand-in. One Codex
// account (acct-2) is configured; any other picked account is refused.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { clusterDirectorProblem, type WorkflowConfig } from '@arco/shared';
import { installIsolatedTestHome } from '../testSupport/isolatedHome.js';

const home = mkdtempSync(join(tmpdir(), 'arco-member-creation-'));
installIsolatedTestHome(home);
const { settleProjectWrites } = await import('../testSupport/projectWrites.js');
const { trackRecallFixture } = await import('../testSupport/recallFixture.test-support.js');
const closeRecall = trackRecallFixture();

const TEMPLATE = { name: 'Lead', primaryModel: 'sonnet', primaryEffort: 'high', autoCompaction: { enabled: true, thresholdPercent: 70 }, resumeSessionId: 'old-session', resumeWorkflowId: 'old-wf', researchSpawnToken: 'r', templateSpawnToken: 't', providerAccountRef: 'acct-1', claudeTransport: 'cli', ultracode: true, skipPermissions: false, efficiencyToolFilter: 'aggressive' };
// The template's settings a new member keeps in every template-based path.
const KEPT = { primaryModel: 'sonnet', primaryEffort: 'high', claudeTransport: 'cli', ultracode: true, skipPermissions: false, efficiencyToolFilter: 'aggressive' };

test('each creation path builds the new member from its request', async () => {
  const { patchSettings } = await import('../settings.js');
  await patchSettings({ providerAccounts: { codex: [{ id: 'acct-2', label: 'Second' }] } } as never);
  const store = await import('../clusterStore.js');
  const h = await import('./clusterHandlers.js');
  const { workflows } = await import('../server/state.js');
  const cwd = home;
  const errors: string[] = [];
  let createdCluster: string | null = null;
  const ws = { readyState: 1, OPEN: 1, send: (raw: string) => { const m = JSON.parse(raw); if (m.type === 'error') errors.push(m.message); if (m.type === 'cluster_created') createdCluster = m.clusterId; } } as never;
  const session = { id: 's', workflowIds: new Set(), clusterIds: new Set(), clusterObserved: new Map() } as never;
  const captured: Array<Record<string, unknown>> = [];
  const tab = (config: Record<string, unknown>) => { const id = randomUUID(); workflows.set(id, { config: { workingDirectory: cwd, ...config }, busy: false, observers: new Set(), primary: { provider: (config.primaryProvider as string) ?? 'claude' } } as never); return id; };
  const catalogChecks: string[] = [];
  // Whether each new member was announced as pending (kept out of the tab bar
  // until the cluster state lists it), in every creation path.
  const announced: boolean[] = [];
  h.initClusterHandlers({ catalogModelKnown: async (provider) => { catalogChecks.push(provider); return true; }, handleUserMessage: async () => {}, handleRemoveWorkflow: () => {}, assertAllMembersClaudeOrCodex: async () => null, createBlankNativeWorkflow: async (_w, _s, config, options) => { captured.push(config as never); announced.push(options?.clusterMemberPending === true); return tab(config as never); } });
  const run = async (f: () => Promise<void>) => {
    captured.length = 0; const n = errors.length; await f();
    for (const c of captured) assert.equal(c.workingDirectory, cwd);
    // Unset keys and keys set to undefined count the same.
    return { configs: captured.map(({ workingDirectory: _w, ...rest }) => JSON.parse(JSON.stringify(rest))), errors: errors.slice(n) };
  };
  const last = async (clusterId: string) => (await store.readCluster(clusterId))!.members.at(-1)!;

  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab({ ...TEMPLATE, primaryProvider: 'cursor' }), additionalCount: 1 } as never)), { configs: [], errors: ['cluster_create_with_fresh_workers rejected: Existing Cursor tabs started without cluster peer tools; use + ADD FRESH to create a Cursor member.'] });

  // CREATE WITH FRESH WORKERS: the source's settings, a numbered name, no
  // resume, no auto-compaction; on a provider change the template's own account
  // is looked up (an unconfigured one falls back to the first configured).
  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 1 } as never)),
    { configs: [{ name: 'Lead #2', ...KEPT, researchSpawnToken: 'r', templateSpawnToken: 't' }], errors: [] });
  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 1, provider: 'codex', model: 'gpt-5.5', effort: 'low' } as never)),
    { configs: [{ name: 'Lead #2', ...KEPT, primaryModel: 'gpt-5.5', primaryEffort: 'low', researchSpawnToken: 'r', templateSpawnToken: 't', providerAccountRef: 'acct-2', primaryProvider: 'codex' }], errors: [] });
  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 1, provider: 'codex' } as never)),
    { configs: [], errors: ['cluster_create_with_fresh_workers rejected: missing_model'] });
  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 1, provider: 'codex', model: 'gpt-5.5', providerAccountRef: 'gone' } as never)),
    { configs: [], errors: ['cluster_create_with_fresh_workers rejected: unknown_account:gone'] });

  // CREATE WITH FRESH WORKERS with one entry per worker: each worker keeps its
  // own provider, name, role, work size, focus, access and tuning.
  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 2, members: [
    { provider: 'codex', model: 'gpt-5.5', effort: 'low', providerAccountRef: 'acct-2', name: ' Reviewer A ', role: 'Reviewer', tier: 'heavy', focus: 'security', outputStyle: 'terse' },
    { accessMode: 'isolated', webAccess: false, role: 'Director', fastMode: true },
  ] } as never)), { configs: [
    { name: 'Reviewer A', ...KEPT, primaryModel: 'gpt-5.5', primaryEffort: 'low', researchSpawnToken: 'r', templateSpawnToken: 't', providerAccountRef: 'acct-2', primaryProvider: 'codex', outputStyle: 'terse' },
    { name: 'Lead #3', ...KEPT, researchSpawnToken: 'r', templateSpawnToken: 't', fastMode: true, claudeTransport: 'native', ultracode: false },
  ], errors: [] });
  const mixed = (await store.readCluster(createdCluster!))!;
  assert.deepEqual(mixed.members.slice(1).map((id) => [mixed.memberRoles?.[id] ?? null, store.tierFor(id) ?? null, store.focusFor(id) ?? null, store.getMemberAccessMode(mixed.clusterId, id), mixed.memberWebAccess?.[id] ?? null]),
    [['Reviewer', 'heavy', 'security', 'standard', null], ['Director', null, null, 'isolated', false]]);
  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 2, members: [{ role: 'Director' }, { role: 'Director' }] } as never)),
    { configs: [], errors: [`cluster_create_with_fresh_workers rejected: multiple_directors: ${clusterDirectorProblem(['Director', 'Director'])}`] });
  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 2, members: [{}, { provider: 'codex' }] } as never)),
    { configs: [], errors: ['cluster_create_with_fresh_workers rejected: member[1] missing_model'] });
  assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 3, members: [{}, {}] } as never)),
    { configs: [], errors: ['cluster_create_with_fresh_workers rejected: invalid_members'] });
  // Bad member metadata is refused before any tab or cluster exists.
  const clustersBefore = store.listKnownClusterIds().length;
  for (const [bad, code] of [[{ focus: 5 }, 'invalid_focus'], [{ focus: null }, 'invalid_focus'], [{ tier: 'huge' }, 'invalid_tier:huge']] as const) {
    assert.deepEqual(await run(() => h.handleClusterCreateWithFreshWorkers(ws, session, { sourceWorkflowId: tab(TEMPLATE), additionalCount: 2, members: [{}, bad] } as never)),
      { configs: [], errors: [`cluster_create_with_fresh_workers rejected: member[1] ${code}`] });
  }
  assert.equal(store.listKnownClusterIds().length, clustersBefore);

  // ADD WORKERS: the first member is the template; automatic names follow the role.
  const anchor = tab(TEMPLATE);
  const c = await store.createCluster({ cwd, memberWorkflowIds: [anchor, tab({ ...TEMPLATE, name: 'Other' })] });
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1 } as never)),
    { configs: [{ name: 'Worker #1', ...KEPT, researchSpawnToken: 'r', templateSpawnToken: 't' }], errors: [] });
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, provider: 'codex', model: 'gpt-5.5', effort: 'low', providerAccountRef: 'acct-2' } as never)),
    { configs: [{ name: 'Worker #2', ...KEPT, primaryModel: 'gpt-5.5', primaryEffort: 'low', researchSpawnToken: 'r', templateSpawnToken: 't', providerAccountRef: 'acct-2', primaryProvider: 'codex' }], errors: [] });
  // A picked account that is not configured is refused, with no fallback.
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, provider: 'codex', model: 'gpt-5.5', providerAccountRef: 'gone' } as never)),
    { configs: [], errors: ['cluster_add_fresh_workers rejected: unknown_account:gone'] });
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, accessMode: 'isolated', role: 'Reviewer' } as never)),
    { configs: [{ name: 'Reviewer #1', ...KEPT, claudeTransport: 'native', ultracode: false, researchSpawnToken: 'r', templateSpawnToken: 't' }], errors: [] });
  assert.equal(store.getMemberAccessMode(c.clusterId, await last(c.clusterId)), 'isolated');
  assert.equal((await store.readCluster(c.clusterId))!.memberRoles?.[await last(c.clusterId)], 'Reviewer');
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, accessMode: 'isolated', provider: 'ollama', model: 'qwen3:8b' } as never)),
    { configs: [], errors: ['cluster_add_fresh_workers rejected: isolated_provider_unavailable'] });
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, model: '' } as never)),
    { configs: [], errors: ['cluster_add_fresh_workers rejected: missing_model'] });
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, provider: 'claude', model: 'gpt-5.5' } as never)),
    { configs: [], errors: ['cluster_add_fresh_workers rejected: provider_model_mismatch:claude:gpt-5.5'] });
  // ADD WORKERS takes the full member settings: tier and focus as cluster
  // metadata, the tuning as tab settings over the template's.
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, tier: 'heavy', focus: ' tests ', efficiencyToolFilter: 'off', outputStyle: 'normal', fastMode: true, autoCompaction: { enabled: true, thresholdPercent: 85 } } as never)),
    { configs: [{ name: 'Worker #3', ...KEPT, efficiencyToolFilter: undefined, researchSpawnToken: 'r', templateSpawnToken: 't', outputStyle: 'normal', fastMode: true, autoCompaction: { enabled: true, thresholdPercent: 85 } }].map((x) => JSON.parse(JSON.stringify(x))), errors: [] });
  assert.equal(store.tierFor(await last(c.clusterId)), 'heavy');
  assert.equal(store.focusFor(await last(c.clusterId)), 'tests');
  assert.deepEqual(await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, tier: 'huge' } as never)),
    { configs: [], errors: ['cluster_add_fresh_workers rejected: invalid_tier:huge'] });

  // REPLACE: the old member's settings, its name and auto-compaction kept,
  // resume and spawn tokens cleared, the access mode kept unless changed.
  const victim = tab({ ...TEMPLATE, name: 'Victim' });
  await store.addMember(c.clusterId, victim);
  assert.deepEqual(await run(() => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: victim } as never)),
    { configs: [{ name: 'Victim', ...KEPT, autoCompaction: { enabled: true, thresholdPercent: 70 }, providerAccountRef: 'acct-1' }], errors: [] });
  assert.deepEqual(await run(async () => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: await last(c.clusterId), provider: 'codex', model: 'gpt-5.5', providerAccountRef: 'acct-3' } as never)),
    { configs: [], errors: ['cluster_member_replace rejected: unknown_account:acct-3'] });
  assert.deepEqual(await run(async () => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: await last(c.clusterId), provider: 'codex', model: 'gpt-5.5', providerAccountRef: 'acct-2' } as never)),
    { configs: [{ name: 'Victim', ...KEPT, primaryModel: 'gpt-5.5', autoCompaction: { enabled: true, thresholdPercent: 70 }, providerAccountRef: 'acct-2', primaryProvider: 'codex' }], errors: [] });
  const codexMember = await last(c.clusterId);
  assert.deepEqual(await run(() => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: codexMember, model: '' } as never)),
    { configs: [], errors: ['cluster_member_replace rejected: missing_model'] });
  assert.deepEqual(await run(() => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: codexMember, provider: 'claude' } as never)),
    { configs: [], errors: ['cluster_member_replace rejected: missing_model'] });
  // An unknown model depends on the catalog (an unavailable catalog accepts
  // any name); clusterMembers.test.ts covers that refusal with a stand-in.
  assert.deepEqual(await run(() => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: codexMember, provider: 'codex', model: 'claude-x' } as never)),
    { configs: [], errors: ['cluster_member_replace rejected: provider_model_mismatch:codex:claude-x'] });
  // REPLACE takes everything the dialog shows: a new name, role, tier, focus
  // and tuning; nothing is forced to stay.
  await store.setMemberTier(c.clusterId, codexMember, 'light');
  await store.setMemberFocus(c.clusterId, codexMember, 'old focus');
  assert.deepEqual(await run(() => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: codexMember, name: 'Fresh', role: 'Tester', tier: 'heavy', focus: '', efficiencyToolFilter: 'conservative', outputStyle: 'terse', fastMode: true, autoCompaction: null } as never)),
    { configs: [{ name: 'Fresh', ...KEPT, primaryModel: 'gpt-5.5', providerAccountRef: 'acct-2', primaryProvider: 'codex', efficiencyToolFilter: 'conservative', outputStyle: 'terse', fastMode: true }], errors: [] });
  const renamed = await last(c.clusterId);
  assert.deepEqual([(await store.readCluster(c.clusterId))!.memberRoles?.[renamed], store.tierFor(renamed), store.focusFor(renamed) ?? null], ['Tester', 'heavy', null]);
  // A second director is refused before anything is created.
  await store.setMemberRole(c.clusterId, anchor, 'Director');
  assert.deepEqual((await run(() => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: renamed, role: 'Director' } as never))).configs, []);
  assert.equal((await store.readCluster(c.clusterId))!.members.includes(renamed), true);
  assert.deepEqual(await run(() => h.handleClusterMemberReplace(ws, session, { clusterId: c.clusterId, workflowId: renamed, accessMode: 'isolated', provider: 'claude', model: 'sonnet' } as never)),
    { configs: [{ name: 'Fresh', ...KEPT, efficiencyToolFilter: 'conservative', outputStyle: 'terse', fastMode: true, claudeTransport: 'native', ultracode: false }], errors: [] });

  // CREATE FROM SCRATCH: settings from the member list only, with defaults
  // (effort medium, skip-permissions on, "Member #n"); identity saved after.
  assert.deepEqual(await run(() => h.handleClusterCreateFromScratch(ws, session, { cwd, members: [
    { provider: 'claude', model: 'sonnet', displayName: ' Lead ', role: 'Director', tier: 'heavy', focus: 'releases' },
    { provider: 'codex', model: 'gpt-5.5', effort: 'high', fastMode: true, efficiencyToolFilter: 'conservative', outputStyle: 'terse', skipPermissions: false, providerAccountRef: 'acct-2' },
    { provider: 'claude', model: 'sonnet', accessMode: 'isolated', efficiencyToolFilter: 'off', outputStyle: 'normal' },
  ] } as never)), { configs: [
    { name: 'Lead', primaryModel: 'sonnet', primaryEffort: 'medium', skipPermissions: true },
    { name: 'Member #2', primaryProvider: 'codex', primaryModel: 'gpt-5.5', primaryEffort: 'high', skipPermissions: false, fastMode: true, efficiencyToolFilter: 'conservative', outputStyle: 'terse', providerAccountRef: 'acct-2' },
    { name: 'Member #3', primaryModel: 'sonnet', primaryEffort: 'medium', skipPermissions: true, outputStyle: 'normal', claudeTransport: 'native', ultracode: false },
  ], errors: [] });
  assert.ok(catalogChecks.includes('codex'), 'Codex model checks use the fixture catalog');
  const scratch = (await store.readCluster(createdCluster!))!;
  assert.deepEqual(scratch.members.map((id) => [scratch.memberRoles?.[id] ?? null, store.tierFor(id) ?? null, store.focusFor(id) ?? null, store.getMemberAccessMode(scratch.clusterId, id)]),
    [['Director', 'heavy', 'releases', 'standard'], [null, null, null, 'standard'], [null, null, null, 'isolated']]);
  const plans = await import('../planStore.js');
  const selectedPlan = await plans.createPlan(cwd, { title: 'Selected plan', body: '- [ ] First task' });
  await run(() => h.handleClusterCreateFromScratch(ws, session, { cwd, initialPlanId: selectedPlan.id, members: [
    { provider: 'claude', model: 'sonnet' }, { provider: 'claude', model: 'sonnet' },
  ] } as never));
  assert.equal((await store.readCluster(createdCluster!))?.planId, selectedPlan.id, 'an existing plan attaches without a director');
  assert.deepEqual(await run(() => h.handleClusterCreateFromScratch(ws, session, { cwd, initialPlanId: randomUUID(), members: [
    { provider: 'claude', model: 'sonnet' }, { provider: 'claude', model: 'sonnet' },
  ] } as never)), { configs: [], errors: ['cluster_create_from_scratch rejected: initial_plan_unavailable'] });
  assert.deepEqual(await run(() => h.handleClusterCreateFromScratch(ws, session, { cwd, members: [{ provider: 'claude', model: 'gpt-5.5' }] } as never)),
    { configs: [], errors: ['cluster_create_from_scratch rejected: member[0] provider_model_mismatch:claude:gpt-5.5'] });
  assert.deepEqual(await run(() => h.handleClusterCreateFromScratch(ws, session, { cwd, members: [{ provider: 'codex', model: ' ' }] } as never)),
    { configs: [], errors: ['cluster_create_from_scratch rejected: member[0] missing_model'] });
  assert.deepEqual(await run(() => h.handleClusterCreateFromScratch(ws, session, { cwd, members: [{ provider: 'codex', model: 'gpt-5.5', providerAccountRef: 'gone' }] } as never)),
    { configs: [], errors: ['cluster_create_from_scratch rejected: member[0] unknown_account:gone'] });
  assert.deepEqual(await run(() => h.handleClusterCreateFromScratch(ws, session, { cwd, members: [{ provider: 'claude', model: 'sonnet', accessMode: 'isolated' }] } as never)),
    { configs: [], errors: ['cluster_create_from_scratch rejected: too_few_members'] });
  // Cursor can be isolated: the request reaches Cursor's own sandbox checks
  // instead of the refusal for providers Arco cannot fence.
  const cursorIsolated = await run(() => h.handleClusterAddFreshWorkers(ws, session, { clusterId: c.clusterId, count: 1, accessMode: 'isolated', provider: 'cursor', model: 'auto', webAccess: false } as never));
  assert.ok(!cursorIsolated.errors.some((error) => error.includes('isolated_provider_unavailable')), JSON.stringify(cursorIsolated.errors));
  assert.ok(announced.length >= 10 && announced.every(Boolean), 'every path announces its new members as pending cluster members');
});

test('every scratch creation response finishes its exact request, including invalid settings', async () => {
  const { handleClusterCreateFromScratch } = await import('./clusterHandlers.js');
  const messages: any[] = [];
  const ws = { readyState: 1, OPEN: 1, send: (raw: string) => messages.push(JSON.parse(raw)) };
  await handleClusterCreateFromScratch(ws as never, {} as never, {
    requestId: 'invalid-settings-fixture', efficiencyLevel: 'invalid', cwd: home, members: [],
  } as never);
  assert.equal(messages[0]?.message, 'Invalid cluster creation settings');
  assert.deepEqual(messages.at(-1), { type: 'cluster_creation_finished', requestId: 'invalid-settings-fixture' });
});

test('oversized replacement history creates a fresh member with newest whole turns and a persisted omission notice', async () => {
  const { patchSettings } = await import('../settings.js');
  await patchSettings({ enabledProviders: { 'antigravity-cli': true } } as never);
  const { geminiSendValid } = await import('../geminiMembers.js');
  const store = await import('../clusterStore.js');
  const handlers = await import('./clusterHandlers.js');
  const { handleTranscriptWorkerPreview } = await import('./transcriptWorkerHandlers.js');
  const { workflows, workflowCwds, sessions } = await import('../server/state.js');
  const { initWorkflowStore, persistAndStampSeq, flushWorkflowBuffer, replayEvents } = await import('../workflowStore.js');
  const messages: any[] = [], seeds: string[] = [];
  const ws = { readyState: 1, OPEN: 1, send: (raw: string) => messages.push(JSON.parse(raw)) } as never;
  const session = { id: 'replacement-history', workflowIds: new Set(), clusterIds: new Set(), clusterObserved: new Map() } as never;
  sessions.set(ws, session);
  const ids: string[] = [];
  const tab = async (config: Record<string, unknown> = {}) => {
    const id = randomUUID(); ids.push(id);
    workflows.set(id, { config: { kind: 'workflow', name: 'Fixture', workingDirectory: home, primaryProvider: 'claude', primaryModel: 'sonnet', ...config }, busy: false,
      observers: new Set([ws]), primary: { provider: 'claude' } } as never);
    workflowCwds.set(id, home); await initWorkflowStore(home, id); return id;
  };
  handlers.initClusterHandlers({ catalogModelKnown: async () => true, assertAllMembersClaudeOrCodex: async () => null,
    handleUserMessage: async (_ws, _session, id, content, _clientId, _attachments, _interjection, _kind, _primitive, _skills, opts) => {
      if (workflows.get(id)?.config.primaryProvider === 'antigravity-cli') {
        assert.ok(opts);
        assert.equal(opts.operatorInitiated, true);
        assert.ok(geminiSendValid(opts.geminiSend, id, content));
      }
      seeds.push(content);
    },
    handleRemoveWorkflow: id => { workflows.delete(id); },
    createBlankNativeWorkflow: async (_ws, _session, config) => tab(config as never),
  });
  try {
    for (const mode of ['full', 'recent'] as const) {
      const source = await tab(), other = await tab();
      for (let index = 0; index < 25; index++) {
        persistAndStampSeq(home, source, { type: 'user_message_echo', workflowId: source, content: `[TURN-${index}] ` + 'q'.repeat(30 * 1024) } as never);
        persistAndStampSeq(home, source, { type: 'primary_text', workflowId: source, phase: 'passthrough', text: `[ANSWER-${index}] ` + 'a'.repeat(10 * 1024) } as never);
        persistAndStampSeq(home, source, { type: 'primary_complete', workflowId: source } as never);
      }
      await flushWorkflowBuffer(home, source);
      const cluster = await store.createCluster({ cwd: home, memberWorkflowIds: [source, other] });
      (session as { clusterIds: Set<string> }).clusterIds.add(cluster.clusterId);
      await handleTranscriptWorkerPreview(ws, { type: 'transcript_worker_preview', requestId: mode, workflowId: source,
        turns: 10, includePartial: false, preface: '', replacement: { clusterId: cluster.clusterId, mode } });
      const preview = messages.findLast(message => message.type === 'transcript_worker_result' && message.requestId === mode)?.preview;
      assert.ok(preview, JSON.stringify(messages.at(-1)));
      assert.equal(preview.availableTurns, 25);
      assert.equal(preview.selectedTurns, mode === 'full' ? 12 : 3);
      assert.equal(preview.truncated, true);
      assert.ok(preview.bytes <= (mode === 'full' ? 512 : 128) * 1024);
      await handlers.handleClusterMemberReplace(ws, session, { type: 'cluster_member_replace', clusterId: cluster.clusterId, workflowId: source,
        ...(mode === 'full' ? { includeHistory: true } : { provider: 'antigravity-cli', model: 'gemini-fixture', historyMode: mode, historyTurns: 10, historyToken: preview.token }),
      });
      const replaced = messages.findLast(message => message.type === 'cluster_member_replaced' && message.oldWorkflowId === source);
      assert.ok(replaced, JSON.stringify(messages.filter(message => message.type === 'error')));
      assert.notEqual(replaced.newWorkflowId, source);
      assert.equal((await store.readCluster(cluster.clusterId))?.members[0], replaced.newWorkflowId);
      const seed = seeds.at(-1)!;
      assert.match(seed, /\[TURN-24\]/);
      assert.match(seed, /\[ANSWER-24\]/);
      assert.doesNotMatch(seed, /\[TURN-0\]/);
      assert.equal((seed.match(/^USER:/gm) ?? []).length, preview.selectedTurns);
      assert.equal(seed, preview.seed);
      await flushWorkflowBuffer(home, replaced.newWorkflowId);
      const notice = (await replayEvents(home, replaced.newWorkflowId, 0)).find(event => event.type === 'system_notice');
      assert.ok(notice && notice.type === 'system_notice');
      assert.match(notice.content, new RegExp(`Only the most recent ${preview.selectedTurns} of 25 turns`));
      assert.match(notice.content, /Earlier turns were not copied/);
    }
    assert.equal(messages.some(message => message.type === 'error'), false);
  } finally { sessions.delete(ws); for (const id of ids) { workflows.delete(id); workflowCwds.delete(id); } }
});

test('scratch creation accepts a Claude family alias backed by the current catalog', async (t) => {
  const handlers = await import('./clusterHandlers.js');
  const { saveTokens, clearTokens } = await import('../providers/claude-native/auth.js');
  const { workflows } = await import('../server/state.js');
  await saveTokens({ accessToken: 'fixture-catalog', refreshToken: 'fixture-refresh', expiresAt: Date.now() + 3_600_000, obtainedAt: 1, tokenType: 'Bearer', scope: 'fixture' });
  t.after(() => clearTokens());
  t.mock.method(globalThis, 'fetch', async (input: URL | string | Request) => {
    assert.equal(String(input), 'https://api.anthropic.com/v1/models?limit=1000');
    return Response.json({ data: [
      { id: 'claude-opus-4-8', display_name: 'Fixture Opus' },
      { id: 'claude-sonnet-5', display_name: 'Fixture Sonnet' },
    ] });
  });

  const configs: WorkflowConfig[] = [];
  const ids: string[] = [];
  t.after(() => { for (const id of ids) workflows.delete(id); });
  handlers.initClusterHandlers({
    handleUserMessage: async () => {},
    handleRemoveWorkflow: () => {},
    assertAllMembersClaudeOrCodex: async () => null,
    createBlankNativeWorkflow: async (_ws, _session, config) => {
      const id = randomUUID();
      configs.push(config);
      ids.push(id);
      workflows.set(id, { config, observers: new Set(), busy: false, primary: { provider: 'claude' } } as never);
      return id;
    },
  });
  const messages: Array<{ type: string; message?: string }> = [];
  const ws = { readyState: 1, OPEN: 1, send: (raw: string) => messages.push(JSON.parse(raw)) } as never;
  const session = { id: 'fixture', workflowIds: new Set(), clusterIds: new Set(), clusterObserved: new Map() } as never;
  const create = (provider: 'claude' | 'codex', model: string) => handlers.handleClusterCreateFromScratch(ws, session, {
    type: 'cluster_create_from_scratch', cwd: home, members: [
      { provider: 'claude', model: 'claude-opus-4-8' },
      { provider, model },
    ],
  });

  await create('claude', 'claude-sonnet-missing');
  assert.equal(messages.findLast((m) => m.type === 'error')?.message,
    'cluster_create_from_scratch rejected: member[1] unknown_model:claude-sonnet-missing');
  await create('claude', 'haiku');
  assert.equal(messages.findLast((m) => m.type === 'error')?.message,
    'cluster_create_from_scratch rejected: member[1] unknown_model:haiku');
  await create('codex', 'sonnet');
  assert.equal(messages.findLast((m) => m.type === 'error')?.message,
    'cluster_create_from_scratch rejected: member[1] provider_model_mismatch:codex:sonnet');
  assert.equal(configs.length, 0);

  messages.length = 0;
  await create('claude', 'sonnet');
  assert.equal(messages.some((m) => m.type === 'cluster_created'), true, JSON.stringify(messages));
  assert.deepEqual(configs.map((config) => config.primaryModel), ['claude-opus-4-8', 'sonnet']);
});

test.after(async () => {
  const { listKnownClusterIds } = await import('../clusterStore.js');
  const { releaseClusterPlansWatcher } = await import('../server/broadcast.js');
  const { settleWorkspaceWrites } = await import('../workspace.js');
  // The initial-plan fixture opens a watcher on the directory we remove.
  for (const id of listKnownClusterIds()) releaseClusterPlansWatcher(id);
  console.info('[member creation fixture] Plan watchers released; settling writes.');
  await settleWorkspaceWrites();
  await settleProjectWrites();
  await closeRecall();
  console.info('[member creation fixture] Writes settled and Recall closed; removing temporary project.');
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  console.info('[member creation fixture] Temporary project removed.');
});
