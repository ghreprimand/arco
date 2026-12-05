// Ollama Chat: operator-armed, request-only compaction on the next turn.
const forced = new Set<string>();

// Arm: the next interactive Ollama turn for this workflow will compact
// regardless of the fill threshold. Idempotent.
export function armOllamaForceCompact(workflowId: string): void {
  forced.add(workflowId);
}

// Consume: returns true at most once per arm, then clears the flag.
export function consumeOllamaForceCompact(workflowId: string): boolean {
  return forced.delete(workflowId);
}
