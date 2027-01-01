'use strict';
// "Clean up" (lib/cleanup.js, shared/solana-cleanup.js): the deposits that sleep in Solana's token accounts, run by the real engine of the validators in memory
// (sol-chain.js), then the server around it, then what can be recovered on the other networks.   node --test test/cleanup.test.js
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { ethers } = require('ethers');
const { createApp } = require('../server');
const { SolChain, TOKEN22 } = require('./sol-chain');
const X = require('../shared/solana-xpay');
const C = require('../shared/solana-cleanup');
const SOL = require('../shared/solana');
const RPC = require('../lib/rpc');
const { makeCleanup, makeLeftovers, readMeta, secret, amount, AD, WRAPPED } = require('../lib/cleanup');
const V = require('../views/pages');
const OLD = 2039280n;
const OLD22 = 2157600n;
const WSOL = SOL.WSOL;
const rnd = (n) => crypto.randomInt(n);

async function world() {
  const c = await new SolChain().listen(0);
  const net = {
    id: 501,
    key: 'solana',
    name: 'Solana',
    short: 'SOL',
    symbol: 'SOL',
    priceId: 'solana',
    color: '#14F195',
    rpc: c.url,
    explorer: 'https://solscan.io',
    decimals: 9,
    tokens: [],
  };
  c.mint(9, WSOL);
  const tool = makeCleanup({ solana: net, call: RPC.call, spot: { prices: async () => new Map() } });
  const rpc = (m, p) => RPC.call(net, m, p, 8000);
  const read = async (k) => {
    const r = await tool.deposit();
    return (await tool.accounts(k.address)).list.map((a) => C.sort(a, tool.least(r, a.size)));
  };
  const find = async (k, at) => (await read(k)).find((a) => a.address === at);
  const blockhash = async () => (await rpc('getLatestBlockhash', [])).value.blockhash;
  const tryOn = async (k, items) => C.rehearse({ me: k.address, items, blockhash: await blockhash(), rpc });
  /** tried, signed and sent: what the page does. The wallet must get exactly what was announced */
  const go = async (k, items) => {
    const b = await blockhash();
    const r = await C.rehearse({ me: k.address, items, blockhash: b, rpc });
    assert.ok(r.ok, JSON.stringify({ why: r.why, item: r.item && r.item.what }));
    const before = c.sol(k.address);
    const t = C.sign(k.secret, k.address, items, b);
    const seen = C.decode(t.base64);
    assert.equal(seen.owner, k.address);
    assert.equal(SOL.decodeTx(t.base64).kind, 'cleanup');
    const l = c.land(t.base64);
    assert.ok(l.ok, l.why);
    assert.equal(c.sol(k.address) - before, r.back, 'exactly what was announced');
    assert.equal(r.back, items.reduce((n, i) => n + C.gives(i), 0n) - C.cost(items));
    return r.back;
  };
  return { c, net, tool, rpc, read, find, tryOn, go, close: () => c.server.close() };
}
const held = (c, at) => X.reading.token(Uint8Array.from(c.get(at).data)).amount;

