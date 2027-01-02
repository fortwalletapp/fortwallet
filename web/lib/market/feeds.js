'use strict';
// What the trading pages show of a market: its candles, its last exchanges, its price now, and the lists of the tokens that people trade. All of it is read by this server, never by the
// browser of a visitor: nobody outside learns what somebody looks at.
//   - Robinhood Chain: the exchanges themselves, read on the blockchain, a second or two after they happen (lib/market/chain.js). The candles are made here from them.
//   - Everywhere: GMGN when the owner of the site gave a key (GMGN_API_KEY, for reading only), else GeckoTerminal. The price of the moment, the pools and the links: DexScreener.
// A source that is silent is replaced by the next one, and what nobody knows is said as such. Nothing here signs or sends anything.
const crypto = require('node:crypto');
const { MONEY } = require('../pnl');
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** the networks of the trading pages, and the name that each source gives them */
const NETS = {
  4663: { gm: 'robinhood', ds: 'robinhood', gt: 'robinhood' },
  501: { gm: 'sol', ds: 'solana', gt: 'solana' },
  8453: { gm: 'base', ds: 'base', gt: 'base' },
  1: { gm: 'eth', ds: 'ethereum', gt: 'eth' },
  56: { gm: 'bsc', ds: 'bsc', gt: 'bsc' },
  42161: { gm: 'arbitrum', ds: 'arbitrum', gt: 'arbitrum' },
  137: { ds: 'polygon', gt: 'polygon_pos' },
  10: { ds: 'optimism', gt: 'optimism' },
};
const IDS = Object.keys(NETS).map(Number);
const BY_DS = Object.fromEntries(IDS.map((id) => [NETS[id].ds, id]));
/** the candles that one can ask for: seconds of one, how long it is kept, how GeckoTerminal and GMGN call it */
const FRAMES = {
  '15s': { s: 15, keep: 3 * SEC },
  '1m': { s: 60, keep: 12 * SEC, gt: ['minute', 1], gm: '1m' },
  '5m': { s: 300, keep: 20 * SEC, gt: ['minute', 5], gm: '5m' },
  '15m': { s: 900, keep: 45 * SEC, gt: ['minute', 15], gm: '15m' },
  '1h': { s: 3600, keep: 90 * SEC, gt: ['hour', 1], gm: '1h' },
  '4h': { s: 14_400, keep: 4 * MIN, gt: ['hour', 4], gm: '4h' },
  '1d': { s: 86_400, keep: 8 * MIN, gt: ['day', 1], gm: '1d' },
};
const TABS = ['hot', 'new', 'up', 'vol', 'soon', 'left'];
const MOST = 500; // candles in one answer
const low = (a) => String(a || '').toLowerCase();
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const clean = (s, n) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff<>]/g, '')
    .trim()
    .slice(0, n);
const okAddress = (id, a) => (id === 501 ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a) : /^0x[0-9a-fA-F]{40}$/.test(a) && !/^0x0{40}$/.test(a));
const norm = (id, a) => (id === 501 ? String(a) : low(a));
/** the launchpads whose tokens begin on a curve, then migrate to a real market: where GeckoTerminal lists the first ones and the second ones */ const CURVES =
  { 501: ['pump-fun', 'pumpswap'], 4663: ['pons-v2', 'pons-v2-dex'] };
/** names that are an advertisement or an insult do not go in the lists. The token stays reachable by its address */
const AD =
  /https?:|www\.|\.(com|io|xyz|net|org|app|fun|site|online|top|vip|cc|me|gg|link|claims?)\b|t\.me|airdrop|claim|voucher|reward|visit |\bfree\b.*\b(usd|eth|sol)/i;
const RUDE = /n[i1]gg|f[a4]gg|k[i1]ke|h[i1]tler|naz[i1]|r[a4]p(e|i)|cunt|ch[i1]nk|tr[a4]nn|p[e3]do|porn|jeet|isis\b/i;
const nice = (r) => !AD.test(`${r.s} ${r.n}`) && !RUDE.test(`${r.s} ${r.n}`) && !MONEY.test(r.s) && !/^wrapped /i.test(r.n);

