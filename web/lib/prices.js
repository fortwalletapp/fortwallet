'use strict';
// The price in dollars of each coin of the wallet, and what it did in 24 hours. CoinGecko says both in one answer, but it refuses whoever asks too often. DefiLlama answers then: it knows the
// same coins under the same names, and needs no key. One question at a time, however many people wait for it. When nobody answers, the last prices stay.
const MIN = 60_000;

/** ids: () => the names of the coins at CoinGecko. state: { at: the last try, good: the last real answer, data: { bitcoin: 50000 }, change: { bitcoin: -1.2 } } */
function makePrices({ ids, fetchImpl = (...a) => fetch(...a), now = Date.now, patience = 5000 }) {
  const state = { at: 0, good: 0, data: {}, change: {} };
  let job = null;
  const get = async (url) => {
    const stop = new AbortController();
    const t = setTimeout(() => stop.abort(), patience);
    try {
      const r = await fetchImpl(url, { signal: stop.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      /* "too many requests" is no price list */ return await r.json();
    } finally {
      clearTimeout(t);
    }
  };
  async function gecko(list) {
    const l = Object.entries(
      await get(`https://api.coingecko.com/api/v3/simple/price?ids=${list.join(',')}&vs_currencies=usd&include_24hr_change=true`)
    ).filter(([, v]) => v && v.usd > 0);
    if (!l.length) throw new Error('empty');
    state.data = Object.fromEntries(l.map(([k, v]) => [k, v.usd]));
    state.change = Object.fromEntries(l.filter(([, v]) => Number.isFinite(v.usd_24h_change)).map(([k, v]) => [k, v.usd_24h_change]));
  }
  async function llama(list) {
    const names = list.map((x) => `coingecko:${x}`).join(',');
    const bare = (o) => Object.entries(o || {}).map(([k, v]) => [k.replace(/^coingecko:/, ''), v]);
    const [a, b] = await Promise.all([
      get(`https://coins.llama.fi/prices/current/${names}`),
      get(`https://coins.llama.fi/percentage/${names}?period=24h`).catch(() => ({})),
    ]);
    const l = bare(a.coins).filter(([, v]) => v && v.price > 0);
    if (!l.length) throw new Error('empty');
    state.data = { ...state.data, ...Object.fromEntries(l.map(([k, v]) => [k, v.price])) };
    state.change = { ...state.change, ...Object.fromEntries(bare(b.coins).filter(([, v]) => Number.isFinite(v))) };
  }
  async function ask() {
    const list = [...new Set(ids().filter(Boolean))];
    if (!list.length) return state.data;
    try {
      await gecko(list).catch(() => llama(list));
      state.at = state.good = now();
    } catch {
      state.at = now() - MIN / 2; /* prices are optional: asked again in 30 seconds, the balances show meanwhile */
    }
    return state.data;
  }
  return {
    state,
    read: () => {
      if (now() - state.at < MIN) return Promise.resolve(state.data);
      job =
        job ||
        ask().finally(() => {
          job = null;
        });
      return job;
    },
  };
}
module.exports = { makePrices };
