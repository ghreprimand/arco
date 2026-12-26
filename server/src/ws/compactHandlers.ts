import { HOSTED_API, isHostedApiProvider } from '@arco/shared';
import { AntigravityProvider, registerAntigravityCompact, clearAntigravityCompact } from '../providers/antigravity/index.js';
import { antigravityChatWorkspace } from '../chatMode.js';
import type { ProviderEvents } from '../providers/types.js';
import { promptContextEstimate } from '../contextEstimator.js';
import { hasConversationHistory } from '../providerConversation.js';
import { supportsManualCompact } from '../manualCompactCapability.js';
// `compact_workflow` handler — operator-triggered native compaction. One WS
// message, provider-routed:
//   - Codex (app-server): fires `thread/compact/start` against the live
//     thread; the provider summarizes earlier history server-side. The next
//     turn continues against the compacted thread (CTX bar drops).
//   - Cursor (ACP): sends the advertised `/compress` command as an unprefixed
//     prompt against the live session. Cursor owns + persists the summary.
//   - Claude (native transport): the worker runs ONE summarization round,
//     REPLACES retained native history with the summary, and persists a
//     `native_compacted` marker so replay re-seeds it on restart.
// Both are the in-Arco equivalent of the provider's CLI `/compact`, far
// cheaper than a Handoff (no fresh worker, no portable doc, no resume re-feed).
//
// Passes the four-question test: operator-initiated (button), deterministic
// (gated on provider+transport+idle), visible (ctx_action / native_compacted
// persisted to events.jsonl), and reversible (Handoff remains the heavier
// escape hatch; Codex keeps the pre-compact rollout).

import { WebSocket } from 'ws';
import { publishActivity } from '../voice/activityBus.js';
import type { CompactWorkflowMessage, FoldWorkflowMessage } from '@arco/shared';
import { isIsolatedAccessMode, resolveOutputStyle } from '@arco/shared';
import type { Session } from '../workflows/types.js';
import {
  claimBusy,
  queueOllamaCompaction,
  trackOllamaCompaction,
  isOllamaCompacting,
  finishOllamaCompaction,
  ownsBusy,
  drainQueueIfIdle,
  maybeAutoContinueAfterCompact,
  releaseBusy,
  refreshCodexTokenSnapshot,
  resetCodexContextAfterCompact,
  resetAutoCompactionCycle,
} from './turnEngine.js';
import { send, broadcastWorkflow, broadcastTransient, notifyClusterStateForWorkflow } from '../server/broadcast.js';
import { workflows, workflowCwds } from '../server/state.js';
import { compactCodexAppServerThread } from '../providers/codex-appserver/index.js';
import { compactClaudeNativeWorker, foldClaudeNativeWorker, serverFoldClaudeNativeWorker } from '../providers/claude-native/index.js';
import { isChatWorkflow } from '../chatMode.js';
import { compactCursorAcpThread } from '../providers/cursor/index.js';
import { OllamaWorkerProcess } from '../providers/ollama.js';
import { replayEvents } from '../workflowStore.js';
import type { WorkflowState } from '../workflows/types.js';
import { armOllamaForceCompact } from '../providers/ollamaForceCompact.js';
import { resolveProviderAccount } from '../providerAccounts.js';
import { readSettings } from '../settings.js';
import * as clusterStore from '../clusterStore.js';
import { compactOpenRouterHistory } from '../providers/openrouterCompaction.js';
import { reportCompaction } from '../compactionReport.js';

