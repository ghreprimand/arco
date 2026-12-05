import assert from 'node:assert/strict';
import { buildClusterCoordination, buildTurnWaitInstructions } from '@arco/shared';
import { test } from 'node:test';
import { buildClusterDirectorDoctrine, isClusterDirectorRole } from './clusterDirector.js';

test('combined director instructions defer long checks and turn endings to the workflow', () => {
  assert.equal(isClusterDirectorRole('Director role.'), true);
  assert.equal(isClusterDirectorRole('Implementer role.'), false);
  const text = buildClusterDirectorDoctrine('Director role. Delegate via peer_send.');
  assert.ok(text);
  const combined = [buildTurnWaitInstructions('Director'), text].join('\n\n');
  assert.match(combined, /stay available to the operator\. Follow operator and project instructions on long checks and when to end the turn/);
  assert.match(combined, /Wait for the result, hand off the check, or continue other approved work/);
  assert.doesNotMatch(combined, /60 seconds|do not wait inside a turn|do not run .*CI waits|delegate it via peer_send and end your turn/i);
  assert.match(text!, /a second implementation of existing logic, a wrapper that only passes calls through/);
  assert.match(text!, /An assignment never asks for something the project's own rules forbid.*state the delivery those rules require\. When the work truly needs an exception, ask the operator first/);
  assert.match(text!, /Ask for one report at the agreed assignment boundary, with earlier reports for blockers, decisions or approvals.*Never ask members to coordinate with each other by message for routine things/);
});

test('non-director roles get no director doctrine', () => {
  assert.equal(buildClusterDirectorDoctrine('Tester role.'), undefined);
  assert.equal(buildClusterDirectorDoctrine(undefined), undefined);
});

test('director closing check covers question turns, handoffs and operator actions', () => {
  const text = buildClusterDirectorDoctrine('Director role.')!;
  assert.match(text, /Answer the operator first, then continue already approved work in the same turn\. A question from the operator pauses only new work, which waits for the operator's approval/);
  assert.match(text, /If an issue remains open, recommend the next step, name who owns the work, and say what the operator needs to decide or do and when, if anything./);
  assert.match(text, /Before you end any turn, including one that only answers a question, check the approved work that is open now.*Approved work that can run and has no one working on it goes to its owner with peer_send in this turn; pass the task id as task_id so Arco records the handoff on the task\. Work an owner is doing, or that waits on a peer review or another dependency, needs no new handoff/);
  assert.match(text, /use the actual delivery and wake status: the peer_send result and the member's unread mail and state.*A handoff already queued for a member needs no second copy/);
  assert.match(text, /Before you send the operator to a local link or server, check that it answers; when it does not, hand its restoration to its owner in this turn/);
  assert.match(text, /For each task waiting on the operator, read its reason with cluster_task_show and name in your reply the exact action, where to do it.*Never say that no action is needed while a task waits on the operator\. Do not promise to coordinate, restore or follow up later; send the handoff in the same turn\. Backlog and new work wait for the operator's approval/);
});

test('directors delegate exploratory outputs to cluster peers and name the idle recipient when pickup is off', () => {
  const text = buildClusterDirectorDoctrine('Director role.')!;
  assert.match(text, /Delegate worker tasks to cluster peers through peer_send/);
  assert.match(text, /exploratory assets, media, scripts, prototypes, and review pages/);
  assert.match(text, /Do not produce those outputs yourself or substitute provider-local subagents for cluster peers/);
  assert.match(text, /Inspect the outputs peers return and keep review and landing with you/);
  assert.match(text, /If AUTO-PICKUP is off and the recipient is idle, name that member in your reply and tell the operator to use NUDGE on them/);
});

test('Work size sets the assignment boundary and the worker reports at that boundary', () => {
  const doctrine = buildClusterDirectorDoctrine('Director role.')!;
  assert.match(doctrine, /LIGHT covers one small deliverable\. STANDARD covers a coherent milestone\. HEAVY covers the complete approved outcome through its required checks and one handoff for review/);
  assert.match(doctrine, /If Work size is unset, the Director chooses the boundary/);
  assert.match(doctrine, /Keep related approved steps with one owner/);
  const worker = buildClusterCoordination('balanced', undefined, 'Implementer role.');
  assert.match(worker, /Complete related steps and required checks through the agreed assignment boundary/);
  assert.match(worker, /Report once for review at that boundary/);
  assert.match(worker, /Pause and report early for a real blocker or a required decision or approval/);
});
