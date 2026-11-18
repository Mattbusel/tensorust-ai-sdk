import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateText, isStepCount } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import {
  tensorustTools,
  restrictedPartyScreen,
  modelPrices,
  estimateCost,
  normalizeName,
  PRICES_GENERATED,
} from '../dist/index.js';

const FEED = readFileSync(new URL('./fixtures/all-2026-11-17.jsonl', import.meta.url), 'utf8');
const MANIFEST = JSON.stringify({ built_at: '2026-11-17T22:38:54Z' });

function fakeFetch() {
  const calls = [];
  const f = async url => {
    calls.push(String(url));
    const body = String(url).endsWith('manifest.json') ? MANIFEST : FEED;
    return new Response(body, { status: 200 });
  };
  f.calls = calls;
  return f;
}

const run = (t, input) => t.execute(input, { toolCallId: 't1', messages: [] });

test('normalizeName drops legal suffixes and punctuation', () => {
  assert.deepEqual(normalizeName('Huawei Technologies Co., Ltd.'), ['huawei', 'technologies']);
  assert.deepEqual(normalizeName('Huawei Investment & Holding Co., Ltd.'), ['huawei', 'investment', 'holding']);
});

test('exact, alias and contained-name matches', async () => {
  const fetch = fakeFetch();
  const t = restrictedPartyScreen({ fetch });
  const out = await run(t, {
    names: ['Huawei Technologies Co Ltd', 'Hikvision', 'Huawei Device USA Inc.', 'Acme Widgets LLC'],
  });
  assert.equal(out.feed.builtAt, '2026-11-17T22:38:54Z');
  assert.equal(out.feed.records, 404);
  const [huawei, hik, device, acme] = out.results;
  const lists = new Set(huawei.matches.filter(m => m.matchType === 'exact').map(m => m.listCode));
  assert.ok(lists.has('us_dod_1260h'));
  assert.ok(lists.has('us_far_889') && lists.has('us_fcc_covered'));
  assert.ok(hik.matches.length > 0);
  assert.ok(hik.matches.every(m => /hikvision/i.test(m.matchedName)));
  assert.ok(device.matches.some(m => m.matchType === 'contains_listed_name' && m.matchedName === 'Huawei'));
  assert.equal(acme.matches.length, 0);
  assert.ok(out.notes.some(n => n.includes('Consolidated Screening List')));
  // a second call reuses the cached feed
  await run(t, { names: ['ZTE'] });
  assert.equal(fetch.calls.filter(u => u.endsWith('.jsonl')).length, 1);
});

test('generic words alone do not match', async () => {
  const t = restrictedPartyScreen({ fetch: fakeFetch() });
  const out = await run(t, { names: ['China Technology Group', 'Shenzhen'] });
  for (const r of out.results) assert.equal(r.matches.length, 0, r.query);
});

test('list filter and per-name limit', async () => {
  const t = restrictedPartyScreen({ fetch: fakeFetch() });
  const out = await run(t, { names: ['BGI Genomics'], lists: ['us_biosecure'], maxMatchesPerName: 1 });
  const r = out.results[0];
  assert.equal(r.matches.length, 1);
  assert.equal(r.matches[0].listCode, 'us_biosecure');
  const all = await run(t, { names: ['BGI Genomics'] });
  assert.ok(new Set(all.results[0].matches.map(m => m.listCode)).size >= 3);
});

test('options.lists restricts what the model can ask for', async () => {
  const t = restrictedPartyScreen({ fetch: fakeFetch(), lists: ['us_dhs_uflpa'] });
  const out = await run(t, { names: ['Huawei Technologies'], lists: ['us_far_889'] });
  assert.equal(out.results[0].matches.length, 0);
  const out2 = await run(t, { names: ['Xinjiang Production and Construction Corps'] });
  assert.ok(out2.results[0].matches.length > 0);
  assert.ok(out2.results[0].matches.every(m => m.listCode === 'us_dhs_uflpa'));
  assert.ok(out2.results[0].matches.some(m => m.matchType === 'exact'));
});