test('Solana: every kind of account, with the real programs', async (t) => {
  const w = await world();
  t.after(w.close);
  const { c, find, tryOn, go } = w;
  const rent = c.rent(165);
  const me = c.wallet(10_000_000n);
  await t.test('deposits in excess come back from both programs, and not a single token moves', async () => {
    const m = c.mint(6);
    const a = c.account({ owner: me.address, mint: m, amount: 5_000_000n, lamports: OLD });
    const b = c.account({ owner: me.address, mint: c.mint22(6), amount: 9n, program: TOKEN22, lamports: OLD });
    const ice = c.account({ owner: me.address, mint: c.mint(6), amount: 7n, lamports: OLD, frozen: true });
    const shut = c.account({ owner: me.address, mint: c.mint(6), amount: 3n, lamports: OLD, closer: c.key().address });
    const l = await Promise.all([a, b, ice, shut].map((x) => find(me, x)));
    assert.deepEqual(
      l.map((x) => [x.kind, x.shut, x.extra]),
      [
        ['held', null, OLD - rent],
        ['held', null, OLD - rent],
        ['held', 'frozen', OLD - rent],
        ['held', 'closer', OLD - rent],
      ]
    );
    await go(
      me,
      l.map((x) => ({ what: 'extra', a: x }))
    );
    assert.deepEqual(
      [a, b, ice, shut].map((x) => held(c, x)),
      [5_000_000n, 9n, 7n, 3n]
    );
    assert.deepEqual(
      [a, b, ice, shut].map((x) => BigInt(c.get(x).lamports)),
      [rent, rent, rent, rent]
    );
    assert.equal((await find(me, a)).extra, 0n, 'nothing left to take');
  });
  await t.test(
    'empty accounts close and give everything back; one that somebody else may close is found, and does not stop the others',
    async () => {
      const own = (more) => c.account({ owner: me.address, mint: c.mint(6), lamports: OLD, ...more });
      const a = own();
      const b = c.account({ owner: me.address, mint: c.mint22(6), program: TOKEN22, lamports: OLD });
      const shut = own({ closer: c.key().address });
      const ice = own({ frozen: true });
      const l = await Promise.all([a, shut, b, ice].map((x) => find(me, x)));
      assert.deepEqual(
        l.map((x) => [x.kind, x.shut]),
        [
          ['empty', null],
          ['empty', 'closer'],
          ['empty', null],
          ['empty', null],
        ]
      );
      const all = l.map((x) => ({ what: 'close', a: x }));
      const no = await tryOn(me, all);
      assert.equal(no.ok, false);
      assert.equal(no.why, 'refused');
      assert.equal(no.item, all[1], 'the guilty one is named');
      await go(
        me,
        all.filter((x) => x !== no.item)
      );
      assert.equal(c.get(a), null);
      assert.equal(c.get(b), null);
      assert.equal(c.get(ice), null, 'a frozen account that is empty closes too');
      assert.ok(c.get(shut));
    }
  );
  await t.test(
    'burning, then closing: ordinary tokens, taxed ones, ones that cannot be sent, a picture; a frozen token is refused',
    async () => {
      const tax = c.mint22(6, { fee: true });
      const a = c.account({ owner: me.address, mint: c.mint(6), amount: 123n, lamports: OLD });
      const b = c.account({ owner: me.address, mint: tax, amount: 100n, program: TOKEN22, lamports: OLD22, tax: 5n });
      const s = c.account({ owner: me.address, mint: c.mint22(2, { still: true }), amount: 5n, program: TOKEN22, lamports: OLD });
      const pic = c.account({ owner: me.address, mint: c.mint(0), amount: 1n, lamports: OLD });
      const l = await Promise.all([a, b, s, pic].map((x) => find(me, x)));
      assert.deepEqual(
        l.map((x) => [x.kind, x.tax]),
        [
          ['held', false],
          ['held', true],
          ['held', false],
          ['piece', false],
        ]
      );
      await go(
        me,
        l.map((x) => ({ what: 'burn', a: x }))
      );
      for (const x of [a, b, s, pic]) assert.equal(c.get(x), null);
      const ice = c.account({ owner: me.address, mint: c.mint(6), amount: 7n, lamports: OLD, frozen: true });
      const f = await find(me, ice);
      assert.equal(f.shut, 'frozen');
      const no = await tryOn(me, [{ what: 'burn', a: f }]);
      assert.deepEqual([no.ok, no.why, no.item.a.address], [false, 'refused', ice]);
      assert.equal(held(c, ice), 7n);
    }
  );
  await t.test('a tax left in an empty account goes back to its token first: without that, it cannot close', async () => {
    const m = c.mint22(6, { fee: true });
    const a = c.account({ owner: me.address, mint: m, program: TOKEN22, lamports: OLD22, tax: 55n });
    const x = await find(me, a);
    assert.deepEqual([x.kind, x.tax, x.size], ['empty', true, 182]);
    assert.equal((await tryOn(me, [{ what: 'close', a: { ...x, tax: false } }])).ok, false);
    await go(me, [{ what: 'close', a: x }]);
    assert.equal(c.get(a), null);
  });
  await t.test('wrapped SOL comes back with its deposit, and is never counted as a deposit in excess', async () => {
    const a = c.account({ owner: me.address, mint: WSOL, amount: 30_000_000n, native: true });
    const x = await find(me, a);
    assert.deepEqual([x.kind, x.extra, x.whole], ['wsol', 0n, 30_000_000n + rent]);
    assert.equal((await tryOn(me, [{ what: 'extra', a: x }])).ok, false, 'the network refuses the other way');
    await go(me, [{ what: 'close', a: x }]);
  });
  await t.test('a page that shows something old, or false, signs nothing', async () => {
    const a = c.account({ owner: me.address, mint: c.mint(6), amount: 5n, lamports: OLD });
    const x = await find(me, a);
    assert.equal((await tryOn(me, [{ what: 'extra', a: { ...x, extra: x.extra + 1_000_000n } }])).why, 'other', 'less than announced');
    assert.equal((await tryOn(me, [{ what: 'extra', a: { ...x, amount: 6n } }])).why, 'other', 'fewer tokens than shown');
    assert.equal((await tryOn(me, [{ what: 'close', a: x }])).ok, false, 'an account that is not empty');
    assert.equal((await tryOn(me, [{ what: 'burn', a: { ...x, amount: 4n } }])).ok, false, 'more tokens arrived meanwhile');
    assert.equal((await tryOn(me, [{ what: 'burn', a: { ...x, decimals: 5 } }])).ok, false);
    assert.equal(held(c, a), 5n);
    const thief = c.wallet(1_000_000n);
    const no = await C.rehearse({
      me: thief.address,
      items: [{ what: 'extra', a: { ...x, owner: thief.address } }],
      blockhash: '1'.repeat(32),
      rpc: w.rpc,
    });
    assert.equal(no.ok, false, 'the account of somebody else');
    assert.throws(() => C.sign(thief.secret, me.address, [{ what: 'extra', a: x }], '1'.repeat(32)), /another key/);
    const poor = c.key();
    const p = c.account({ owner: poor.address, mint: c.mint(6), amount: 5n, lamports: OLD });
    assert.equal((await tryOn(poor, [{ what: 'extra', a: await find(poor, p) }])).why, 'poor');
  });
});

