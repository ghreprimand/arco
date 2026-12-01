// History being restored after a connect or reconnect, as opposed to events
// that happen now. The server marks each replayed event (`replayed: true`) and
// the client treats the inside of a `replay_batch` the same way. While a
// replayed event is handled, its chat rows, activity and history are rebuilt
// as usual, but nothing is raised: no toast and no question alert. A live
// event that arrives during catch-up is not marked and still alerts, once.
let depth = 0;

export function isReplaying(): boolean {
  return depth > 0;
}

export function whileReplaying<T>(run: () => T): T {
  depth += 1;
  try { return run(); } finally { depth -= 1; }
}

export function isReplayedMessage(msg: unknown): boolean {
  return !!msg && typeof msg === 'object' && (msg as { replayed?: unknown }).replayed === true;
}
