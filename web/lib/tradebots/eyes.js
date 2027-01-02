'use strict';
// What the token bots see: the tokens that are traded now on their four networks, one line each, read again and again.
//   - GMGN first, with the key of the owner of the site (for reading only, at the pace of its plan): a hundred tokens in one answer, with who holds them, who made them, and who bought in their first second.
//   - Without a key, or when it is silent: GeckoTerminal for what is new and what moves, DexScreener for the numbers. They do not know the holders: a line says what it does not know (null), never a guess.
//   - The large and old tokens come from CoinGecko, four times an hour: for the careful bots.
// Nothing here decides, and nobody outside learns what the bots look at.
const { NETS, nice } = require('../market/feeds');
const L = require('../../public/js/tradebotlib');
const PLATFORM = require('../cg-platforms.json');
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const low = (a) => String(a || '').toLowerCase();
const norm = (c, a) => (c === 501 ? String(a) : low(a));
const keyOf = (c, a) => `${c}|${norm(c, a)}`;
const part = (x) => {
  const v = num(x);
  return v === null ? null : Math.round(v * 1e4) / 100;
};
/* 0.123 -> 12.3 % */ const yes = (x) => x === true || Number(x) === 1;
/** what is not a token that people play with: a dollar, a coin in its wrapping, the share of a company */ const DULL =
  /\b(wrapped|staked|staking|bridged|restaked|liquid|tether|usd|eur|dollar|euro|stock|etf|treasury|gold)\b|xstock|tokenized|robinhood token|\(robinhood\)|^w?(eth|btc|sol|bnb|avax|pol|matic)$|^(st|cb|r|we|ws|ez|m|j|b|jito|js)(eth|btc|sol)$|btc$/i;
const toy = (r) => !!r.known || (nice({ s: r.s || '', n: r.n || '' }) && !DULL.test(r.s || '') && !DULL.test(r.n || ''));
/** the order in which the networks are read: Solana one time out of two. Most tokens are born there, and are judged in their first minutes */ const order =
  (l) => (l.length > 1 && l.includes(501) ? l.filter((c) => c !== 501).flatMap((c) => [501, c]) : l);