function makeFeeds({
  chainById,
  key = '',
  chain = null /* the exchanges read on the blockchain: { covers(id), candles, tape, live } */,
  ours = () => null,
  born = async () => null /* a token launched here, that the lists do not know yet: lib/launch.js */,
  hint = () => {},
  fetchImpl = fetch,
  now = () => Date.now(),
  ds = 'https://api.dexscreener.com',
  gt = 'https://api.geckoterminal.com/api/v2',
  gm = 'https://openapi.gmgn.ai',
  gap = 2100,
}) {
  const usable = (id) => !!NETS[id] && !!chainById(id);
  const sources = { gmgn: { on: !!key, ok: null, at: 0 }, gecko: { ok: null, at: 0 }, dex: { ok: null, at: 0 } };
  const mark = (k, ok) => {
    sources[k].ok = ok;
    sources[k].at = now();
  };
  async function raw(url, { headers = {}, ms = 8000, body } = {}) {
    const r = await fetchImpl(url, {
      method: body ? 'POST' : 'GET',
      signal: AbortSignal.timeout(ms),
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return r;
  }
  // ---- each source at its own pace ----
  async function dex(path) {
    try {
      const r = await raw(`${ds}${path}`);
      if (!r.ok) throw new Error(`http ${r.status}`);
      const j = await r.json();
      mark('dex', true);
      return j;
    } catch (e) {
      mark('dex', false);
      throw e;
    }
  }
  // GeckoTerminal: about 30 questions a minute, one after the other. Those of somebody who waits go before the ones that prepare what comes later (calm)
  const lineup = [];
  let busy = false;
  let last = 0;
  function gecko(path, calm = false) {
    if (lineup.length >= (calm ? 6 : 24)) return Promise.reject(new Error('busy'));
    const p = new Promise((ok, no) => {
      lineup.push({ path, calm, ok, no });
    });
    if (!busy) serve();
    return p.then(
      (j) => {
        mark('gecko', true);
        return j;
      },
      (e) => {
        mark('gecko', false);
        throw e;
      }
    );
  }
  async function serve() {
    busy = true;
    while (lineup.length) {
      const [x] = lineup.splice(
        Math.max(
          0,
          lineup.findIndex((y) => !y.calm)
        ),
        1
      );
      try {
        x.ok(await answer(x.path));
      } catch (e) {
        x.no(e);
      }
    }
    busy = false;
  }
  async function answer(path) {
    for (let k = 0; ; k += 1) {
      const wait = gap - (now() - last);
      if (wait > 0)
        await new Promise((r) => {
          setTimeout(r, wait);
        });
      last = now();
      const r = await raw(`${gt}${path}`, { ms: 9000 });
      if (r.status === 429) {
        last = now() + 3 * gap;
        if (k < 1) continue;
      }
      /* too fast for them: once more, a little later */ if (!r.ok) throw new Error(`http ${r.status}`);
      return r.json();
    }
  }
  let bucket = { at: 0, n: 0 };
  let shut = 0;
  let plan = 5; // GMGN: five points a second on its free plan, 20 or 50 on the others: each of its answers says it. A question costs two or three
  /** calm: a question of our own, that leaves room for the people who wait */
  async function gmgn(path, query, { cost = 2, body, calm = false } = {}) {
    if (!key) throw new Error('no key');
    if (now() < shut) throw new Error('paused');
    const flow = () => {
      const t = now();
      bucket.n = Math.max(0, bucket.n - ((t - bucket.at) / 1000) * plan * 0.9);
      bucket.at = t;
    };
    flow();
    const room = calm ? Math.max(cost, plan * 0.6) : plan;
    for (let k = 0; bucket.n + cost > room; k += 1) {
      if (k > 12) throw new Error('busy');
      await new Promise((r) => {
        setTimeout(r, 250);
      });
      flow();
    }
    bucket.n += cost;
    const u = new URL(gm + path);
    for (const [k, v] of Object.entries({ ...query, timestamp: Math.floor(now() / 1000), client_id: crypto.randomUUID() }))
      for (const x of [v].flat()) u.searchParams.append(k, String(x));
    try {
      const r = await raw(u.href, { headers: { 'X-APIKEY': key, 'User-Agent': 'fortwallet/1' }, body });
      const has = (k) => {
        const x = r.headers && r.headers.get ? r.headers.get(k) : null;
        return x === null || x === '' ? NaN : Number(x);
      };
      const top = has('x-ratelimit-limit');
      if (top >= 5 && top <= 500) {
        plan = top;
        const left = has('x-ratelimit-remaining');
        if (left >= 0 && left <= top) bucket.n = Math.max(bucket.n, top - left); /* another program of the owner may use the same key */
      }
      if (r.status === 429) shut = Math.max(now() + 5000, (Number(r.headers.get('x-ratelimit-reset')) || 0) * 1000 + 1000);
      if (r.status === 401 || r.status === 403) shut = now() + 5 * MIN;
      if (!r.ok) throw new Error(`http ${r.status}`);
      const j = await r.json();
      if (j.code !== 0) throw new Error(clean(j.message, 80) || 'refused');
      mark('gmgn', true);
      return j.data;
    } catch (e) {
      mark('gmgn', false);
      sources.gmgn.why = e.message;
      throw e;
    }
  }
  /** one answer for everybody who asks the same thing at the same time, kept a moment. An old answer is better than none */
  const kept = new Map();
  const jobs = new Map();
  function once(
    k,
    keep,
    f,
    {
      stale = 20 * MIN,
      behind = 0 /* an answer younger than this is given at once, and read again behind it: nobody waits in front of an empty list */,
    } = {}
  ) {
    const h = kept.get(k);
    if (h && now() - h.at < keep) return Promise.resolve(h.v);
    const at = h && now() - h.at < behind ? Promise.resolve(h.v) : null;
    if (jobs.has(k)) return at || jobs.get(k);
    const p = f()
      .then(
        (v) => {
          if (kept.size > 1500) for (const [x, y] of kept) if (now() - y.at > MIN) kept.delete(x);
          if (kept.size > 1500) kept.clear();
          kept.set(k, { at: now(), v });
          return v;
        },
        (e) => {
          if (h && now() - h.at < stale) return h.v;
          throw e;
        }
      )
      .finally(() => jobs.delete(k));
    jobs.set(k, p);
    if (at) p.catch(() => {});
    return at || p;
  }

  // ---- one token ----
  /** links that whoever made the token wrote: the page warns before it opens one */
  function linksOf(info) {
    const out = [];
    const add = (kind, url) => {
      let u;
      try {
        u = new URL(url);
      } catch {
        return;
      }
      if (u.protocol !== 'https:' || u.username || u.port || url.length > 200 || out.some((x) => x.kind === kind)) return;
      out.push({ kind, url: u.href, host: u.hostname.replace(/^www\./, '') });
    };
    for (const s of (info && info.socials) || []) {
      const t = low(s.type || s.platform);
      if (['twitter', 'x'].includes(t)) add('x', s.url);
      else if (t === 'telegram') add('telegram', s.url);
      else if (t === 'discord') add('discord', s.url);
    }
    for (const w of (info && info.websites) || []) add('site', w.url);
    return out.slice(0, 4);
  }
  /** dollars: a pool with less than this was emptied */ const DRY = 50;
  function headOf(id, address, pairs) {
    const mine = (Array.isArray(pairs) ? pairs : []).filter(
      (p) => p && p.chainId === NETS[id].ds && p.baseToken && norm(id, p.baseToken.address) === norm(id, address) && num(p.priceUsd) > 0
    );
    if (!mine.length) return null;
    const liq = (p) => num((p.liquidity || {}).usd) || 0;
    const best = mine.reduce((a, b) => (liq(b) > liq(a) ? b : a));
    const all = (f) => mine.reduce((n, p) => n + (num(f(p)) || 0), 0);
    const c = best.priceChange || {};
    const img = mine.map((p) => (p.info || {}).imageUrl).find((u) => /^https:/.test(u || ''));
    if (img) hint(id, address, img, clean(best.baseToken.symbol, 20), clean(best.baseToken.name, 50));
    const born = Math.min(...mine.map((p) => num(p.pairCreatedAt)).filter(Boolean));
    const info = mine.map((p) => p.info).find((x) => x && ((x.socials || []).length || (x.websites || []).length));
    return {
      chainId: id,
      address: norm(id, address),
      symbol: clean(best.baseToken.symbol, 20),
      name: clean(best.baseToken.name, 50),
      usd: num(best.priceUsd),
      change: { m5: num(c.m5), h1: num(c.h1), h6: num(c.h6), h24: num(c.h24) },
      cap: num(best.marketCap) || num(best.fdv),
      fdv: num(best.fdv),
      liq: all((p) => (p.liquidity || {}).usd),
      deep: liq(best) /* in its largest pool */,
      dry: mine.every(
        (p) => p.liquidity && Number.isFinite(Number(p.liquidity.usd)) && Number(p.liquidity.usd) < DRY
      ) /* it was emptied: the price that is left means nothing */,
      vol: {
        m5: all((p) => (p.volume || {}).m5),
        h1: all((p) => (p.volume || {}).h1),
        h6: all((p) => (p.volume || {}).h6),
        h24: all((p) => (p.volume || {}).h24),
      },
      buys: all((p) => ((p.txns || {}).h24 || {}).buys),
      sells: all((p) => ((p.txns || {}).h24 || {}).sells),
      tx: Object.fromEntries(
        ['m5', 'h1', 'h6', 'h24'].map((k) => [k, ['buys', 'sells'].map((s) => all((p) => ((p.txns || {})[k] || {})[s]))])
      ),
      born: Number.isFinite(born) ? born : null,
      pool: {
        at: String(best.pairAddress),
        dex: clean(best.dexId, 20),
        kind: (best.labels || []).find((x) => /^v[234]$/.test(x)) || null,
        quote: { address: String((best.quoteToken || {}).address || ''), symbol: clean((best.quoteToken || {}).symbol, 12) },
        born: num(best.pairCreatedAt),
      },
      pools: mine.length,
      places: mine.map((p) => String(p.pairAddress)).slice(0, 20),
      dexes: mine.map((p) => ({ dex: clean(p.dexId, 24), born: num(p.pairCreatedAt), liq: liq(p) })),
      links: linksOf(info),
    };
  }
  /** its price, its moves, its pools. null: nobody trades it */
  const head = (id, address) =>
    once(`h|${id}|${norm(id, address)}`, 2500, async () => {
      let j = null;
      let bad = null;
      try {
        j = await dex(`/tokens/v1/${NETS[id].ds}/${norm(id, address)}`);
      } catch (e) {
        bad = e;
      }
      const h = j && headOf(id, address, j);
      if (h) {
        const f = h.links.length ? null : await born(id, norm(id, address)).catch(() => null);
        return f ? { ...h, links: f.links } : h;
      }
      const y = await young(id, norm(id, address));
      if (!y && bad) throw bad;
      return y;
    });
  /** a token born here a moment ago: what its pool says, and its exchanges read on the blockchain */
  async function young(id, a) {
    const f = await born(id, a).catch(() => null);
    if (!f) return null;
    const pool = { at: f.pool, dex: 'uniswap', kind: 'v3', quote: { address: f.quote, symbol: 'WETH' }, born: f.born };
    const h = {
      chainId: id,
      address: a,
      symbol: f.symbol,
      name: f.name,
      usd: f.usd,
      change: { m5: null, h1: null, h6: null, h24: null },
      cap: f.cap,
      fdv: f.cap,
      liq: f.liq,
      vol: { m5: 0, h1: 0, h6: 0, h24: 0 },
      buys: 0,
      sells: 0,
      born: f.born,
      pool,
      pools: 1,
      links: f.links,
    };
    if (chain && chain.covers(id)) {
      const p = await chain.feed(id, a, h, now() - DAY, 1).catch(() => null);
      if (p) {
        const l = p.list.map((x) => ({ ...x, k: p.usd(x.at) })).filter((x) => x.k > 0 && x.at > now() - DAY);
        for (const [k, ms] of [
          ['m5', 5 * MIN],
          ['h1', HOUR],
          ['h6', 6 * HOUR],
          ['h24', DAY],
        ]) {
          const part = l.filter((x) => x.at > now() - ms);
          h.vol[k] = part.reduce((n, x) => n + x.q * x.k, 0);
          if (part.length) {
            const was = part[0].px * part[0].k;
            h.change[k] = was > 0 ? (f.usd / was - 1) * 100 : null;
          }
        }
        h.buys = l.filter((x) => !x.sell).length;
        h.sells = l.length - h.buys;
      }
    }
    return h;
  }
  /** the same for many tokens of one network, thirty at a time: Map address -> head */
  async function heads(id, list) {
    const out = new Map();
    const l = [...new Set(list.map((a) => norm(id, a)))];
    for (let i = 0; i < l.length; i += 30) {
      const part = l.slice(i, i + 30);
      const j = await once(`hs|${id}|${part.join(',')}`, 12 * SEC, () => dex(`/tokens/v1/${NETS[id].ds}/${part.join(',')}`)).catch(
        () => null
      );
      for (const a of part) {
        const h = (j && headOf(id, a, j)) || (await once(`y|${id}|${a}`, 12 * SEC, () => young(id, a)).catch(() => null));
        if (h) out.set(a, h);
      }
    }
    return out;
  }

  // ---- candles: [[second, open, high, low, close, dollars traded]], the oldest first ----
  const tidy = (l) => {
    const by = new Map();
    for (const c of l)
      if (c.every((x) => Number.isFinite(x)) && c[1] > 0 && c[2] > 0 && c[3] > 0 && c[4] > 0)
        by.set(c[0], [c[0], c[1], Math.max(c[1], c[2], c[4]), Math.min(c[1], c[3], c[4]), c[4], Math.max(0, c[5])]);
    return [...by.values()].sort((a, b) => a[0] - b[0]).slice(-MOST);
  };
  async function candles(id, address, tf, before = 0) {
    const f = FRAMES[tf];
    if (!f || !usable(id)) return { list: [], from: null };
    const a = norm(id, address);
    const end = before || Math.ceil(now() / 1000);
    return once(`c|${id}|${a}|${tf}|${before ? Math.floor(before / f.s) : ''}`, before ? 10 * MIN : f.keep, async () => {
      const h = await head(id, a).catch(() => null);
      if (chain && chain.covers(id) && h) {
        const l = await chain.candles(id, a, h, f.s, before).catch(() => null);
        if (l && (l.list.length >= 12 || l.whole)) return { list: tidy(l.list), from: 'chain', whole: l.whole };
      }
      if (key && f.gm && NETS[id].gm) {
        try {
          const d = await gmgn('/v1/market/token_kline', {
            chain: NETS[id].gm,
            address: a,
            resolution: f.gm,
            from: (end - f.s * MOST) * 1000,
            to: end * 1000,
          });
          const l = tidy(
            ((d && d.list) || []).map((x) => [
              Math.floor(Number(x.time) / 1000),
              Number(x.open),
              Number(x.high),
              Number(x.low),
              Number(x.close),
              Number(x.volume),
            ])
          );
          if (l.length) return { list: l, from: 'gmgn', whole: l.length < 20 && !before };
        } catch {
          /* the next source */
        }
      }
      if (!f.gt || !h || !h.pool.at) throw new Error('no candles');
      const j = await gecko(
        `/networks/${NETS[id].gt}/pools/${h.pool.at}/ohlcv/${f.gt[0]}?aggregate=${f.gt[1]}&limit=${MOST}&currency=usd&token=${a}${before ? `&before_timestamp=${before}` : ''}`
      );
      return { list: tidy((((j.data || {}).attributes || {}).ohlcv_list || []).map((x) => x.map(Number))), from: 'gecko' };
    });
  }
  /** the last exchanges of everybody: [{ at, sell, usd, n (tokens), px, hash }], the newest first */
  async function tape(id, address) {
    const a = norm(id, address);
    return once(`t|${id}|${a}`, chain && chain.covers(id) ? 1500 : 12 * SEC, async () => {
      const h = await head(id, a).catch(() => null);
      if (!h) return [];
      if (chain && chain.covers(id)) {
        const l = await chain.tape(id, a, h).catch(() => null);
        if (l && l.length) return l;
      }
      const j = await gecko(`/networks/${NETS[id].gt}/pools/${h.pool.at}/trades`);
      return ((j && j.data) || [])
        .map((x) => x.attributes || {})
        .map((x) => {
          const sell = norm(id, x.from_token_address) === a;
          return {
            at: Date.parse(x.block_timestamp),
            sell,
            usd: num(x.volume_in_usd) || 0,
            n: num(sell ? x.from_token_amount : x.to_token_amount) || 0,
            px: num(sell ? x.price_from_in_usd : x.price_to_in_usd) || 0,
            hash: String(x.tx_hash || ''),
          };
        })
        .filter((x) => x.at > 0 && x.px > 0)
        .slice(0, 100);
    });
  }
  /** its price at a moment of the past, from the candles. null when nobody knows */
  async function priceAt(id, address, at) {
    if (now() - at < 45 * SEC) {
      const h = await head(id, address).catch(() => null);
      if (h) return h.usd;
    }
    const age = (now() - at) / 1000;
    const tf = age < 60 * 480 ? '1m' : age < 300 * 480 ? '5m' : age < 900 * 480 ? '15m' : age < 3600 * 480 ? '1h' : '4h';
    const c = await candles(id, address, tf).catch(() => null);
    if (!c || !c.list.length) return null;
    const s = at / 1000;
    let best = null;
    for (const x of c.list) {
      if (x[0] > s) break;
      best = x;
    }
    return best ? best[4] : null;
  }

  // ---- the lists ----
  /** one line of a list, from what its pools say. w: for five minutes, an hour and six hours [dollars, purchases, sales]; l: the kinds of links that its creator gave */
  const lineOf = (h) => ({
    c: h.chainId,
    a: h.address,
    s: h.symbol,
    n: h.name,
    usd: h.usd,
    ch: h.change.h24,
    ch6: h.change.h6,
    ch1: h.change.h1,
    ch5: h.change.m5,
    cap: h.cap,
    liq: h.liq,
    vol: h.vol.h24,
    buys: h.buys,
    sells: h.sells,
    born: h.born,
    w: widths(h),
    l: (h.links || []).map((x) => x.kind),
  });
  const widths = (h) =>
    Object.fromEntries(['m5', 'h1', 'h6'].map((k) => [k, [Math.round((h.vol || {})[k] || 0), ...((h.tx || {})[k] || [0, 0])]]));
  const fromGmgn = (id, x) => {
    const r = {
      c: id,
      a: norm(id, x.address),
      s: clean(x.symbol, 16),
      n: clean(x.name, 40),
      usd: num(x.price),
      ch1: num(x.price_change_percent1h ?? x.price_change_percent),
      ch: null,
      cap: num(x.market_cap ?? x.usd_market_cap),
      liq: num(x.liquidity),
      vol: num(x.volume ?? x.volume_1h),
      buys: num(x.buys),
      sells: num(x.sells),
      hold: num(x.holder_count),
      born: (num(x.creation_timestamp) || num(x.open_timestamp) || 0) * 1000 || null,
      bad: Number(x.is_honeypot) === 1 || num(x.buy_tax) >= 0.1 || num(x.sell_tax) >= 0.1 || x.is_wash_trading === true,
      ...(x.launchpad ? { pad: clean(x.launchpad, 20) } : {}),
    };
    if (/^https:/.test(x.logo || '')) hint(id, r.a, x.logo, r.s, r.n);
    return r;
  };
  function fromGecko(id, j) {
    const tok = new Map(((j && j.included) || []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes || {}]));
    const seen = new Set();
    const out = [];
    for (const p of (j && j.data) || []) {
      const x = p.attributes || {};
      const t = tok.get((((p.relationships || {}).base_token || {}).data || {}).id);
      if (!t || !okAddress(id, String(t.address))) continue;
      const a = norm(id, t.address);
      if (seen.has(a)) continue;
      seen.add(a);
      const tx = (x.transactions || {}).h24 || {};
      const c = x.price_change_percentage || {};
      if (/^https:/.test(t.image_url || '')) hint(id, a, t.image_url, clean(t.symbol, 20), clean(t.name, 50));
      out.push({
        c: id,
        a,
        s: clean(t.symbol, 16),
        n: clean(t.name, 40),
        usd: num(x.base_token_price_usd),
        ch1: num(c.h1),
        ch: num(c.h24),
        cap: num(x.market_cap_usd) || num(x.fdv_usd),
        liq: num(x.reserve_in_usd),
        vol: num((x.volume_usd || {}).h24),
        buys: num(tx.buys),
        sells: num(tx.sells),
        hold: null,
        born: Date.parse(x.pool_created_at) || null,
        bad: false,
      });
    }
    return out;
  }
  /** how far each token is on the curve where it was born: Map address -> { g: 0 to 1, at: when it migrated }. Nothing for the ones that were born in a real market */
  async function leaving(id, list, calm = false) {
    const out = new Map();
    if (!CURVES[id] || !list.length) return out;
    const l = [...new Set(list)].slice(0, 30);
    const j = await once(`m|${id}|${[...l].sort().join(',')}`, 2 * MIN, () =>
      gecko(`/networks/${NETS[id].gt}/tokens/multi/${l.join(',')}`, calm)
    );
    for (const t of (j && j.data) || []) {
      const x = t.attributes || {};
      const d = x.launchpad_details;
      if (d && (d.completed || num(d.graduation_percentage) !== null))
        out.set(norm(id, x.address), {
          g: d.completed ? 1 : Math.max(0, Math.min(1, num(d.graduation_percentage) / 100)),
          at: d.completed ? Date.parse(d.completed_at) || null : null,
        });
    }
    return out;
  }
  /** the tokens that are about to leave their curve, and the ones that just left it */
  async function edge(id, tab, calm) {
    const c = CURVES[id];
    if (!c) return [];
    const l = fromGecko(
      id,
      await gecko(
        `/networks/${NETS[id].gt}/dexes/${c[tab === 'left' ? 1 : 0]}/pools?include=base_token&page=1&sort=h24_volume_usd_desc`,
        calm
      )
    ).filter((r) => r.usd > 0 && okAddress(r.c, r.a) && nice(r));
    const m = await leaving(
      id,
      l.map((r) => r.a),
      calm
    ).catch(() => new Map());
    for (const r of l) {
      const x = m.get(r.a);
      if (x) {
        r.g = x.g;
        r.left = x.at;
      } else if (tab === 'left') r.left = r.born;
    }
    return tab === 'left'
      ? l.filter((r) => r.left && now() - r.left < 14 * DAY && r.liq >= 3000).sort((a, b) => b.left - a.left)
      : l.filter((r) => r.g >= 0.35 && r.g < 1).sort((a, b) => b.g - a.g);
  }
  const good = (r, tab) => !r.bad && r.usd > 0 && (r.liq || 0) >= (tab === 'new' ? 1500 : 5000) && okAddress(r.c, r.a) && nice(r);
  async function net(id, tab, calm = false) {
    return once(
      `l|${id}|${tab}`,
      key && NETS[id].gm && tab !== 'soon' && tab !== 'left' ? 25 * SEC : tab === 'soon' ? 90 * SEC : 4 * MIN,
      async () => {
        if (tab === 'soon' || tab === 'left') return more(id, await edge(id, tab, calm));
        let l = [];
        if (key && NETS[id].gm) {
          try {
            const by = { hot: ['1h', 'default'], new: ['1h', 'creation_timestamp'], up: ['1h', 'change1h'], vol: ['24h', 'volume'] }[tab];
            const d = await gmgn(
              '/v1/market/rank',
              { chain: NETS[id].gm, interval: by[0], orderby: by[1], direction: 'desc', limit: 60 },
              { cost: 3 }
            );
            const rank = (d && d.data ? d.data.rank : d && d.rank) || [];
            l = rank.map((x) => fromGmgn(id, x));
          } catch {
            /* the next source */
          }
        }
        if (!l.length) {
          const path = { hot: 'trending_pools', new: 'new_pools', up: 'trending_pools', vol: 'pools' }[tab];
          l = fromGecko(
            id,
            await gecko(
              `/networks/${NETS[id].gt}/${path}?include=base_token&page=1${tab === 'vol' ? '&sort=h24_volume_usd_desc' : ''}`,
              calm
            )
          );
        }
        l = l.filter((r) => good(r, tab));
        if (tab === 'up') l = l.filter((r) => (r.ch1 ?? r.ch ?? 0) > 0).sort((a, b) => (b.ch1 ?? b.ch) - (a.ch1 ?? a.ch));
        if (tab === 'new') l.sort((a, b) => (b.born || 0) - (a.born || 0));
        l = l.slice(0, 40);
        await more(id, l);
        if (CURVES[id])
          leaving(
            id,
            l.map((r) => r.a),
            true
          ).then(
            (m) => {
              for (const r of l) {
                const x = m.get(r.a);
                if (x) {
                  r.g = x.g;
                  r.left = x.at;
                }
              }
            },
            () => {}
          );
        return l; // how far each one is on its curve arrives a little later: nobody waits for it
      },
      { stale: HOUR, behind: 30 * MIN }
    );
  }
  /** the numbers of the moment, on each line */
  async function more(id, l) {
    const hs = await heads(
      id,
      l.map((r) => r.a)
    ).catch(() => new Map());
    for (const r of l) {
      const h = hs.get(r.a);
      if (!h) continue;
      r.usd = h.usd;
      r.ch = h.change.h24;
      r.ch1 = h.change.h1 ?? r.ch1;
      r.ch6 = h.change.h6;
      r.ch5 = h.change.m5;
      r.liq = h.liq;
      r.vol = h.vol.h24;
      r.buys = h.buys;
      r.sells = h.sells;
      r.cap = h.cap || r.cap;
      r.born = r.born || h.born;
      r.w = widths(h);
      r.l = h.links.map((x) => x.kind);
    }
    return l;
  }
  const ALL = [501, 4663, 8453, 56, 1, 42161];
  /** a list that was just given is being read again: whoever shows it asks once more, soon */ const soon = (id, tab) =>
    (id ? [id] : ALL).some((x) => jobs.has(`l|${x}|${tab}`));
  /** the tokens of one network, or of all of them mixed by what is traded */
  let looked = 0;
  async function list(id, tab) {
    if (!TABS.includes(tab)) return [];
    looked = now();
    if (id) return usable(id) ? net(id, tab) : [];
    let silent = 0;
    const ids = ALL.filter((x) => usable(x) && (tab !== 'soon' && tab !== 'left' ? true : CURVES[x]));
    const got = new Map();
    let left = ids.length;
    /* the networks that answer are shown: nobody waits nine seconds for the slowest one. It comes at the next look (soon) */ await new Promise(
      (ok) => {
        if (!left) {
          ok();
          return;
        }
        const end = setTimeout(ok, 9000);
        let rest = null;
        if (end.unref) end.unref();
        for (const x of ids)
          net(x, tab)
            .then(
              (l) => {
                got.set(x, l);
              },
              () => {
                silent += 1;
              }
            )
            .finally(() => {
              left -= 1;
              if (!left) {
                clearTimeout(end);
                clearTimeout(rest);
                ok();
              } else if (!rest && [...got.values()].some((l) => l.length)) {
                rest = setTimeout(ok, 1200);
                if (rest.unref) rest.unref();
              }
            });
      }
    );
    silent += left;
    const each = ids.map((x) => got.get(x)).filter((l) => l && l.length);
    if (!each.length && silent) throw new Error('nobody answers');
    const all = each.flatMap((l) => l.slice(0, 20));
    return (
      tab === 'soon'
        ? all.sort((a, b) => b.g - a.g)
        : tab === 'left'
          ? all.sort((a, b) => b.left - a.left)
          : tab === 'new'
            ? all.sort((a, b) => (b.born || 0) - (a.born || 0))
            : tab === 'up'
              ? all.sort((a, b) => (b.ch1 ?? 0) - (a.ch1 ?? 0))
              : all.sort((a, b) => (b.vol || 0) - (a.vol || 0))
    ).slice(0, 80);
  }
  /** the first list, read before somebody asks for it, as long as people come */
  async function warm(force = false) {
    if (!force && now() - looked > 30 * MIN) return;
    for (const id of [4663, 501, 8453, 56, 1, 42161].filter(usable)) await net(id, 'hot', true).catch(() => []);
    for (const tab of ['soon', 'left', 'new']) for (const id of [4663, 501].filter(usable)) await net(id, tab, true).catch(() => []);
  }
  /** a word or an address -> tokens that are traded, the deepest first. Ours comes first when its name is asked: copies use the same */
  async function find(text) {
    const t = clean(text, 60).replace(/^\$(?=[\p{L}\p{N}])/u, ''); /* "$FORT": the sources know it without its dollar */
    if (t.length < 2) return [];
    const at = /^0x[0-9a-fA-F]{40}$|^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t);
    return once(`q|${at ? t : low(t)}`, 20 * SEC, async () => {
      const j = await dex(at ? `/latest/dex/tokens/${t}` : `/latest/dex/search?q=${encodeURIComponent(t)}`);
      const by = new Map();
      for (const p of (j && j.pairs) || []) {
        const id = BY_DS[p.chainId];
        if (!id || !usable(id) || !p.baseToken || !okAddress(id, String(p.baseToken.address))) continue;
        const k = `${id}|${norm(id, p.baseToken.address)}`;
        by.set(k, [...(by.get(k) || []), p]);
      }
      const l = [...by]
        .map(([k, pairs]) => {
          const [id, a] = k.split('|');
          const h = headOf(Number(id), a, pairs);
          return h && { ...lineOf(h), hold: null, bad: false };
        })
        .filter((r) => r && (at || (nice(r) && r.liq >= 500)));
      l.sort((a, b) => b.liq - a.liq);
      const own = ours();
      if (own && !at && low(own.symbol).startsWith(low(t).replace(/^\$/, '')) && usable(own.chainId)) {
        const i = l.findIndex((r) => r.c === own.chainId && r.a === low(own.address));
        const mine = i >= 0 ? l.splice(i, 1)[0] : null;
        if (mine) l.unshift({ ...mine, own: true });
      }
      return l.slice(0, 20);
    });
  }
  return {
    gecko: (path, keep = MIN, calm = false) => once(`g|${path}`, keep, () => gecko(path, calm)),
    dex,
    head,
    heads,
    lineOf,
    candles,
    tape,
    priceAt,
    list,
    soon,
    warm,
    find,
    usable,
    sources: () => sources,
    hasKey: () => !!key,
    plan: () => plan,
    gmgn,
    raw,
    headOf,
    forget: () => kept.clear(),
  };
}
module.exports = { makeFeeds, NETS, IDS, FRAMES, TABS, okAddress, norm, clean, nice };