test('Solana: random wallets, cleaned whole: the sum is exact, and nobody else is touched', async (t) => {
  const w = await world();
  t.after(w.close);
  const { c, read, go, tryOn } = w;
  const other = c.wallet();
  const theirs = c.account({ owner: other.address, mint: c.mint(6), amount: 1n, lamports: OLD });
  for (let n = 0; n < 12; n += 1) {
    const me = c.wallet(20_000_000n);
    for (let i = 0; i < 6 + rnd(40); i += 1) {
      const kind = rnd(8);
      const two = rnd(2) === 1;
      const base = {
        owner: me.address,
        mint: two ? c.mint22(rnd(9)) : c.mint(rnd(9)),
        program: two ? TOKEN22 : X.TOKEN,
        lamports: rnd(2) ? OLD : c.rent(165),
        amount: rnd(3) ? BigInt(rnd(1e9)) : 0n,
      };
      if (kind === 0) base.frozen = true;
      if (kind === 1) base.closer = c.key().address;
      if (kind === 2) {
        Object.assign(base, { mint: c.mint22(6, { fee: true }), program: TOKEN22, lamports: OLD22, tax: BigInt(rnd(3)) });
      }
      c.account(kind === 3 && !i ? { owner: me.address, mint: WSOL, amount: BigInt(rnd(1e8)), native: true } : base);
    }
    const list = await read(me);
    const items = list
      .map((a) =>
        !a.shut && a.kind !== 'wsol' && a.amount > 0n && rnd(2)
          ? { what: 'burn', a }
          : !a.shut && (a.kind === 'empty' || a.kind === 'wsol')
            ? { what: 'close', a }
            : a.extra > 0n
              ? { what: 'extra', a }
              : null
      )
      .filter(Boolean);
    if (!items.length) continue;
    const lots = C.lots(me.address, items);
    assert.equal(lots.flat().length, items.length);
    assert.deepEqual(new Set(lots.flat().map((i) => i.a.address)).size, items.length);
    const before = c.sol(me.address);
    let sum = 0n;
    for (const l of lots) {
      assert.ok(C.sign(me.secret, me.address, l, '1'.repeat(32)).base64.length <= Math.ceil(1232 / 3) * 4);
      sum += await go(me, l);
    }
    assert.equal(c.sol(me.address) - before, sum);
    const after = await read(me);
    assert.equal(after.length, list.length - items.filter((i) => i.what !== 'extra').length);
    assert.ok(after.every((a) => a.extra === 0n));
    for (const a of after) assert.equal(a.amount, list.find((x) => x.address === a.address).amount);
    assert.equal((await tryOn(me, [{ what: 'extra', a: list[0] }])).ok, false);
  }
  assert.equal(held(c, theirs), 1n);
  assert.equal(BigInt(c.get(theirs).lamports), OLD);
});

