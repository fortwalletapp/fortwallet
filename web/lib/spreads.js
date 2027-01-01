'use strict';
// The same coin at two prices: what the exchanges publish at this second, and what would really be left of it (lib/opps.js). Free public addresses only, no key and no account.
//   - A large gap is almost never a gift. Either the two tickers are two different tokens, or nobody can take the coin out of one of the two places. So a coin counts as the same one only
//     when both exchanges give the same contract address, or when it is the own coin of the same network, and only while one lets it out and the other lets it in.
//   - The price is the one that somebody pays now: the order book is walked for the amount, on both sides. The fees of both exchanges and the one of the withdrawal are taken away.
//   - An exchange that does not publish the price of its withdrawals gets the highest one that another asks for the same coin on the same network, and the page says that it is a guess.
//   - It is a photograph. The coin travels for some minutes, and the price moves meanwhile: the page says so.
const { buy, sell, gap } = require('../public/js/opplib');
const MIN = 60_000;
const low = (s) => String(s || '').toLowerCase();
const num = (x) => {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
};
/** the networks under one name, whatever each exchange calls them */
const NETS = [
  ['Ethereum', /^(eth|erc20|erc-20|ethereum|ether|eth\/erc20)$/],
  ['BNB Chain', /^(bsc|bep20|bep20\(bsc\)|bnb smart chain|binance smart chain|bep-20|bnb)$/],
  ['Solana', /^(sol|solana|spl)$/],
  ['Base', /^(base|baseevm|base mainnet)$/],
  ['Arbitrum', /^(arb|arbi|arbone|arbevm|arbitrum|arbitrumone|arbitrum one|arbitrum-one)$/],
  ['Polygon', /^(matic|polygon|prc20|pol|polygon pos)$/],
  ['OP Mainnet', /^(op|optimism|opeth|op mainnet)$/],
  ['Avalanche', /^(avax|avaxc|avaxc-chain|cavax|c-chain|avax c-chain|avalanche c-chain|avalanche)$/],
  ['Tron', /^(trx|trc20|tron)$/],
  ['Bitcoin', /^(btc|bitcoin)$/],
  ['XRP Ledger', /^(xrp|ripple|xrpl)$/],
  ['Dogecoin', /^(doge|dogecoin)$/],
  ['Litecoin', /^(ltc|litecoin)$/],
  ['Cardano', /^(ada|cardano)$/],
  ['TON', /^(ton|toncoin)$/],
  ['Sui', /^(sui)$/],
  ['Aptos', /^(apt|aptos)$/],
  ['Near', /^(near)$/],
  ['Polkadot', /^(dot|polkadot|dotassethub)$/],
  ['Cosmos', /^(atom|cosmos)$/],
  ['Stellar', /^(xlm|stellar)$/],
  ['Bitcoin Cash', /^(bch)$/],
  ['Robinhood Chain', /^(robinhood|robinhoodchain|robinhood chain|hood)$/],
];
const netOf = (...names) => {
  for (const x of names) {
    const n = low(x).trim();
    const f = NETS.find(([, re]) => re.test(n));
    if (f) return f[0];
  }
  return null;
};
const contractOf = (c) => {
  const s = String(c || '').trim();
  return /^0x[0-9a-fA-F]{40}$/.test(s) ? low(s) : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) ? s : '';
};