function makeEyes({
  feeds,
  now = () => Date.now(),
  fetchImpl = fetch,
  cg = 'https://api.coingecko.com/api/v3',
  nets = L.NETS,
  log = () => {},
}) {
  const rows = new Map();
  const turn = new Map();
  const state = { from: null, at: 0, seen: 0 };
  const mine = () => nets.filter((c) => feeds.usable(c));
  const put = (c, a, x) => {
    const k = keyOf(c, a);
    const was = rows.get(k);
    if (!was) state.seen += 1;
    const r = was || { c, a: norm(c, a), first: now() };
    for (const [f, v] of Object.entries(x)) if (v !== null && v !== undefined && v !== '') r[f] = v;
    r.at = now();
    rows.set(k, r);
    return r;
  };

  // ---------------- GMGN: a hundred lines at once ----------------
  const SPAN = { '1m': 'm1', '5m': 'm5', '1h': 'h1', '6h': 'h6', '24h': 'h24' };
  function fromRank(c, x, span) {
    const t = SPAN[span];
    const ch = { m1: num(x.price_change_percent1m), m5: num(x.price_change_percent5m), h1: num(x.price_change_percent1h) };
    const born = (num(x.creation_timestamp) || num(x.open_timestamp) || 0) * SEC || null;
    const bt = num(x.buy_tax);
    const st = num(x.sell_tax);
    const lock = num(x.lock_percent);
    const pad = String(x.launchpad_platform || x.launchpad || '');
    const r = put(c, String(x.address), {
      s: feedsClean(x.symbol, 16),
      n: feedsClean(x.name, 40),
      usd: num(x.price),
      cap: num(x.market_cap),
      liq: num(x.liquidity),
      born,
      hold: num(x.holder_count),
      top10: part(x.top_10_holder_rate),
      dev: part(x.dev_team_hold_rate),
      bundle: part(x.bundler_rate),
      inside: part(x.rat_trader_amount_rate),
      snipe: num(x.sniper_count),
      rug: num(x.rug_ratio),
      smart: num(x.smart_degen_count),
      kol: num(x.renowned_count),
      bot: part(x.bot_degen_rate),
      tax: bt === null && st === null ? (c === 501 ? 0 : null) : Math.max(bt || 0, st || 0) * 100,
      ath: num(x.history_highest_market_cap),
      pad,
      maker: x.creator ? String(x.creator) : null,
      out: yes(x.creator_close) || x.creator_token_status === 'creator_close' ? 1 : x.creator_token_status ? 0 : null,
      full: now(),
    });
    r.ch = { ...(r.ch || {}), ...Object.fromEntries(Object.entries(ch).filter(([, v]) => v !== null)) };
    if (t && t !== 'm1') {
      r.vol = { ...(r.vol || {}), [t]: num(x.volume) || 0 };
      r.tx = { ...(r.tx || {}), [t]: [num(x.buys) || 0, num(x.sells) || 0] };
    }
    r.links = [x.twitter_username, x.website, x.telegram].filter(Boolean).length;
    r.trap = yes(x.is_honeypot) ? true : r.trap === true ? true : null;
    r.wash = yes(x.is_wash_trading);
    if (
      c === 501 &&
      ((x.renounced_mint !== undefined && !yes(x.renounced_mint)) ||
        (x.renounced_freeze_account !== undefined && !yes(x.renounced_freeze_account)))
    )
      r.trap = true;
    r.locked =
      pad && !/^pool_/i.test(pad)
        ? true /* born on a launchpad: its liquidity belongs to nobody */
        : /burn/i.test(String(x.burn_status || '')) && !/none|unburn/i.test(String(x.burn_status))
          ? true
          : lock !== null && lock > 0
            ? lock >= 0.5
            : x.burn_status
              ? false
              : (r.locked ?? null);
    return r;
  }
  const feedsClean = (s, n) =>
    String(s || '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff<>]/g, '')
      .trim()
      .slice(0, n);
  const ROUND = [
    ['5m', 'volume'],
    ['1h', 'default'],
    ['5m', 'smart_degen_count'],
    ['1h', 'volume'],
    ['24h', 'volume'],
  ];
  /** the newborns, which the small bots live on: those of the last half hour that people trade already, the newest first. One question out of two on Solana, one out of six elsewhere */ const NEW =
    ['5m', 'creation_timestamp', { max_created: '30m' }];
  const what = (c, i) =>
    c === 501 ? (i % 2 ? ROUND[((i - 1) / 2) % ROUND.length] : NEW) : i % 6 === 5 ? NEW : ROUND[(i - Math.floor(i / 6)) % ROUND.length];
  async function gmgn(c) {
    const i = turn.get(c) || 0;
    turn.set(c, i + 1);
    const [span, by, more = {}] = what(c, i);
    const d = await feeds.gmgn(
      '/v1/market/rank',
      { chain: NETS[c].gm, interval: span, orderby: by, direction: 'desc', limit: 100, ...more },
      { cost: 3, calm: true }
    );
    const l = (d && d.data ? d.data.rank : d && d.rank) || [];
    return l.filter((x) => x && x.address).map((x) => fromRank(c, x, span));
  }

  // ---------------- without it ----------------
  const PATHS = [
    'trending_pools?duration=5m',
    'new_pools?',
    'trending_pools?duration=1h',
    'pools?sort=h24_tx_count_desc',
    'trending_pools?duration=24h',
  ];
  async function gecko(c) {
    const i = turn.get(`g${c}`) || 0;
    turn.set(`g${c}`, i + 1);
    const j = await feeds.gecko(`/networks/${NETS[c].gt}/${PATHS[i % PATHS.length]}&include=base_token`.replace('?&', '?'), 20 * SEC, true);
    const tok = new Map(((j && j.included) || []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes || {}]));
    const out = [];
    for (const p of (j && j.data) || []) {
      const x = p.attributes || {};
      const t = tok.get((((p.relationships || {}).base_token || {}).data || {}).id);
      if (!t || !t.address) continue;
      const v = x.volume_usd || {};
      const q = x.transactions || {};
      const g = x.price_change_percentage || {};
      const r = put(c, String(t.address), {
        s: feedsClean(t.symbol, 16),
        n: feedsClean(t.name, 40),
        usd: num(x.base_token_price_usd),
        cap: num(x.market_cap_usd) || num(x.fdv_usd),
        liq: num(x.reserve_in_usd),
        born: Date.parse(x.pool_created_at) || null,
      });
      r.ch = { ...(r.ch || {}), m5: num(g.m5), h1: num(g.h1), h6: num(g.h6), h24: num(g.h24) };
      r.vol = { ...(r.vol || {}), m5: num(v.m5) || 0, h1: num(v.h1) || 0, h6: num(v.h6) || 0, h24: num(v.h24) || 0 };
      r.tx = {
        ...(r.tx || {}),
        ...Object.fromEntries(['m5', 'h1', 'h24'].map((k) => [k, [num((q[k] || {}).buys) || 0, num((q[k] || {}).sells) || 0]])),
      };
      r.who = (q.h1 || {}).buyers ?? null;
      if (!out.includes(r)) out.push(r);
    }
    return out;
  }
  /** the numbers of DexScreener over a line: every window at once, and the links */
  function fresh(r, h) {
    r.usd = h.usd || r.usd;
    r.cap = h.cap || r.cap;
    r.liq = h.deep || h.liq || r.liq;
    r.s = h.symbol || r.s;
    r.n = h.name || r.n;
    r.born = r.born || h.born;
    r.ch = { ...(r.ch || {}), ...Object.fromEntries(Object.entries(h.change || {}).filter(([, v]) => v !== null)) };
    r.vol = { ...(r.vol || {}), ...h.vol };
    r.tx = { ...(r.tx || {}), ...h.tx };
    if (r.links === undefined || r.links === null || !r.full) r.links = (h.links || []).length;
    r.pool = h.pool;
    r.near = now();
    return r;
  }
  async function look(c, list) {
    const hs = await feeds.heads(
      c,
      list.map((r) => r.a)
    );
    for (const r of list) {
      const h = hs.get(r.a);
      if (h) fresh(r, h);
    }
    return list;
  }

  // ---------------- the large ones ----------------
  let big = { at: 0, rows: [] };
  let names = { at: 0, by: new Map() };
  const get = async (u, ms = 12_000) => {
    const r = await fetchImpl(u, { signal: AbortSignal.timeout(ms), headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`http ${r.status}`);
    return r.json();
  };
  async function large() {
    if (now() - big.at < 15 * MIN) return big.rows;
    if (now() - names.at > DAY) {
      const l = await get(`${cg}/coins/list?include_platform=true`, 30_000);
      names = {
        at: now(),
        by: new Map(
          (Array.isArray(l) ? l : [])
            .map((x) => [
              x.id,
              Object.entries(x.platforms || {})
                .filter(([p, a]) => a && Object.hasOwn(PLATFORM, p) && nets.includes(PLATFORM[p]))
                .map(([p, a]) => ({ c: PLATFORM[p], a: String(a) })),
            ])
            .filter(([, p]) => p.length)
        ),
      };
    }
    const l = await get(
      `${cg}/coins/markets?vs_currency=usd&category=meme-token&order=market_cap_desc&per_page=250&page=1&price_change_percentage=1h,24h,7d`
    );
    const out = [];
    for (const x of Array.isArray(l) ? l : [])
      for (const p of names.by.get(x.id) || []) {
        if (!feeds.usable(p.c)) continue;
        const r = put(p.c, p.a, {
          s: feedsClean(x.symbol, 16).toUpperCase(),
          n: feedsClean(x.name, 40),
          cap: num(x.market_cap),
          known: x.market_cap_rank || 9999,
          d7: num(x.price_change_percentage_7d_in_currency),
        });
        out.push(r);
      }
    big = { at: now(), rows: out };
    return out;
  }

  /** one look at one network. -> the lines that were read */
  async function see(c) {
    let l = [];
    if (feeds.hasKey() && NETS[c].gm) {
      try {
        l = await gmgn(c);
        state.from = 'gmgn';
      } catch (e) {
        log('gmgn', c, e.message);
      }
    }
    if (!l.length) {
      l = await gecko(c);
      state.from = 'gecko';
    }
    state.at = now();
    return l;
  }
  /** what nobody saw for half an hour is forgotten */ const tidy = () => {
    for (const [k, r] of rows) if (now() - r.at > 30 * MIN && now() - (r.near || 0) > 30 * MIN && !r.known) rows.delete(k);
  };
  return { see, look, large, rows, tidy, mine, what, state, get: (c, a) => rows.get(keyOf(c, a)) || null, keyOf, norm, fromRank, put };
}
module.exports = { makeEyes, keyOf, norm, toy, order };