test('feed errors surface and are retried on the next call', async () => {
  let n = 0;
  const fetch = async () => (++n === 1 ? new Response('no', { status: 503 }) : new Response(FEED));
  const t = restrictedPartyScreen({ fetch, manifestUrl: null });
  await assert.rejects(run(t, { names: ['ZTE'] }), /HTTP 503/);
  const out = await run(t, { names: ['ZTE Corporation'] });
  assert.ok(out.results[0].matches.length > 0);
});

test('modelPrices returns dated, sourced prices', async () => {
  const out = await run(modelPrices(), { models: ['gpt-5-mini', 'anthropic/claude-sonnet-4-6', 'not-a-model'] });
  assert.equal(out.tableGenerated, PRICES_GENERATED);
  const [gpt, claude, missing] = out.results;
  assert.equal(gpt.found, true);
  assert.equal(gpt.usdPer1MTokens.input, 0.25);
  assert.match(gpt.sourceUrl, /^https:\/\//);
  assert.equal(claude.usdPer1MTokens.input, 3);
  assert.equal(missing.found, false);
});

test('estimateCost applies cache, batch and request count', async () => {
  const t = estimateCost();
  const out = await run(t, {
    model: 'claude-sonnet-4-6',
    inputTokens: 2048,
    cacheReadTokens: 45000,
    cacheWriteTokens: 3500,
    outputTokens: 1024,
    requests: 1000,
  });
  assert.equal(out.priced, true);
  assert.equal(out.perRequestUsd, '0.048129');
  assert.equal(out.totalUsd, 48.129);
  const batch = await run(t, { model: 'gpt-5-mini', inputTokens: 1_000_000, outputTokens: 1_000_000, batch: true });
  const std = await run(t, { model: 'gpt-5-mini', inputTokens: 1_000_000, outputTokens: 1_000_000 });
  assert.ok(batch.totalUsd < std.totalUsd);
  const none = await run(t, { model: 'not-a-model', inputTokens: 1 });
  assert.equal(none.found, false);
});

test('tools run inside generateText with the current AI SDK', async () => {
  let step = 0;
  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 5, text: 5, reasoning: undefined },
  };
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      step++;
      if (step === 1) {
        return {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'a',
              toolName: 'restrictedPartyScreen',
              input: JSON.stringify({ names: ['Hikvision USA Inc.'] }),
            },
            {
              type: 'tool-call',
              toolCallId: 'b',
              toolName: 'estimateCost',
              input: JSON.stringify({ model: 'gpt-5-mini', inputTokens: 1000, outputTokens: 1000 }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage,
          warnings: [],
        };
      }
      return {
        content: [{ type: 'text', text: 'done' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: [],
      };
    },
  });
  const result = await generateText({
    model,
    prompt: 'Screen Hikvision USA Inc. and price 1k in / 1k out on gpt-5-mini',
    tools: tensorustTools({ restrictedParties: { fetch: fakeFetch() } }),
    stopWhen: isStepCount(3),
  });
  assert.equal(result.text, 'done');
  const results = result.steps[0].toolResults;
  const screen = results.find(r => r.toolName === 'restrictedPartyScreen').output;
  assert.ok(screen.results[0].matches.some(m => m.matchType === 'contains_listed_name'));
  const cost = results.find(r => r.toolName === 'estimateCost').output;
  assert.equal(cost.perRequestUsd, '0.00225');
});

test('live feed (set LIVE=1)', { skip: !process.env.LIVE }, async () => {
  const out = await run(restrictedPartyScreen(), { names: ['Huawei Technologies Co., Ltd.'] });
  assert.ok(out.feed.records > 300);
  assert.ok(out.feed.builtAt);
  assert.ok(out.results[0].matches.some(m => m.matchType === 'exact'));
});
