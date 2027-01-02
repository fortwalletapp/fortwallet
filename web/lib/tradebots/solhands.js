'use strict';
// The hands of the token bots on Solana: the same gestures as hands.js, for the program of solana/trader (shared/solana-trader.js writes its bytes). Nothing of the decisions is here.
//   - Only the tokens of pump.fun are traded: on their curve, then in the pool that pump.fun opens when the curve is full. Where a token is now is read on the blockchain before each trade.
//   - Before a purchase, the network plays it and the sale of all of it, in one transaction that nobody signs. What our program writes in its history says what would come, and what would come back. A token that
//     cannot be sold again is not bought.
//   - A transaction of Solana names a recent block, and is worth nothing about a minute later. Until then the same one is sent again and again: it can only happen once.
//   - Every trade says the least that it accepts. One account of each purchase begins with "jitodontfront": those who build most of the blocks then put nobody just before it (solana.com, MEV protection). It
//     helps, it promises nothing.
const crypto = require('node:crypto');
const X = require('../../shared/solana-xpay');
const T = require('../../shared/solana-trader');
const { solTx } = require('../rpc');
const SEC = 1000;
const MIN = 60 * SEC;
const CUT = 200n;
const SURE = { commitment: 'confirmed' };
const min = (a, b) => (a < b ? a : b);
const max = (a, b) => (a > b ? a : b);
const NOBODY = X.SYSTEM; /* stands for a block that the node replaces */
/** an address that nobody holds, and that only says something to those who build the blocks */ const FRONT =
  'jitodontfrontFortWa11etBots1111111111111111';
/** what is offered for the work of a trade, in millionths of a lamport for each unit: never less than this, by hurry (calm, quick, first), and never more */ const FLOOR =
  [60_000, 180_000, 700_000];
const CEIL = 20_000_000;
const PART = [0.5, 0.75, 0.9];
/** how long a transaction can still happen after it left: 150 blocks, with room for a slow network */ const LIFE = 110 * SEC;
const PLAY = 900_000; /* the most work that a rehearsal may take */
const stop = (why, more = {}) => Object.assign(new Error(why), { why, ...more });
const bytes = (a) => new Uint8Array(Buffer.from(a.data[0], 'base64'));

