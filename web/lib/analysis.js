'use strict';
// The full look at a token, for somebody who wonders about it: what @fortwalletapp answers on X (lib/xpay/index.js), and the page /check.
//   market    price, moves, value of all the tokens, money in its markets, purchases and sales, age (DexScreener, GeckoTerminal for the drawing)
//   people    how many hold it, what the ten largest hold, what its creator keeps, who can take the liquidity away (GoPlus, RugCheck on Solana)
//   contract  our purchase and sale in a simulation, the taxes, what its owner can still do (lib/tokencheck.js, lib/trap.js)
//   world     its rank and its record when it is a known coin (CoinGecko); a much larger token with the same name, when there is one
// Then a mark out of 100, whose reasons are all said. It is a list of facts of the moment, never "safe" and never "buy". No AI writes any of it.
const { clean } = require('./tokencheck');
const PLATFORM = require('./cg-platforms.json');
const GECKO = require('./gecko-networks.json');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const low = (a) => String(a || '').toLowerCase();
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const yes = (x) => String(x) === '1';
const BURN = /^0x0{36,40}(0{4}|dead)?$|^0x0*dead$|^0x0{40}$/i;
const ASHES = '1nc1nerator11111111111111111111111111111111';
const POOLS = new Set([
  '0x000000000004444c5dc75cb358380d2e3de08a90',
  '0x498581ff718922c3f8e6a244956af099b2652b2b',
  '0x360e68faccca8ca495c1b759fd9eee466db9fb32',
  '0x9a13f98cb987694c9f086b1f5eb990eea8264ec3',
  '0x67366782805870060151383f4bbff9dab53e5cd6',
  '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df',
  '0x8366a39cc670b4001a1121b8f6a443a643e40951',
  '0x238a358808379702088667322f80ac48bad5e6c4',
  '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'.toLowerCase(),
  'GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL'.toLowerCase(),
  'HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC'.toLowerCase(),
  'WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh'.toLowerCase(),
]); // the vaults where the exchanges keep the tokens of all their pools
const ALIAS = { TON: 'the-open-network', TONCOIN: 'the-open-network', MATIC: 'polygon-ecosystem-token' }; // coins that changed their name
const LOCKERS = new Set(['0xd0f7d8c6e9f6d80c297bebe4f7fd1b9c8125c32f']); // HoodLock. Ours is added by the server

/** the largest holders that the public database names, and what each of them is: a pool, a locker, what was burned, or a wallet */
function holders(g, { pairs = [], lockers = [] } = {}) {
  if (!g || !Array.isArray(g.holders)) return null;
  const pools = new Set(
    [...pairs.map(low), ...POOLS, ...(g.dex || []).flatMap((d) => [low(d && (d.pair || d.id)), low(d && d.pool_manager)])].filter(Boolean)
  );
  const safe = new Set([...LOCKERS, ...lockers.map(low)]);
  const l = g.holders.map((h) => ({
    a: String(h.address || h.account || ''),
    at: low(h.address || h.account),
    share: num(h.percent) || 0,
    tag: String(h.tag || ''),
    contract: yes(h.is_contract),
    locked: yes(h.is_locked),
  }));
  for (const h of l)
    h.kind =
      BURN.test(h.at) || h.at === ASHES.toLowerCase()
        ? 'burned'
        : h.locked || safe.has(h.at)
          ? 'locked'
          : pools.has(h.at) || /pool|pair|\bamm\b|raydium|orca|meteora|uniswap|pancake|liquidity|curve|vault/i.test(h.tag)
            ? 'pool'
            : 'wallet';
  return { list: l, safe };
}
/** who holds it: the largest wallets, without the pools, the lockers and what was burned */
function people(g, { pairs = [], lockers = [], solana = false } = {}) {
  const x = holders(g, { pairs, lockers });
  if (!x) return null;
  const { list: l, safe } = x;
  const w = l.filter((h) => h.kind === 'wallet').sort((a, b) => b.share - a.share);
  const sum = (k) => l.filter((h) => h.kind === k).reduce((n, h) => n + h.share, 0);
  const lp = Array.isArray(g.lp_holders) && g.lp_holders.length ? g.lp_holders : null;
  const lpShut = lp
    ? Math.min(
        1,
        lp
          .filter(
            (h) =>
              yes(h.is_locked) ||
              BURN.test(low(h.address || h.account)) ||
              low(h.address || h.account) === ASHES.toLowerCase() ||
              safe.has(low(h.address || h.account)) ||
              /lock|burn|dead|unicrypt|uncx|team finance/i.test(String(h.tag || ''))
          )
          .reduce((n, h) => n + (num(h.percent) || 0), 0)
      )
    : null;
  return {
    count: num(g.holder_count),
    top: Math.min(
      1,
      w.slice(0, 10).reduce((n, h) => n + h.share, 0)
    ),
    of: Math.min(10, w.length),
    whale: w[0] ? w[0].share : 0,
    pool: sum('pool'),
    burned: sum('burned'),
    locked: sum('locked'),
    creator: solana ? null : num(g.creator_percent),
    owner: solana ? null : num(g.owner_percent),
    lp: lpShut,
  };
}
/** what a sale of `usd` dollars would really bring, in a market that holds `liq` dollars, half of it in dollars */
const after = (liq, usd) => (liq > 0 ? (usd * (liq / 2)) / (liq / 2 + usd) : 0);

