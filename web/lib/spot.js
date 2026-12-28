'use strict';
// Prices in dollars for many tokens at once: DexScreener first (the most liquid pool of each token), GeckoTerminal when it
// does not cover the network. Used by the alerts and by the gains and losses. Read by the server, never by the browser.
const GT = require('./gecko-networks.json');
function makeSpot({ dsChain, coinPrice, chainById, fetchImpl = fetch, now = () => Date.now(), keep = 45_000 }) {
  const cache = new Map();
  const isCoin = (id, t) => (id === 501 ? t === '11111111111111111111111111111111' : /^0x0{40}$/.test(t)) || t === 'native';
  const norm = (id, t) => (id === 501 ? t : t.toLowerCase());
  async function get(url) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetchImpl(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }
  /** Map token -> dollars (missing when unknown) */
  async function prices(id, tokens) {
    const out = new Map();
    const ask = [];
    for (const raw of new Set(tokens)) {
      const t = norm(id, raw);
      const h = cache.get(`${id}|${t}`);
      if (h && now() - h.at < keep) {
        if (h.v) out.set(t, h.v);
        continue;
      }
      const c = chainById(id);
      if (isCoin(id, t) || (c && c.nativeAlias && c.nativeAlias.toLowerCase() === t)) {
        const v = await coinPrice(id);
        if (v > 0) out.set(t, v);
      } else ask.push(t);
    }
    const put = (t, v) => {
      if (cache.size > 5000) cache.clear();
      cache.set(`${id}|${t}`, { at: now(), v });
      if (v) out.set(t, v);
    };
    for (let i = 0; i < ask.length; i += 30) {
      const part = ask.slice(i, i + 30);
      let left = part;
      if (dsChain[id]) {
        const j = await get(`https://api.dexscreener.com/tokens/v1/${dsChain[id]}/${part.join(',')}`);
        if (Array.isArray(j)) {
          const best = new Map(); // a tiny pool can show any price: the deepest one speaks, and it needs $1,000
          for (const p of j) {
            const t = p.baseToken && norm(id, p.baseToken.address);
            const liq = Number((p.liquidity || {}).usd) || 0;
            const v = Number(p.priceUsd);
            if (part.includes(t) && v > 0 && liq >= 1000 && !(best.has(t) && best.get(t).liq >= liq)) best.set(t, { liq, v });
          }
          for (const [t, b] of best) put(t, b.v);
          left = part.filter((t) => !best.has(t));
        }
      }
      if (left.length && GT[id]) {
        const j = await get(`https://api.geckoterminal.com/api/v2/simple/networks/${GT[id]}/token_price/${left.join(',')}`);
        const m = j && j.data && j.data.attributes && j.data.attributes.token_prices;
        if (m)
          for (const t of left) {
            const v = Number(m[t] || m[t.toLowerCase()]);
            put(t, v > 0 ? v : null);
          }
      }
    }
    return out;
  }
  return { prices, isCoin, norm };
}
module.exports = { makeSpot };
