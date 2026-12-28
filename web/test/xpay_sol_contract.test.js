'use strict';
// The Solana contract of the payments by tweet (solana/xpay/src/lib.rs), attacked rule by rule on a Solana network in memory. Also: it is the compiled
// file that the site deploys (lib/xpay/fortxpay.so).   node --test test/xpay_sol_contract.test.js
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { SolChain } = require('./sol-chain');
const X = require('../shared/solana-xpay');
const HOUR = 3600;
const DAY = 86_400;
const SOL = 1_000_000_000n;
const usd = (n) => BigInt(Math.round(n * 1e6));
const sol = (n) => BigInt(Math.round(n * 1e9));
const Z = X.SYSTEM;
const FEE = 5000n;
const T0 = 1_800_000_000;
const postAt = (sec) => (BigInt(sec) * 1000n - 1288834974657n) << 22n;
let serial = 0n;
const newPost = (c) => {
  serial += 1n;
  return postAt(c.time) + serial;
};

/** a network where the contract is installed: owner, server's two keys, SOL and a dollar token switched on */
function world() {
  const c = new SolChain({ time: T0 });
  const P = c.key().address;
  const at = X.places(P);
  const owner = c.wallet();
  const att = c.key();
  const rel = c.wallet();
  const mint = c.mint(6);
  const w = { c, P, at, owner, att, rel, mint, X: X.xpay };
  c.deploy(P, owner.address);
  w.do = (ix, keys) => c.send(ix, keys);
  w.yes = (ix, keys, m) => {
    const r = c.send(ix, keys);
    assert.ok(r.ok, `${m || 'refused'}: ${r.why} ${(r.logs || []).slice(-3).join(' | ')}`);
    return r;
  };
  w.no = (ix, keys, why, m) => {
    const r = c.send(ix, keys);
    assert.ok(!r.ok, `accepted: ${m || why}`);
    if (why) assert.equal(r.why, why, `${m || ''} ${r.text || r.why}`);
    return r;
  };
  w.yes(X.xpay.init(P, { owner: owner.address, attester: att.address, guard: rel.address }), [owner]);
  w.open();
  return w;
}
Object.defineProperty(Object.prototype, 'open', {
  value() {
    // the owner opens the store of the token, then sets both caps
    const { c, P, owner, mint } = this;
    this.yes(
      [
        X.token.open({ payer: owner.address, owner: X.places(P).vault, mint }),
        X.xpay.setCap(P, { owner: owner.address, mint, least: usd(0.1), each: usd(200), instant: usd(50), daily: usd(500) }),
        X.xpay.setCap(P, { owner: owner.address, mint: Z, least: sol(0.002), each: sol(3.2), instant: sol(0.8), daily: sol(8) }),
      ],
      [owner]
    );
    this.store = X.places(P).store(mint);
    void c;
  },
  configurable: true,
  enumerable: false,
});
const person = (w, { lamports = 10n * SOL, dollars = 1000 } = {}) => {
  const k = w.c.wallet(lamports);
  if (dollars) w.c.give(k.address, w.mint, usd(dollars));
  k.token = X.ataOf(k.address, w.mint);
  return k;
};
const put = (w, s, o) => {
  const post = o.post === undefined ? newPost(w.c) : o.post;
  const mint = o.mint || Z;
  w.yes(X.xpay.deposit(w.P, { sender: s.address, xId: o.xId, amount: o.amount, post, mint, source: s.token }), [s], 'deposit');
  return { address: w.at.deposit(s.address, post), post, sender: s.address, mint, xId: o.xId, amount: o.amount };
};
const claimIx = (w, d, to, o = {}) =>
  X.xpay.claim(w.P, {
    payer: (o.payer || w.rel).address,
    attester: (o.att || w.att).address,
    deposit: d.address,
    to,
    sender: d.sender,
    xId: o.xId === undefined ? d.xId : o.xId,
    stamp: o.stamp === undefined ? w.c.time : o.stamp,
    mint: d.mint,
  });
const finishIx = (w, d, to, o = {}) =>
  X.xpay.claim(w.P, { payer: (o.payer || w.rel).address, deposit: d.address, to, sender: d.sender, mint: d.mint });
const backIx = (w, d, s, o = {}) => X.xpay.takeBack(w.P, { sender: s.address, deposit: d.address, mint: d.mint, ...o });

