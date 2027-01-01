'use strict';
// The Solana side of the payments by tweet (solana/xpay/src/lib.rs): where its accounts are, how they are read, and how its
// instructions are written. Used by the server (lib/xpay/solana.js), by the page (bundled into public/js/solana-lite.js), by the
// installation script and by the tests. Nothing here signs or sends anything by itself.
const { ed25519 } = require('@noble/curves/ed25519');
const { sha256 } = require('@noble/hashes/sha256');
const { base58, base64 } = require('@scure/base');

const SYSTEM = '1'.repeat(32); // also stands for SOL where a mint is expected
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const BUDGET = 'ComputeBudget111111111111111111111111111111';
const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
const enc = new TextEncoder();
const raw = (a) => base58.decode(a);
const b58 = (b) => base58.encode(b);
const concat = (...a) => {
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of a) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};
const word = (x) => {
  const o = new Uint8Array(8);
  new DataView(o.buffer).setBigUint64(0, BigInt.asUintN(64, BigInt(x)), true);
  return o;
};
const short = (n) => {
  const o = [];
  let v = n;
  for (;;) {
    const b = v & 0x7f;
    v >>= 7;
    if (!v) {
      o.push(b);
      break;
    }
    o.push(b | 0x80);
  }
  return new Uint8Array(o);
};
const onCurve = (b) => {
  try {
    ed25519.ExtendedPoint.fromHex(b);
    return true;
  } catch {
    return false;
  }
};

/** the address that a program makes from these seeds (bytes): never the address of a key */
function derive(seeds, program) {
  for (let bump = 255; bump >= 0; bump -= 1) {
    const h = sha256(concat(...seeds, new Uint8Array([bump]), raw(program), enc.encode('ProgramDerivedAddress')));
    if (!onCurve(h)) return b58(h);
  }
  throw new Error('no address');
}
const ataOf = (owner, mint, tokenProgram = TOKEN) => derive([raw(owner), raw(tokenProgram), raw(mint)], ATA);
const known = new Map();
const keep = (k, f) => {
  if (!known.has(k)) {
    if (known.size > 5000) known.clear();
    known.set(k, f());
  }
  return known.get(k);
};
/** the accounts of our program */
const places = (program) => ({
  config: keep(`${program}|config`, () => derive([enc.encode('config')], program)),
  vault: keep(`${program}|vault`, () => derive([enc.encode('vault')], program)),
  cap: (mint) => keep(`${program}|cap|${mint}`, () => derive([enc.encode('cap'), raw(mint)], program)),
  store: (mint) => (mint === SYSTEM ? SYSTEM : keep(`${program}|store|${mint}`, () => ataOf(derive([enc.encode('vault')], program), mint))),
  deposit: (sender, post) =>
    keep(`${program}|deposit|${sender}|${post}`, () => derive([enc.encode('deposit'), raw(sender), word(post)], program)),
  auto: (person) => keep(`${program}|auto|${person}`, () => derive([enc.encode('auto'), raw(person)], program)),
});