async function compactOllamaAgent(
  workflowId: string,
  wf: WorkflowState,
  claimGuard?: (claim: () => number) => Promise<number | false>,
): Promise<void> {
  const emit = (content: string) => broadcastWorkflow(workflowId, { type: 'system_notice', workflowId, content });
  const cwd = workflowCwds.get(workflowId) ?? wf.config.workingDirectory;
  if (!cwd || wf.config.incognito) {
    emit('Ollama manual compaction deferred: this tab has no saved transcript. Use COMPACT in a saved Agent tab.');
    return;
  }
  const model = wf.primary.model;
  const sessionId = wf.primarySessionId;
  const params = wf.config.ollamaParams;
  const sameConversation = () => workflows.get(workflowId) === wf && wf.primary.provider === 'ollama'
    && wf.primary.model === model && wf.primarySessionId === sessionId
    && (workflowCwds.get(workflowId) ?? wf.config.workingDirectory) === cwd && wf.config.ollamaParams === params;
  const run = async () => {
    if (!sameConversation()) {
      if (workflows.get(workflowId) === wf) {
        emit('Ollama manual compaction deferred: the tab configuration changed. Click COMPACT again.');
        await drainQueueIfIdle(workflowId);
      }
      return;
    }
    if (wf.busy) return;
    const abort = new AbortController();
    const claim = () => {
      const token = claimBusy(wf, false);
      trackOllamaCompaction(wf, abort);
      return token;
    };
    const token = claimGuard ? await claimGuard(claim) : claim();
    if (token === false || !ownsBusy(wf, token)) return;
    const stillOwner = () => sameConversation() && ownsBusy(wf, token);
    const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
    let saved = false;
    publishActivity({ kind: 'worker_compaction_started', workflowId, clusterId });
    try {
      broadcastTransient(workflowId, { type: 'primary_turn_started', workflowId, startedAt: Date.now() });
      void notifyClusterStateForWorkflow(workflowId);
      emit('Ollama manual compaction: reading saved history and checking the context window.');
      const events = await replayEvents(cwd, workflowId, 0);
      const worker = new OllamaWorkerProcess(workflowId, {
        workflowId, provider: 'ollama', model, effort: wf.primary.effort, cwd, ollamaParams: params,
        ollamaReplay: { events, activeInputSeqs: [], stillOwner },
      });
      await worker.compactSettledHistory(abort.signal, notice => {
        if (!stillOwner()) return;
        emit(notice);
        if (notice.startsWith('ollama_compacted:')) {
          saved = true;
          broadcastWorkflow(workflowId, {
            type: 'ctx_action', workflowId, action: 'compact', trigger: 'operator', detail: 'Saved Ollama Agent recap',
          });
        }
      });
      if (ownsBusy(wf, token) && !stillOwner()) emit('Ollama manual compaction deferred: the tab configuration changed. Click COMPACT again.');
    } catch {
      if (ownsBusy(wf, token)) emit('Ollama manual compaction failed while reading history or checking Ollama. Check the tab and Ollama host, then click COMPACT again. The original transcript is kept.');
    } finally {
      finishOllamaCompaction(wf, abort);
      const released = releaseBusy(wf, token, 'finished', false);
      publishActivity({ kind: saved ? 'worker_compaction_finished' : 'worker_compaction_failed', workflowId, clusterId });
      if (released) {
        broadcastTransient(workflowId, { type: 'primary_turn_ended', workflowId, endedAt: Date.now() });
        void notifyClusterStateForWorkflow(workflowId);
        await drainQueueIfIdle(workflowId);
      }
    }
  };
  if (isOllamaCompacting(wf)) return;
  if (!wf.busy) {
    await run();
  } else if (!claimGuard && queueOllamaCompaction(wf, () => void run().catch(() =>
    emit('Ollama manual compaction deferred: the tab could not be locked. Click COMPACT again.')))) {
    emit('Ollama manual compaction queued. It will start when the current turn finishes.');
  }
}

