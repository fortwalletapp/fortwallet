'use strict';
// The Solana side of the token bots (solana/trader/src/lib.rs): where a pocket and its money are, how they are read, how each instruction is written, and the whole transactions that its owner signs.
// Also what pump.fun puts on the blockchain for a token: its curve, then its pool, and the accounts that each trade wants there (github.com/pump-fun/pump-public-docs, January 2027).
// Used by the server (lib/tradebots/solhands.js), by the page (bundled into public/js/solana-lite.js), by the installation (tools/trader-solana.js) and by the tests. Nothing here signs or sends.
const { sha256 } = require('@noble/hashes/sha256');
const X = require('./solana-xpay');
const { SYSTEM, TOKEN, TOKEN22, ATA, raw, word, concat, derive, ataOf, b58 } = X;
const enc = new TextEncoder();
const WSOL = 'So11111111111111111111111111111111111111112';
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const POOLS = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const FEES = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
/** where our 0.5 % goes: written in the program */ const TILL = '9Tu4LhhXd5kXfb8nJ3uJodRaZpZqJmYL2GTU4KbYBwe3';
const SIZE = 152;
const STEP = 8 * 3600;
const PRICE = 40_000;
const ALL = (1n << 64n) - 1n;
const R = (k) => [k, false, false];
const W = (k) => [k, false, true];
const S = (k) => [k, true, false];
const SW = (k) => [k, true, true];
const make = (program, what, keys, words = []) => ({
  program,
  keys,
  data: concat(new Uint8Array([what]), ...words.map((w) => (typeof w === 'string' && w.length >= 32 ? raw(w) : word(w)))),
});
const memo = new Map();
const keep = (k, f) => {
  if (!memo.has(k)) {
    if (memo.size > 8000) memo.clear();
    memo.set(k, f());
  }
  return memo.get(k);
};
/** an address made by a program, with the number that makes it: the program checks it with one sum instead of looking for it */
function found(seeds, program) {
  const at = derive(seeds, program);
  for (let bump = 255; bump >= 0; bump -= 1)
    if (b58(sha256(concat(...seeds, new Uint8Array([bump]), raw(program), enc.encode('ProgramDerivedAddress')))) === at) return [at, bump];
  throw new Error('no address');
}

// ---------------------------------------------------------------- the pocket
const placeOf = (program, owner, number) => derive([enc.encode('trader'), raw(owner), word(number)], program);
const moneyOf = (program, pocket) => keep(`${program}|money|${pocket}`, () => derive([enc.encode('money'), raw(pocket)], program));
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
/** the rules of a pocket, from the bytes of its account. null: this is not one */
function read(b) {
  if (!b || b.length !== SIZE || b[0] !== 1) return null;
  const v = view(b);
  const u = (i) => v.getBigUint64(i, true);
  return {
    stopped: b[2] === 1,
    number: u(8),
    owner: b58(b.slice(16, 48)),
    bot: b58(b.slice(48, 80)),
    until: Number(v.getBigInt64(80, true)),
    each: u(88),
    day: u(96),
    fee: u(104),
    step: Number(v.getBigInt64(112, true)),
    log: [120, 128, 136, 144].map(u),
  };
}
/** what left in the last 24 hours, as the program counts it: by steps of eight hours, so never less than the truth */
const spent = (p, seconds) => {
  const n = Math.max(0, Math.min(4, Math.floor(seconds / STEP) - p.step));
  return p.log.slice(0, 4 - n).reduce((a, x) => a + x, 0n);
};

// ---------------------------------------------------------------- a token of pump.fun
const PLACES = {
  global: derive([enc.encode('global')], PUMP),
  config: derive([enc.encode('global_config')], POOLS),
  events: derive([enc.encode('__event_authority')], PUMP),
  poolEvents: derive([enc.encode('__event_authority')], POOLS),
  fees: derive([enc.encode('fee_config'), raw(PUMP)], FEES),
  poolFees: derive([enc.encode('fee_config'), raw(POOLS)], FEES),
  volume: derive([enc.encode('global_volume_accumulator')], PUMP),
  poolVolume: derive([enc.encode('global_volume_accumulator')], POOLS),
};
const curveOf = (mint) => keep(`curve|${mint}`, () => found([enc.encode('bonding-curve'), raw(mint)], PUMP));
const makerOf = (mint) => keep(`maker|${mint}`, () => found([enc.encode('pool-authority'), raw(mint)], PUMP));
/** the pool that pump.fun opens when the curve is full: made from the token, like the curve */
const poolOf = (mint) =>
  keep(`pool|${mint}`, () => found([enc.encode('pool'), new Uint8Array([0, 0]), raw(makerOf(mint)[0]), raw(mint), raw(WSOL)], POOLS));
