import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WorkflowOutput } from '@arco/shared';
import { previewChange, reconcileOutputs } from './outputsReconcile';

const output = (id: string, updatedAt: number, extra: Partial<WorkflowOutput> = {}): WorkflowOutput => ({
  id, workflowId: 'wf', cwd: '/project', producer: 'Fixture', title: id, name: `${id}.md`, category: 'documents',
  source: 'workflow artifacts', createdAt: 1, updatedAt, path: `/project/${id}.md`, missing: false, ...extra,
});

test('a background refresh keeps surviving rows in place and puts new rows first', () => {
  const a = output('a', 3), b = output('b', 2), c = output('c', 1);
  const shown = [a, b, c];
  assert.equal(reconcileOutputs(shown, [output('a', 3), output('b', 2), output('c', 1)]), shown, 'an unchanged list keeps the same array');
  // The server sorts newest first, so an edit of c would move it to the top.
  const next = reconcileOutputs(shown, [output('d', 5), output('c', 4), output('a', 3)]);
  assert.deepEqual(next.map(o => o.id), ['d', 'a', 'c']);
  assert.equal(next[1], a, 'an unchanged row keeps its object');
  assert.equal(next[2].updatedAt, 4, 'an edited row takes the new details');
});

test('the open preview learns when its file changed or went away', () => {
  const open = output('a', 3);
  assert.equal(previewChange(open, [output('a', 3)]), null);
  assert.equal(previewChange(open, [output('a', 4)]), 'changed');
  assert.equal(previewChange(open, [output('a', 3, { missing: true })]), 'removed');
  assert.equal(previewChange(open, [output('b', 3)]), 'removed');
});
