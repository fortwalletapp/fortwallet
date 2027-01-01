'use strict';
// Fort Perps: perpetual contracts on Hyperliquid. What the pages, the server and the tests share: how a price and a size are written, what is signed, and the sums that one reads before signing.
// The signatures were checked against those of Hyperliquid's own kit and by its test network (test/perps.test.js, tools/try-perps.js).
//   - An order is signed by the wallet itself, on this device, and goes straight from this device to Hyperliquid. Our server never sees it.
//   - Each trade by hand leaves with its stop, in the same signature.
//   - The key of an automatic bot (an "agent") can open and close positions. Hyperliquid never lets it withdraw or send money: this is a rule of the network, not a promise of ours.
(function (root, make) {
  const v = make();
  if (typeof module === 'object' && module.exports) module.exports = v;
  else root.FWPerp = v;
})(typeof self === 'undefined' ? this : self, () => {
  const E = () => (typeof module === 'object' && module.exports ? require('ethers').ethers : self.ethers);
  const MAIN = 'https://api.hyperliquid.xyz';
  const TEST = 'https://api.hyperliquid-testnet.xyz';
  const ZERO = `0x${'0'.repeat(40)}`;
  const SIGN_CHAIN = '0xa4b1';
  /* Arbitrum One: the network that the signatures of an account name */ const LEAST = 10;
  /* dollars: the smallest order of Hyperliquid */ const IN_LEAST = 5;
  /* dollars: a deposit under this can be lost */ const FEE = 0.00045;
  /* what Hyperliquid takes of an order at the market, for a new account */ const MAKER = 0.00015; /* and of one that waited in the book */
  const num = (x) => {
    const n = Number(x);
    return Number.isFinite(n) ? n : 0;
  };
  const low = (a) => String(a || '').toLowerCase();

  // ---- how numbers are written: five digits that count for a price, at most 6 - szDec after the dot; a size is always rounded down ----
  const strip = (s) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);
  function priceWire(px, szDec, way = 'near') {
    if (!(px > 0) || !Number.isFinite(px)) throw new Error('This price cannot be read.');
    const tick = Math.max(10 ** (Math.floor(Math.log10(px)) - 4), 10 ** -Math.max(0, 6 - szDec));
    const q = px / tick;
    const v = (way === 'up' ? Math.ceil(q - 1e-9) : way === 'down' ? Math.floor(q + 1e-9) : Math.round(q)) * tick;
    const s = strip(v.toFixed(Math.max(0, Math.min(8, -Math.floor(Math.log10(tick) + 1e-9)))));
    if (!(Number(s) > 0)) throw new Error('This price is too small.');
    return s;
  }
  function sizeWire(sz, szDec) {
    const v = Math.floor(sz * 10 ** szDec + 1e-9) / 10 ** szDec;
    if (!(v > 0) || !Number.isFinite(v)) throw new Error('This amount is too small for this market.');
    return strip(v.toFixed(szDec));
  }

  // ---- msgpack: the bytes of an action, in the order of its fields, because they are part of the signature ----
  const text = new TextEncoder();
  const glue = (l) => {
    const out = new Uint8Array(l.reduce((n, x) => n + x.length, 0));
    let o = 0;
    for (const x of l) {
      out.set(x, o);
      o += x.length;
    }
    return out;
  };
  const B = (...x) => Uint8Array.of(...x);
  function pack(v) {
    if (v === null) return B(0xc0);
    if (typeof v === 'boolean') return B(v ? 0xc3 : 0xc2);
    if (typeof v === 'number') {
      if (!Number.isSafeInteger(v)) throw new Error('Only whole numbers can be signed here.');
      if (v < 0) {
        if (v >= -32) return B(256 + v);
        const n = v >= -128 ? 1 : v >= -32768 ? 2 : v >= -(2 ** 31) ? 4 : 8;
        const b = new Uint8Array(1 + n);
        const d = new DataView(b.buffer);
        b[0] = { 1: 0xd0, 2: 0xd1, 4: 0xd2, 8: 0xd3 }[n];
        if (n === 1) d.setInt8(1, v);
        else if (n === 2) d.setInt16(1, v);
        else if (n === 4) d.setInt32(1, v);
        else d.setBigInt64(1, BigInt(v));
        return b;
      }
      if (v < 128) return B(v);
      if (v < 256) return B(0xcc, v);
      if (v < 65536) return B(0xcd, v >> 8, v & 255);
      const b = new Uint8Array(v < 2 ** 32 ? 5 : 9);
      const d = new DataView(b.buffer);
      if (b.length === 5) {
        b[0] = 0xce;
        d.setUint32(1, v);
      } else {
        b[0] = 0xcf;
        d.setBigUint64(1, BigInt(v));
      }
      return b;
    }
    if (typeof v === 'string') {
      const s = text.encode(v);
      const n = s.length;
      if (n > 65535) throw new Error('This text is too long.');
      return glue([n < 32 ? B(0xa0 | n) : n < 256 ? B(0xd9, n) : B(0xda, n >> 8, n & 255), s]);
    }
    const head = (n, fix, big) => {
      if (n > 65535) throw new Error('This list is too long.');
      return n < 16 ? B(fix | n) : B(big, n >> 8, n & 255);
    };
    if (Array.isArray(v)) return glue([head(v.length, 0x90, 0xdc), ...v.map(pack)]);
    const k = Object.keys(v).filter((x) => v[x] !== undefined);
    return glue([head(k.length, 0x80, 0xde), ...k.flatMap((x) => [pack(x), pack(v[x])])]);
  }

  // ---- what is signed ----
  /** an order, a stop, a leverage: signed by the wallet, or by the key of the bot. until: after this moment, in milliseconds, Hyperliquid refuses it */
  function trade(action, nonce, main = true, until = null) {
    const n = new Uint8Array(8);
    new DataView(n.buffer).setBigUint64(0, BigInt(nonce));
    const u = new Uint8Array(until ? 9 : 0);
    if (until) new DataView(u.buffer).setBigUint64(1, BigInt(until));
    return {
      action,
      nonce,
      until,
      domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: ZERO },
      types: {
        Agent: [
          { name: 'source', type: 'string' },
          { name: 'connectionId', type: 'bytes32' },
        ],
      },
      message: { source: main ? 'a' : 'b', connectionId: E().keccak256(glue([pack(action), n, B(0), u])) },
    };
  }
  const KINDS = {
    approveAgent: [
      'ApproveAgent',
      [
        ['agentAddress', 'address'],
        ['agentName', 'string'],
        ['nonce', 'uint64'],
      ],
    ],
    usdSend: [
      'UsdSend',
      [
        ['destination', 'string'],
        ['amount', 'string'],
        ['time', 'uint64'],
      ],
    ],
    withdraw3: [
      'Withdraw',
      [
        ['destination', 'string'],
        ['amount', 'string'],
        ['time', 'uint64'],
      ],
    ],
    usdClassTransfer: [
      'UsdClassTransfer',
      [
        ['amount', 'string'],
        ['toPerp', 'bool'],
        ['nonce', 'uint64'],
      ],
    ],
    approveBuilderFee: [
      'ApproveBuilderFee',
      [
        ['maxFeeRate', 'string'],
        ['builder', 'address'],
        ['nonce', 'uint64'],
      ],
    ],
    sendToEvmWithData: [
      'SendToEvmWithData',
      [
        ['token', 'string'],
        ['amount', 'string'],
        ['sourceDex', 'string'],
        ['destinationRecipient', 'string'],
        ['addressEncoding', 'string'],
        ['destinationChainId', 'uint32'],
        ['gasLimit', 'uint64'],
        ['data', 'bytes'],
        ['nonce', 'uint64'],
      ],
    ],
  };
  /** what only the owner of the account can sign: the money, and who may trade with it */
  function mine(type, fields, main = true) {
    const [name, list] = KINDS[type];
    const action = { type, signatureChainId: SIGN_CHAIN, hyperliquidChain: main ? 'Mainnet' : 'Testnet', ...fields };
    const F = [['hyperliquidChain', 'string'], ...list].map(([n, t]) => ({ name: n, type: t }));
    return {
      action,
      nonce: Number(fields.nonce ?? fields.time),
      until: null,
      domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: parseInt(SIGN_CHAIN, 16), verifyingContract: ZERO },
      types: { [`HyperliquidTransaction:${name}`]: F },
      message: Object.fromEntries(F.map((f) => [f.name, action[f.name]])),
    };
  }
  const AGENT = 'FortWallet';
  const DAY = 86_400_000;
  const Mine = {
    /** the bot may trade for this account, for so many days (180 at most) */ agent: (address, nonce, days = 180, main = true) =>
      mine(
        'approveAgent',
        { agentAddress: low(address), agentName: `${AGENT} valid_until ${nonce + Math.min(days, 180) * DAY - 3_600_000}`, nonce },
        main
      ),
    /** and may not any more: the same name goes to an address that nobody has the key of, and that ends in ten minutes */ noAgent: (
      nobody,
      nonce,
      main = true
    ) => mine('approveAgent', { agentAddress: low(nobody), agentName: `${AGENT} valid_until ${nonce + 600_000}`, nonce }, main),
    /** out of Hyperliquid, to a wallet on Arbitrum, by the road of Circle (CCTP): a minute, 0.2 USDC. spot: the account is a "unified" one. 3 is the number of Arbitrum there; no data: Circle brings it to the wallet by itself */
    leave: (to, amount, nonce, spot = false, main = true) =>
      mine(
        'sendToEvmWithData',
        {
          token: 'USDC',
          amount,
          sourceDex: spot ? 'spot' : '',
          destinationRecipient: low(to),
          addressEncoding: 'hex',
          destinationChainId: 3,
          gasLimit: 200_000,
          data: '0x',
          nonce,
        },
        main
      ),
    /** the same by the first bridge of Hyperliquid, when the other road is closed: about four minutes, 1 USDC */ out: (
      to,
      amount,
      time,
      main = true
    ) => mine('withdraw3', { destination: low(to), amount, time }, main),
    send: (to, amount, time, main = true) => mine('usdSend', { destination: low(to), amount, time }, main),
    /** from the spot side of the account to the side that trades */ toPerp: (amount, nonce, main = true) =>
      mine('usdClassTransfer', { amount, toPerp: true, nonce }, main),
    toSpot: (amount, nonce, main = true) => mine('usdClassTransfer', { amount, toPerp: false, nonce }, main),
    /** Fort Wallet may take at most this part of each order */ fee: (builder, rate, nonce, main = true) =>
      mine('approveBuilderFee', { maxFeeRate: rate, builder: low(builder), nonce }, main),
  };
  /** signs on this device. wallet: an ethers wallet. -> the body that Hyperliquid waits for */
  async function sign(wallet, t) {
    const s = E().Signature.from(await wallet.signTypedData(t.domain, t.types, t.message));
    return {
      action: t.action,
      nonce: t.nonce,
      signature: { r: s.r, s: s.s, v: s.v },
      vaultAddress: null,
      ...(t.until ? { expiresAfter: t.until } : {}),
    };
  }
  /** who signed it */ const signer = (t, sig) => low(E().verifyTypedData(t.domain, t.types, t.message, E().Signature.from(sig)));

  // ---- the orders. The order of the fields is part of the signature ----
  const at = (b) => (b ? { builder: { b: low(b.b), f: b.f } } : {});
  const opens = (a, buy, size, px, only, tif, cloid) => ({
    a: a.id,
    b: buy,
    p: priceWire(px, a.szDec, tif === 'Ioc' ? (buy ? 'up' : 'down') : 'near'),
    s: sizeWire(size, a.szDec),
    r: only,
    t: { limit: { tif } },
    ...(cloid ? { c: cloid } : {}),
  });
  /** a stop ('sl') or a target ('tp'): when the price is reached, the position is closed at the market, up to 10 % further */
  const closes = (a, buy, size, px, kind) => ({
    a: a.id,
    b: buy,
    p: priceWire(px * (buy ? 1.1 : 0.9), a.szDec, buy ? 'up' : 'down'),
    s: sizeWire(size, a.szDec),
    r: true,
    t: { trigger: { isMarket: true, triggerPx: priceWire(px, a.szDec), tpsl: kind } },
  });
  const Act = {
    leverage: (a, lev) => ({ type: 'updateLeverage', asset: a.id, isCross: false, leverage: Math.max(1, Math.floor(lev)) }),
    /** at the market: a limit that is done at once or not at all, never worse than px */ market: (
      a,
      buy,
      size,
      px,
      only = false,
      cloid,
      b
    ) => ({ type: 'order', orders: [opens(a, buy, size, px, only, 'Ioc', cloid)], grouping: 'na', ...at(b) }),
    limit: (a, buy, size, px, only = false, b) => ({
      type: 'order',
      orders: [opens(a, buy, size, px, only, 'Gtc')],
      grouping: 'na',
      ...at(b),
    }),
    /** an order that leaves with its stop, and its target if there is one: one signature */ whole: (
      a,
      buy,
      size,
      px,
      { stop, take = null, tif = 'Ioc' },
      b
    ) => ({
      type: 'order',
      orders: [
        opens(a, buy, size, px, false, tif),
        closes(a, !buy, size, stop, 'sl'),
        ...(take ? [closes(a, !buy, size, take, 'tp')] : []),
      ],
      grouping: 'normalTpsl',
      ...at(b),
    }),
    trigger: (a, buy, size, px, kind) => ({ type: 'order', orders: [closes(a, buy, size, px, kind)], grouping: 'na' }),
    cancel: (a, oid) => ({ type: 'cancel', cancels: [].concat(oid).map((o) => ({ a: a.id, o })) }),
    margin: (a, buy, usd) => ({ type: 'updateIsolatedMargin', asset: a.id, isBuy: buy, ntli: Math.round(usd * 1e6) }),
  };

  // ---- the sums ----
  /** where an isolated position is closed by force, about. The formula of Hyperliquid */
  const liq = (entry, lev, side, maxLev) => {
    const l = 1 / (2 * Math.max(1, maxLev));
    const x = entry * (1 - (side * (1 / lev - l)) / (1 - l * side));
    return x > 0 ? x : 0;
  };
  /** the highest leverage that exists on Hyperliquid, all markets together. Each market has its own maximum under it (a.maxLev) */ const TOP = 50;
  /** a setting of the site: "max", a number, or nothing (then d) */ const levOf = (v, d = TOP) => {
    const s = String(v ?? '')
      .trim()
      .toLowerCase();
    if (!s) return d;
    if (s === 'max') return TOP;
    const n = Math.floor(Number(s));
    return n >= 1 ? Math.min(TOP, n) : d;
  };
  /** how far the price can go against a position before it is closed by force, about, as a part of the price */ const far = (
    lev,
    maxLev
  ) => 1 / lev - 1 / (2 * Math.max(1, maxLev));
  /** three distances of a stop that suit a leverage, in %, and the longest one that is accepted. The more leverage, the closer they are */
  function stops(lev, maxLev) {
    const f = far(lev, maxLev) * 100;
    const nice = (x) => (x >= 2 ? Math.round(x * 2) / 2 : x >= 1 ? Math.round(x * 10) / 10 : Math.round(x * 20) / 20);
    return {
      most: Math.floor(f * 80 + 1e-6) / 100,
      picks: f * 0.7 >= 8 ? [3, 5, 8] : [0.25, 0.45, 0.7].map((k) => Math.max(0.2, nice(f * k))),
    };
  }
  /** how much worse than the price of now an order may be filled: never more than a part of the way to its stop */ const slipOf = (stop) =>
    Math.min(0.005, Math.max(0.001, stop * 0.3));
  /** the highest leverage under `most` that keeps the forced closing twice as far as the stop */
  const safeLev = (stop, most, coinMax) => {
    for (let l = Math.max(1, Math.floor(Math.min(most, coinMax))); l > 1; l -= 1)
      if (stop <= 0.5 * (1 / l - 1 / (2 * Math.max(1, coinMax)))) return l;
    return 1;
  };
  /** An order by hand, before anything is signed. o: { asset, side: 1 | -1, put (dollars of one's own), lev, mid, stop, take (parts of the price: 0.05), limit, fee (our part) }. Throws a sentence when something is wrong */
  function plan(o, most) {
    const no = (m, field) => {
      throw Object.assign(new Error(m), { field });
    };
    const a = o.asset;
    const lev = Math.floor(o.lev);
    const px = o.limit || o.mid;
    const top = Math.min(most, a.maxLev);
    if (!(px > 0)) no('The price of this market cannot be read right now. Try again in a moment.');
    if (!(o.put > 0)) no('Write how much you put in.', 'put');
    if (!(lev >= 1 && lev <= top)) no(`The leverage goes from 1 to ${top} here.`, 'lev');
    const size = Math.floor(((o.put * lev) / px) * 10 ** a.szDec + 1e-9) / 10 ** a.szDec;
    const value = size * px;
    if (value < LEAST * 1.02)
      no(`Hyperliquid refuses orders under $${LEAST}. Put in at least $${Math.ceil(((LEAST * 1.05) / lev) * 100) / 100}.`, 'put');
    const f = far(lev, a.maxLev);
    if (!(o.stop > 0)) no('Choose your stop: how far the price may go against you.', 'stop');
    if (o.stop > 0.8 * f + 1e-9)
      no('This stop is too far: Hyperliquid would close the position by force before it. Choose a closer stop, or less leverage.', 'stop');
    if (o.stop < 0.002) no('This stop is too close: it would close the position at once.', 'stop');
    if (o.take !== null && o.take !== undefined && !(o.take > 0 && (o.side > 0 || o.take < 1))) no('This target cannot be read.', 'take');
    if (o.limit && (o.side > 0 ? o.limit > o.mid * 1.05 : o.limit < o.mid * 0.95))
      no('This limit is worse than the price of now. Look at it again.', 'limit');
    const cost = FEE + (o.fee || 0);
    const first = (o.post ? MAKER : FEE) + (o.fee || 0);
    const stopPx = px * (1 - o.side * o.stop);
    const takePx = o.take ? px * (1 + o.side * o.take) : null;
    return {
      size,
      value,
      margin: value / lev,
      lev,
      px,
      stopPx,
      takePx,
      loss: value * (o.stop + first + cost + 0.001),
      gain: o.take ? value * (o.take - first - cost - 0.001) : null,
      liq: liq(px, lev, o.side, a.maxLev),
      fees: value * first,
      far: f,
    };
  }
  /** The same amount in several orders that wait at different prices, each with its own stop at the same distance. o: as for plan(), with from, to (prices) and n (2 to 10). -> what plan() gives, for all of them, and list: [{ px, size, stopPx, takePx }] */
  function ladder(o, most) {
    const no = (m, field) => {
      throw Object.assign(new Error(m), { field });
    };
    const a = o.asset;
    const n = Math.floor(o.n);
    if (!(o.put > 0)) no('Write how much you put in.', 'put');
    if (!(n >= 2 && n <= 10)) no('Choose between 2 and 10 orders.', 'n');
    if (!(o.from > 0)) no('Write the first price.', 'from');
    if (!(o.to > 0)) no('Write the last price.', 'to');
    if (Math.abs(o.from / o.to - 1) < 0.0005 * (n - 1)) no('These two prices are too close for so many orders.', 'to');
    const at_ = Array.from({ length: n }, (_, i) => o.from + ((o.to - o.from) * i) / (n - 1));
    if (at_.some((p) => (o.side > 0 ? p > o.mid * 1.0005 : p < o.mid * 0.9995)))
      no(
        o.side > 0
          ? 'For a long in steps, both prices are under the price of now.'
          : 'For a short in steps, both prices are above the price of now.',
        'from'
      );
    const each = at_.map((px_) => {
      try {
        return plan({ ...o, put: o.put / n, limit: px_, n: 0 }, most);
      } catch (e) {
        if (e.field === 'put') no(`Each order must be worth $${LEAST} or more: put in more, or ask for fewer orders.`, 'put');
        throw e;
      }
    });
    const sum = (k) => each.reduce((s, x) => s + x[k], 0);
    const size = sum('size');
    const value = sum('value');
    const mid = value / size;
    const { lev } = each[0];
    return {
      size: Number(size.toFixed(a.szDec)),
      value,
      margin: sum('margin'),
      lev,
      px: mid,
      stopPx: mid * (1 - o.side * o.stop),
      takePx: o.take ? mid * (1 + o.side * o.take) : null,
      loss: sum('loss'),
      gain: o.take ? sum('gain') : null,
      liq: liq(mid, lev, o.side, a.maxLev),
      fees: sum('fees'),
      far: each[0].far,
      list: each.map((x) => ({ px: x.px, size: x.size, stopPx: x.stopPx, takePx: x.takePx })),
    };
  }
  /** the actions of this plan, in order. slip: how much worse than the price of now is accepted */
  const steps = (o, p, b, slip = slipOf(o.stop)) => ({
    leverage: Act.leverage(o.asset, p.lev),
    order: Act.whole(
      o.asset,
      o.side > 0,
      p.size,
      o.limit || o.mid * (1 + o.side * slip),
      { stop: p.stopPx, take: p.takePx, tif: !o.limit ? 'Ioc' : o.post ? 'Alo' : 'Gtc' },
      b
    ),
  });

  // ---- what Hyperliquid answers ----
  /** the list of the markets: [{ coin, id, szDec, maxLev, mark, mid, prev, volume, funding (an hour), open (dollars) }], the largest first */
  function markets(r) {
    const U = (r && r[0] && r[0].universe) || [];
    const C = (r && r[1]) || [];
    if (!U.length || U.length !== C.length) throw new Error('The list of the markets could not be read.');
    return U.map((u, i) =>
      u.isDelisted
        ? null
        : {
            coin: String(u.name),
            id: i,
            szDec: num(u.szDecimals),
            maxLev: num(u.maxLeverage) || 1,
            mark: num(C[i].markPx),
            mid: num(C[i].midPx) || num(C[i].markPx),
            prev: num(C[i].prevDayPx),
            volume: num(C[i].dayNtlVlm),
            funding: num(C[i].funding),
            open: num(C[i].openInterest) * num(C[i].markPx),
          }
    )
      .filter((m) => m && m.mark > 0)
      .sort((x, y) => y.volume - x.volume);
  }
  const position = ({ position: p }) => ({
    coin: String(p.coin),
    side: num(p.szi) > 0 ? 1 : -1,
    size: Math.abs(num(p.szi)),
    entry: num(p.entryPx),
    value: num(p.positionValue),
    liq: p.liquidationPx === null || p.liquidationPx === undefined ? null : num(p.liquidationPx),
    margin: num(p.marginUsed),
    lev: num(p.leverage && p.leverage.value),
    cross: !!(p.leverage && p.leverage.type === 'cross'),
    pnl: num(p.unrealizedPnl),
    funding: num(p.cumFunding && p.cumFunding.sinceOpen),
  });
  /** An account. spot: its answer to spotClearinghouseState, mode: to userAbstraction. In a "unified" account the dollars are all on the spot side, those that hold the positions included */
  function account(r, spot = null, mode = '') {
    if (!r || !r.marginSummary) throw new Error('This account could not be read.');
    const uni = /unified/i.test(String(mode || ''));
    const one = uni || /portfolio/i.test(String(mode || ''));
    const u = ((spot && spot.balances) || []).find((x) => x && x.coin === 'USDC');
    const side = u ? Math.max(0, num(u.total) - num(u.hold)) : 0;
    return {
      equity: uni ? Math.max(0, num(u && u.total)) : num(r.marginSummary.accountValue) + (one ? side : 0),
      free: one ? side : num(r.withdrawable),
      beside: one ? 0 : side /* dollars that wait on the spot side */,
      used: num(r.marginSummary.totalMarginUsed),
      one,
      positions: (r.assetPositions || []).filter((x) => x && x.position && num(x.position.szi) !== 0).map(position),
    };
  }
  const order = (o) => ({
    coin: String(o.coin),
    oid: num(o.oid),
    buy: o.side === 'B',
    size: num(o.sz),
    px: num(o.limitPx),
    trigger: num(o.triggerPx),
    stop: /^stop/i.test(String(o.orderType || '')),
    take: /^take/i.test(String(o.orderType || '')),
    only: !!o.reduceOnly,
    whole: !!o.isPositionTpsl /* it follows the size of the position, whatever its own says */,
    cloid: o.cloid || null,
    at: num(o.timestamp),
  });
  const fill = (f) => ({
    buy: f.side === 'B',
    coin: String(f.coin),
    time: num(f.time),
    px: num(f.px),
    size: num(f.sz),
    fee: num(f.fee) /* ours is in it */,
    pnl: num(f.closedPnl),
    oid: num(f.oid),
    dir: String(f.dir || ''),
    hash: f.hash || '',
  });
  const candle = (k) => ({ t: num(k.t), o: num(k.o), h: num(k.h), l: num(k.l), c: num(k.c), v: num(k.v) });
  /** what one order of an answer became: { size, px } done, { oid } waiting, or a sentence that is thrown */
  function done(r, i = 0) {
    const s = r && r.data && r.data.statuses && r.data.statuses[i];
    if (!s)
      throw Object.assign(new Error('Hyperliquid gave no answer about this order. Look at your positions before you try again.'), {
        unsure: true,
      });
    if (s.error) throw new Error(say(s.error));
    if (s.filled) return { size: num(s.filled.totalSz), px: num(s.filled.avgPx), oid: num(s.filled.oid) };
    if (s.resting) return { size: 0, px: 0, oid: num(s.resting.oid) };
    return { size: 0, px: 0, oid: 0, waits: true };
  }
  const NONE = /could not immediately match|insufficient liquidity|no liquidity/i;
  /** the refusals of Hyperliquid, in plain words */
  function say(e) {
    const m = String((e && e.message) || e || '');
    return /does not exist|must deposit/i.test(m)
      ? 'Hyperliquid does not know this account yet. Make a first deposit.'
      : /insufficient margin|not enough margin/i.test(m)
        ? 'There is not enough money on Hyperliquid for this. Put in less, or make a deposit.'
        : /minimum value of \$?10/i.test(m)
          ? `Hyperliquid refuses orders under $${LEAST}.`
          : NONE.test(m)
            ? 'Nobody was at this price at that moment. Try again.'
            : /post only/i.test(m)
              ? 'This price would be filled at once, so the order was not placed. Choose a price further away.'
              : /reduce only/i.test(m)
                ? 'This position is already closed.'
                : /too many|rate limit|429/i.test(m)
                  ? 'Hyperliquid is busy. Wait a few seconds, then try again.'
                  : /builder fee/i.test(m)
                    ? 'The part of Fort Wallet was not accepted yet. Try again.'
                    : /open interest|oracle|price too far/i.test(m)
                      ? 'Hyperliquid refuses this price right now. Try again.'
                      : `Hyperliquid refused: ${m.slice(0, 160)}`;
  }
  /** the words that one reads before signing. Anything unexpected is refused */
  function explain(t) {
    const k = Object.keys(t.types)[0];
    const m = t.message;
    switch (k) {
      case 'HyperliquidTransaction:ApproveAgent':
        return `The key ${m.agentAddress.slice(0, 6)}…${m.agentAddress.slice(-4)} may open and close positions for you on Hyperliquid. It can never withdraw your money or send it.`;
      case 'HyperliquidTransaction:UsdSend':
        return `${m.amount} USDC go to ${m.destination} on Hyperliquid.`;
      case 'HyperliquidTransaction:SendToEvmWithData':
        if (m.token !== 'USDC' || m.destinationChainId !== 3 || m.data !== '0x')
          throw new Error('This signature was not expected: it is refused.');
        return `${m.amount} USDC leave Hyperliquid for ${m.destinationRecipient}, on Arbitrum.`;
      case 'HyperliquidTransaction:Withdraw':
        return `${m.amount} USDC leave Hyperliquid for ${m.destination}, on Arbitrum.`;
      case 'HyperliquidTransaction:UsdClassTransfer':
        return `${m.amount} USDC move to the ${m.toPerp ? 'trading' : 'spot'} side of your account.`;
      case 'HyperliquidTransaction:ApproveBuilderFee':
        return `Fort Wallet may take at most ${m.maxFeeRate} of each of your orders.`;
      case 'Agent':
        return 'An order for Hyperliquid.';
      default:
        throw new Error('This signature was not expected: it is refused.');
    }
  }
  const change = (m) => (m.prev > 0 ? (m.mid / m.prev - 1) * 100 : null);
  /** a price as one reads it: five digits that count */
  const px = (n) =>
    !(n > 0)
      ? '—'
      : n >= 1000
        ? n.toLocaleString('en-US', { maximumFractionDigits: n >= 10_000 ? 0 : 1 })
        : strip(n.toPrecision(5).includes('e') ? n.toFixed(8) : n.toPrecision(5));
  const big = (n) =>
    n >= 1e9
      ? `$${(n / 1e9).toFixed(2)}B`
      : n >= 1e6
        ? `$${(n / 1e6).toFixed(1)}M`
        : n >= 1e3
          ? `$${(n / 1e3).toFixed(0)}K`
          : `$${Math.round(n)}`;
  return {
    MAIN,
    TEST,
    ZERO,
    LEAST,
    IN_LEAST,
    FEE,
    MAKER,
    AGENT,
    SIGN_CHAIN,
    num,
    low,
    priceWire,
    sizeWire,
    pack,
    trade,
    mine,
    Mine,
    sign,
    signer,
    Act,
    TOP,
    levOf,
    far,
    stops,
    slipOf,
    liq,
    safeLev,
    plan,
    ladder,
    steps,
    markets,
    account,
    position,
    order,
    fill,
    candle,
    done,
    NONE,
    say,
    explain,
    change,
    px,
    big,
  };
});
