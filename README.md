# @tensorust/ai-sdk

Tools for the [AI SDK](https://ai-sdk.dev) that answer two questions agents get asked a lot and usually guess at:

- **Is this company on a US restricted-party list?** `restrictedPartyScreen` checks names against five US government lists that are not in the trade.gov Consolidated Screening List: DoD Section 1260H Chinese military companies (with every named subsidiary), Section 889 / FAR 52.204-25, the FCC Covered List, the DHS UFLPA Entity List and the interim BIOSECURE list.
- **What does this model cost?** `modelPrices` and `estimateCost` use official list prices for Anthropic, OpenAI, Google Gemini, DeepSeek, Mistral, xAI, Cohere, Groq, Together AI and Fireworks AI, with the pricing page and the date each price was read.

No API key. Works with AI SDK 5, 6 and 7, and Zod 3.25 or 4.

```sh
npm install @tensorust/ai-sdk
```

```ts
import { generateText, isStepCount } from 'ai';
import { tensorustTools } from '@tensorust/ai-sdk';

const { text } = await generateText({
  model: 'openai/gpt-5-mini',
  prompt:
    'Check our suppliers Hangzhou Hikvision Digital Technology Co., Ltd. and Acme Widgets LLC against US restricted-party lists, then estimate what 2,000 requests of 3,000 input and 500 output tokens cost on gpt-5-mini.',
  tools: tensorustTools(),
  stopWhen: isStepCount(5),
});

console.log(text);
```

On AI SDK 5 and 6, use `stepCountIs(5)` instead of `isStepCount(5)`.

Each tool can also be added on its own:

```ts
import { restrictedPartyScreen, modelPrices, estimateCost } from '@tensorust/ai-sdk';

tools: {
  restrictedPartyScreen: restrictedPartyScreen(),
  modelPrices: modelPrices(),
  estimateCost: estimateCost(),
}
```

## restrictedPartyScreen

Input: `names` (1 to 25 names), optional `lists` (`us_dod_1260h`, `us_far_889`, `us_fcc_covered`, `us_dhs_uflpa`, `us_biosecure`) and `maxMatchesPerName` (default 10).

Each match comes back with the list, the listed name or alias that matched, the listing date, the Federal Register or agency source, the listed parent for 1260H subsidiaries, and `includesAffiliates` for listings that also cover unnamed subsidiaries. Match types:

| `matchType` | Meaning |
|---|---|
| `exact` | Same name once legal suffixes (Co., Ltd., Inc.) and punctuation are dropped |
| `contains_listed_name` | Every word of a listed name or alias is in the queried name ("Huawei Device USA Inc." contains the alias "Huawei") |
| `partial` | Every word of the queried name is in a listed name ("Hikvision" is in "Hangzhou Hikvision Digital Technology Company") |

Words that are common in listed names ("China", "Technology", "Group", city names) do not match on their own.

The data is the daily [us-restricted-parties](https://github.com/Mattbusel/us-restricted-parties) feed, rebuilt from the official sources every day. The tool downloads it on first use (about 340 KB) and keeps it in memory for 6 hours.

```ts
restrictedPartyScreen({
  lists: ['us_dhs_uflpa'],          // only these lists, whatever the model asks for
  cacheTtlMs: 60 * 60 * 1000,      // reload hourly
  feedUrl: 'https://your-mirror/all.jsonl',
  fetch: myFetch,                  // proxies, tests
});
```

Limits, also returned to the model in `notes`: this is name matching, so a match is a lead for a person to review and no match does not clear a party. These lists are not in the Consolidated Screening List (OFAC SDN, BIS Entity List and others), so screen against that too. Not legal advice.

## modelPrices and estimateCost

`modelPrices` takes up to 20 model ids (`gpt-5-mini`, `anthropic/claude-sonnet-4-6`, `google/gemini-3.1-pro-preview`) and an optional `provider` for hosts like `groq` or `together`. It returns USD per 1M tokens for input, output, cache read and write, batch and long-context, plus `sourceUrl` and `checked`.

`estimateCost` takes a model and token counts (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `cacheWrite1hTokens`), `batch` and `requests`. It applies long-context prices when the prompt is over the model's threshold, the Batch API discount and cache prices, and returns the total, a breakdown, the exact per-request cost as a decimal string, and the prices it used.

The price table is [llm-prices](https://github.com/Mattbusel/llm-prices), bundled in the package, so these two tools make no network calls. `PRICES_GENERATED` is the date the bundled table was built; update the package to get newer prices.

## License

Code: MIT. Restricted-party data: CC BY 4.0, credit "US Restricted Parties feed by Tensorust LLC". Price table: MIT.

Docs: https://tensorust.com/ai-sdk/
