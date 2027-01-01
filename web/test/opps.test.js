'use strict';
// The page of opportunities: the sums, what counts as the same coin, what is thrown away, and the rates (lib/spreads.js, lib/lends.js, public/js/opplib.js).
const test = require('node:test');
const assert = require('node:assert');
const O = require('../public/js/opplib');
const { makeSpreads, VENUES, wayOf, netOf, pile } = require('../lib/spreads');
const { weigh, makeLends, PROTOCOLS } = require('../lib/lends');
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ${b}`);
test('the sums: books walked, every fee taken away', () => {
  near(
    O.buy(
      [
        [1, 100],
        [2, 100],
      ],
      200
    ),
    150
  );
  assert.equal(O.buy([[1, 100]], 200), null);
  near(
    O.sell(
      [
        [2, 10],
        [1, 10],
      ],
      15
    ),
    25
  );
  assert.equal(O.sell([[2, 10]], 15), null);
  const x = { asks: [[1, 1000]], bids: [[1.05, 1000]], way: { fee: 2, least: 5 }, fa: 0.1, fb: 0.2 };
  const r = O.gap(x, 100);
  near(r.coins, 99.9);
  near(r.back, (99.9 - 2) * 1.05 * 0.998);
  near(r.net, r.back - 100);
  near(O.gap({ ...x, fix: 1 }, 100).net, r.net - 1);
  assert.deepEqual(O.gap(x, 3), { small: true, need: 6 });
  assert.equal(O.gap(x, 5000), null);
  assert.ok(O.gap({ ...x, bids: [[1.001, 1000]] }, 100).net < 0, 'a small gap is a loss');
  const h = O.hold(5, 300, 365, 0.8, 4);
  near(h.gross, 15);
  near(h.net, 11.8);
  near(h.days, 3.2 / (15 / 365));
  assert.equal(O.hold(0, 300, 30, 1, 1).days, Infinity);
  const p = pile(1, 1e6);
  assert.ok(p.asks[0][0] > 1 && p.bids[0][0] < 1);
  assert.ok(p.asks[5][0] > p.asks[4][0] && p.bids[5][0] < p.bids[4][0]);
});
test('the same coin: one contract, one network, open on both sides', () => {
  const n = (net, at, more) => ({ net, at, in: true, out: true, fee: 1, ...more });
  assert.equal(wayOf([n('Ethereum', '0xa')], [n('Ethereum', '0xb')]), null, 'one name, two tokens');
  assert.equal(wayOf([n('Ethereum', '0xa')], [n('Base', '0xa')]), null);
  assert.equal(wayOf([n('Ethereum', '0xa')], [n('Ethereum', '')]), null, 'one of them does not say which');
  assert.equal(wayOf([n('Ethereum', '0xa', { out: false })], [n('Ethereum', '0xa')]), null);
  assert.equal(wayOf([n('Ethereum', '0xa')], [n('Ethereum', '0xa', { in: false })]), null);
  assert.equal(wayOf([n('Bitcoin', '')], [n('Bitcoin', '')]).net, 'Bitcoin');
  assert.equal(wayOf([n(null, '')], [n(null, '')]), null, 'a network that we do not know');
  assert.equal(
    wayOf([n('Ethereum', '0xa', { fee: 9 }), n('Base', '0xc', { fee: 0.1 })], [n('Ethereum', '0xa'), n('Base', '0xc')]).net,
    'Base',
    'the cheapest to leave'
  );
  for (const [x, y] of [
    ['ERC20', 'Ethereum'],
    ['BEP20(BSC)', 'BNB Chain'],
    ['ArbitrumOne', 'Arbitrum'],
    ['TRC20', 'Tron'],
    ['something', null],
  ])
    assert.equal(netOf(x), y, x);
  for (const v of Object.values(VENUES)) assert.ok(v.fee > 0 && v.fee < 2);
});
function market({ kDown = false } = {}) {
  const A = '0x514910771af9ca656af840dff83e8264ecf986ca';
  const book = (b, a) => ({ data: { asks: [[a, '5000']], bids: [[b, '5000']] } });
  const calls = [];
  const fetchImpl = async (u) => {
    calls.push(u);
    const ok = (j) => ({ ok: true, status: 200, json: async () => j });
    if (/kucoin/.test(u)) {
      if (kDown) throw new Error('silent');
      if (/currencies/.test(u))
        return ok({
          data: ['GOOD', 'FAKE', 'SHUT', 'HUGE', 'TINY'].map((c) => ({
            currency: c,
            chains: [
              {
                chainName: 'ERC20',
                contractAddress: c === 'FAKE' ? `0x${'1'.repeat(40)}` : A,
                isWithdrawEnabled: c !== 'SHUT',
                isDepositEnabled: true,
                withdrawalMinFee: '1',
                withdrawalMinSize: '2',
              },
            ],
          })),
        });
      if (/allTickers/.test(u))
        return ok({
          data: {
            ticker: ['GOOD', 'FAKE', 'SHUT', 'HUGE', 'TINY', 'USDC', 'BTC3L'].map((c) => ({
              symbol: `${c}-USDT`,
              buy: '0.99',
              sell: '1',
              volValue: c === 'TINY' ? '100' : '900000',
            })),
          },
        });
      return ok(book('0.99', '1'));
    }
    if (/bitget/.test(u)) {
      if (/coins/.test(u))
        return ok({
          data: ['GOOD', 'FAKE', 'SHUT', 'HUGE', 'TINY'].map((c) => ({
            coin: c,
            chains: [
              {
                chain: 'ERC20',
                contractAddress: A.toUpperCase().replace('0X', '0x'),
                withdrawable: 'true',
                rechargeable: 'true',
                withdrawFee: '1',
              },
            ],
          })),
        });
      if (/tickers/.test(u))
        return ok({
          data: ['GOOD', 'FAKE', 'SHUT', 'HUGE', 'TINY', 'USDC', 'BTC3L'].map((c) => ({
            symbol: `${c}USDT`,
            bidPr: c === 'HUGE' ? '2' : '1.03',
            askPr: c === 'HUGE' ? '2.01' : '1.04',
            usdtVolume: '900000',
          })),
        });
      return ok(book('1.03', '1.04'));
    }
    if (/kraken/.test(u)) return ok({ result: { USDTZUSD: { a: ['1'], b: ['1'] } } });
    if (/dexscreener/.test(u))
      return ok([
        {
          baseToken: { address: A },
          quoteToken: { symbol: 'WETH' },
          priceUsd: '0.96',
          liquidity: { usd: 5e6 },
          volume: { h24: 1e6 },
          dexId: 'uniswap',
        },
        { baseToken: { address: A }, quoteToken: { symbol: 'SCAM' }, priceUsd: '0.5', liquidity: { usd: 9e9 }, volume: { h24: 1e6 } },
      ]);
    return { ok: false, status: 404 };
  };
  return { fetchImpl, calls };
}
test('gaps: what is kept, and what is thrown away', async () => {
  const m = market();
  let t = 1e12;
  const S = makeSpreads({ fetchImpl: m.fetchImpl, venues: ['kucoin', 'bitget'], now: () => t, sleep: async () => {} });
  const v = await S.look();
  const cex = v.list.filter((x) => !x.dex);
  assert.deepEqual(
    cex.map((x) => x.coin),
    ['GOOD'],
    'not the other token, the closed door, the absurd price, the empty market, a dollar or a leveraged ticket'
  );
  assert.deepEqual([cex[0].from, cex[0].to, cex[0].way.net, cex[0].way.fee], ['kucoin', 'bitget', 'Ethereum', 1]);
  near(cex[0].gap, 3, 1e-9);
  assert.ok(S.result(cex[0], 100).net > 0);
  const d = v.list.find((x) => x.dex);
  assert.ok(d, 'the pool against the exchanges');
  assert.equal(d.from, 'dex');
  near(d.ask, 0.96);
  assert.match(d.dex.url, /^\/market\/ethereum\/0x5149/);
  assert.ok(d.fix > 1, 'the network is paid too');
  const first = cex[0].since;
  t += 60_000;
  assert.equal((await S.look()).list.find((x) => !x.dex).since, first, 'since when it is there');
  const n = m.calls.length;
  await S.view();
  assert.equal(m.calls.length, n, 'nothing is asked again within seconds');
  const down = makeSpreads({ fetchImpl: market({ kDown: true }).fetchImpl, venues: ['kucoin', 'bitget'], sleep: async () => {} });
  assert.deepEqual(
    (await down.look()).list.filter((x) => !x.dex),
    []
  );
  assert.equal(down.state()[0].ok, false);
});
test('dollars: the smaller rate, what can be borrowed, what is hidden', async () => {
  const P = (pool, project, symbol, more = {}) => ({
    pool,
    project,
    symbol,
    chain: 'Base',
    tvlUsd: 9e7,
    apyBase: 5,
    apyMean30d: 4,
    apyReward: null,
    stablecoin: true,
    ilRisk: 'no',
    exposure: 'single',
    outlier: false,
    poolMeta: null,
    underlyingTokens: ['0xU'],
    ...more,
  });
  const pools = [
    P('a', 'aave-v3', 'USDC', { apyBase: 3, apyMean30d: 3.5 }),
    P('w', 'aave-v3', 'WETH', { stablecoin: false, apyBase: 1, apyMean30d: 1.5, underlyingTokens: ['0xE'] }),
    P('m', 'morpho-blue', 'GTUSDCP', { apyBase: 9, apyMean30d: 6, apyReward: 2 }),
    P('x', 'unknown-farm', 'USDC', { apyBase: 90 }),
    P('s', 'maple', 'USDT', { tvlUsd: 1e6 }),
    P('e', 'sky-lending', 'STUSDS', { poolMeta: 'Expert Mode' }),
    P('h', 'euler-v2', 'USDC', { apyBase: 95, apyMean30d: 60 }),
  ];
  const lend = [
    { pool: 'a', ltv: 0.75, apyBaseBorrow: 4, totalSupplyUsd: 9e7, totalBorrowUsd: 5e7, borrowable: true },
    { pool: 'w', ltv: 0.8, apyBaseBorrow: 2, totalSupplyUsd: 9e7, totalBorrowUsd: 1e7, borrowable: true },
  ];
  const v = weigh(pools, lend);
  assert.deepEqual(
    v.place.map((p) => [p.name, p.coin, p.what, p.rate]),
    [
      ['Morpho', 'USDC', 'GTUSDCP', 6],
      ['Aave', 'USDC', '', 3],
    ],
    'the real coin behind a vault, the smaller of two rates, and nothing unknown, small, reserved or absurd'
  );
  assert.equal(v.trips.length, 1);
  const t = v.trips[0];
  assert.deepEqual([t.keep.coin, t.borrow.coin, t.place.name, t.moves], ['ETH', 'USDC', 'Morpho', true]);
  near(t.part, 0.4);
  near(t.plus, 0.4 * 2);
  assert.equal(weigh(pools, [{ ...lend[0], totalBorrowUsd: 8.9e7 }, lend[1]]).trips.length, 0, 'nothing left to borrow');
  assert.equal(weigh(pools, [{ ...lend[0], apyBaseBorrow: 6 }, lend[1]]).trips.length, 0, 'it would cost more than it brings');
  for (const [n, s] of Object.values(PROTOCOLS)) {
    assert.ok(n);
    assert.match(s, /^https:\/\/[\w.-]+$/);
  }
  const bad = await makeLends({
    fetchImpl: async () => {
      throw new Error('silent');
    },
  }).look();
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.place, []);
});
