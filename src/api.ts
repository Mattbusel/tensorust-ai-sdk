import { tool } from 'ai';
import { z } from 'zod';

// Tools for the Tensorust paid APIs (keyed). OpenAPI specs: https://feed.tensorust.com/openapi.json,
// https://prices.tensorust.com/openapi.json, https://uas.tensorust.com/openapi.json,
// https://sbom.tensorust.com/openapi.json, https://router.tensorust.com/openapi.json. A missing or refused key comes back as data with a link to get one,
// so the model can tell the user instead of failing the run.

export type Product = 'feed' | 'prices' | 'uas' | 'sbom' | 'budget' | 'scout' | 'router';

const BASE: Record<Product, string> = {
  feed: 'https://feed.tensorust.com',
  prices: 'https://prices.tensorust.com',
  uas: 'https://uas.tensorust.com',
  sbom: 'https://sbom.tensorust.com',
  budget: 'https://budget.tensorust.com',
  scout: 'https://scout.tensorust.com',
  router: 'https://router.tensorust.com',
};

export const GET_KEY: Record<Product, string> = {
  feed: 'https://tensorust.com/restricted-parties?channel=agents',
  prices: 'https://prices.tensorust.com/checkout?plan=pro&interval=month&channel=agents',
  uas: 'https://uas.tensorust.com/api/checkout?plan=pro&channel=agents',
  sbom: 'https://sbom.tensorust.com/api/checkout?product=sbom&plan=pro&channel=agents',
  budget: 'https://budget.tensorust.com/api/checkout?product=budget&plan=pro&channel=agents',
  scout: 'https://scout.tensorust.com/api/checkout?product=scout&plan=pro&channel=agents',
  router: 'https://router.tensorust.com/api/checkout?plan=pro&channel=agents',
};

const ENV: Record<Product, string[]> = {
  feed: ['TENSORUST_FEED_API_KEY', 'TENSORUST_API_KEY'],
  prices: ['TENSORUST_PRICES_API_KEY', 'TENSORUST_API_KEY'],
  uas: ['TENSORUST_UAS_API_KEY', 'TENSORUST_API_KEY'],
  sbom: ['TENSORUST_SBOM_API_KEY', 'TENSORUST_PRO_API_KEY', 'TENSORUST_API_KEY'],
  budget: ['TENSORUST_BUDGET_API_KEY', 'TENSORUST_PRO_API_KEY', 'TENSORUST_API_KEY'],
  scout: ['TENSORUST_SCOUT_API_KEY', 'TENSORUST_PRO_API_KEY', 'TENSORUST_API_KEY'],
  // The router accepts only its own keys (trk_...); without one, routing and grounding run as a rate-limited demo.
  router: ['TENSORUST_ROUTER_API_KEY'],
};

export interface TensorustApiOptions {
  /** Keys per product; anything missing is read from TENSORUST_<PRODUCT>_API_KEY or TENSORUST_API_KEY. */
  keys?: Partial<Record<Product, string>>;
  /** Override base URLs (tests, proxies). */
  baseUrls?: Partial<Record<Product, string>>;
  fetch?: typeof globalThis.fetch;
}

type Query = Record<string, string | number | undefined>;

function keyFor(p: Product, o: TensorustApiOptions): string | undefined {
  if (o.keys?.[p]) return o.keys[p];
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return ENV[p].map(k => env?.[k]).find(Boolean);
}

