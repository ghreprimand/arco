import { readSettings } from './settings.js';
import { antigravityStatus } from './providers/antigravity/status.js';
import { authLoginInstructions } from './authLoginInstructions.js';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { access, readFile, stat } from 'fs/promises';
import { join } from 'path';
import { homedir } from 'os';
import {} from '@arco/shared';
import { ensureGeminiResearchHome, geminiResearchLoginEnv } from './providers/antigravity/researchSignIn.js';
import type { LoginSessionTarget, ProviderName, AuthLoginTarget, AuthLoginResult, ClaudeCliAuthStatus, ClaudeNativeAuthStatus } from '@arco/shared';
import { getClaudeNativeAuthStatus } from './providers/claude-native/authStatus.js';
import { getCliUsageBinding } from './usage.js';
import { getOllamaBase, probeOllama } from './providers/ollama.js';
import { probeCodexLoggedIn } from './providers/codex.js';
import { probeLlamacpp } from './providers/llamacpp.js';
import { getDeepSeekBase, probeDeepSeek } from './providers/deepseek.js';
import { HOSTED_API, isHostedApiProvider, type HostedApiProvider } from '@arco/shared';
import { probeAllModels } from './providers/allmodels.js';
import { probeOpenRouter } from './providers/openrouter.js';
import { openRouterKeyStatus } from './providers/openrouterAuth.js';
import { resolveOpenRouterBase } from './providers/openrouterBase.js';
import { getStrataBase, probeStrata } from './providers/strata.js';
import { getLmstudioBase, probeLmstudio } from './providers/lmstudio.js';
import { accountShortLabel, configuredAccounts, ensureCodexAccountHome, resolveProviderAccount } from './providerAccounts.js';
import { readCursorAccessToken } from './providers/cursor/authToken.js';
import { currentCursorDisplay } from './providers/cursor/agentEnv.js';
import { checkCursorLoginWithCli, cursorAuthRejection } from './providers/cursor/authState.js';
import { commandArgs } from './windowsCommand.js';

const execFileAsync = promisify(execFile);

// docs/PROVIDERS.md "Cursor sign-in".
const CURSOR_KEYRING_UNREACHABLE = 'Cursor keeps its sign-in in the desktop keyring, which Cursor cannot use from Arco because no desktop session was found. Press LOG IN for Cursor to sign in where Arco reads.';

export interface AuthStatus {
  loggedIn: boolean;
  native?: ClaudeNativeAuthStatus;
  nativeAccounts?: Record<string, ClaudeNativeAuthStatus>;
  cli?: ClaudeCliAuthStatus;
  probeFailed?: boolean;
  githubState?: 'missing' | 'signed-out' | 'probe-failed';
  email?: string;
  subscriptionType?: string;
  orgName?: string;
  apiProvider?: string;
  error?: string;
  // OpenRouter: where the API key comes from. The key is never included.
  keySource?: 'stored' | 'env' | 'none';
  modelsPinned?: boolean;
  // Cursor: a token is stored but Cursor rejected it.
  signInRejected?: boolean;
  defaultAccount?: AuthStatus;
  accountStatuses?: Array<{
    id: string;
    label: string;
    shortLabel?: string;
    loggedIn: boolean;
    probeFailed?: boolean;
    email?: string;
    apiProvider?: string;
    error?: string;
  }>;
  installedModels?: string[];
  installedModelLabels?: Record<string, string>;
  // Ollama-only: per-model capability badges + Modelfile-configured num_ctx
  // (plan §6.3). Drives picker badges (e.g. "tools" / "vision") and the
  // CTX-bar default before any turn fires. Other providers leave this unset.
  installedModelCapabilities?: Record<string, {
    tools: boolean;
    vision: boolean;
    thinking: boolean;
    numCtx?: number;
    // Ollama graded thinking (ascending) — drives the per-model effort picker.
    thinkingLevels?: string[];
    thinkingCanDisable?: boolean;
  }>;
}