// OpenRouter: the worker is stateless, so compaction is a request Arco makes
// by itself while the tab is idle. One tool-free call asks the tab's model for
// a summary; the summary is saved beside the workflow's events and replaces
// the history before it on every later turn. The visible transcript stays.
async function compactOpenRouter(
  ws: WebSocket, workflowId: string, wf: WorkflowState,
  claimGuard?: (claim: () => number) => Promise<number | false>, autoDetail?: string, onSuccess?: () => void,
): Promise<void> {
  const emit = (content: string) => broadcastWorkflow(workflowId, { type: 'system_notice', workflowId, content });
  if (wf.busy) {
    send(ws, { type: 'error', message: 'Agent is busy — wait for the turn to finish, then compact.' });
    return;
  }
  const cwd = workflowCwds.get(workflowId) ?? wf.config.workingDirectory;
  if (!cwd || wf.config.incognito) {
    send(ws, { type: 'error', message: `${isHostedApiProvider(wf.primary.provider) ? HOSTED_API[wf.primary.provider].label : 'This'} compaction needs a saved conversation. An Incognito chat keeps none; start a new chat instead.` });
    return;
  }
  const model = wf.primary.model;
  const provider = wf.primary.provider;
  if (!isHostedApiProvider(provider)) return;
  const label = HOSTED_API[provider].label;
  const abort = new AbortController();
  const claim = () => { const token = claimBusy(wf, false); trackOllamaCompaction(wf, abort); return token; };
  const busyToken = claimGuard ? await claimGuard(claim) : claim();
  if (busyToken === false) return;
  const stillOwner = () => workflows.get(workflowId) === wf && ownsBusy(wf, busyToken)
    && wf.primary.provider === provider && wf.primary.model === model;
  const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
  publishActivity({ kind: 'worker_compaction_started', workflowId, clusterId });
  broadcastTransient(workflowId, { type: 'primary_turn_started', workflowId, startedAt: Date.now() });
  void notifyClusterStateForWorkflow(workflowId);
  emit(`[${provider}] Compacting conversation: asking ${model || 'the model'} for a summary. The transcript above is kept.`);
  let ok = false;
  try {
    const events = await replayEvents(cwd, workflowId, 0);
    const result = await compactOpenRouterHistory({ cwd, workflowId, provider, model: model ?? '', events, chat: isChatWorkflow(wf.config), stillOwner, signal: abort.signal });
    if (result.ok) {
      ok = true;
      // Characters, not tokens: the next turn reports the real count.
      const percent = Math.max(0, Math.round((1 - result.afterChars / result.beforeChars) * 100));
      broadcastWorkflow(workflowId, {
        type: 'ctx_action', workflowId, action: 'compact', trigger: autoDetail ? 'auto-threshold' : 'operator',
        detail: `${autoDetail ? `${autoDetail} - ` : ''}Saved ${label} summary of ${result.foldedTurns} repl${result.foldedTurns === 1 ? 'y' : 'ies'}`,
      });
      emit(`[${provider}] Conversation compacted: ${result.foldedTurns} repl${result.foldedTurns === 1 ? 'y' : 'ies'} summarized, replayed history about ${percent}% shorter. The next turn sends the system prompt, this summary and what follows. The transcript above is unchanged.`);
      reportCompaction({ workflowId, source: provider });
    } else if (ownsBusy(wf, busyToken)) {
      emit(`[${provider}] Compact ${result.reason === 'cancelled' ? 'cancelled' : `did not run: ${result.reason}`}. The full history is still sent.${result.reason === 'cancelled' ? '' : ' Use HANDOFF if the context is full.'}`);
    }
  } catch (err) {
    if (ownsBusy(wf, busyToken)) emit(`[${provider}] Compact failed: ${err instanceof Error ? err.message : String(err)}. The full history is still sent.`);
  } finally {
    finishOllamaCompaction(wf, abort);
  }
  const owned = releaseBusy(wf, busyToken, 'interrupted', false);
  if (ok && owned) {
    if (autoDetail) onSuccess?.(); else resetAutoCompactionCycle(wf);
    // The old reading describes history that is no longer sent.
    wf.lastContextPercent = 0;
    wf.lastContextBudgetPct = undefined;
  }
  if (owned) broadcastTransient(workflowId, { type: 'primary_turn_ended', workflowId, endedAt: Date.now() });
  void notifyClusterStateForWorkflow(workflowId);
  if (owned) await drainQueueIfIdle(workflowId);
  publishActivity({ kind: ok && owned ? 'worker_compaction_finished' : 'worker_compaction_failed', workflowId, clusterId });
}

