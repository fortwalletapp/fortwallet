'use strict';
// The price of the platform's own token, when it pays for something (lib/tokenprice.js, P.worth in public/js/pocketlib.js)
const test = require('node:test');
const assert = require('node:assert');
const { makeTokenPrice, dexscreener, routed } = require('../lib/tokenprice');
const P = require('../public/js/pocketlib');
const A = '0x1111111111111111111111111111111111111111';
const T = { state: 'live', chainId: 4663, address: A, symbol: 'FORT', decimals: 18 };
test('two voices that agree, or nobody pays in this token for a moment', async () => {
  const s = { live: T, pools: [{ usd: 0.0004, deep: 9000 }], route: 0.00042, t: 1e6, asked: 0 };
  const price = makeTokenPrice({
    live: () => s.live,
    pools: async () => {
      s.asked += 1;
      if (s.pools === 'down') throw new Error('x');
      return s.pools;
    },
    route: async () => {
      if (s.route === 'down') throw new Error('x');
      return s.route;
    },
    now: () => s.t,
  });
  const next = () => {
    s.t += 16_000;
  };
  assert.deepEqual(await price(4663), { token: A, symbol: 'FORT', decimals: 18, usd: 0.0004 });
  assert.equal(await price(8453), null, 'another network');
  s.pools = [{ usd: 0.0008, deep: 9000 }];
  assert.equal((await price(4663)).usd, 0.0004, 'kept fifteen seconds');
  next();
  assert.equal((await price(4663)).why, 'moving', 'the pool says twice what one really gets');
  assert.equal((await price(4663)).usd, undefined);
  next();
  s.pools = [{ usd: 0.0002, deep: 9000 }];
  assert.equal((await price(4663)).why, 'moving');
  next();
  s.pools = [{ usd: 0.0004, deep: 500 }];
  assert.equal((await price(4663)).why, 'unknown', 'a puddle is not listened to');
  next();
  s.pools = 'down';
  assert.equal((await price(4663)).why, 'unknown', 'the route alone');
  next();
  s.pools = [{ usd: 0.0004, deep: 9000 }];
  s.route = 'down';
  assert.equal((await price(4663)).why, 'unknown', 'a pool alone');
  next();
  s.route = 0.00042;
  s.pools = [
    { usd: 900, deep: 1e9 },
    { usd: 0.0000001, deep: 5e8 },
    { usd: 0.0004, deep: 9000 },
    { usd: 0.00041, deep: 2000 },
  ];
  assert.equal((await price(4663)).usd, 0.0004, 'false pools, as deep as they say, change nothing');
  next();
  s.route = 0.0002;
  assert.equal((await price(4663)).why, 'moving', 'someone sells a few tokens at half price to make the others pay twice as many');
  for (const bad of [0, -1, NaN, Infinity, null]) {
    next();
    s.pools = [{ usd: bad, deep: 9e9 }];
    s.route = 0.0004;
    assert.equal((await price(4663)).why, 'unknown', String(bad));
    next();
    s.pools = [{ usd: 0.0004, deep: 9000 }];
    s.route = bad;
    assert.equal((await price(4663)).why, 'unknown', String(bad));
  }
  next();
  s.pools = { odd: 1 };
  s.route = 0.0004;
  assert.equal((await price(4663)).why, 'unknown');
  next();
  s.pools = [{ usd: 0.0004, deep: 9000 }];
  s.route = 0.0004;
  const had = s.asked;
  await Promise.all(Array.from({ length: 20 }, () => price(4663)));
  assert.equal(s.asked, had + 1, 'twenty people, one question');
  s.live = { ...T, address: A.replace(/1$/, '2') };
  assert.equal((await price(4663)).token, s.live.address);
  assert.equal(s.asked, had + 2, 'another token: nothing kept of the first');
  s.live = null;
  assert.equal(await price(4663), null);
  s.live = { ...T, chainId: 501 };
  assert.equal(await price(4663), null);
});
test('asked without a network, as most of the site does, it answers for the network of the token', async () => {
  const price = makeTokenPrice({ live: () => T, pools: async () => [{ usd: 0.0004, deep: 9000 }], route: async () => 0.00041 });
  assert.equal((await price()).usd, 0.0004);
  assert.equal((await price(undefined)).usd, 0.0004);
  assert.equal(await price(8453), null);
  assert.equal(await price(null), null);
});
test('what the services answer is checked', async () => {
  const pool = (j) =>
    dexscreener('robinhood', async (u) => {
      assert.ok(u.endsWith(`/robinhood/${A}`));
      return j;
    })(T);
  assert.deepEqual(await pool(null), []);
  assert.deepEqual(await pool({ pairs: [] }), []);
  assert.deepEqual(
    await pool([
      { baseToken: { address: '0x9' }, priceUsd: '5', liquidity: { usd: 1e9 } },
      { baseToken: { address: A }, priceUsd: '0.1', liquidity: { usd: 10 } },
      { baseToken: { address: A }, priceUsd: '0.2', liquidity: { usd: 5000 } },
      { baseToken: { address: A }, priceUsd: 'x', liquidity: { usd: 1e8 } },
      { baseToken: { address: A }, priceUsd: '0.3' },
    ]),
    [
      { usd: 0.1, deep: 10 },
      { usd: 0.2, deep: 5000 },
      { usd: 0.3, deep: 0 },
    ]
  );
  const route = (over = {}, token = A) =>
    routed(
      async (x) => {
        assert.deepEqual([x.fromAmount, x.toToken], ['2000000', A]);
        return {
          action: { toToken: { address: token } },
          estimate: { fromAmount: '2000000', toAmount: '5000000000000000000000', ...over },
        };
      },
      { chainId: 4663, dollar: '0x5', me: '0x6' }
    )(T);
  assert.equal(await route(), 0.0004);
  assert.equal(await route({}, '0x9'), null, 'another token');
  assert.equal(await route({ fromAmount: '1' }), null);
  assert.equal(await route({ toAmount: '0' }), null);
  assert.equal(await route({ toAmount: '-5' }), null);
});
test('dollars as an amount of the token: four figures, never less than asked', () => {
  assert.equal(P.worth(2, 0.0004, 18), 5000n * 10n ** 18n);
  assert.equal(P.worth(2, 0.000333, 18), 6007n * 10n ** 18n);
  assert.equal(P.worth(2, 3, 18), 666700000000000000n);
  assert.equal(P.worth(2, 1500, 8), 133400n);
  assert.equal(P.worth(2, 0, 18), null);
  assert.equal(P.worth(2, NaN, 18), null);
  assert.equal(P.worth(2, 1e12, 0), null);
  for (let i = 0; i < 2000; i += 1) {
    const usd = 10 ** (Math.random() * 12 - 9);
    const raw = P.worth(2, usd, 18);
    const back = (Number(raw) / 1e18) * usd;
    assert.ok(back >= 1.999999 && back < 2.0021, `${usd} ${raw} ${back}`);
  }
});