const meterOf = (user, program) =>
  keep(`meter|${program}|${user}`, () => derive([enc.encode('user_volume_accumulator'), raw(user)], program));
const CURVE = [23, 183, 248, 55, 96, 216, 172, 96];
const POOL = [241, 154, 109, 4, 17, 177, 109, 188];
const begins = (b, h) => !!b && h.every((x, i) => b[i] === x);
/** a curve, from its bytes. An older one is shorter: what it does not say is nothing. quote: what it is paid with (SOL, or another token) */
function readCurve(b) {
  if (!begins(b, CURVE) || b.length < 49) return null;
  const v = view(b);
  const u = (i) => (b.length >= i + 8 ? v.getBigUint64(i, true) : 0n);
  const quote = b.length >= 115 ? b58(b.slice(83, 115)) : SYSTEM;
  return {
    tokens: u(8),
    coins: u(16),
    realTokens: u(24),
    realCoins: u(32),
    supply: u(40),
    full: b[48] === 1,
    maker: b.length >= 81 ? b58(b.slice(49, 81)) : SYSTEM,
    mayhem: b[81] === 1,
    back: b[82] === 1,
    quote: quote === SYSTEM ? WSOL : quote,
  };
}
/** a pool, from its bytes. more: what is added to the SOL that it holds to make its price (often less than nothing: the fees that wait there) */
function readPool(b) {
  if (!begins(b, POOL) || b.length < 211) return null;
  const v = view(b);
  const a = (i) => b58(b.slice(i, i + 32));
  return {
    base: a(43),
    quote: a(75),
    bag: a(139),
    purse: a(171),
    maker: b.length >= 243 ? a(211) : SYSTEM,
    mayhem: b[243] === 1,
    back: b[244] === 1,
    more: b.length >= 261 ? BigInt.asIntN(128, v.getBigUint64(245, true) | (v.getBigUint64(253, true) << 64n)) : 0n,
  };
}
/** the addresses that receive the part of pump.fun that buys its token back, from its two settings accounts */
const buybacks = (b, pool) => {
  const at = pool ? 643 : 741;
  const l = [];
  if (b && b.length >= at + 256)
    for (let i = 0; i < 8; i += 1) {
      const a = b58(b.slice(at + i * 32, at + i * 32 + 32));
      if (a !== SYSTEM) l.push(a);
    }
  return l;
};

/** the accounts that a trade wants, in the order of each way. t: { mint, tp, user, buyback: a wallet of the list above } */
const WANTS = {
  0: (t) => [
    R(PLACES.global),
    R(t.mint),
    R(WSOL),
    R(t.tp),
    R(TOKEN),
    W(curveOf(t.mint)[0]),
    W(ataOf(curveOf(t.mint)[0], t.mint, t.tp)),
    W(ataOf(curveOf(t.mint)[0], WSOL)),
    W(t.user),
    W(ataOf(t.user, t.mint, t.tp)),
    W(ataOf(t.user, WSOL)),
    W(meterOf(t.user, PUMP)),
    R(PLACES.fees),
    W(t.buyback),
    R(SYSTEM),
    R(PLACES.events),
    R(PUMP),
  ],
  1: (t) => {
    const at = poolOf(t.mint)[0];
    return [
      W(at),
      W(t.user),
      R(PLACES.config),
      R(t.mint),
      R(WSOL),
      W(ataOf(t.user, t.mint, t.tp)),
      W(ataOf(t.user, WSOL)),
      W(ataOf(at, t.mint, t.tp)),
      W(ataOf(at, WSOL)),
      R(t.tp),
      R(TOKEN),
      R(SYSTEM),
      W(meterOf(t.user, POOLS)),
      R(PLACES.poolFees),
      W(ataOf(t.buyback, WSOL)),
      R(PLACES.poolEvents),
      R(POOLS),
    ];
  },
};
const inPool = (way) => way % 2 === 1;

