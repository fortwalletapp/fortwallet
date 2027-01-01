'use strict';
// The Solana side of the shared pockets (solana/pocket/src/lib.rs), those with a list and those to claim from: where a pocket is, how it is read, how its
// instructions are written, and the whole transactions that open one, take money from it and close it. `tp`: the token program, one of the two (X.TOKEN, X.TOKEN22). Used by the server (lib/pocketsol.js), by the page (bundled into public/js/solana-lite.js),
// by the installation (tools/pocket-solana.js) and by the tests. Nothing here signs or sends anything by itself.
const X = require('./solana-xpay');
const { SYSTEM, TOKEN, TOKEN22, ATA, raw, word, concat, derive, ataOf } = X;
const enc = new TextEncoder();
const HEAD = 104;
const EACH = 56;
const PRICE = 40_000;
const LIST = 15; // the longest list for which one transaction has room, with the price and the money. PRICE: what is offered for each unit of work, in millionths of a lamport
const R = (k) => [k, false, false];
const W = (k) => [k, false, true];
const S = (k) => [k, true, false];
const SW = (k) => [k, true, true];
const coin = (m) => m === SYSTEM;
const make = (program, what, keys, words = []) => ({
  program,
  keys,
  data: concat(new Uint8Array([what]), ...words.map((w) => (typeof w === 'string' && w.length >= 32 ? raw(w) : word(w)))),
});
/** where the pocket of this owner with this number is */
const placeOf = (program, owner, salt) => derive([enc.encode('pocket'), raw(owner), word(salt)], program);
const size = (wallets) => HEAD + EACH * wallets;
const CLAIM = HEAD + 88;
const RECEIPT = 24;
const PART = 25n; // the size of a pocket to claim from, of a receipt; 0.25 %, in ten-thousandths
/** the receipt of somebody who claimed */
const receiptOf = (program, pocket, wallet) => derive([enc.encode('got'), raw(pocket), raw(wallet)], program);
const partOf = (amount) => (BigInt(amount) * PART) / 10_000n;
const ix = {
  /** list: [{ address, most }] */
  open: (p, { owner, salt, mint = SYSTEM, backFrom = 0, feeMost, list }) =>
    make(
      p,
      0,
      [SW(owner), W(placeOf(p, owner, salt)), R(mint), R(SYSTEM)],
      [salt, backFrom, feeMost, list.length, ...list.flatMap((w) => [w.address, w.most])]
    ),
  take: (p, { payer, wallet, pocket, mint = SYSTEM, amount, fee, tp = TOKEN }) =>
    make(
      p,
      1,
      [
        SW(payer),
        coin(mint) ? SW(wallet) : S(wallet),
        W(pocket),
        ...(coin(mint) ? [] : [W(ataOf(pocket, mint, tp)), W(ataOf(wallet, mint, tp)), R(mint), R(SYSTEM), R(tp), R(ATA)]),
      ],
      [amount, fee]
    ),
  /** keep: leaves the token account open (the newer program does not close one that holds a tax) */
  sweep: (p, { owner, pocket, mint, from, tp = TOKEN, keep = false }) =>
    make(
      p,
      2,
      [SW(owner), W(pocket), W(from || ataOf(pocket, mint, tp)), W(ataOf(owner, mint, tp)), R(tp), ...(tp === TOKEN ? [] : [R(mint)])],
      keep ? [1] : []
    ),
  close: (p, { owner, pocket }) => make(p, 3, [SW(owner), W(pocket)]),
  /** a pocket to claim from. key: the address of the key that is in the link, or null: open to everyone. till: the wallet that receives 0.25 % */
  openClaim: (p, { owner, salt, mint = SYSTEM, backFrom = 0, from = 0, most, key = null, till }) =>
    make(p, 4, [SW(owner), W(placeOf(p, owner, salt)), R(mint), R(SYSTEM)], [salt, backFrom, from, most, key || SYSTEM, till]),
  claim: (p, { wallet, pocket, mint = SYSTEM, key = null, till, amount, tp = TOKEN }) =>
    make(
      p,
      5,
      [
        SW(wallet),
        W(pocket),
        W(receiptOf(p, pocket, wallet)),
        key ? S(key) : R(SYSTEM),
        W(coin(mint) ? till : ataOf(till, mint, tp)),
        R(SYSTEM),
        ...(coin(mint) ? [] : [W(ataOf(pocket, mint, tp)), W(ataOf(wallet, mint, tp)), R(mint), R(tp), R(ATA)]),
      ],
      [amount]
    ),
  /** the deposit of a receipt, once its pocket is closed */
  forget: (p, { wallet, pocket }) => make(p, 6, [SW(wallet), R(pocket), W(receiptOf(p, pocket, wallet))]),
};
/** tokens from someone who signs, to an account that exists */
const tokenSend = ({ owner, from, to, amount, mint, decimals, tp = TOKEN }) =>
  tp === TOKEN
    ? { program: TOKEN, keys: [W(from), W(to), S(owner)], data: concat(new Uint8Array([3]), word(amount)) }
    : {
        program: tp,
        keys: [W(from), R(mint), W(to), S(owner)],
        data: concat(new Uint8Array([12]), word(amount), new Uint8Array([decimals])),
      };
