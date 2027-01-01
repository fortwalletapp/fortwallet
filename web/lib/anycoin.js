'use strict';
// What a token is, on any network: its symbol, its decimals, its price when somebody buys it, and whether it can go in a pocket. For the pockets (lib/pockets.js, lib/claims.js), that hold
// whatever somebody has in their wallet, the young tokens included. Ethereum-type networks: the same reading as the token locker (lib/locks.js). Solana: read here, for the two token programs.
//   - A stranger chooses the name of a token: one that sends people to a site is never repeated (`ad`), one that passes for a famous token is said (`fake`).
//   - `why`: it cannot go in a pocket. 'tax' (a part of each transfer is lost), 'still' (it cannot be sent), 'hook' (another program decides), 'frozen' (each account opens frozen).
const X = require('../shared/solana-xpay');
const { readMeta, AD } = require('./cleanup');
const { FAMOUS } = require('./locks');
const { clean } = require('./moves');
const { bare } = require('./lookalike');
const SOL = 501;
const MIN = 60_000;
const enc = new TextEncoder();
const META = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

/** a token of Solana, from the bytes of its account: { decimals, tp, why, name, symbol }. null: this is not one */
function readMint(a) {
  if (!a || !a.data || ![X.TOKEN, X.TOKEN22].includes(a.owner) || a.data.length < 82 || a.data[45] !== 1) return null;
  const d = a.data;
  const o = { decimals: d[44], tp: a.owner, why: null, name: '', symbol: '' };
  if (a.owner === X.TOKEN) return d.length === 82 ? o : null;
  if (d.length === 82) return o;
  if (d.length < 166 || d[165] !== 1) return null;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  for (let i = 166; i + 4 <= d.length;) {
    const kind = v.getUint16(i, true);
    const n = v.getUint16(i + 2, true);
    const at = i + 4;
    if (!kind || at + n > d.length) break;
    if (kind === 1) {
      const bps = n >= 108 ? Math.max(v.getUint16(at + 88, true), v.getUint16(at + 106, true)) : 1;
      if (bps > 0) o.why = 'tax';
    } else if (kind === 9) o.why = 'still';
    else if (kind === 14 && n >= 64 && d.slice(at + 32, at + 64).some((x) => x)) o.why = 'hook';
    else if (kind === 6 && d[at] === 2) o.why = 'frozen';
    else if (kind === 19) {
      let k = at + 64;
      const text = () => {
        if (k + 4 > at + n) return '';
        const l = v.getUint32(k, true);
        k += 4;
        if (l > 200 || k + l > at + n) {
          k = at + n;
          return '';
        }
        const s = new TextDecoder().decode(d.slice(k, k + l));
        k += l;
        return s;
      };
      o.name = text();
      o.symbol = text();
    }
    i = at + n;
  }
  return o;
}

/** heads(chainId, [address]): the prices of lib/market/feeds.js, or null */
function makeAnycoin({
  locks,
  chainById,
  solana = null /* the network */,
  sol = null /* lib/xpay/solana.js */,
  coinUsd,
  heads = null,
  now = () => Date.now(),
}) {
  const kept = new Map();
  const keep = (k, v) => {
    if (kept.size > 4000) kept.clear();
    kept.set(k, { t: now(), v });
    return v;
  };
  /** { token, symbol, name, decimals, usd, sure, fake, ad, tp, why }, or null: there is no token there. Throws when the network does not answer */
  async function of(id, token) {
    const chain = id === SOL ? solana : chainById(id);
    if (!chain) return null;
    if (token === 'native')
      return {
        token,
        symbol: chain.symbol,
        name: chain.name,
        decimals: id === SOL ? 9 : 18,
        usd: await coinUsd(chain).catch(() => null),
        sure: true,
      };
    if (id !== SOL) {
      const t = await locks.thing(id, token);
      return (
        t && {
          token: t.address,
          symbol: t.symbol,
          name: t.name,
          decimals: t.decimals,
          usd: t.usd,
          sure: !!t.sure,
          ours: !!t.ours,
          ...(t.fake ? { fake: true } : {}),
          ...(t.ad ? { ad: true } : {}),
        }
      );
    }
    if (!sol || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(token)) return null;
    const k = `s|${token}`;
    const h = kept.get(k);
    if (h && now() - h.t < MIN) return h.v;
    const place = X.derive([enc.encode('metadata'), X.raw(META), X.raw(token)], META);
    const [a, m] = await sol.many([token, place]);
    const r = readMint(a);
    if (!r) return keep(k, null);
    const list = (solana.tokens || []).find((x) => x.mint === token);
    const meta = m && m.owner === META ? readMeta(m.data) : null;
    const raw = [r.symbol || (meta && meta.symbol) || '', r.name || (meta && meta.name) || ''];
    const ad = !list && raw.some((x) => AD.test(x));
    const head = heads
      ? await heads(SOL, [token])
          .then((x) => x.get(token))
          .catch(() => null)
      : null;
    const symbol = list ? list.symbol : ad ? '' : clean(raw[0] || (head && head.symbol) || '').slice(0, 12);
    const name = list || ad ? '' : clean(raw[1]).slice(0, 40);
    const fake = !list && [symbol, name].some((x) => x && FAMOUS.has(bare(x)));
    return keep(k, {
      token,
      symbol: symbol || 'TOKEN',
      name: name === symbol ? '' : name,
      decimals: r.decimals,
      usd: list && list.symbol === 'USDC' ? 1 : head && head.usd > 0 ? head.usd : null,
      sure: !!list,
      tp: r.tp === X.TOKEN22 ? 22 : 0,
      ...(r.why ? { why: r.why } : {}),
      ...(fake ? { fake: true } : {}),
      ...(ad ? { ad: true } : {}),
    });
  }
  return { of };
}
const WHY = {
  tax: 'This token takes a part of each transfer: it cannot go in a pocket.',
  still: 'This token cannot be sent to anybody.',
  hook: 'Another program decides on each transfer of this token: it cannot go in a pocket.',
  frozen: 'Each account of this token opens frozen: it cannot go in a pocket.',
};
module.exports = { makeAnycoin, readMint, WHY, same };
