'use strict';
// The tokens that people name in the chat: $FORT, or the address of a contract. Each one becomes a small card with its price and what it did in 24 hours, as the numbers are now.
//   - The name of a token belongs to nobody: anyone can make another "FORT" or another "PEPE". So a name is ours first, then one of the big coins, as Hyperliquid prices them (a list that
//     nobody can add himself to), then the token of that very name that has the most money behind it; under LEAST dollars there is no card at all. The card says on which network it is.
//   - An address is that token, or nothing. An address that is not a token is the wallet of somebody: the chat does not take it ("send it here" is how thieves work).
const L = require('../public/js/talklib');
const LEAST = 20_000;
const MIN = 60_000;
const COINS = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  XRP: 'XRP',
  BNB: 'BNB',
  DOGE: 'Dogecoin',
  ADA: 'Cardano',
  TRX: 'TRON',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  SUI: 'Sui',
  TON: 'Toncoin',
  DOT: 'Polkadot',
  LTC: 'Litecoin',
  BCH: 'Bitcoin Cash',
  HYPE: 'Hyperliquid',
  UNI: 'Uniswap',
  NEAR: 'NEAR',
  APT: 'Aptos',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  AAVE: 'Aave',
  POL: 'Polygon',
  ATOM: 'Cosmos',
  FIL: 'Filecoin',
  ICP: 'Internet Computer',
  XLM: 'Stellar',
  ETC: 'Ethereum Classic',
  TAO: 'Bittensor',
  ZEC: 'Zcash',
  XMR: 'Monero',
};

/** feeds: lib/market/feeds.js. tape: async () => Map coin -> { usd, ch }. ours: our token */
function makeMentions({
  feeds = () => null,
  tape = async () => new Map(),
  ours = () => null,
  keyOf = String,
  nameOf = () => '',
  now = Date.now,
}) {
  const known = new Map();
  const TEN = 10 * MIN;
  const keep = (k, v, ms) => {
    if (known.size > 3000) known.delete(known.keys().next().value);
    known.set(k, { v, till: now() + ms });
    return v;
  };
  const low = (id, a) => (id === 501 ? String(a) : String(a).toLowerCase());
  const card = (x) => ({
    k: `${x.c}:${x.a}`,
    c: x.c,
    a: x.a,
    s: x.s,
    n: x.n || '',
    usd: x.usd ?? null,
    ch: x.ch ?? null,
    on: nameOf(x.c),
    to: `/market/${keyOf(x.c)}/${x.a}`,
  });
  async function seek(ref) {
    const f = feeds();
    const kind = L.kind(ref);
    const own = ours();
    if (kind === 'sym') {
      const s = ref.slice(1).toUpperCase();
      if (own && s === String(own.symbol).toUpperCase()) {
        const h = f && (await f.head(own.chainId, low(own.chainId, own.address)).catch(() => null));
        return card({
          c: own.chainId,
          a: low(own.chainId, own.address),
          s: own.symbol,
          n: h ? h.name : '',
          usd: h ? h.usd : null,
          ch: h ? h.change.h24 : null,
        });
      }
      if (COINS[s]) {
        const p = (await tape().catch(() => new Map())).get(s);
        if (p && p.usd > 0) return { k: `px:${s}`, c: 0, a: s, s, n: COINS[s], usd: p.usd, ch: p.ch ?? null, on: '', to: `/perps?c=${s}` };
      }
      if (!f) return null;
      const l = await f.find(s);
      const x = l
        .filter((y) => String(y.s).replace(/^\$/, '').toUpperCase() === s && (y.liq || 0) >= LEAST)
        .sort((a, b) => (b.liq || 0) - (a.liq || 0))[0];
      return x ? card(x) : null;
    }
    if (own && kind === 'evm' && low(own.chainId, own.address) === ref.toLowerCase()) return seek(`$${own.symbol}`);
    if (!f) return null;
    const l = await f.find(kind === 'evm' ? ref.toLowerCase() : ref);
    return l.length ? card(l[0]) : null;
  }
  /** a mention -> its card, or null. A market that does not answer is not an answer: it throws */
  async function look(ref) {
    const k = L.key(ref);
    const h = known.get(k);
    if (h && h.till > now()) return h.v;
    const v = await seek(ref);
    return keep(k, v, v ? TEN : MIN);
  }
  /** the numbers of now, for the cards on the screen. keys: '4663:0x...', 'px:BTC' -> { key: [usd, ch] } */
  async function prices(keys) {
    const out = {};
    const by = new Map();
    let coins = null;
    for (const k of keys) {
      const [c, a] = String(k).split(':');
      if (c === 'px') {
        coins = coins || (await tape().catch(() => new Map()));
        const p = coins.get(a);
        if (p) out[k] = [p.usd, p.ch ?? null];
      } else if (/^\d{1,9}$/.test(c) && a) by.set(Number(c), [...(by.get(Number(c)) || []), a]);
    }
    const f = feeds();
    if (f)
      await Promise.all(
        [...by].map(async ([c, l]) => {
          if (!f.usable(c)) return;
          const m = await f.heads(c, l).catch(() => new Map());
          for (const a of l) {
            const h = m.get(a) || m.get(low(c, a));
            if (h) out[`${c}:${a}`] = [h.usd, h.change.h24 ?? null];
          }
        })
      );
    return out;
  }
  return { look, prices };
}
module.exports = { makeMentions, COINS, LEAST };