test('installing: only whoever deployed it, once', () => {
  const c = new SolChain({ time: T0 });
  const P = c.key().address;
  const owner = c.wallet();
  const eve = c.wallet();
  c.deploy(P, owner.address);
  const at = X.places(P);
  const a = c.key().address;
  const g = c.key().address;
  const go = (o) => c.send(X.xpay.init(P, { owner: o.address, attester: a, guard: g }), [o]);
  assert.equal(go(eve).why, 'NotAllowed');
  c.fund(at.config, 1000n); // someone sent a little SOL to its address first: it must not block it
  const other = c.key().address;
  c.svm.addProgram(other, require('node:fs').readFileSync(require('./sol-chain').SO));
  c.authority(other, eve.address);
  const ix = X.xpay.init(P, { owner: eve.address, attester: a, guard: g });
  ix.keys[3][0] = X.codeOf(other);
  assert.equal(c.send(ix, [eve]).why, 'BadAccount');
  ix.keys[2][0] = other;
  assert.equal(c.send(ix, [eve]).why, 'BadAccount'); // another program that she did deploy
  assert.equal(c.send({ ...X.xpay.init(P, { owner: owner.address, attester: Z, guard: g }) }, [owner]).why, 'BadAccount');
  const unsigned = X.xpay.init(P, { owner: owner.address, attester: a, guard: g });
  unsigned.keys[1][1] = false;
  assert.equal(c.send(unsigned, [eve]).ok, false);
  assert.equal(go(owner).ok, true);
  const k = c.read('config', at.config);
  assert.equal(k.owner, owner.address);
  assert.equal(k.attester, a);
  assert.equal(k.guard, g);
  assert.equal(go(owner).ok, false);
  assert.equal(go(eve).ok, false);
  const c2 = new SolChain({ time: T0 });
  c2.deploy(P, null);
  const o2 = c2.wallet();
  assert.equal(c2.send(X.xpay.init(P, { owner: o2.address, attester: a, guard: g }), [o2]).why, 'NotAllowed'); // made final without being installed: nobody can
});
test('tokens and caps: the owner only, and the money can only be kept in the vault of the contract', () => {
  const w = world();
  const { c, P, owner } = w;
  const eve = c.wallet();
  const m = c.mint(6);
  const cap = { least: 1n, each: 10n, instant: 5n, daily: 20n };
  const ix = (o) => X.xpay.setCap(P, { owner: owner.address, mint: m, ...cap, ...o });
  w.no(ix({}), [owner], 'BadAccount', 'no store yet');
  w.yes(X.token.open({ payer: owner.address, owner: w.at.vault, mint: m }), [owner]);
  w.no(ix({ owner: eve.address }), [eve], 'NotAllowed');
  w.no(ix({ least: 11n }), [owner], 'BadAmount');
  w.no(ix({ instant: 11n }), [owner], 'BadAmount');
  w.no(ix({ daily: 9n }), [owner], 'BadAmount');
  const mine = c.give(owner.address, m, 5n);
  const bad = ix({});
  bad.keys[4][0] = mine;
  w.no(bad, [owner], 'BadAccount', 'a store that belongs to someone');
  const odd = c.key().address;
  const d = Uint8Array.from(c.get(w.at.store(m)).data);
  d[129] = 1;
  d.set(X.raw(eve.address), 133);
  c.set(odd, { lamports: c.rent(165), data: d, owner: X.TOKEN });
  bad.keys[4][0] = odd;
  w.no(bad, [owner], 'BadAccount', 'a store that someone else can close');
  const wrong = ix({});
  wrong.keys[2][0] = w.at.cap(w.mint);
  w.no(wrong, [owner], 'BadAccount', 'the caps of another token');
  w.yes(ix({}), [owner]);
  assert.equal(c.read('cap', w.at.cap(m)).store, w.at.store(m));
  const spare = c.key().address;
  c.set(spare, { lamports: c.rent(165), data: Uint8Array.from(c.get(w.at.store(m)).data), owner: X.TOKEN });
  const move = ix({});
  move.keys[4][0] = spare;
  w.no(move, [owner], 'BadAccount', 'the store never changes');
  w.yes(ix({ on: false }), [owner]);
  const s = person(w);
  c.give(s.address, m, 100n);
  w.no(X.xpay.deposit(P, { sender: s.address, xId: 7n, amount: 5n, post: 1n, mint: m, source: X.ataOf(s.address, m) }), [s], 'TokenOff');
});
test('money for an X account: SOL and a token, exact amounts, and what is refused', () => {
  const w = world();
  const { c, P } = w;
  const s = person(w);
  const before = c.sol(s.address);
  const d = put(w, s, { xId: 42n, amount: sol(0.01) });
  const r = c.read('deposit', d.address);
  assert.equal(r.amount, sol(0.01));
  assert.equal(r.xId, '42');
  assert.equal(r.state, 1);
  assert.equal(r.sender, s.address);
  assert.equal(r.mint, Z);
  assert.equal(r.since, c.time);
  assert.equal(c.sol(d.address), sol(0.01) + c.rent(176));
  assert.equal(c.sol(s.address), before - sol(0.01) - c.rent(176) - FEE);
  const t = put(w, s, { xId: 42n, amount: usd(5), mint: w.mint });
  assert.equal(c.tokens(w.at.vault, w.mint), usd(5));
  assert.equal(c.tokens(s.address, w.mint), usd(995));
  assert.equal(c.sol(t.address), c.rent(176));
  const ix = (o) =>
    X.xpay.deposit(P, { sender: s.address, xId: 42n, amount: usd(5), post: newPost(c), mint: w.mint, source: s.token, ...o });
  w.no(ix({ amount: usd(201) }), [s], 'BadAmount');
  w.no(ix({ amount: usd(0.09) }), [s], 'BadAmount');
  w.no(ix({ amount: 0n }), [s], 'BadAmount');
  w.no(ix({ xId: 0n }), [s], 'BadAccount');
  w.no(ix({ amount: usd(1000) }), [s], 'BadAmount');
  w.no(ix({ post: t.post }), [s], 'PostDone', 'the same post twice');
  const eve = person(w, { dollars: 0 });
  w.no({ ...ix({}), keys: ix({ sender: eve.address }).keys }, [eve], null, 'the tokens of someone else');
  const far = ix({});
  far.keys[6][0] = s.token;
  w.no(far, [s], 'BadAccount', 'not the store');
  const near = ix({});
  near.keys[1][0] = c.key().address;
  w.no(near, [s], 'BadAccount', 'not the right address');
  const lone = ix({});
  lone.keys = lone.keys.slice(0, 4);
  assert.equal(w.do(lone, [s]).ok, false);
  const sig = ix({});
  sig.keys[0][1] = false;
  assert.equal(w.do(sig, [eve]).ok, false);
  const fake = ix({});
  fake.keys[3][0] = c.key().address;
  c.set(fake.keys[3][0], { lamports: SOL, data: Uint8Array.from(c.get(w.at.cap(w.mint)).data), owner: c.key().address });
  w.no(fake, [s], 'BadAccount', 'caps written by another program');
  const mix = ix({});
  mix.keys[3][0] = w.at.config;
  w.no(mix, [s], 'BadAccount', 'the settings instead of the caps');
  const post = newPost(c);
  c.fund(w.at.deposit(s.address, post), 5_000_000n);
  put(w, s, { xId: 9n, amount: sol(0.5), post });
  assert.equal(c.read('deposit', w.at.deposit(s.address, post)).amount, sol(0.5)); // SOL sent first to the address of the deposit does not block it
  assert.equal(w.do({ ...ix({}), data: ix({}).data.slice(0, 20) }, [s]).why, 'BadData');
  assert.equal(w.do({ ...ix({}), data: new Uint8Array([99]) }, [s]).why, 'BadData');
  assert.equal(w.do({ ...ix({}), data: new Uint8Array() }, [s]).why, 'BadData');
});
test('claiming SOL: only with the signature of the server, to the wallet it names, once', () => {
  const w = world();
  const { c } = w;
  const s = person(w);
  const d = put(w, s, { xId: 42n, amount: sol(0.01) });
  const al = c.key();
  const eve = c.wallet();
  const had = c.sol(s.address);
  const rel = c.sol(w.rel.address);
  w.no(claimIx(w, d, eve.address, { att: eve, payer: eve }), [eve], 'NotAllowed', 'signed by herself');
  const u = claimIx(w, d, eve.address, { payer: eve });
  u.keys[1][1] = false;
  w.no(u, [eve], 'NotAllowed', 'the server did not sign');
  w.no(claimIx(w, d, al.address, { xId: 43n }), [w.rel, w.att], 'BadAccount', 'another X account');
  w.no(claimIx(w, d, al.address, { stamp: c.time - HOUR - 1 }), [w.rel, w.att], 'BadStatement');
  w.no(claimIx(w, d, al.address, { stamp: c.time + HOUR + 1 }), [w.rel, w.att], 'BadStatement');
  w.no(claimIx(w, d, Z), [w.rel, w.att], 'BadAccount', 'to nobody');
  w.no(claimIx(w, d, w.at.config), [w.rel, w.att], 'BadAccount', 'to the contract itself');
  w.no(
    { ...claimIx(w, d, al.address), keys: claimIx(w, { ...d, sender: eve.address }, al.address).keys },
    [w.rel, w.att],
    'BadAccount',
    'a wrong sender'
  );
  w.no(finishIx(w, d, al.address), [w.rel], 'NotWaiting');
  w.yes(claimIx(w, d, al.address), [w.rel, w.att]);
  assert.equal(c.sol(al.address), sol(0.01));
  assert.equal(c.get(d.address), null);
  assert.equal(c.sol(s.address), had + c.rent(176), 'what kept the deposit open comes back to the sender');
  assert.equal(c.sol(w.rel.address), rel - 15n * FEE, 'the server only paid the network fees');
  w.no(claimIx(w, d, al.address), [w.rel, w.att], 'BadAccount', 'twice');
  assert.equal(c.sol(al.address), sol(0.01));
  // the money of one deposit never pays another one
  const a = put(w, s, { xId: 1n, amount: sol(0.1) });
  const b = put(w, s, { xId: 2n, amount: sol(0.2) });
  w.yes(claimIx(w, a, al.address), [w.rel, w.att]);
  assert.equal(c.sol(b.address), sol(0.2) + c.rent(176));
});
test('claiming a token: the account of the person is opened with what the sender put in; the server pays only the network fee', () => {
  const w = world();
  const { c, mint } = w;
  const s = person(w);
  const al = c.key();
  const d = put(w, s, { xId: 42n, amount: usd(5), mint });
  let rel = c.sol(w.rel.address);
  let had = c.sol(s.address);
  w.yes(claimIx(w, d, al.address), [w.rel, w.att]);
  assert.equal(c.tokens(al.address, mint), usd(5));
  assert.equal(c.sol(al.address), 0n);
  assert.equal(c.tokens(w.at.vault, mint), 0n);
  assert.equal(c.sol(w.rel.address), rel - 2n * FEE);
  assert.equal(c.sol(s.address), had + c.rent(176) - c.rent(165));
  const e = put(w, s, { xId: 42n, amount: usd(6), mint });
  rel = c.sol(w.rel.address);
  had = c.sol(s.address);
  w.yes(claimIx(w, e, al.address), [w.rel, w.att]);
  assert.equal(c.tokens(al.address, mint), usd(11));
  assert.equal(c.sol(w.rel.address), rel - 2n * FEE);
  assert.equal(c.sol(s.address), had + c.rent(176)); // the account exists: all of it comes back to the sender
  // the sender emptied their wallet: too little to put back there, so the payer keeps it, and the claim still works
  const p = person(w, { lamports: 10_000_000n });
  const f = put(w, p, { xId: 42n, amount: usd(1), mint });
  c.set(p.address, { lamports: 0n });
  const bo = c.key();
  rel = c.sol(w.rel.address);
  w.yes(claimIx(w, f, bo.address), [w.rel, w.att]);
  assert.equal(c.tokens(bo.address, mint), usd(1));
  assert.equal(c.sol(w.rel.address), rel - 2n * FEE + c.rent(176) - c.rent(165));
  // the person pays the fee themselves
  const g = put(w, s, { xId: 42n, amount: usd(2), mint });
  const cy = c.wallet(20_000_000n);
  w.yes(claimIx(w, g, cy.address, { payer: cy }), [cy, w.att]);
  assert.equal(c.tokens(cy.address, mint), usd(2));
  assert.equal(c.sol(cy.address), 20_000_000n - 2n * FEE);
  // tricks: the token account of someone else, another token, another store
  const h = put(w, s, { xId: 42n, amount: usd(3), mint });
  const eve = person(w);
  const x = claimIx(w, h, al.address);
  x.keys[9][0] = eve.token;
  w.no(x, [w.rel, w.att], 'BadAccount', 'into the account of someone else');
  const other = c.mint(6);
  const y = claimIx(w, h, al.address);
  y.keys[10][0] = other;
  y.keys[9][0] = X.ataOf(al.address, other);
  assert.equal(w.do(y, [w.rel, w.att]).ok, false);
  const v = claimIx(w, h, al.address);
  v.keys[8][0] = eve.token;
  w.no(v, [w.rel, w.att], 'BadAccount', 'another store');
  const q = claimIx(w, h, al.address);
  q.keys[3][0] = w.at.cap(Z);
  w.no(q, [w.rel, w.att], 'BadAccount', 'the caps of SOL for a token');
  assert.equal(c.tokens(w.at.vault, mint), usd(3));
});
test('a larger claim waits 24 hours; the sender can take it back; anyone can finish it; a newer statement wins until then', () => {
  const w = world();
  const { c, mint } = w;
  const s = person(w);
  const thief = c.key();
  const al = c.key();
  const any = c.wallet();
  const d = put(w, s, { xId: 42n, amount: usd(120), mint });
  w.yes(claimIx(w, d, thief.address), [w.rel, w.att]);
  let r = c.read('deposit', d.address);
  assert.equal(r.state, 2);
  assert.equal(r.readyAt, c.time + DAY);
  assert.equal(c.tokens(thief.address, mint), 0n);
  w.no(claimIx(w, d, thief.address), [w.rel, w.att], 'NotWaiting', 'the same claim again');
  w.no(finishIx(w, d, thief.address, { payer: any }), [any], 'TooEarly');
  c.jump(DAY - 100);
  w.no(claimIx(w, d, al.address, { stamp: r.statedAt }), [w.rel, w.att], 'BadStatement', 'an old statement');
  c.jump(-DAY + 100 + 10);
  w.no(claimIx(w, d, al.address, { stamp: r.statedAt }), [w.rel, w.att], 'NotWaiting', 'not newer');
  w.yes(claimIx(w, d, al.address), [w.rel, w.att]);
  r = c.read('deposit', d.address);
  assert.equal(r.claimTo, al.address); // the owner of the X account took it back from a thief
  c.jump(DAY - 1);
  w.no(finishIx(w, d, al.address, { payer: any }), [any], 'TooEarly');
  c.jump(1);
  w.no(finishIx(w, d, thief.address, { payer: any }), [any], 'BadAccount', 'to the thief');
  w.no(claimIx(w, d, thief.address), [w.rel, w.att], 'NotWaiting', 'too late to change it');
  w.no(backIx(w, d, s), [s], 'NotWaiting', 'it belongs to the recipient now');
  w.yes(finishIx(w, d, al.address, { payer: any }), [any]);
  assert.equal(c.tokens(al.address, mint), usd(120));
  assert.equal(c.get(d.address), null);
  const e = put(w, s, { xId: 42n, amount: sol(1) });
  w.yes(claimIx(w, e, thief.address), [w.rel, w.att]);
  c.jump(DAY - 1);
  const had = c.sol(s.address);
  w.yes(backIx(w, e, s), [s]);
  assert.equal(c.sol(s.address), had + sol(1) + c.rent(176) - FEE);
  w.no(finishIx(w, e, thief.address), [w.rel], 'BadAccount');
});
test('taking money back: the first hour, after 30 days, and only the sender', () => {
  const w = world();
  const { c, mint } = w;
  const s = person(w);
  const eve = person(w);
  const d = put(w, s, { xId: 42n, amount: usd(5), mint });
  w.no(backIx(w, d, eve), [eve], 'NotAllowed');
  w.no(backIx(w, { ...d }, s, { toToken: eve.token }), [s], 'BadAccount', 'into the account of someone else');
  c.jump(HOUR);
  w.yes(backIx(w, d, s), [s]);
  assert.equal(c.tokens(s.address, mint), usd(1000));
  w.no(backIx(w, d, s), [s], 'BadAccount');
  const e = put(w, s, { xId: 42n, amount: usd(5), mint });
  c.jump(HOUR + 1);
  w.no(backIx(w, e, s), [s], 'TooEarly');
  c.jump(30 * DAY - HOUR - 2);
  w.no(backIx(w, e, s), [s], 'TooEarly');
  c.jump(1);
  w.yes(backIx(w, e, s), [s]);
  assert.equal(c.tokens(s.address, mint), usd(1000));
  assert.equal(c.tokens(w.at.vault, mint), 0n);
  const f = put(w, s, { xId: 42n, amount: sol(0.5) });
  c.jump(31 * DAY);
  w.yes(claimIx(w, f, eve.address), [w.rel, w.att]); // nobody took it back: it can still be claimed
  const g = put(w, s, { xId: 42n, amount: sol(0.5) });
  const other = put(w, eve, { xId: 42n, amount: sol(0.7) });
  const x = backIx(w, g, s);
  x.keys[1][0] = other.address;
  w.no(x, [s], 'NotAllowed', 'the deposit of someone else');
});
test('paused, or the key of the server being replaced: nothing leaves to anyone, every sender takes their money back', () => {
  const w = world();
  const { c, P, owner, mint } = w;
  const s = person(w);
  const al = c.key();
  const admin = (what, o = {}) => X.xpay.admin(P, { who: (o.who || owner).address, what, address: o.address });
  const eve = c.wallet();
  const mk = () => put(w, s, { xId: 42n, amount: usd(100), mint });
  for (const what of ['pause', 'unpause', 'guard', 'drop', 'propose', 'accept', 'give', 'take'])
    w.no(admin(what, { who: eve, address: eve.address }), [eve], 'NotAllowed', what);
  for (const what of ['unpause', 'guard', 'drop', 'propose', 'accept', 'give', 'take'])
    w.no(admin(what, { who: w.rel, address: w.rel.address }), [w.rel], 'NotAllowed', `the guard: ${what}`);
  const a = mk();
  const b = mk();
  w.yes(claimIx(w, b, al.address), [w.rel, w.att]);
  c.jump(2 * HOUR);
  w.no(backIx(w, a, s), [s], 'TooEarly');
  w.yes(admin('pause', { who: w.rel }), [w.rel]);
  w.no(claimIx(w, a, al.address), [w.rel, w.att], 'Closed');
  w.no(X.xpay.deposit(P, { sender: s.address, xId: 1n, amount: usd(5), post: 5n, mint, source: s.token }), [s], 'Closed');
  w.yes(backIx(w, a, s), [s]);
  c.jump(DAY);
  w.no(finishIx(w, b, al.address), [w.rel], 'Closed');
  w.yes(backIx(w, b, s), [s]);
  assert.equal(c.tokens(s.address, mint), usd(1000));
  w.yes(admin('unpause'), [owner]);
  // a new key of the server: 48 hours, during which senders can take their money back; claims accepted by the old one no longer count
  const d = mk();
  w.yes(claimIx(w, d, al.address), [w.rel, w.att]);
  const next = c.key();
  w.yes(admin('propose', { address: next.address }), [owner]);
  w.no(admin('accept'), [owner], 'TooEarly');
  c.jump(2 * DAY - 1);
  w.no(admin('accept'), [owner], 'TooEarly');
  const e = put(w, s, { xId: 42n, amount: usd(5), mint });
  c.jump(1);
  w.yes(admin('accept'), [owner]);
  w.no(finishIx(w, d, al.address), [w.rel], 'NotWaiting', 'accepted by the old key');
  w.no(claimIx(w, d, al.address), [w.rel, w.att], 'NotAllowed', 'the old key');
  w.yes(claimIx(w, e, al.address, { att: next }), [w.rel, next]);
  w.yes(claimIx(w, d, al.address, { att: next }), [w.rel, next]);
  assert.equal(c.read('deposit', d.address).state, 2);
  w.yes(admin('drop'), [owner]);
  assert.equal(c.read('config', w.at.config).attester, Z);
  w.no(claimIx(w, d, al.address, { att: next }), [w.rel, next], 'Closed');
  w.yes(backIx(w, d, s), [s]);
  w.yes(admin('propose', { address: next.address }), [owner]);
  w.yes(admin('propose', { address: Z }), [owner]);
  w.no(admin('accept'), [owner], 'BadAccount');
  // the owner hands over, in two steps
  const boss = c.wallet();
  w.yes(admin('give', { address: boss.address }), [owner]);
  w.no(admin('take', { who: eve }), [eve], 'NotAllowed');
  w.yes(admin('take', { who: boss }), [boss]);
  w.no(admin('pause'), [owner], 'NotAllowed');
  w.yes(admin('pause', { who: boss }), [boss]);
});
test('the daily budget of the server: past it, claims wait 24 hours; it comes back little by little', () => {
  const w = world();
  const { c, mint } = w;
  const s = person(w, { dollars: 5000 });
  const to = () => c.key().address;
  const go = () => {
    const d = put(w, s, { xId: 42n, amount: usd(50), mint });
    const al = to();
    w.yes(claimIx(w, d, al), [w.rel, w.att]);
    return c.tokens(al, mint) > 0n;
  };
  for (let i = 0; i < 10; i += 1) assert.equal(go(), true, String(i));
  assert.equal(go(), false);
  c.jump(DAY / 10 - 10);
  assert.equal(go(), false);
  c.jump(12);
  assert.equal(go(), true);
  assert.equal(go(), false);
  c.jump(DAY);
  assert.equal(go(), true);
  const k = c.read('cap', w.at.cap(mint));
  assert.equal(k.used, usd(50));
  assert.equal(k.since, c.time);
});
const autoOn = (w, p, o = {}) =>
  w.yes(
    [
      X.xpay.setAuto(w.P, {
        person: p.address,
        mint: o.mint || w.mint,
        xId: o.xId || 7n,
        each: o.each,
        daily: o.daily,
        until: o.until || w.c.time + 30 * DAY,
        add: o.add || 0n,
      }),
      ...((o.mint || w.mint) === Z
        ? []
        : [X.token.approve({ owner: p.address, source: p.token, spender: w.at.vault, amount: o.total || o.daily * 2n })]),
    ],
    [p],
    'auto'
  );
