'use strict';
// What the platform's own token (lib/coin.js) is worth right now, in dollars, for the services that can be paid with it (lib/pockets.js).
// Two voices, and both are needed: what the routes of the Buy page really give at this instant for a few dollars, and a pool that DexScreener reads.
// Buying costs the fees of the pool and the creator's tax, so the first one is a little dearer. Anybody can make a pool that shows any price, or sell a few
// tokens below theirs: alone, neither is believed. When no pool agrees with the route, nobody pays in this token for a moment, and dollars still work.
const LOW = 0.9;
const HIGH = 1.25;
const DEEP = 1000; // route / pool: between these two they agree; dollars in a pool before it is listened to
/** pools: () -> [{ usd, deep }]. route: () -> dollars for one token, or null. live: () -> the token, or null */
function makeTokenPrice({ live, chainId = 4663, pools, route, keep = 15_000, now = () => Date.now() }) {
  let last = null;
  let asking = null;
  const good = (n) => (Number.isFinite(n) && n > 0 ? n : null);
  async function ask(t) {
    const [p, r] = await Promise.all([pools(t).catch(() => []), route(t).catch(() => null)]);
    const real = good(r);
    const l = (Array.isArray(p) ? p : []).filter((x) => x.deep >= DEEP && good(x.usd)).sort((a, b) => b.deep - a.deep);
    if (!real || !l.length) return { why: 'unknown' };
    const same = l.find((x) => real / x.usd >= LOW && real / x.usd <= HIGH);
    return same ? { usd: same.usd } : { why: 'moving' };
  }
  /** { token, symbol, decimals, usd } or { ..., why: 'moving' | 'unknown' }; null when there is no such token on this network. Asked without a network, it is the one of the token:
   *  from 30 to 31 December 2026 most callers asked so, always heard "nothing", and nobody could pay in our token outside of the pockets and the bets */
  return async function price(id = chainId) {
    const t = live();
    if (!t || t.chainId !== chainId || Number(id) !== chainId) return null;
    const base = { token: t.address, symbol: t.symbol, decimals: t.decimals };
    if (last && last.address === t.address && now() - last.at < (last.v.usd ? keep : 4000)) return { ...base, ...last.v };
    if (!asking || asking.address !== t.address) {
      const mine = { address: t.address };
      mine.job = ask(t)
        .then((v) => {
          last = { address: t.address, at: now(), v };
          return v;
        })
        .finally(() => {
          if (asking === mine) asking = null;
        });
      asking = mine;
    }
    return { ...base, ...(await asking.job) };
  };
}
/** the pools of this token on DexScreener. get(url) -> what it answers */
const dexscreener = (slug, get) => async (t) => {
  const j = await get(`https://api.dexscreener.com/tokens/v1/${slug}/${t.address}`);
  return (Array.isArray(j) ? j : [])
    .filter((p) => p && p.baseToken && String(p.baseToken.address).toLowerCase() === t.address.toLowerCase() && Number(p.priceUsd) > 0)
    .map((p) => ({ usd: Number(p.priceUsd), deep: Number((p.liquidity || {}).usd) || 0 }));
};
/** what a few dollars buy now, through the same service as the Buy page. quote(params) -> its answer */
const routed =
  (quote, { chainId, dollar, decimals = 6, spend = 2, me }) =>
  async (t) => {
    const raw = String(BigInt(spend) * 10n ** BigInt(decimals));
    const q = await quote({
      fromChain: chainId,
      toChain: chainId,
      fromToken: dollar,
      toToken: t.address,
      fromAmount: raw,
      fromAddress: me,
      toAddress: me,
      slippage: 0.1,
    });
    const a = q && q.action;
    const e = q && q.estimate;
    if (
      !a ||
      !e ||
      String(a.toToken && a.toToken.address).toLowerCase() !== t.address.toLowerCase() ||
      String(e.fromAmount) !== raw ||
      !/^\d{1,40}$/.test(String(e.toAmount))
    )
      return null;
    const n = Number(e.toAmount) / 10 ** t.decimals;
    return n > 0 ? spend / n : null;
  };
module.exports = { makeTokenPrice, dexscreener, routed };