export async function handleCompactWorkflow(ws: WebSocket, session: Session, msg: CompactWorkflowMessage,
  claimGuard?: (claim: () => number) => Promise<number | false>, autoDetail?: string, onSuccess?: () => void): Promise<void> {
  const workflowId = msg.workflowId;
  const wf = workflows.get(workflowId);
  if (!wf) {
    send(ws, { type: 'error', message: `Unknown workflow ${workflowId.slice(0, 8)}` });
    return;
  }
  const provider = wf.primary.provider;
  if (!supportsManualCompact(provider)) {
    send(ws, { type: 'error', message: 'Native compact is available on Codex, Cursor, Claude Native, Ollama, Antigravity, OpenRouter, and ALLMODELS — use Handoff on other providers.' });
    return;
  }
  if (provider === 'ollama' && !isChatWorkflow(wf.config) && !wf.config.voiceOperator) {
    await compactOllamaAgent(workflowId, wf, claimGuard);
    return;
  }
  if (isHostedApiProvider(provider)) {
    await compactOpenRouter(ws, workflowId, wf, claimGuard, autoDetail, onSuccess);
    return;
  }
  if (wf.busy) {
    send(ws, { type: 'error', message: 'Agent is busy — wait for the turn to finish, then compact.' });
    return;
  }

  // Ollama Chat retains its request-only cut on the next message.
  if (provider === 'ollama') {
    if (claimGuard && await claimGuard(() => 0) === false) return;
    armOllamaForceCompact(workflowId);
    broadcastWorkflow(workflowId, {
      type: 'ctx_action',
      workflowId,
      action: 'compact',
      trigger: 'operator',
      detail: 'Ollama force-compact armed for next turn (worker is stateless between turns)',
    });
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content: '[ollama] Compaction armed — it will run at the start of your next message. The local model has no resident session to compact between turns, so the cut happens on the next turn rather than immediately.',
    });
    void notifyClusterStateForWorkflow(workflowId);
    return;
  }

  const cwd = workflowCwds.get(workflowId) ?? wf.config.workingDirectory;

  // Claude must be on the native transport — the CLI transport has no in-process
  // history for us to summarize/replace (it lives in the Claude CLI session).
  if (provider === 'claude') {
    const cascade = await readSettings(cwd).catch(() => null);
    const claudeTransport = wf.config.claudeTransport
      ?? (cascade?.claude?.transport === 'native' ? 'native' : 'cli');
    if (claudeTransport !== 'native') {
      send(ws, { type: 'error', message: 'Compact needs the Claude Native transport (CONFIG → TRANSPORT). On CLI Claude, use Handoff.' });
      return;
    }
  }

  // Lock the tab for the duration. Flipping wf.busy keeps a queued operator
  // message from firing into the compaction; the transient primary_turn_started
  // /ended pair drives the client's composer lock WITHOUT writing a phantom turn
  // into events.jsonl (replay parsers like initHubLink / reviewContent walk real
  // start→text→complete turns). The durable record is the ctx_action below (plus
  // the worker's own native_compacted marker on native provider paths).
  // Re-check: the busy gate above ran before the readSettings await, and an
  // operator message can have claimed the tab in between — compacting under a
  // live turn rewrites the history it is appending to.
  if (wf.busy) {
    send(ws, { type: 'error', message: 'Agent is busy — wait for the turn to finish, then compact.' });
    return;
  }
  const expectedSessionId = wf.primarySessionId;
  const startedAt = Date.now();
  const busyToken = claimGuard ? await claimGuard(() => claimBusy(wf)) : claimBusy(wf);
  if (busyToken === false) return;
  if (!wf.config.incognito && !wf.config.voiceOperator) publishActivity({kind:'worker_compaction_started',workflowId,clusterId:clusterStore.getClusterIdForWorkflow(workflowId)});
  broadcastTransient(workflowId, { type: 'primary_turn_started', workflowId, startedAt });
  const tag = provider === 'codex' ? '[codex]' : provider === 'cursor' ? '[cursor]' : provider === 'antigravity-cli' ? '[gemini]' : '[claude]';
  broadcastWorkflow(workflowId, {
    type: 'system_notice',
    workflowId,
    content: provider === 'cursor'
      ? `${tag} Compressing conversation… (native /compress)`
      : `${tag} Compacting conversation… (native /compact)`,
  });
  broadcastWorkflow(workflowId, {
    type: 'ctx_action',
    workflowId,
    action: 'compact',
    trigger: autoDetail ? 'auto-threshold' : 'operator',
    detail: autoDetail ? `${autoDetail} - in-place auto-compaction` : provider === 'codex'
      ? 'Codex app-server thread/compact/start'
      : provider === 'cursor'
          ? 'Cursor ACP native /compress'
        : provider === 'antigravity-cli' ? 'Gemini ACP /compact' : 'Claude Native in-place compact',
  });

  let result: { ok: boolean; error?: string; foldedTurns?: number; geminiText?: string; geminiContext?: NonNullable<ReturnType<typeof promptContextEstimate>> };
  let compactedVia: 'codex-appserver' | 'cursor-acp' | 'claude-native' = 'claude-native';
  try {
    if (provider === 'codex') {
      const cascade = await readSettings(cwd).catch(() => null);
      const codexTransport = wf.config.codexTransport === 'appserver' || wf.config.codexTransport === 'exec'
        ? wf.config.codexTransport
        : cascade?.codex?.transport === 'appserver' ? 'appserver' : 'exec';
      compactedVia = 'codex-appserver';
      if (codexTransport !== 'appserver') {
        result = { ok: false, error: 'Compact needs the Codex app-server transport (CONFIG → TRANSPORT). On Codex exec, use Handoff.' };
      } else if (!wf.primarySessionId) {
        result = { ok: false, error: await hasConversationHistory(cwd!, workflowId) ? 'The previous Codex conversation cannot be resumed because its saved thread id is unavailable. The next message starts a new conversation; earlier messages remain in this tab.' : 'no saved Codex thread for this workflow — run a turn first' };
      } else {
        const account = await resolveProviderAccount('codex', wf.config.providerAccountRef, cwd).catch(() => null);
        const turnClusterId = clusterStore.getClusterIdForWorkflow(workflowId);
        if (!ownsBusy(wf, busyToken) || wf.primarySessionId !== expectedSessionId || wf.primary.provider !== provider) result = { ok: false, error: 'compaction cancelled before dispatch' };
        else result = await compactCodexAppServerThread(workflowId, {
          model: wf.primary.model,
          effort: wf.primary.effort,
          provider,
          tools: wf.primary.tools,
          cwd,
          workflowId,
          skipPermissions: wf.primary.skipPermissions,
          additionalDirectories: wf.primary.additionalDirectories,
          fallbackModel: wf.primary.fallbackModel,
          codexTransport: 'appserver',
          codexContextPolicy: wf.config.codexContextPolicy,
          providerAccountRef: account?.profile.id,
          codexHome: account?.codexHome,
          resumeSessionId: expectedSessionId,
          clusterId: turnClusterId,
          codebaseMemoryAttached: wf.config.codebaseMemory?.attached === true,
          codebaseMemoryIndexPath: wf.config.codebaseMemory?.attached === true
            ? (wf.config.codebaseMemory.indexPath || cwd)
            : undefined,
        }, expectedSessionId, () => ownsBusy(wf, busyToken) && wf.primary.provider === provider && wf.primarySessionId === expectedSessionId);
      }
    } else if (provider === 'cursor') {
      compactedVia = 'cursor-acp';
      if (!wf.primarySessionId) {
        result = { ok: false, error: await hasConversationHistory(cwd!, workflowId) ? 'The previous Cursor conversation cannot be resumed because its saved session id is unavailable. The next message starts a new conversation; earlier messages remain in this tab.' : 'no saved Cursor session for this workflow — run a turn first' };
      } else {
        const turnClusterId = clusterStore.getClusterIdForWorkflow(workflowId);
        result = await compactCursorAcpThread(workflowId, {
          provider: 'cursor',
          model: wf.primary.model,
          effort: wf.primary.effort,
          tools: wf.primary.tools,
          cwd,
          workflowId,
          skipPermissions: wf.primary.skipPermissions,
          additionalDirectories: wf.primary.additionalDirectories,
          fallbackModel: wf.primary.fallbackModel,
          resumeSessionId: wf.primarySessionId,
          clusterId: turnClusterId,
          clusterTaskBoardAttached: turnClusterId
            ? clusterStore.isTaskBoardAttached(turnClusterId)
            : false,
          goal: wf.config.goal,
        }, wf.primarySessionId);
      }
    } else if (provider === 'antigravity-cli') {
      const clusterId = clusterStore.getClusterIdForWorkflow(workflowId);
      const accessMode = clusterId ? clusterStore.getMemberAccessMode(clusterId, workflowId) : undefined;
      if (!expectedSessionId || !cwd) result = { ok: false, error: 'No saved Gemini session; run a turn first.' };
      else if (wf.config.incognito) result = { ok: false, error: 'Gemini compact is unavailable in Incognito.' };
      else if (isIsolatedAccessMode(accessMode) && (accessMode !== 'researcher' || autoDetail)) result = { ok: false, error: 'Gemini compact is unavailable for this isolated worker.' };
      else if (!ownsBusy(wf, busyToken) || wf.primarySessionId !== expectedSessionId || wf.primary.provider !== provider) result = { ok: false, error: 'compaction cancelled before dispatch' };
      else {
        const chat = isChatWorkflow(wf.config);
        const process = AntigravityProvider.create(workflowId, {
          provider, model: wf.primary.model, effort: wf.primary.effort, tools: wf.primary.tools,
          cwd: chat ? antigravityChatWorkspace(workflowId) : cwd, workflowId,
          skipPermissions: wf.primary.skipPermissions, resumeSessionId: expectedSessionId,
          interactionMode: 'agent', antigravityInteractive: true, antigravityChatWorkspace: chat,
          clusterId, clusterAccessMode: accessMode,
          clusterResearchDirector: !!clusterId && !!clusterStore.getClusterCached(clusterId)?.research && accessMode === 'standard',
          clusterWebAccess: clusterId ? clusterStore.getMemberWebAccess(clusterId, workflowId) : undefined,
        });
        process.on('system_notice', (notice: string) => {
          if (ownsBusy(wf, busyToken)) broadcastWorkflow(workflowId, { type: 'system_notice', workflowId, content: notice });
        });
        registerAntigravityCompact(workflowId, process);
        try {
          result = await new Promise((resolve) => {
            const timer = setTimeout(() => process.kill(), 120_000);
            process.once('error', (error: string) => { clearTimeout(timer); resolve({ ok: false, error }); });
            process.once('result', (outcome: Parameters<ProviderEvents['result']>[0]) => {
              clearTimeout(timer);
              const geminiContext = promptContextEstimate(outcome.lastPromptTokens, outcome.modelContextWindow, Date.now()) ?? undefined;
              resolve({ ok: true, geminiContext, geminiText: outcome.text.trim().slice(0, 2000) });
            });
            process.spawn('/compact');
          });
        } finally {
          clearAntigravityCompact(workflowId, process);
        }
      }
    } else {
      compactedVia = 'claude-native';
      result = await compactClaudeNativeWorker(workflowId, {
        provider: 'claude',
        model: wf.primary.model,
        effort: wf.primary.effort,
        tools: wf.primary.tools,
        cwd,
        workflowId,
        skipPermissions: wf.primary.skipPermissions,
        additionalDirectories: wf.primary.additionalDirectories,
        fallbackModel: wf.primary.fallbackModel,
        claudeTransport: 'native',
        providerAccountRef: wf.config.providerAccountRef,
        claudeNativeCompact: wf.config.claudeNativeCompact === true,
        claudeNativeForceInterleavedThinkingBeta: wf.config.claudeNativeForceInterleavedThinkingBeta === true,
        claudeNativeThinkingDisplay: wf.config.claudeNativeThinkingDisplay,
        efficiencyToolFilter: wf.config.efficiencyToolFilter,
        efficiencyFactForce: wf.config.efficiencyFactForce,
        efficiencyConfigProtection: wf.config.efficiencyConfigProtection,
        efficiencySandbox: wf.config.efficiencySandbox,
        // The same level the tab's turns run with, so the system blocks match.
        outputStyle: resolveOutputStyle(wf.config.outputStyle),
        codebaseMemoryAttached: wf.config.codebaseMemory?.attached === true,
        codebaseMemoryIndexPath: wf.config.codebaseMemory?.attached === true
          ? (wf.config.codebaseMemory.indexPath || cwd)
          : undefined,
      }, () => ownsBusy(wf, busyToken) && wf.primary.provider === provider && wf.primarySessionId === expectedSessionId, autoDetail ? 'auto' : 'manual');
    }
  } catch (err) {
    result = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  // False when STOP revoked the claim mid-compact (and a newer turn may hold
  // busy now) — report the outcome but leave busy + the queue alone.
  const owned = releaseBusy(wf, busyToken, 'interrupted', false);

  if (result.ok && owned) {
    if (autoDetail) onSuccess?.();
    else resetAutoCompactionCycle(wf);
  }
  if (result.ok && owned && autoDetail && provider !== 'antigravity-cli') {
    if (provider === 'codex') resetCodexContextAfterCompact(workflowId, wf);
    else wf.lastContextPercent = 0;
    wf.lastContextBudgetPct = undefined;
  }
  if (result.ok && owned && result.geminiContext) {
    wf.lastContextPercent = result.geminiContext.percentOfWindow;
    broadcastTransient(workflowId, { type: 'context_usage', workflowId, ...result.geminiContext });
  }
  if (result.ok) {
    const foldedNote = typeof result.foldedTurns === 'number' ? ` (${result.foldedTurns} turn(s) folded)` : '';
    const geminiReading = result.geminiContext
      ? `Context during COMPACT: ${result.geminiContext.percentOfWindow}%.`
      : 'Gemini did not report a context reading during COMPACT.';
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content: provider === 'antigravity-cli'
        ? `${tag} ${result.geminiText || 'Compaction sent to Gemini.'} ${geminiReading} Check the context meter after the next ordinary Gemini turn for retained usage.`
        : provider === 'cursor'
        ? `${tag} Conversation compressed — Cursor summarized older context in place. The same ACP session continues with a smaller retained history.`
        : provider === 'codex'
        ? `${tag} Thread compacted — earlier history summarized server-side. Next turn continues against the reduced context.`
        : `${tag} Conversation compacted${foldedNote} — history replaced with a summary. Next turn continues from it.`,
    });

    // Claude Native: the CTX bar is driven by the NEXT turn's lastPromptTokens
    // (the server emits context_usage post-turn from the SDK count). The compact
    // shrinks messages[] in place, so the drop shows on the operator's next turn
    // — no synthetic snapshot needed here.
  } else {
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content: `${tag} Compact failed: ${result.error ?? 'unknown error'}`,
    });
  }

  // Stale (STOP'd) holder: handleCancel already sent turn_ended, and a late one
  // here would unlock the composer under the operator's resent turn.
  if (owned) broadcastTransient(workflowId, { type: 'primary_turn_ended', workflowId, endedAt: Date.now() });
  void notifyClusterStateForWorkflow(workflowId);

  // NATIVE_COMPACTION_PLAN Phase 3 — opt-in auto-continue after a successful
  // Claude Native compaction. Default off (manual: the operator clicks Continue
  // in the composer). Runs AFTER primary_turn_ended released the lock so the
  // continuance dispatches as a clean fresh turn. Claude-only; Codex/Ollama keep
  // their existing manual-resume behavior. Kept behind the per-tab flag because
  // auto-continuing after a between-turn compaction is autonomous continuation
  // (CLAUDE.md autonomy fence).
  // Only automatic compactions continue by themselves: the manual COMPACT
  // button never sends a continue message (the composer offers Continue).
  if (autoDetail && owned && result.ok && provider === 'claude' && wf.config.nativeCompactAutoContinue === true) {
    await maybeAutoContinueAfterCompact(workflowId, ws, session);
  }
  // Messages typed during the compaction queued behind busy; nothing else
  // flushes them (only the turn loop drains), so they'd sit until the next send.
  if (owned) await drainQueueIfIdle(workflowId);
  if (!wf.config.incognito && !wf.config.voiceOperator) publishActivity({kind:result.ok&&owned?'worker_compaction_finished':'worker_compaction_failed',workflowId,clusterId:clusterStore.getClusterIdForWorkflow(workflowId)});
}

