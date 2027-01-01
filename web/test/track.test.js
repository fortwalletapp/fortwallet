'use strict';
// Wallet tracker (lib/track.js): the sum of a wallet's trades, on numbers chosen in advance.   node --test test/track.test.js
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { sum, change, mountTrack, makeReader, makeHours, NETS, WRAPPED } = require('../lib/track');
const { CORE } = require('../lib/moves');
const { open } = require('../lib/db');
const S = require('../lib/security');
const Card = require('../lib/card');
const M = require('./mock-track');
const money = (c, t) => t === 'native' || t === 'usd';
const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);
const DAY = 86_400_000;
const run = (txs, now = {}, eth = 2000) =>
  sum({
    txs: txs.map((d, i) => ({ chain: 1, hash: `h${i}`, at: i + 1, d })),
    isMoney: money,
    usdAt: (c, t) => (t === 'usd' ? 1 : eth),
    now: new Map(Object.entries(now).map(([k, v]) => [`1|${k}`, v])),
  });

test('bought, sold in part, still held: the average price, and what is left', () => {
  const r = run(
    [
      { usd: -100, A: 100 },
      { usd: -300, A: 100 },
      { A: -50, native: 0.1 },
    ],
    { A: { usd: 5, sure: true } }
  ).rows[0];
  near(r.spent, 400);
  near(r.got, 200);
  near(r.value, 750);
  near(r.gain, 550);
  near(r.pct, 1.375);
  near(r.held, 0.75);
  assert.deepEqual([r.buys, r.sells], [2, 1]);
  near(r.avg, 2);
});
test('all sold at a loss, then bought again: each round counts once', () => {
  const r = run([
    { usd: -100, A: 100 },
    { A: -100, usd: 40 },
    { usd: -10, A: 100 },
    { A: -100, usd: 90 },
  ]).rows[0];
  near(r.gain, 20);
  near(r.spent, 110);
  near(r.held, 0);
  assert.equal(r.dead, false, 'nothing is left: no price is needed');
});
test('what was there before, or received for nothing, has no price here: its sale is said apart', () => {
  const r = run([{ A: 100 }, { usd: -50, A: 50 }, { A: -150, usd: 300 }]);
  near(r.rows[0].gain, 50);
  near(r.rows[0].got, 100);
  near(r.others, 200);
  const s = run([{ B: -10, usd: 77 }]);
  assert.equal(s.rows.length, 0);
  near(s.others, 77);
});
test('sent elsewhere: it leaves with what it cost, no gain and no loss', () => {
  const r = run([{ usd: -100, A: 100 }, { A: -60 }, { A: -40, usd: 80 }], {}).rows[0];
  near(r.spent, 40);
  near(r.gain, 40);
  assert.equal(run([{ usd: -100, A: 100 }, { A: -100 }]).rows.length, 0, 'moved to another wallet: nothing to say');
});
test('money for money, dust, an unknown price of the coin: not trades', () => {
  assert.equal(
    run([
      { usd: -100, native: 0.05 },
      { usd: -0.001, A: 1 },
      { usd: -0.5, B: 1 },
    ]).rows.length,
    0
  );
  assert.equal(run([{ native: -1, A: 5 }], { A: { usd: 1, sure: true } }, null).rows.length, 0);
});
test('a small pool cannot buy a large bag; a token without a price is worth nothing', () => {
  const now = { A: { usd: 1, liq: 2000 }, B: { usd: 1, liq: 2e9 } };
  const r = Object.fromEntries(
    run(
      [
        { usd: -10, A: 1e6 },
        { usd: -10, B: 1000 },
        { usd: -10, C: 5 },
      ],
      now
    ).rows.map((x) => [x.token, x])
  );
  assert.ok(r.A.value < 1000, `a million on paper, ${r.A.value} for real`);
  assert.equal(r.A.thin, true);
  near(r.B.value, 1000, 0.1);
  assert.equal(r.C.value, 0);
  assert.equal(r.C.dead, true);
  near(r.C.gain, -10);
});
test('several tokens at once share the price by what they are worth; a token against a token is an estimate', () => {
  const r = Object.fromEntries(
    run([{ usd: -90, A: 1, B: 1 }], { A: { usd: 200, sure: true }, B: { usd: 100, sure: true } }).rows.map((x) => [x.token, x])
  );
  near(r.A.spent, 60);
  near(r.B.spent, 30);
  assert.equal(run([{ usd: -90, A: 1, B: 1 }]).rows.length, 0, 'nobody knows which one was paid');
  const s = Object.fromEntries(
    run(
      [
        { usd: -100, A: 100 },
        { A: -100, B: 10 },
      ],
      { A: { usd: 3, sure: true }, B: { usd: 40, liq: 1e12 } }
    ).rows.map((x) => [x.token, x])
  );
  near(s.A.gain, 200);
  assert.equal(s.A.rough, true);
  near(s.B.spent, 300);
  near(s.B.gain, 100, 0.1);
  const mixed = Object.fromEntries(
    run(
      [
        { usd: -100, A: 100 },
        { A: -100, usd: 50, B: 10 },
      ],
      { A: { usd: 3, sure: true }, B: { usd: 40, liq: 1e12 } }
    ).rows.map((x) => [x.token, x])
  );
  near(mixed.A.gain, 200);
  near(mixed.B.spent, 250); // 300 came out: 50 in dollars, the rest in B
});
test('Solana: one transaction, without its fee and without the deposits of accounts', () => {
  const me = 'So1Me';
  const bal = (i, mint, amount, owner = me, d = 6) => ({
    accountIndex: i,
    mint,
    owner,
    uiTokenAmount: { amount: String(amount), decimals: d },
  });
  const tx = (pre, post, a, b, fee = 5000) => ({
    transaction: { message: { accountKeys: [{ pubkey: me, signer: true }, { pubkey: 'x' }, { pubkey: 'y' }] } },
    meta: { err: null, fee, preBalances: pre, postBalances: post, preTokenBalances: a, postTokenBalances: b },
  });
  assert.deepEqual(change(tx([1e9, 0, 0], [1e9 - 1e8 - 2_039_280 - 5000, 2_039_280, 0], [], [bal(1, 'MINT', 5e6)]), me), {
    MINT: 5,
    native: -0.1,
  });
  assert.deepEqual(change(tx([1e9, 2_039_280, 0], [1e9 + 3e8 + 2_039_280 - 5000, 0, 0], [bal(1, 'MINT', 5e6)], []), me), {
    MINT: -5,
    native: 0.3,
  });
  assert.deepEqual(
    change(
      tx(
        [1e9, 2_039_280 + 5e8, 0],
        [1e9 - 5000, 2_039_280 + 1e8, 0],
        [bal(1, WRAPPED[501], 5e8, me, 9)],
        [bal(1, WRAPPED[501], 1e8, me, 9), bal(2, 'MINT', 7e6)]
      ),
      me
    ),
    { native: -0.4, MINT: 7 },
    'paid with wrapped SOL'
  );
  assert.equal(change(tx([1e9], [1e9 - 5000], [], []), me), null);
  assert.equal(
    change(
      {
        ...tx([1], [1], [], []),
        transaction: {
          message: {
            accountKeys: [
              { pubkey: 'other', signer: true },
              { pubkey: me, signer: false },
            ],
          },
        },
      },
      me
    ),
    null,
    'signed by somebody else'
  );
});

