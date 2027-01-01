'use strict';
// What a blockchain says about a bet (lib/bets.js). Each answer can be read again by anybody, later, in the same place: the round of a price on Chainlink, the hour written in a block of
// Bitcoin, the coins that left an address. Nothing here is typed by a person, us included. When a source cannot be read, the bet is not guessed: it is cancelled and everybody gets the points back.
//   - Prices: Chainlink on Arbitrum. A price "at 18:00" is the last one that Chainlink had written by 18:00.
//   - A token of Robinhood Chain: its own market. The middle of eleven prices, one a minute, up to that hour: one large purchase in the last second changes nothing.
//   - Bitcoin: the blocks and the addresses, through two public explorers. Ethereum: its own blocks. The hour of a block is the one that is written in it.
const { Interface } = require('ethers');
const FEED = new Interface([
  'function latestRoundData() view returns (uint80 id,int256 answer,uint256 begun,uint256 moment,uint80 b)',
  'function getRoundData(uint80) view returns (uint80 id,int256 answer,uint256 begun,uint256 moment,uint80 b)',
]);
const E20 = new Interface(['function totalSupply() view returns (uint256)', 'function balanceOf(address) view returns (uint256)']);
const COUNT = new Interface(['function count() view returns (uint256)']);
const MIN = 60_000;
const ARB = 42161;
const SURE = 90_000;
const DEAD = '0x000000000000000000000000000000000000dEaD';
/** the prices that Chainlink writes on Arbitrum: address, decimals of the feed, group, name. Each one was read there on 29 Dec 2026 */
const ASSETS = {
  BTC: ['0x6ce185860a4963106506C203335A2910413708e9', 'crypto', 'Bitcoin'],
  ETH: ['0x639Fe6ab55C921f74e7fac1ee960C0B6293ba612', 'crypto', 'Ether'],
  SOL: ['0x24ceA4b8ce57cdA5058b924B9B9987992450590c', 'crypto', 'Solana'],
  BNB: ['0x6970460aabF80C5BE983C6b74e5D06dEDCA95D4A', 'crypto', 'BNB'],
  XRP: ['0xB4AD57B52aB9141de9926a3e0C8dc6264c2ef205', 'crypto', 'XRP'],
  ADA: ['0xD9f615A9b820225edbA2d821c4A696a0924051c6', 'crypto', 'Cardano'],
  AVAX: ['0x8bf61728eeDCE2F32c456454d87B5d6eD6150208', 'crypto', 'Avalanche'],
  LINK: ['0x86E53CF1B870786351Da77A57575e79CB55812CB', 'crypto', 'Chainlink'],
  LTC: ['0x5698690a7B7B84F6aa985ef7690A8A7288FBc9c8', 'crypto', 'Litecoin'],
  UNI: ['0x9C917083fDb403ab5ADbEC26Ee294f6EcAda2720', 'crypto', 'Uniswap'],
  AAVE: ['0xaD1d5344AaDE45F43E596773Bcc4c423EAbdD034', 'crypto', 'Aave'],
  ARB: ['0xb2A824043730FE05F3DA2efaFa1CBbe83fa548D6', 'crypto', 'Arbitrum'],
  DOGE: ['0x9A7FB1b3950837a8D9b40517626E11D4127C098C', 'meme', 'Dogecoin'],
  PEPE: ['0x02DEd5a7EDDA750E3Eb240b54437a54d57b74dBE', 'meme', 'Pepe', 18],
  SHIB: ['0x0E278D14B4bf6429dDB0a1B353e2Ae8A4e128C93', 'meme', 'Shiba Inu', 18],
  TSLA: ['0x3609baAa0a9b1f0FE4d6CC01884585d0e191C3E3', 'stock', 'Tesla'],
  NVDA: ['0x4881A4418b5F2460B21d6F08CD5aA0678a7f262F', 'stock', 'NVIDIA'],
  AAPL: ['0x8d0CC5f38f9E802475f2CFf4F9fc7000C2E1557c', 'stock', 'Apple'],
  SPY: ['0x46306F3795342117721D8DEd50fbcF6DF2b3cc10', 'stock', 'S&P 500 (SPY)'],
  XAU: ['0x1F954Dc24a49708C26E0C1777f16750B5C6d5a2c', 'world', 'Gold'],
  EUR: ['0xA14d53bC1F1c0F31B4aA3BD109344E5009051a84', 'world', 'Euro'],
  GBP: ['0x9C4424Fd84C6661F97D8d6b3fc3C1aAc2BeDd137', 'world', 'Pound'],
  JPY: ['0x3dD6e51CB9caE717d5a8778CF79A04029f9cFDF8', 'world', 'Yen'],
};
/** famous addresses of Bitcoin that sleep, or that a company uses. Public labels, repeated by the explorers for years */
const SLEEPERS = {
  satoshi: {
    name: 'Satoshi',
    at: ['12c6DSiU4Rq3P4ZxziKxzrL5LmMBrzjrJX', '12cbQLTFMXRnSzktFkuoG3eHoMeFtpTu3S'],
    line: 'Blocks 1 and 9 of Bitcoin, mined in January 2009',
  },
  gox: {
    name: 'The 80,000 bitcoins stolen from Mt. Gox',
    at: ['1FeexV6bAHb8ybZjqQMjJrcCrHGW9sb6uF'],
    line: 'They have not moved since March 2011',
  },
  binance: {
    name: 'A cold wallet of Binance',
    at: ['34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo'],
    line: 'One of the largest addresses of Bitcoin',
  },
  bitfinex: {
    name: 'The cold wallet of Bitfinex',
    at: ['bc1qgdjqv0av3q56jvd82tkdjpy7gdp9ut8tlqmgrpmv24sq90ecnvqqjwvw97'],
    line: 'One of the largest addresses of Bitcoin',
  },
};
const DOLLARS = {
  USDT: ['0xdAC17F958D2ee523a2206206994597C13D831ec7', 6, 'Tether'],
  USDC: ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6, 'Circle'],
};
const tokenKey = (a) => /^t:(\d{1,8}):(0x[0-9a-f]{40})$/.exec(String(a || ''));
const median = (l) => {
  const s = [...l].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** call(chainId, method, params) -> what a node answers. ask(chainId, [[to, abi, fn, args]]) -> several readings at once. btc: lib/btcapi.js. token(id, address) -> { list: [{ at, px }], coin } */
function makeFacts({ call, ask, btc = null, token = null, ours = () => null, places = () => ({}), now = () => Date.now() }) {
  const DP = (a) => 10 ** (ASSETS[a][3] || 8);
  const cache = new Map();
  const keep = async (k, ms, f) => {
    const h = cache.get(k);
    if (h && now() - h.at < ms) return h.v;
    const v = await f();
    if (cache.size > 2000) cache.clear();
    cache.set(k, { at: now(), v });
    return v;
  };
  const round = async (feed, id, dp) => {
    const r = FEED.decodeFunctionResult(
      'getRoundData',
      await call(ARB, 'eth_call', [{ to: feed, data: FEED.encodeFunctionData('getRoundData', [id]) }, 'latest'])
    );
    return { id: r.id, usd: Number(r.answer) / dp, at: Number(r.moment) * 1000 };
  };
  /** the last price that Chainlink had written at a moment: { usd, at, round }. null: that round cannot be found */
  async function written(a, t) {
    const feed = ASSETS[a][0];
    const dp = DP(a);
    const l = FEED.decodeFunctionResult(
      'latestRoundData',
      await call(ARB, 'eth_call', [{ to: feed, data: FEED.encodeFunctionData('latestRoundData') }, 'latest'])
    );
    let hi = { id: l.id, usd: Number(l.answer) / dp, at: Number(l.moment) * 1000 };
    const good = (r) => (r.usd > 0 && t - r.at < 4 * 86_400_000 ? { usd: r.usd, at: r.at, round: String(r.id) } : null);
    if (hi.at <= t) return good(hi);
    const floor = (hi.id >> 64n) << 64n;
    let step = 1n;
    let lo = null;
    for (;;) {
      const far = l.id - step;
      const id = far <= floor ? floor + 1n : far;
      if (id >= hi.id) return null;
      const r = await round(feed, id, dp).catch(() => null);
      if (!r || !r.at) return null;
      if (r.at <= t) {
        lo = r;
        break;
      }
      hi = r;
      step *= 4n;
      if (step > 4n ** 9n) return null;
    }
    while (hi.id - lo.id > 1n) {
      const r = await round(feed, (lo.id + hi.id) / 2n, dp);
      if (!r.at) return null;
      if (r.at <= t) lo = r;
      else hi = r;
    }
    return good(lo);
  }
  /** a token in its own market, in dollars, at a moment */
  async function traded(id, a, t) {
    const p = token && (await token(id, a, t));
    if (!p || !p.list.length) return null;
    const at = (m) => {
      let v = null;
      for (const x of p.list) {
        if (x.at > m) break;
        v = x.px;
      }
      return v;
    };
    const l = Array.from({ length: 11 }, (x, i) => at(t - i * MIN)).filter((x) => x > 0);
    if (l.length < 11) return null;
    const px = median(l);
    if (!p.coin) return { usd: px, at: t };
    const c = await written('ETH', t);
    return c ? { usd: px * c.usd, at: t, coin: c } : null;
  }
  const price = (a, t) => {
    const k = tokenKey(a);
    return k ? traded(Number(k[1]), k[2], t) : ASSETS[a] ? written(a, t) : Promise.resolve(null);
  };

  /** the last block written by a moment: { n, at, fee }. ms: the usual time between two */
  async function blockAt(id, t, ms) {
    const get = async (n) => {
      const b = await call(id, 'eth_getBlockByNumber', [n === 'latest' ? n : `0x${n.toString(16)}`, false]);
      if (!b || !b.number) throw new Error('no block');
      return { n: Number(b.number), at: Number(b.timestamp) * 1000, fee: Number(b.baseFeePerGas || 0) / 1e9 };
    };
    let hi = await get('latest');
    if (hi.at <= t) return hi;
    let lo = null;
    let back = Math.max(4, Math.ceil(((hi.at - t) / ms) * 1.1));
    while (!lo) {
      const b = await get(Math.max(0, hi.n - back));
      if (b.at <= t) lo = b;
      else {
        hi = b;
        back *= 2;
      }
    }
    while (hi.n - lo.n > 1) {
      const guess = lo.n + Math.round(((t - lo.at) / Math.max(1, hi.at - lo.at)) * (hi.n - lo.n));
      const m = await get(Math.min(hi.n - 1, Math.max(lo.n + 1, guess)));
      if (m.at <= t) lo = m;
      else hi = m;
    }
    return lo;
  }
  /** a number that a contract holds, at the block of that moment. The nodes forget old states: a little later, the present one is taken, and the block says it */
  async function held(id, ms, to, abi, fn, args, t) {
    const data = abi.encodeFunctionData(fn, args);
    const read = async (tag) => BigInt(abi.decodeFunctionResult(fn, await call(id, 'eth_call', [{ to, data }, tag]))[0]);
    const b = await blockAt(id, t, ms);
    try {
      return { v: await read(`0x${b.n.toString(16)}`), block: b.n };
    } catch {
      if (now() - t > 10 * MIN) return null;
      const l = Number(await call(id, 'eth_blockNumber', []));
      return { v: await read(`0x${l.toString(16)}`).catch(() => read('latest')), block: l };
    }
  }
  const place = (w) => {
    const c = ours();
    const p = places();
    return w === 'burned'
      ? c
        ? { id: c.chainId, to: c.address, abi: E20, fn: 'balanceOf', args: [DEAD], div: 10 ** c.decimals }
        : null
      : p[w]
        ? { id: p[w].id, to: p[w].at, abi: COUNT, fn: 'count', args: [], div: 1 }
        : null;
  };
  /** what a counter says at a moment: dollars that exist, our token destroyed, tokens launched, locks */
  async function counter(w, t) {
    if (DOLLARS[w]) {
      const h = await held(1, 12_000, DOLLARS[w][0], E20, 'totalSupply', [], t);
      return h && { v: Number(h.v / 10n ** BigInt(DOLLARS[w][1])), block: h.block };
    }
    const p = place(w);
    if (!p) return null;
    const h = await held(p.id, 250, p.to, p.abi, p.fn, p.args, t);
    return h && { v: Number(h.v) / p.div, block: h.block };
  }
  const gas = (t) => blockAt(1, t, 12_000).then((b) => ({ v: b.fee, block: b.n }));
  /** the first coins that left these addresses between two moments: { tx, at }, or { none: true } */
  async function left(w, from, to) {
    for (const a of SLEEPERS[w].at) {
      let after;
      for (let k = 0; k < 6; k += 1) {
        const l = await btc.txs(a, after);
        for (const x of l) {
          const at = x.status && x.status.confirmed ? x.status.block_time * 1000 : null;
          if (at && at > from && at <= to && (x.vin || []).some((i) => i.prevout && i.prevout.scriptpubkey_address === a))
            return { tx: x.txid, at, address: a };
        }
        const old = l.filter((x) => x.status && x.status.confirmed);
        if (l.length < 25 || !old.length || old[old.length - 1].status.block_time * 1000 <= from) break;
        after = old[old.length - 1].txid;
        if (k === 5) return null;
      }
    }
    return { none: true };
  }
  const tip = () => keep('tip', 30_000, () => btc.tip());
  const block = (h) => btc.block(h); // { height, at, bits, hash }, or null when it is not found yet

  // ---- what is shown while people play ----
  /** the prices of now, all at once: { BTC: { usd, at } } */
  const nows = () =>
    keep('nows', 12_000, async () => {
      const l = Object.keys(ASSETS);
      const r = await ask(
        ARB,
        l.map((a) => [ASSETS[a][0], FEED, 'latestRoundData'])
      );
      return Object.fromEntries(
        l
          .map((a, i) => [a, r[i] ? { usd: Number(r[i].answer) / DP(a), at: Number(r[i].moment) * 1000 } : null])
          .filter(([, x]) => x && x.usd > 0)
      );
    });
  /** what a bet looks at, now: a number, or null */
  async function live(s) {
    try {
      const p = async (a) => {
        const k = tokenKey(a);
        return k
          ? keep(`live|${a}`, 15_000, async () => {
              const x = await token(Number(k[1]), k[2], now());
              if (!x || !x.list.length) return null;
              const px = x.list[x.list.length - 1].px;
              return x.coin ? px * (await nows()).ETH.usd : px;
            })
          : ((await nows())[a] || {}).usd || null;
      };
      if (s.k === 'above' || s.k === 'up') return await p(s.a);
      if (s.k === 'duel') {
        const [a, b] = await Promise.all([p(s.a), p(s.b)]);
        return a && b ? [a, b] : null;
      }
      if (s.k === 'gas')
        return await keep(
          'gas',
          12_000,
          async () => Number((await call(1, 'eth_getBlockByNumber', ['latest', false])).baseFeePerGas) / 1e9
        );
      if (s.k === 'block' || s.k === 'hard') return (await tip()).height;
      if (s.k === 'more' || s.k === 'least') return await keep(`c|${s.w}`, 60_000, async () => (await counter(s.w, now())).v);
      return null;
    } catch {
      return null;
    }
  }
  return { price, counter, gas, left, tip, block, live, nows, blockAt, known: (w) => !!DOLLARS[w] || !!place(w) };
}
module.exports = { makeFacts, ASSETS, SLEEPERS, DOLLARS, SURE, tokenKey, DEAD, ARB };
