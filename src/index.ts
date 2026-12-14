/**
 * AI SDK tools from Tensorust: US restricted-party screening, LLM API prices and costs, and the Tensorust paid APIs
 * (`tensorustApiTools`).
 *
 * Install: `npx jsr add @tensorust/ai-sdk` (JSR, https://jsr.io/@tensorust/ai-sdk) or
 * `npm install github:Mattbusel/tensorust-ai-sdk`.
 *
 * @module
 */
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
