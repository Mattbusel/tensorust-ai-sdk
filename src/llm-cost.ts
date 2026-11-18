import { tool } from 'ai';
import { z } from 'zod';
import { GENERATED, lookup, lookupProvider, type Price } from './vendor/llm-prices/index.mjs';

/** Date the bundled price table was generated (ISO). */
export const PRICES_GENERATED: string = GENERATED;

const providerSchema = z
  .string()
  .max(40)
  .optional()
  .describe(
    'Provider that serves the model, when it is not the model maker: for example "groq", "together", "fireworks". Omit for first-party APIs.',
  );

function find(model: string, provider?: string): Price | null {
  return provider ? lookupProvider(provider, model) : lookup(model);
}

function priceView(p: Price) {
  return {
    provider: p.provider,
    model: p.model,
    name: p.name,
    status: p.status,
    usdPer1MTokens: {
      input: p.input,
      output: p.output,
      cacheRead: p.cache_read,
      cacheWrite: { ...p.cache_write },
      batchInput: p.batch_input,
      batchOutput: p.batch_output,
    },
    longContext: p.long_context
      ? {
          overInputTokens: p.long_context.threshold_tokens,
          input: p.long_context.input,
          output: p.long_context.output,
          cacheRead: p.long_context.cache_read,
        }
      : null,
    sourceUrl: p.source_url,
    checked: p.checked,
    note: p.note,
  };
}

/**
 * An AI SDK tool that returns the official list prices of LLM API models (USD per 1M tokens), with
 * the provider pricing page and the date each price was read. Data: the `llm-prices` table,
 * bundled in the package (no network access, no API key).
 */
export function modelPrices() {
  return tool({
    description:
      'Look up official API list prices for LLM models (Anthropic, OpenAI, Google Gemini, DeepSeek, Mistral, xAI, Cohere, Groq, Together AI, Fireworks AI) in USD per 1M tokens: input, output, cache read and write, batch and long-context prices, with the provider pricing page each price was read from and the date it was checked.',
    inputSchema: z.object({
      models: z
        .array(z.string().min(1).max(120))
        .min(1)
        .max(20)
        .describe('Model ids, with or without a provider prefix, e.g. "gpt-5-mini", "anthropic/claude-sonnet-4-6".'),
      provider: providerSchema,
    }),
    execute: async ({ models, provider }) => ({
      tableGenerated: PRICES_GENERATED,
      results: models.map(model => {
        const p = find(model, provider);
        return p ? { query: model, found: true as const, ...priceView(p) } : { query: model, found: false as const };
      }),
    }),
  });
}

const tokens = (what: string) =>
  z.number().int().min(0).max(1e12).optional().describe(what);

/**
 * An AI SDK tool that estimates what a workload costs on a given model from token counts, using
 * the same rules as the provider's bill: long-context prices above the threshold, batch
 * discounts, cache reads and cache writes. Data: the bundled `llm-prices` table.
 */
export function estimateCost() {
  return tool({
    description:
      'Estimate the USD cost of LLM API usage from token counts for a given model, using official list prices. Applies long-context prices when the prompt is over the model threshold, the Batch API discount when batch is true, and cache read and cache write prices. Returns the cost split by token type, the prices used, and the pricing page they come from.',
    inputSchema: z.object({
      model: z.string().min(1).max(120).describe('Model id, e.g. "gpt-5-mini" or "anthropic/claude-sonnet-4-6".'),
      provider: providerSchema,
      inputTokens: tokens('Uncached input tokens per request, not counting cache reads or writes.'),
      outputTokens: tokens('Output tokens per request, reasoning tokens included.'),
      cacheReadTokens: tokens('Input tokens served from the prompt cache per request.'),
      cacheWriteTokens: tokens('Input tokens written to the prompt cache per request (5-minute lifetime on Anthropic).'),
      cacheWrite1hTokens: tokens('Input tokens written to the cache with a 1-hour lifetime per request (Anthropic).'),
      batch: z.boolean().optional().describe('The requests go through the provider Batch API.'),
      requests: z
        .number()
        .int()
        .min(1)
        .max(1e9)
        .optional()
        .describe('Number of identical requests. Default 1.'),
    }),
    execute: async input => {
      const p = find(input.model, input.provider);
      if (!p) {
        return {
          found: false as const,
          query: input.model,
          error: 'Model not in the price table. Try modelPrices with a different spelling or check the provider page.',
          tableGenerated: PRICES_GENERATED,
        };
      }
      const usage = {
        input: input.inputTokens ?? 0,
        output: input.outputTokens ?? 0,
        cache_read: input.cacheReadTokens ?? 0,
        cache_write_5m: input.cacheWriteTokens ?? 0,
        cache_write_1h: input.cacheWrite1hTokens ?? 0,
        batch: input.batch ?? false,
      };
      const one = p.costUsage(usage);
      const exact = p.costUsageExact(usage);
      const n = input.requests ?? 1;
      if (!one || !exact) {
        return {
          found: true as const,
          priced: false as const,
          ...priceView(p),
          error: 'The pricing page lists no price for part of this usage (see note).',
          tableGenerated: PRICES_GENERATED,
        };
      }
      const round = (x: number) => Math.round(x * 1e6) / 1e6;
      return {
        found: true as const,
        priced: true as const,
        provider: p.provider,
        model: p.model,
        requests: n,
        perRequestUsd: exact.total,
        totalUsd: round(one.total * n),
        breakdownUsd: {
          input: round(one.input * n),
          output: round(one.output * n),
          cacheRead: round(one.cache_read * n),
          cacheWrite: round(one.cache_write * n),
        },
        longContextPricesApplied: one.long_context,
        batch: usage.batch,
        pricesUsed: priceView(p),
        tableGenerated: PRICES_GENERATED,
      };
    },
  });
}
