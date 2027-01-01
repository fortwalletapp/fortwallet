'use strict';
// Who made a token, what its maker did with their tokens, and whether it left its launchpad (lib/market/story.js): node --test test/story.test.js
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { base58 } = require('@scure/base');
const { id: hashOf } = require('ethers');
const { makeStory, curve, kindOf, read, readSol, middle, curveAt } = require('../lib/market/story');
const { makeFeeds } = require('../lib/market/feeds');
const { makeChain } = require('../lib/market/chain');
const { makeMock, makeNode, MOON, DOLL, FOUR, POOL, USDG, NOBODY, LOCK, ETH, A } = require('./mock-market');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const near = (a, b, why = '', e = 1e-6) => assert.ok(Math.abs(a - b) <= Math.abs(b) * e + 1e-12, `${why} ${a} instead of ${b}`);
const DEV = A('7e');
const FRIEND = A('f1');
const SOLANA = { id: 501, key: 'solana' };
const byId = (id) => ([1, 56, 8453, 4663].includes(Number(id)) ? { id: Number(id), key: 'x', name: `Net ${id}` } : null);
const word = (a) => a.slice(2).padStart(64, '0');
function world(o = {}) {
  const c = { t: Date.now() };
  const now = () => c.t;
  const node = makeNode(now);
  const mock = makeMock({ now, node });
  mock.left = new Map();
  mock.info = new Map();
  const chain = makeChain({
    call: node.call,
    chainById: byId,
    coinAt: async () => () => ETH,
    stable: (id, a) => a === USDG,
    now,
    every: 0,
  });
  const feeds = makeFeeds({ chainById: (id) => (id === 501 ? SOLANA : byId(id)), fetchImpl: mock.fetch, gap: 1, chain, now });
  const db = new DatabaseSync(':memory:');
  const g = {};
  const make = (x = {}) =>
    makeStory({
      db,
      call: node.call,
      chainById: byId,
      feeds,
      chain,
      goplus: async () => g,
      now,
      noTimers: true,
      fetchImpl: mock.fetch,
      ...o,
      ...x,
    });
  return { c, node, mock, feeds, chain, db, g, make, story: make() };
}

