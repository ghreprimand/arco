// Cluster role preset bodies. The wire shape (`cluster_member_role_set`)
// stays free-form text capped at MEMBER_ROLE_MAX (120 chars) — a preset is
// just a known string the UI can drop into the editor. Each `.text` is
// ≤120 chars so it round-trips through the server clamp unchanged.

export interface RolePreset {
  key: 'director' | 'builder' | 'reviewer' | 'researcher' | 'tester' | 'documenter' | 'advisor' | 'designer';
  label: string;
  text: string;
}

const LEGACY_DIRECTOR_TEXT = "Coordinator role. Add to plan via cluster_plan_write. Delegate via peer_send. Don't remove items or write code.";
const OUTCOME_DIRECTOR_TEXT = "Director role. Own outcome; plan/delegate via peer_send; verify claims; fold feedback into plan; don't code.";
// Normalize older director text forward so saved roles retain the preset.
const PREVIOUS_DIRECTOR_TEXT = "Director role. Delegate via peer_send, never Task; don't write code; verify claims; plan = rules + tasks; you land.";
const OWN_OUTCOME_DIRECTOR_TEXT = 'Director role. Own outcome; delegate only via peer_send, never Task; keep plan current; verify claims; fold feedback.';
// The previous unedited Builder preset; normalized forward like the Director
// texts so stored members keep the BUILDER preset, label and voice aliases.
const EVIDENCE_BUILDER_TEXT = 'Implementer role. Finish assigned work and routine compatible choices; send one blocker or final evidence via peer_send.';
const LEGACY_BUILDER_TEXT = 'Implementer role. Focus on your assigned scope. Use peer_send to report progress + blockers, not to direct peers.';
// Prior Tester preset; normalized forward so stored members keep the TESTER
// preset when the testing guidance changes.
const FULL_VERIFICATION_TESTER_TEXT = 'Tester role. Write + run tests and full verification (e.g. landing gates); report via peer_send. Modify test files only.';
const LEGACY_TESTER_TEXT = 'Tester role. Write + run tests against peer work. Report failures via peer_send. Modify test files only.';

const LEGACY_ROLE_TEXTS: Record<string, RolePreset['key']> = {
  "Reviewer role. Read peer output via peer_read and the cluster plan. Critique. Don't write code; write critiques.": 'reviewer',
  "Researcher role. Investigate the codebase, produce findings as text. Don't modify files. Surface findings via peer_send.": 'researcher',
  'Documenter role. Read peer work via peer_read; write + update docs (README, guides, comments). Modify docs only.': 'documenter',
  'Designer role. Own screen layout, states, wording and accessibility. Change UI files only; report via peer_send.': 'designer',
};

export const ROLE_PRESETS: RolePreset[] = [
  {
    key: 'director',
    label: 'DIRECTOR',
    text: 'Director role. Delegate worker tasks via peer_send. Plan, review peer outputs and land accepted work.',
  },
  {
    key: 'builder',
    label: 'BUILDER',
    text: 'Implementer role. Finish assigned work and routine compatible choices; send one blocker or final summary via peer_send.',
  },
  {
    key: 'reviewer',
    label: 'REVIEWER',
    text: "Reviewer role. Review the diffs, designs and plans you are sent; report findings via peer_send. Don't change files.",
  },
  {
    key: 'researcher',
    label: 'RESEARCHER',
    text: "Researcher role. Research any subject: code, docs or the web. Cite sources; report via peer_send. No project edits.",
  },
  {
    key: 'tester',
    label: 'TESTER',
    // <=120 chars (MEMBER_ROLE_MAX). Project checks and focused peer tests.
    text: 'Tester role. Run project checks; test peer work where a real fault is likely. Report via peer_send. Test files only.',
  },
  {
    key: 'documenter',
    label: 'DOCUMENTER',
    text: 'Documenter role. Write and update docs, manual, help text and devlog for peer work. Docs only; report via peer_send.',
  },
  {
    key: 'advisor',
    label: 'ADVISOR',
    text: 'Advisor role. Give the Director a second opinion on request; state doubts. No files, assignments or landing; peer_send.',
  },
  {
    key: 'designer',
    label: 'DESIGNER',
    text: 'Designer role. Design screens, states, wording and accessibility; prototype and review UI. Builders build; peer_send.',
  },
];

export function normalizeClusterRoleText(text: string): string {
  const trimmed = text.trim();
  if (trimmed === LEGACY_DIRECTOR_TEXT || trimmed === OUTCOME_DIRECTOR_TEXT || trimmed === OWN_OUTCOME_DIRECTOR_TEXT || trimmed === PREVIOUS_DIRECTOR_TEXT) {
    return ROLE_PRESETS.find((p) => p.key === 'director')?.text ?? trimmed;
  }
  if (trimmed === LEGACY_BUILDER_TEXT || trimmed === EVIDENCE_BUILDER_TEXT) return ROLE_PRESETS.find((p) => p.key === 'builder')?.text ?? trimmed;
  if (trimmed === LEGACY_TESTER_TEXT || trimmed === FULL_VERIFICATION_TESTER_TEXT) return ROLE_PRESETS.find((p) => p.key === 'tester')?.text ?? trimmed;
  const legacyKey = Object.hasOwn(LEGACY_ROLE_TEXTS, trimmed) ? LEGACY_ROLE_TEXTS[trimmed] : undefined;
  if (legacyKey) return ROLE_PRESETS.find((p) => p.key === legacyKey)?.text ?? trimmed;
  return trimmed;
}

// Match a stored role string back to its preset. Trim + case-sensitive
// equality (presets are canonical strings; any operator edit drops back to
// 'Custom'). Returns undefined when the text doesn't match any preset.
export function presetForText(text: string): RolePreset | undefined {
  const trimmed = normalizeClusterRoleText(text);
  if (trimmed.length === 0) return undefined;
  return ROLE_PRESETS.find((p) => p.text === trimmed);
}