const payIx = (w, p, o) =>
  X.xpay.pay(w.P, {
    payer: w.rel.address,
    attester: (o.att || w.att).address,
    person: p.address,
    fromX: o.fromX === undefined ? 7n : o.fromX,
    toX: o.toX === undefined ? 42n : o.toX,
    amount: o.amount,
    post: o.post || newPost(w.c),
    stamp: o.stamp || w.c.time,
    to: o.to || null,
    mint: o.mint || w.mint,
    source: o.source || p.token,
  });
test('payments ordered by a tweet, a token: within the limits signed, from wallet to wallet; the pocket pays for opening accounts', () => {
  const w = world();
  const { c, mint } = w;
  const p = person(w);
  const al = c.key();
  const two = [w.rel, w.att];
  w.no(payIx(w, p, { amount: usd(1), to: al.address }), two, 'BadAccount', 'never switched on');
  autoOn(w, p, { each: usd(20), daily: usd(30), total: usd(60), add: sol(0.01) });
  const a = c.read('auto', w.at.auto(p.address));
  assert.equal(a.xId, '7');
  assert.equal(a.list.length, 1);
  assert.equal(c.sol(w.at.auto(p.address)), c.rent(344) + sol(0.01));
  const rel = c.sol(w.rel.address);
  w.yes(payIx(w, p, { amount: usd(5), to: al.address }), two);
  assert.equal(c.tokens(al.address, mint), usd(5));
  assert.equal(c.tokens(p.address, mint), usd(995));
  assert.equal(c.sol(w.rel.address), rel - 2n * FEE);
  assert.equal(c.sol(w.at.auto(p.address)), c.rent(344) + sol(0.01) - c.rent(165));
  w.yes(payIx(w, p, { amount: usd(5), to: al.address }), two);
  assert.equal(c.sol(w.at.auto(p.address)), c.rent(344) + sol(0.01) - c.rent(165));
  w.no(payIx(w, p, { amount: usd(21), to: al.address }), two, 'OverLimit');
  w.yes(payIx(w, p, { amount: usd(20), to: al.address }), two);
  w.no(payIx(w, p, { amount: usd(1), to: al.address }), two, 'OverLimit', 'the day is used up');
  c.jump(DAY);
  const post = newPost(c);
  w.yes(payIx(w, p, { amount: usd(20), to: al.address, post }), two);
  assert.equal(c.tokens(al.address, mint), usd(50));
  w.no(payIx(w, p, { amount: usd(1), to: al.address, post }), two, 'PostDone', 'the same post');
  w.no(payIx(w, p, { amount: usd(1), to: al.address, post: post - 1n }), two, 'PostDone', 'an older post');
  c.jump(DAY);
  assert.equal(w.do(payIx(w, p, { amount: usd(11), to: al.address }), two).ok, false, 'more than was approved in all');
  w.yes(payIx(w, p, { amount: usd(10), to: al.address }), two);
  assert.equal(c.tokens(p.address, mint), usd(940));
  const q = person(w);
  autoOn(w, q, { each: usd(20), daily: usd(30), total: usd(60) });
  const bo = c.key();
  const eve = c.wallet();
  w.no(payIx(w, q, { amount: usd(1), to: bo.address }), two, 'OverLimit', 'an empty pocket cannot open an account');
  w.yes(payIx(w, q, { amount: usd(1), to: al.address }), two);
  w.no(payIx(w, q, { amount: usd(1), to: al.address, fromX: 8n }), two, 'AutoOff', 'the post of someone else');
  w.no(payIx(w, q, { amount: usd(1), to: al.address, att: eve }), [w.rel, eve], 'NotAllowed');
  w.no(payIx(w, q, { amount: usd(1), to: al.address, stamp: c.time - 2 * HOUR }), two, 'BadStatement');
  c.jump(31 * DAY);
  w.no(payIx(w, q, { amount: usd(1), to: al.address }), two, 'AutoOff', 'the end date');
  autoOn(w, q, { each: usd(20), daily: usd(30) });
  w.no(
    payIx(w, q, { amount: usd(1), to: al.address, post: postAt(c.time - DAY) }),
    two,
    'PostDone',
    'a post from before it was switched on again'
  );
});
test('payments ordered by a tweet: a stolen key of the server cannot take the money that waits, nor more than each person allowed', () => {
  const w = world();
  const { c, mint } = w;
  const s = person(w);
  put(w, s, { xId: 1n, amount: usd(150), mint });
  const p = person(w);
  const v = person(w);
  autoOn(w, p, { each: usd(20), daily: usd(30), total: usd(60), add: sol(0.02) });
  const eve = c.key();
  const two = [w.rel, w.att];
  w.no(payIx(w, p, { amount: usd(20), to: eve.address, source: w.store }), two, 'BadAccount', 'from the store, where the vault could sign');
  w.no(payIx(w, p, { amount: usd(20), to: eve.address, source: v.token }), two, 'BadAccount', 'from someone who allowed nothing');
  autoOn(w, v, { each: usd(1), daily: usd(1), total: usd(500) });
  w.no(payIx(w, p, { amount: usd(20), to: eve.address, source: v.token }), two, 'BadAccount', 'from someone who allowed less');
  const x = payIx(w, p, { amount: usd(20) });
  x.keys[8][0] = X.ataOf(w.rel.address, mint);
  c.give(w.rel.address, mint, 1n);
  w.no(x, two, 'BadAccount', 'held, but not in the store');
  const y = payIx(w, p, { amount: usd(20) });
  y.keys[6][0] = c.key().address;
  w.no(y, two, 'BadAccount', 'not the right deposit');
  const z = payIx(w, p, { amount: usd(20), to: eve.address });
  z.keys[8][0] = v.token;
  w.no(z, two, 'BadAccount', 'not the account of the person named');
  assert.equal(c.tokens(w.at.vault, mint), usd(150));
  const m = payIx(w, p, { amount: usd(1), to: eve.address });
  m.data[41] = 2;
  w.no(m, two, 'BadData');
});
test('payments ordered by a tweet, for someone without a wallet: it waits, the author can take it back, the X account can claim it', () => {
  const w = world();
  const { c, mint } = w;
  const p = person(w);
  const two = [w.rel, w.att];
  autoOn(w, p, { each: usd(20), daily: usd(100), total: usd(100), add: sol(0.01) });
  const rel = c.sol(w.rel.address);
  const post = newPost(c);
  w.yes(payIx(w, p, { amount: usd(5), post }), two);
  const d = { address: w.at.deposit(p.address, post), sender: p.address, mint, xId: 42n, amount: usd(5) };
  const r = c.read('deposit', d.address);
  assert.equal(r.amount, usd(5));
  assert.equal(r.xId, '42');
  assert.equal(r.sender, p.address);
  assert.equal(c.sol(w.rel.address), rel - 2n * FEE, 'the pocket paid for the deposit, not the server');
  assert.equal(c.sol(w.at.auto(p.address)), c.rent(344) + sol(0.01) - c.rent(176));
  w.no(payIx(w, p, { amount: usd(0.05) }), two, 'BadAmount', 'dust');
  const al = c.key();
  w.yes(claimIx(w, d, al.address), two);
  assert.equal(c.tokens(al.address, mint), usd(5));
  const n = newPost(c);
  w.yes(payIx(w, p, { amount: usd(6), post: n }), two);
  const e = { address: w.at.deposit(p.address, n), sender: p.address, mint };
  w.yes(backIx(w, e, p), [p]);
  assert.equal(c.tokens(p.address, mint), usd(995));
  w.no(payIx(w, p, { amount: usd(6), post: n }), two, 'PostDone', 'the same post again after taking it back');
});
test('payments ordered by a tweet, SOL: from the pocket only, and it all comes back when switched off', () => {
  const w = world();
  const { c } = w;
  const p = person(w);
  const two = [w.rel, w.att];
  const start = c.sol(p.address);
  autoOn(w, p, { mint: Z, each: sol(0.1), daily: sol(0.25), add: sol(0.15) });
  const al = c.key();
  w.yes(payIx(w, p, { mint: Z, amount: sol(0.1), to: al.address }), two);
  assert.equal(c.sol(al.address), sol(0.1));
  w.no(payIx(w, p, { mint: Z, amount: sol(0.06), to: al.address }), two, 'OverLimit', 'more than the pocket');
  assert.equal(c.sol(p.address), start - sol(0.15) - c.rent(344) - FEE, 'the rest of the wallet is untouched');
  const post = newPost(c);
  w.yes(payIx(w, p, { mint: Z, amount: sol(0.04), post }), two);
  const d = w.at.deposit(p.address, post);
  assert.equal(c.sol(d), sol(0.04) + c.rent(176));
  w.no(payIx(w, p, { mint: Z, amount: sol(0.0095) }), two, 'OverLimit', 'the pocket cannot pay for the deposit too');
  w.yes(X.xpay.stopAuto(w.P, { person: p.address }), [p]);
  assert.equal(c.get(w.at.auto(p.address)), null);
  assert.equal(c.sol(p.address), start - sol(0.14) - c.rent(176) - 2n * FEE);
  w.no(payIx(w, p, { mint: Z, amount: sol(0.001), to: al.address }), two, 'BadAccount', 'switched off');
  // switched on again: posts from before do not count
  const old = newPost(c);
  c.jump(700);
  autoOn(w, p, { mint: Z, each: sol(0.1), daily: sol(0.25), add: sol(0.15) });
  w.no(payIx(w, p, { mint: Z, amount: sol(0.01), to: al.address, post: old }), two, 'PostDone');
  w.yes(payIx(w, p, { mint: Z, amount: sol(0.01), to: al.address }), two);
});
test('switching on and off: several coins, another X account, limits that are refused', () => {
  const w = world();
  const { c, P, owner } = w;
  const p = person(w);
  const ix = (o) =>
    X.xpay.setAuto(P, { person: p.address, mint: w.mint, xId: 7n, each: usd(5), daily: usd(10), until: c.time + DAY, ...o });
  for (const [o, why] of [
    [{ each: 0n }, 'BadAmount'],
    [{ each: usd(11) }, 'BadAmount'],
    [{ each: usd(201), daily: usd(500) }, 'BadAmount'],
    [{ xId: 0n }, 'BadAccount'],
    [{ until: c.time }, 'BadAccount'],
    [{ until: c.time - 5 }, 'BadAccount'],
    [{ until: c.time + 367 * DAY }, 'BadAccount'],
  ])
    w.no(
      ix(o),
      [p],
      why,
      JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? String(v) : v))
    );
  const more = [1, 2, 3].map(() => {
    const m = c.mint(6);
    w.yes(
      [
        X.token.open({ payer: owner.address, owner: w.at.vault, mint: m }),
        X.xpay.setCap(P, { owner: owner.address, mint: m, least: 1n, each: usd(200), instant: usd(50), daily: usd(500) }),
      ],
      [owner]
    );
    return m;
  });
  w.yes(ix({}), [p]);
  w.yes(ix({ mint: Z, each: sol(0.1), daily: sol(0.2), add: sol(0.5) }), [p]);
  w.yes(ix({ mint: more[0] }), [p]);
  w.yes(ix({ mint: more[1] }), [p]);
  w.no(ix({ mint: more[2] }), [p], 'OverLimit', 'four at most');
  w.yes(ix({ each: usd(6) }), [p]);
  assert.equal(c.read('auto', w.at.auto(p.address)).list.length, 4);
  // SOL is switched off: the pocket comes back, a little stays for opening accounts
  const eve = c.wallet();
  const steal = X.xpay.stopAuto(P, { person: eve.address });
  steal.keys[1][0] = w.at.auto(p.address);
  w.no(steal, [eve], 'NotAllowed');
  const had = c.sol(p.address);
  w.yes(X.xpay.stopAuto(P, { person: p.address, mint: Z }), [p]);
  assert.equal(c.sol(p.address), had + sol(0.49) - FEE);
  assert.equal(c.sol(w.at.auto(p.address)), c.rent(344) + sol(0.01));
  w.yes(X.xpay.stopAuto(P, { person: p.address, mint: more[1] }), [p]);
  assert.equal(c.read('auto', w.at.auto(p.address)).list.length, 2);
  // another X account: what the previous one could do ends
  w.yes(ix({ xId: 8n, mint: more[2] }), [p]);
  const a = c.read('auto', w.at.auto(p.address));
  assert.equal(a.xId, '8');
  assert.deepEqual(
    a.list.map((e) => e.mint),
    [more[2]]
  );
  w.no(payIx(w, p, { amount: usd(1), to: eve.address, fromX: 7n }), [w.rel, w.att], 'AutoOff');
  w.no(payIx(w, p, { amount: usd(1), to: eve.address, fromX: 8n }), [w.rel, w.att], 'AutoOff');
  w.yes(X.xpay.stopAuto(P, { person: p.address, mint: more[2] }), [p]);
  assert.equal(c.get(w.at.auto(p.address)), null);
  // the caps of the contract count too, and the budget of the day
  const q = person(w);
  autoOn(w, q, { each: usd(200), daily: usd(1000), total: usd(1000), add: sol(0.01) });
  const al = c.key();
  w.yes(payIx(w, q, { amount: usd(200), to: al.address }), [w.rel, w.att]);
  w.yes(payIx(w, q, { amount: usd(200), to: al.address }), [w.rel, w.att]);
  w.no(payIx(w, q, { amount: usd(101), to: al.address }), [w.rel, w.att], 'Busy');
  w.yes(X.xpay.setCap(P, { owner: owner.address, mint: w.mint, least: usd(0.1), each: usd(50), instant: usd(50), daily: usd(500) }), [
    owner,
  ]);
  w.no(payIx(w, q, { amount: usd(60), to: al.address }), [w.rel, w.att], 'BadAmount');
});
test('nobody can act for someone who did not sign, whoever pays for the transaction', () => {
  const w = world();
  const { c, P, mint, owner } = w;
  const s = person(w);
  const eve = person(w);
  const d = put(w, s, { xId: 42n, amount: usd(5), mint });
  const e = put(w, s, { xId: 42n, amount: sol(0.5) });
  autoOn(w, s, { each: usd(20), daily: usd(30), total: usd(60), add: sol(0.02) });
  const al = c.key().address;
  const strip = (ix, who) => ({ ...ix, keys: ix.keys.map(([k, sig, ch]) => [k, sig && k !== who, ch]) });
  const refused = (ix, who, m, more = []) => {
    const r = c.send(strip(ix, who), [eve, ...more]);
    assert.ok(!r.ok, `accepted: ${m}`);
    assert.match(`${r.text} ${r.why}`, /MissingRequiredSignature|missing required signature/i, `${m}: ${r.why} ${r.text}`);
  };
  refused(X.xpay.deposit(P, { sender: s.address, xId: 9n, amount: usd(5), post: newPost(c), mint, source: s.token }), s.address, 'deposit');
  refused(backIx(w, d, s), s.address, 'take back a token');
  refused(backIx(w, e, s), s.address, 'take back SOL');
  refused(
    X.xpay.setAuto(P, { person: s.address, mint, xId: 7n, each: usd(100), daily: usd(100), until: c.time + DAY }),
    s.address,
    'higher limits'
  );
  refused(X.xpay.stopAuto(P, { person: s.address, mint }), s.address, 'switching off');
  refused(
    X.xpay.setCap(P, { owner: owner.address, mint, least: 1n, each: usd(200), instant: usd(200), daily: usd(9000) }),
    owner.address,
    'caps'
  );
  for (const what of ['pause', 'drop', 'propose', 'guard', 'give'])
    refused(X.xpay.admin(P, { who: owner.address, what, address: eve.address }), owner.address, what);
  refused(X.xpay.admin(P, { who: w.rel.address, what: 'pause' }), w.rel.address, 'the guard');
  refused(claimIx(w, d, al), w.rel.address, 'claim, payer', [w.att]);
  refused(payIx(w, s, { amount: usd(1), to: eve.address }), w.rel.address, 'pay, payer', [w.att]);
  const n = new SolChain({ time: T0 });
  const boss = n.wallet();
  const thief = n.wallet();
  n.deploy(P, boss.address);
  const r = n.send(strip(X.xpay.init(P, { owner: boss.address, attester: thief.address, guard: thief.address }), boss.address), [thief]);
  assert.match(r.text, /MissingRequiredSignature|missing required signature/i);
  assert.equal(c.read('auto', w.at.auto(s.address)).list[0].each, usd(20));
  assert.equal(c.read('config', w.at.config).paused, false);
  // signing for herself, she names the accounts of someone else
  const mine = X.xpay.setAuto(P, { person: eve.address, mint, xId: 7n, each: usd(100), daily: usd(100), until: c.time + DAY });
  mine.keys[1][0] = w.at.auto(s.address);
  w.no(mine, [eve], 'NotAllowed', 'the limits of someone else');
  const far = X.xpay.setAuto(P, { person: eve.address, mint, xId: 7n, each: usd(100), daily: usd(100), until: c.time + DAY });
  far.keys[1][0] = c.key().address;
  w.no(far, [eve], 'BadAccount', 'not her address');
});
test('each check on its own: small numbers, wrong accounts beside right ones', () => {
  const w = world();
  const { c, P, mint, owner } = w;
  const p = person(w);
  const two = [w.rel, w.att];
  autoOn(w, p, { each: usd(20), daily: usd(30), total: usd(60), add: sol(0.02) });
  const al = c.key().address;
  w.no(payIx(w, p, { amount: 0n, to: al }), two, 'BadAmount', 'nothing');
  w.no(payIx(w, p, { amount: usd(21), to: al }), two, 'OverLimit', 'more than one payment may be, on a new day');
  w.no(payIx(w, p, { amount: usd(1), to: Z }), two, null, 'to nobody');
  w.no(payIx(w, p, { amount: usd(1), to: w.at.config }), two, 'BadAccount', 'to the contract');
  autoOn(w, p, { mint: Z, each: sol(0.1), daily: sol(0.2), add: sol(0.2) });
  w.no(payIx(w, p, { mint: Z, amount: sol(0.01), to: Z }), two, 'BadAccount', 'SOL to nobody');
  w.no(payIx(w, p, { mint: Z, amount: sol(0.01), to: w.at.config }), two, 'BadAccount', 'SOL to the contract');
  w.no(payIx(w, p, { mint: Z, amount: sol(0.01), to: al, toX: 0n }), two, 'BadAccount', 'no X account');
  // the caps of another coin, where only this check stands in the way
  const d = put(w, p, { xId: 42n, amount: sol(0.01) });
  const x = claimIx(w, d, al);
  x.keys[3][0] = w.at.cap(mint);
  w.no(x, two, 'BadAccount', 'SOL with the caps of the token');
  const y = backIx(w, d, p);
  y.keys[3][0] = w.at.cap(mint);
  w.no(y, [p], 'BadAccount', 'taking back SOL with the caps of the token');
  const spare = c.key().address;
  const e = put(w, p, { xId: 42n, amount: usd(5), mint });
  c.set(spare, { lamports: c.rent(165), data: Uint8Array.from(c.get(w.store).data), owner: X.TOKEN });
  const z = backIx(w, e, p);
  z.keys[4][0] = spare;
  w.no(z, [p], 'BadAccount', 'another account of the vault');
  const v = claimIx(w, e, al);
  v.keys[8][0] = spare;
  w.no(v, two, 'BadAccount', 'another account of the vault, claim');
  // a store is accepted only when it is really ours and nobody else has a say on it
  const m = c.mint(6);
  const cap = { owner: owner.address, mint: m, least: 1n, each: 10n, instant: 5n, daily: 20n };
  w.yes(X.token.open({ payer: owner.address, owner: w.at.vault, mint: m }), [owner]);
  const good = Uint8Array.from(c.get(w.at.store(m)).data);
  const put2 = (f, o = X.TOKEN, size = 165) => {
    const a = c.key().address;
    const b = new Uint8Array(size);
    b.set(good);
    f(b);
    c.set(a, { lamports: c.rent(size), data: b, owner: o });
    return a;
  };
  const bad = (a, t) => {
    const ix = X.xpay.setCap(P, cap);
    ix.keys[4][0] = a;
    w.no(ix, [owner], 'BadAccount', t);
  };
  bad(
    put2(() => {}, c.key().address),
    'made by another program'
  );
  bad(
    put2(() => {}, X.TOKEN, 200),
    'not the size of a token account'
  );
  bad(
    put2((b) => b.set(X.raw(mint), 0)),
    'of another token'
  );
  bad(
    put2((b) => {
      b[72] = 1;
      b.set(X.raw(p.address), 76);
    }),
    'with a spender'
  );
  bad(
    put2((b) => {
      b[108] = 2;
    }),
    'frozen'
  );
  bad(
    put2((b) => {
      b[129] = 1;
      b.set(X.raw(p.address), 133);
    }),
    'that someone else can close'
  );
  const fakeMint = c.key().address;
  c.set(fakeMint, { lamports: SOL, data: Uint8Array.from(c.get(m).data), owner: c.key().address });
  w.no(X.xpay.setCap(P, { ...cap, mint: fakeMint }), [owner], 'BadAccount', 'a mint made by another program');
  const two2 = X.xpay.setCap(P, cap);
  two2.data[33] = 2;
  w.no(two2, [owner], 'BadData');
  w.yes(X.xpay.setCap(P, cap), [owner]);
  w.yes(X.xpay.setCap(P, { ...cap, on: false }), [owner]);
  w.no(
    X.xpay.setAuto(P, { person: p.address, mint: m, xId: 7n, each: 1n, daily: 1n, until: c.time + DAY }),
    [p],
    'TokenOff',
    'a token that is switched off'
  );
  assert.equal(c.send({ program: P, keys: [], data: new Uint8Array([6]) }, [p]).why, 'BadData');
  const many = backIx(w, e, p);
  many.keys = [...many.keys, ...Array.from({ length: 8 }, () => [c.key().address, false, false])];
  assert.equal(c.send(many, [p]).ok, false);
  // made final: what is left of the name of the last owner counts for nothing
  const n = new SolChain({ time: T0 });
  const boss = n.wallet();
  n.deploy(P, boss.address);
  const at = X.codeOf(P);
  const a = n.get(at);
  const b = Uint8Array.from(a.data);
  b[12] = 0;
  n.set(at, { lamports: a.lamports, data: b, owner: X.LOADER });
  assert.equal(n.send(X.xpay.init(P, { owner: boss.address, attester: al, guard: al }), [boss]).why, 'NotAllowed');
});
test('thousands of random actions: the store always holds exactly what waits, and no SOL appears or disappears', () => {
  const w = world();
  const { c, mint, P } = w;
  const rnd = (n) => crypto.randomInt(n);
  const pick = (l) => l[rnd(l.length)];
  const all = Array.from({ length: 6 }, () => person(w, { dollars: 3000 }));
  const open = new Map();
  const two = [w.rel, w.att];
  let fees = 0n;
  let ok = 0;
  const did = {};
  const posts = new Map();
  const watched = () => [
    ...all.map((p) => p.address),
    ...all.map((p) => p.token),
    ...all.map((p) => w.at.auto(p.address)),
    w.rel.address,
    w.owner.address,
    ...open.keys(),
    ...extra,
  ];
  const extra = new Set();
  const total = () => [...new Set(watched())].reduce((n, a) => n + c.sol(a), 0n);
  const dollars = () => all.reduce((n, p) => n + c.tokens(p.address, mint), 0n) + c.tokens(w.at.vault, mint);
  const sum0 = total();
  const usd0 = dollars();
  for (let i = 0; i < 2500; i += 1) {
    const p = pick(all);
    const q = pick(all);
    const m = pick([Z, mint]);
    const amount = m === Z ? BigInt(rnd(1_500_000_000)) : BigInt(rnd(150_000_000));
    const what = pick(['put', 'put', 'claim', 'claim', 'claim', 'finish', 'back', 'auto', 'pay', 'pay', 'pay', 'stop', 'time', 'time']);
    let r;
    let post = newPost(c);
    const d = open.size ? pick([...open.values()]) : null;
    if (what === 'time') {
      c.jump(rnd(pick([600, 7200, 40_000, 200_000])));
      continue;
    }
    if (what === 'put') {
      if (rnd(12) === 0 && d) post = d.post;
      r = c.send(X.xpay.deposit(P, { sender: p.address, xId: BigInt(1 + rnd(4)), amount, post, mint: m, source: p.token }), [p]);
      if (r.ok) open.set(w.at.deposit(p.address, post), { address: w.at.deposit(p.address, post), sender: p.address, s: p, mint: m, post });
    } else if (what === 'auto')
      r = c.send(
        [
          X.xpay.setAuto(P, {
            person: p.address,
            mint: m,
            xId: 1n + BigInt(all.indexOf(p)),
            each: amount,
            daily: amount * 3n,
            until: c.time + rnd(400 * DAY),
            add: BigInt(rnd(100_000_000)),
          }),
          ...(m === Z ? [] : [X.token.approve({ owner: p.address, source: p.token, spender: w.at.vault, amount: amount * 4n })]),
        ],
        [p]
      );
    else if (what === 'stop') r = c.send(X.xpay.stopAuto(P, { person: p.address, mint: m }), [p]);
    else if (what === 'pay') {
      const n = amount / BigInt(1 + rnd(30));
      if (rnd(10) === 0) post = posts.get(p) || post;
      const straight = rnd(2) === 1;
      r = c.send(payIx(w, p, { amount: n, post, fromX: 1n + BigInt(all.indexOf(p)), mint: m, to: straight ? q.address : null }), two);
      if (r.ok) {
        posts.set(p, post);
        if (!straight)
          open.set(w.at.deposit(p.address, post), { address: w.at.deposit(p.address, post), sender: p.address, s: p, mint: m, post });
      }
    } else if (d) {
      const now = c.read('deposit', d.address);
      const x = BigInt(now.xId);
      r =
        what === 'claim'
          ? c.send(claimIx(w, { ...d, xId: x }, q.address), two)
          : what === 'finish'
            ? c.send(finishIx(w, d, now.claimTo === Z ? q.address : now.claimTo), [w.rel])
            : c.send(backIx(w, d, rnd(4) ? d.s : p), [rnd(4) ? d.s : p]);
      if (r.ok && !c.get(d.address)) open.delete(d.address);
    } else continue;
    if (r.signature && r.fee !== false && (r.ok || r.code !== undefined)) {
      const last = c.log.at(-1);
      if (last && last.signature === r.signature) fees += BigInt(X.open(last.base64).signers.length) * FEE;
    }
    if (r.ok) {
      ok += 1;
      did[what] = (did[what] || 0) + 1;
    }
    let held = 0n;
    for (const [a, o] of open) {
      const s = c.read('deposit', a);
      assert.ok(s, 'a deposit disappeared');
      if (o.mint === mint) held += s.amount;
      assert.ok(c.sol(a) >= c.rent(176) + (o.mint === Z ? s.amount : 0n), 'a deposit lost its SOL');
    }
    assert.equal(c.tokens(w.at.vault, mint), held, `the store after ${what}`);
  }
  assert.equal(dollars(), usd0);
  assert.equal(total() + fees, sum0);
  assert.ok(ok > 500, String(ok));
  for (const k of ['put', 'claim', 'finish', 'back', 'auto', 'pay', 'stop']) assert.ok(did[k] > 5, `${k}: ${did[k]}`);
});
test('nonsense never does anything: random accounts and random data', () => {
  const w = world();
  const { c, P, mint } = w;
  const s = person(w);
  const d = put(w, s, { xId: 42n, amount: usd(5), mint });
  const e = put(w, s, { xId: 42n, amount: sol(0.5) });
  autoOn(w, s, { each: usd(20), daily: usd(30), total: usd(60), add: sol(0.02) });
  const eve = c.wallet();
  const pool = [
    P,
    w.at.config,
    w.at.vault,
    w.at.cap(Z),
    w.at.cap(mint),
    w.store,
    d.address,
    e.address,
    w.at.auto(s.address),
    s.address,
    s.token,
    eve.address,
    X.ataOf(eve.address, mint),
    mint,
    Z,
    X.TOKEN,
    X.ATA,
    w.att.address,
    w.owner.address,
    w.rel.address,
  ];
  const len = [64, 40, 40, 24, 16, 0, 0, 40, 32, 48];
  const at = (a) => {
    const x = c.get(a);
    return x ? `${x.lamports}:${X.b58(Uint8Array.from(x.data)).slice(0, 4000)}` : '';
  };
  const state = () =>
    [w.at.config, w.at.cap(Z), w.at.cap(mint), w.store, d.address, e.address, w.at.auto(s.address), s.address, s.token].map(at).join('|');
  const was = state();
  let passed = 0;
  for (let i = 0; i < 4000; i += 1) {
    const what = i % 10;
    const n = crypto.randomInt(1, 15);
    const keys = Array.from({ length: n }, (_, k) => {
      const a = k === 0 && i % 3 ? eve.address : pool[crypto.randomInt(pool.length)];
      return [a, a === eve.address, crypto.randomInt(2) === 1];
    });
    const data = X.concat(new Uint8Array([what]), new Uint8Array(crypto.randomBytes(len[what])));
    if (what === 3 || what === 7) for (let k = 1; k <= len[what]; k += 1) if (crypto.randomInt(3)) data[k] = 0;
    const r = c.send({ program: P, keys, data }, [eve]);
    if (r.ok) passed += 1;
  }
  assert.equal(state(), was);
  void passed;
});
