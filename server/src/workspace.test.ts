// workspace.json lists the tabs every browser shows. A cluster member belongs
// to its cluster tab and is never listed as a tab of its own: not when it is
// minted for a cluster, not when a tab joins one, and not when the service
// has just restarted and the clusters are still being read from disk.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { installIsolatedTestHome } from './testSupport/isolatedHome.js';

const root = mkdtempSync(join(tmpdir(), 'arco-workspace-'));
installIsolatedTestHome(root);
for (const name of ['ARCO_PORT', 'ARCO_PACKAGED', 'ARCO_WORKSPACE_PORT']) delete process.env[name];
const state = process.env.ARCO_HOME!;
const project = join(root, 'project');
mkdirSync(project, { recursive: true });

// What a restart finds: a cluster on disk, and a workspace.json that an
// earlier version filled with one of its members beside a real tab.
const clusterId = randomUUID(), member = randomUUID(), other = randomUUID(), own = randomUUID(), replaced = randomUUID();
const config = { name: 'Fixture', workingDirectory: project, primaryProvider: 'claude', primaryModel: 'sonnet', primaryEffort: 'medium' };
mkdirSync(join(state, 'clusters', clusterId), { recursive: true });
writeFileSync(join(state, 'clusters', clusterId, 'meta.json'), JSON.stringify({ clusterId, cwd: project, members: [member, other], createdAt: '2026-12-01T00:00:00Z',
  formerMembers: { [replaced]: other } }));
writeFileSync(join(state, 'workspace.json'), JSON.stringify({ version: 1, clusters: [clusterId], workflows: {
  [member]: { config, openedAt: 1 }, [own]: { config, openedAt: 2 }, [replaced]: { config, openedAt: 3 } } }));

const workspace = await import('./workspace.js');
const saved = async (): Promise<string[]> => {
  await workspace.settleWorkspaceWrites();
  return Object.keys(JSON.parse(readFileSync(join(state, 'workspace.json'), 'utf8')).workflows);
};

after(async () => {
  await workspace.settleWorkspaceWrites();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('the first snapshot after a restart waits for the clusters and drops a saved member', async () => {
  // Nothing has read the clusters yet: the sync itself has to.
  const snap = await workspace.syncWorkspace(false, [], []);
  assert.deepEqual(snap.workflows.map((w) => w.workflowId), [own]);
  assert.deepEqual(snap.clusters, [{ clusterId, memberIds: [member, other] }]);
  assert.deepEqual(await saved(), [own]);
});

test('a replaced member saved as a tab is dropped; one opened again on purpose stays', async () => {
  // The first test already synced: the entry an earlier version left is gone.
  assert.deepEqual(await saved(), [own]);
  const { send } = await import('./server/broadcast.js');
  const ws = { readyState: 3, OPEN: 1, send: () => {} } as never;
  // RESUME from history announces it like any workflow.
  send(ws, { type: 'workflow_created', workflowId: replaced, config } as never);
  const snap = await workspace.syncWorkspace(false, [], []);
  assert.deepEqual(snap.workflows.map((w) => w.workflowId), [own, replaced]);
  workspace.workspaceCloseWorkflow(replaced);
  assert.deepEqual(await saved(), [own]);
});

test('a member minted for a cluster is not saved as a tab; an ordinary workflow is', async () => {
  const { send } = await import('./server/broadcast.js');
  const ws = { readyState: 3, OPEN: 1, send: () => {} } as never;
  const pending = randomUUID(), plain = randomUUID();
  send(ws, { type: 'workflow_created', workflowId: pending, config, clusterMemberPending: true } as never);
  send(ws, { type: 'workflow_created', workflowId: plain, config } as never);
  // A resumed member is announced without the pending mark.
  send(ws, { type: 'workflow_created', workflowId: member, config } as never);
  assert.deepEqual(await saved(), [own, plain]);
});

test('a tab that joins a cluster leaves workspace.json; a deleted cluster gives its members tabs again', async () => {
  const store = await import('./clusterStore.js');
  const handlers = await import('./ws/clusterHandlers.js');
  const { workflows } = await import('./server/state.js');
  const errors: string[] = [];
  const ws = { readyState: 1, OPEN: 1, send: (raw: string) => { const m = JSON.parse(raw); if (m.type === 'error') errors.push(m.message); } } as never;
  const session = { id: 's', workflowIds: new Set<string>(), clusterIds: new Set<string>(), clusterObserved: new Map() } as never;
  handlers.initClusterHandlers({ handleUserMessage: async () => {}, handleRemoveWorkflow: () => {}, assertAllMembersClaudeOrCodex: async () => null, createBlankNativeWorkflow: async () => randomUUID() } as never);
  const tab = () => {
    const id = randomUUID();
    workflows.set(id, { config, busy: false, observers: new Set(), primary: { provider: 'claude' } } as never);
    workspace.workspaceOpenWorkflow(id, config as never);
    return id;
  };
  const [a, b, c] = [tab(), tab(), tab()];
  assert.ok((await saved()).includes(a) && (await saved()).includes(c));
  await handlers.handleClusterCreate(ws, session, project, [a, b]);
  const created = store.getClusterIdForWorkflow(a);
  assert.ok(created, errors.join('\n'));
  await handlers.handleClusterMemberAdd(ws, created, c);
  assert.deepEqual(errors, []);
  for (const id of [a, b, c]) assert.ok(!(await saved()).includes(id), 'a member is still saved as a tab');
  assert.ok(workspace.isClusterOpen(created));
  await handlers.handleClusterDelete(created);
  for (const id of [a, b, c]) assert.ok((await saved()).includes(id), 'a former member has no tab');
  const { releaseClusterPlansWatcher } = await import('./server/broadcast.js');
  for (const id of store.listKnownClusterIds()) releaseClusterPlansWatcher(id);
  assert.ok(readdirSync(state).includes('workspace.json'));
});