test('what is accepted as a clean up: nothing leaves for another address, and nothing else travels with it', () => {
  const key = (n) => {
    const secret_ = new Uint8Array(32).fill(n);
    return { secret: secret_, address: X.addressOf(secret_) };
  };
  const me = key(1);
  const you = key(2).address;
  const mint = key(3).address;
  const acc = key(4).address;
  const h = key(5).address;
  const W = (k) => [k, false, true];
  const S = (k) => [k, true, false];
  const R = (k) => [k, false, false];
  const a = {
    address: acc,
    program: X.TOKEN,
    size: 165,
    lamports: OLD,
    mint,
    owner: me.address,
    amount: 5n,
    decimals: 6,
    extra: 5n,
    whole: OLD,
    tax: false,
  };
  const tx = (ixs, k = me) => {
    const m = X.compile({ payer: k.address, ixs, blockhash: h });
    return X.assemble(m, { [k.address]: X.signWith(k.secret, m.bytes) }).base64;
  };
  const good = C.sign(me.secret, me.address, [{ what: 'extra', a }], h).base64;
  assert.deepEqual(C.decode(good), { owner: me.address, extra: [acc], closed: [], burned: [] });
  assert.equal(SOL.decodeTx(good).kind, 'cleanup');
  assert.equal(SOL.decodeTx(good).valid, true);
  assert.deepEqual(C.decode(C.sign(me.secret, me.address, [{ what: 'burn', a }], h).base64).burned, [{ account: acc, mint, amount: '5' }]);
  const ix = (d, keys, program = X.TOKEN) => ({ program, keys, data: Uint8Array.from(d) });
  const safe = ix([38], [W(acc), W(me.address), S(me.address)]);
  const bad = {
    'the SOL goes to somebody else': [ix([38], [W(acc), W(you), S(me.address)])],
    'closed for somebody else': [ix([9], [W(acc), W(you), S(me.address)])],
    'a transfer beside it': [safe, X.system.send({ from: me.address, to: you, lamports: 1n })],
    'a permission beside it': [safe, X.token.approve({ owner: me.address, source: acc, spender: you, amount: 1n })],
    'a change of owner beside it': [safe, ix([6, 2, 1, ...X.raw(you)], [W(acc), S(me.address)])],
    'tokens sent beside it': [safe, ix([12, 1, 0, 0, 0, 0, 0, 0, 0, 6], [W(acc), R(mint), W(you), S(me.address)])],
    'burned, and not closed': [ix([15, 5, 0, 0, 0, 0, 0, 0, 0, 6], [W(acc), W(mint), S(me.address)])],
    'nothing at all': [],
    'only a price': X.budget({ units: 1, price: 1 }),
    'an unknown program': [safe, ix([38], [W(acc), W(me.address), S(me.address)], you)],
    'more bytes than needed': [ix([38, 0], [W(acc), W(me.address), S(me.address)])],
    'a fee of madness': [...X.budget({ units: 1_400_000, price: 10_000_000_000n }), safe],
    'the harvest of the classic program': [safe, ix([26, 4], [W(mint), W(acc)])],
    'another order of that family': [safe, ix([26, 5], [W(mint), W(acc)], TOKEN22)],
  };
  for (const [why, ixs] of Object.entries(bad)) {
    if (!ixs.length) continue;
    assert.equal(C.decode(tx(ixs)), null, why);
    assert.notEqual(SOL.decodeTx(tx(ixs)).kind, 'cleanup', why);
  }
  {
    const m = X.compile({
      payer: me.address,
      ixs: [{ ...safe, keys: [W(acc), W(me.address), S(me.address)] }, X.system.send({ from: you, to: me.address, lamports: 1n })],
      blockhash: h,
    });
    assert.equal(C.decode(X.assemble(m, {}).base64), null, 'a second signature');
  }
  assert.equal(C.decode('AAAA'), null);
  assert.equal(C.decode(''), null);
  assert.equal(
    SOL.decodeTx(SOL.signTransfer(me.secret, { from: me.address, to: you, lamports: 5n, blockhash: h }).base64).kind,
    'native',
    'the others keep their name'
  );
});

