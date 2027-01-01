'use strict';
// Borrow where it is cheap, place where it pays more, or only place (lib/opps.js). The rates come from DefiLlama (yields.llama.fi, free, no key): what each protocol pays and asks today, and
// its average over thirty days. What is borrowed and what is placed are the same dollars, so that no price decides between the two; only protocols that hold a lot of money and have for a long time.
//   - The smaller of the two rates is kept, the one of today and the one of the month: a rate that jumped this morning is not a promise.
//   - What is borrowed stays far below the limit: 70% of what the protocol allows against dollars, half of it against a coin that can fall.
//   - The fees of the network are taken away, for the whole trip, there and back. With a small amount on Ethereum they eat everything, and the page shows it.
const HOUR = 3_600_000;
const num = (x) => {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
};
/** the protocols that are listed, with their own site */
const PROTOCOLS = {
  'aave-v3': ['Aave', 'https://app.aave.com'],
  'compound-v3': ['Compound', 'https://app.compound.finance'],
  'morpho-blue': ['Morpho', 'https://app.morpho.org'],
  morpho: ['Morpho', 'https://app.morpho.org'],
  sparklend: ['Spark', 'https://app.spark.fi'],
  'spark-savings': ['Spark', 'https://app.spark.fi'],
  'venus-core-pool': ['Venus', 'https://app.venus.io'],
  'fluid-lending': ['Fluid', 'https://fluid.io'],
  'euler-v2': ['Euler', 'https://app.euler.finance'],
  'kamino-lend': ['Kamino', 'https://app.kamino.finance'],
  'jupiter-lend': ['Jupiter', 'https://jup.ag'],
  'moonwell-lending': ['Moonwell', 'https://moonwell.fi'],
  'justlend-v1': ['JustLend', 'https://justlend.org'],
  justlend: ['JustLend', 'https://justlend.org'],
  'benqi-lending': ['BENQI', 'https://app.benqi.fi'],
  'sky-lending': ['Sky', 'https://app.sky.money'],
  'ethena-usde': ['Ethena', 'https://app.ethena.fi'],
  maple: ['Maple', 'https://app.maple.finance'],
  'seamless-protocol': ['Seamless', 'https://app.seamlessprotocol.com'],
};
/** one transaction, in dollars, on a usual day: enough to say that a trip costs more than it brings */
const GAS = {
  Ethereum: 0.8,
  Base: 0.02,
  Arbitrum: 0.03,
  BSC: 0.04,
  Polygon: 0.01,
  'OP Mainnet': 0.02,
  Optimism: 0.02,
  Avalanche: 0.05,
  Solana: 0.01,
  Tron: 1.5,
  'Robinhood Chain': 0.02,
  Sonic: 0.02,
  Gnosis: 0.01,
  Linea: 0.05,
  Unichain: 0.02,
};
const CUSHION = 0.7;
const ROOM = 5e6;
const BIG = 2e7;
const TOP = 20;
/* a rate above 20% a year on dollars: a reward that will stop, or a danger */ const chainName = (c) =>
  ({ BSC: 'BNB Chain', 'OP Mainnet': 'OP Mainnet', Optimism: 'OP Mainnet' })[c] || c;
/** the smaller of today and of the month: base rate and rewards apart */
const calm = (x) => {
  const today = num(x.apyBase);
  const month = num(x.apyMean30d);
  return month > 0 ? Math.min(Math.max(today, 0), month) : 0;
};
const dollarName = (s) =>
  String(s || '')
    .toUpperCase()
    .replace(/₮/g, 'T')
    .replace(/USD₮0|USDT0/g, 'USDT')
    .replace(/[^A-Z0-9+-]/g, '')
    .slice(0, 16);