/** what a new account pays to buy or to sell at once, in percent of the trade. Read on 29 Dec 2026; it changes with the country and the volume, and the page says so */
const VENUES = {
  binance: {
    name: 'Binance',
    fee: 0.1,
    site: 'https://www.binance.com',
    tick: 'https://data-api.binance.vision/api/v3/ticker/bookTicker',
    read: (j) => j.map((x) => [x.symbol, x.bidPrice, x.askPrice]),
    book: (s) => `https://data-api.binance.vision/api/v3/depth?symbol=${s}&limit=20`,
    levels: (j) => j,
  },
  okx: {
    name: 'OKX',
    fee: 0.1,
    site: 'https://www.okx.com',
    tick: 'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
    read: (j) => j.data.map((x) => [x.instId, x.bidPx, x.askPx, num(x.volCcy24h)]),
    book: (s) => `https://www.okx.com/api/v5/market/books?instId=${s}&sz=20`,
    levels: (j) => j.data[0],
  },
  kucoin: {
    name: 'KuCoin',
    fee: 0.1,
    site: 'https://www.kucoin.com',
    tick: 'https://api.kucoin.com/api/v1/market/allTickers',
    read: (j) => j.data.ticker.map((x) => [x.symbol, x.buy, x.sell, num(x.volValue)]),
    book: (s) => `https://api.kucoin.com/api/v1/market/orderbook/level2_20?symbol=${s}`,
    levels: (j) => j.data,
    coins: 'https://api.kucoin.com/api/v3/currencies',
    nets: (j) =>
      j.data.map((x) => [
        x.currency,
        (x.chains || []).map((c) => ({
          net: netOf(c.chainName, c.chainId),
          at: contractOf(c.contractAddress),
          out: c.isWithdrawEnabled === true,
          in: c.isDepositEnabled === true,
          fee: num(c.withdrawalMinFee),
          least: num(c.withdrawalMinSize),
        })),
      ]),
  },
  bitget: {
    name: 'Bitget',
    fee: 0.1,
    site: 'https://www.bitget.com',
    tick: 'https://api.bitget.com/api/v2/spot/market/tickers',
    read: (j) => j.data.map((x) => [x.symbol, x.bidPr, x.askPr, num(x.usdtVolume)]),
    book: (s) => `https://api.bitget.com/api/v2/spot/market/orderbook?symbol=${s}&limit=20`,
    levels: (j) => j.data,
    coins: 'https://api.bitget.com/api/v2/spot/public/coins',
    nets: (j) =>
      j.data.map((x) => [
        x.coin,
        (x.chains || []).map((c) => ({
          net: netOf(c.chain),
          at: contractOf(c.contractAddress),
          out: String(c.withdrawable) === 'true',
          in: String(c.rechargeable) === 'true',
          fee: num(c.withdrawFee),
          least: num(c.minWithdrawAmount),
        })),
      ]),
  },
  gate: {
    name: 'Gate',
    fee: 0.1,
    site: 'https://www.gate.com',
    tick: 'https://api.gateio.ws/api/v4/spot/tickers',
    read: (j) => j.map((x) => [x.currency_pair, x.highest_bid, x.lowest_ask, num(x.quote_volume)]),
    book: (s) => `https://api.gateio.ws/api/v4/spot/order_book?currency_pair=${s}&limit=20`,
    levels: (j) => j,
    coins: 'https://api.gateio.ws/api/v4/spot/currencies',
    nets: (j) =>
      j
        .filter((x) => !x.delisted && !x.trade_disabled)
        .map((x) => [
          x.currency,
          (x.chains || []).map((c) => ({
            net: netOf(c.name),
            at: contractOf(c.addr),
            out: c.withdraw_disabled === false && !c.withdraw_delayed,
            in: c.deposit_disabled === false,
            fee: null,
          })),
        ]),
  },
  htx: {
    name: 'HTX',
    fee: 0.2,
    site: 'https://www.htx.com',
    tick: 'https://api.huobi.pro/market/tickers',
    read: (j) => j.data.map((x) => [String(x.symbol).toUpperCase(), x.bid, x.ask, num(x.vol)]),
    book: (s) => `https://api.huobi.pro/market/depth?symbol=${low(s)}&type=step0&depth=20`,
    levels: (j) => j.tick,
    coins: 'https://api.huobi.pro/v2/reference/currencies',
    nets: (j) =>
      j.data
        .filter((x) => x.instStatus === 'normal')
        .map((x) => [
          String(x.currency).toUpperCase(),
          (x.chains || []).map((c) => ({
            net: netOf(c.displayName, c.baseChain, c.chain),
            at: contractOf(c.contractAddress),
            out: c.withdrawStatus === 'allowed',
            in: c.depositStatus === 'allowed',
            fee: c.transactFeeWithdraw !== undefined ? num(c.transactFeeWithdraw) : null,
            least: num(c.minWithdrawAmt),
          })),
        ]),
  },
  mexc: {
    name: 'MEXC',
    fee: 0.05,
    site: 'https://www.mexc.com',
    tick: 'https://api.mexc.com/api/v3/ticker/bookTicker',
    read: (j) => j.map((x) => [x.symbol, x.bidPrice, x.askPrice]),
    book: (s) => `https://api.mexc.com/api/v3/depth?symbol=${s}&limit=20`,
    levels: (j) => j,
  },
  coinbase: {
    name: 'Coinbase',
    fee: 0.9,
    site: 'https://www.coinbase.com',
    coins: 'https://api.exchange.coinbase.com/currencies',
    nets: (j) =>
      j
        .filter((x) => x.status === 'online')
        .map((x) => [
          x.id,
          (x.supported_networks || []).map((c) => ({
            net: netOf(c.id, c.name),
            at: contractOf(c.contract_address),
            out: c.status === 'online',
            in: c.status === 'online',
            fee: null,
          })),
        ]),
  },
  kraken: { name: 'Kraken', fee: 0.8, site: 'https://www.kraken.com' },
  dex: { name: 'DEX', fee: 0.75, site: '' }, // a swap in Fort Wallet: our fee and the one of our providers
};
/** a decentralised exchange: the network, its name at DexScreener, the key of our own trading page, and one transaction in dollars */
const DEX = {
  Ethereum: ['ethereum', 'ethereum', 0.8],
  Base: ['base', 'base', 0.02],
  'BNB Chain': ['bsc', 'bsc', 0.04],
  Arbitrum: ['arbitrum', 'arbitrum', 0.03],
  Solana: ['solana', 'solana', 0.01],
  'Robinhood Chain': ['robinhood', 'robinhood', 0.02],
};
const POOL = 0.003; // what a pool keeps
/** a pool as an order book: two equal piles, whose product never changes. Often a little worse than the truth: better than the contrary */
function pile(px, liq) {
  const coins = liq / 2 / px;
  const cash = liq / 2;
  const asks = [];
  const bids = [];
  let c = coins;
  let d = cash;
  const step = cash / 400;
  for (let i = 0; i < 24; i += 1) {
    const n = c - (coins * cash) / (d + step);
    asks.push([(step / n) * (1 + POOL), n]);
    c -= n;
    d += step;
  }
  c = coins;
  d = cash;
  for (let i = 0; i < 24; i += 1) {
    const n = coins / 400;
    const m = d - (coins * cash) / (c + n);
    bids.push([(m / n) * (1 - POOL), n]);
    c += n;
    d -= m;
  }
  return { asks, bids };
}
const PAIR = /^([A-Z0-9]{1,15}?)[-_/]?(USDT)$/;
const SKIP = /^(USDT|USDC|USD|DAI|FDUSD|TUSD|USDE|USDG|PYUSD|EUR|GBP|USD1|RLUSD|USDD|BUSD|USTC)$|(\d[LS]|UP|DOWN|BULL|BEAR)$/;
const STILL = 0.12; // a gap above 12%: nobody would leave it there, something is wrong