// ---------------------------------------------------------------- instructions: { program, keys: [[address, signs, changes]], data }
const R = (k) => [k, false, false];
const W = (k) => [k, false, true];
const S = (k) => [k, true, false];
const SW = (k) => [k, true, true];
const make = (program, what, keys, words = []) => ({
  program,
  keys,
  data: concat(new Uint8Array([what]), ...words.map((w) => (typeof w === 'string' && w.length >= 32 ? raw(w) : word(w)))),
}); // an address (32 letters or more), or a number, which may come as text ("5001")
const coin = (mint) => mint === SYSTEM;
const xpay = {
  init: (p, { owner, attester, guard }) => make(p, 0, [W(places(p).config), SW(owner), R(p), R(codeOf(p)), R(SYSTEM)], [attester, guard]),
  setCap: (p, { owner, mint, least, each, instant, daily, on = true }) =>
    make(
      p,
      1,
      [SW(owner), R(places(p).config), W(places(p).cap(mint)), R(mint), R(places(p).store(mint)), R(SYSTEM)],
      [least, each, instant, daily, on ? 1 : 0]
    ),
  /** what: pause, unpause, guard, drop, propose, accept, give, take (the owner's place) */
  admin: (p, { who, what, address = SYSTEM }) =>
    make(
      p,
      2,
      [S(who), W(places(p).config)],
      [['pause', 'unpause', 'guard', 'drop', 'propose', 'accept', 'give', 'take'].indexOf(what), address]
    ),
  deposit: (p, { sender, xId, amount, post, mint = SYSTEM, source }) => {
    const a = places(p);
    return make(
      p,
      3,
      [
        SW(sender),
        W(a.deposit(sender, post)),
        R(a.config),
        R(a.cap(mint)),
        R(SYSTEM),
        ...(coin(mint) ? [] : [W(source), W(a.store(mint)), R(TOKEN)]),
      ],
      [xId, amount, post]
    );
  },
  /** the same for a claim (attester, xId, stamp) and for its end after 24 hours (neither) */
  claim: (p, { payer, attester, deposit, to, sender, xId, stamp, mint = SYSTEM, toToken }) => {
    const a = places(p);
    return make(
      p,
      attester ? 4 : 5,
      [
        SW(payer),
        attester ? S(attester) : R(SYSTEM),
        R(a.config),
        W(a.cap(mint)),
        W(deposit),
        W(to),
        W(sender),
        R(SYSTEM),
        ...(coin(mint) ? [] : [W(a.store(mint)), W(toToken || ataOf(to, mint)), R(mint), R(a.vault), R(TOKEN), R(ATA)]),
      ],
      attester ? [xId, stamp] : []
    );
  },
  takeBack: (p, { sender, deposit, mint = SYSTEM, toToken }) => {
    const a = places(p);
    return make(p, 6, [
      SW(sender),
      W(deposit),
      R(a.config),
      R(a.cap(mint)),
      ...(coin(mint) ? [] : [W(a.store(mint)), W(toToken || ataOf(sender, mint)), R(a.vault), R(TOKEN)]),
    ]);
  },
  setAuto: (p, { person, mint = SYSTEM, xId, each, daily, until, add = 0n }) => {
    const a = places(p);
    return make(p, 7, [SW(person), W(a.auto(person)), R(a.config), R(a.cap(mint)), R(SYSTEM)], [xId, each, daily, until, add]);
  },
  stopAuto: (p, { person, mint = SYSTEM }) => make(p, 8, [SW(person), W(places(p).auto(person))], [mint]),
  /** to: the wallet paid, or null when the money waits for the X account */
  pay: (p, { payer, attester, person, fromX, toX, amount, post, stamp, to = null, mint = SYSTEM, source, toToken }) => {
    const a = places(p);
    return make(
      p,
      9,
      [
        SW(payer),
        S(attester),
        R(a.config),
        W(a.cap(mint)),
        W(a.auto(person)),
        R(SYSTEM),
        W(to || a.deposit(person, post)),
        ...(coin(mint) ? [] : [W(source), W(to ? toToken || ataOf(to, mint) : a.store(mint)), R(mint), R(a.vault), R(TOKEN), R(ATA)]),
      ],
      [fromX, toX, amount, post, stamp, to ? 1 : 0]
    );
  },
};
/** where the network keeps the code of a program deployed with its usual loader */
const codeOf = (program) => derive([raw(program)], LOADER);
const token = {
  /** opens the usual token account of `owner`, if it is not there */
  open: ({ payer, owner, mint, program = TOKEN }) => ({
    program: ATA,
    keys: [SW(payer), W(ataOf(owner, mint, program)), R(owner), R(mint), R(SYSTEM), R(program)],
    data: new Uint8Array([1]),
  }),
  approve: ({ owner, source, spender, amount }) => ({
    program: TOKEN,
    keys: [W(source), R(spender), S(owner)],
    data: concat(new Uint8Array([4]), word(amount)),
  }),
  revoke: ({ owner, source }) => ({ program: TOKEN, keys: [W(source), S(owner)], data: new Uint8Array([5]) }),
};
const system = {
  send: ({ from, to, lamports }) => ({
    program: SYSTEM,
    keys: [SW(from), W(to)],
    data: concat(new Uint8Array([2, 0, 0, 0]), word(lamports)),
  }),
};
/** the most work this transaction may use, and what is offered for each unit (in millionths of a lamport) */
const budget = ({ units, price }) => [
  { program: BUDGET, keys: [], data: concat(new Uint8Array([2]), word(units).slice(0, 4)) },
  ...(price ? [{ program: BUDGET, keys: [], data: concat(new Uint8Array([3]), word(price)) }] : []),
];

