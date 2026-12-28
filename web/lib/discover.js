'use strict';
// Discover: the tokens people trade the most right now, per network (GeckoTerminal's trending pools). A token appears only with
// real liquidity and volume, and after the "can it be sold again?" check (lib/trap.js): the ones that look like traps are left
// out, and counted. Trending is not a recommendation, and the page says so.
const GT = require('./gecko-networks.json');
const { MONEY } = require('./pnl');
const EVERY = 5 * 60_000;
const MIN_LIQ = 20_000;
const MIN_VOL = 20_000;
const MAX = 12;
function makeDiscover({
  chainById,
  trap,
  exchanges = () => null,
  coinUsd = async () => null,
  fetchImpl = fetch,
  now = () => Date.now(),
  gap = 2200,
}) {
  const cache = new Map();
  let line = Promise.resolve();
  let last = 0;
  // one question at a time, spaced out: the free service accepts about 30 a minute
  const get = (url) => {
    const p = line.then(async () => {
      const wait = gap - (now() - last);
      if (wait > 0)
        await new Promise((r) => {
          setTimeout(r, wait);
        });
      last = now();
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 9000);
      try {
        const r = await fetchImpl(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
        if (r.status === 429) last = now() + 8000;
        /* too many questions: the next one waits */ return r.ok ? await r.json() : null;
      } catch {
        return null;
      } finally {
        clearTimeout(t);
      }
    });
    line = p.catch(() => {});
    return p;
  };
  async function load(id) {
    const j = await get(`https://api.geckoterminal.com/api/v2/networks/${GT[id]}/trending_pools?include=base_token&page=1`);
    if (!j || !Array.isArray(j.data)) throw new Error('no answer');
    const tok = new Map((j.included || []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes]));
    const seen = new Set();
    const list = [];
    for (const p of j.data) {
      const a = p.attributes || {};
      const t = tok.get((((p.relationships || {}).base_token || {}).data || {}).id);
      if (!t || !t.address) continue;
      const key = id === 501 ? t.address : t.address.toLowerCase();
      const ok = id === 501 ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key) : /^0x[0-9a-f]{40}$/.test(key);
      const liq = Number(a.reserve_in_usd) || 0;
      const vol = Number((a.volume_usd || {}).h24) || 0;
      const usd = Number(a.base_token_price_usd) || 0;
      if (!ok || seen.has(key) || MONEY.test(t.symbol || '') || /^0x0{40}$/.test(key) || liq < MIN_LIQ || vol < MIN_VOL || !(usd > 0))
        continue;
      seen.add(key);
      const clean = (s, n) =>
        String(s || '')
          .replace(/[\u0000-\u001f<>]/g, '')
          .slice(0, n);
      const tx = (a.transactions || {}).h24 || {};
      list.push({
        address: t.address,
        symbol: clean(t.symbol, 20) || '?',
        name: clean(t.name, 50),
        usd,
        change: Number((a.price_change_percentage || {}).h24) || 0,
        liq,
        vol,
        buyers: Number(tx.buyers) || 0,
        sellers: Number(tx.sellers) || 0,
        bornAt: Date.parse(a.pool_created_at) || null,
      });
      if (list.length === MAX) break;
    }
    const chain = chainById(id);
    const usd = await coinUsd(chain).catch(() => null);
    let traps = 0;
    const out = [];
    const checks = await Promise.all(
      list.map((t) =>
        trap
          .check({ chain, exchanges: exchanges(chain), token: id === 501 ? t.address : t.address.toLowerCase(), coinUsd: usd })
          .catch(() => ({ level: 'unknown', notes: [] }))
      )
    );
    list.forEach((t, i) => {
      if (['trap', 'danger'].includes(checks[i].level)) traps += 1;
      else out.push({ ...t, check: checks[i] });
    });
    return { list: out, traps, at: now() };
  }
  /** what we have, refreshed in the background when it is old; waits only the first time */
  async function read(id) {
    if (!Object.hasOwn(GT, id) || !chainById(id)) return { list: [], traps: 0, at: 0, covered: false };
    const h = cache.get(id) || {};
    cache.set(id, h);
    if (!h.running && (!h.v || now() - h.v.at > EVERY) && now() - (h.tried || 0) > 20_000) {
      h.tried = now();
      h.running = load(id)
        .then((v) => {
          h.v = v;
        })
        .catch(() => {})
        .finally(() => {
          h.running = null;
        });
    }
    if (!h.v && h.running)
      await Promise.race([
        h.running,
        new Promise((r) => {
          setTimeout(r, 20_000);
        }),
      ]);
    return { ...(h.v || { list: [], traps: 0, at: 0 }), covered: true };
  }
  return { read };
}
module.exports = { makeDiscover };
