'use strict';
// Asking for money (lib/asks.js): node --test test/asks.test.js
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { zeroPadValue } = require('ethers');
const { open } = require('../lib/db');
const S = require('../lib/security');
const { mountAsks, tidy, poses, LINK } = require('../lib/asks');
const { makeMoves, CORE } = require('../lib/moves');
const SOL = require('../shared/solana');
const PAY = (() => {
  global.window = {};
  require('../public/js/paylink.js');
  return global.window.FWPay;
})();
const T = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const A = (n) => `0x${n.toString(16).padStart(2, '0').repeat(20)}`;
const E = 10n ** 18n;
const h = (c) => `0x${c.repeat(64)}`;
const [USDC] = CORE[8453];
const line = (token, f, t, raw) => ({
  address: token,
  topics: [T, zeroPadValue(f, 32), zeroPadValue(t, 32)],
  data: `0x${raw.toString(16).padStart(64, '0')}`,
});

async function desk(t) {
  const db = open(':memory:');
  const clock = { t: 1_790_000_000_000 };
  const add = (a, more = {}) => {
    const id = Number(
      db
        .prepare(
          "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, sol_address, btc_address) VALUES (?, 's', 'h', ?, '{}', 1, 1, ?, ?)"
        )
        .run(`${Math.random()}@secret.io`, a, more.sol || null, more.btc || null).lastInsertRowid
    );
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  };
  const sol = SOL.fromSeed(Buffer.alloc(64, 5)).address;
  const paul = add(A(0x11), { sol, btc: 'bc1qpaul' });
  const lea = add(A(0x22));
  const chains = [
    { id: 8453, name: 'Base', symbol: 'ETH', rpc: 'b', tokens: [{ symbol: 'USDC', address: USDC.address, decimals: 6 }] },
    { id: 56, name: 'BNB Chain', symbol: 'BNB', rpc: 'n', tokens: [] },
    { id: 1, name: 'Ethereum', symbol: 'ETH', rpc: 'e', tokens: [] },
  ];
  const solana = {
    id: 501,
    name: 'Solana',
    symbol: 'SOL',
    rpc: 's',
    tokens: [{ symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 }],
  };
  const bitcoin = { id: 20000000000001, name: 'Bitcoin', symbol: 'BTC' };
  const txs = {};
  const RPC = {
    call: async (c, m, p) => {
      if (m === 'eth_getBlockByNumber') return { timestamp: `0x${Math.floor((txs.at || clock.t) / 1000).toString(16)}` };
      const x = txs[p[0]];
      if (!x) return null;
      if (m === 'eth_getTransactionByHash') return { from: x.from, to: x.to, value: `0x${(x.value || 0n).toString(16)}` };
      if (m === 'eth_getTransactionReceipt')
        return x.wait ? null : { status: x.bad ? '0x0' : '0x1', blockNumber: '0x1', logs: x.logs || [] };
      if (m === 'getTransaction') return x;
      throw new Error(m);
    },
  };
  const x = { handle: 'paul_x' };
  const said = [];
  const who = { u: paul, ip: '1.1.1.1' };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = who.u;
    next();
  });
  const btc = {};
  const F = mountAsks(app, {
    db,
    needUser: (req, res, next) => (who.u ? next() : res.status(401).json({ error: 'x' })),
    fail: (r, s, m) => r.status(s).json({ error: m }),
    limiter: S.limiter,
    RPC,
    chains,
    solana,
    bitcoin,
    btcApi: {
      tx: async (x) => {
        if (!btc[x]) throw Object.assign(new Error('no'), { status: 404 });
        return btc[x];
      },
    },
    moves: makeMoves({ db, RPC, nets: () => [], solana }),
    coinUsd: async () => 1500,
    tell: async (id, code, d) => {
      said.push([id, code, d]);
    },
    handleOf: (id) => (id === paul.id ? x.handle : null),
    ip: () => who.ip,
    admins: () => [99],
    now: () => clock.t,
    noTimers: true,
  });
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => srv.close());
  const call = async (m, p, b) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, {
      method: m,
      headers: { 'Content-Type': 'application/json' },
      body: b ? JSON.stringify(b) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };
  const as = async (u, m, p, b) => {
    const was = who.u;
    who.u = u;
    const r = await call(m, p, b);
    who.u = was;
    return r;
  };
  const make = async (b = {}) => {
    const r = await as(paul, 'POST', '/api/asks', { unit: 'USD', amount: '20', name: 'Paul', note: 'Pizza', people: 1, ...b });
    return r;
  };
  const seen = async (id) => (await as(null, 'GET', `/api/ask/${id}`)).body;
  const paid = (id, hash, { by = lea, ...more } = {}) => as(by, 'POST', `/api/ask/${id}/paid`, { chainId: 8453, hash, ...more });
  return { x, db, clock, paul, lea, add, F, txs, btc, said, who, as, make, seen, paid, sol, call };
}

