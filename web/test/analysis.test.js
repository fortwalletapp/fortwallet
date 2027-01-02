'use strict';
// The full look at a token (lib/analysis.js), its words (lib/tokenwords.js) and its picture (lib/card.js), on markets that are played here.   node --test test/analysis.test.js
const test = require('node:test');
const assert = require('node:assert');
const { makeAnalysis, people, weigh, after, verdict } = require('../lib/analysis');
const W = require('../lib/tokenwords');
const Card = require('../lib/card');
const { sums } = require('../lib/tokencheck');
const TOK = `0x${'ab'.repeat(20)}`;
const OURS = '0xA56DE074df6F54BD034c5b908F320fa17F842926';
const NOW = Date.UTC(2026, 11, 29, 12);
const DAY = 86_400_000;
const A = (n) => `0x${n.toString(16).padStart(40, '1')}`;
const near = (a, b, d = 1e-9) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);
const market = (more = {}) => ({
  usd: 0.0123,
  change: { h1: 1, h6: 2, h24: 12 },
  cap: 1_200_000,
  liq: 400_000,
  vol: 640_000,
  buys: 1204,
  sells: 1180,
  pools: 2,
  pair: '0xpair',
  pairs: ['0xpair'],
  dex: 'uniswap',
  labels: [],
  sites: 2,
  ...more,
});
const base = (more = {}) => ({
  found: true,
  address: TOK,
  chainId: 8453,
  network: 'Base',
  explorer: 'https://x',
  symbol: 'MOON',
  name: 'Moon',
  liq: 400_000,
  born: NOW - 60 * DAY,
  level: 'ok',
  notes: [['sim-ok', 'Uni']],
  market: market(),
  ...more,
});

