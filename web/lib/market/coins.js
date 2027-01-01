'use strict';
// What the coin of a network was worth in dollars at any moment of the last weeks: the exchanges read on a blockchain are paid in it (lib/market/chain.js). From the public candles of
// Coinbase: every 5 minutes for a day, every hour for twelve days, every 6 hours before that. Between two of them, the price is placed in proportion.
const LEVELS = [
  { s: 300, keep: 45_000 },
  { s: 3600, keep: 10 * 60_000 },
  { s: 21_600, keep: 3_600_000 },
];
const MOST = 300; // candles that they give at once
function makeCoins({ fetchImpl = fetch, now = () => Date.now(), base = 'https://api.exchange.coinbase.com' } = {}) {
  const kept = new Map();
  const jobs = new Map();
  /** [[moment, dollars]], the oldest first: the price at the end of each candle */
  function level(asset, l) {
    const k = `${asset}|${l.s}`;
    const h = kept.get(k);
    if (h && now() - h.at < l.keep) return Promise.resolve(h.v);
    if (jobs.has(k)) return jobs.get(k);
    const p = (async () => {
      const end = now();
      const start = end - (MOST - 1) * l.s * 1000;
      const r = await fetchImpl(
        `${base}/products/${encodeURIComponent(asset)}-USD/candles?granularity=${l.s}&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`,
        { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json', 'User-Agent': 'fortwallet' } }
      );
      const j = r.ok ? await r.json() : null;
      if (!Array.isArray(j) || !j.length) throw new Error('no price');
      const v = j
        .map((x) => [Math.min(now(), (Number(x[0]) + l.s) * 1000), Number(x[4])])
        .filter((x) => x[1] > 0)
        .sort((a, b) => a[0] - b[0]);
      if (!v.length) throw new Error('no price');
      kept.set(k, { at: now(), v });
      return v;
    })()
      .catch((e) => {
        if (h) return h.v;
        throw e;
      })
      .finally(() => jobs.delete(k));
    jobs.set(k, p);
    return p;
  }
  const place = (l, t) => {
    let lo = 0;
    let hi = l.length - 1;
    if (t >= l[hi][0]) return l[hi][1];
    if (t <= l[0][0]) return l[0][1];
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (l[m][0] <= t) lo = m;
      else hi = m;
    }
    const [a, x] = l[lo];
    const [b, y] = l[hi];
    return x + ((y - x) * (t - a)) / (b - a);
  };
  /** (coin) -> f(moment) -> dollars. The finest candles that go back far enough */
  return async function coin(asset) {
    const l = (await Promise.all(LEVELS.map((x) => level(asset, x).catch(() => null)))).filter(Boolean);
    if (!l.length) throw new Error('no price');
    return (t) => place(l.find((x) => x[0][0] <= t) || l[l.length - 1], t);
  };
}
module.exports = { makeCoins };