// §2.1 — operator-triggered Fold. Deterministic + instant (no LLM round), so
// the handler is far lighter than compact: gate (claude + native + idle), run
// foldClaudeNativeWorker, surface the byte delta. The worker emits the durable
// context_folded marker itself (replay re-seeds it). Same four-question
// eligibility as compact/handoff.
export async function handleFoldWorkflow(ws: WebSocket, _session: Session, msg: FoldWorkflowMessage): Promise<void> {
  const workflowId = msg.workflowId;
  const wf = workflows.get(workflowId);
  if (!wf) {
    send(ws, { type: 'error', message: `Unknown workflow ${workflowId.slice(0, 8)}` });
    return;
  }
  if (wf.primary.provider !== 'claude') {
    send(ws, { type: 'error', message: 'Fold is a Claude Native feature — use Compact or Handoff on other providers.' });
    return;
  }
  const serverEngine = msg.engine === 'server';
  // Chat tabs have no composer Fold controls; reject a hand-crafted message
  // rather than reshape a projectless chat's history.
  if (serverEngine && isChatWorkflow(wf.config)) {
    send(ws, { type: 'error', message: 'Server Fold is Agent-tab only.' });
    return;
  }
  if (wf.busy) {
    send(ws, { type: 'error', message: 'Agent is busy — wait for the turn to finish, then fold.' });
    return;
  }
  const cwd = workflowCwds.get(workflowId) ?? wf.config.workingDirectory;
  const cascade = await readSettings(cwd).catch(() => null);
  const claudeTransport = wf.config.claudeTransport
    ?? (cascade?.claude?.transport === 'native' ? 'native' : 'cli');
  if (claudeTransport !== 'native') {
    send(ws, { type: 'error', message: 'Fold needs the Claude Native transport (CONFIG → TRANSPORT). On CLI Claude, use Handoff.' });
    return;
  }

  // Same re-check as compact: the gate above predates the readSettings await.
  if (wf.busy) {
    send(ws, { type: 'error', message: 'Agent is busy — wait for the turn to finish, then fold.' });
    return;
  }
  const startedAt = Date.now();
  const busyToken = claimBusy(wf);
  broadcastTransient(workflowId, { type: 'primary_turn_started', workflowId, startedAt });
  broadcastWorkflow(workflowId, {
    type: 'ctx_action',
    workflowId,
    action: 'compact',
    trigger: 'operator',
    detail: serverEngine
      ? 'Claude Native server Fold (on-demand compaction compact-2026-09-04, recent turns kept verbatim; deterministic Fold on failure)'
      : 'Claude Native deterministic Fold (in-place trim, same session)',
  });
  if (serverEngine) {
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content: '[claude] Server-folding conversation… (one on-demand compaction call; recent turns stay verbatim)',
    });
  }

  const nativeConfig = {
    provider: 'claude' as const,
    model: wf.primary.model,
    effort: wf.primary.effort,
    tools: wf.primary.tools,
    cwd,
    workflowId,
    skipPermissions: wf.primary.skipPermissions,
    additionalDirectories: wf.primary.additionalDirectories,
    fallbackModel: wf.primary.fallbackModel,
    claudeTransport: 'native' as const,
    providerAccountRef: wf.config.providerAccountRef,
    claudeNativeCompact: wf.config.claudeNativeCompact === true,
    claudeNativeForceInterleavedThinkingBeta: wf.config.claudeNativeForceInterleavedThinkingBeta === true,
    claudeNativeThinkingDisplay: wf.config.claudeNativeThinkingDisplay,
    efficiencyToolFilter: wf.config.efficiencyToolFilter,
    efficiencyFactForce: wf.config.efficiencyFactForce,
    efficiencyConfigProtection: wf.config.efficiencyConfigProtection,
    efficiencySandbox: wf.config.efficiencySandbox,
    // The same level the tab's turns run with, so the system blocks match.
    outputStyle: resolveOutputStyle(wf.config.outputStyle),
    codebaseMemoryAttached: wf.config.codebaseMemory?.attached === true,
    codebaseMemoryIndexPath: wf.config.codebaseMemory?.attached === true
      ? (wf.config.codebaseMemory.indexPath || cwd)
      : undefined,
  };
  let result: Awaited<ReturnType<typeof serverFoldClaudeNativeWorker>>;
  try {
    result = serverEngine
      ? await serverFoldClaudeNativeWorker(workflowId, nativeConfig)
      : await foldClaudeNativeWorker(workflowId, nativeConfig, { trigger: 'operator' });
  } catch (err) {
    result = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const owned = releaseBusy(wf, busyToken);

  if (result.ok) {
    // A fold drops the prompt size; the next turn's count_tokens refreshes the
    // CTX bar (same as compact — no synthetic snapshot needed). Reset the
    // fold fired flag so a post-fold low fill re-arms cleanly. A Fold is not
    // counted as a compaction for auto-handoff.
    if (wf.autoFold) wf.autoFold.foldFired = false;
    const kb = typeof result.byteDelta === 'number' ? ` (~${Math.round(result.byteDelta / 1024)} KB reclaimed)` : '';
    const turns = typeof result.foldedTurns === 'number' ? `${result.foldedTurns} turn(s) ` : '';
    const spend = result.usage ? ` Compaction call: ${formatFoldUsage(result.usage)}.` : '';
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content: serverEngine && !result.fellBack
        ? `[claude] Server-folded ${turns}into a signed server summary${kb}; last ${result.keptTurns ?? 0} turn(s) kept verbatim (thinking preserved).${spend} Undo: HISTORY → rewind to before this fold.`
        : serverEngine
          ? `[claude] Server Fold ${result.fallbackKind === 'unsupported' ? 'unavailable' : 'failed'} (${result.fallbackReason ?? 'unknown'}) — fell back to the deterministic Fold: folded ${turns}into a digest${kb}.${spend}`
          : `[claude] Folded ${turns}into a deterministic digest${kb} — same session continues from the reduced context.`,
    });
  } else {
    const spend = result.usage ? ` Compaction call: ${formatFoldUsage(result.usage)}.` : '';
    const via = result.fellBack ? ` (server Fold ${result.fallbackKind === 'unsupported' ? 'unavailable' : 'failed'}: ${result.fallbackReason ?? 'unknown'}; deterministic fallback also failed)` : '';
    broadcastWorkflow(workflowId, {
      type: 'system_notice',
      workflowId,
      content: `[claude] Fold failed: ${result.error ?? 'unknown error'}${via}${spend}`,
    });
  }

  // Stale (STOP'd) holder: handleCancel already sent turn_ended, and a late one
  // here would unlock the composer under the operator's resent turn.
  if (owned) broadcastTransient(workflowId, { type: 'primary_turn_ended', workflowId, endedAt: Date.now() });
  void notifyClusterStateForWorkflow(workflowId);
  if (owned) await drainQueueIfIdle(workflowId);
}

function formatFoldUsage(u: { input: number; output: number; cacheRead: number; cacheCreate: number }): string {
  const cache = u.cacheRead + u.cacheCreate > 0 ? ` (+${u.cacheRead.toLocaleString()} cache-read, ${u.cacheCreate.toLocaleString()} cache-write)` : '';
  return `${u.input.toLocaleString()} in${cache} / ${u.output.toLocaleString()} out tokens`;
}