export interface AuthStatusByProvider {
  claude: AuthStatus;
  ollama: AuthStatus;
  codex: AuthStatus;
  github: AuthStatus;
  // llama.cpp: loggedIn == llama-server binary present + ~/.arco/llamacpp.json
  // parses cleanly. Models from the catalog populate installedModels +
  // installedModelCapabilities so the picker UI works identically to Ollama's.
  llamacpp: AuthStatus;
  // LM Studio (M13): loggedIn == GET <baseUrl>/v1/models reachable. Discovered
  // model ids populate installedModels so the picker behaves like Ollama's. No
  // auth flow — it's a local/self-hosted OpenAI-compatible endpoint.
  lmstudio: AuthStatus;
  strata: AuthStatus;
  deepseek: AuthStatus;
  // Cursor (ACP): loggedIn == ~/.config/cursor/auth.json has a session token
  // that `cursor-agent` maintains. Arco doesn't run the login flow — the
  // operator authenticates once via `cursor-agent login`.
  cursor: AuthStatus;
  'antigravity-cli'?: AuthStatus;
  openrouter?: AuthStatus;
  allmodels?: AuthStatus;
}

// Shell out to `claude auth status --json`. Safe to call repeatedly; the
// CLI exits fast (it just reads local credentials + probes metadata).
//
// A probe that fails outright (timeout under load, wake-from-sleep, non-JSON)
// is NOT "logged out". Only a parsed `loggedIn:false`
// counts; a failed probe retries once, then reports the last known answer
// flagged `probeFailed`.
let lastClaudeStatus: ClaudeCliAuthStatus | null = null;

async function probeClaudeAuthStatus(): Promise<AuthStatus | null> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(...commandArgs('claude', ['auth', 'status', '--json']), {
      maxBuffer: 256 * 1024,
      timeout: 10_000,
    }));
  } catch (err) {
    // A logged-out CLI may exit non-zero with the JSON verdict still on stdout.
    const out = (err as { stdout?: unknown }).stdout;
    if (typeof out !== 'string' || !out.trim()) return null;
    stdout = out;
  }
  try {
    const parsed = JSON.parse(stdout);
    if (typeof parsed.loggedIn !== 'boolean') return null;
    return {
      loggedIn: Boolean(parsed.loggedIn),
      email: parsed.email,
      subscriptionType: parsed.subscriptionType,
      orgName: parsed.orgName,
      apiProvider: parsed.apiProvider,
    };
  } catch {
    return null;
  }
}

export async function getClaudeAuthStatus(): Promise<AuthStatus> {
  const [status, native, settings] = await Promise.all([
    probeClaudeAuthStatus().then(async result => result ?? await probeClaudeAuthStatus()),
    getClaudeNativeAuthStatus(),
    readSettings(),
  ]);
  const legacyIds = new Set(settings.providerAccounts?.claude?.map(profile => profile.id));
  const nativeAccounts = Object.fromEntries(await Promise.all((settings.providerAccounts?.claudeNative ?? [])
    .filter(profile => !legacyIds.has(profile.id))
    .map(async profile => [profile.id, await getClaudeNativeAuthStatus(profile.id)] as const)));
  const binding = await getCliUsageBinding();
  const cli: ClaudeCliAuthStatus = status
    ? { ...status, binding, checkedAt: Date.now() }
    : { ...(lastClaudeStatus ?? { loggedIn: false, binding }), probeFailed: true, stale: !!lastClaudeStatus, error: 'claude auth status probe failed (timeout or unparseable output)' };
  cli.binding = binding;
  cli.bindingCheckedAt = Date.now();
  if (status) lastClaudeStatus = cli;
  const nativeAvailable = [native, ...Object.values(nativeAccounts)].some(account => account.credentialsPresent && account.state !== 'needs-attention');
  const probeFailed = (cli.probeFailed && !nativeAvailable) || (native.probeFailed && !cli.loggedIn);
  return {
    native, cli, ...(Object.keys(nativeAccounts).length ? { nativeAccounts } : {}),
    email: cli.email, subscriptionType: cli.subscriptionType, orgName: cli.orgName, apiProvider: cli.apiProvider,
    loggedIn: cli.loggedIn || nativeAvailable,
    probeFailed: probeFailed || undefined,
    error: nativeAvailable ? undefined : cli.error ?? native.error,
  };
}