test('small things: names, secrets, amounts, forms that we do not know', () => {
  for (const s of [
    'one two three four five six seven eight nine ten eleven twelve',
    `0x${'a'.repeat(64)}`,
    'a'.repeat(64),
    '0'.repeat(128),
    SOL.fromSeed('00'.repeat(64)).exportKey(),
    JSON.stringify([...new Uint8Array(64)]),
    JSON.stringify([...new Uint8Array(64)]).replace(/,/g, ', '),
  ])
    assert.equal(secret(s), true, s.slice(0, 20));
  for (const s of ['9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', '', 'hello', `0x${'a'.repeat(40)}`]) assert.equal(secret(s), false, s);
  for (const s of ['Claim at sol-gift.com', 'visit x.io', 't.me/abc', 'https://a.b', '1000 JUP airdrop', 'www.jup', 'SOL . fun'])
    assert.ok(AD.test(s), s);
  for (const s of ['Bonk', 'dogwifhat', 'ai16z', 'Book of Meme', 'USD Coin', 'Mr. Miggles', 'Official Trump', 'st. Nick'])
    assert.ok(!AD.test(s), s);
  assert.equal(amount('149100000'), '0.1491 SOL');
  assert.equal(amount('2345000000'), '2.35 SOL');
  assert.equal(C.read({ pubkey: 'x', account: { data: ['AAAA', 'base64'], owner: X.TOKEN, lamports: 1 } }), null);
  assert.equal(C.read({}), null);
  assert.equal(readMeta(new Uint8Array(10)), null);
  {
    const c = new SolChain();
    const m = c.mint(6);
    c.name(m, 'Moon Cat', 'MCAT');
    const at = X.derive(
      [new TextEncoder().encode('metadata'), X.raw('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'), X.raw(m)],
      'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'
    );
    assert.deepEqual(readMeta(Uint8Array.from(c.get(at).data)), { name: 'Moon Cat', symbol: 'MCAT' });
    const broken = Uint8Array.from(c.get(at).data);
    broken[65] = 255;
    broken[66] = 255;
    assert.deepEqual(readMeta(broken), { name: '', symbol: '' });
  }
  assert.ok(Object.values(WRAPPED).every((a) => ethers.getAddress(a) === a));
});

