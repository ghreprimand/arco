import { HOSTED_API, validateHostedApiBaseUrl, type HostedApiProvider, type OpenRouterBaseResult } from '@arco/shared';
import { readSettings } from '../settings.js';

// settings.<provider>.baseUrl, then the provider's base-URL environment
// variable (OPENROUTER_BASE_URL, ALLMODELS_BASE_URL), then its default.
// The saved value is a literal URL (no command or environment references) and
// is validated again here, so a hand-edited settings file gets the same
// https-or-loopback rule as the Settings form.
export async function resolveOpenRouterBase(provider: HostedApiProvider = 'openrouter'): Promise<OpenRouterBaseResult> {
  const info = HOSTED_API[provider];
  const configured = (await readSettings())[provider]?.baseUrl?.trim();
  return validateHostedApiBaseUrl(configured || process.env[info.baseEnv]?.trim() || info.defaultBaseUrl, info.label);
}

export async function getOpenRouterBase(provider: HostedApiProvider = 'openrouter'): Promise<string> {
  const base = await resolveOpenRouterBase(provider);
  if (!base.ok) throw new Error(base.error);
  return base.baseUrl;
}