const budget = (units, price) => X.budget({ units, price });

/** Everything that opening a pocket does, in one transaction: it happens entirely or not at all. The account and its list, the SOL for the network fees of
 *  each wallet, the money, and the price. price: { mint, amount, to } (to: a wallet; its usual token account must exist) or null */
function opening(
  p,
  {
    owner,
    salt,
    mint = SYSTEM,
    backFrom = 0,
    feeMost,
    list,
    amount,
    price = null,
    units = 260_000,
    unitPrice = PRICE,
    tp = TOKEN,
    decimals,
  }
) {
  const pocket = placeOf(p, owner, salt);
  const aside = BigInt(feeMost) * BigInt(list.length);
  return {
    pocket,
    ixs: [
      ...budget(units, unitPrice),
      ix.open(p, { owner, salt, mint, backFrom, feeMost, list }),
      ...filling({ owner, pocket, mint, amount, aside, tp, decimals }),
      ...paying({ owner, price }),
    ],
  };
}
/** the money that goes in a pocket when it is opened, and what is set aside for the network fees */
const filling = ({ owner, pocket, mint, amount, aside = 0n, tp, decimals }) => {
  const sol = BigInt(aside) + (coin(mint) ? BigInt(amount) : 0n);
  return [
    ...(sol > 0n ? [X.system.send({ from: owner, to: pocket, lamports: sol })] : []),
    ...(coin(mint)
      ? []
      : [
          X.token.open({ payer: owner, owner: pocket, mint, program: tp }),
          ...(BigInt(amount) > 0n
            ? [tokenSend({ owner, from: ataOf(owner, mint, tp), to: ataOf(pocket, mint, tp), amount, mint, decimals, tp })]
            : []),
        ]),
  ];
};
const paying = ({ owner, price }) =>
  price && BigInt(price.amount) > 0n
    ? [tokenSend({ owner, from: ataOf(owner, price.mint), to: ataOf(price.to, price.mint), amount: price.amount })]
    : [];
/** The same for a pocket to claim from. shop: the till has no account for this token yet, and the person who opens the pocket opens it: without it our part would stay in the pocket */
function openingClaim(
  p,
  {
    owner,
    salt,
    mint = SYSTEM,
    backFrom = 0,
    from = 0,
    most,
    key = null,
    till,
    amount,
    price = null,
    shop = true,
    units = 260_000,
    unitPrice = PRICE,
    tp = TOKEN,
    decimals,
  }
) {
  const pocket = placeOf(p, owner, salt);
  return {
    pocket,
    ixs: [
      ...budget(units, unitPrice),
      ix.openClaim(p, { owner, salt, mint, backFrom, from, most, key, till }),
      ...filling({ owner, pocket, mint, amount, tp, decimals }),
      ...(coin(mint) || !shop ? [] : [X.token.open({ payer: owner, owner: till, mint, program: tp })]),
      ...paying({ owner, price }),
    ],
  };
}
/** somebody claims, and pays the network */
const claiming = (p, o) => [...budget(o.units || 150_000, o.unitPrice === undefined ? PRICE : o.unitPrice), ix.claim(p, o)];
/** Taking back all that is left: the tokens first, then the pocket closes and its SOL comes back. The owner's own token account is opened again if it is gone */
const closing = (p, { owner, pocket, mint = SYSTEM, unitPrice = PRICE, tp = TOKEN, keep = false }) => [
  ...budget(120_000, unitPrice),
  ...(coin(mint) ? [] : [X.token.open({ payer: owner, owner, mint, program: tp }), ix.sweep(p, { owner, pocket, mint, tp, keep })]),
  ix.close(p, { owner, pocket }),
];
/** one wallet takes money, and `payer` pays the network */
const taking = (p, o) => [...budget(o.units || 90_000, o.unitPrice === undefined ? PRICE : o.unitPrice), ix.take(p, o)];
/** more money in a pocket: an ordinary transfer */
const adding = ({ owner, pocket, mint = SYSTEM, amount, unitPrice = PRICE, tp = TOKEN, decimals }) => [
  ...budget(80_000, unitPrice),
  ...filling({ owner, pocket, mint, amount, tp, decimals }),
];