// ---------------------------------------------------------------- instructions
/** rules: { until, each, day, fee, bot } */ const said = (r) => [r.until || 0, r.each, r.day, r.fee, r.bot || SYSTEM];
const ix = {
  open: (p, { owner, number, rules }) => make(p, 0, [SW(owner), W(placeOf(p, owner, number)), R(SYSTEM)], [number, ...said(rules)]),
  change: (p, { owner, pocket, rules }) => make(p, 1, [S(owner), W(pocket)], said(rules)),
  stop: (p, { owner, pocket, yes }) => make(p, 2, [S(owner), W(pocket)], [yes ? 1 : 0]),
  /** what: an instruction of another program, as this money would sign it */
  act: (p, { owner, pocket, what }) => ({
    program: p,
    keys: [S(owner), R(pocket), W(moneyOf(p, pocket)), R(what.program), ...what.keys.map(([k, , w]) => [k, false, w])],
    data: concat(new Uint8Array([3]), what.data),
  }),
  close: (p, { owner, pocket }) => make(p, 4, [SW(owner), W(pocket), W(moneyOf(p, pocket)), R(SYSTEM)]),
  trade: (p, what, { bot, pocket, mint, tp, way, amount, least = 1, fee = 0, buyback }) => {
    const money = moneyOf(p, pocket);
    const [, bump] = inPool(way) ? poolOf(mint) : curveOf(mint);
    return make(
      p,
      what,
      [
        SW(bot),
        W(pocket),
        W(money),
        W(TILL),
        R(mint),
        W(ataOf(money, mint, tp)),
        W(ataOf(money, WSOL)),
        R(WSOL),
        R(tp),
        R(TOKEN),
        R(ATA),
        R(SYSTEM),
        R(inPool(way) ? POOLS : PUMP),
        ...WANTS[way]({ mint, tp, user: money, buyback }),
      ],
      [way, amount, least, fee, bump, makerOf(mint)[1]]
    );
  },
  buy: (p, o) => ix.trade(p, 5, o),
  sell: (p, o) => ix.trade(p, 6, { amount: ALL, ...o }),
};
const budget = (units, price = PRICE) => X.budget({ units, price });

// ---------------------------------------------------------------- what the owner signs
/** Opening: the rules, the money, the first network fees of the program, and the price when there is one. { mint, amount, to } or null */
function opening(p, { owner, number, rules, lamports = 0n, fuel = 0n, price = null, units = 60_000, unitPrice = PRICE }) {
  const pocket = placeOf(p, owner, number);
  const send = (to, n) => (BigInt(n) > 0n ? [X.system.send({ from: owner, to, lamports: n })] : []);
  return {
    pocket,
    money: moneyOf(p, pocket),
    ixs: [
      ...budget(units, unitPrice),
      ix.open(p, { owner, number, rules }),
      ...send(moneyOf(p, pocket), lamports),
      ...send(rules.bot, fuel),
      ...(price && BigInt(price.amount) > 0n
        ? [
            {
              program: TOKEN,
              keys: [W(ataOf(owner, price.mint)), W(ataOf(price.to, price.mint)), S(owner)],
              data: concat(new Uint8Array([3]), word(price.amount)),
            },
          ]
        : []),
    ],
  };
}
const adding = (p, { owner, pocket, lamports, unitPrice = PRICE }) => [
  ...budget(3000, unitPrice),
  X.system.send({ from: owner, to: moneyOf(p, pocket), lamports }),
];
/** SOL of the pocket, to its owner or to somebody */ const taking = (p, { owner, pocket, lamports, to = owner, unitPrice = PRICE }) => [
  ...budget(30_000, unitPrice),
  ix.act(p, { owner, pocket, what: X.system.send({ from: moneyOf(p, pocket), to, lamports }) }),
];
/** one token of the pocket, all of it, to its owner: their account is opened when it is not there, the one of the pocket is closed */
function bringing(p, { owner, pocket, mint, tp, amount, decimals }) {
  const money = moneyOf(p, pocket);
  const from = ataOf(money, mint, tp);
  return [
    ...(BigInt(amount) > 0n
      ? [
          X.token.open({ payer: owner, owner, mint, program: tp }),
          ix.act(p, {
            owner,
            pocket,
            what: {
              program: tp,
              keys: [W(from), R(mint), W(ataOf(owner, mint, tp)), S(money)],
              data: concat(new Uint8Array([12]), word(amount), new Uint8Array([decimals])),
            },
          }),
        ]
      : []),
    ix.act(p, { owner, pocket, what: { program: tp, keys: [W(from), W(money), S(money)], data: new Uint8Array([9]) } }),
  ];
}
/** the small account that pump.fun opens for somebody who trades there: closed, its deposit comes back */
const meterShut = (p, { owner, pocket, program }) => {
  const money = moneyOf(p, pocket);
  return ix.act(p, {
    owner,
    pocket,
    what: {
      program,
      keys: [W(money), W(meterOf(money, program)), R(program === PUMP ? PLACES.events : PLACES.poolEvents), R(program)],
      data: new Uint8Array([249, 69, 164, 218, 150, 103, 84, 138]),
    },
  });
};
/** Everything back: each token, the deposits that wait at pump.fun, then the pocket closes with all its SOL. What one transaction has no room for goes in the ones before: a list of lists, to sign together.
 *  tokens: [{ mint, tp, amount, decimals }]; meters: the programs where this money has such an account */