test('each move of the maker, one by one: bought, sold, sent, locked, burned, put in a market and taken out of it', async () => {
  const w = world();
  const { node, c } = w;
  const t0 = c.t - 3 * DAY;
  const FACTORY = A('fa');
  node.move(MOON, t0, NOBODY, FACTORY, 1_000_000_000, { by: DEV, to0: FACTORY });
  node.move(MOON, t0 + 1000, FACTORY, POOL[MOON], 900_000_000);
  node.move(MOON, t0 + 2000, POOL[MOON], DEV, 50_000_000, { how: 'swap', by: DEV });
  node.move(MOON, t0 + HOUR, DEV, LOCK, 20_000_000);
  node.move(MOON, t0 + 2 * HOUR, DEV, POOL[MOON], 5_000_000, { how: 'swap' });
  node.move(MOON, t0 + 3 * HOUR, DEV, FRIEND, 4_000_000);
  node.move(MOON, t0 + 4 * HOUR, DEV, '0x000000000000000000000000000000000000dead', 1_000_000);
  node.move(MOON, t0 + 5 * HOUR, DEV, POOL[MOON], 3_000_000, { how: 'put' });
  node.move(MOON, t0 + 6 * HOUR, POOL[MOON], DEV, 2_000_000, { how: 'take', by: DEV });
  node.move(MOON, t0 + 7 * HOUR, A('aa'), DEV, 100_000);
  node.move(MOON, t0 + 8 * HOUR, FRIEND, POOL[MOON], 3_000_000, { how: 'swap' });
  for (let i = 0; i < 50; i += 1) node.trade(MOON, t0 + i * HOUR, false, 1000, 1e-7);
  const r = await w.story.of(4663, MOON);
  const d = r.dev;
  assert.equal(d.a, DEV);
  assert.ok(Math.abs(d.made - t0) < 1500, 'the moment of its birth');
  assert.deepEqual(
    d.moves.map((m) => m.k),
    ['get', 'unpool', 'pool', 'burn', 'send', 'sell', 'lock', 'buy'],
    'the newest first'
  );
  near(d.bought, 0.05);
  near(d.sold, 0.005);
  near(d.sent, 0.004);
  near(d.locked, 0.02);
  near(d.burned, 0.001);
  near(d.pooled, 0.003);
  near(d.pulled, 0.002);
  near(d.got, 0.0001);
  near(d.holds, 0.0191, 'what is left');
  assert.deepEqual([d.whole, d.sales, d.sentTo, d.service], [true, 1, 1, false]);
  near(d.sentHold, 0.001, 'the wallet that received some sold three quarters of it');
  assert.ok(Math.abs(d.lastSold - (t0 + 2 * HOUR)) < 1500);
  const s = d.moves.find((m) => m.k === 'sell');
  near(s.usd, 5_000_000 * 0.0002, 'at the price of that hour', 0.02);
  near(d.soldUsd, s.usd);
  assert.equal(d.moves.find((m) => m.k === 'send').who, FRIEND);
  const asked = node.asked.filter((x) => x[0] === 'eth_getLogs').length;
  c.t += MIN;
  node.move(MOON, c.t - 5000, DEV, POOL[MOON], 1_000_000, { how: 'swap' });
  const r2 = await w.story.of(4663, MOON);
  near(r2.dev.sold, 0.006, 'the new sale is seen');
  const more = node.asked
    .filter((x) => x[0] === 'eth_getLogs')
    .slice(asked)
    .filter((x) => x[1][0].topics.flat().some((y) => y && y.endsWith(DEV.slice(2))));
  assert.ok(
    more.length === 2 && more.every((x) => Number(x[1][0].toBlock) - Number(x[1][0].fromBlock) < 1200),
    'only what is new is read again'
  );
  const again = w.make();
  c.t += MIN;
  const n = node.asked.filter((x) => x[0] === 'eth_getTransactionByHash').length;
  assert.equal((await again.of(4663, MOON)).dev.a, DEV);
  assert.equal(node.asked.filter((x) => x[0] === 'eth_getTransactionByHash').length, n, 'its birth is written down once for all');
});
test('several transfers in one transaction are one move; two wallets that receive are two', async () => {
  const w = world();
  const { node, c } = w;
  const t0 = c.t - 3 * DAY;
  node.move(MOON, t0, NOBODY, DEV, 1_000_000_000);
  const h = node.move(MOON, t0 + HOUR, DEV, POOL[MOON], 1_000_000, { how: 'swap' });
  node.move(MOON, t0 + HOUR, DEV, POOL[MOON], 2_000_000, { hash: h });
  const g = node.move(MOON, t0 + 2 * HOUR, DEV, FRIEND, 1_000_000);
  node.move(MOON, t0 + 2 * HOUR, DEV, A('f2'), 1_000_000, { hash: g });
  const d = (await w.story.of(4663, MOON)).dev;
  assert.deepEqual(
    d.moves.map((m) => [m.k, m.n]),
    [
      ['send', 1_000_000],
      ['send', 1_000_000],
      ['sell', 3_000_000],
      ['mint', 1_000_000_000],
    ]
  );
  assert.equal(d.sentTo, 2);
  near(d.sentHold, 0.002);
});
test('a robot that makes tokens for others is said as such; its client when only one person is written in the call', async () => {
  const w = world();
  const { node, c } = w;
  const ROBOT = A('b0');
  node.count.set(ROBOT, 80_000);
  node.code.set(A('c0'), '0x60');
  node.move(MOON, c.t - 3 * DAY, NOBODY, A('c0'), 1e9, {
    by: ROBOT,
    to0: A('c0'),
    input: `0x12345678${word(A('c0'))}${word(DEV)}${word('0x05')}`,
  });
  node.move(MOON, c.t - 21 * HOUR, POOL[MOON], DEV, 5, { how: 'swap' });
  let d = (await w.story.of(4663, MOON)).dev;
  assert.deepEqual([d.a, d.service, d.moves.length], [DEV, true, 1]);
  const v = world();
  v.node.count.set(ROBOT, 80_000);
  v.node.move(MOON, v.c.t - 3 * DAY, NOBODY, A('c0'), 1e9, { by: ROBOT, input: `0x12345678${word(FRIEND)}${word(DEV)}` });
  d = (await v.story.of(4663, MOON)).dev;
  assert.deepEqual([d.a, d.service, d.moves], [null, true, []], 'two people: nobody is accused');
});
test('the migration: not yet, done, and the value of all the tokens at that moment', async () => {
  const w = world();
  const { node, c, mock } = w;
  const t0 = c.t - 3 * DAY;
  const CURVE = A('cc');
  node.move(FOUR, t0, NOBODY, CURVE, 1_000_000_000, { by: DEV, to0: '0x0e1651aec67b2a049a4fa6aeb6c1c305aabfc35b' });
  node.move(FOUR, t0 + 1000, CURVE, DEV, 9_000_000, { by: DEV });
  node.move(FOUR, t0 + HOUR, DEV, CURVE, 2_000_000);
  mock.left.set(FOUR, { g: 62 });
  let r = await w.story.of(4663, FOUR);
  assert.deepEqual([r.pad.name, r.pad.moved, r.pad.progress, r.pad.at, r.pad.cap, r.pad.avg], ['Pons', false, 0.62, null, null, null]);
  near(r.dev.bought, 0.009, 'buying from the curve is a purchase');
  near(r.dev.sold, 0.002, 'and selling to it is a sale');
  mock.left.set(FOUR, { g: 100, at: c.t - 2 * DAY, pool: 'POOLNEW' });
  c.t += 2 * MIN;
  r = await w.story.of(4663, FOUR);
  assert.deepEqual([r.pad.moved, r.pad.progress], [true, 1]);
  assert.ok(Math.abs(r.pad.at - (c.t - 2 * DAY - 2 * MIN)) < 1500);
  assert.ok(r.pad.cap > 5e8 && r.pad.cap < 5e9, `the first candle there, times all the tokens: ${r.pad.cap}`);
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM market_left').get().n, 1);
  const put = w.db.prepare('INSERT INTO market_left (chain_id, token, pad, at, cap) VALUES (?, ?, ?, ?, ?)');
  for (let i = 0; i < 20; i += 1) put.run(4663, `0x${i}`, 'pons', c.t - i * HOUR, i === 0 ? 9e8 : i === 1 ? 1 : 40_000 + i * 100);
  const a = w.story.average(4663, 'pons');
  assert.deepEqual([a.n, a.days], [21, 30]);
  near(a.cap, 41_100, 'two strange ones do not move the average', 0.01);
  assert.equal(w.story.average(501, 'pons'), null);
  put.run(501, 'one', 'pump-fun', c.t - DAY, 5);
  assert.equal(w.story.average(501, 'pump-fun'), null, 'three at least');
});
test('a token of our launchpad: nothing to migrate, and its maker is the one who signed; one that no launchpad made', async () => {
  const w = world({
    launch: () => ({ has: (id, a) => a === MOON, row: () => ({ creator: FRIEND.toUpperCase().replace('0X', '0x') }), lockers: [] }),
  });
  w.node.move(MOON, w.c.t - 3 * DAY, NOBODY, A('c0'), 1e9, { by: DEV });
  const r = await w.story.of(4663, MOON);
  assert.deepEqual(r.pad, { key: 'fort', name: 'Fort Launch', direct: true });
  assert.equal(r.dev.a, FRIEND);
  const row = {
    creator: DEV,
    made: w.c.t - 2 * DAY,
    hash: '0xlaunch',
    bought: String(3n * 10n ** 25n),
    until_at: Math.floor(w.c.t / 1000) + 9e6,
    opts: JSON.stringify({
      asides: [
        { to: DEV, part: 500 },
        { to: FRIEND, part: 700 },
      ],
    }),
  };
  const x = world({ launch: () => ({ has: () => true, row: () => row }), lockers: () => [LOCK] });
  x.node.move(MOON, x.c.t - 2 * DAY, NOBODY, A('c0'), 1e9, { by: DEV });
  x.node.move(MOON, x.c.t - HOUR, A('c0'), DEV, 1_000_000);
  let d = (await x.story.of(4663, MOON)).dev;
  assert.deepEqual(
    d.moves.map((m) => [m.k, m.n]),
    [
      ['get', 1_000_000],
      ['buy', 30_000_000],
      ['lock', 30_000_000],
      ['lock', 50_000_000],
    ],
    'what went straight to the locker at the launch: its wallet never had it'
  );
  near(d.locked, 0.08);
  near(d.bought, 0.03);
  assert.equal(d.moves[2].who, LOCK);
  assert.equal(d.moves[2].hash, '0xlaunch');
  row.until_at = 0;
  row.opts = null;
  x.c.t += MIN;
  d = (await x.story.of(4663, MOON)).dev;
  assert.deepEqual(
    d.moves.map((m) => m.k),
    ['get'],
    'nothing locked: its purchase is on the blockchain, in its own name'
  );
  const v = world();
  v.node.move(MOON, v.c.t - 3 * DAY, NOBODY, DEV, 1e9);
  v.mock.paid = true;
  const s = await v.story.of(4663, MOON);
  assert.equal(s.pad, null);
  assert.equal(s.paid, true);
  assert.deepEqual([s.count, s.top], [68, 0.415]);
});
test('a silent source leaves the rest; nothing is invented', async () => {
  const w = world();
  w.node.move(MOON, w.c.t - 3 * DAY, NOBODY, DEV, 1e9);
  w.mock.down.gecko = true;
  const r = await w.story.of(4663, MOON);
  assert.equal(r.dev.a, DEV);
  assert.equal(r.pad, null);
  assert.equal(r.mint, null);
  const v = world();
  v.node.broken = 1;
  const s = await v.story.of(4663, MOON);
  assert.deepEqual([s.dev, s.pad], [null, null]);
  const u = world();
  const x = await u.story.of(8453, A('2a'));
  assert.equal(x.dev, null, 'a network whose past cannot be read, and no maker named');
  const y = world();
  Object.assign(y.g, { [A('2a')]: { creator_address: DEV, holders: [] } });
  y.node.held.set(`${A('2a')}|${DEV}`, 10n ** 26n);
  const z = await y.story.of(8453, A('2a'));
  assert.deepEqual([z.dev.a, z.dev.blind, z.dev.moves.length, z.dev.whole], [DEV, true, 0, false]);
  near(z.dev.holds, 0.1, 'only what it holds now');
});
test('with the key of Alchemy, the other networks tell the moves too', async () => {
  const w = world();
  const asked = [];
  const T = A('2a');
  const at = (h) => ({ blockTimestamp: new Date(w.c.t - h * HOUR).toISOString() });
  const raw = (n) => ({ value: `0x${(BigInt(n) * 10n ** 18n).toString(16)}` });
  const fetchImpl = async (url, o) => {
    const {
      params: [p],
    } = JSON.parse(o.body);
    asked.push([url, p]);
    const l =
      p.fromAddress === NOBODY
        ? [{ hash: '0xb1', blockNum: '0x10', from: NOBODY, to: DEV, rawContract: raw(1e9), metadata: at(50) }]
        : p.fromAddress
          ? [{ hash: '0xs1', blockNum: '0x20', from: DEV, to: A('77'), rawContract: raw(5e7), metadata: at(0.5) }]
          : [{ hash: '0xb1', blockNum: '0x10', from: NOBODY, to: DEV, rawContract: raw(1e9), metadata: at(50) }];
    return { ok: true, json: async () => ({ result: { transfers: l } }) };
  };
  w.node.txs.set('0xb1', { hash: '0xb1', from: DEV, to: null, input: '0x', blockNumber: '0x10' });
  const s = w.make({ key: 'k', rpc: () => 'https://node.example/k', fetchImpl });
  const d = (await s.of(8453, T)).dev;
  assert.equal(d.a, DEV);
  assert.deepEqual(
    d.moves.map((m) => m.k),
    ['sell', 'mint'],
    'to its pool: a sale'
  );
  near(d.sold, 0.05);
  near(d.soldUsd, 5e7 * 3, 'at the price of its candles', 0.6);
  assert.ok(asked.every(([u, p]) => u === 'https://node.example/k' && p.contractAddresses[0] === T));
  assert.equal(asked[0][1].order, 'asc');
});
test('a receipt: an exchange, money put in a market or taken out of it; what each transfer then means', () => {
  const four = (d) => ({
    topics: [hashOf('ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)')],
    data: `0x${'0'.repeat(128)}${d}${'0'.repeat(64)}`,
  });
  assert.deepEqual(read({ logs: [four('0'.repeat(63) + '5')] }), { swap: false, put: true, take: false });
  assert.deepEqual(read({ logs: [four('f'.repeat(64))] }), { swap: false, put: false, take: true });
  assert.deepEqual(read({ logs: [four('0'.repeat(64))] }), { swap: false, put: false, take: false }, 'fees only');
  assert.deepEqual(read(null), { swap: false, put: false, take: false });
  const o = { pools: new Set(['0xp']), safe: new Set(['0xl']) };
  assert.equal(kindOf({ to: '0xl' }, true, { swap: true }, o), 'lock');
  assert.equal(kindOf({ to: '0xp' }, true, null, o), 'sell', 'to a pool, without its receipt');
  assert.equal(kindOf({ to: '0xq' }, true, null, o), 'send');
  assert.equal(
    kindOf({ to: '0xq' }, true, null, { ...o, ours: new Set(['0xq']) }),
    'fort',
    'the chests and the community sale of the site'
  );
  assert.equal(kindOf({ to: '0xp' }, true, { put: true, swap: true }, o), 'sell', 'both at once: the sale counts');
  assert.equal(middle([1, 2]), null);
  assert.equal(middle([1, 2, 3]), 2);
  assert.equal(middle([...Array(18).fill(10), 1000, 0]), 10);
});
test('Solana: where a curve is, what it says, and what one transaction did', () => {
  assert.equal(
    curveAt('3dCmpCZN7SZPenzih9JaR7x5kHJ8Qkmhndrm6zxYpump'),
    'CkCu521z4dtDS26eoioADzRDivjUrPJGBYHcLNVv5vC5',
    'as the network has it (31 December 2026)'
  );
  const b = Buffer.alloc(150);
  const u = (i, n) => b.writeBigUInt64LE(BigInt(n), 8 + i * 8);
  u(0, 1_073_000_000e6);
  u(1, 30e9);
  u(2, 793_100_000e6);
  u(3, 0);
  u(4, 1e15);
  const me = base58.encode(new Uint8Array(32).fill(7));
  Buffer.from(base58.decode(me)).copy(b, 49);
  let c = curve(b.toString('base64'));
  assert.deepEqual([c.done, c.progress, c.maker], [false, 0, me]);
  near(c.end, 410.88, 'it ends at about 411 SOL', 1e-3);
  u(2, 793_100_000e6 / 4);
  c = curve(b.toString('base64'));
  near(c.progress, 0.75);
  b[48] = 1;
  assert.deepEqual([curve(b.toString('base64')).done, curve(b.toString('base64')).progress], [true, 1]);
  assert.equal(curve('AAAA'), null);
  const M = 'MINT';
  const tx = (pre, post, lam, keys = ['ME', 'POOL']) => ({
    transaction: { message: { accountKeys: keys.map((k) => ({ pubkey: k })) } },
    meta: {
      fee: 5000,
      preBalances: [1e9, 0],
      postBalances: [1e9 + lam * 1e9 - 5000, 0],
      preTokenBalances: pre.map(([o, n]) => ({ owner: o, mint: M, uiTokenAmount: { uiAmount: n } })),
      postTokenBalances: post.map(([o, n]) => ({ owner: o, mint: M, uiTokenAmount: { uiAmount: n } })),
    },
  });
  assert.deepEqual(
    readSol(
      tx(
        [
          ['ME', 100],
          ['POOL', 0],
        ],
        [
          ['ME', 40],
          ['POOL', 60],
        ],
        0.5
      ),
      M,
      'ME'
    ),
    { k: 'sell', n: 60, usd: null, who: 'POOL' }
  );
  assert.equal(
    readSol(
      tx(
        [
          ['ME', 0],
          ['POOL', 100],
        ],
        [
          ['ME', 60],
          ['POOL', 40],
        ],
        -0.5
      ),
      M,
      'ME'
    ).k,
    'buy'
  );
  assert.deepEqual(
    readSol(
      tx(
        [['ME', 100]],
        [
          ['ME', 0],
          ['OTHER', 100],
        ],
        0
      ),
      M,
      'ME'
    ),
    { k: 'send', n: 100, usd: null, who: 'OTHER' }
  );
  assert.equal(
    readSol(
      tx(
        [['ME', 100]],
        [
          ['ME', 0],
          ['VAULT', 100],
        ],
        0,
        ['ME', 'strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m']
      ),
      M,
      'ME'
    ).k,
    'lock'
  );
  assert.equal(readSol(tx([['ME', 100]], [['ME', 0]], 0), M, 'ME').k, 'burn');
  assert.equal(readSol(tx([['ME', 5]], [['ME', 5]], 1), M, 'ME'), null);
  assert.equal(
    readSol(
      tx(
        [['OTHER', 9]],
        [
          ['OTHER', 0],
          ['ME', 9],
        ],
        0
      ),
      M,
      'ME'
    ).k,
    'get'
  );
});
test('the average is read little by little, and only while somebody looks', async () => {
  const w = world();
  const { c, mock } = w;
  mock.left.set(DOLL, { g: 100, at: c.t - DAY, pool: 'P1' });
  mock.left.set(MOON, { g: 40 });
  const n = mock.asked.length;
  for (let i = 0; i < 6; i += 1) await w.story.census();
  const l = w.db.prepare('SELECT * FROM market_left').all();
  assert.deepEqual(
    l.map((x) => [x.chain_id, x.token, x.pad]),
    [[4663, DOLL, 'pons']]
  );
  assert.ok(l[0].cap > 1e6 && mock.asked.length - n < 12, 'a few questions');
  const q = w.make();
  void q;
  assert.equal(mock.asked.filter((x) => x.includes('/dexes/')).length > 0, true);
});
