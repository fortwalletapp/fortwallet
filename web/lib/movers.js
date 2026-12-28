'use strict';
// The three best 24-hour performances, for the home page. Only among the 250 largest coins by market value, with at least
// $1M traded in a day (a small token can be pumped by anyone), and only those that live on a network this wallet has.
// Source: CoinGecko's public API, read by this server at most every 15 minutes; the old list stays up when it does not answer.
const PLATFORM = require('./cg-platforms.json'); // CoinGecko's network name -> chain id, for our networks
const EVERY = 15 * 60_000;
const MIN_VOLUME = 1_000_000;

function makeMovers({ chains, solana, bitcoin, fetchImpl = fetch, now = () => Date.now(), pause = 1500 }) {
  const byId = new Map([...chains, ...(solana ? [solana] : []), ...(bitcoin ? [bitcoin] : [])].map((c) => [c.id, c]));
  const coinOf = new Map(); // a network's own coin; several networks use ETH: Ethereum comes first
  for (const c of [...byId.values()].sort((a, b) => a.id - b.id)) if (c.priceId && !coinOf.has(c.priceId)) coinOf.set(c.priceId, c);
  const where = new Map();
  let market = null;
  let at = 0;
  let list = [];
  let running = null;
  async function get(path) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10_000);
    try {
      const r = await fetchImpl(`https://api.coingecko.com/api/v3${path}`, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(t);
    }
  }
  // the network a coin lives on, and its contract there: its home network first, else the first one we have
  async function home(id) {
    if (coinOf.has(id)) return { chain: coinOf.get(id), address: null };
    if (!where.has(id)) {
      await new Promise((r) => {
        setTimeout(r, pause);
      });
      const d = await get(
        `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`
      );
      const p = d.platforms || {};
      const names = [d.asset_platform_id, ...Object.keys(p)].filter(
        (n) => n && p[n] && Object.hasOwn(PLATFORM, n) && byId.has(PLATFORM[n])
      );
      const n = names[0];
      const a = n && String(p[n]);
      const id2 = n && PLATFORM[n];
      where.set(
        id,
        n && (id2 === 501 ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[0-9a-fA-F]{40}$/).test(a) ? { chain: byId.get(id2), address: a } : null
      );
    }
    return where.get(id);
  }
  async function refresh() {
    if (!market || now() - market.at > EVERY)
      market = {
        at: now(),
        rows: await get('/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h'),
      };
    const m = market.rows;
    const up = m
      .filter(
        (x) =>
          x.price_change_percentage_24h > 0 && x.price_change_percentage_24h < 1000 && x.total_volume >= MIN_VOLUME && x.current_price > 0
      )
      .sort((a, b) => b.price_change_percentage_24h - a.price_change_percentage_24h);
    const out = [];
    for (const x of up.slice(0, 12)) {
      const h = await home(x.id);
      if (!h) continue;
      out.push({
        name: String(x.name).slice(0, 40),
        symbol: String(x.symbol).toUpperCase().slice(0, 12),
        usd: x.current_price,
        change: Math.round(x.price_change_percentage_24h * 10) / 10,
        chainId: h.chain.id,
        chain: h.chain.name,
        key: h.chain.key,
        icon: h.chain.icon,
        address: h.address,
      });
      if (out.length === 3) break;
    }
    list = out;
    at = market.at;
  }
  let tried = 0;
  function read() {
    if (!running && now() - at > EVERY && now() - tried > 60_000) {
      tried = now();
      running = refresh()
        .catch(() => {
          /* kept as it was */
        })
        .finally(() => {
          running = null;
        });
    }
    return { list: at && now() - at < 6 * 3_600_000 ? list : [], at, running }; // older than 6 hours is no longer "the last 24 hours"
  }
  // kept ready for visitors: one look a minute, which asks CoinGecko only when the list is old
  function start() {
    read();
    const t = setInterval(read, 61_000);
    if (t.unref) t.unref();
  }
  return { read, start };
}
module.exports = { makeMovers };