/** a pocket, from the bytes of its account. null: this is not one. `claim`: it is one to claim from */
function read(b) {
  if (!b || b.length < HEAD || !(b[0] === 1 ? b.length === size(b[2]) : b[0] === 2 && b.length === CLAIM)) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u = (i) => v.getBigUint64(i, true);
  const t = (i) => Number(v.getBigInt64(i, true));
  const a = (i) => X.b58(b.slice(i, i + 32));
  const o = { salt: u(8), since: t(16), backFrom: t(24), owner: a(40), mint: a(72) };
  if (b[0] === 2) {
    const key = a(HEAD + 24);
    return {
      claim: true,
      ...o,
      most: u(32),
      from: t(HEAD),
      given: u(HEAD + 8),
      wallets: Number(u(HEAD + 16)),
      key: key === SYSTEM ? null : key,
      till: a(HEAD + 56),
    };
  }
  const wallets = [];
  for (let k = 0; k < b[2]; k += 1) {
    const i = HEAD + k * EACH;
    wallets.push({ address: a(i), most: u(i + 32), taken: u(i + 40), fees: u(i + 48) });
  }
  return { ...o, feeMost: u(32), wallets };
}
/** what somebody took from a pocket: { since, got }. It counts only for the pocket opened at that moment */
const receipt = (b) => {
  if (!b || b.length !== RECEIPT || b[0] !== 3) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { since: Number(v.getBigInt64(8, true)), got: v.getBigUint64(16, true) };
};
/** what the program refused, by its number (they start at 100: those of the token programs are small) */
const NO = {
  100: 'NotAllowed',
  101: 'NotOnTheList',
  102: 'BadList',
  103: 'BadDate',
  104: 'BadAmount',
  105: 'OverMaximum',
  106: 'FeeTooHigh',
  107: 'TooEarly',
  108: 'TooLittle',
  109: 'BadAccount',
  110: 'BadData',
  111: 'TooSoon',
  112: 'NeedsLink',
  113: 'NotAlone',
  114: 'StillOpen',
};
const sameIx = (a, b) =>
  a.program === b.program &&
  a.data.length === b.data.length &&
  a.data.every((x, i) => x === b.data[i]) &&
  a.keys.length === b.keys.length &&
  a.keys.every((k, i) => (Array.isArray(k) ? k[0] : k) === (Array.isArray(b.keys[i]) ? b.keys[i][0] : b.keys[i]));
/** Is this transaction (base64) exactly this list of instructions, paid by this wallet, and nothing else? What the server asks before it adds its own signature */
function isExactly(b64, payer, ixs) {
  let t;
  try {
    t = X.open(b64);
  } catch {
    return false;
  }
  const m = X.compile({ payer, ixs, blockhash: t.blockhash });
  return m.bytes.length === t.bytes.length && m.bytes.every((x, i) => x === t.bytes[i]);
}
module.exports = {
  ix,
  placeOf,
  receiptOf,
  partOf,
  size,
  opening,
  openingClaim,
  closing,
  taking,
  claiming,
  adding,
  tokenSend,
  read,
  receipt,
  NO,
  LIST,
  PRICE,
  HEAD,
  EACH,
  CLAIM,
  RECEIPT,
  PART,
  isExactly,
  sameIx,
};