function quitting(p, { owner, pocket, tokens = [], meters = [], unitPrice = PRICE }) {
  const PER = 4;
  const out = [];
  const l = tokens.map((t) => bringing(p, { owner, pocket, ...t }));
  const end = [...meters.map((program) => meterShut(p, { owner, pocket, program })), ix.close(p, { owner, pocket })];
  const stop = ix.stop(p, { owner, pocket, yes: true });
  for (let i = 0; i < l.length; i += PER)
    out.push([...budget(70_000 + 90_000 * PER, unitPrice), ...(i === 0 ? [stop] : []), ...l.slice(i, i + PER).flat()]);
  out.push([...budget(120_000, unitPrice), ...end]);
  return out;
}

// ---------------------------------------------------------------- what the network answers
/** what the program wrote in the history of a transaction: [{ kind, mint, ... }]. left: everything that left the pocket, the deposits of accounts included */
function told(logs, program) {
  const out = [];
  let depth = [];
  for (const l of logs || []) {
    const go = /^Program (\S+) invoke \[\d+\]$/.exec(l);
    if (go) {
      depth.push(go[1]);
      continue;
    }
    if (/^Program \S+ (success|failed)/.test(l)) {
      depth.pop();
      continue;
    }
    const d = /^Program data: (\S+)$/.exec(l);
    if (!d || depth[depth.length - 1] !== program) continue;
    const b = X.base64.decode(d[1]);
    if (b.length !== 72) continue;
    const name = new TextDecoder().decode(b.slice(0, 8)).replace(/\0+$/, '');
    const v = view(b);
    const n = [40, 48, 56, 64].map((i) => v.getBigUint64(i, true));
    const mint = b58(b.slice(8, 40));
    if (name === 'bought') out.push({ kind: 'buy', mint, left: n[0], got: n[1], fee: n[2], cut: n[3] });
    else if (name === 'sold') out.push({ kind: 'sell', mint, amount: n[0], got: n[1], fee: n[2], cut: n[3] });
  }
  return out;
}
/** what was refused, by its number. Those of pump.fun (6000 and more) that say that the price moved count as ours */
const NO = {
  200: 'NotAllowed',
  201: 'IsStopped',
  202: 'TooLate',
  203: 'BadAmount',
  204: 'OverEach',
  205: 'OverDay',
  206: 'FeeTooHigh',
  207: 'OtherPool',
  208: 'TooLittle',
  209: 'BadAccount',
  210: 'BadData',
};
module.exports = {
  ix,
  WSOL,
  PUMP,
  POOLS,
  FEES,
  TILL,
  SIZE,
  PRICE,
  ALL,
  PLACES,
  WANTS,
  NO,
  inPool,
  placeOf,
  moneyOf,
  curveOf,
  poolOf,
  makerOf,
  meterOf,
  read,
  spent,
  readCurve,
  readPool,
  buybacks,
  opening,
  adding,
  taking,
  bringing,
  quitting,
  meterShut,
  told,
  budget,
  TOKEN,
  TOKEN22,
};