function makeSolHands({
  call,
  send,
  chain /* () -> Solana, as lib/chains.js describes it */,
  program,
  seed /* 32 bytes, hex */,
  now = () => Date.now(),
  log = () => {},
  pace = 400,
  nap = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    }),
}) {
  const net = () => {
    const c = chain();
    if (!c) throw stop('network');
    return c;
  };
  const rpc = (method, params = [], ms = 8000) => call(net(), method, params, ms);
  const ask = (method, params, ms) =>
    rpc(method, params, ms).catch((e) => {
      throw e.why ? e : stop(e.rpc && !e.transport ? 'refused' : 'silent', { detail: e.message });
    });
  let seen = 0;
  /* the height of the network when it answered last */ const many = async (list) => {
    const out = [];
    for (let i = 0; i < list.length; i += 100) {
      const r = await ask('getMultipleAccounts', [list.slice(i, i + 100), { encoding: 'base64', ...SURE }]);
      if (!r || !Array.isArray(r.value)) throw stop('silent');
      out.slot = Math.min(out.slot ?? Infinity, (r.context || {}).slot || 0);
      seen = Math.max(seen, out.slot);
      out.push(...r.value.map((a) => (a && a.lamports > 0 ? { lamports: BigInt(a.lamports), owner: a.owner, data: bytes(a) } : null)));
    }
    return out;
  };
  /** the wallet of a bot, from the secret of this server. no: another number when its owner wants another key */
  const wallets = new Map();
  const keyOf = (bot, no = 1) => {
    const k = `${bot}|${no}`;
    if (!wallets.has(k)) {
      if (wallets.size > 5000) wallets.clear();
      const secret = new Uint8Array(
        crypto
          .createHmac('sha256', Buffer.from(String(seed).replace(/^0x/, ''), 'hex'))
          .update(`fort-wallet token bot|solana|${bot}|${no}`)
          .digest()
      );
      wallets.set(k, { secret, address: X.addressOf(secret) });
    }
    return wallets.get(k);
  };

  // ---------------- what does not change, or hardly ----------------
  const coins = new Map();
  const learn = (mint, a) => {
    const c = a && (a.owner === T.TOKEN || a.owner === T.TOKEN22) && a.data.length >= 82 ? { tp: a.owner, dec: a.data[44] } : null;
    if (c) {
      if (coins.size > 5000) coins.clear();
      coins.set(mint, c);
    }
    return c;
  };
  /** which program keeps this token, and its decimals. null: not a token */ const coinOf = async (mint) =>
    coins.get(mint) || learn(mint, (await many([mint]))[0]);
  let rest = null;
  /** what an empty address must keep to stay open */ const floorOf = async () => {
    if (!rest || now() - rest.at > 60 * MIN) rest = { at: now(), v: BigInt(await ask('getMinimumBalanceForRentExemption', [0])) };
    return rest.v;
  };
  let set = null;
  /** the wallets that receive the part of pump.fun, from its two settings accounts: read again every ten minutes */ const settings =
    async () => {
      if (!set || now() - set.at > 10 * MIN) {
        const [g, c] = await many([T.PLACES.global, T.PLACES.config]);
        const v = [T.buybacks(g && g.data, false), T.buybacks(c && c.data, true)];
        if (!v[0].length || !v[1].length) throw stop('pump', { detail: 'the settings of pump.fun are not where they were' });
        set = { at: now(), v };
      }
      return set.v;
    };
  const one = (l) => l[Math.floor(Math.random() * l.length)];

  /** where a token of pump.fun is traded now. -> { way: 0 its curve, 1 its pool, tp, dec, at: the account that every trade changes } or throws: 'pump' (not for us), 'moving' (its curve is full, its pool not open yet) */
  async function where(mint) {
    const [m, c, p] = await many([mint, T.curveOf(mint)[0], T.poolOf(mint)[0]]);
    const k = learn(mint, m);
    if (!k) throw stop('way');
    const curve = c && c.owner === T.PUMP ? T.readCurve(c.data) : null;
    if (!curve || curve.quote !== T.WSOL || curve.back) throw stop('pump');
    if (!curve.full) return { way: 0, ...k, at: T.curveOf(mint)[0] };
    const pool = p && p.owner === T.POOLS ? T.readPool(p.data) : null;
    if (!pool) throw stop('moving');
    if (pool.back || pool.quote !== T.WSOL || pool.base !== mint) throw stop('pump');
    return { way: 1, ...k, at: T.poolOf(mint)[0] };
  }
  /** the same, as real.js asks it for every network: [{ way, back }], and the decimals */ async function find(mint) {
    const x = await where(mint);
    return Object.assign([{ way: x, back: { tp: x.tp } }], { dec: x.dec });
  }

  // ---------------- what a pocket says of itself ----------------
  /** as look() of hands.js. gone: its owner closed it, and everything went back to them */
  async function look(id, pocket, tokens = []) {
    const list = await Promise.all(tokens.map(coinOf));
    const money = T.moneyOf(program, pocket);
    const read = await many([pocket, money, ...tokens.map((t, i) => (list[i] ? X.ataOf(money, t, list[i].tp) : NOBODY))]);
    const { slot } = read;
    const [a, m, ...held] = read;
    const p = a && a.owner === program ? T.read(a.data) : null;
    const coin = m ? m.lamports : 0n;
    const has = held.map((h, i) => {
      const t = h && list[i] && h.owner === list[i].tp ? X.reading.token(h.data) : null;
      return t && t.owner === money ? t.amount : 0n;
    });
    if (!p)
      return { gone: true, slot, owner: null, bot: null, until: 0, stopped: true, each: 0n, day: 0n, fee: 0n, spent: 0n, coin, held: has };
    return {
      owner: p.owner,
      bot: p.bot,
      until: p.until,
      stopped: p.stopped,
      each: p.each,
      day: p.day,
      fee: p.fee,
      spent: T.spent(p, Math.floor(now() / SEC)),
      number: p.number,
      slot,
      coin,
      held: has,
    };
  }
  const balance = async (id, a) => BigInt((await ask('getBalance', [a, SURE])).value);

  // ---------------- before a trade ----------------
  /** played by a node, signed by nobody: { err, logs, units } */ const play = async (payer, ixs) => {
    const r = await ask(
      'simulateTransaction',
      [
        X.assemble(X.compile({ payer, ixs, blockhash: NOBODY }), {}).base64,
        { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, ...SURE },
      ],
      10_000
    );
    if (!r || !r.value) throw stop('silent');
    return r.value;
  };
  /** who refused, and why, in our words. at: how many instructions come before the trade */
  function fault(v) {
    const t = JSON.stringify(v.err);
    if (/AccountNotFound|InsufficientFundsForFee/.test(t)) return { why: 'fuel' };
    const x = v.err && v.err.InstructionError;
    const n = x && x[1] && typeof x[1] === 'object' ? x[1].Custom : null;
    const first = (v.logs || []).find((l) => / failed: /.test(l)) || '';
    const own = first.startsWith(`Program ${program} `) || !first;
    const i = x ? x[0] : -1;
    if (own && T.NO[n]) return { why: T.NO[n], i };
    if (/InsufficientFundsForRent/.test(t)) return { why: 'cash', i };
    return {
      why: null,
      i,
      detail: `${t} ${(v.logs || [])
        .filter((l) => /Error|failed/.test(l))
        .slice(0, 3)
        .join(' | ')}`.slice(0, 300),
    };
  }
  /** how much work each of our own instructions took, in their order */ const works = (logs) => {
    const re = new RegExp(`^Program ${program} consumed (\\d+) of`);
    return (logs || [])
      .map((l) => re.exec(l))
      .filter(Boolean)
      .map((m) => Number(m[1]));
  };
  const air = new Map(); /** what others pay to change the same account now, in millionths of a lamport for each unit */
  async function toll(at, tip) {
    const h = air.get(at);
    let l = h && now() - h.at < 3000 ? h.l : null;
    if (!l) {
      const r = await rpc('getRecentPrioritizationFees', [[at]], 4000).catch(() => null);
      l = (Array.isArray(r) ? r : [])
        .sort((a, b) => b.slot - a.slot)
        .slice(0, 60)
        .map((x) => Number(x.prioritizationFee) || 0)
        .sort((a, b) => a - b);
      if (air.size > 2000) air.clear();
      air.set(at, { at: now(), l });
    }
    const v = l.length ? l[Math.min(l.length - 1, Math.floor(l.length * PART[tip]))] : 0;
    return Math.min(CEIL, Math.max(FLOOR[tip], Math.ceil(v * 1.1)));
  }
  /** what the pocket gives back for the network: what this trade costs, and a part of what is missing in the wallet of the bot */ const refund =
    (cost, have, full, most) => min(cost + cost / 8n + (have < full ? (full - have) / 3n : 0n), most);
  const costOf = (units, price) => 5000n + (BigInt(units) * BigInt(price)) / 1_000_000n;
  /** the price of the work, so that a trade never costs more than half of what the contract lets the pocket give back */ const fair = (
    units,
    price,
    most
  ) => Math.max(1, Math.min(price, Number(((most / 2n > 5000n ? most / 2n - 5000n : 1n) * 1_000_000n) / BigInt(units))));
  const block = async () => (await ask('getLatestBlockhash', [SURE])).value;

  // ---------------- sending, and waiting ----------------
  const flying = new Map();
  const fling = (raw) => {
    const c = net();
    const o = [raw, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }];
    for (const url of [...new Set([c.rpc, c.fallbackRpc].filter(Boolean))])
      call({ ...c, rpc: url, fallbackRpc: undefined }, 'sendTransaction', o, 6000).catch(() => {});
  };
  /** signs and sends, by every door at once. before(signature, transaction) is called once it is signed, before it leaves. -> { hash, raw } */
  async function shoot(w, ixs, { units, price, hash, front = false, before = () => {} }) {
    const jitter = Math.floor(Math.random() * 997);
    /* two trades that ask for the same thing in the same block are still two */ const head = T.budget(units, price + jitter);
    if (front) head[0] = { ...head[0], keys: [[FRONT, false, false]] };
    const m = X.compile({ payer: w.address, ixs: [...head, ...ixs], blockhash: hash });
    const t = X.assemble(m, { [w.address]: X.signWith(w.secret, m.bytes) });
    before(t.signature, t.base64);
    if (flying.size > 2000) flying.clear();
    flying.set(t.signature, { raw: t.base64, at: now() });
    const c = net();
    if (c.fallbackRpc && c.fallbackRpc !== c.rpc)
      call(
        { ...c, rpc: c.fallbackRpc, fallbackRpc: undefined },
        'sendTransaction',
        [t.base64, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }],
        6000
      ).catch(() => {});
    try {
      await send(c, 'sendTransaction', [t.base64, { encoding: 'base64', skipPreflight: true, maxRetries: 2 }], t.signature);
    } catch (e) {
      if (!e.unsure) {
        flying.delete(t.signature);
        throw stop('refused', { hash: t.signature, detail: e.message });
      }
    }
    return { hash: t.signature, raw: t.base64, hidden: false };
  }
  /** a transaction that is in the network, with what it changed: the same shape as the receipt of another network, for who only asks whether it passed */
  async function receipt(hash) {
    const t = await solTx((m, p) => rpc(m, p, 8000), hash).catch(() => null);
    if (!t || !t.meta) return null;
    const m = t.transaction.message;
    const more = t.meta.loadedAddresses || {};
    const keys = [
      ...m.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey)),
      ...(typeof m.accountKeys[0] === 'string' ? [...(more.writable || []), ...(more.readonly || [])] : []),
    ];
    return {
      hash,
      status: t.meta.err ? '0x0' : '0x1',
      blockNumber: t.slot,
      slot: t.slot,
      err: t.meta.err || null,
      logs: t.meta.logMessages || [],
      fee: BigInt(t.meta.fee || 0),
      keys,
      before: t.meta.preBalances || [],
      after: t.meta.postBalances || [],
      had: t.meta.preTokenBalances || [],
      has: t.meta.postTokenBalances || [],
    };
  }
  /** the receipt, or null when nobody has one after that long */
  async function wait(id, hash, secs = null) {
    const f = flying.get(hash);
    const end = now() + (secs ?? 45) * SEC;
    for (;;) {
      const r = await rpc(
        'getSignatureStatuses',
        [[hash], ...(f && now() - f.at < 2 * MIN ? [] : [{ searchTransactionHistory: true }])],
        6000
      ).catch(() => null);
      const v = r && r.value && r.value[0];
      if (v && (v.err || v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) {
        const x = await receipt(hash);
        if (x) {
          flying.delete(hash);
          return x;
        }
      }
      if (f && now() > (f.next || f.at + 1200) && now() - f.at < LIFE) {
        f.next = now() + 1200;
        fling(f.raw);
      }
      if (now() > end) return null;
      await nap(pace);
    }
  }
  /** Is it sure that this trade did not happen, and never will? The network has passed the last block that could take it (last, with room for a node that is late), and does not know it. Throws when nobody
   *  answers: silence is not a no. at: when it was signed */
  async function over(id, hash, { at, last }) {
    const h = Number(await ask('getBlockHeight', [SURE]));
    if (last ? !(h > last + 20) : now() - at < 2.5 * MIN) return false;
    const r = await ask('getSignatureStatuses', [[hash], { searchTransactionHistory: true }]);
    if (!r || !Array.isArray(r.value)) throw stop('silent');
    return !r.value[0];
  }
  const again = async (id, raw) => {
    fling(raw);
  };
  /** what a trade did, by what our program wrote, and what the money of the pocket holds after it. box: the deposits of accounts, which come back later. coin: all the SOL of the pocket then; shift: what this trade alone changed in it */
  function result(r, pocket) {
    const money = T.moneyOf(program, pocket);
    const i = r.keys.indexOf(money);
    const coin = i >= 0 ? BigInt(r.after[i]) : null;
    const base = { gas: r.fee, slot: r.slot, ...(coin === null ? {} : { coin, shift: coin - BigInt(r.before[i]) }) };
    if (r.status !== '0x1') return { ok: false, ...base };
    const e = T.told(r.logs, program)[0] || guess(r, money, i);
    if (!e) return { ok: false, ...base };
    if (e.kind === 'buy') {
      const asked = e.cut * CUT;
      const box = e.left - e.fee > asked + CUT ? e.left - e.fee - asked : 0n;
      return { ok: true, kind: 'buy', token: e.mint, paid: e.left - e.fee - box, left: e.left, box, got: e.got, fee: e.fee, ...base };
    }
    return {
      ok: true,
      kind: 'sell',
      token: e.mint,
      amount: e.amount,
      got: e.got,
      box: [T.PUMP, T.POOLS].reduce((n, p) => {
        const j = r.keys.indexOf(T.meterOf(money, p));
        return n + (j >= 0 && !r.before[j] ? BigInt(r.after[j] || 0) : 0n);
      }, 0n),
      fee: e.fee,
      ...base,
    };
  }
  /** the history of a transaction can be cut when it is long: then what moved says it */
  function guess(r, money, i) {
    if (i < 0) return null;
    const of = (l) => new Map(l.filter((x) => x.owner === money && x.mint !== T.WSOL).map((x) => [x.mint, BigInt(x.uiTokenAmount.amount)]));
    const [a, b] = [of(r.had), of(r.has)];
    const mint = [...new Set([...a.keys(), ...b.keys()])].find((k) => (a.get(k) || 0n) !== (b.get(k) || 0n));
    if (!mint) return null;
    const d = (b.get(mint) || 0n) - (a.get(mint) || 0n);
    const sol = BigInt(r.after[i]) - BigInt(r.before[i]);
    return d > 0n && sol < 0n
      ? { kind: 'buy', mint, left: -sol, got: d, fee: 0n, cut: -sol / CUT }
      : d < 0n && sol > 0n
        ? { kind: 'sell', mint, amount: -d, got: (sol * CUT) / (CUT - 1n), fee: 0n, cut: sol / CUT }
        : null;
  }

  // ---------------- the trades ----------------
  /** a purchase. The same words as in hands.js. ways: what find() said */
  async function buy({
    pocket,
    w,
    ways,
    token,
    amount,
    floor = 0n,
    slack = 0.02,
    lose = 0.15,
    tip = 1,
    feeMost,
    full = 0n,
    before = () => {},
  }) {
    const x = ways[0].way;
    const s = await settings();
    const o = { bot: w.address, pocket, mint: token, tp: x.tp, way: x.way, buyback: one(s[x.way]) };
    const net1 = amount - amount / CUT;
    const head = T.budget(PLAY, 0);
    const [v, have, price, b, low] = await Promise.all([
      play(w.address, [...head, T.ix.buy(program, { ...o, amount }), T.ix.sell(program, o)]),
      balance(0, w.address),
      toll(x.at, tip),
      block(),
      floorOf(),
    ]);
    if (v.err) {
      const f = fault(v);
      throw stop(f.why === 'fuel' || (f.why && f.i <= head.length) ? f.why : f.i > head.length ? 'trap' : 'refused', { detail: f.detail });
    }
    const [e, z] = T.told(v.logs, program);
    if (!e || !z) throw stop('silent', { detail: 'no history' });
    const loss = 1 - Number((z.got * 1_000_000n) / net1) / 1e6;
    if (loss > lose) throw stop('tax', { loss });
    const least = max(floor, (e.got * BigInt(Math.round((1 - slack) * 1e6))) / 1_000_000n);
    if (e.got < floor || least === 0n) throw stop('slip');
    const units = Math.ceil((works(v.logs)[0] || 250_000) * 1.25) + 12_000;
    const p = fair(units, price, feeMost);
    const cost = costOf(units, p + 997);
    if (have < cost + low) throw stop('fuel', { have, need: cost + low });
    const fee = refund(cost, have, full, feeMost);
    const r = await shoot(w, [T.ix.buy(program, { ...o, amount, least, fee })], {
      units,
      price: p,
      hash: b.blockhash,
      front: true,
      before: (h, t) => before(h, t, { back: ways[0].back, last: b.lastValidBlockHeight }),
    });
    log('buy', 501, token, r.hash);
    return { ...r, want: e.got, loss, way: x, back: ways[0].back };
  }
  /** a sale. amount: tokens, or null for all. Where it happens is read again: a token moves from its curve to its pool while one holds it */
  async function sell({ pocket, w, token, amount = null, slack = 0.05, tip = 1, feeMost, full = 0n, before = () => {} }) {
    const [x, s] = await Promise.all([where(token), settings()]);
    const n = amount === null ? T.ALL : amount;
    const o = { bot: w.address, pocket, mint: token, tp: x.tp, way: x.way, buyback: one(s[x.way]), amount: n };
    const head = T.budget(PLAY, 0);
    const [v, have, price, b, low] = await Promise.all([
      play(w.address, [...head, T.ix.sell(program, o)]),
      balance(0, w.address),
      toll(x.at, tip),
      block(),
      floorOf(),
    ]);
    if (v.err) {
      const f = fault(v);
      throw stop(f.why || 'refused', { detail: f.detail });
    }
    const [e] = T.told(v.logs, program);
    if (!e) throw stop('silent', { detail: 'no history' });
    const want = e.got;
    const left = want - want / CUT;
    const units = Math.ceil((works(v.logs)[0] || 250_000) * 1.25) + 12_000;
    const p = fair(units, price, feeMost);
    const cost = costOf(units, p + 997);
    if (have < cost + low) throw stop('fuel', { have, need: cost + low });
    const fee = min(refund(cost, have, full, feeMost), left / 2n);
    const least = max(1n, (want * BigInt(Math.round((1 - slack) * 1e6))) / 1_000_000n);
    const r = await shoot(w, [T.ix.sell(program, { ...o, least, fee })], {
      units,
      price: p,
      hash: b.blockhash,
      before: (h, t) => before(h, t, { last: b.lastValidBlockHeight }),
    });
    log('sell', 501, token, r.hash);
    return { ...r, want };
  }
  /** the SOL that is left in the wallet of a bot, all of it, for its owner. null when there is nothing worth a transaction */
  async function sweep(id, w, to) {
    const [have, b] = await Promise.all([balance(0, w.address), block()]);
    if (have <= 20_000n) return null;
    const m = X.compile({
      payer: w.address,
      ixs: [X.system.send({ from: w.address, to, lamports: have - 5000n })],
      blockhash: b.blockhash,
    });
    const t = X.assemble(m, { [w.address]: X.signWith(w.secret, m.bytes) });
    flying.set(t.signature, { raw: t.base64, at: now() });
    await send(net(), 'sendTransaction', [t.base64, { encoding: 'base64', skipPreflight: true, maxRetries: 3 }], t.signature);
    return { hash: t.signature, raw: t.base64 };
  }

  // ---------------- the price of what is held, in its curve or its pool ----------------
  /** Dollars for one token, and the money in its market, read in the accounts themselves: one question for thirty tokens. A token that is not at pump.fun is left out. sol: dollars for one SOL */
  const places = new Map();
  /* token -> 1 once it is in its pool */ async function prices(mints, sol) {
    const out = new Map();
    if (!(sol > 0)) return out;
    const known = await Promise.all(mints.map((m) => coinOf(m).catch(() => null)));
    let list = mints.filter((m, i) => known[i]).slice(0, 33);
    if (places.size > 5000) places.clear();
    const usd = (coin, tokens, dec) => (Number(coin) / 1e9 / (Number(tokens) / 10 ** dec)) * sol;
    for (let turn = 0; turn < 2 && list.length; turn += 1) {
      // a token that has just left its curve is looked for in its pool at once
      const spots = list.map((m) => {
        const at = T.poolOf(m)[0];
        return places.has(m) ? [at, X.ataOf(at, m, coins.get(m).tp), X.ataOf(at, T.WSOL)] : [T.curveOf(m)[0]];
      });
      const got = await many(spots.flat());
      const next = [];
      let i = 0;
      for (const [j, m] of list.entries()) {
        const a = got.slice(i, i + spots[j].length);
        i += spots[j].length;
        const { dec } = coins.get(m);
        if (a.length === 1) {
          const c = a[0] && a[0].owner === T.PUMP ? T.readCurve(a[0].data) : null;
          if (!c || c.quote !== T.WSOL) continue;
          if (c.full) {
            places.set(m, 1);
            next.push(m);
          } else if (c.tokens > 0n)
            out.set(m, {
              usd: usd(c.coins, c.tokens, dec),
              liq:
                (Number(c.coins) / 1e9) *
                2 *
                sol /* what its price is made with: nobody can take it out of a curve, one can only sell there */,
              at: now(),
              sure: true,
            });
          continue;
        }
        const p = a[0] && a[0].owner === T.POOLS ? T.readPool(a[0].data) : null;
        const [x, y] = [a[1], a[2]].map((b) => (b ? X.reading.token(b.data) : null));
        if (!p || !x || !y || p.quote !== T.WSOL || x.amount === 0n) continue;
        const coin = y.amount + p.more;
        if (coin > 0n) out.set(m, { usd: usd(coin, x.amount, dec), liq: (Number(coin) / 1e9) * 2 * sol, at: now(), sure: true });
      }
      list = next;
    }
    return out;
  }
  return { keyOf, look, balance, buy, sell, wait, over, result, again, sweep, find, where, coinOf, prices, settings, play, program, LIFE };
}
module.exports = { makeSolHands, FRONT };
