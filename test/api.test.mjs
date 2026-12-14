import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tensorustApiTools } from '../dist/index.js';

const run = (t, input) => t.execute(input, { toolCallId: 't1', messages: [] });

function fake(status, payload) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(payload), { status });
  };
  f.calls = calls;
  return f;
}

test('tools build the right request with the product key', async () => {
  const fetch = fake(200, { provider: 'openai', model: 'gpt-4o', input: 2.5 });
  const t = tensorustApiTools({ fetch, keys: { prices: 'lpp_x' } });
  const out = await run(t.llmPrice, { provider: 'openai', model: 'gpt-4o' });
  assert.equal(out.input, 2.5);
  assert.equal(fetch.calls[0].url, 'https://prices.tensorust.com/v1/prices/openai/gpt-4o');
  assert.equal(fetch.calls[0].init.headers.authorization, 'Bearer lpp_x');
});

test('refused key comes back as data with a link', async () => {
  const t = tensorustApiTools({ fetch: fake(401, { error: 'missing API key' }), keys: {} });
  const out = await run(t.screenRestrictedParty, { name: 'Acme Robotics' });
  assert.equal(out.status, 401);
  assert.match(out.getKey, /restricted-parties\?channel=agents/);
});

test('products filter', () => {
  const t = tensorustApiTools({ products: ['uas'] });
  assert.deepEqual(Object.keys(t), ['uasAirspaceCheck']);
});

test('live: prices and sbom verify', { skip: process.env.TENSORUST_LIVE !== '1' }, async () => {
  const t = tensorustApiTools();
  if (process.env.TENSORUST_PRICES_API_KEY) {
    const p = await run(t.llmPrice, { provider: 'openai', model: 'gpt-4o' });
    assert.ok(!p.error, JSON.stringify(p));
  }
  const v = await run(t.sbomVerifyReceipt, { receipt: { body: {}, hash: 'x', signature: 'y', public_key: 'z' } });
  assert.equal(v.valid, false);
  if (process.env.TENSORUST_FEED_API_KEY) {
    const s = await run(t.screenRestrictedParty, { name: 'Huawei Technologies' });
    assert.ok(['hit', 'review'].includes(s.results[0].decision));
  }
});