// Human-readable gh status has appeared on either stream in supported versions.
// Never turn an unrecognized error or output into a signed-out verdict.
export function githubStatusFromProbe(stdout: string, stderr: string, failure?: { code?: unknown }): AuthStatus {
  if (failure?.code === 'ENOENT') return { loggedIn: false, githubState: 'missing', error: 'GitHub CLI was not found. Install gh in the Arco server environment, then check again.' };
  const output = `${stdout}\n${stderr}`;
  if (!failure) {
    const account = output.match(/Logged in to \S+ (?:account|as) (\S+)/)?.[1];
    if (account) {
      const scopes = output.match(/Token scopes: (.+)/)?.[1];
      return { loggedIn: true, email: account, apiProvider: 'github-cli', subscriptionType: scopes ? `gh (${scopes.replace(/'/g, '')})` : 'gh' };
    }
  }
  if (/You are not logged into any (?:GitHub hosts|accounts)/i.test(output) || /Failed to log in to \S+ (?:account|using token)/i.test(output) && /token .* invalid/i.test(output)) {
    return { loggedIn: false, githubState: 'signed-out', error: 'GitHub CLI is not signed in. Sign in, then check again.' };
  }
  return { loggedIn: false, githubState: 'probe-failed', probeFailed: true, error: 'GitHub CLI status could not be checked. Run gh auth status in the Arco server environment, then check again.' };
}

async function getGithubAuthStatus(): Promise<AuthStatus> {
  try {
    const { stdout, stderr } = await execFileAsync('gh', ['auth', 'status', '--active'], {
      maxBuffer: 256 * 1024,
      timeout: 10_000,
    });
    return githubStatusFromProbe(stdout, stderr);
  } catch (err) {
    const failure = err as { code?: unknown; stdout?: string; stderr?: string };
    return githubStatusFromProbe(failure.stdout ?? '', failure.stderr ?? '', failure);
  }
}

const codexProbeUnknown: AuthStatus = {
  loggedIn: false,
  probeFailed: true,
  error: 'Codex could not report its sign-in status.',
};

async function readCodexStatus(codexHome?: string): Promise<AuthStatus> {
  const probe = await probeCodexLoggedIn(codexHome);
  if (probe.state === 'unknown') return codexProbeUnknown;
  if (probe.state === 'signed-out') return { loggedIn: false, error: 'Codex is signed out.' };
  return { loggedIn: true, apiProvider: 'chatgpt-oauth', subscriptionType: 'codex-cli', email: probe.account };
}

async function getCodexAuthStatus(): Promise<AuthStatus> {
  const accounts = await configuredAccounts('codex').catch(() => []);
  const defaultAccount = process.env.OPENAI_API_KEY
    ? { loggedIn: true, apiProvider: 'openai-api-key' }
    : await readCodexStatus().catch(() => codexProbeUnknown);
  if (!accounts.length) return defaultAccount;

  const accountStatuses = await Promise.all(accounts.map(async (profile) => {
    let status = codexProbeUnknown;
    try {
      const resolved = await resolveProviderAccount('codex', profile.id);
      if (resolved?.profile.id === profile.id && resolved.codexHome) {
        await ensureCodexAccountHome(resolved.codexHome);
        status = await readCodexStatus(resolved.codexHome);
      }
    } catch { /* A profile that could not be checked stays unknown. */ }
    return { ...status, id: profile.id, label: profile.label, shortLabel: accountShortLabel(profile) };
  }));
  const loggedIn = accountStatuses.some(account => account.loggedIn);
  return {
    loggedIn,
    ...(!loggedIn && accountStatuses.some(account => account.probeFailed) ? { probeFailed: true } : {}),
    apiProvider: 'chatgpt-oauth',
    subscriptionType: 'codex-cli',
    accountStatuses,
    defaultAccount,
  };
}


// Ollama is auth-less. The status reports whether its configured daemon responds.
async function getOllamaAuthStatus(): Promise<AuthStatus> {
  const probe = await probeOllama();
  const apiProvider = `ollama:${await getOllamaBase()}`;
  if (!probe.up) {
    return {
      loggedIn: false,
      apiProvider,
      error: probe.error || 'daemon not reachable',
    };
  }
  return {
    loggedIn: true,
    apiProvider,
    subscriptionType: 'local',
    installedModels: probe.models,
    ...(probe.capabilities ? { installedModelCapabilities: probe.capabilities } : {}),
  };
}

