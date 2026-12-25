import type { AuthLoginTarget } from './providers.js';

// 'api': a hosted API reached with a key Arco stores.
export type ConnectionKind = 'plan' | 'local' | 'desktop' | 'tool' | 'api';
export interface ConnectionDefinition {
  id: AuthLoginTarget;
  label: string;
  kind: ConnectionKind;
  access: string;
  prerequisite: string;
  recovery: string;
  settingsSection: string;
  login?: boolean;
  endpointSetting?: 'ollama' | 'lmstudio' | 'strata';
  environmentKey?: string;
  officialUrl?: string;
}
export interface ConnectionCatalog {
  version: 1;
  checkedOn: string;
  deployment: 'docker' | 'host';
  providers: ConnectionDefinition[];
  // Presence and source only. Never include a credential value or reference.
  environmentKeys: string[];
  // Set when agent shell commands and Claude Native hooks have no shell on
  // this computer (Windows without Git Bash): what is missing and the fix.
  commandShellProblem?: string;
  // Set on Windows when Git Bash is missing and PowerShell runs them instead:
  // information, with how to get Git Bash.
  commandShellNotice?: string;
}
