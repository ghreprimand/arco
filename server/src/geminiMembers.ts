// Gemini member turns require a single-use ticket for the exact input.
// Operator input, previewed replacement history and an admitted AUTO-PICKUP wake can obtain one.
import { createHash, randomUUID } from 'node:crypto';
import { buildMessageGuardPolicy } from '@arco/shared';
import * as clusterStore from './clusterStore.js';
import * as clusterEfficiency from './clusterEfficiency.js';
import { buildClusterDirectorDoctrine } from './clusterDirector.js';
import { buildProgressDoctrine } from './clusterProgress.js';
import { readClusterPlan } from './clusterPlanBridge.js';
import { RESEARCHER_DOCTRINE, researchDirectorDoctrine } from './research/researchDoctrine.js';
import { cliResearcherDoctrine } from './workers/cliResearcherDoctrine.js';
import { loadResearch } from './research/researchState.js';
import { workflows } from './server/state.js';
import { listSkills, buildSkillsManifest } from './skills.js';
import { gateProjectResources } from './projectTrust.js';

export const GEMINI_PROVIDER = 'antigravity-cli';
export const GEMINI_OPERATOR_ONLY_REFUSAL = "Use NUDGE or the member's composer to start a Gemini turn, or enable AUTO-PICKUP for eligible cluster mail.";

export function isGeminiMember(workflowId: string): boolean {
  return workflows.get(workflowId)?.config.primaryProvider === GEMINI_PROVIDER
    && clusterStore.getClusterIdForWorkflow(workflowId) !== undefined;
}

// Research has a separate mailbox and wake policy. Ordinary pickup cannot
// cross into it or into a member with an isolated access mode.
export function geminiPickupAllowed(workflowId: string): boolean {
  const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  if (!clusterId || !isGeminiMember(workflowId)) return false;
  const cluster = clusterStore.getClusterCached(clusterId);
  return !!cluster && !cluster.research && clusterStore.getMemberAccessMode(clusterId, workflowId) === 'standard';
}

// A queued message may wait behind a long turn; six hours bounds memory
// without expiring an operator message that is still waiting its turn.
const TICKET_TTL_MS = 6 * 60 * 60 * 1000;
const tickets = new Map<string, { workflowId: string; digest: string; expiresAt: number }>();

function digestOf(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function prune(now: number): void {
  for (const [id, t] of tickets) if (t.expiresAt <= now) tickets.delete(id);
}

// Issued by the server for Gemini operator input, previewed replacement history or an eligible AUTO-PICKUP wake.
export function issueGeminiSend(workflowId: string, content: string, now = Date.now()): string {
  prune(now);
  const id = randomUUID();
  tickets.set(id, { workflowId, digest: digestOf(content), expiresAt: now + TICKET_TTL_MS });
  return id;
}

export function geminiSendValid(ticket: string | undefined, workflowId: string, content: string, now = Date.now()): boolean {
  if (!ticket) return false;
  const t = tickets.get(ticket);
  return !!t && t.expiresAt > now && t.workflowId === workflowId && t.digest === digestOf(content);
}

// Single use: a valid ticket is removed when its turn starts.
export function consumeGeminiSend(ticket: string | undefined, workflowId: string, content: string, now = Date.now()): boolean {
  if (!ticket || !geminiSendValid(ticket, workflowId, content, now)) return false;
  tickets.delete(ticket);
  return true;
}

// The member's role and the cluster's standing instructions, as visible text
// at the start of its first NUDGE. Nothing is added out of view.
export async function geminiClusterInstructions(clusterId: string, workflowId: string): Promise<string> {
  const role = clusterStore.getMemberRole(clusterId, workflowId);
  const guard = clusterStore.getMessageGuard(clusterId);
  const roleLine = role ? `Your role in this cluster: ${role}` : undefined;
  const mailLine = 'Read your mail with the peer_read tool when nudged, and reply with peer_send. The board and plan tools work as usual.';
  const access = clusterStore.getMemberAccessMode(clusterId, workflowId);
  const parts = access !== 'standard'
    // A Gemini researcher runs in the CLI fence, with a shell inside its workspace.
    ? [roleLine, access === 'researcher' ? cliResearcherDoctrine(RESEARCHER_DOCTRINE) : undefined, buildMessageGuardPolicy(guard), access === 'researcher' ? undefined : mailLine]
    : [
      roleLine,
      clusterEfficiency.buildDoctrine(clusterStore.getEfficiencyLevel(clusterId), clusterStore.getEfficiencyAddendum(clusterId), role, guard),
      buildClusterDirectorDoctrine(role),
      (await loadResearch(clusterId).catch(() => null))?.directorWorkflowId === workflowId ? researchDirectorDoctrine() : undefined,
      buildProgressDoctrine(clusterStore.getProgressTracking(clusterId), !!(await readClusterPlan(clusterId).catch(() => null))?.body?.trim(), clusterStore.isTaskBoardAttached(clusterId)),
      mailLine,
    ];
  return parts.filter((part): part is string => !!part && part.trim().length > 0).join('\n\n');
}

// Each NUDGE asks the member to read its current plan and mail before acting.
// Before the first turn, the visible role instructions and skill list lead
// the message; later nudges keep the same reminder without repeating them.
export async function geminiNudgeText(workflowId: string, nudge: string): Promise<string> {
  const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  const wf = workflows.get(workflowId);
  if (!clusterId || !wf) return nudge;
  const reminder = 'Read the current plan and your mail with peer_read before acting.';
  const fenced = clusterStore.getMemberAccessMode(clusterId, workflowId) !== 'standard';
  // A fenced researcher has no plan and cannot open host skill files.
  if (fenced) {
    const first = wf.primarySessionId ? '' : await geminiClusterInstructions(clusterId, workflowId);
    return [first, 'Read your mail with peer_read before acting.', nudge].filter(part => part.trim()).join('\n\n---\n\n');
  }
  if (wf.primarySessionId) return `${reminder}\n\n${nudge}`;
  const instructions = await geminiClusterInstructions(clusterId, workflowId);
  const cwd = wf.config.workingDirectory;
  let skills = '';
  if (cwd) {
    const trust = await gateProjectResources(cwd).catch(() => ({ includeProject: false }));
    const catalog = await listSkills(cwd, { includeProject: trust.includeProject }).catch(() => null);
    if (catalog) skills = buildSkillsManifest(catalog);
  }
  return [instructions, skills, reminder, nudge].filter(part => part.trim()).join('\n\n---\n\n');
}

export async function prepareGeminiPickup(workflowId: string, prompt: string, mode: 'rule' | 'smart-auto') {
  const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  if (!clusterId) return undefined;
  const isCurrent = () => geminiPickupAllowed(workflowId)
    && clusterStore.getClusterIdForWorkflow(workflowId) === clusterId
    && clusterStore.getAutoPickupMode(clusterId) === mode
    && !clusterStore.isAutoPickupPaused(clusterId);
  if (!isCurrent()) return undefined;
  const content = await geminiNudgeText(workflowId, prompt);
  if (!isCurrent()) return undefined;
  return { content, ticket: issueGeminiSend(workflowId, content), isCurrent };
}