async function getLlamacppAuthStatus(): Promise<AuthStatus> {
  const probe = await probeLlamacpp();
  if (!probe.up) {
    return {
      loggedIn: false,
      apiProvider: 'llamacpp-localhost',
      error: probe.error || 'llama-server unavailable',
    };
  }
  return {
    loggedIn: true,
    apiProvider: 'llamacpp-localhost',
    subscriptionType: 'local',
    installedModels: probe.models,
    ...(probe.capabilities ? { installedModelCapabilities: probe.capabilities } : {}),
  };
}

async function getLmstudioAuthStatus(): Promise<AuthStatus> {
  const base = await getLmstudioBase();
  const probe = await probeLmstudio();
  const apiProvider = `lmstudio:${base}`;
  if (!probe.up) {
    return {
      loggedIn: false,
      apiProvider,
      error: probe.error || 'LM Studio server not reachable',
    };
  }
  return {
    loggedIn: true,
    apiProvider,
    subscriptionType: 'local',
    installedModels: probe.models,
    ...(probe.capabilities ? { installedModelCapabilities: probe.capabilities } : {}),
  };
}

async function getStrataAuthStatus(): Promise<AuthStatus> {
  const base = await getStrataBase();
  const probe = await probeStrata();
  const apiProvider = `strata:${base}`;
  if (!probe.up) {
    return {
      loggedIn: false,
      apiProvider,
      error: probe.error || 'Strata server not reachable',
    };
  }
  return {
    loggedIn: true,
    apiProvider,
    subscriptionType: 'local',
    installedModels: probe.models,
    installedModelLabels: probe.labels,
    ...(probe.capabilities ? { installedModelCapabilities: probe.capabilities } : {}),
  };
}

async function getDeepSeekAuthStatus(): Promise<AuthStatus> {
  const base = await getDeepSeekBase();
  const probe = await probeDeepSeek();
  const apiProvider = `deepseek:${base}`;
  if (!probe.up) {
    return {
      loggedIn: false,
      apiProvider,
      error: probe.error || 'DeepSeek server not reachable',
    };
  }
  return {
    loggedIn: true,
    apiProvider,
    subscriptionType: 'local',
    installedModels: probe.models,
    installedModelLabels: probe.labels,
    ...(probe.capabilities ? { installedModelCapabilities: probe.capabilities } : {}),
  };
}

// OpenRouter: signed in means a key is stored or set in the environment and
// the base URL passes the https-or-loopback rule. The status carries where
// the key comes from, never the key.
async function getOpenRouterAuthStatus(provider: HostedApiProvider = 'openrouter'): Promise<AuthStatus> {
  const [base, key] = await Promise.all([resolveOpenRouterBase(provider), openRouterKeyStatus(provider)]);
  const apiProvider = base.ok ? `${provider}:${base.baseUrl}` : provider;
  if (!base.ok) return { loggedIn: false, apiProvider, keySource: key.source, error: base.error };
  // ALLMODELS: the favorites, or the model list already held. A refresh that
  // is due runs in the background, so this status never waits for /models.
  const probe: Awaited<ReturnType<typeof probeOpenRouter>> = provider === 'allmodels' ? await probeAllModels({ refresh: true }) : await probeOpenRouter();
  return {
    loggedIn: probe.up,
    apiProvider,
    keySource: key.source,
    ...(probe.up ? { subscriptionType: 'api' } : {}),
    ...(probe.error ? { error: probe.error } : {}),
    installedModels: probe.models,
    modelsPinned: probe.pinned === true,
    ...(probe.labels ? { installedModelLabels: probe.labels } : {}),
    ...(probe.capabilities ? { installedModelCapabilities: probe.capabilities } : {}),
  };
}

