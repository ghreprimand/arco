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
import { composeClusterAppend } from './clusterStringFold.js';
import { planOutline } from './clusterPlanOutline.js';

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

// Standard cluster work gets this prompt context at dispatch. Restricted
// members keep their existing opening instructions and receive no shared plan.
export async function geminiClusterInstructions(clusterId: string, workflowId: string, openWork?: string): Promise<string> {
  const access = clusterStore.getMemberAccessMode(clusterId, workflowId);
  if (access !== 'standard') {
    // A Gemini researcher runs in the CLI fence, with a shell inside its workspace.
    const role = clusterStore.getMemberRole(clusterId, workflowId);
    return [
      role ? `Your role in this cluster: ${role}` : '',
      access === 'researcher' ? cliResearcherDoctrine(RESEARCHER_DOCTRINE) : '',
      buildMessageGuardPolicy(clusterStore.getMessageGuard(clusterId)),
      access === 'researcher' ? '' : 'Read your mail with the peer_read tool when nudged, and reply with peer_send. The board and plan tools work as usual.',
    ].filter(Boolean).join('\n\n');
  }
  const [plan, research] = await Promise.all([
    readClusterPlan(clusterId).catch(() => null),
    loadResearch(clusterId).catch(() => null),
  ]);
  if (clusterStore.getClusterIdForWorkflow(workflowId) !== clusterId
    || clusterStore.getMemberAccessMode(clusterId, workflowId) !== 'standard') return '';

  const role = clusterStore.getMemberRole(clusterId, workflowId);
  const body = plan?.body.trim();
  const directorDoctrine = buildClusterDirectorDoctrine(role);
  const instructions = [
    `Your workflow ID in this cluster: ${workflowId}`,
    role ? `Your role in this cluster: ${role}` : '',
    clusterEfficiency.buildDoctrine(clusterStore.getEfficiencyLevel(clusterId), clusterStore.getEfficiencyAddendum(clusterId), role, clusterStore.getMessageGuard(clusterId)),
    directorDoctrine,
    directorDoctrine ? openWork : undefined,
    research?.directorWorkflowId === workflowId ? researchDirectorDoctrine() : '',
    buildProgressDoctrine(clusterStore.getProgressTracking(clusterId), !!body, clusterStore.isTaskBoardAttached(clusterId)),
    'Read your mail with the peer_read tool when nudged, and reply with peer_send. The board and plan tools work as usual.',
  ].filter((block): block is string => !!block);
  return composeClusterAppend(
    body ? `--- Shared cluster plan ---\n${body}` : undefined,
    instructions,
    0,
    undefined,
    body ? `--- Shared cluster plan (OUTLINE - call cluster_plan_read for the full plan) ---\n${planOutline(body)}` : undefined,
  ).combined ?? '';
}

// Wake tickets cover the exact nudge payload. Shared context is added only after
// admission so a queued wake can use the latest policy without changing its ticket.
export async function geminiNudgeText(workflowId: string, nudge: string): Promise<string> {
  const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  const wf = workflows.get(workflowId);
  if (!clusterId || !wf) return nudge;
  const fenced = clusterStore.getMemberAccessMode(clusterId, workflowId) !== 'standard';
  if (fenced) {
    const first = wf.primarySessionId ? '' : await geminiClusterInstructions(clusterId, workflowId);
    return [first, 'Read your mail with peer_read before acting.', nudge].filter(part => part.trim()).join('\n\n---\n\n');
  }
  return `Read the current plan and your mail with peer_read before acting.\n\n${nudge}`;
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
