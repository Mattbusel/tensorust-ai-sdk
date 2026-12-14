import { estimateCost, modelPrices } from './llm-cost.js';
import { restrictedPartyScreen, type RestrictedPartyScreenOptions } from './restricted-parties.js';

export * from './restricted-parties.js';
export { tensorustApiTools, GET_KEY, type Product, type TensorustApiOptions } from './api.js';
export { estimateCost, modelPrices, PRICES_GENERATED } from './llm-cost.js';

export interface TensorustToolsOptions {
  restrictedParties?: RestrictedPartyScreenOptions;
}

/** All Tensorust tools, ready to pass as `tools` to `generateText`, `streamText` or an agent. */
export function tensorustTools(options: TensorustToolsOptions = {}) {
  return {
    restrictedPartyScreen: restrictedPartyScreen(options.restrictedParties),
    modelPrices: modelPrices(),
    estimateCost: estimateCost(),
  };
}