// Cursor stores a cursor.com session JWT that `cursor-agent` refreshes in the
// background - auth.json on Linux, the login keychain on macOS. A readable
// token is not enough: when Cursor has rejected it (cursor/authState.ts) the
// status reads not signed in until the token changes. `explicit` (the
// Connections check) also runs one `cursor-agent status`; polls never do.
async function getCursorAuthStatus(explicit = false): Promise<AuthStatus> {
  const result = await readCursorAccessToken();
  if (result.token === null) {
    // A locked or unreadable keyring is not a sign-out: report the probe as
    // failed so the status reads unknown, never "signed out".
    return {
      loggedIn: false,
      ...(result.uncertain ? { probeFailed: true } : {}),
      error: result.detail ?? 'Not signed in to Cursor. Sign in from Connections.',
    };
  }
  // The keyring holds the sign-in, but cursor-agent started by Arco cannot
  // reach it without a desktop display (providers/cursor/agentEnv.ts).
  if (result.source === 'secret-store' && currentCursorDisplay().kind === 'no-display') {
    return { loggedIn: false, apiProvider: 'cursor-session', error: CURSOR_KEYRING_UNREACHABLE };
  }
  if (explicit) await checkCursorLoginWithCli();
  const rejection = cursorAuthRejection(result.token);
  if (rejection) {
    return {
      loggedIn: false,
      signInRejected: true,
      apiProvider: 'cursor-session',
      error: `Cursor rejected the saved sign-in (seen in ${rejection.source}). Sign in again.`,
    };
  }
  return { loggedIn: true, apiProvider: 'cursor-session', subscriptionType: 'cursor' };
}

export async function getAuthStatus(): Promise<AuthStatusByProvider> {
  const [claude, ollama, codex, github, llamacpp, lmstudio, strata, deepseek, cursor, antigravity, openrouter, allmodels] = await Promise.all([
    getClaudeAuthStatus(),
    getOllamaAuthStatus(),
    getCodexAuthStatus(),
    getGithubAuthStatus(),
    getLlamacppAuthStatus(),
    getLmstudioAuthStatus(),
    getStrataAuthStatus(),
    getDeepSeekAuthStatus(),
    getCursorAuthStatus(),
    antigravityStatus(),
    getOpenRouterAuthStatus(),
    getOpenRouterAuthStatus('allmodels'),
  ]);
  return { claude, ollama, codex, github, llamacpp, lmstudio, strata, deepseek, cursor, 'antigravity-cli': antigravity, openrouter, allmodels };
}

// Explicit Connections check: probe only the operator-selected integration.
// This reuses provider-owned detection and never starts an inference turn.
export async function getConnectionStatus(provider: AuthLoginTarget): Promise<AuthStatus> {
  const probes: Record<AuthLoginTarget, () => Promise<AuthStatus>> = {
    claude:getClaudeAuthStatus, codex:getCodexAuthStatus,  github:getGithubAuthStatus, cursor:() => getCursorAuthStatus(true),
    'antigravity-cli': antigravityStatus,
    ollama:getOllamaAuthStatus, lmstudio:getLmstudioAuthStatus, strata:getStrataAuthStatus,
    llamacpp:getLlamacppAuthStatus, deepseek:getDeepSeekAuthStatus, openrouter:() => getOpenRouterAuthStatus(), allmodels:() => getOpenRouterAuthStatus('allmodels'),
  };
  return probes[provider]();
}

// Terminal login commands remain available in Arco (a PTY on the server).
// Connections can explicitly request a relayed session through the HTTP route. Each command below is the CLI's headless mode; it prints a
// URL / device code (and a paste prompt where the flow needs one) instead of
// requiring a browser on this machine, so it works identically at the desk,
// from a remote client. The previous detached login path could fail silently
// or open a browser on the wrong machine.
//
// Commands are POSIX-quoted and use `env VAR=…` so they paste into bash, zsh,
// or fish alike.
function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

const TERMINAL_HINT = 'Run it in Arco\'s terminal (TOOLS → TERMINAL) — it prints a link/code to open on whatever device you\'re using.';