test('the wallet tracker, with its sources', async (t) => {
  M.server.listen(0, '127.0.0.1');
  await new Promise((r) => {
    M.server.once('listening', r);
  });
  const base = `http://127.0.0.1:${M.server.address().port}`;
  const db = open(':memory:');
  for (const id of [1, 2])
    db.prepare(
      "INSERT INTO users (id, email, auth_salt, auth_hash, address, keystore, created_at, updated_at) VALUES (?, ?, 's', 'h', ?, '{}', 1, 1)"
    ).run(id, `u${id}`, M.A);
  const nets = {
    4663: { id: 4663, key: 'robinhood', name: 'Robinhood Chain', symbol: 'ETH', explorer: 'https://e.example' },
    8453: { id: 8453, key: 'base', name: 'Base', symbol: 'ETH', tokens: [] },
    42161: { id: 42161, key: 'arbitrum', name: 'Arbitrum', symbol: 'ETH', tokens: [] },
  };
  let me = null;
  let asked = 0;
  let broken = false;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (me) {
      req.account = { id: me };
      req.user = req.account;
    }
    next();
  });
  const mount = (env, more = {}) =>
    mountTrack(app, {
      db,
      needAccount: (req, res, next) => (me ? next() : res.status(401).json({ error: 'no' })),
      fail: (r, s, m) => r.status(s).json({ error: m }),
      limiter: S.limiter,
      place: () => 'here',
      chainById: (id) => nets[id] || null,
      core: CORE,
      coinUsd: async () => 2000,
      isSol: () => true,
      base,
      rpc: (n) => `${base}/rpc/${n}`,
      hoursBase: base,
      env,
      prices: async (c, l) => {
        asked += 1;
        if (broken) throw new Error('x');
        return new Map(l.filter((k) => M.PRICES[k]).map((k) => [k, { usd: M.PRICES[k][0], liq: M.PRICES[k][1] }]));
      },
      ...more,
    });
  const off = mount({});
  assert.equal(off.on(), false);
  const key = 'only-for-the-tests-1234';
  const X = mount({ ALCHEMY_KEY: key });
  assert.equal(X.on(), true);
  app._router.stack = app._router.stack.filter(
    (l, i, all) =>
      !l.route ||
      all.findLast(
        (y) => y.route && y.route.path === l.route.path && Object.keys(y.route.methods)[0] === Object.keys(l.route.methods)[0]
      ) === l
  ); // the second one answers
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
    M.server.closeAllConnections();
    M.server.close();
  });
  const call = async (m, u, b) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${u}`, {
      method: m,
      headers: { 'content-type': 'application/json' },
      body: b ? JSON.stringify(b) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };

  await t.test('seven days of a wallet: gains, losses, best buys, what is said apart', async () => {
    const r = (await call('POST', '/api/track', { address: M.A.toUpperCase().replace('0X', '0x'), days: 7 })).body;
    assert.equal(r.address, M.A);
    assert.deepEqual([r.count, r.up, r.best.length, r.worst.length], [4, 3, 3, 1]);
    near(r.spent, 270);
    near(r.gain, 211, 0.05);
    near(r.others, 300);
    assert.equal(r.cut, false);
    assert.deepEqual(r.silent, []);
    const [moon, ad, copy] = r.best;
    assert.deepEqual([moon.symbol, moon.network, moon.key, moon.buys, moon.sells], ['MOON', 'Robinhood Chain', 'robinhood', 1, 1]);
    near(moon.gain, 300, 0.05);
    near(moon.held, 0.5);
    assert.equal(ad.ad, true);
    assert.ok(!/claim/.test(JSON.stringify(r)), 'the name that sends people to a site is not repeated');
    assert.deepEqual([copy.symbol, copy.fake], ['USDT', true]);
    const [rug] = r.worst;
    assert.deepEqual([rug.symbol, rug.dead], ['RUG', true]);
    near(rug.gain, -100);
    assert.deepEqual(r.bars.map(Math.round), [300, 10, 1, -100]);
    assert.ok(!JSON.stringify(r).includes('GIFT'));
    const body = M.server.seen.find((x) => x[1].endsWith('by-address'));
    assert.equal(body[1], `/${key}/transfers/by-address`);
    assert.deepEqual([body[2].address, body[2].direction, body[2].networks], [M.A, 'both', ['robinhood-mainnet', 'base-mainnet']]);
    near(Date.parse(body[2].fromTimestamp), Date.now() - 7 * DAY, 5000);
  });
  await t.test('asked again: from memory. A day and a month are other questions', async () => {
    const n = asked;
    await call('POST', '/api/track', { address: M.A, days: 7 });
    assert.equal(asked, n);
    const d = (await call('POST', '/api/track', { address: M.A, days: 1 })).body;
    assert.equal(d.count, 1);
    near(d.gain, 1, 0.01);
    const m = (await call('POST', '/api/track', { address: M.A, days: 30 })).body;
    assert.equal(m.count, 5);
    near(m.gain, 261, 0.05);
    assert.equal((await call('POST', '/api/track', { address: M.A, days: 9999 })).body.days, 7);
  });
  await t.test('a very busy wallet, an empty one, a network that is silent, a source that is down', async () => {
    const b = (await call('POST', '/api/track', { address: M.BUSY })).body;
    assert.equal(b.cut, true);
    assert.ok(b.since > Date.now() - 2 * DAY);
    assert.equal(b.count, 1);
    near(b.spent, 1500, 5);
    assert.equal((await call('POST', '/api/track', { address: M.EMPTY })).body.count, 0);
    const p = (await call('POST', '/api/track', { address: M.POOR })).body;
    assert.deepEqual(p.silent, ['Base']);
    M.server.down = 401;
    const bad = await call('POST', '/api/track', { address: M.T('ab') });
    assert.equal(bad.status, 502);
    assert.ok(!JSON.stringify(bad.body).includes(key), 'the key is never shown');
    M.server.down = 0;
    broken = true;
    assert.equal((await call('POST', '/api/track', { address: M.A, days: 1 })).status, 200, 'from memory');
    broken = false;
    for (const x of ['', 'hello', '0x12', `0x${'0'.repeat(40)}`])
      assert.equal((await call('POST', '/api/track', { address: x })).status, 400, x);
    assert.match(
      (await call('POST', '/api/track', { address: 'So11111111111111111111111111111111111111112' })).body.error,
      /Solana is not read yet/
    );
  });
  await t.test('where the source does not tell what a sale brought in ETH, the balance before and after says it', async () => {
    const q = M.server.seen.filter((x) => x[1].endsWith('by-address') && x[2].address === M.A).map((x) => x[2]);
    assert.ok(
      q.every((x) => x.category.includes('internal') === !x.networks.includes('arb-mainnet')) &&
        q.some((x) => x.networks.includes('arb-mainnet')),
      'asked only where it is told'
    );
    M.server.mute = true;
    const no = (await call('POST', '/api/track', { address: M.ARB })).body;
    assert.deepEqual(no.silent, ['Arbitrum'], 'nobody answers: it is said, and asked again next time');
    M.server.mute = false;
    const r = (await call('POST', '/api/track', { address: M.ARB })).body;
    assert.deepEqual([r.silent, r.count, r.up], [[], 1, 1]);
    const [x] = r.best;
    assert.equal(x.symbol, 'ARBY');
    near(x.spent, 60);
    near(x.got, 160);
    near(x.gain, 100);
    assert.equal(x.sells, 1);
    near(x.held, 0); // 100 $ for 100 tokens: 60 sold for 0.08 ETH, 40 sent to a friend with what they cost
  });
  await t.test('the wallets that one follows, each account its own', async () => {
    assert.equal((await call('POST', '/api/track/follow', { address: M.A })).status, 401);
    assert.equal((await call('GET', '/api/track')).body.follows, null);
    me = 1;
    let l = (await call('POST', '/api/track/follow', { address: M.A, name: ' The <b>whale</b>\u202e ' })).body.follows;
    assert.deepEqual(
      l.map((x) => [x.address, x.name]),
      [[M.A, 'The bwhale/b']]
    );
    l = (await call('POST', '/api/track/follow', { address: M.A, name: 'Whale' })).body.follows;
    assert.deepEqual(
      l.map((x) => x.name),
      ['Whale']
    );
    l = (await call('POST', '/api/track/follow', { address: M.BUSY })).body.follows;
    assert.equal(l[1].name, '0x2222…2222');
    me = 2;
    assert.deepEqual((await call('GET', '/api/track')).body.follows, []);
    await call('POST', '/api/track/unfollow', { id: l[0].id });
    me = 1;
    assert.equal((await call('GET', '/api/track')).body.follows.length, 2, 'nobody touches the list of somebody else');
    assert.equal((await call('POST', '/api/track/unfollow', { id: l[0].id })).body.follows.length, 1);
    for (let i = 0; i < 40; i += 1) await call('POST', '/api/track/follow', { address: `0x${String(i + 10).repeat(20)}` });
    assert.equal((await call('GET', '/api/track')).body.follows.length, 30);
    me = null;
  });
  await t.test('the title and the picture of a shared link', async () => {
    const r = await X.shared(M.A, 7);
    const w = X.words(r);
    assert.equal(w.title, '+$210.99 in 7 days: 0x1111…1111'.replace('210.99', (Math.round(r.gain * 100) / 100).toFixed(2)));
    assert.match(w.line, /3 of its 4 tokens are in profit\. Best buy: MOON, \+300%/);
    const p = Card.pnl(X.picture(r));
    assert.deepEqual([...p.subarray(1, 4)], [80, 78, 71]);
    assert.ok(p.length > 20_000 && p.length < 400_000);
    assert.equal(await X.shared('nothing'), null);
  });
  await t.test('someone without an account cannot empty the source', async () => {
    let s = 200;
    for (let i = 0; i < 14 && s === 200; i += 1)
      s = (await call('POST', '/api/track', { address: `0x${String(50 + i).repeat(20)}` })).status;
    assert.equal(s, 429);
  });
});
test('the price of a coin at a moment; the coins and the networks are those of the site', async () => {
  const h = 3600;
  const now = 1_800_000_000_000;
  const f = async (u) => ({
    ok: true,
    json: async () =>
      u.includes('/ETH-USD/')
        ? [
            [now / 1000 - h, 90, 110],
            [now / 1000 - 2 * h, 190, 210],
          ]
        : [],
  });
  const at = await makeHours({ fetchImpl: f, now: () => now })('ETH', 7);
  assert.equal(at(now - h * 1000 + 5), 100);
  assert.equal(at(now - 2 * h * 1000), 200);
  assert.equal(at(now - 50 * DAY), 200, 'before the first one: the nearest');
  await assert.rejects(makeHours({ fetchImpl: f, now: () => now })('NOPE', 7));
  for (const id of Object.keys(NETS)) assert.match(WRAPPED[id], /^0x[0-9a-f]{40}$/);
  assert.equal(typeof makeReader, 'function');
});