/** the way between two exchanges: a network that both use for the very same coin, open on both sides. The cheapest to leave */
function wayOf(from, to) {
  let best = null;
  for (const a of from) {
    if (!a.net || !a.out) continue;
    for (const b of to) {
      if (b.net !== a.net || !b.in) continue;
      if (a.at || b.at ? !(a.at && a.at === b.at) : false) continue;
      const w = { net: a.net, at: a.at, fee: a.fee, least: a.least || 0 };
      if (!best || (w.fee !== null && (best.fee === null || w.fee < best.fee))) best = w;
    }
  }
  return best;
}
/** what is left at the end, for a budget: see public/js/opplib.js */
const result = (x, budget) => gap({ ...x, fa: VENUES[x.from].fee, fb: VENUES[x.to].fee }, budget);

function makeSpreads({
  fetchImpl = fetch,
  now = () => Date.now(),
  venues = Object.keys(VENUES).filter((v) => VENUES[v].tick),
  most = 14,
  sleep = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    }),
}) {
  const get = async (u, ms = 12_000) => {
    const r = await fetchImpl(u, { signal: AbortSignal.timeout(ms), headers: { Accept: 'application/json', 'User-Agent': 'fortwallet' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };
  const lasting = new Map();
  /* since when a gap is there: one that stays usually hides a reason */ const nets = new Map();
  const state = new Map();
  let last = { at: 0, list: [], seen: 0, pairs: 0 };
  let job = null;
  async function networks(v) {
    const V = VENUES[v];
    const h = nets.get(v);
    if (!V.coins || (h && now() - h.at < 20 * MIN)) return;
    try {
      nets.set(v, { at: now(), by: new Map(V.nets(await get(V.coins, 25_000))) });
    } catch {
      if (h) h.at = now() - 15 * MIN;
    }
  }
  /** every price of an exchange, in dollars of Tether: COIN -> { bid, ask, vol, pair } */
  async function prices(v) {
    const V = VENUES[v];
    const out = new Map();
    try {
      for (const [s, b, a, vol] of V.read(await get(V.tick))) {
        const m = PAIR.exec(String(s));
        const bid = num(b);
        const ask = num(a);
        if (!m || SKIP.test(m[1]) || !(bid > 0) || !(ask >= bid) || ask / bid > 1.05) continue;
        out.set(m[1], { bid, ask, vol: vol === undefined ? null : vol, pair: s });
      }
      state.set(v, { ok: true, at: now(), n: out.size });
    } catch (e) {
      state.set(v, { ok: false, at: now(), n: 0, why: e.message });
    }
    return out;
  }
  async function book(v, pair) {
    const V = VENUES[v];
    const l = V.levels(await get(V.book(pair), 6000));
    return {
      asks: (l.asks || []).slice(0, 20).map((x) => [num(x[0]), num(x[1])]),
      bids: (l.bids || []).slice(0, 20).map((x) => [num(x[0]), num(x[1])]),
    };
  }
  async function look() {
    await Promise.all(venues.map(networks));
    const all = await Promise.all(venues.map(prices));
    const found = [];
    const coins = new Map();
    venues.forEach((v, i) => {
      for (const [c, p] of all[i]) coins.set(c, [...(coins.get(c) || []), { v, ...p }]);
    });
    let pairs = 0;
    const ways = (v, c) => {
      const h = nets.get(v);
      return h ? h.by.get(c) || null : null;
    };
    for (const [c, l] of coins) {
      if (l.length < 2) continue;
      for (const a of l)
        for (const b of l) {
          if (a.v === b.v) continue;
          pairs += 1;
          const wide = b.bid / a.ask - 1;
          if (wide <= 0 || wide > STILL || (a.vol !== null && a.vol < 20_000) || (b.vol !== null && b.vol < 20_000)) continue;
          const [x, y] = [ways(a.v, c), ways(b.v, c)];
          if (!x || !y) continue;
          const way = wayOf(x, y);
          if (!way) continue;
          if (way.fee === null) {
            const like = venues
              .map((v) => ((ways(v, c) || []).find((n) => n.net === way.net && n.at === way.at && n.fee) || {}).fee)
              .filter(Boolean);
            way.fee = like.length ? Math.max(...like) : null;
            way.about = true;
          }
          const fees = (VENUES[a.v].fee + VENUES[b.v].fee) / 100;
          found.push({
            coin: c,
            from: a.v,
            to: b.v,
            ask: a.ask,
            bid: b.bid,
            gap: wide * 100,
            way,
            left: wide - fees - ((way.fee || 0) * a.ask) / 300,
            pairs: [a.pair, b.pair],
            vol: Math.min(a.vol ?? Infinity, b.vol ?? Infinity),
          });
        }
    }
    found.sort((a, b) => b.left - a.left);
    const kept = [];
    const by = new Map();
    for (const f of found) {
      const n = by.get(f.coin) || 0;
      if (n >= 2) continue;
      by.set(f.coin, n + 1);
      kept.push(f);
      if (kept.length >= most) break;
    }
    const list = [];
    for (let i = 0; i < kept.length; i += 4) {
      list.push(
        ...(
          await Promise.all(
            kept.slice(i, i + 4).map(async (f) => {
              try {
                const [a, b] = await Promise.all([book(f.from, f.pairs[0]), book(f.to, f.pairs[1])]);
                const { pairs: gone, left, ...x } = f;
                void gone;
                void left;
                return a.asks.length && b.bids.length
                  ? { ...x, vol: Number.isFinite(f.vol) ? Math.round(f.vol) : null, asks: a.asks, bids: b.bids, at: now() }
                  : null;
              } catch {
                return null;
              }
            })
          )
        ).filter(Boolean)
      );
      if (i + 4 < kept.length) await sleep(150);
    }
    list.push(...(await look2(all, coins).catch(() => [])));
    for (const [k, h] of lasting) if (now() - h.last > 20 * MIN) lasting.delete(k);
    for (const x of list) {
      const k = `${x.coin}|${x.from}|${x.to}`;
      const h = lasting.get(k) || { first: now() };
      h.last = now();
      lasting.set(k, h);
      x.since = h.first;
    }
    last = {
      at: now(),
      list: list.sort((a, b) => score(b) - score(a)),
      seen: [...coins.values()].filter((l) => l.length > 1).length,
      pairs,
    };
    return last;
  }
  // ---- the pools of the blockchains, beside the exchanges ----
  let turn = 0;
  const pools = new Map(); // net|contract -> { px, liq, at }
  async function look2(all, coins) {
    const want = [];
    for (const v of venues) {
      const h = nets.get(v);
      if (!h) continue;
      const at = all[venues.indexOf(v)];
      for (const [c, p] of at) {
        if (p.vol === null || p.vol < 50_000) continue;
        for (const n of h.by.get(c) || []) if (n.at && DEX[n.net] && (n.in || n.out)) want.push({ c, v, p, n });
      }
    }
    const keys = [...new Map(want.sort((a, b) => b.p.vol - a.p.vol).map((x) => [`${x.n.net}|${x.n.at}`, x.n])).values()].slice(0, 540);
    const groups = new Map();
    for (const n of keys) groups.set(n.net, [...(groups.get(n.net) || []), n.at]);
    const jobs = [];
    for (const [net, l] of groups) for (let i = 0; i < l.length; i += 30) jobs.push([net, l.slice(i, i + 30)]);
    const now8 = jobs.length <= 8 ? jobs : Array.from({ length: 8 }, (x, i) => jobs[(turn + i) % jobs.length]);
    turn += 8;
    let dollar = 1;
    try {
      const j = await get('https://api.kraken.com/0/public/Ticker?pair=USDTZUSD', 6000);
      const x = Object.values(j.result)[0];
      dollar = (num(x.a[0]) + num(x.b[0])) / 2 || 1;
    } catch {
      /* a dollar */
    }
    await Promise.all(
      now8.map(async ([net, l]) => {
        try {
          const j = await get(`https://api.dexscreener.com/tokens/v1/${DEX[net][0]}/${l.join(',')}`);
          const best = new Map();
          for (const p of Array.isArray(j) ? j : []) {
            const at = contractOf((p.baseToken || {}).address);
            const liq = num((p.liquidity || {}).usd);
            const px = num(p.priceUsd);
            if (
              !at ||
              !(px > 0) ||
              liq < 150_000 ||
              num((p.volume || {}).h24) < 50_000 ||
              !/^(USDC|USDT|WETH|ETH|WBNB|SOL|WSOL|USDG|USDC\.E|USD₮0|CBBTC)$/i.test((p.quoteToken || {}).symbol || '')
            )
              continue;
            const h = best.get(at);
            if (!h || liq > h.liq)
              best.set(at, {
                px: px / dollar,
                liq,
                dex: String(p.dexId || '')
                  .replace(/[^a-z0-9-]/gi, '')
                  .slice(0, 20),
                at: now(),
              });
          }
          for (const a of l) {
            const b = best.get(a);
            if (b) pools.set(`${net}|${a}`, b);
            else pools.delete(`${net}|${a}`);
          }
        } catch {
          /* the next time */
        }
      })
    );
    const out = [];
    for (const x of want) {
      const d = pools.get(`${x.n.net}|${x.n.at}`);
      if (!d || now() - d.at > 90_000) continue;
      const base = {
        coin: x.c,
        vol: Math.round(x.p.vol),
        dex: { net: x.n.net, name: d.dex, liq: Math.round(d.liq), url: `/market/${DEX[x.n.net][1]}/${x.n.at}` },
      };
      const up = x.p.bid / d.px - 1;
      const down = d.px / x.p.ask - 1;
      if (up > 0.012 && up < 0.08 && x.n.in)
        out.push({
          ...base,
          from: 'dex',
          to: x.v,
          ask: d.px,
          bid: x.p.bid,
          gap: up * 100,
          way: { net: x.n.net, at: x.n.at, fee: 0, least: 0 },
          fix: DEX[x.n.net][2] * 2,
          liq: d.liq,
          pair: x.p.pair,
          rank: up,
        });
      if (down > 0.012 && down < 0.08 && x.n.out && x.n.fee !== null)
        out.push({
          ...base,
          from: x.v,
          to: 'dex',
          ask: x.p.ask,
          bid: d.px,
          gap: down * 100,
          way: { net: x.n.net, at: x.n.at, fee: x.n.fee, least: x.n.least || 0 },
          fix: DEX[x.n.net][2],
          liq: d.liq,
          pair: x.p.pair,
          rank: down - (x.n.fee * x.p.ask) / 300,
        });
    }
    out.sort((a, b) => b.rank - a.rank);
    const seen = new Set();
    const kept = out
      .filter((x) => {
        if (seen.has(x.coin)) return false;
        seen.add(x.coin);
        return true;
      })
      .slice(0, 8);
    void coins;
    const list = await Promise.all(
      kept.map(async (x) => {
        try {
          const b = await book(x.from === 'dex' ? x.to : x.from, x.pair);
          const p = pile(x.from === 'dex' ? x.ask : x.bid, x.liq);
          const { pair, rank, liq, ...y } = x;
          void pair;
          void rank;
          void liq;
          return { ...y, asks: x.from === 'dex' ? p.asks : b.asks, bids: x.from === 'dex' ? b.bids : p.bids, at: now() };
        } catch {
          return null;
        }
      })
    );
    return list.filter(Boolean);
  }
  const score = (x) => {
    const r = result(x, 300);
    return r && !r.small ? r.pct : -99;
  };
  /** what is known, looked at again when it is older than this. The first one waits, the others are given the last picture meanwhile */
  function view(old = 15_000) {
    if (now() - last.at > old && !job)
      job = look()
        .catch(() => last)
        .finally(() => {
          job = null;
        });
    return last.at ? Promise.resolve(last) : job;
  }
  return { view, look, state: () => venues.map((v) => ({ venue: VENUES[v].name, ...(state.get(v) || { ok: null }) })), result };
}
module.exports = { pile, makeSpreads, VENUES, result, wayOf, buy, sell, netOf, contractOf };
