import { OPENROUTER_DEFAULT_BASE_URL, validateOpenRouterBaseUrl, type OpenRouterBaseResult } from '@arco/shared';
import { readSettings } from '../settings.js';

// settings.openrouter.baseUrl, then OPENROUTER_BASE_URL, then the default.
// The saved value is a literal URL (no command or environment references) and
// is validated again here, so a hand-edited settings file gets the same
// https-or-loopback rule as the Settings form.
export async function resolveOpenRouterBase(): Promise<OpenRouterBaseResult> {
  const configured = (await readSettings()).openrouter?.baseUrl?.trim();
  return validateOpenRouterBaseUrl(configured || process.env.OPENROUTER_BASE_URL?.trim() || OPENROUTER_DEFAULT_BASE_URL);
}

export async function getOpenRouterBase(): Promise<string> {
  const base = await resolveOpenRouterBase();
  if (!base.ok) throw new Error(base.error);
  return base.baseUrl;
}