test('the markets of a token, put together', () => {
  const p = (liq, vol, usd, more = {}) => ({
    priceUsd: String(usd),
    liquidity: { usd: liq },
    volume: { h24: vol },
    txns: { h24: { buys: 10, sells: 4 } },
    priceChange: { h24: 5 },
    fdv: 100,
    pairAddress: `p${liq}`,
    dexId: 'uni\u202eswap<',
    labels: ['v3'],
    ...more,
  });
  const s = sums([p(10, 1, 2), p(90, 2, 3, { info: { websites: [{}], socials: [{}, {}] } }), p(undefined, undefined, 1)]);
  assert.deepEqual(
    [s.usd, s.liq, s.vol, s.buys, s.sells, s.pools, s.pair, s.dex, s.sites, s.cap],
    [3, 100, 3, 30, 12, 3, 'p90', 'uniswap', 3, 100]
  );
  assert.equal(sums([]), null);
  assert.equal(sums([{ baseToken: {} }]).usd, null);
});
test('who holds it: the pools, the lockers and the ashes are not wallets', () => {
  const g = {
    holder_count: '2340',
    creator_percent: '0.02',
    owner_percent: '0',
    dex: [{ pair: A(1), pool_manager: A(2) }],
    holders: [
      { address: A(1), percent: '0.40', is_contract: 1 },
      { address: A(2), percent: '0.10' },
      { address: '0x000000000000000000000000000000000000dEaD', percent: '0.05' },
      { address: A(3), percent: '0.08', is_locked: 1 },
      { address: A(9), percent: '0.03' },
      { address: A(4), percent: '0.06' },
      { address: A(5), percent: '0.02' },
      { address: A(6), percent: '0.01', tag: 'Uniswap V3 pool' },
    ],
    lp_holders: [
      { address: A(7), percent: '0.7', is_locked: 1 },
      { address: '0x0000000000000000000000000000000000000000', percent: '0.1' },
      { address: A(8), percent: '0.2' },
    ],
  };
  const p = people(g, { lockers: [A(9)] });
  assert.deepEqual([p.count, p.of, p.creator], [2340, 2, 0.02]);
  near(p.top, 0.08);
  near(p.whale, 0.06);
  near(p.pool, 0.51);
  near(p.burned, 0.05);
  near(p.locked, 0.11);
  near(p.lp, 0.8);
  assert.equal(people(null), null);
  assert.equal(people({ holders: [] }).lp, null);
  near(people({ holders: [{ account: 'So1', percent: '0.5' }] }, { solana: true }).top, 0.5);
});
test('a sale in a small market brings less than its price says', () => {
  near(after(7000, 1000), 777.777, 0.01);
  near(after(1e9, 1000), 1000, 0.01);
  assert.equal(after(0, 1000), 0);
});
test('the mark, and its reasons, the most serious first', () => {
  const clean = weigh(
    base({ taxed: false, minted: false, people: { count: 5000, top: 0.12, of: 9, whale: 0.03, creator: 0, lp: 0.95, locked: 0 } }),
    NOW
  );
  assert.ok(clean.mark > 85 && clean.mark <= 92, String(clean.mark));
  assert.deepEqual(
    clean.notes.map((x) => x[0]),
    ['sim-ok', 'no-tax', 'no-mint', 'lp-shut', 'spread']
  );
  assert.ok(clean.notes.every((x) => x[2] === 'good'));
  const young = weigh(
    base({
      level: 'warn',
      liq: 7000,
      born: NOW - 5 * 3_600_000,
      notes: [['no-sim'], ['thin', 7000], ['young', 5]],
      market: market({ liq: 7000, vol: 13900, cap: 8760, change: { h1: 17, h6: 5, h24: 220 } }),
      people: { count: 64, top: 0.16, of: 8, whale: 0.03, creator: 0, lp: null, locked: 0.029 },
      taxed: false,
      minted: false,
    }),
    NOW
  );
  assert.ok(young.mark >= 20 && young.mark <= 45, String(young.mark));
  assert.deepEqual(
    young.notes.slice(0, 4).map((x) => x[0]),
    ['thin', 'young', 'rose', 'few']
  );
  assert.equal(verdict('warn', young.mark), 'warn');
  const trap = weigh(base({ level: 'trap', notes: [['sim-stuck'], ['sell-tax', 0.99]] }), NOW);
  assert.ok(trap.mark <= 5);
  assert.equal(trap.notes[0][0], 'sim-stuck');
  assert.equal(verdict('trap', 90), 'trap');
  const grip = weigh(
    base({
      people: { count: 500, top: 0.8, of: 9, whale: 0.6, creator: 0.5, lp: 0.1, locked: 0 },
      twin: { address: A(3), net: 'Ethereum', liq: 1e7 },
    }),
    NOW
  );
  assert.ok(grip.mark < 20);
  assert.deepEqual(
    grip.notes.slice(0, 3).map((x) => x[0]),
    ['top', 'creator', 'twin']
  );
  assert.equal(verdict('ok', grip.mark), 'danger');
  const known = weigh(
    base({
      trusted: true,
      world: { rank: 49 },
      liq: 2e7,
      born: NOW - 900 * DAY,
      people: { count: 589062, top: 0.37, of: 9, whale: 0.12, creator: 0, lp: 0, locked: 0 },
    }),
    NOW
  );
  assert.ok(known.mark >= 90 && known.mark <= 95);
  assert.ok(!known.notes.some((x) => x[2] !== 'good'), 'a known coin is not blamed for the wallets of the exchanges');
  for (const lv of ['trap', 'danger', 'warn', 'ok'])
    assert.ok(weigh(base({ level: lv, trusted: true }), NOW).mark <= { trap: 5, danger: 95, warn: 95, ok: 95 }[lv]);
  assert.ok(weigh(base(), NOW).mark < 100, 'nothing is worth 100');
});