// ---------------------------------------------------------------- transactions
/** the message to sign: { bytes, signers } (the payer first) */
function compile({ payer, ixs, blockhash }) {
  const m = new Map([[payer, { s: true, w: true }]]);
  const add = (k, s, w) => {
    const e = m.get(k) || { s: false, w: false };
    m.set(k, { s: e.s || s, w: e.w || w });
  };
  for (const ix of ixs) for (const [k, s, w] of ix.keys) add(k, s, w);
  for (const ix of ixs) add(ix.program, false, false);
  const rank = ([k, e]) => (k === payer ? 0 : e.s ? (e.w ? 1 : 2) : e.w ? 3 : 4);
  const list = [...m].sort((a, b) => rank(a) - rank(b));
  const at = new Map(list.map(([k], i) => [k, i]));
  const n = (r) => list.filter((e) => rank(e) === r).length;
  const signers = list.filter(([, e]) => e.s).map(([k]) => k);
  if (list.length > 60) throw new Error('too many accounts');
  const bytes = concat(
    new Uint8Array([signers.length, n(2), n(4)]),
    short(list.length),
    ...list.map(([k]) => raw(k)),
    raw(blockhash),
    short(ixs.length),
    ...ixs.flatMap((ix) => [
      new Uint8Array([at.get(ix.program)]),
      short(ix.keys.length),
      new Uint8Array(ix.keys.map(([k]) => at.get(k))),
      short(ix.data.length),
      ix.data,
    ])
  );
  return { bytes, signers };
}
const signWith = (secret, bytes) => ed25519.sign(bytes, secret);
const addressOf = (secret) => b58(ed25519.getPublicKey(secret));
/** the transaction, with the signatures there are (address -> 64 bytes): the missing ones are left empty */
function assemble({ bytes, signers }, sigs) {
  const list = signers.map((k) => sigs[k] || new Uint8Array(64));
  const all = concat(short(list.length), ...list, bytes);
  if (all.length > 1232) throw new Error('transaction too large');
  return { base64: base64.encode(all), signature: b58(list[0]), whole: signers.every((k) => sigs[k]) };
}
/** reads a transaction: { bytes, signers, sigs, keys, ixs: [{ program, keys, data }], blockhash } */
function open(b64) {
  const b = base64.decode(b64);
  let i = 0;
  const len = () => {
    let n = 0;
    let s = 0;
    for (;;) {
      const x = b[i];
      i += 1;
      n |= (x & 0x7f) << s;
      if (!(x & 0x80)) return n;
      s += 7;
    }
  };
  const count = len();
  const list = [];
  for (let k = 0; k < count; k += 1) {
    list.push(b.slice(i, i + 64));
    i += 64;
  }
  const bytes = b.slice(i);
  if (bytes[0] & 0x80) throw new Error('unknown kind of transaction');
  const signed = bytes[0];
  i += 3;
  const keys = [];
  const nk = len();
  for (let k = 0; k < nk; k += 1) {
    keys.push(b58(b.slice(i, i + 32)));
    i += 32;
  }
  const blockhash = b58(b.slice(i, i + 32));
  i += 32;
  const ixs = [];
  const ni = len();
  for (let k = 0; k < ni; k += 1) {
    const p = b[i];
    i += 1;
    const na = len();
    const acc = [...b.slice(i, i + na)];
    i += na;
    const nd = len();
    const data = b.slice(i, i + nd);
    i += nd;
    ixs.push({ program: keys[p], keys: acc.map((x) => keys[x]), data });
  }
  if (i !== b.length || count !== signed || signed > nk) throw new Error('unreadable transaction');
  return {
    bytes,
    signers: keys.slice(0, signed),
    sigs: Object.fromEntries(keys.slice(0, signed).map((k, n) => [k, list[n]])),
    keys,
    ixs,
    blockhash,
  };
}
const verify = (address, bytes, sig) => {
  try {
    return ed25519.verify(sig, bytes, raw(address));
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------- reading its accounts
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const addr = (b, i) => b58(b.slice(i, i + 32));
const reading = {
  config: (b) => {
    if (b.length !== 176 || b[0] !== 1) return null;
    const v = view(b);
    return {
      paused: b[3] !== 0,
      round: v.getUint32(4, true),
      nextAt: Number(v.getBigInt64(8, true)),
      owner: addr(b, 16),
      nextOwner: addr(b, 48),
      attester: addr(b, 80),
      nextAttester: addr(b, 112),
      guard: addr(b, 144),
    };
  },
  cap: (b) => {
    if (b.length !== 120 || b[0] !== 2) return null;
    const v = view(b);
    const u = (i) => v.getBigUint64(i, true);
    return {
      on: b[2] === 1,
      least: u(8),
      each: u(16),
      instant: u(24),
      daily: u(32),
      used: u(40),
      since: Number(v.getBigInt64(48, true)),
      mint: addr(b, 56),
      store: addr(b, 88),
    };
  },
  deposit: (b) => {
    if (b.length !== 176 || b[0] !== 3) return null;
    const v = view(b);
    const u = (i) => v.getBigUint64(i, true);
    const t = (i) => Number(v.getBigInt64(i, true));
    return {
      state: b[2],
      round: v.getUint32(4, true),
      xId: String(u(8)),
      post: String(u(16)),
      amount: u(24),
      since: t(32),
      readyAt: t(40),
      statedAt: t(48),
      sender: addr(b, 56),
      mint: addr(b, 88),
      claimTo: addr(b, 120),
    };
  },
  auto: (b) => {
    if (b.length !== 344 || b[0] !== 4) return null;
    const v = view(b);
    const u = (i) => v.getBigUint64(i, true);
    const list = [];
    for (let k = 0; k < 4; k += 1) {
      const i = 56 + k * 72;
      if (u(i + 32) > 0n)
        list.push({
          mint: addr(b, i),
          each: u(i + 32),
          daily: u(i + 40),
          used: u(i + 48),
          since: Number(v.getBigInt64(i + 56, true)),
          until: Number(v.getBigInt64(i + 64, true)),
        });
    }
    return { xId: String(u(8)), lastPost: String(u(16)), person: addr(b, 24), list };
  },
  /** a token account: whose, how much, and what someone else may take from it */
  token: (b) => {
    if (b.length < 165) return null;
    const v = view(b);
    return {
      mint: addr(b, 0),
      owner: addr(b, 32),
      amount: v.getBigUint64(64, true),
      spender: v.getUint32(72, true) ? addr(b, 76) : null,
      frozen: b[108] === 2,
      allowed: v.getUint32(72, true) ? v.getBigUint64(121, true) : 0n,
    };
  },
};
/** what the program refused, by its number */
const NO = {
  1: 'Closed',
  2: 'NotAllowed',
  3: 'TokenOff',
  4: 'BadAmount',
  5: 'BadAccount',
  6: 'BadStatement',
  7: 'NotWaiting',
  8: 'TooEarly',
  9: 'PostDone',
  10: 'AutoOff',
  11: 'OverLimit',
  12: 'Busy',
  13: 'BadData',
};
/** the seed of the key `role` of this site on Solana, made from its key of the other networks: nothing new to keep */
const seedFrom = (role, secretHex) =>
  sha256(
    concat(
      enc.encode(`Fort Wallet, Solana, ${role}: `),
      Uint8Array.from(
        String(secretHex)
          .replace(/^0x/, '')
          .match(/.{2}/g)
          .map((h) => parseInt(h, 16))
      )
    )
  );
module.exports = {
  SYSTEM,
  TOKEN,
  TOKEN22,
  ATA,
  LOADER,
  BUDGET,
  derive,
  ataOf,
  places,
  xpay,
  token,
  system,
  budget,
  compile,
  signWith,
  addressOf,
  assemble,
  open,
  verify,
  reading,
  NO,
  seedFrom,
  codeOf,
  raw,
  b58,
  word,
  concat,
  base64,
  sizes: { config: 176, cap: 120, deposit: 176, auto: 344, token: 165 },
};