export async function triggerAuthLogin(provider: LoginSessionTarget = 'claude', accountRef?: string): Promise<AuthLoginResult> {
  if (provider === 'claude') {
    // Prints the authorize URL + a "Paste code here" prompt when no browser
    // opens; at the desk it also opens the local browser and completes itself.
    const command = 'claude auth login --claudeai';
    return authLoginInstructions(command, 'Sign in, then paste the code it shows back into the terminal.');
  }

  if (provider === 'codex') {
    const account = accountRef ? await resolveProviderAccount('codex', accountRef) : null;
    if (accountRef && !account) {
      return { started: false, manual: `Unknown Codex account profile: ${accountRef}` };
    }
    if (account?.codexHome) await ensureCodexAccountHome(account.codexHome);
    // Device-code auth: no localhost:1455 callback and no browser launch, so
    // it completes from any device. A profile's authBrowser (account
    // separation) is moot here — the operator picks the browser the link opens in.
    const command = `${account?.codexHome ? `env CODEX_HOME=${shellQuote(account.codexHome)} ` : ''}codex login --device-auth`;
    const label = account?.profile.label ? ` Sign in with the ${account.profile.label} ChatGPT account.` : '';
    return authLoginInstructions(command, `Open the link and enter the one-time code.${label}`);
  }

  if (provider === 'antigravity-cli') {
    return authLoginInstructions('agy acp --login', 'Open the link, then paste the authorization code or return URL.');
  }

  if (provider === 'gemini-research') {
    // docs/RESEARCH.md "Gemini researchers": a separate sign-in stored as a
    // file in Arco's own home, never the keyring or ~/.gemini.
    const { home, run } = await ensureGeminiResearchHome();
    const env = geminiResearchLoginEnv(home, run);
    const command = `env ${env.unset.map((name) => `-u ${name} `).join('')}${Object.entries(env.set).map(([k, v]) => `${k}=${shellQuote(v)}`).join(' ')} agy acp --login`;
    return authLoginInstructions(command, 'Open the link, then paste the authorization code or return URL. This sign-in is used only by Gemini researchers.');
  }

  if (provider === 'cursor') {
    // The JWT lands at ~/.config/cursor/auth.json, which getCursorAuthStatus /
    // cursorUsage read fresh on each poll. The CLI polls for completion, so no
    // paste step.
    // On Linux a terminal with a desktop display would store the sign-in in
    // the keyring; without one it lands in auth.json, which Arco always reads.
    const command = process.platform === 'linux'
      ? 'env -u DISPLAY -u WAYLAND_DISPLAY NO_OPEN_BROWSER=1 cursor-agent login'
      : 'env NO_OPEN_BROWSER=1 cursor-agent login';
    return authLoginInstructions(command, 'Open the link it prints; it finishes on its own.');
  }
  if (provider === 'ollama') {
    // No login flow. Surface a hint instead so the UI can show actionable text
    // when the operator clicks the row's button.
    return {
      started: false,
      manual: 'Ollama has no auth. If the row reads "daemon not reachable", run `ollama serve` on this machine (or set OLLAMA_URL_BASE to point elsewhere).',
    };
  }
  if (isHostedApiProvider(provider)) {
    const info = HOSTED_API[provider];
    return { started: false, manual: `${info.label} has no sign-in. Save an API key in Settings > Providers & models > ${info.label}, or set ${info.keyEnv} before starting Arco.` };
  }
  if (provider === 'deepseek') return { started: false, manual: 'Use DeepSeek controls to load Exact or Light through the guarded Xolotl launcher. Endpoint defaults to http://127.0.0.1:8150/v1.' };
  if (provider === 'strata') return { started: false, manual: 'Start the standalone Strata service; configure settings.strata.baseUrl or STRATA_URL_BASE (default http://127.0.0.1:8081/v1).' };
  if (provider === 'lmstudio') {
    return {
      started: false,
      manual: 'LM Studio has no auth. If the row reads "server not reachable", start the LM Studio app and enable its local server (Developer → Start Server, default port 1234), then load a model. Set settings.lmstudio.baseUrl (or LMSTUDIO_URL_BASE) to point elsewhere.',
    };
  }
  if (provider === 'github') {
    // --web = device flow: prints a one-time code + github.com/login/device.
    const command = 'gh auth login --hostname github.com --git-protocol https --web';
    return authLoginInstructions(command, 'Open github.com/login/device and enter the one-time code.');
  }
  return { started: false, manual: `Unknown provider: ${provider}` };
}