const J = (x) => ({ ok: true, text: async () => JSON.stringify(x) });
const coin = (id, symbol, rank, more = {}) => ({
  id,
  symbol,
  name: id[0].toUpperCase() + id.slice(1),
  current_price: 2,
  market_cap: 1e9,
  market_cap_rank: rank,
  total_volume: 1e6,
  ath: 4,
  ath_change_percentage: -50,
  ath_date: '2025-10-06T18:57:42.558Z',
  price_change_percentage_24h: 1,
  price_change_percentage_7d_in_currency: 2,
  circulating_supply: 10,
  total_supply: 20,
  ...more,
});
const pair = (chainId, address, symbol, name, liq, vol, deals = 100) => ({
  chainId,
  baseToken: { address, symbol, name },
  liquidity: { usd: liq },
  volume: { h24: vol },
  txns: { h24: { buys: deals / 2, sells: deals / 2 } },
});
function make({
  search = [],
  coins = [],
  checked = base(),
  goplus = {},
  own = null,
  rug = null,
  down = [],
  candles = 168,
  stock = async () => null,
  vetted = async () => false,
  list = [],
} = {}) {
  const asked = [];
  const f = async (u) => {
    asked.push(u);
    if (down.some((d) => u.includes(d))) throw new Error('down');
    if (u.includes('/coins/list?')) return J(list);
    if (u.includes('/coins/markets?vs_currency=usd&ids=')) return J([coin('smallcoin', 'sml', 700)]);
    if (u.includes('/coins/markets'))
      return J([coin('bitcoin', 'btc', 1), coin('pepe', 'pepe', 49), coin('sui', 'sui', 20), coin('faraway', 'far', 99)]);
    if (u.includes('coingecko') && u.includes('/search?')) return J({ coins });
    if (u.includes('/coins/pepe')) return J({ asset_platform_id: 'base', platforms: { base: TOK } });
    if (u.includes('/coins/smallcoin')) return J({ asset_platform_id: 'ethereum', platforms: { ethereum: A(9) } });
    if (u.includes('/coins/faraway')) return J({ asset_platform_id: 'mars', platforms: { mars: 'x' } });
    if (u.includes('/coins/')) return J({ asset_platform_id: null, platforms: { '': '' } });
    if (u.includes('/search')) return J({ pairs: search });
    if (u.includes('/ohlcv/'))
      return J({ data: { attributes: { ohlcv_list: Array.from({ length: candles }, (x, i) => [1000 - i, 1, 1, 1, 2 + i, 5]) } } });
    if (u.includes('/report/summary')) return rug ? J(rug) : { ok: false, status: 404 };
    throw new Error(u);
  };
  const nets = (id) =>
    ({
      8453: { id: 8453, name: 'Base', key: 'base' },
      1: { id: 1, name: 'Ethereum', key: 'ethereum' },
      501: { id: 501, name: 'Solana', key: 'solana' },
      4663: { id: 4663, name: 'Robinhood Chain', key: 'robinhood' },
    })[id] || null;
  return {
    asked,
    X: makeAnalysis({
      tokens: { check: async (a) => (typeof checked === 'function' ? checked(a) : checked) },
      trap: { goplus: async () => goplus },
      fetchImpl: f,
      now: () => NOW,
      ours: () => own,
      stock,
      vetted,
      nets,
      idOf: { 8453: 'base', 1: 'ethereum', 501: 'solana', 4663: 'robinhood' },
      locked: async () => null,
    }),
  };
}
test('a market that somebody emptied: it is said first, its price is not repeated, and a curve that says nothing of its money is not empty', () => {
  const p = (liquidity) => ({ priceUsd: '0.014', ...(liquidity ? { liquidity } : {}), pairAddress: 'p', dexId: 'pumpswap' });
  assert.equal(sums([p({ usd: 0 })]).dry, true);
  assert.equal(sums([p({ usd: 0 }), p({ usd: 9000 })]).dry, false);
  assert.equal(sums([p(null)]).dry, false);
  const gone = weigh(
    base({
      level: 'danger',
      liq: 0,
      born: NOW - 5 * 3_600_000,
      notes: [['emptied'], ['young', 5]],
      market: market({ liq: 0, dry: true, vol: 13.6e6, cap: 1.4e9, change: { h1: 633248, h6: 1, h24: 3293510 } }),
      people: null,
      taxed: false,
      minted: false,
    }),
    NOW
  );
  assert.ok(gone.mark <= 5, String(gone.mark));
  assert.equal(gone.notes[0][0], 'emptied');
  assert.ok(!gone.notes.some(([k]) => k === 'rose'), 'nothing has risen');
  assert.equal(verdict('danger', gone.mark), 'danger');
});
test('a name: our own token first, then the known coins, then the largest token of that name', async () => {
  const own = { address: OURS, chainId: 4663, symbol: 'FORT' };
  let { X } = make({ own });
  assert.deepEqual(await X.named('$fort'), { address: OURS, sure: true });
  assert.deepEqual(await X.named('PEPE'), { address: TOK, sure: true, coin: 'pepe' });
  assert.deepEqual(await X.named('BTC'), { coin: 'bitcoin', sure: true, own: true });
  assert.deepEqual(await X.named('Bitcoin'), { coin: 'bitcoin', sure: true, own: true });
  assert.deepEqual(await X.named('FAR'), { coin: 'faraway', sure: true, own: false }, 'its contract is where we cannot read it');
  for (const x of ['', '$', 'A', 'this-is-not-one', 'x'.repeat(13), 'a b']) assert.equal(await X.named(x), null, x);
  ({ X } = make({
    search: [
      pair('base', A(1), 'CATE', 'Cate', 5000, 400),
      pair('ethereum', A(2), 'cate', 'Cate', 90_000, 50_000),
      pair('ethereum', A(2), 'cate', 'Cate', 1000, 50),
      pair('base', A(3), 'CATE', 'fake', 9e6, 0),
      pair('base', A(6), 'CATE', 'two false sales', 9e6, 9e9, 4),
      pair('mars', A(4), 'CATE', 'Cate', 1e9, 1e9),
      pair('base', A(5), 'CATES', 'Cates', 1e9, 1e9),
    ],
  }));
  assert.deepEqual(await X.named('CATE'), { address: A(2), others: 1 }, 'the one that people trade, on a network that we have');
  assert.equal(await make({ search: [pair('base', A(1), 'CATE', 'Cate', 100, 1)] }).X.named('CATE'), null, 'no real market: no answer');
  assert.deepEqual(
    await make({
      coins: [
        { id: 'other', symbol: 'SMLX', market_cap_rank: 5 },
        { id: 'copy', symbol: 'SML', market_cap_rank: null },
        { id: 'smallcoin', symbol: '$SML', market_cap_rank: 700 },
      ],
      search: [pair('base', A(3), 'SML', 'fake', 9e6, 9e6)],
    }).X.named('SML'),
    { address: A(9), sure: true, coin: 'smallcoin' },
    'a coin that is ranked, before the noise of the markets'
  );
  assert.deepEqual(
    await make({ down: ['/coins/pepe'], search: [pair('ethereum', A(2), 'PEPE', 'Pepe', 9e6, 9e6)] }).X.named('PEPE'),
    { address: A(2), others: 0, coin: 'pepe' },
    'CoinGecko does not say where: the markets do'
  );
  assert.deepEqual(await make({ down: ['/coins/pepe'] }).X.named('PEPE'), { coin: 'pepe' });
  assert.deepEqual(await make({ stock: async (x) => (x === 'NVDA' ? { address: A(5), name: 'NVIDIA' } : null) }).X.named('NVDA'), {
    address: A(5),
    sure: true,
    stock: true,
  });
});
test('the whole look, and what happens when a source is silent', async () => {
  const g = {
    [TOK]: {
      holder_count: '900',
      holders: [1, 2, 3, 4].map((n) => ({ address: A(n), percent: '0.05' })),
      buy_tax: '0',
      sell_tax: '0',
      owner_address: '0x0000000000000000000000000000000000000000',
      is_mintable: '0',
      is_proxy: '1',
    },
  };
  let m = make({ goplus: g });
  let a = await m.X.analyse(TOK);
  assert.deepEqual([a.word, a.taxed, a.minted, a.people.count, a.chart.length, a.ours], ['ok', false, false, 900, 168, false]);
  assert.ok(a.points.some((x) => x[0] === 'proxy'));
  assert.deepEqual(a.chart[0], [833, 169], 'from the oldest');
  const n = m.asked.length;
  await m.X.analyse(TOK.toUpperCase().replace('0X', '0x'));
  assert.equal(m.asked.length, n, 'kept two minutes');
  m = make({ search: [pair('ethereum', A(7), 'MOON', 'Moon', 9e7, 1e6)], checked: base({ liq: 9000, market: market({ liq: 9000 }) }) });
  a = await m.X.analyse(TOK);
  assert.deepEqual([a.twin.address, a.twin.net], [A(7), 'Ethereum']);
  assert.equal(a.points[0][0], 'twin');
  a = await make({
    search: [pair('ethereum', A(7), 'MOON', 'Moonwell', 9e7, 1e6)].concat(pair('ethereum', A(8), 'MOON', 'Other thing', 9e9, 1e8)),
    checked: base({ name: 'Bakery', liq: 9000 }),
  }).X.analyse(TOK);
  assert.equal(a.twin, null, 'the same letters, another project');
  a = await make({ goplus: {}, down: ['/ohlcv/', '/search', 'gecko'] }).X.analyse(TOK);
  assert.equal(a.found, true);
  assert.deepEqual([a.chart.length, a.people, a.twin, a.taxed], [0, null, null, null]);
  assert.ok(a.mark > 0);
  assert.deepEqual(await make({ checked: { found: false, address: TOK } }).X.analyse(TOK), { found: false, address: TOK });
  await assert.rejects(
    make({
      checked: () => {
        throw new Error('silent');
      },
    }).X.analyse(TOK)
  );
  const sol = 'GLcWAav7RkCSppapEqaAe2r9WReYb4k2ZuuWsS7Xpump';
  a = await make({
    checked: base({ address: sol, chainId: 501, network: 'Solana', level: 'unknown', notes: [] }),
    rug: {
      lpLockedPct: 12,
      risks: [
        { name: 'Creator history of rugged tokens', level: 'danger' },
        { name: 'Mint Authority still enabled', level: 'danger' },
      ],
    },
  }).X.analyse(sol);
  assert.equal(a.word, 'danger');
  assert.deepEqual(
    a.points.slice(0, 2).map((x) => x[0]),
    ['creator-rugs', 'mintable']
  );
  const g2 = { [sol]: { holder_count: '63', holders: [], mintable: { status: '1' }, freezable: { status: '1' }, transfer_fee: {} } };
  a = await make({ checked: base({ address: sol, chainId: 501, network: 'Solana' }), goplus: g2 }).X.analyse(sol);
  assert.deepEqual([a.level, a.minted, a.frozen], ['warn', true, true]);
  assert.ok(W.posts(a).two.join().includes('Its creator can freeze your tokens'));
  // a known coin asked by its address: its large wallets are those of the exchanges
  const heavy = {
    [TOK]: {
      holder_count: '589062',
      holders: [1, 2, 3, 4].map((n) => ({ address: A(n), percent: '0.11' })),
      honeypot_with_same_creator: '1',
      lp_holders: [{ address: A(5), percent: '1' }],
    },
  };
  const large = base({ market: market({ cap: 1.5e9, liq: 2.5e7 }), liq: 2.5e7 });
  const bad = (await make({ goplus: heavy, checked: large }).X.analyse(TOK)).points.filter((x) => x[2] !== 'good').map((x) => x[0]);
  assert.deepEqual(bad, ['creator-rugs', 'top', 'lp-free']);
  for (const more of [
    { vetted: async () => true },
    { list: [{ id: 'pepe', platforms: { base: TOK.toUpperCase().replace('0X', '0x') } }] },
    { list: [{ id: 'pepe', platforms: { base: TOK } }], down: ['/coins/markets'] },
  ]) {
    a = await make({ goplus: heavy, checked: large, ...more }).X.analyse(TOK);
    assert.equal(a.trusted, true);
    assert.ok(a.mark >= 90, String(a.mark));
    assert.ok(a.points.every((x) => x[2] === 'good'));
  }
  a = await make({ goplus: heavy, checked: base({ market: market({ cap: 2e6 }) }), vetted: async () => true }).X.analyse(TOK);
  assert.equal(a.trusted, false, 'a small one gets the ordinary questions');
  assert.deepEqual(await make({ list: [{ id: 'pepe', platforms: { base: A(4), mars: 'x' } }], down: ['/coins/pepe'] }).X.named('PEPE'), {
    address: A(4),
    sure: true,
    coin: 'pepe',
  });
  a = await make({ own: { address: TOK, chainId: 8453, symbol: 'MOON' } }).X.analyse(TOK);
  assert.equal(a.ours, true);
  assert.match(W.posts(a, { now: NOW }).alone, /This is our own token/);
  a = await make({
    checked: base({ level: 'danger', contract: 'ok', notes: [['no-sim'], ['no-market']], market: null, liq: null }),
  }).X.analyse(TOK, 'pepe');
  assert.deepEqual([a.level, a.points[0][0]], ['ok', 'elsewhere'], 'a coin of the large exchanges has buyers');
  assert.equal(
    (await make({ checked: base({ level: 'danger', contract: 'ok', notes: [['no-market']], market: null, liq: null }) }).X.analyse(TOK))
      .points[0][0],
    'no-market'
  );
  const c = await make().X.coin('bitcoin');
  assert.deepEqual([c.symbol, c.rank, c.coin], ['BTC', 1, true]);
  assert.match(W.posts(await make().X.coin('faraway', false)).alone, /cannot read its contract/);
  a = await make({
    checked: base({ chainId: 4663, network: 'Robinhood Chain', born: NOW - 9 * DAY, liq: 5000 }),
    stock: async () => ({ address: TOK, name: 'NVIDIA' }),
  }).X.analyse(TOK);
  assert.deepEqual([a.stock.name, a.mark, a.word, a.points[0][0]], ['NVIDIA', null, 'ok', 'issuer']);
  assert.match(W.title(a), /a stock token$/);
  assert.match(W.posts(a, { now: NOW }).alone, /not the share/);
  assert.ok(!/days old/.test(W.posts(a, { now: NOW }).alone));
  await assert.rejects(make({ down: ['markets'] }).X.coin('bitcoin'));
});
test('one cashtag at most in a post, whatever it says: X refuses a second one', () => {
  const { oneTag } = require('../lib/xpay/api');
  assert.equal(oneTag('$PEPE at $25, $1.2K. Not $WIF, nor $PEPE again'), '$PEPE at $25, $1.2K. Not WIF, nor PEPE again');
  assert.equal(oneTag('only $5'), 'only $5');
  assert.equal(oneTag('$FORT'), '$FORT');
});

