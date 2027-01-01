'use strict';
// The prices in dollars (lib/prices.js): a second source when the first one refuses, one question for everybody, and the last prices when nobody answers
const test = require('node:test');
const assert = require('node:assert');
const { makePrices } = require('../lib/prices');
function market() {
  const m = { asked: [], t: 1_800_000_000_000, gecko: 200, llama: 200, slow: 0 };
  const ok = (status, body) => ({ ok: status === 200, status, json: async () => body });
  m.p = makePrices({
    ids: () => ['bitcoin', 'solana', null, 'solana'],
    now: () => m.t,
    patience: 200,
    fetchImpl: async (u) => {
      m.asked.push(new URL(u).host + new URL(u).pathname.slice(0, 12));
      if (m.slow)
        await new Promise((r) => {
          setTimeout(r, m.slow);
        });
      if (u.includes('coingecko.com')) {
        assert.match(u, /ids=bitcoin,solana&/);
        return ok(m.gecko, { bitcoin: { usd: 50_000, usd_24h_change: -1.5 }, solana: { usd: 60 } });
      }
      if (u.includes('/percentage/')) return ok(m.llama, { coins: { 'coingecko:bitcoin': -2, 'coingecko:solana': 3 } });
      return ok(m.llama, { coins: { 'coingecko:bitcoin': { price: 51_000 }, 'coingecko:solana': { price: 61 } } });
    },
  });
  return m;
}
test('prices: one answer a minute, and one question however many people ask', async () => {
  const m = market();
  const all = await Promise.all(Array.from({ length: 12 }, () => m.p.read()));
  assert.deepEqual(all[11], { bitcoin: 50_000, solana: 60 });
  assert.equal(m.asked.length, 1);
  assert.deepEqual(m.p.state.change, { bitcoin: -1.5 });
  m.t += 59_000;
  await m.p.read();
  assert.equal(m.asked.length, 1);
  m.t += 2000;
  await m.p.read();
  assert.equal(m.asked.length, 2);
  assert.equal(m.p.state.good, m.t);
});
test('prices: the second source when the first one refuses, then the last ones when nobody answers', async () => {
  const m = market();
  m.gecko = 429;
  assert.deepEqual(await m.p.read(), { bitcoin: 51_000, solana: 61 });
  assert.deepEqual(m.p.state.change, { bitcoin: -2, solana: 3 });
  assert.equal(m.asked.length, 3);
  const good = m.p.state.good;
  m.llama = 500;
  m.t += 61_000;
  assert.deepEqual(await m.p.read(), { bitcoin: 51_000, solana: 61 }, 'the last ones stay');
  assert.equal(m.p.state.good, good, 'and their age is known');
  const n = m.asked.length;
  m.t += 29_000;
  await m.p.read();
  assert.equal(m.asked.length, n, 'asked again after thirty seconds, not before');
  m.gecko = 200;
  m.t += 2000;
  assert.equal((await m.p.read()).bitcoin, 50_000);
  const q = market();
  q.gecko = q.llama = 503;
  assert.deepEqual(await q.p.read(), {}, 'no price is no price, never zero');
});
