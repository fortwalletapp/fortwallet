'use strict';
// The counter (lib/counter.js), the doors that our token opens (lib/doors.js), and the town's shop and people (lib/city.js): who pays, what counts as a payment, what a ticket is worth.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { open } = require('../lib/db');
const { mountCounter, DEAD } = require('../lib/counter');
const { mountDoors, LIST, GATES, FREE, triesOf } = require('../lib/doors');
const { mountCity } = require('../lib/city');
const TILL = '0x92541DF9185684221f635C64C17EAACBD515Ac53';
const FORT = '0xA56DE074df6F54BD034c5b908F320fa17F842926';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const MOVED = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const pad = (a) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 30, 9);
const H = (n) => `0x${String(n).padStart(64, 'a')}`;
async function shop({ env = { DOORS_TRIES: '0' }, things = null, elsewhere } = {}) {
  let clock = T0;
  const now = () => clock;
  const db = open(':memory:');
  let me = null;
  let hold = 0;
  let silent = false;
  let live = true;
  const px = { usd: 0.00001 };
  const node = new Map();
  const chains = new Map([
    [4663, { id: 4663, name: 'Robinhood Chain', symbol: 'ETH', tokens: [] }],
    [8453, { id: 8453, name: 'Base', symbol: 'ETH', tokens: [] }],
    [56, { id: 56, name: 'BNB Chain', symbol: 'BNB', tokens: [] }],
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (me) {
      req.user = db.prepare('SELECT * FROM users WHERE id = ?').get(me);
      req.account = req.user.parent_id ? db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.parent_id) : req.user;
    }
    next();
  });
  const fail = (r, s, m) => r.status(s).json({ error: m });
  const needUser = (req, res, next) => (req.user ? next() : fail(res, 401, 'no'));
  const limiter = () => ({ check: () => true, hit() {} });
  const RPC = {
    call: async (c, m, p) => {
      if (m === 'eth_getTransactionReceipt') {
        const x = node.get(p[0]);
        if (x === 'silent') throw new Error('silent');
        return x ? x.receipt : null;
      }
      if (m === 'eth_getTransactionByHash') return (node.get(p[0]) || {}).tx || null;
      if (m === 'eth_getBlockByNumber') return { timestamp: `0x${Math.floor(clock / 1000).toString(16)}` };
      throw new Error(m);
    },
  };
  const ours = () => (live ? { chainId: 4663, address: FORT, symbol: 'FORT', decimals: 18 } : null);
  let counter = null;
  let city = null;
  const doors = mountDoors(app, {
    db,
    needUser,
    limiter: (n, ms) => {
      const l = new Map();
      return { check: (k) => (l.get(k) || 0) < n, hit: (k) => l.set(k, (l.get(k) || 0) + 1), ms };
    },
    holder: () => ({
      rule: live ? {} : null,
      ownersOf: (u) => [u.address],
      count: async () => {
        if (silent) throw new Error('silent');
        return hold;
      },
    }),
    ours,
    fortPrice: async () => px,
    env,
    now,
  });
  for (const [m, p] of [
    ['post', '/api/launch/draft'],
    ['post', '/api/bets/stake'],
    ['post', '/api/pockets'],
    ['post', '/api/pockets/:id/take'],
    ['post', '/api/x/claim'],
    ['post', '/api/chat/messages'],
    ['get', '/api/chat/messages'],
    ['get', '/api/locks/terms'],
    ['post', '/api/alerts/delete'],
    ['post', '/api/alerts'],
  ])
    app[m](p, (req, res) => {
      if ((req.body || {}).wrong) return res.status(400).json({ error: 'wrong' });
      if ((req.body || {}).bet) doors.used(req.user.id, 'bet', req.body.bet);
      return res.json({ in: true });
    });
  app.get('/api/look/:x', async (req, res) => {
    const k = await doors.shut(req, 'track', req.params.x);
    return k ? doors.refuse(res, k) : res.json({ in: true });
  });
  counter = mountCounter(app, {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chainById: (id) => chains.get(Number(id)) || null,
    coinUsd: async (c) => (c.symbol === 'BNB' ? 500 : 2000),
    fortPrice: async () => px,
    ours,
    payTo: TILL,
    elsewhere,
    tries: doors.tickets,
    now,
    noTimers: true,
    things:
      things ||
      (async (what, root) =>
        what === 'lock'
          ? { usd: 4, name: 'One lock' }
          : what === 'question'
            ? { usd: 4, burn: true }
            : what === 'pass'
              ? {
                  usd: await doors.passUsd(),
                  dollars: true,
                  done: (t, take) => {
                    if (take()) doors.extend(t.user_id);
                  },
                }
              : what.startsWith('city-')
                ? city.thing(what, root)
                : null),
  });
  city = mountCity(app, {
    db,
    needAccount: needUser,
    fail,
    limiter,
    place: () => 'x',
    counter: () => counter,
    nameOf: (id) => (id === 1 ? 'ann' : null),
    now,
  });
  let n = 0;
  const add = (name, parent = null) => {
    n += 1;
    const a = `0x${String(n).padStart(40, '1')}`;
    const id = Number(
      db
        .prepare(
          'INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(name, 'x', 'x', a, '{}', 1, 1, parent).lastInsertRowid
    );
    return { id, a };
  };
  const srv = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const req = async (m, u, b) => {
    const r = await fetch(base + u, {
      method: m,
      headers: { 'Content-Type': 'application/json' },
      body: b ? JSON.stringify(b) : undefined,
    });
    return { status: r.status, ...(r.headers.get('x-fort-tries') ? { tries: r.headers.get('x-fort-tries') } : {}), ...(await r.json()) };
  };
  const paid = (hash, { token, from, to = TILL, raw, ok = true, via = token }) =>
    node.set(
      hash,
      token === 'native'
        ? {
            receipt: { status: ok ? '0x1' : '0x0', blockNumber: '0x1', logs: [] },
            tx: { to, from, value: `0x${BigInt(raw).toString(16)}` },
          }
        : {
            receipt: {
              status: ok ? '0x1' : '0x0',
              blockNumber: '0x1',
              logs: [{ address: token, topics: [MOVED, pad(from), pad(to)], data: `0x${BigInt(raw).toString(16).padStart(64, '0')}` }],
            },
            tx: { to: via, from, value: '0x0' },
          }
    );
  return {
    db,
    doors,
    counter,
    city,
    add,
    node,
    paid,
    px,
    as: (p) => {
      me = p ? p.id : null;
    },
    has: (x) => {
      hold = x;
    },
    hush: (x) => {
      silent = x;
    },
    alive: (x) => {
      live = x;
    },
    move: (ms) => {
      clock += ms;
    },
    get: (u) => req('GET', u),
    post: (u, b) => req('POST', u, b || {}),
    close: () => srv.close(),
  };
}
test('two prices: half in our token, the whole in dollars or in a coin, on the network one likes', async () => {
  const w = await shop();
  const ann = w.add('ann');
  assert.equal((await w.get('/api/counter?what=lock')).status, 401);
  w.as(ann);
  const t = await w.get('/api/counter?what=lock');
  assert.equal(t.usd, 4);
  assert.equal(t.fort.usd, 2);
  assert.equal(BigInt(t.fort.raw) / 10n ** 18n, 200_000n);
  assert.deepEqual(
    t.nets.map((x) => x.chainId),
    [4663, 8453, 56]
  );
  assert.deepEqual(
    t.nets[1].ways.map((x) => x.symbol),
    ['USDC', 'USDT', 'ETH']
  );
  assert.deepEqual(
    t.nets.map((x) => x.ways.at(-1).raw),
    ['2000000000000000', '2000000000000000', '8000000000000000'],
    'the coin of each network: one sees how much before signing'
  );
  assert.equal((await w.get('/api/counter?what=nothing')).status, 404);
  assert.equal((await w.get('/api/counter?what=../x')).status, 404);
  let o = await w.post('/api/counter/order', { what: 'lock', chainId: 8453, token: USDC });
  assert.deepEqual([o.raw, o.usd, o.to, o.chainId], ['4000000', 4, TILL, 8453]);
  o = await w.post('/api/counter/order', { what: 'lock', chainId: 56, token: 'native' });
  assert.equal(o.raw, '8000000000000000');
  o = await w.post('/api/counter/order', { what: 'lock', ours: true });
  assert.deepEqual([o.usd, o.token, o.to], [2, FORT, TILL]);
  o = await w.post('/api/counter/order', { what: 'question', ours: true });
  assert.equal(o.to, DEAD, 'the tokens of a question are destroyed');
  o = await w.post('/api/counter/order', { what: 'question', chainId: 8453, token: USDC });
  assert.equal(o.to, TILL, 'dollars never are');
  assert.equal((await w.post('/api/counter/order', { what: 'lock', chainId: 8453, token: FORT })).status, 400);
  assert.equal(
    (await w.post('/api/counter/order', { what: 'lock', chainId: 1, token: 'native' })).status,
    400,
    'only the networks of this server'
  );
  w.px.usd = 0;
  assert.equal((await w.post('/api/counter/order', { what: 'lock', ours: true })).status, 503);
  assert.equal((await w.get('/api/counter?what=lock')).fort.raw, null);
  w.close();
});
test('a payment is what the network wrote: from this account, the whole sum, once', async () => {
  const w = await shop();
  const ann = w.add('ann');
  const two = w.add('second', ann.id);
  const bob = w.add('bob');
  const order = async (b = {}) => w.post('/api/counter/order', { what: 'lock', chainId: 8453, token: USDC, ...b });
  const sent = (id, hash) => w.post('/api/counter/sent', { id, hash });
  w.as(ann);
  let o = await order();
  assert.equal((await sent(o.id, 'x')).status, 400);
  assert.equal((await sent('nothing', H(1))).status, 404);
  assert.equal((await sent(o.id, H(1))).state, 'sent', 'not there yet');
  w.node.set(H(1), 'silent');
  assert.equal((await sent(o.id, H(1))).state, 'sent', 'a silent network is not a refusal');
  w.paid(H(1), { token: USDC, from: ann.a, raw: 4_000_000n });
  let r = await sent(o.id, H(1));
  assert.deepEqual([r.state, r.tickets], ['paid', 1]);
  assert.equal((await sent(o.id, H(2))).status, 409, 'one order, one transaction');
  for (const [why, x] of [
    ['too little', { from: ann.a, raw: 3_999_999n }],
    ['to somebody else', { from: ann.a, raw: 4_000_000n, to: bob.a }],
    ['another token', { from: ann.a, raw: 4_000_000n, token: FORT }],
    ['by somebody else', { from: bob.a, raw: 4_000_000n }],
  ]) {
    o = await order();
    const h = H(why.length * 100);
    w.paid(h, { token: USDC, ...x });
    assert.equal((await sent(o.id, h)).state, 'unpaid', why);
  }
  o = await order();
  w.paid(H(9), { token: USDC, from: ann.a, raw: 4_000_000n, ok: false });
  assert.equal((await sent(o.id, H(9))).state, 'failed');
  assert.equal(w.counter.has(ann.id, 'lock'), 1);
  o = await order();
  assert.equal((await sent(o.id, H(1))).status, 409, 'the same payment never pays twice');
  w.as(two);
  o = await order();
  w.paid(H(20), { token: USDC, from: two.a, raw: 4_000_000n });
  assert.deepEqual((await sent(o.id, H(20))).tickets, 2, 'an imported wallet pays for the account');
  w.as(ann);
  o = await order({ chainId: 56, token: 'native' });
  w.paid(H(21), { token: 'native', from: ann.a, raw: BigInt(o.raw) });
  assert.equal((await sent(o.id, H(21))).state, 'paid');
  // somebody announces the payment of another one before them: it does not become theirs, and it does not stay in the way
  w.as(bob);
  const thief = await order();
  w.paid(H(30), { token: USDC, from: ann.a, raw: 4_000_000n });
  assert.equal((await sent(thief.id, H(30))).state, 'unpaid');
  w.as(ann);
  o = await order();
  assert.equal((await sent(o.id, H(30))).state, 'paid');
  assert.equal(w.counter.has(bob.id, 'lock'), 0);
  w.as(bob);
  assert.equal((await sent(o.id, H(30))).status, 404);
  w.as(ann);
  o = await order();
  w.move(31 * 60_000);
  assert.equal((await sent(o.id, H(31))).status, 409, 'a price is good for half an hour');
  w.close();
});
test('one payment pays for one thing on the whole site: what a contract took, or what paid a question of Fort Bet, pays for nothing here', async () => {
  const used = new Set();
  const w = await shop({ elsewhere: (root, id, hash) => used.has(`${root}|${id}|${hash}`) });
  const ann = w.add('ann');
  const bob = w.add('bob');
  w.as(ann);
  const order = () => w.post('/api/counter/order', { what: 'lock', chainId: 8453, token: USDC });
  const sent = (id, hash) => w.post('/api/counter/sent', { id, hash });
  const LOCKER = `0x${'7'.repeat(40)}`;
  let o = await order();
  w.paid(H(1), { token: USDC, from: ann.a, raw: 4_000_000n, via: LOCKER });
  assert.equal((await sent(o.id, H(1))).state, 'unpaid', 'four dollars that the locker took for a lock');
  assert.equal(w.counter.has(ann.id, 'lock'), 0);
  o = await order();
  w.paid(H(2), { token: USDC, from: ann.a, raw: 4_000_000n });
  w.node.get(H(2)).tx = null;
  assert.equal((await sent(o.id, H(2))).state, 'sent', 'the network has not said everything yet');
  w.paid(H(2), { token: USDC, from: ann.a, raw: 4_000_000n });
  assert.equal((await sent(o.id, H(2))).state, 'paid');
  o = await order();
  w.paid(H(3), { token: USDC, from: ann.a, raw: 4_000_000n });
  used.add(`${ann.id}|8453|${H(3)}`);
  assert.equal((await sent(o.id, H(3))).status, 409, 'already used by Fort Bet');
  assert.equal(w.counter.known(ann.id, H(3)), false);
  used.clear();
  assert.equal((await sent(o.id, H(3))).state, 'paid');
  assert.equal(w.counter.known(ann.id, H(3)), true, 'and Fort Bet is told');
  assert.equal(w.counter.known({ id: ann.id, parent_id: null }, H(3).toUpperCase().replace('0X', '0x')), true);
  assert.equal(w.counter.known(bob.id, H(3)), false, 'nobody blocks the payment of another one');
  assert.equal(w.counter.known(ann.id, H(1)), false);
  w.close();
});
test('a ticket: used once, for one thing, and good again when that thing did not happen', async () => {
  const w = await shop();
  const ann = w.add('ann');
  w.as(ann);
  assert.equal(w.counter.use(ann.id, 'lock', 'a'), false);
  const o = await w.post('/api/counter/order', { what: 'lock', chainId: 8453, token: USDC });
  w.paid(H(1), { token: USDC, from: ann.a, raw: 4_000_000n });
  await w.post('/api/counter/sent', { id: o.id, hash: H(1) });
  assert.equal(w.counter.use(ann.id, 'launch', 'a'), false, 'a lock is not a launch');
  assert.equal(w.counter.use(ann.id, 'lock', '4663:0x1'), true);
  assert.equal(w.counter.use(ann.id, 'lock', '4663:0x1'), true, 'the same use asked again');
  assert.equal(w.counter.use(ann.id, 'lock', '4663:0x2'), false);
  assert.equal(w.counter.has(ann.id, 'lock'), 0);
  assert.equal(w.counter.back(ann.id, 'lock', '4663:0x1'), 1);
  assert.equal(w.counter.has(ann.id, 'lock'), 1);
  assert.deepEqual(
    (await w.get('/api/counter')).list.map((x) => [x.what, x.symbol, x.state, x.used]),
    [['lock', 'USDC', 'paid', false]]
  );
  w.close();
});
test('the doors: closed without our token, open at once with it, and never on what is somebody’s own money', async () => {
  const w = await shop();
  const ann = w.add('ann');
  w.as(ann);
  let d = await w.get('/api/doors');
  assert.deepEqual(
    [d.on, d.open, d.have, d.hold, d.symbol, d.pass.usd, d.pass.days, d.list.length],
    [true, false, 0, 50_000, 'FORT', 4, 30, Object.keys(LIST).length - 1],
    'all of them but the chat, which is a public square'
  );
  for (const [m, u] of [
    ['post', '/api/launch/draft'],
    ['post', '/api/bets/stake'],
    ['post', '/api/pockets'],
    ['get', '/api/locks/terms?chain=4663'],
    ['post', '/API/Launch/Draft'],
    ['post', '/api/launch/draft/'],
    ['get', '/Api/locks/TERMS/?chain=4663'],
  ]) {
    const r = await w[m](u);
    assert.equal(r.status, 403, u);
    assert.match(r.error, /50,000 \$FORT/);
    assert.ok(LIST[r.door], u);
  }
  for (const [m, u] of [
    ['post', '/api/pockets/abc/take'],
    ['post', '/api/x/claim'],
    ['get', '/api/chat/messages'],
    ['post', '/api/chat/messages'],
    ['post', '/api/alerts/delete'],
  ])
    assert.equal((await w[m](u)).in, true, `${u} has no door`);
  for (const [, path, k] of GATES) {
    const re = new RegExp(`^${path.replace(/:[a-z]+/g, '[^/]+')}/?$`, 'i');
    assert.ok(LIST[k]);
    for (const own of [
      '/api/rpc/1',
      '/api/pockets/abc/take',
      '/api/x/claim',
      '/api/locks/sent',
      '/api/launch/sent',
      '/api/sales',
      '/api/sales/sent',
      '/api/sales/of/1',
      '/api/sales/token',
      '/api/pacts/abc/keep',
      '/api/x/drops/abc/open',
      '/api/x/link',
      '/api/x/unlink',
      '/api/x/all/off',
      '/api/vault',
      '/api/send',
      '/api/trade/quote',
    ])
      assert.ok(!re.test(own), `${k} never closes ${own}`);
  }
  w.has(49_999);
  assert.equal((await w.post('/api/pockets')).status, 403);
  w.has(50_000);
  assert.equal((await w.post('/api/pockets')).in, true, 'at once');
  d = await w.get('/api/doors');
  assert.deepEqual([d.open, d.by], [true, 'hold']);
  w.has(0);
  assert.equal((await w.post('/api/pockets')).status, 403);
  w.hush(true);
  assert.equal((await w.post('/api/pockets')).in, true, 'a silent network never keeps anybody outside');
  assert.equal((await w.get('/api/doors')).by, 'silent');
  w.hush(false);
  w.as(null);
  assert.equal((await w.get('/api/locks/terms')).in, true, 'somebody without an account pays the price of the page');
  assert.equal((await w.get('/api/doors/open')).have, 0);
  assert.equal((await w.get('/api/doors')).status, 401);
  w.as(ann);
  w.alive(false);
  assert.equal((await w.post('/api/pockets')).in, true, 'no token, no door');
  assert.deepEqual(await w.get('/api/doors'), { status: 200, on: false, open: true });
  w.close();
  const off = await shop({ env: { DOORS: '0' } });
  const x = off.add('x');
  off.as(x);
  assert.equal((await off.post('/api/pockets')).in, true);
  off.close();
  const few = await shop({ env: { DOORS_LIST: 'chat', DOORS_HOLD: '10', DOORS_TRIES: '0' } });
  few.as(few.add('x'));
  assert.equal((await few.post('/api/pockets')).in, true);
  assert.match((await few.post('/api/chat/messages')).error, /10 \$FORT/);
  few.close();
});
test('ten free tries for each account, for whatever it likes: only what was really done is counted, once', async () => {
  const w = await shop({ env: { DOORS_LIST: Object.keys(LIST).join() /* the chat too, when the owner names it */ } });
  const ann = w.add('ann');
  const two = w.add('ann two', ann.id);
  const bob = w.add('bob');
  w.as(ann);
  const left = async () => (await w.get('/api/doors')).tries;
  assert.deepEqual(await left(), { free: 10, left: 10 });
  assert.equal(FREE, 10);
  const say = (b) => w.post('/api/chat/messages', b);
  let r = await say();
  assert.deepEqual([r.in, r.tries], [true, 'chat 9 10']);
  r = await say({ wrong: 1 });
  assert.deepEqual([r.status, r.tries], [400, 'chat 9 10'], 'what failed is not counted');
  w.as(two);
  r = await say();
  assert.equal(r.tries, 'chat 8 10', 'all the wallets of an account together');
  w.as(bob);
  assert.equal((await say()).tries, 'chat 9 10', 'not those of another account');
  w.as(ann);
  w.move(60_000);
  r = await w.post('/api/launch/draft');
  assert.deepEqual(
    [r.in, r.tries],
    [true, undefined],
    'a token that is only being prepared; and what was used a minute ago is not said again'
  );
  w.doors.used(two.id, 'launch', 'x1');
  r = await w.post('/api/pockets/abc/take');
  assert.deepEqual([r.in, r.tries], [true, 'launch 7 10'], 'the next answer says it, whatever it is about');
  w.as(bob);
  assert.equal((await w.post('/api/pockets/abc/take')).tries, undefined, 'to nobody else');
  w.as(ann);
  assert.equal((await w.post('/api/launch/draft')).in, true, 'the same section can be used again');
  r = await w.post('/api/bets/stake', { bet: 's:a' });
  assert.equal(r.tries, 'bet 6 10');
  r = await w.post('/api/bets/stake', { bet: 's:a' });
  assert.equal(r.tries, 'bet 6 10', 'the same bet counts once');
  w.doors.used(null, 'bet', 'z');
  w.doors.used(999, 'bet', 'z');
  for (const [a, t] of [
    ['0xa', 'track 5 10'],
    ['0xb', 'track 4 10'],
    ['0xa', 'track 4 10'],
  ]) {
    r = await w.get(`/api/look/${a}`);
    assert.deepEqual([r.in, r.tries], [true, t], a);
  }
  for (let i = 0; i < 4; i += 1) r = await say();
  assert.equal(r.tries, 'chat 0 10');
  r = await say();
  assert.deepEqual([r.status, r.door], [403, 'chat']);
  assert.equal((await w.post('/api/launch/draft')).status, 403, 'then every section asks for the key');
  assert.equal((await w.get('/api/look/0xd')).status, 403);
  assert.equal((await w.get('/api/look/0xa')).in, true, 'what was read stays readable');
  assert.ok(
    w.db
      .prepare('SELECT ref FROM door_tries')
      .all()
      .every((x) => /^[\w-]{22}$/.test(x.ref)),
    'which wallets were looked at is not written: only a mark that says nothing'
  );
  w.as(null);
  assert.equal((await w.get('/api/look/0xa')).status, 403, 'an account first');
  assert.deepEqual((await w.get('/api/doors/open')).tries, { free: 10, left: 10 });
  w.as(bob);
  assert.equal(await w.doors.may({ id: bob.id, parent_id: null, address: bob.a }, 'chat'), true);
  w.as(ann);
  assert.equal(await w.doors.may({ id: ann.id, parent_id: null, address: ann.a }, 'chat'), false);
  w.has(50_000);
  assert.equal((await w.get('/api/doors')).open, true);
  assert.equal((await say()).in, true);
  w.as(bob);
  await w.get('/api/doors');
  w.doors.used(bob.id, 'lock', 'a');
  assert.equal((await left()).left, 9, 'nothing is counted while one has the key');
  w.has(0);
  await w.get('/api/doors');
  assert.equal(await w.doors.may({ id: ann.id, parent_id: null, address: ann.a }, 'chat'), false);
  assert.equal(w.doors.numbers().tried, 2);
  w.close();
  assert.deepEqual(
    [{}, { DOORS_TRIES: '' }, { DOORS_TRIES: '0' }, { DOORS_TRIES: '25' }, { DOORS_TRIES: 'chat:9' }].map(triesOf),
    [10, 10, 0, 25, 10]
  );
});
test('a free try pays for what has a price: the thing and its price take one try, never two', async () => {
  const w = await shop({ env: {} });
  const ann = w.add('ann');
  w.as(ann);
  const left = async () => (await w.get('/api/doors')).tries.left;
  const { counter: c, doors: d } = w;
  assert.deepEqual([c.has(ann.id, 'lock'), c.gift(ann.id, 'lock')], [10, true]);
  assert.equal(c.has(ann.id, 'city-ruby'), 0, 'what is sold in the town is not a try');
  assert.equal(c.has(ann.id, 'pass'), 0);
  assert.equal(c.use(ann.id, 'city-ruby', 'x'), false);
  assert.equal(c.use(ann.id, 'lock', '4663:0xaa'), true);
  d.used(ann.id, 'lock', '4663:0xaa');
  assert.equal(await left(), 9, 'the section and the counter speak of the same lock');
  assert.equal(c.use(ann.id, 'lock', '4663:0xaa'), true);
  assert.equal(await left(), 9);
  assert.equal(c.back(ann.id, 'lock', '4663:0xaa'), 1);
  assert.equal(await left(), 10, 'a lock that never was gives its try back');
  assert.equal(c.back(ann.id, 'lock', '4663:0xaa'), 0);
  const o = await w.post('/api/counter/order', { what: 'lock', chainId: 8453, token: USDC });
  w.paid(H(1), { token: USDC, from: ann.a, raw: 4_000_000n });
  await w.post('/api/counter/sent', { id: o.id, hash: H(1) });
  assert.deepEqual([c.has(ann.id, 'lock'), c.gift(ann.id, 'lock')], [11, false], 'what was paid is used first');
  assert.equal(c.use(ann.id, 'lock', 'b'), true);
  assert.equal(await left(), 10);
  for (let i = 0; i < 10; i += 1) assert.equal(c.use(ann.id, 'question', `q${i}`), true);
  assert.equal(c.use(ann.id, 'question', 'q10'), false, 'then it is paid');
  assert.equal(await left(), 0);
  assert.equal(c.has(ann.id, 'lock'), 0);
  w.has(50_000);
  const bob = w.add('bob');
  w.as(bob);
  assert.equal((await w.get('/api/doors')).open, true);
  assert.equal(c.use(bob.id, 'pocket', 'p'), true, 'whoever has the key has free tries too, for what has a price');
  w.has(0);
  assert.equal((await w.get('/api/doors')).tries.left, 9);
  w.close();
  const off = await shop({ env: { DOORS: '0' } });
  const x = off.add('x');
  assert.equal(off.counter.has(x.id, 'lock'), 0, 'without the doors, no try');
  off.close();
});
test('thirty days of open doors: twice the price of the tokens, between two limits, and they add up', async () => {
  const w = await shop();
  const ann = w.add('ann');
  w.as(ann);
  assert.equal((await w.get('/api/counter?what=pass')).fort, null, 'in our token, one simply holds it');
  assert.equal((await w.post('/api/counter/order', { what: 'pass', ours: true, chainId: 8453, token: USDC })).usd, 4);
  w.px.usd = 0.0001;
  assert.equal(await w.doors.passUsd(), 10);
  w.px.usd = 1;
  assert.equal(await w.doors.passUsd(), 20);
  w.px.usd = 0.00001;
  const buy = async (h) => {
    const o = await w.post('/api/counter/order', { what: 'pass', chainId: 8453, token: USDC });
    w.paid(h, { token: USDC, from: ann.a, raw: BigInt(o.raw) });
    await w.post('/api/counter/sent', { id: o.id, hash: h });
    await new Promise((r) => {
      setTimeout(r, 20);
    });
  };
  await buy(H(1));
  let d = await w.get('/api/doors');
  assert.deepEqual([d.open, d.by, Math.round((d.until - T0) / DAY)], [true, 'pass', 30]);
  assert.equal((await w.post('/api/pockets')).in, true);
  assert.equal(w.counter.has(ann.id, 'pass'), 0, 'used at once');
  await buy(H(2));
  d = await w.get('/api/doors');
  assert.equal(Math.round((d.until - T0) / DAY), 60);
  w.move(61 * DAY);
  assert.equal((await w.get('/api/doors')).open, false);
  assert.equal(w.doors.numbers().passes, 0);
  // the server stopped between the payment and what it gives: given at the next round
  w.db
    .prepare(
      "INSERT INTO counter_tickets (id, user_id, what, usd, chain_id, token, symbol, decimals, raw, payee, hash, state, at, paid_at) VALUES ('late', ?, 'pass', 4, 8453, ?, 'USDC', 6, '4000000', ?, ?, 'paid', ?, ?)"
    )
    .run(ann.id, USDC, TILL, H(3), T0 + 61 * DAY, T0 + 61 * DAY);
  await w.counter.tick();
  assert.equal((await w.get('/api/doors')).open, true);
  await w.counter.tick();
  assert.equal(Math.round(((await w.get('/api/doors')).until - T0) / DAY), 91, 'once');
  w.close();
});
test('the town: a look that was paid is worn at once, and riders are seen without anything that names them', async () => {
  const w = await shop();
  const ann = w.add('ann');
  const bob = w.add('bob');
  w.as(ann);
  assert.equal((await w.post('/api/city/wear', { coin: 'ruby' })).status, 400);
  const o = await w.post('/api/counter/order', { what: 'city-ruby', chainId: 8453, token: USDC });
  assert.equal(o.raw, '1000000');
  w.paid(H(1), { token: USDC, from: ann.a, raw: 1_000_000n });
  await w.post('/api/counter/sent', { id: o.id, hash: H(1) });
  await new Promise((r) => {
    setTimeout(r, 20);
  });
  let s = await w.get('/api/city');
  assert.equal(s.wear.coin, 'ruby');
  assert.ok(s.items.find((x) => x.k === 'ruby').mine);
  assert.equal((await w.get('/api/counter?what=city-ruby')).status, 404, 'never sold twice to the same person');
  s = await w.post('/api/city/wear', { coin: null });
  assert.equal(s.wear.coin, null);
  assert.equal((await w.post('/api/city/wear', { wake: 'ruby' })).status, 400);
  await w.post('/api/city/wear', { coin: 'ruby' });
  for (const bad of [
    { x: 'a', z: 1, a: 1 },
    { x: 1, z: 1e9, a: 1 },
    { x: 1, z: 1 },
    { x: NaN, z: 1, a: 1 },
  ])
    assert.equal((await w.post('/api/city/here', bad)).status, 400);
  let r = await w.post('/api/city/here', { x: 12.345, z: -40, a: 1.5 });
  assert.deepEqual([r.n, r.who], [0, []], 'never oneself');
  w.as(bob);
  r = await w.post('/api/city/here', { x: 0, z: 0, a: 0 });
  assert.equal(r.n, 1);
  const [id, x, z, a, coin, wake, name] = r.who[0];
  assert.match(id, /^[0-9a-f]{10}$/);
  assert.deepEqual([x, z, a, coin, wake, name], [12.35, -40, 1.5, 'ruby', null, 'ann']);
  assert.equal(r.who[0][7], null);
  w.as(ann);
  assert.equal((await w.post('/api/city/wear', { who: 'somebody' })).status, 400);
  assert.deepEqual((await w.post('/api/city/wear', { who: 'f11' })).wear, { coin: 'ruby', wake: null, who: 'f11', steed: null });
  w.as(bob);
  assert.equal((await w.post('/api/city/here', { x: 0, z: 0, a: 0 })).who[0][7], 'f11', 'the others see who one chose to be');
  w.as(ann);
  assert.equal((await w.post('/api/city/wear', { coin: null })).wear.who, 'f11');
  await w.post('/api/city/wear', { coin: 'ruby' });
  assert.equal((await w.post('/api/city/wear', { who: null })).wear.who, null);
  assert.ok(!JSON.stringify(r).includes(ann.a));
  w.as(ann);
  r = await w.post('/api/city/here', { x: 1, z: 1, a: 1 });
  assert.equal(r.who[0][6], null, 'no name for whoever did not choose to show theirs');
  w.as(null);
  assert.equal((await w.get('/api/city/here')).n, 2);
  w.move(10_000);
  assert.equal((await w.get('/api/city/here')).n, 0, 'gone after a few seconds');
  assert.equal((await w.post('/api/city/here', { x: 1, z: 1, a: 1 })).status, 401);
  w.as(ann);
  assert.equal((await w.post('/api/city/fireworks')).status, 402);
  const f = await w.post('/api/counter/order', { what: 'city-fireworks', chainId: 8453, token: USDC });
  w.paid(H(5), { token: USDC, from: ann.a, raw: 1_000_000n });
  await w.post('/api/counter/sent', { id: f.id, hash: H(5) });
  assert.equal((await w.get('/api/city')).items.find((y) => y.k === 'fireworks').ready, 1);
  assert.equal((await w.post('/api/city/fireworks')).n, 1);
  assert.equal((await w.post('/api/city/fireworks')).status, 409);
  w.move(30_000);
  assert.equal((await w.post('/api/city/fireworks')).status, 402, 'one ticket, one show');
  w.as(bob);
  assert.deepEqual((await w.get('/api/city/here')).sky, { n: 1, by: 'ann' });
  w.close();
});
test('what one rides: a horse, a car or a coin for everybody; the helicopter costs 50,000 of our tokens whatever their price, twice as much in dollars, once', async () => {
  const w = await shop();
  const ann = w.add('ann');
  const bob = w.add('bob');
  w.as(ann);
  for (const k of ['horse', 'car', 'coin']) assert.equal((await w.post('/api/city/wear', { steed: k })).wear.steed, k);
  assert.equal((await w.post('/api/city/wear', { steed: 'dragon' })).status, 400);
  assert.equal((await w.post('/api/city/wear', { steed: 'copter' })).status, 400, 'not before it is bought');
  const WANT = 50_000n * 10n ** 18n;
  const x = (await w.get('/api/city')).items.find((y) => y.k === 'copter');
  assert.deepEqual([x.fort, x.kind, x.mine], [50_000, 'steed', false]);
  let c = await w.get('/api/counter?what=city-copter');
  assert.equal(c.fort.raw, String(WANT));
  assert.equal(c.fort.fixed, true);
  assert.equal(c.usd, 1, 'worth half a dollar: one dollar in dollars');
  w.px.usd = 0.002;
  c = await w.get('/api/counter?what=city-copter');
  assert.equal(c.fort.raw, String(WANT), 'the same number when the price has changed');
  assert.equal(c.usd, 200);
  assert.equal((await w.post('/api/counter/order', { what: 'city-copter', chainId: 8453, token: USDC })).raw, '200000000');
  w.px.usd = null;
  c = await w.get('/api/counter?what=city-copter');
  assert.deepEqual([c.nets.length, c.fort.raw], [0, String(WANT)], 'no price: our token is still taken, dollars are not');
  assert.equal((await w.post('/api/counter/order', { what: 'city-copter', chainId: 8453, token: USDC })).status, 503);
  const o = await w.post('/api/counter/order', { what: 'city-copter', ours: true });
  assert.deepEqual([o.raw, o.token, o.chainId], [String(WANT), FORT, 4663]);
  w.paid(H(1), { token: FORT, from: ann.a, raw: WANT - 1n });
  assert.equal((await w.post('/api/counter/sent', { id: o.id, hash: H(1) })).state, 'unpaid', 'one less is not enough');
  const p = await w.post('/api/counter/order', { what: 'city-copter', ours: true });
  w.paid(H(2), { token: FORT, from: ann.a, raw: WANT });
  assert.equal((await w.post('/api/counter/sent', { id: p.id, hash: H(2) })).state, 'paid');
  await new Promise((r) => {
    setTimeout(r, 20);
  });
  const s = await w.get('/api/city');
  assert.equal(s.wear.steed, 'copter', 'ready to fly');
  assert.ok(s.items.find((y) => y.k === 'copter').mine);
  assert.equal((await w.get('/api/counter?what=city-copter')).status, 404, 'never sold twice to the same person');
  assert.equal((await w.post('/api/city/here', { x: 1, z: 1, a: 1, h: 'high' })).status, 400);
  assert.equal((await w.post('/api/city/here', { x: 1, z: 1, a: 1, h: 900 })).status, 400);
  await w.post('/api/city/here', { x: 1, z: 1, a: 1, h: 42.5 });
  w.as(bob);
  await w.post('/api/city/wear', { steed: 'horse' });
  let r = await w.post('/api/city/here', { x: 0, z: 0, a: 0, h: 80 });
  assert.deepEqual(r.who[0].slice(8, 10), ['copter', 42.5]);
  w.as(ann);
  r = await w.post('/api/city/here', { x: 1, z: 1, a: 1, h: 42.5 });
  assert.deepEqual(r.who[0].slice(8), ['horse', 0, 0], 'a horse does not fly; the last one is the badge');
  w.alive(false);
  w.as(bob);
  assert.equal((await w.get('/api/counter?what=city-copter')).status, 404, 'nothing to pay with where there is no token');
  w.close();
});