async function call(o: TensorustApiOptions, p: Product, method: string, path: string, query?: Query, body?: unknown) {
  const url = new URL((o.baseUrls?.[p] ?? BASE[p]) + path);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  const key = keyFor(p, o);
  const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'tensorust-ai-sdk/0.3.0' };
  if (key) headers.authorization = `Bearer ${key}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await (o.fetch ?? globalThis.fetch)(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { text: text.slice(0, 20000) };
  }
  if (!r.ok) {
    const err = (data as { error?: unknown })?.error;
    const msg = (err as { message?: unknown } | undefined)?.message;
    return {
      error: typeof err === 'string' ? err : typeof msg === 'string' ? msg : `HTTP ${r.status}`,
      status: r.status,
      ...([401, 402, 403].includes(r.status) ? { getKey: GET_KEY[p] } : {}),
    };
  }
  return data;
}

const name = z.string().min(2).max(200);
const point = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  alt_m: z.number().optional().describe('Altitude above MSL, metres'),
  height_m: z.number().optional().describe('Height above ground, metres'),
});

/** Tools for the Tensorust paid APIs, keyed by tool name. Pick some with `products`. */
export function tensorustApiTools(options: TensorustApiOptions & { products?: Product[] } = {}) {
  const o = options;
  const all = {
    screenRestrictedParty: [
      'feed',
      tool({
        description:
          'Screen a business against US restricted-party lists (DoD 1260H, Section 889, FCC Covered List, UFLPA, BIOSECURE, OFAC SDN and Consolidated) and companies those parties own or control. Returns a decision (hit, review or clear) with reasons. Evidence for a compliance review, not a determination.',
        inputSchema: z.object({
          name: name.describe('Legal or trading name of the business'),
          country: z.string().length(2).optional().describe('ISO 3166-1 alpha-2 country code'),
          as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Answer as the lists stood on this date'),
        }),
        execute: ({ name, country, as_of }) => call(o, 'feed', 'GET', '/v1/screen', { name, country, as_of }),
      }),
    ],
    screenRestrictedPartiesBatch: [
      'feed',
      tool({
        description: 'Screen up to 25 businesses at once against the same US restricted-party lists; results in input order.',
        inputSchema: z.object({ names: z.array(name).min(1).max(25) }),
        execute: ({ names }) => call(o, 'feed', 'POST', '/v1/screen', undefined, { entities: names.map(n => ({ name: n })) }),
      }),
    ],
    restrictedPartyExposure: [
      'feed',
      tool({
        description: 'Ownership exposure of a business: whether listed parties own or control it (OFAC 50 Percent Rule, BIS Affiliates Rule) and the ownership path.',
        inputSchema: z.object({ name }),
        execute: ({ name }) => call(o, 'feed', 'GET', '/v1/exposure', { name }),
      }),
    ],
    llmPrice: [
      'prices',
      tool({
        description: 'Current API price of one LLM (per 1M input, output, cached and batch tokens) and its capabilities, from the hourly-refreshed llm-prices table.',
        inputSchema: z.object({ provider: z.string().min(1).describe('e.g. openai, anthropic, google'), model: z.string().min(1).describe('e.g. gpt-4o') }),
        execute: ({ provider, model }) =>
          call(o, 'prices', 'GET', `/v1/prices/${encodeURIComponent(provider)}/${model.split('/').map(encodeURIComponent).join('/')}`),
      }),
    ],
    llmPriceChanges: [
      'prices',
      tool({
        description: 'Recent LLM API price changes: new models, price cuts and rises, retirements.',
        inputSchema: z.object({ provider: z.string().optional(), model: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }),
        execute: ({ provider, model, limit }) => call(o, 'prices', 'GET', '/v1/changes', { provider, model, limit }),
      }),
    ],
    uasAirspaceCheck: [
      'uas',
      tool({
        description: 'Check drone positions against live FAA airspace (controlled airspace, TFRs, restricted and prohibited areas, no-drone zones). Returns the hits per point.',
        inputSchema: z.object({ points: z.array(point).min(1).max(500) }),
        execute: ({ points }) => call(o, 'uas', 'POST', '/api/v1/airspace/check', undefined, { points }),
      }),
    ],
    sbomVerifyReceipt: [
      'sbom',
      tool({
        description: 'Verify a Tensorust SBOM release receipt (hash and Ed25519 signature). No key needed.',
        inputSchema: z.object({ receipt: z.record(z.string(), z.unknown()).describe('Receipt object: body, hash, signature, public_key') }),
        execute: ({ receipt }) => call(o, 'sbom', 'POST', '/api/sbom/verify', undefined, { receipt }),
      }),
    ],
    budgetCheck: [
      'budget',
      tool({
        description: 'Check how much LLM budget is left for a scope (team, project or agent) before spending more.',
        inputSchema: z.object({ scope: z.string().optional() }),
        execute: ({ scope }) => call(o, 'budget', 'GET', '/api/budget/check', { scope }),
      }),
    ],
    scoutBefore: [
      'scout',
      tool({
        description: 'Before running a shell command, ask what happened when agents on this team ran it before: known failures, fixes and shared procedures.',
        inputSchema: z.object({ command: z.string().min(1), repo: z.string().optional() }),
        execute: ({ command, repo }) => call(o, 'scout', 'GET', '/api/scout/before', { command, repo }),
      }),
    ],
    routeModel: [
      'router',
      tool({
        description:
          'Pick the cheapest LLM predicted to answer this prompt as well as the baseline model. Returns the chosen model id, its ids on OpenRouter, Vercel AI Gateway, LiteLLM, Bedrock and Cloudflare, the estimated saving and each candidate with predicted quality and cost.',
        inputSchema: z.object({
          prompt: z.string().min(1),
          models: z.array(z.string().min(1)).optional().describe('Candidate model ids, e.g. openai/gpt-4o-mini'),
          baseline: z.string().optional().describe('The model you would otherwise call; default openai/gpt-4o'),
        }),
        execute: ({ prompt, models, baseline }) => call(o, 'router', 'POST', '/v1/route', undefined, { prompt, models, baseline }),
      }),
    ],
    checkGrounding: [
      'router',
      tool({
        description:
          'Check whether an answer states numbers or names that its source text does not contain. Returns a hallucination probability, a flag and the unsupported numbers and names.',
        inputSchema: z.object({
          source: z.string().min(1).describe('Documents, RAG context or tool output the answer should rest on'),
          answer: z.string().min(1),
          question: z.string().optional(),
        }),
        execute: ({ source, answer, question }) => call(o, 'router', 'POST', '/v1/grounding', undefined, { source, answer, question }),
      }),
    ],
  } as const;
  const want = o.products ? new Set(o.products) : null;
  return Object.fromEntries(
    Object.entries(all)
      .filter(([, [p]]) => !want || want.has(p as Product))
      .map(([k, [, t]]) => [k, t]),
  ) as { [K in keyof typeof all]: (typeof all)[K][1] };
}