/** the facts -> { mark, notes: [[code, value, tone]] }, the most serious first. tone: bad, warn, good */
function weigh(a, now = Date.now()) {
  const n = [];
  let mark = 100;
  const m = a.market || {};
  const p = a.people;
  const own = new Map(a.notes);
  const has = (k) => own.has(k);
  const add = (code, value, tone, less) => {
    n.push([code, value === undefined ? null : value, tone]);
    mark -= less;
  };
  const big = !!(a.world && a.world.rank && a.world.rank <= 1000) || a.trusted;
  // the contract
  for (const [k, less] of [
    ['sim-stuck', 100],
    ['honeypot', 100],
    ['cannot-sell', 100],
    ['cannot-sell-all', 50],
    ['balances', 45],
    ['hook', 40],
    ['hidden-owner', 35],
    ['closed', 30],
  ])
    if (has(k)) add(k, own.get(k), 'bad', less);
  for (const k of ['sell-tax', 'buy-tax'])
    if (has(k)) {
      const v = own.get(k);
      add(k, v, v >= 0.1 ? 'bad' : 'warn', v >= 0.5 ? 90 : v >= 0.1 ? 40 : v >= 0.03 ? 14 : 7);
    }
  for (const [k, less] of [
    ['blacklist', 12],
    ['pausable', 12],
    ['tax-change', 14],
    ['mintable', 14],
  ])
    if (has(k)) add(k, own.get(k), 'warn', less);
  if (a.proxy && !big) add('proxy', null, 'warn', 12);
  if (a.creatorRugs) add('creator-rugs', a.creatorRugs, 'bad', 40);
  if (has('not-open')) n.push(['not-open', own.get('not-open'), 'warn']);
  if (has('small-part')) n.push(['small-part', own.get('small-part'), 'warn']); // a token launched here, in its first minutes
  // the market
  const liq = m.liq || a.liq || 0;
  if (has('emptied')) add('emptied', null, 'bad', 95);
  else if (has('no-market')) add('no-market', null, 'bad', 70);
  else if (liq && !big) {
    if (liq < 1000) add('thin', Math.round(liq), 'bad', 50);
    else if (liq < 10_000) add('thin', Math.round(liq), 'warn', 30);
    else if (liq < 50_000) add('small', Math.round(liq), 'warn', 18);
    else if (liq < 250_000) mark -= 8;
    if (m.cap && liq >= 10_000 && liq / m.cap < 0.01) add('dry', liq / m.cap, 'warn', 12);
  }
  if (has('elsewhere')) n.push(['elsewhere', null, 'warn']);
  if (a.born && !big) {
    const age = now - a.born;
    if (age < DAY) add('young', Math.max(1, Math.round(age / HOUR)), 'warn', age < HOUR ? 28 : 18);
    else if (age < 7 * DAY) add('days', Math.round(age / DAY), 'warn', 12);
    else if (age < 30 * DAY) mark -= 7;
  }
  if (m.change && m.change.h24 !== null && !has('emptied')) {
    if (m.change.h24 <= -50) add('fell', m.change.h24, 'warn', 12);
    else if (m.change.h24 >= 150 && !big) add('rose', m.change.h24, 'warn', 6);
  }
  if (!has('no-market') && m.vol !== undefined && m.vol < 500 && !big) add('quiet', Math.round(m.vol || 0), 'warn', 8);
  // the people
  if (p && !big) {
    if (p.of >= 3 && p.top > 0.5) add('top', p.top, 'bad', 28);
    else if (p.of >= 3 && p.top > 0.3) add('top', p.top, 'warn', 12);
    if (p.whale > 0.2) add('whale', p.whale, 'warn', 10);
    if (p.creator !== null && p.creator > 0.05) add('creator', p.creator, p.creator > 0.2 ? 'bad' : 'warn', p.creator > 0.2 ? 20 : 8);
    if (p.count !== null && p.count < 100) add('few', p.count, 'warn', p.count < 30 ? 14 : 8);
    if (a.pad) n.push(['born-here', a.pad, 'good']);
    else if (p.lp !== null && p.lp < 0.5) add('lp-free', 1 - p.lp, 'warn', 14);
    else if (p.lp === null && !has('no-market') && !a.launch) mark -= 4;
  }
  if (a.twin) add('twin', a.twin, 'bad', 30);
  // the good news, said as what it is: what was seen
  if (has('sim-ok')) n.push(['sim-ok', null, 'good']);
  else if (has('no-sim')) add('no-sim', null, 'warn', 4);
  if (a.taxed === false && !has('sell-tax') && !has('buy-tax')) n.push(['no-tax', null, 'good']);
  if (a.minted === false && !has('mintable')) n.push(['no-mint', null, 'good']);
  if (a.frozen === false) n.push(['no-freeze', null, 'good']);
  if (a.pad && (!p || big)) n.push(['born-here', a.pad, 'good']);
  if (p && !a.pad && p.lp !== null && p.lp >= 0.5) n.push(['lp-shut', p.lp, 'good']);
  if (a.locked && a.locked.share >= 1) n.push(['locked', a.locked, 'good']);
  else if (p && p.locked >= 0.01) n.push(['held', p.locked, 'good']);
  if (p && p.of >= 3 && p.top <= 0.3) n.push(['spread', p.top, 'good']);
  if (a.world && a.world.rank) n.push(['rank', a.world.rank, 'good']);
  if (a.born && now - a.born > 180 * DAY) n.push(['old', Math.floor((now - a.born) / DAY), 'good']);
  if (a.stock) return { mark: null, notes: [['issuer', null, 'warn'], ...n.filter((x) => x[2] === 'good' && x[0] !== 'no-mint')] }; // the token of a share: its company keeps every power, openly. A mark would mean nothing
  const cap = { trap: 5, danger: 35, warn: 74, ok: 92 }[a.level] ?? 50;
  mark = Math.max(1, Math.min(cap, big ? 95 : cap, Math.round(mark)));
  const order = { bad: 0, warn: 1, good: 2 };
  return {
    mark,
    notes: n
      .map((x, i) => [x, i])
      .sort((x, y) => order[x[0][2]] - order[y[0][2]] || x[1] - y[1])
      .map(([x]) => x),
  };
}
/** the word that goes with a mark. A trap is a trap, whatever the rest says */
const verdict = (level, mark) =>
  level === 'trap' ? 'trap' : level === 'danger' || mark < 20 ? 'danger' : level === 'warn' || mark < 75 ? 'warn' : 'ok';

