// docs/PROVIDERS.md "OpenRouter" - peer mail for a text-only cluster member.
//
// A text-only OpenRouter member is sent no tools, so it can neither call
// peer_read nor peer_send. Arco does both for it: waiting mail is drained at
// the start of the turn and placed in the prompt, and the plain-text reply is
// sent back to whoever wrote. The drain and the send go through the same
// peer operations as the tools, so the mailbox, the transcript events, the
// message guard and AUTO-PICKUP behave as they do for any other member.

import type { PeerMessageReceivedMessage, ServerMessage } from '@arco/shared';
import * as clusterPeerOps from '../clusterPeerOps.js';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_CONTENT_BYTES } from '../clusterMailbox.js';
import { atomicWriteFileSync } from '../atomicFile.js';
import { ensureProjectStateIgnore } from '../projectStateIgnore.js';
import { artifactsDir } from '../workers/limits.js';
import { appendInlinedPeerMail } from '../primitives/exportContext.js';

export interface InlinedPeerMail {
  // Text to append to the prompt, or '' when no mail was waiting.
  block: string;
  // Distinct senders of the drained mail, without this member.
  senders: string[];
}

type Broadcast = (workflowId: string, msg: ServerMessage) => void;

export async function drainTextOnlyPeerMail(args: { workflowId: string; clusterId: string; broadcast: Broadcast }): Promise<InlinedPeerMail> {
  const received: PeerMessageReceivedMessage[] = [];
  await clusterPeerOps.peerRead({
    workflowId: args.workflowId,
    clusterId: args.clusterId,
    broadcastSender: (msg) => args.broadcast(args.workflowId, msg),
    broadcastRecipient: (to, msg) => {
      if (msg.type !== 'peer_message_received') { args.broadcast(to, msg); return; }
      const inlined: PeerMessageReceivedMessage = { ...msg, inlined: true };
      received.push(inlined);
      args.broadcast(to, inlined);
    },
  });
  let block = '';
  for (const mail of received) block = appendInlinedPeerMail(block, block.length > 0, mail.fromName, mail.content);
  const senders = [...new Set(received.map((mail) => mail.from).filter((from) => from && from !== args.workflowId))];
  // appendInlinedPeerMail separates the block from the text in front of it.
  return { block: block.replace(/^\n\n/, ''), senders };
}

// Mail content is capped in bytes. A longer reply is cut on a character
// boundary and says where the rest is, so a long draft is still delivered.
// savedTo: where the full reply was written, named in the note when set.
export function fitPeerReply(reply: string, memberName: string, maxBytes = MAX_CONTENT_BYTES, savedTo?: string): string {
  const text = reply.trim();
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const note = `\n\n[Arco: this reply was cut to fit one peer message. The full text is in ${memberName}'s tab${savedTo ? ` and in ${savedTo}` : ''}.]`;
  const budget = maxBytes - Buffer.byteLength(note, 'utf8');
  let cut = '';
  let used = 0;
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8');
    if (used + size > budget) break;
    cut += char;
    used += size;
  }
  return cut.trimEnd() + note;
}

// Writes the full reply to the member's artifacts and returns the path, or
// undefined when it could not be written (the note then names the tab only).
export function saveLongPeerReply(cwd: string, workflowId: string, reply: string, now = new Date()): string | undefined {
  try {
    const dir = artifactsDir(cwd, workflowId);
    ensureProjectStateIgnore(cwd);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `peer-reply-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${String(now.getMilliseconds()).padStart(3, '0')}.md`);
    atomicWriteFileSync(file, `${reply.trim()}\n`);
    return file;
  } catch (err) {
    console.error(`[arco] [${workflowId.slice(0, 8)}] long peer reply could not be saved:`, err);
    return undefined;
  }
}

export async function routeTextOnlyReply(args: {
  workflowId: string; clusterId: string; senders: readonly string[]; reply: string; memberName: string;
  // Chain depth of the turn that produced the reply, so AUTO-PICKUP's
  // depth limit still counts a reply sent after the turn has ended.
  chainDepth: number;
  // Project folder: a reply over the mail limit is also saved in full there.
  cwd?: string;
  broadcast: Broadcast;
}): Promise<void> {
  const long = Buffer.byteLength(args.reply.trim(), 'utf8') > MAX_CONTENT_BYTES;
  const savedTo = long && args.cwd ? saveLongPeerReply(args.cwd, args.workflowId, args.reply) : undefined;
  const content = fitPeerReply(args.reply, args.memberName, MAX_CONTENT_BYTES, savedTo);
  if (!content) return;
  for (const to of args.senders) {
    const result = await clusterPeerOps.peerSend({
      workflowId: args.workflowId,
      clusterId: args.clusterId,
      broadcastSender: (msg) => args.broadcast(args.workflowId, msg.type === 'peer_message_sent' ? { ...msg, chainDepth: args.chainDepth } : msg),
      broadcastRecipient: args.broadcast,
    }, { to, content, confirm: true });
    if (!result.ok) {
      args.broadcast(args.workflowId, { type: 'system_notice', workflowId: args.workflowId,
        content: `The reply was not delivered to ${to.slice(0, 8)}: ${result.message}` });
    }
  }
}