test('the words: at most 280 signs as X counts them, no link, no name of anybody, never "safe"', async () => {
  assert.equal(W.weight('abc'), 3);
  assert.equal(W.weight('⚠️'), 2);
  assert.equal(W.weight('加密'), 4);
  assert.equal(W.weight('a…b'), 4);
  for (const [n, s] of [
    [8760, '$8.76K'],
    [1.2e6, '$1.2M'],
    [999_600, '$1M'],
    [970.4e9, '$970B'],
    [0.4, '$1'],
    [640, '$640'],
    [1.57e9, '$1.57B'],
    [21e9, '$21B'],
  ])
    assert.equal(W.money(n), s);
  for (const [n, s] of [
    [0.00000876, '$0.00000876'],
    [0.0123, '$0.0123'],
    [48230, '$48,230'],
    [1, '$1.00'],
    [0.1, '$0.1'],
    [0.9999, '$1'],
    [1.2e-12, '$0.0000000000012'],
    [0, '?'],
  ])
    assert.equal(W.price(n), s);
  for (const [h, s] of [
    [0.2, '1 hour'],
    [14, '14 hours'],
    [72, '3 days'],
    [24 * 200, '7 months'],
    [24 * 1354, '3 years'],
  ])
    assert.equal(W.age(h * 3_600_000), s);
  const notes = [
    ['sim-stuck', null, 'bad'],
    ['sell-tax', 0.123, 'bad'],
    ['top', 0.67, 'bad'],
    ['creator', 0.33, 'bad'],
    ['twin', { address: A(7), net: 'Ethereum' }, 'bad'],
    ['thin', 9000, 'warn'],
    ['young', 14, 'warn'],
    ['lp-free', 0.86, 'warn'],
    ['few', 63, 'warn'],
    ['proxy', null, 'warn'],
    ['no-mint', null, 'good'],
    ['old', 900, 'good'],
    ['locked', { share: 12.34, until: 1_830_000_000 }, 'good'],
  ];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 400; i += 1) {
    const some = notes.filter(() => rnd() < 0.6);
    const a = {
      ...base({
        symbol: ['MOON', 'VERYLONGNAME', 'claim.com', '@boss', 'x'.repeat(40), '狗狗币', 'NIGGA', ''][i % 8],
        network: ['Base', 'Robinhood Chain', 'Arbitrum Nova Test Net'][i % 3],
        born: NOW - rnd() * 900 * DAY,
        market:
          rnd() < 0.8
            ? market({ usd: 10 ** (rnd() * 14 - 11), cap: 10 ** (rnd() * 12), vol: 10 ** (rnd() * 10), liq: 10 ** (rnd() * 9) })
            : null,
      }),
      people: { count: Math.round(10 ** (rnd() * 6)), top: rnd(), of: 9 },
      mark: 1 + Math.round(rnd() * 90),
      word: ['trap', 'danger', 'warn', 'ok'][i % 4],
      points: some,
      ours: i % 5 === 0,
    };
    const p = W.posts(a, { ref: '12345', now: NOW });
    assert.ok(p.two.length <= 2);
    for (const t of [p.alone, ...p.two]) {
      assert.ok(W.weight(t) <= 280, `${W.weight(t)}: ${t}`);
      assert.ok(!/https?:|\w\.(com|app|io|fun)\b|@/.test(t), t);
      assert.ok(!/\bsafe\b|nigg/i.test(t), t);
      assert.ok(/Ref 12345$/.test(t), t);
      assert.ok((t.match(/\$[A-Za-z]/g) || []).length <= 1, `X refuses two cashtags: ${t}`);
    }
    assert.ok(p.two.join('\n').includes('advice') || p.two.length === 1);
    const b = Card.token(W.picture(a, NOW));
    assert.equal(b.readUInt32BE(0), 0x89504e47);
    if (i > 40) break;
  }
  const c = W.posts(
    {
      found: true,
      coin: true,
      symbol: 'BTC',
      name: 'Bitcoin',
      usd: 48230,
      change: { h1: 0, h24: -0.1, d7: 6.6 },
      cap: 971e9,
      rank: 1,
      vol: 21e9,
      ath: 126080,
      fall: -61.7,
      athAt: Date.UTC(2025, 9, 6),
      out: 20_124_390,
      all: 21e6,
    },
    { ref: '54321' }
  );
  assert.equal(c.two.length, 1);
  assert.ok(W.weight(c.alone) <= 280);
  assert.match(c.alone, /Record \$126,080 in Oct 2025: 62% lower now\n20\.1M of 21M coins exist/);
  assert.equal(W.title({ symbol: 'MOON', network: 'Base', mark: 61, word: 'warn', address: TOK }), '$MOON on Base: 61/100, be careful');
  assert.equal(
    W.title({ symbol: '<b>', network: 'Base', mark: 61, word: 'warn', address: TOK }),
    '0xabab…abab on Base: 61/100, be careful'
  );
});