/** coins that move, and that people often keep: left as a guarantee, they stay theirs, but a fall can have them sold */
const KEPT = {
  WETH: 'ETH',
  ETH: 'ETH',
  WSTETH: 'wstETH',
  WEETH: 'weETH',
  CBETH: 'cbETH',
  WBTC: 'WBTC',
  CBBTC: 'cbBTC',
  BTCB: 'BTCB',
  SOL: 'SOL',
  WBNB: 'BNB',
  BNB: 'BNB',
};
const LOOSE = 0.5;
const REAL = ['USDC', 'USDT', 'DAI', 'USDS', 'GHO', 'USDG', 'PYUSD', 'USDE', 'RLUSD', 'USD1', 'FDUSD', 'USDBC'];
/** pools, borrow: the two lists of DefiLlama -> { place: [...], trips: [...] } */
function weigh(pools, borrow) {
  const by = new Map(borrow.map((x) => [x.pool, x]));
  const known = pools.filter((p) => PROTOCOLS[p.project] && GAS[p.chain] !== undefined && p.exposure === 'single' && !p.outlier);
  const under = (p) =>
    Array.isArray(p.underlyingTokens) && p.underlyingTokens.length === 1 ? `${p.chain}|${String(p.underlyingTokens[0]).toLowerCase()}` : '';
  const nameOf = new Map();
  for (const p of known) {
    const n = dollarName(p.symbol);
    if (REAL.includes(n) && under(p)) nameOf.set(under(p), n);
  } // the real coin behind the name of a vault
  const good = known.filter((p) => p.stablecoin === true && p.ilRisk === 'no');
  const view = (p) => {
    const real = nameOf.get(under(p));
    const own = dollarName(p.symbol);
    return {
      id: p.pool,
      name: PROTOCOLS[p.project][0],
      site: PROTOCOLS[p.project][1],
      chain: chainName(p.chain),
      coin: real || own,
      what: [real && real !== own ? own : '', p.poolMeta ? String(p.poolMeta).replace(/[^\w .\/()-]/g, '') : '']
        .filter(Boolean)
        .join(' · ')
        .slice(0, 40),
      gas: GAS[p.chain],
      raw: p.chain,
    };
  };
  const place = good
    .map((p) => ({
      ...view(p),
      rate: calm(p),
      today: num(p.apyBase),
      month: num(p.apyMean30d),
      extra: num(p.apyReward),
      size: Math.round(num(p.tvlUsd)),
    }))
    .filter(
      (p) =>
        p.size >= BIG &&
        p.rate > 0.5 &&
        p.rate <= TOP &&
        p.today <= TOP * 1.5 &&
        !/expert|institution|permission|horizon|private/i.test(p.what)
    )
    .sort((a, b) => b.rate - a.rate);
  const best = new Map();
  for (const p of place) {
    const k = `${p.raw}|${p.coin}`;
    best.set(k, [...(best.get(k) || []), p]);
  }
  const trips = [];
  // what can be left as a guarantee, and what can be borrowed against it: in protocols where all the guarantees are in one place
  for (const p of known) {
    const g = by.get(p.pool);
    if (!g || !(num(g.ltv) > 0.3) || ['morpho-blue', 'morpho', 'jupiter-lend', 'fluid-lending'].includes(p.project) || num(p.tvlUsd) < ROOM)
      continue;
    const coin = KEPT[dollarName(p.symbol)];
    const dollar = p.stablecoin === true;
    if (!coin && !dollar) continue;
    const earns = Math.min(calm(p), TOP);
    const k = num(g.ltv) * (dollar ? CUSHION : LOOSE);
    for (const q of good) {
      if (q.project !== p.project || q.chain !== p.chain || (q.poolMeta || '') !== (p.poolMeta || '') || q.pool === p.pool) continue;
      const d = by.get(q.pool);
      if (!d || d.borrowable === false) continue;
      const debt = view(q);
      const rate = num(d.apyBaseBorrow);
      const room = num(d.totalSupplyUsd) - num(d.totalBorrowUsd);
      if (!REAL.includes(debt.coin) || !(rate > 0.3) || room < ROOM) continue;
      const t = (best.get(`${p.chain}|${debt.coin}`) || []).find((x) => x.id !== p.pool && x.id !== q.pool);
      if (!t || t.rate <= rate + 0.3) continue;
      trips.push({
        chain: chainName(p.chain),
        gas: GAS[p.chain],
        moves: !dollar,
        keep: { ...view(p), coin: coin || view(p).coin, rate: earns },
        borrow: { coin: debt.coin, rate, room: Math.round(room) },
        place: t,
        part: k,
        limit: num(g.ltv),
        rate: earns + k * (t.rate - rate),
        plus: k * (t.rate - rate),
        steps: 4,
      });
    }
  }
  trips.sort((a, b) => b.plus - a.plus);
  const seen = new Set();
  const few = trips.filter((t) => {
    const key = `${t.keep.name}|${t.chain}|${/ETH/.test(t.keep.coin) ? 'ETH' : /BTC/.test(t.keep.coin) ? 'BTC' : t.moves ? t.keep.coin : 'dollar'}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const count = new Map();
  const spread = place.filter((p) => {
    const key = `${p.name}|${p.chain}`;
    const n = count.get(key) || 0;
    count.set(key, n + 1);
    return n < 2;
  });
  return { place: spread.slice(0, 24), trips: few.slice(0, 16) };
}
function makeLends({ fetchImpl = fetch, now = () => Date.now(), base = 'https://yields.llama.fi' } = {}) {
  let last = { at: 0, place: [], trips: [], ok: null };
  let job = null;
  const get = async (p) => {
    const r = await fetchImpl(`${base}${p}`, {
      signal: AbortSignal.timeout(40_000),
      headers: { Accept: 'application/json', 'User-Agent': 'fortwallet' },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };
  async function look() {
    try {
      const [p, b] = await Promise.all([get('/pools'), get('/lendBorrow')]);
      const v = weigh(p.data, b);
      last = { at: now(), ok: true, ...v };
    } catch (e) {
      last = { ...last, ok: false, why: e.message, tried: now() };
    }
    return last;
  }
  function view() {
    const age = now() - Math.max(last.at, last.tried ? last.tried - HOUR / 2 + 60_000 : 0);
    if (age > HOUR / 2 && !job)
      job = look().finally(() => {
        job = null;
      });
    return last.at ? Promise.resolve(last) : job || Promise.resolve(last);
  }
  return { view, look };
}
module.exports = { makeLends, weigh, PROTOCOLS, GAS, dollarName };