function makeAnalysis({
  tokens,
  trap,
  fetchImpl = fetch,
  now = () => Date.now(),
  ours = () => null,
  stock = async () => null /* a symbol -> { address, name } of a stock token */,
  vetted = async () => false /* is it on the list of checked tokens of the route service? */,
  locked = async () => null,
  born = async () => null /* a token launched here: its liquidity can never be taken out (lib/launch.js) */,
  lockers = () => [],
  nets = () => null,
  idOf = {},
  cg = 'https://api.coingecko.com/api/v3',
  ds = 'https://api.dexscreener.com',
  gt = 'https://api.geckoterminal.com/api/v2',
  rug = 'https://api.rugcheck.xyz/v1',
}) {
  const kept = new Map();
  const jobs = new Map();
  const slugs = new Map(Object.entries(idOf).map(([id, s]) => [s, Number(id)]));
  let market = { at: 0, rows: [] };
  const get = async (url, ms = 7000, most = 3e6) => {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(ms), headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`http ${r.status}`);
    const t = await r.text();
    if (t.length > most) throw new Error('too long');
    return JSON.parse(t);
  };
  /** the 250 largest coins of the world: which one a name means */
  async function largest() {
    if (now() - market.at > 15 * MIN) {
      try {
        const rows = await get(
          `${cg}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&price_change_percentage=1h,24h,7d`,
          9000
        );
        if (Array.isArray(rows) && rows.length) market = { at: now(), rows };
      } catch {
        market.at = now() - 14 * MIN;
      }
    }
    return market.rows;
  }
  const coinRow = (x) => ({
    id: x.id,
    symbol: clean(x.symbol, 12).toUpperCase(),
    name: clean(x.name, 40),
    usd: num(x.current_price),
    change: {
      h1: num(x.price_change_percentage_1h_in_currency),
      h24: num(x.price_change_percentage_24h),
      d7: num(x.price_change_percentage_7d_in_currency),
    },
    cap: num(x.market_cap),
    rank: num(x.market_cap_rank),
    vol: num(x.total_volume),
    ath: num(x.ath),
    fall: num(x.ath_change_percentage),
    athAt: Date.parse(x.ath_date) || null,
    out: num(x.circulating_supply),
    all: num(x.max_supply) || num(x.total_supply),
  });
  // the contracts of all the coins that CoinGecko lists, read once a day in one time: a token asked by its address is known without asking for each one
  let book = { at: 0, byAt: new Map(), byId: new Map() };
  let reading = null;
  async function listed() {
    if (now() - book.at < DAY) return book;
    if (!reading)
      reading = get(`${cg}/coins/list?include_platform=true`, 25_000, 2e7)
        .then((l) => {
          const byAt = new Map();
          const byId = new Map();
          for (const x of Array.isArray(l) ? l : []) {
            const p = Object.entries(x.platforms || {})
              .filter(([n, a]) => a && Object.hasOwn(PLATFORM, n))
              .map(([n, a]) => ({ chainId: PLATFORM[n], address: String(a) }));
            if (p.length) byId.set(x.id, p);
            for (const { chainId, address } of p) byAt.set(`${chainId}:${chainId === 501 ? address : low(address)}`, x.id);
          }
          if (byAt.size) book = { at: now(), byAt, byId };
        })
        .catch(() => {
          book.at = now() - DAY + 10 * MIN;
        })
        .finally(() => {
          reading = null;
        });
    await reading;
    return book;
  }
  const idAt = async (chainId, address) => (await listed()).byAt.get(`${chainId}:${chainId === 501 ? address : low(address)}`) || null;
  const where = new Map();
  /** where a known coin lives: { address, chainId } on one of our networks, { own: true } on its own network, { away: true } on one that we do not have. It fails when nobody answers */
  async function homeOf(id) {
    if (where.has(id)) return where.get(id);
    let d;
    try {
      d = await get(
        `${cg}/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`
      );
    } catch (e) {
      const l = ((await listed()).byId.get(id) || []).filter((x) => nets(x.chainId));
      if (l.length) return l[0];
      throw e;
    }
    const p = d.platforms || {};
    const n = [d.asset_platform_id, ...Object.keys(p)].find((x) => x && p[x] && Object.hasOwn(PLATFORM, x) && nets(PLATFORM[x]));
    const out =
      d.asset_platform_id && n ? { address: String(p[n]), chainId: PLATFORM[n] } : d.asset_platform_id ? { away: true } : { own: true };
    where.set(id, out);
    return out;
  }
  /** a coin that is not among the 250 largest: its line of numbers, when CoinGecko ranks it */
  const small = new Map();
  async function rowOf(id) {
    const x = (await largest()).find((r) => r.id === id);
    if (x) return x;
    const h = small.get(id);
    if (h && now() - h.at < 15 * MIN) return h.v;
    const l = await get(`${cg}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(id)}&price_change_percentage=1h,24h,7d`);
    const v = Array.isArray(l) && l[0] ? l[0] : null;
    if (small.size > 300) small.clear();
    small.set(id, { at: now(), v });
    return v;
  }
  /** "$PEPE" -> what it means: { address }, { coin } or null. Our own token first: copies of it use the same name */
  async function named(ticker) {
    const s = String(ticker || '')
      .replace(/^\$/, '')
      .toUpperCase();
    if (!/^[A-Z0-9]{2,12}$/.test(s)) return null;
    const own = ours();
    if (own && String(own.symbol).toUpperCase() === s) return { address: own.address, sure: true };
    const l0 = await largest();
    const row =
      (ALIAS[s] && l0.find((x) => x.id === ALIAS[s])) ||
      l0.find((x) => String(x.symbol).toUpperCase() === s) ||
      l0.find(
        (x) =>
          String(x.name)
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '') === s
      );
    let id = row ? row.id : null;
    if (!id) {
      const st = await stock(s).catch(() => null);
      if (st) return { address: st.address, sure: true, stock: true };
      const j = await get(`${cg}/search?query=${encodeURIComponent(s)}`).catch(() => null);
      const l = ((j && j.coins) || [])
        .filter((x) => String(x.symbol).replace(/^\$/, '').toUpperCase() === s && x.market_cap_rank > 0)
        .sort((x, y) => x.market_cap_rank - y.market_cap_rank);
      if (l.length) id = l[0].id;
    }
    if (id) {
      const h = await homeOf(id).catch(() => null);
      if (h) return h.address ? { address: h.address, sure: true, coin: id } : { coin: id, sure: true, own: !!h.own };
    } // no answer about its contract: the markets say it
    const j = await get(`${ds}/latest/dex/search?q=${encodeURIComponent(s)}`);
    const best = new Map();
    for (const p of (j && j.pairs) || []) {
      if (!p.baseToken || String(p.baseToken.symbol).toUpperCase() !== s || !slugs.has(p.chainId) || !nets(slugs.get(p.chainId))) continue;
      const k = `${p.chainId}:${p.baseToken.address}`;
      const h = best.get(k) || { address: String(p.baseToken.address), liq: 0, vol: 0, deals: 0 };
      h.liq += num((p.liquidity || {}).usd) || 0;
      h.vol += num((p.volume || {}).h24) || 0;
      const t = (p.txns || {}).h24 || {};
      h.deals += (num(t.buys) || 0) + (num(t.sells) || 0);
      best.set(k, h);
    }
    const worth = (x) => Math.sqrt(Math.min(x.liq, 2e6) * x.deals);
    const l = [...best.values()].filter((x) => x.liq >= 2000 && x.vol >= 200 && x.deals >= 10).sort((a, b) => worth(b) - worth(a)); // the number of deals counts more than their amount: two false sales make a million
    return l.length ? { address: l[0].address, others: l.length - 1, ...(id ? { coin: id } : {}) } : id ? { coin: id } : null;
  }
  /** its price over the last days, from the oldest: at most 168 points. [] when nobody drew it */
  async function drawing(chainId, pair, born) {
    const net = GECKO[chainId];
    if (!net || !pair) return [];
    const url = (k, more) => `${gt}/networks/${net}/pools/${pair}/ohlcv/${k}?currency=usd&${more}`;
    const read = (j) =>
      (((j.data || {}).attributes || {}).ohlcv_list || [])
        .map((x) => [Number(x[0]), Number(x[4])])
        .filter((x) => x[1] > 0)
        .reverse();
    let l = born && now() - born < 20 * HOUR ? [] : read(await get(url('hour', 'limit=168')));
    if (l.length < 12) l = read(await get(url('minute', 'aggregate=15&limit=96')));
    return l;
  }
  /** a much larger token with the same name, that this one could be copying */
  async function twinOf(a) {
    const s = low(a.symbol);
    if (!/^[a-z0-9]{2,12}$/.test(s) || !a.name) return null;
    const same = (x) => low(x).replace(/[^a-z0-9]/g, '');
    const me = same(a.name);
    const j = await get(`${ds}/latest/dex/search?q=${encodeURIComponent(a.symbol)}`);
    let best = null;
    for (const p of (j && j.pairs) || []) {
      if (!p.baseToken || low(p.baseToken.symbol) !== s || low(p.baseToken.address) === low(a.address)) continue;
      const you = same(p.baseToken.name);
      if (!you || !(you === me || (you.length > 3 && me.length > 3 && (you.includes(me) || me.includes(you))))) continue;
      const liq = num((p.liquidity || {}).usd) || 0;
      const vol = num((p.volume || {}).h24) || 0;
      if (liq > 250_000 && vol > 10_000 && liq > 20 * (a.liq || 0) && (!best || liq > best.liq))
        best = { address: String(p.baseToken.address), liq, net: clean((nets(slugs.get(p.chainId)) || {}).name || p.chainId, 24) };
    }
    return best;
  }

  async function look(address, asked) {
    const base = await tokens.check(address);
    if (!base.found) return base;
    const known =
      asked ||
      ((base.market && (base.market.cap || 0) >= 1e6) || (base.liq || 0) >= 200_000
        ? await Promise.race([
            idAt(base.chainId, base.address).catch(() => null),
            new Promise((ok) => {
              setTimeout(() => ok(null), 9000).unref();
            }),
          ])
        : null);
    const c = nets(base.chainId);
    const sol = base.chainId === 501;
    const mine = ours();
    const isOurs = !!mine && mine.chainId === base.chainId && low(mine.address) === low(base.address);
    const m = base.market || null;
    const quiet = (p, d = null) => Promise.resolve(p).catch(() => d);
    const [gAll, chart, rc, lk, twin, big, share, listed2] = await Promise.all([
      quiet(trap.goplus(base.chainId, [base.address]), {}),
      m ? quiet(drawing(base.chainId, m.pair, base.born), []) : [],
      sol ? quiet(get(`${rug}/tokens/${base.address}/report/summary`)) : null,
      quiet(locked(base.chainId, base.address)),
      isOurs || known ? null : quiet(twinOf(base)),
      known ? quiet(rowOf(known)) : null,
      base.chainId === 4663 ? quiet(stock(base.address)) : null,
      isOurs ? false : quiet(vetted(base.chainId, base.address), false),
    ]);
    const g = gAll[base.address] || gAll[low(base.address)] || null;
    const p = people(g, { pairs: m ? m.pairs : [], lockers: lockers(base.chainId), solana: sol });
    if (p && sol && rc && num(rc.lpLockedPct) !== null) p.lp = Math.min(1, num(rc.lpLockedPct) / 100);
    const on = (k) => !!(g && g[k] && yes(g[k].status));
    const risks = rc && Array.isArray(rc.risks) ? rc.risks.map((r) => String(r.name)) : [];
    const free =
      g &&
      !sol &&
      (/^0x0*(dead)?$/i.test(g.owner_address || '') || g.owner_address === '') &&
      !yes(g.hidden_owner) &&
      !yes(g.can_take_back_ownership);
    let notes = [...base.notes];
    let { level } = base;
    if (big && num(big.total_volume) > 10_000 && notes.some(([k]) => k === 'no-market')) {
      notes = notes.map((x) => (x[0] === 'no-market' ? ['elsewhere'] : x));
      level = base.contract || level;
    } // it trades on the large exchanges, where we do not look
    const pad = await quiet(born(base.chainId, base.address));
    if (pad && pad.now && notes.some(([k]) => k === 'no-market')) {
      notes = notes.filter(([k]) => k !== 'no-market');
      base.liq = pad.now.liq;
      base.born = pad.made;
      if (level === 'danger' || level === 'unknown') level = 'warn';
    } // its market is a few minutes old: the lists do not have it yet, and we read it ourselves
    if (pad && notes.some(([k]) => k === 'closed')) {
      notes = notes.filter(([k]) => k !== 'closed');
      if (level === 'danger' && !notes.some(([k]) => ['sim-stuck', 'honeypot', 'cannot-sell', 'balances', 'hidden-owner'].includes(k)))
        level = 'warn';
    } // its code is known: our contract makes only one kind of token
    if (sol && on('mintable') && !big) {
      notes.push(['mintable']);
      if (level === 'ok') level = 'warn';
    }
    if (sol && on('freezable') && !big) {
      notes.push(['blacklist']);
      if (level === 'ok') level = 'warn';
    }
    if (level === 'unknown' && rc && Array.isArray(rc.risks)) {
      level = rc.risks.some((r) => r.level === 'danger') || rc.rugged ? 'danger' : 'warn';
      if (risks.some((r) => /mint authority/i.test(r))) notes.push(['mintable']);
      if (risks.some((r) => /freeze authority/i.test(r))) notes.push(['blacklist']);
      if (!notes.some(([k]) => k === 'no-sim')) notes.push(['no-sim']);
    } // RugCheck knows it before GoPlus does
    const taxed = !g
      ? null
      : sol
        ? !!(g.transfer_fee && g.transfer_fee.current_fee_rate && num(g.transfer_fee.current_fee_rate.fee_rate) > 0)
        : g.buy_tax === '' && g.sell_tax === ''
          ? null
          : (num(g.buy_tax) || 0) + (num(g.sell_tax) || 0) > 0.01;
    // a coin that the world knows: ranked, or on a list of checked tokens, large and held by many. The wallets of the exchanges are not a danger there
    const trusted =
      !!share ||
      (big
        ? num(big.market_cap_rank) > 0 && big.market_cap_rank <= 1000
        : (!!known || !!listed2) && !!m && (m.cap || 0) >= 1e7 && !!p && (p.count || 0) >= 3000);
    const a = {
      ...base,
      level,
      notes,
      key: c.key || '',
      ours: isOurs,
      trusted,
      stock: share ? { name: clean(share.name, 40) } : null,
      people: p,
      taxed,
      minted: !g ? null : sol ? on('mintable') : free ? false : g.is_mintable === undefined ? null : yes(g.is_mintable),
      frozen: sol && g ? on('freezable') : null,
      proxy: !!g && !sol && yes(g.is_proxy),
      creatorRugs:
        known || trusted
          ? null
          : risks.some((r) => /creator history of rugged/i.test(r))
            ? 'RugCheck'
            : !!g && !sol && Number(g.honeypot_with_same_creator) > 0
              ? 'GoPlus'
              : null,
      locked: lk,
      pad,
      twin: trusted ? null : twin,
      world: big ? coinRow(big) : null,
      chart,
    };
    const w = weigh(a, now());
    return { ...a, mark: w.mark, points: w.notes, word: share ? 'ok' : verdict(level, w.mark), at: now() };
  }
  /** everything about a token, kept two minutes. known: the number of the coin at CoinGecko, when a name led here */
  async function analyse(address, known = null) {
    const k = address.startsWith('0x') ? low(address) : address;
    const h = kept.get(k);
    if (h && now() - h.at < 2 * MIN) return h.v;
    if (jobs.has(k)) return jobs.get(k);
    const p = look(k, known)
      .then((v) => {
        if (kept.size > 500) kept.clear();
        if (v.found && v.level !== 'unknown') kept.set(k, { at: now(), v });
        return v;
      })
      .finally(() => jobs.delete(k));
    jobs.set(k, p);
    return p;
  }
  /** a coin that is not a token of ours: its numbers in the world, and no mark, because there is no contract to look at */
  async function coin(id, own = true) {
    const x = await rowOf(id);
    return x ? { found: true, coin: true, own, ...coinRow(x), at: now() } : null;
  }
  return { analyse, named, coin, largest, own: () => ours() };
}
module.exports = { makeAnalysis, people, holders, weigh, after, verdict, BURN, LOCKERS };
