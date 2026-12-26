import { HOSTED_API, isHostedApiProvider } from '@arco/shared';
import type { AuthStatus, AuthStatusByProvider, ConnectionCatalog, ConnectionDefinition } from '@arco/shared';
import { claudeAuthPresentation, claudeConnection } from '../../utils/claudeAuth';

export const KINDS = [
  { id:'plan', label:'Provider sign-in', description:'Use a provider-owned tool and an eligible account. A subscription is not an API key.' },
  { id:'api', label:'API keys', description:'Use a hosted API with a key saved in Arco. Usage is billed by the provider.' },
  { id:'local', label:'Local models', description:'Connect a separately installed runtime. No models are installed by this screen.' },
  { id:'tool', label:'Tool accounts', description:'Accounts for features such as GitHub. These do not provide AI models.' },
] as const;
const IDS = ['claude','codex','cursor','ollama','lmstudio','strata','llamacpp','deepseek','openrouter','allmodels','github','antigravity-cli'];
export function parseConnectionCatalog(body: unknown): ConnectionCatalog | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as ConnectionCatalog;
  if (b.version !== 1 || !['docker','host'].includes(b.deployment) || typeof b.checkedOn !== 'string' || !Array.isArray(b.providers) || !Array.isArray(b.environmentKeys) || !b.environmentKeys.every(k=>typeof k==='string')) return null;
  const ids = new Set<string>();
  for (const p of b.providers) {
    if (!p || !IDS.includes(p.id) || ids.has(p.id) || !KINDS.some(k=>k.id===p.kind) || !['label','access','prerequisite','recovery','settingsSection'].every(k=>typeof p[k as keyof ConnectionDefinition]==='string')) return null;
    ids.add(p.id);
  }
  if (!IDS.filter(id => id !== 'antigravity-cli').every(id => ids.has(id))) return null;
  const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
  if ((b.commandShellProblem === undefined || typeof b.commandShellProblem === 'string') && (b.commandShellNotice === undefined || typeof b.commandShellNotice === 'string')) return b;
  return { ...b, commandShellProblem: text(b.commandShellProblem), commandShellNotice: text(b.commandShellNotice) };
}
export function parseConnectionStatus(ok: boolean, body: unknown): AuthStatusByProvider | null {
  if (!ok || !body || typeof body !== 'object' || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  const result: Record<string, AuthStatus> = {};
  let reported = false;
  for (const id of IDS) {
    const status = input[id];
    if (status === undefined) {
      const unavailable = { installed: false, cliInstalled: false, loggedIn: false };
      result[id] = unavailable;
    } else {
      if (!status || typeof status !== 'object' || typeof (status as AuthStatus).loggedIn !== 'boolean') return null;
      if (id === 'claude') {
        const { native, cli } = status as AuthStatus;
        if (native !== undefined && (!native || typeof native !== 'object'
          || !['missing', 'present', 'refresh-needed', 'needs-attention', 'unknown'].includes(native.state)
          || typeof native.credentialsPresent !== 'boolean' || native.execution !== 'unverified' || !Number.isFinite(native.checkedAt)
          || native.binding?.source !== 'claude-native' || native.binding.storeId !== 'claude.native')) return null;
        if (cli !== undefined && (!cli || typeof cli !== 'object' || typeof cli.loggedIn !== 'boolean'
          || cli.binding?.source !== 'claude-cli' || cli.binding.storeId !== 'claude-cli-default'
          || (cli.checkedAt !== undefined && !Number.isFinite(cli.checkedAt)))) return null;
      }
      result[id] = status as AuthStatus;
      reported = true;
    }
  }
  return reported ? result as unknown as AuthStatusByProvider : null;
}
export function connectionState(p: ConnectionDefinition, status: AuthStatus | undefined, enabled: boolean, docker: boolean, claudeTransport: 'native' | 'cli' = 'native'): string {
  if (docker && p.kind === 'desktop') return 'Unavailable here';
  if (!enabled) return 'Disabled';
  if (p.id === 'github' && status?.githubState === 'missing') return 'CLI not found';
  if (p.id === 'claude' && status?.native) {
    const view = claudeConnection(status, claudeTransport);
    if (view.text !== 'Status unknown') return view.text;
  }
  if (!status || status.probeFailed) return 'Status unknown';
  if (p.id==='deepseek' && !status.loggedIn && !status.apiProvider) return 'Not set up';
  if (status.signInRejected) return 'Sign-in rejected';
  if (status.loggedIn) return p.kind === 'local' ? 'Runtime detected' : p.kind === 'desktop' ? 'Desktop detected' : 'Connected';
  return p.kind === 'local' || p.kind === 'desktop' ? 'Needs attention' : 'Not connected';
}
export function safeEndpoint(raw: string | undefined): string {
  try {
    const url = new URL(raw ?? '');
    if (!['http:','https:'].includes(url.protocol)) return '';
    return url.origin + (url.pathname === '/' ? '' : url.pathname);
  } catch { return ''; }
}
export function credentialSource(p: ConnectionDefinition, status: AuthStatus | undefined, catalog: ConnectionCatalog): string {
  if (p.id === 'github' && status?.error) return status.error;
  if (p.id === 'codex' && status?.probeFailed) return 'Codex could not report its sign-in status. Select Check connection to check again.';
  if (p.id === 'claude' && status?.native) {
    const view = claudeAuthPresentation(status, 'native');
    return `Native: ${view.nativeText}. CLI: ${view.cliText}. Default and each additional Native account have separate sign-ins. Claude CLI has its own sign-in.`;
  }
  if (status?.accountStatuses?.length) return 'Configured account profiles; individual status is listed below.';
  if (isHostedApiProvider(p.id)) return status?.keySource === 'stored' ? 'An API key is saved in Arco. It is never shown.' : status?.keySource === 'env' ? `Using ${HOSTED_API[p.id].keyEnv} from the server environment.` : 'No API key. Save one below.';
  if (p.kind === 'local') return 'Service availability; no account identity is reported.';
  if (p.kind === 'desktop') return 'Desktop detection only; account access is not verified.';
  if (status?.apiProvider === 'openai-api-key') return 'OpenAI API key reported active; API usage is billed separately.';
  if (status?.apiProvider === 'chatgpt-oauth') return 'ChatGPT sign-in reported by Codex.';
  if (status?.loggedIn) return 'Provider-owned credentials detected. This check does not establish billing or model access.';
  return 'No active credential reported. Sign in or review provider settings.';
}
