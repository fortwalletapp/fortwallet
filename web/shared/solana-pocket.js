'use strict';
// The Solana side of the shared pockets (solana/pocket/src/lib.rs): where a pocket is, how it is read, how its instructions are written, and the whole
// transactions that open one, take money from it and close it. Used by the server (lib/pocketsol.js), by the page (bundled into public/js/solana-lite.js),
// by the installation (tools/pocket-solana.js) and by the tests. Nothing here signs or sends anything by itself.
const X = require('./solana-xpay');
const { SYSTEM, TOKEN, ATA, raw, word, concat, derive, ataOf } = X;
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
const ix = {
  /** list: [{ address, most }] */
  open: (p, { owner, salt, mint = SYSTEM, backFrom = 0, feeMost, list }) =>
    make(
      p,
      0,
      [SW(owner), W(placeOf(p, owner, salt)), R(mint), R(SYSTEM)],
      [salt, backFrom, feeMost, list.length, ...list.flatMap((w) => [w.address, w.most])]
    ),
  take: (p, { payer, wallet, pocket, mint = SYSTEM, amount, fee }) =>
    make(
      p,
      1,
      [
        SW(payer),
        coin(mint) ? SW(wallet) : S(wallet),
        W(pocket),
        ...(coin(mint) ? [] : [W(ataOf(pocket, mint)), W(ataOf(wallet, mint)), R(mint), R(SYSTEM), R(TOKEN), R(ATA)]),
      ],
      [amount, fee]
    ),
  sweep: (p, { owner, pocket, mint, from }) =>
    make(p, 2, [SW(owner), W(pocket), W(from || ataOf(pocket, mint)), W(ataOf(owner, mint)), R(TOKEN)]),
  close: (p, { owner, pocket }) => make(p, 3, [SW(owner), W(pocket)]),
};
/** tokens from someone who signs, to an account that exists */
const tokenSend = ({ owner, from, to, amount }) => ({
  program: TOKEN,
  keys: [W(from), W(to), S(owner)],
  data: concat(new Uint8Array([3]), word(amount)),
});
const budget = (units, price) => X.budget({ units, price });

/** Everything that opening a pocket does, in one transaction: it happens entirely or not at all. The account and its list, the SOL for the network fees of
 *  each wallet, the money, and the price. price: { mint, amount, to } (to: a wallet; its usual token account must exist) or null */
function opening(p, { owner, salt, mint = SYSTEM, backFrom = 0, feeMost, list, amount, price = null, units = 260_000, unitPrice = PRICE }) {
  const pocket = placeOf(p, owner, salt);
  const aside = BigInt(feeMost) * BigInt(list.length);
  const l = [...budget(units, unitPrice), ix.open(p, { owner, salt, mint, backFrom, feeMost, list })];
  const sol = aside + (coin(mint) ? BigInt(amount) : 0n);
  if (sol > 0n) l.push(X.system.send({ from: owner, to: pocket, lamports: sol }));
  if (!coin(mint)) {
    l.push(X.token.open({ payer: owner, owner: pocket, mint }));
    if (BigInt(amount) > 0n) l.push(tokenSend({ owner, from: ataOf(owner, mint), to: ataOf(pocket, mint), amount }));
  }
  if (price && BigInt(price.amount) > 0n)
    l.push(tokenSend({ owner, from: ataOf(owner, price.mint), to: ataOf(price.to, price.mint), amount: price.amount }));
  return { pocket, ixs: l };
}
/** Taking back all that is left: the tokens first, then the pocket closes and its SOL comes back. The owner's own token account is opened again if it is gone */
const closing = (p, { owner, pocket, mint = SYSTEM, unitPrice = PRICE }) => [
  ...budget(120_000, unitPrice),
  ...(coin(mint) ? [] : [X.token.open({ payer: owner, owner, mint }), ix.sweep(p, { owner, pocket, mint })]),
  ix.close(p, { owner, pocket }),
];
/** one wallet takes money, and `payer` pays the network */
const taking = (p, o) => [...budget(o.units || 90_000, o.unitPrice === undefined ? PRICE : o.unitPrice), ix.take(p, o)];
/** more money in a pocket: an ordinary transfer */
const adding = ({ owner, pocket, mint = SYSTEM, amount, unitPrice = PRICE }) => [
  ...budget(80_000, unitPrice),
  ...(coin(mint)
    ? [X.system.send({ from: owner, to: pocket, lamports: amount })]
    : [
        X.token.open({ payer: owner, owner: pocket, mint }),
        tokenSend({ owner, from: ataOf(owner, mint), to: ataOf(pocket, mint), amount }),
      ]),
];

/** a pocket, from the bytes of its account. null: this is not one */
function read(b) {
  if (!b || b.length < HEAD || b[0] !== 1 || b.length !== size(b[2])) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u = (i) => v.getBigUint64(i, true);
  const a = (i) => X.b58(b.slice(i, i + 32));
  const wallets = [];
  for (let k = 0; k < b[2]; k += 1) {
    const i = HEAD + k * EACH;
    wallets.push({ address: a(i), most: u(i + 32), taken: u(i + 40), fees: u(i + 48) });
  }
  return {
    salt: u(8),
    since: Number(v.getBigInt64(16, true)),
    backFrom: Number(v.getBigInt64(24, true)),
    feeMost: u(32),
    owner: a(40),
    mint: a(72),
    wallets,
  };
}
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
module.exports = { ix, placeOf, size, opening, closing, taking, adding, tokenSend, read, NO, LIST, PRICE, HEAD, EACH, isExactly, sameIx };