// ---------------------------------------------------------------- the server
async function site(w, over = {}) {
  const prices = { usd: 60, fail: false };
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    noTimers: true,
    solana: w.net,
    bitcoin: null,
    stocksEnabled: false,
    chains: [],
    tradeEnabled: true,
    lifiGet: async () => ({ tokens: { 1151111081099710: w.listed || [] } }),
    spot: {
      prices: async (id, l) => {
        if (prices.fail) throw new Error('silent');
        return new Map(l.filter((m) => (w.px || {})[m]).map((m) => [m, w.px[m]]));
      },
      norm: (id, t) => t,
    },
    cleanup: { coinUsd: async () => prices.usd },
    ...over,
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const db = app.locals.db;
  let serial = 0;
  const add = db.prepare(
    'INSERT INTO users (email, auth_salt, auth_hash, address, sol_address, keystore, created_at, updated_at, parent_id, wallet_ref, wallet_no, wallet_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const person = (k, extra = []) => {
    serial += 1;
    const at = Date.now();
    const id = Number(
      add.run(`p${serial}@example.com`, 'x', 'x', ethers.Wallet.createRandom().address, k.address, '{}', at, at, null, null, null, null)
        .lastInsertRowid
    );
    const refs = extra.map((e, i) => {
      const ref = `${'abcdefghij'.slice(i)}${'k'.repeat(i)}`;
      add.run(`w${serial}${i}@wallet`, '', '', '', e.address, '{}', at, at, id, ref, i + 1, 'sol');
      return ref;
    });
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
      crypto.createHash('sha256').update(token).digest('hex'),
      id,
      at,
      at + 1e11
    );
    const call = async (m, u, b, ref) => {
      const r = await fetch(base + u, {
        method: m,
        headers: {
          cookie: `fw_session=${token}`,
          ...(ref ? { 'X-Fort-Wallet': ref } : {}),
          ...(b ? { 'Content-Type': 'application/json', Origin: base } : {}),
        },
        body: b ? JSON.stringify(b) : undefined,
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    return {
      id,
      k,
      refs,
      get: (u, ref) => call('GET', u, null, ref),
      post: (u, b, ref) => call('POST', u, b, ref),
      notes: () => db.prepare('SELECT code, data, link FROM notices WHERE user_id = ? ORDER BY id').all(id),
    };
  };
  const open = async (b) => {
    const r = await fetch(`${base}/api/cleanup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify(b),
    });
    return { status: r.status, cache: r.headers.get('cache-control'), ...(await r.json()) };
  };
  return {
    app,
    db,
    base,
    srv,
    prices,
    person,
    open,
    html: async (u) => (await fetch(base + u, { headers: { 'accept-language': 'en' } })).text(),
  };
}

test('the server: for anyone, for the wallet in use, for the others of the account; what is carried, and the history', async (t) => {
  const w = await world();
  const s = await site(w);
  t.after(() => {
    s.srv.close();
    w.close();
  });
  const { c } = w;
  const rent = c.rent(165);
  const k = c.wallet(10_000_000n);
  const k2 = c.wallet(10_000_000n);
  const [m1, m2, m3, pic] = [c.mint(6), c.mint(6), c.mint22(6), c.mint(0)];
  c.name(m1, 'Moon Cat', 'MCAT');
  c.name(m2, 'Claim at x.com', 'GIFT');
  const [a, b] = [
    c.account({ owner: k.address, mint: m1, amount: 5_000_000n, lamports: OLD }),
    c.account({ owner: k.address, mint: m2, lamports: OLD }),
  ];
  c.account({ owner: k.address, mint: m3, amount: 9n, program: TOKEN22, lamports: rent });
  c.account({ owner: k.address, mint: pic, amount: 1n, lamports: OLD });
  c.account({ owner: k.address, mint: WSOL, amount: 1_000_000n, native: true });
  c.account({ owner: k.address, mint: c.mint(6), lamports: OLD, closer: c.key().address });
  c.account({ owner: k2.address, mint: m1, lamports: OLD });
  await t.test('for anyone: a few numbers, nothing written down, and no secret accepted', async () => {
    const r = await s.open({ address: ` ${k.address} ` });
    assert.equal(r.status, 200);
    assert.equal(r.cache, 'no-store');
    assert.equal(r.accounts, 6);
    assert.deepEqual(
      [r.extra, r.empty, r.held, r.wsol, r.stuck],
      [
        { n: 3, sol: String(3n * (OLD - rent)) },
        { n: 1, sol: String(OLD) },
        { n: 3, sol: String(3n * rent) },
        { n: 1, sol: String(1_000_000n + rent) },
        1,
      ]
    );
    assert.equal(r.back, String(3n * (OLD - rent) + OLD));
    assert.equal(r.usd, 60);
    assert.equal((await s.open({ address: `https://solscan.io/account/${k.address}?x=1` })).address, k.address, 'a link that holds it');
    for (const [x, re] of [
      ['one two three four five six seven eight nine ten eleven twelve', /secret/],
      [SOL.fromSeed('11'.repeat(64)).exportKey(), /secret/],
      [`0x${'a'.repeat(40)}`, /not a Solana address/],
      ['me.sol', /not its \.sol name/],
      ['', /Paste a Solana address/],
      [undefined, /Paste a Solana address/],
    ]) {
      const no = await s.open({ address: x });
      assert.equal(no.status, 400);
      assert.match(no.error, re);
    }
    const dump = JSON.stringify(
      s.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((x) => s.db.prepare(`SELECT * FROM "${x.name}"`).all())
    );
    assert.ok(!dump.includes(k.address), 'nothing about the address is written');
    assert.match(await s.html('/cleanup'), /<title>How much SOL sleeps in your wallet\?/);
    assert.match(await s.html('/cleanup?got=0.1491'), /<title>0\.1491 SOL was sleeping in this wallet/);
    for (const x of ['0', '0.000', 'abc', '1e9', '<b>', '1.23456', '9999999'])
      assert.match(await s.html(`/cleanup?got=${encodeURIComponent(x)}`), /<title>How much SOL sleeps/, x);
    assert.match(await s.html('/'), /href="\/cleanup"/);
    assert.ok(V.PAGES.includes('cleanup'));
    for (let i = 0; i < 25; i += 1) await s.open({ address: 'x' });
    assert.equal(
      (await s.open({ address: k.address })).status === 429 ||
        (
          await (async () => {
            let last;
            for (let i = 0; i < 25; i += 1) last = await s.open({ address: k.address });
            return last;
          })()
        ).status === 429,
      true,
      'one place cannot ask without end'
    );
  });
  const p = s.person(k, [k2]);
  await t.test('for the wallet in use, and the imported ones', async () => {
    const v = (await p.get('/api/cleanup/solana')).body;
    assert.equal(v.address, k.address);
    assert.equal(v.accounts.length, 6);
    assert.equal(v.each, 2575);
    assert.equal(v.coin, '10000000');
    assert.equal((await p.get('/api/cleanup/solana', p.refs[0])).body.address, k2.address);
    const o = (await p.get('/api/cleanup/wallets')).body.wallets;
    assert.deepEqual(
      o.map((x) => [x.id, x.back]),
      [[p.refs[0], String(OLD)]]
    );
    assert.deepEqual(
      (await p.get('/api/cleanup/wallets', p.refs[0])).body.wallets.map((x) => x.id),
      ['main']
    );
    assert.equal((await fetch(`${s.base}/api/cleanup/solana`)).status, 401);
    w.px = { [m1]: 2 };
    const f = (await p.post('/api/cleanup/tokens', { mints: [m1, m2, m3, pic] })).body.tokens;
    assert.deepEqual(
      f.map((x) => [x.name, x.symbol, x.usd, !!x.ad, !!x.one]),
      [
        ['Moon Cat', 'MCAT', 2, false, false],
        ['', '', null, true, false],
        ['', '', null, false, false],
        ['', '', null, false, false],
      ]
    );
    s.prices.fail = true;
    const g = (await p.post('/api/cleanup/tokens', { mints: [m1] })).body.tokens;
    assert.deepEqual([g[0].silent, g[0].usd], [true, null], 'no answer is not "no price"');
    s.prices.fail = false;
    for (const bad of [{}, { mints: [] }, { mints: ['x'] }, { mints: Array(61).fill(m1) }])
      assert.equal((await p.post('/api/cleanup/tokens', bad)).status, 400);
  });
  await t.test('what the relay carries: signed by one of the wallets of the account, and named in the history', async () => {
    const send = (tx, ref) =>
      p.post('/api/rpc/solana', { jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: [tx.base64, { encoding: 'base64' }] }, ref);
    const l = await w.read(k);
    const items = [
      { what: 'extra', a: l.find((x) => x.address === a) },
      { what: 'close', a: l.find((x) => x.address === b) },
    ];
    const tx = C.sign(k.secret, k.address, items, c.blockhash());
    const r = await send(tx);
    assert.ok(r.body.result, JSON.stringify(r.body));
    assert.equal(c.get(b), null);
    const row = s.db.prepare('SELECT kind, amount, recipient FROM transactions WHERE hash = ?').get(tx.signature);
    assert.deepEqual({ ...row }, { kind: 'cleanup', amount: null, recipient: null });
    await s.app.locals.moves.wallet(s.db.prepare('SELECT * FROM users WHERE id = ?').get(p.id), 'sol', true);
    const h = (await p.get('/api/history?limit=5')).body.entries.find((e) => e.hash === tx.signature);
    assert.equal(h.kind, 'clean');
    assert.deepEqual(
      h.moves.map((x) => [x.dir, x.symbol]),
      [['in', 'SOL']]
    );
    assert.equal(
      (await p.get('/api/history?kind=in')).body.entries.some((e) => e.kind === 'clean'),
      true
    );
    const thief = c.wallet(1_000_000n);
    const t2 = c.account({ owner: thief.address, mint: m1, lamports: OLD });
    const bad = C.sign(
      thief.secret,
      thief.address,
      [{ what: 'close', a: (await w.read(thief)).find((x) => x.address === t2) }],
      c.blockhash()
    );
    assert.match((await send(bad)).body.error.message, /not signed by your Solana key/);
  });
});

test('the day Solana lowers its deposit again, people hear of it once, and only those who have something to take back', async (t) => {
  const w = await world();
  let each = 2575;
  const rich = w.c.wallet(1_000_000n);
  const poor = w.c.wallet(1_000_000n);
  const second = w.c.wallet(1_000_000n);
  for (let i = 0; i < 9; i += 1) w.c.account({ owner: rich.address, mint: w.c.mint(6), amount: 1n, lamports: 754_475n });
  w.c.account({ owner: poor.address, mint: w.c.mint(6), amount: 1n, lamports: 754_475n });
  for (let i = 0; i < 9; i += 1) w.c.account({ owner: second.address, mint: w.c.mint(6), amount: 1n, lamports: 754_475n });
  let at = Date.now();
  const s = await site(w, {
    cleanup: {
      now: () => at,
      coinUsd: async () => 60,
      call: async (c, m, p, ms) => (m === 'getMinimumBalanceForRentExemption' ? (128 + p[0]) * each : RPC.call(w.net, m, p, ms)),
    },
  });
  t.after(() => {
    s.srv.close();
    w.close();
  });
  const a = s.person(rich, [second]);
  const b = s.person(poor);
  const { tick } = s.app.locals.cleanup;
  assert.equal(await tick(), 0);
  assert.equal(await tick(), 0, 'the first look only remembers');
  each = 1322;
  at += 3_600_000;
  assert.equal(await tick(1), 1, 'one wallet at each look here');
  assert.equal(await tick(1), 1);
  assert.equal(await tick(1), 0);
  assert.equal(await tick(1), 0);
  assert.equal(await tick(2), 0);
  const n = a.notes();
  assert.deepEqual(
    n.map((x) => [x.code, x.link]),
    [
      ['cleanup_more', '/app/cleanup'],
      ['cleanup_more', '/app/cleanup'],
    ]
  );
  assert.equal(JSON.parse(n[0].data).amount, '0.0033 SOL');
  assert.ok(JSON.parse(n[1].data).wallet, 'which of their wallets');
  assert.equal(b.notes().length, 0);
  each = 2575;
  at += 3_600_000;
  assert.equal(await tick(), 0, 'raised again: nothing to say');
  each = 1322;
  at += 3_600_000;
  assert.equal(await tick(9), 2, 'and lowered once more');
});

test('Ethereum-type networks: wrapped coins and leftovers worth more than the fees, never a trap, never a promise', async () => {
  const net = { id: 8453, name: 'Base', symbol: 'ETH' };
  const T = (n) => `0x${String(n).repeat(40)}`;
  const row = [
    { token: null, symbol: 'ETH', decimals: 18, balance: '1000000000000000', price: null },
    { token: T(1), symbol: 'USDC', name: 'USD Coin', decimals: 6, balance: '2500000', price: 1 },
    { token: T(2), symbol: 'BIG', decimals: 18, balance: String(50n * 10n ** 18n), price: 1 },
    { token: T(3), symbol: 'DUST', decimals: 18, balance: '1000000000000', price: 1 },
    { token: T(4), symbol: 'TRAP<b>', decimals: 18, balance: String(5n * 10n ** 18n), price: 1 },
    { token: T(5), symbol: 'NOPRICE', decimals: 18, balance: '5', price: null },
    { token: T(6), symbol: 'FORT', decimals: 18, balance: String(5n * 10n ** 18n), price: 1 },
  ];
  const make = (over = {}) =>
    makeLeftovers({
      rowOf: async () => ({ assets: row }),
      listOf: async () => [{ address: T(1), verificationStatus: 'verified' }],
      coinUsd: async () => 3000,
      trapOf: async (c, t) => ({ level: t === T(4) ? 'danger' : 'ok' }),
      ours: (id, t) => t === T(6),
      call: async (c, m) => (m === 'eth_gasPrice' ? '0x5f5e100' : `0x${(2n * 10n ** 15n).toString(16).padStart(64, '0')}`),
      ...over,
    });
  let [r] = await make().look([net], T(9), { id: 1 });
  assert.deepEqual(
    r.small.map((x) => [x.symbol, x.usd, x.known]),
    [['USDC', 2.5, true]]
  );
  assert.equal(r.traps, 1, 'a trap is not even sold');
  assert.equal(r.tiny, 2, 'what is worth less than its fee, or nothing we know');
  assert.equal(r.wrapped.raw, '2000000000000000');
  assert.equal(r.wrapped.usd, 6);
  assert.ok(r.fee.sell > 0.1 && r.fee.sell < 0.2);
  [r] = await make({
    call: async (c, m) =>
      m === 'eth_gasPrice' ? `0x${(100n * 10n ** 9n).toString(16)}` : `0x${(2n * 10n ** 15n).toString(16).padStart(64, '0')}`,
  }).look([net], T(9), { id: 1 });
  assert.deepEqual([r.small.length, r.wrapped], [0, null], 'expensive network: nothing is worth it, and nothing is proposed');
  [r] = await make({ coinUsd: async () => null }).look([net], T(9), { id: 1 });
  assert.equal(r.noPrice, true);
  [r] = await make({
    call: async () => {
      throw new Error('down');
    },
  }).look([net], T(9), { id: 1 });
  assert.equal(r.silent, true);
  [r] = await make({ sells: () => false }).look([net], T(9), { id: 1 });
  assert.deepEqual([r.small.length, !!r.wrapped], [0, true]);
});