test('what is asked, and where it can be paid: never a question of network for the person who asks', async (t) => {
  const s = await desk(t);
  const r = await s.make();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { id } = r.body.ask;
  assert.match(id, /^[2-9A-HJ-NP-Za-km-z]{16}$/);
  const v = await s.seen(id);
  assert.deepEqual([v.name, v.note, v.said, v.usd, v.state, v.people, v.paid, v.mine], ['Paul', 'Pizza', '$20', 20, 'open', 1, 0, false]);
  assert.deepEqual(
    v.ways.map((w) => `${w.chainId} ${w.symbol} ${w.raw} ${w.to}`),
    [
      `8453 USDC 20000000 ${s.paul.address}`,
      `8453 USDT 20000000 ${s.paul.address}`,
      `56 USDT ${20n * E} ${s.paul.address}`,
      `56 USDC ${20n * E} ${s.paul.address}`,
      `501 USDC 20000000 ${s.sol}`,
      `1 USDC 20000000 ${s.paul.address}`,
      `1 USDT 20000000 ${s.paul.address}`,
    ]
  );
  assert.ok(!JSON.stringify(v).includes('secret.io'), 'the login of the person is never shown');
  assert.equal(v.handle, null, 'their X account only if they ask for it');
  const e = await s.seen((await s.make({ unit: 'ETH', amount: '0.010', showX: true })).body.ask.id);
  assert.deepEqual([e.amount, e.usd, e.handle, e.ways.map((w) => w.chainId)], ['0.01', 15, 'paul_x', [8453, 1]]);
  assert.equal(e.ways[0].raw, String(E / 100n));
  const b = await s.seen((await s.make({ unit: 'BTC', amount: '0.0005' })).body.ask.id);
  assert.deepEqual(
    b.ways.map((w) => [w.symbol, w.raw, w.to]),
    [['BTC', '50000', 'bc1qpaul']]
  );
  assert.equal(
    (await s.as(s.lea, 'POST', '/api/asks', { unit: 'SOL', amount: '1', name: 'Léa' })).status,
    400,
    'no Solana address: not offered'
  );
  assert.deepEqual((await s.as(s.lea, 'GET', '/api/asks')).body.units, ['USD', 'ETH', 'BNB']);
  for (const bad of ['0000000000000000', 'short', '../../etc', '%00', id.slice(0, 15)])
    assert.equal((await s.as(null, 'GET', `/api/ask/${encodeURIComponent(bad)}`)).status, 404);
  // what other wallets read in the QR code
  assert.equal(PAY.link(v.ways[0], 'Paul'), `ethereum:${USDC.address}@8453/transfer?address=${s.paul.address}&uint256=20000000`);
  assert.equal(PAY.link(e.ways[0], 'x'), `ethereum:${s.paul.address}@8453?value=10000000000000000`);
  assert.equal(PAY.link(b.ways[0], 'x'), 'bitcoin:bc1qpaul?amount=0.0005');
  assert.equal(
    PAY.link(v.ways[4], 'Zoé & co'),
    `solana:${s.sol}?amount=20&spl-token=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&label=Zo%C3%A9%20%26%20co`
  );
});
test('words that come from a stranger: no company names, no links, no hidden letters, sane amounts, a limit', async (t) => {
  const s = await desk(t);
  for (const name of [
    'Fort Wallet',
    'F0rt  W4LLET',
    'Fоrtwаllet',
    'Support',
    'Coinbase',
    'PayPaI',
    'Admin',
    'www.evil.com',
    '',
    'x',
    '\u202ePaul\u202c'.repeat(0),
  ])
    assert.equal((await s.make({ name })).status, 400, name);
  for (const note of [
    'go to evil.com',
    'https://x.y',
    'call +33 6 12 34 56 78',
    'your 12 words',
    'telegram me',
    'Fort Wallet team',
    'see fort-help.support',
    'evil.zip/x',
  ])
    assert.equal((await s.make({ note })).status, 400, note);
  for (const amount of ['', '0', '-5', '1e3', '0.001', '100001', 'abc', '1,000', '٣', null, {}, '20.123'])
    assert.equal((await s.make({ amount })).status, 400, String(amount));
  for (const people of [0, 21, 1.5, 'x']) assert.equal((await s.make({ people })).status, people === 0 ? 200 : 400, String(people));
  assert.equal((await s.make({ unit: 'constructor' })).status, 400);
  assert.equal((await s.make({ unit: 'EUR' })).status, 400);
  const r = (await s.make({ name: '  <b>Zoé</b>\u202e 🍕 ', note: 'a\u200bb\n\n c' })).body.ask;
  assert.equal(r.name, 'bZoé/b 🍕');
  assert.equal(r.note, 'a b c');
  assert.equal(tidy('x'.repeat(99), 30).length, 30);
  assert.ok(poses('Lеdger') && !poses('Badminton'));
  assert.ok(LINK.test('t.me/x') && !LINK.test('3 nights, 12.50 each'));
  let n = 0;
  for (let i = 0; i < 25; i += 1) if ((await s.make()).status === 429) n += 1;
  assert.ok(n > 0, 'not without end');
});
test("paid is read on the network: exact, late, failed, too little, an old payment, a stranger's, twice", async (t) => {
  const s = await desk(t);
  const a = (await s.make()).body.ask.id;
  const P = s.paul.address;
  const L = s.lea.address;
  s.txs[h('1')] = { from: L, to: USDC.address, logs: [line(USDC.address, L, P, 19_990_000n)] };
  assert.equal((await s.paid(a, h('1'))).body.state, 'no', 'too little');
  s.txs[h('2')] = { from: L, to: A(9), logs: [line(A(9), L, P, 20_000_000n)] };
  assert.equal((await s.paid(a, h('2'))).body.state, 'no', 'another token');
  s.txs[h('3')] = { from: L, to: USDC.address, logs: [line(USDC.address, L, A(8), 20_000_000n)] };
  assert.equal((await s.paid(a, h('3'))).body.state, 'no', 'to someone else');
  s.txs[h('4')] = { from: L, to: USDC.address, bad: true };
  assert.equal((await s.paid(a, h('4'))).body.state, 'no', 'failed');
  s.txs[h('5')] = { from: L, to: USDC.address, logs: [line(USDC.address, L, P, 20_000_000n)] };
  s.txs.at = s.clock.t - 3600_000;
  assert.equal((await s.paid(a, h('5'))).body.state, 'no', 'a payment made before the request');
  delete s.txs.at;
  assert.equal((await s.seen(a)).paid, 0);
  assert.equal(s.said.length, 0);
  assert.equal((await s.paid(a, h('6'), { name: 'Léa' })).body.state, 'seen', 'not on the network yet');
  s.txs[h('6')] = { from: L, to: USDC.address, logs: [line(USDC.address, L, P, 20_000_000n)] };
  await s.F.tick();
  assert.deepEqual([(await s.seen(a)).state, (await s.seen(a)).paid], ['done', 1]);
  assert.deepEqual(s.said, [[s.paul.id, 'ask_paid', { amount: '$20', n: 1, name: 'Léa' }]]);
  assert.deepEqual((await s.seen(a)).ways, [], 'nothing more to pay');
  assert.equal((await s.paid(a, h('6'))).body.state, 'paid', 'its payer still gets the answer');
  assert.equal((await s.paid(a, h('6'), { by: s.add(A(0x55)) })).status, 404, 'nobody else');
  const b = (await s.make()).body.ask.id;
  assert.equal((await s.paid(b, h('6'))).body.state, 'no', 'the same payment does not count for two requests');
  for (const bad of [{ hash: 'x' }, { hash: h('6'), chainId: 137 }, { hash: null }, { hash: h('6'), chainId: 501 }])
    assert.equal((await s.as(s.lea, 'POST', `/api/ask/${b}/paid`, { chainId: 8453, ...bad })).status, 400);
  assert.equal((await s.as(null, 'POST', `/api/ask/${b}/paid`, { chainId: 8453, hash: h('6') })).status, 401);
  // a name that passes for a company, typed by the payer
  s.txs[h('7')] = { from: L, to: USDC.address, logs: [line(USDC.address, L, P, 20_000_000n)] };
  await s.paid(b, h('7'), { name: 'Coinbase' });
  assert.equal(s.said.at(-1)[1], 'ask_paid_anon');
  const mine = (await s.as(s.paul, 'GET', '/api/asks')).body.asks.find((x) => x.id === b);
  assert.deepEqual([mine.pays[0].name, mine.pays[0].payer, mine.pays[0].state], [null, L.toLowerCase(), 'paid']);
});
test('another wallet pays: the exact amount that arrives is enough; a shared bill; mistakes put right by hand', async (t) => {
  const s = await desk(t);
  const a = (await s.make({ people: 3, amount: '30' })).body.ask.id;
  const came = (raw, hash, token = USDC.address, chain = 8453, who = A(0x33)) =>
    s.F.match(s.paul, { chain_id: chain, token: token.toLowerCase(), raw: String(raw), at: s.clock.t, hash, who });
  assert.equal(await came(29_999_999n, h('1')), false);
  assert.equal(await came(30_000_000n, h('2')), true);
  assert.equal(await came(30n * E, h('3'), CORE[56][0].address, 56), true);
  assert.equal(await came(30_000_000n, h('2')), true, 'the same one again changes nothing');
  assert.equal((await s.seen(a)).paid, 2);
  assert.equal(s.said.length, 2);
  s.db.prepare('INSERT INTO contacts (user_id, address, label) VALUES (?, ?, ?)').run(s.paul.id, A(0x44), 'Tom');
  let mine = (await s.as(s.paul, 'POST', '/api/asks/undo', { id: a, hash: h('3') })).body.ask;
  assert.equal(mine.paid, 1);
  assert.equal(await came(30n * E, h('3'), CORE[56][0].address, 56), false, '"not this one" is remembered');
  await came(30_000_000n, h('4'), USDC.address, 8453, A(0x44));
  assert.equal(s.said.at(-1)[2].name, 'Tom');
  mine = (await s.as(s.paul, 'POST', '/api/asks/hand', { id: a, name: 'Zoé' })).body.ask;
  assert.deepEqual([mine.state, mine.paid], ['done', 3]);
  assert.equal((await s.as(s.paul, 'POST', '/api/asks/hand', { id: a })).status, 400);
  assert.equal(await came(30_000_000n, h('5')), false);
  const hand = mine.pays.find((p) => p.state === 'hand');
  mine = (await s.as(s.paul, 'POST', '/api/asks/undo', { id: a, hash: hand.hash })).body.ask;
  assert.equal(mine.state, 'open');
  await came(30_000_000n, h('6'));
  assert.equal(s.said.at(-1)[1], 'ask_all');
  // what arrived while nobody was looking is found when the page opens
  const b = (await s.make({ amount: '7' })).body.ask.id;
  s.db
    .prepare(
      "INSERT INTO moves (user_id, chain_id, hash, pos, at, dir, token, symbol, decimals, raw, who) VALUES (?, 8453, ?, 't1in', ?, 'in', ?, 'USDC', 6, '7000000', ?)"
    )
    .run(s.paul.id, h('7'), s.clock.t, USDC.address.toLowerCase(), A(0x33));
  await s.as(s.paul, 'GET', '/api/asks');
  assert.equal((await s.seen(b)).state, 'done');
  // only its owner touches a request
  const c = (await s.make({ amount: '9' })).body.ask.id;
  for (const p of ['close', 'delete', 'hand', 'undo'])
    assert.equal((await s.as(s.lea, 'POST', `/api/asks/${p}`, { id: c, hash: 'x' })).status, 404);
  assert.equal((await s.as(s.paul, 'POST', '/api/asks/close', { id: c })).body.ask.state, 'closed');
  assert.equal((await s.seen(c)).ways.length, 0);
  assert.equal((await s.paid(c, h('8'))).status, 404);
  await s.as(s.paul, 'POST', '/api/asks/delete', { id: c });
  assert.equal((await s.as(null, 'GET', `/api/ask/${c}`)).status, 404);
  const d = (await s.make({ amount: '11' })).body.ask.id;
  s.clock.t += 31 * 86_400_000;
  assert.equal((await s.seen(d)).state, 'late');
  assert.equal(await came(11_000_000n, h('9')), false);
});
test('coin, Solana and Bitcoin payments; reports; an account deleted', async (t) => {
  const s = await desk(t);
  const e = (await s.make({ unit: 'ETH', amount: '0.01' })).body.ask.id;
  s.txs[h('1')] = { from: s.lea.address, to: s.paul.address, value: E / 100n };
  assert.equal((await s.paid(e, h('1'))).body.state, 'paid');
  const payer = SOL.fromSeed(Buffer.alloc(64, 6)).address;
  const max = s.add(A(0x66), { sol: payer, btc: 'bc1qlea' });
  const G = 1e9;
  const sig = '5'.repeat(88);
  const o = (await s.make({ unit: 'SOL', amount: '2' })).body.ask.id;
  s.txs[sig] = {
    blockTime: s.clock.t / 1000,
    meta: {
      err: null,
      fee: 5000,
      preBalances: [5 * G, 0],
      postBalances: [3 * G - 5000, 2 * G],
      preTokenBalances: [],
      postTokenBalances: [],
    },
    transaction: { message: { accountKeys: [{ pubkey: payer }, { pubkey: s.sol }] } },
  };
  assert.equal((await s.paid(o, sig, { chainId: 501 })).status, 400, 'no Solana address here: not theirs');
  assert.equal((await s.paid(o, sig, { chainId: 501, by: max })).body.state, 'paid');
  const u = (await s.make({ unit: 'USD', amount: '3' })).body.ask.id;
  assert.equal((await s.paid(u, sig, { chainId: 501, by: max })).body.state, 'no');
  const b = (await s.make({ unit: 'BTC', amount: '0.001' })).body.ask.id;
  const id = 'c'.repeat(64);
  s.btc[id] = {
    vin: [{ prevout: { scriptpubkey_address: 'bc1qlea' } }],
    vout: [{ scriptpubkey_address: 'bc1qpaul', value: 100_000 }],
    status: { confirmed: false },
  };
  assert.equal((await s.paid(b, id, { chainId: 20000000000001, by: max })).body.state, 'seen', 'not before its first confirmation');
  s.btc[id].status = { confirmed: true, block_time: s.clock.t / 1000 };
  await s.F.tick();
  assert.equal((await s.seen(b)).state, 'done');
  const r = (await s.make()).body.ask.id;
  const report = async (ip) => {
    s.who.ip = ip;
    return s.as(null, 'POST', `/api/ask/${r}/report`);
  };
  await report('1.1.1.1');
  await report('1.1.1.1');
  await report('2.2.2.2');
  assert.equal((await s.seen(r)).reported, false);
  await report('3.3.3.3');
  assert.equal((await s.seen(r)).reported, true);
  assert.deepEqual(s.said.at(-1).slice(0, 2), [99, 'ask_reported']);
  s.db.prepare('DELETE FROM users WHERE id = ?').run(s.paul.id);
  for (const x of ['asks', 'ask_pays', 'ask_nots', 'ask_reports']) assert.equal(s.db.prepare(`SELECT COUNT(*) n FROM ${x}`).get().n, 0);
});
test('attacks on "I have paid": the payment of another, one payment counted twice, a queue filled with false numbers', async (t) => {
  const s = await desk(t);
  const P = s.paul.address;
  const L = s.lea.address;
  const eve = s.add(A(0x66));
  const pay = (from, raw = 20_000_000n) => ({ from, to: USDC.address, logs: [line(USDC.address, from, P, raw)] });
  // Eve owes 20 dollars and shows the payment of someone else, read on the network
  const a = (await s.make({ note: 'Eve' })).body.ask.id;
  s.txs[h('a')] = pay(L);
  assert.equal((await s.paid(a, h('a'), { by: eve, name: 'Eve' })).body.state, 'no', 'not a payment of hers');
  assert.equal((await s.seen(a)).paid, 0);
  s.txs[h('b')] = { from: L, to: P, value: E / 100n };
  const c = (await s.make({ unit: 'ETH', amount: '0.01' })).body.ask.id;
  assert.equal((await s.paid(c, h('b'), { by: eve })).body.state, 'no');
  // before it is on the network: her claim falls, the real payer is believed
  const d = (await s.make({ note: 'Léa' })).body.ask.id;
  assert.equal((await s.paid(d, h('c'), { by: eve, name: 'Eve' })).body.state, 'seen');
  assert.equal((await s.paid(d, h('c'), { name: 'Léa' })).body.state, 'seen');
  s.txs[h('c')] = pay(L);
  assert.equal((await s.paid(d, h('c'), { name: 'Léa' })).body.state, 'paid');
  await s.F.tick();
  assert.deepEqual(
    (await s.as(s.paul, 'GET', '/api/asks')).body.asks.find((x) => x.id === d).pays.map((p) => [p.name, p.payer, p.state]),
    [['Léa', L, 'paid']]
  );
  assert.equal((await s.seen(a)).state, 'open');
  // the same number in capitals is the same payment: a bill for three stays unpaid by the two others
  const bill = (await s.make({ people: 3, amount: '30' })).body.ask.id;
  const n = `0x${'ab'.repeat(32)}`;
  s.txs[n] = pay(L, 30_000_000n);
  for (const x of [n, `0x${'AB'.repeat(32)}`, `0x${'Ab'.repeat(32)}`]) assert.equal((await s.paid(bill, x)).body.state, 'paid');
  assert.equal((await s.seen(bill)).paid, 1);
  // three false numbers at most wait at the same time, for all requests together
  const more = (await s.make({ amount: '5' })).body.ask.id;
  const got = [];
  for (const x of ['1', '2', '3', '4', '5']) got.push((await s.paid(more, h(x), { by: eve })).status);
  assert.deepEqual(got, [200, 200, 200, 429, 429]);
});
test('two requests of the same amount: money goes to the one its payer named, whoever is first', async (t) => {
  const s = await desk(t);
  const P = s.paul.address;
  const L = s.lea.address;
  const tom = (await s.make({ note: 'Tom' })).body.ask.id;
  s.clock.t += 1000;
  const lea = (await s.make({ note: 'Léa' })).body.ask.id;
  const came = (hash, who) =>
    s.F.match(s.paul, { chain_id: 8453, token: USDC.address.toLowerCase(), raw: '20000000', at: s.clock.t, hash, who });
  // our reading of the network is first: it can only guess (the oldest). The payer then says which one, and the guess is corrected, without a second message
  s.txs[h('a')] = { from: L, to: USDC.address, logs: [line(USDC.address, L, P, 20_000_000n)] };
  assert.equal(await came(h('a'), L.toLowerCase()), true);
  assert.equal((await s.seen(tom)).state, 'done');
  assert.equal((await s.paid(lea, h('a'), { name: 'Léa' })).body.state, 'paid');
  assert.deepEqual([(await s.seen(tom)).state, (await s.seen(tom)).paid, (await s.seen(lea)).state], ['open', 0, 'done']);
  assert.equal(s.said.length, 1);
  // the payer is first: nothing is guessed any more
  s.clock.t += 1000;
  const two = (await s.make({ note: 'Zoé' })).body.ask.id;
  assert.equal((await s.paid(two, h('b'))).body.state, 'seen');
  s.txs[h('b')] = { from: L, to: USDC.address, logs: [line(USDC.address, L, P, 20_000_000n)] };
  assert.equal(await came(h('b'), L.toLowerCase()), true);
  assert.deepEqual([(await s.seen(tom)).state, (await s.seen(two)).state], ['open', 'done']);
  // "not this one", said by the person who asked, is final
  await s.as(s.paul, 'POST', '/api/asks/undo', { id: two, hash: h('b') });
  assert.equal((await s.paid(two, h('b'))).body.state, 'no');
  assert.equal((await s.seen(two)).state, 'open');
  s.clock.t += 1000;
  assert.equal(await came(h('c'), A(0x77)), true, 'money from another wallet: the oldest one');
  assert.equal((await s.seen(tom)).state, 'done');
});
test('an X account that is not linked any more is not shown', async (t) => {
  const s = await desk(t);
  const id = (await s.make({ showX: true })).body.ask.id;
  assert.equal((await s.seen(id)).handle, 'paul_x');
  s.x.handle = 'someone_new';
  assert.equal((await s.seen(id)).handle, null);
  s.x.handle = null;
  assert.equal((await s.seen(id)).handle, null);
});
