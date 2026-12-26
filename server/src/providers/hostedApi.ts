import { HOSTED_API, type HostedApiProvider } from '@arco/shared';
import { allModelsHeaders, allModelsModelCapabilities, describeAllModelsHttpError } from './allmodels.js';
import type { LmstudioModelCapabilities } from './lmstudio.js';
import { describeOpenRouterHttpError, openRouterHeaders, openRouterModelCapabilities, openRouterModelLacksTools } from './openrouter.js';

// What the shared hosted-API code (compaction, the turn engine) needs from
// one provider. The request builders themselves live in openrouter.ts and
// allmodels.ts.
export interface HostedApiClient {
  label: string;
  headers: () => Promise<Record<string, string>>;
  modelCapabilities: (model: string) => Promise<LmstudioModelCapabilities>;
  // True only when a model list says the model cannot call tools.
  modelLacksTools: (model: string) => Promise<boolean>;
  describeHttpError: (status: number, detail: string) => string;
}

const CLIENTS: Record<HostedApiProvider, HostedApiClient> = {
  openrouter: {
    label: HOSTED_API.openrouter.label, headers: openRouterHeaders, modelCapabilities: openRouterModelCapabilities,
    modelLacksTools: openRouterModelLacksTools, describeHttpError: describeOpenRouterHttpError,
  },
  allmodels: {
    label: HOSTED_API.allmodels.label, headers: allModelsHeaders, modelCapabilities: allModelsModelCapabilities,
    // Never switched to Text-only by a model list: that is the operator's choice.
    modelLacksTools: async () => false, describeHttpError: describeAllModelsHttpError,
  },
};

export function hostedApiClient(provider: HostedApiProvider): HostedApiClient {
  return CLIENTS[provider];
}
