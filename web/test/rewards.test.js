'use strict';
// Our fees shared with the people who bring others (lib/rewards.js): the rules, the attacks on them, and the list that is paid once.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { Interface, getAddress } = require('ethers');
const { share, weekOf, mountRewards, makePays, PAY, WEEK } = require('../lib/rewards');
const { makeReferrals } = require('../lib/referrals');
const { open } = require('../lib/db');
const Holder = require('../lib/holder');
const none = () => null;
const DAY = 86400_000;
const HOUR = 3600_000;
const T0 = Date.UTC(2027, 0, 4);
/* a Monday */ const at = (n) => getAddress(`0x${String(n).padStart(40, '0')}`);

test('the sharing: 80%, one credit for each fee, never more than what was counted, nothing lost', () => {
  assert.equal(new Date(weekOf(T0 + 3 * DAY)).getUTCDay(), 1);
  assert.equal(weekOf(T0), T0);
  assert.equal(weekOf(T0 - 1), T0 - WEEK);
  let s = share({ fees: [], inviterOf: none, active: () => true });
  assert.deepEqual(s, { fees: 0, pot: 0, lines: [], left: 0 });
  s = share({ fees: [{ who: 1, fee: 1000 }], inviterOf: () => 9, active: (w) => w === 9 });
  assert.deepEqual(
    s.lines.map((l) => [l.who, l.amount]),
    [[9, 800]]
  );
  assert.equal(s.left, 0);
  s = share({ fees: [{ who: 1, fee: 1000 }], inviterOf: () => 9, active: () => false });
  assert.equal(s.lines.length, 0);
  assert.equal(s.left, 800); // nobody yet: it waits
  s = share({ fees: [{ who: 1, fee: 1000 }], inviterOf: () => 9, active: (w) => w === 1 });
  assert.equal(s.lines[0].who, 1); // the inviter is not active, the payer is
  s = share({
    fees: [
      { who: 1, fee: 1000 },
      { who: 9, fee: 500 },
    ],
    inviterOf: (w) => (w === 1 ? 9 : null),
    active: () => true,
  });
  assert.deepEqual(
    s.lines.map((l) => [l.who, l.credit]),
    [[9, 1500]]
  ); // one fee, one person
  s = share({
    fees: [
      { who: 1, fee: 1000 },
      { who: 2, fee: 1000 },
      { who: 3, fee: 8000 },
    ],
    inviterOf: (w) => ({ 1: 8, 2: 9 })[w] || null,
    active: (w) => w > 7,
    boost: (w) => (w === 9 ? 3 : 1),
  });
  assert.deepEqual(Object.fromEntries(s.lines.map((l) => [l.who, l.amount])), { 8: 1000, 9: 1000 });
  assert.equal(s.left, 6000); // rich pot: each one at their most
  s = share({
    fees: [
      { who: 1, fee: 1000 },
      { who: 2, fee: 1000 },
    ],
    inviterOf: (w) => ({ 1: 8, 2: 9 })[w],
    active: (w) => w > 7,
    boost: (w) => (w === 9 ? 3 : 1),
  });
  assert.deepEqual(Object.fromEntries(s.lines.map((l) => [l.who, l.amount])), { 8: 600, 9: 1000 });
  assert.equal(s.left, 0); // the larger part stops at its most, the rest goes to the other
  for (let k = 0; k < 3000; k += 1) {
    // random weeks: nobody above their credit, the pot is exact, and a ring of friends never gets more than it paid
    const n = 2 + Math.floor(Math.random() * 12);
    const up = new Map();
    const act = new Set();
    for (let i = 1; i <= n; i += 1) {
      if (Math.random() < 0.7) {
        const u = 1 + Math.floor(Math.random() * n);
        if (u !== i) up.set(i, u);
      }
      if (Math.random() < 0.5) act.add(i);
    }
    const fees = [];
    for (let i = 1; i <= n; i += 1) if (Math.random() < 0.8) fees.push({ who: i, fee: Math.floor(Math.random() * 1e7) });
    const carry = Math.random() < 0.5 ? Math.floor(Math.random() * 1e8) : 0;
    const r = share({
      fees,
      inviterOf: (w) => up.get(w) || null,
      active: (w) => act.has(w),
      boost: () => [1, 1.25, 1.5, 2, 3][Math.floor(Math.random() * 5)],
      carry,
    });
    const sum = r.lines.reduce((x, l) => x + l.amount, 0);
    assert.ok(r.lines.every((l) => l.amount <= l.credit && Number.isInteger(l.amount)));
    assert.equal(sum + r.left, r.pot);
    assert.ok(r.left >= 0 && sum <= fees.reduce((x, f) => x + f.fee, 0));
  }
});

function world({ friends = 5, holderCall } = {}) {
  const db = open(':memory:');
  const clock = { t: T0 + 2 * DAY };
  const user = (id, parent = null) =>
    db
      .prepare(
        'INSERT INTO users (id, email, auth_salt, auth_hash, address, keystore, created_at, updated_at, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, `u${id}@example.com`, 's', 'h', at(1000 + id), '{}', T0 - DAY, T0 - DAY, parent);
  const paid = new Map();
  const refused = new Set();
  const state = { down: false };
  const RPC = {
    call: async (c, m, [q]) => {
      if (state.down) throw new Error('timeout');
      if (m !== 'eth_call') return { status: '0x1', to: at(77) };
      const f = PAY.parseTransaction({ data: q.data });
      if (f.name === 'balanceOf') return PAY.encodeFunctionResult('balanceOf', [state.empty ? 0n : 1n]);
      if (f.name === 'paid') return PAY.encodeFunctionResult('paid', [paid.get(f.args[1]) || 0n]);
      if (f.name === 'transfer') {
        if (refused.has(f.args[0])) throw new Error('execution reverted');
        return PAY.encodeFunctionResult('transfer', [true]);
      }
      throw new Error(f.name);
    },
  };
  const confirmed = async (t) => (t.hash.startsWith('0xbad') ? false : t.hash.startsWith('0xlate') ? null : true);
  const env = { REWARDS: JSON.stringify({ 1: at(77) }) };
  const referrals = makeReferrals({ db, hasVault: async () => false, confirmed, shared: () => true });
  const told = [];
  const level = { v: new Map(), down: false };
  user(1);
  for (let i = 0; i < friends; i += 1) {
    user(10 + i);
    referrals.join(10 + i, referrals.codeOf(1), '', at(1010 + i));
  }
  let n = 0;
  const swap = (who, usd, fee, o = {}) => {
    n += 1;
    const hash = o.hash || `0xok${n}`;
    db.prepare("INSERT INTO transactions (user_id, chain_id, hash, kind, created_at) VALUES (?, 1, ?, 'contract', ?)").run(
      who,
      hash,
      o.at || clock.t
    );
    referrals.recordUsd(who, 1, hash, usd, fee);
  };
  const app = express();
  let me = 1;
  const rw = mountRewards(app, {
    db,
    needAccount: (req, res, next) => {
      req.account = db.prepare('SELECT * FROM users WHERE id = ?').get(me);
      next();
    },
    RPC,
    env,
    chainById: () => ({ id: 1, name: 'Net', explorer: 'https://x' }),
    dollarOf: () => ({ address: at(55), symbol: 'USDG', decimals: 6 }),
    referrals,
    confirmed,
    now: () => clock.t,
    noTimers: true,
    admins: () => [1],
    tell: async (...a) => told.push(a),
    holderRule: () => ({ chainId: 1, address: at(5), name: '$FORT' }),
    makeLevel: () => ({
      level: async (u) => {
        if (level.down) throw new Error('timeout');
        return level.v.get(u.id) ?? -1;
      },
      start() {},
      stop() {},
    }),
  });
  const get = async (id = 1) => {
    me = id;
    const s = app.listen(0);
    const r = await (await fetch(`http://127.0.0.1:${s.address().port}/api/rewards`)).json();
    s.close();
    return r;
  };
  return { db, clock, user, referrals, rw, swap, told, level, paid, refused, state, get };
}

test('five friends at $20, a week that closes, a list paid once', async () => {
  const w = world();
  for (let i = 0; i < 5; i += 1) w.swap(10 + i, i === 4 ? 19 : 25, 0.125);
  w.clock.t += HOUR;
  await w.rw.tick();
  let r = await w.get();
  assert.equal(r.counted, 4);
  assert.equal(r.week.mine, 0);
  w.user(20, 14);
  w.swap(20, 1, 0.005);
  w.clock.t += HOUR;
  await w.rw.tick();
  r = await w.get();
  assert.equal(r.counted, 5, 'an imported wallet of the friend counts for the friend, and swaps add up');
  assert.equal(r.week.pot, 504000);
  assert.equal(r.week.mine, 504000);
  w.swap(10, 1000, 5);
  w.swap(11, 1000, 5, { hash: '0xbad1' });
  w.clock.t += HOUR;
  await w.rw.tick();
  r = await w.get();
  assert.equal(r.week.mine, 4504000, 'a swap that failed counts for nothing');
  assert.equal(JSON.stringify(r).includes('example.com'), false);
  assert.equal(JSON.stringify(r).includes(at(1010).slice(2, 40)), false);
  w.clock.t = T0 + WEEK + HOUR;
  await w.rw.tick();
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM reward_weeks').get().n, 0, 'three hours of patience');
  w.level.v.set(1, 3);
  w.level.down = true;
  w.clock.t += 3 * HOUR;
  await assert.rejects(w.rw.tick());
  assert.equal(
    w.db.prepare('SELECT COUNT(*) n FROM reward_weeks').get().n,
    0,
    'the balance cannot be read: the week waits, nobody loses their larger part'
  );
  w.level.down = false;
  await w.rw.tick();
  const l = w.db.prepare('SELECT * FROM reward_lines').all();
  assert.deepEqual(
    l.map((x) => [x.user_id, x.boost, x.amount]),
    [[1, 3, 4504000]]
  );
  assert.deepEqual(
    w.told.map((t) => t[1]),
    ['reward_due']
  );
  await w.rw.tick();
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM reward_lines').get().n, 1, 'closed once');
  const ask = { chainId: 1, contract: at(77), token: at(55), payer: at(66) };
  w.state.empty = true;
  const p0 = await w.rw.pays.list(ask);
  assert.deepEqual([p0.id, p0.total], [undefined, 4504000], 'an empty wallet: the amount is said, no list is made');
  w.state.empty = false;
  const a = await w.rw.pays.list(ask);
  assert.deepEqual(a.people, [[at(1001), 4504000]]);
  const b = await w.rw.pays.list(ask);
  assert.equal(b.id, a.id, 'the same list until the network says it is paid');
  const d = PAY.parseTransaction({ data: w.rw.pays.calldata(b) });
  assert.equal(d.args[3][0], 4504000n);
  await assert.rejects(w.rw.pays.list({ ...ask, payer: at(67) }), /another wallet/);
  assert.equal(await w.rw.pays.settle(a.id, ''), false);
  w.paid.set(a.id, 4504000n);
  assert.equal(await w.rw.pays.settle(a.id, `0x${'a'.repeat(64)}`), true);
  const c = await w.rw.pays.list(ask);
  assert.deepEqual(c.people, []);
  await w.rw.tick();
  assert.deepEqual(w.told.at(-1), [1, 'reward_paid', { amount: '4.50' }, '/app/rewards']);
  const count = w.told.length;
  await w.rw.tick();
  assert.equal(w.told.length, count);
  r = await w.get();
  assert.deepEqual([r.past[0].state, r.past[0].hash], ['paid', `0x${'a'.repeat(64)}`]);
});

test('attacks: invented prices, own accounts, a ring, a payment that seems lost, an address that refuses the money', async () => {
  const w = world({ friends: 6 });
  for (let i = 0; i < 5; i += 1) w.swap(10 + i, 1e6, null);
  await ((w.clock.t += HOUR), w.rw.tick());
  let r = await w.get();
  assert.equal(r.counted, 0, 'a swap paid with a token that nobody knows counts for nothing');
  assert.equal(r.week.pot, 0);
  for (let i = 0; i < 5; i += 1) w.swap(10 + i, 30, 0.15);
  w.db.prepare('UPDATE referrals SET same_place = 1 WHERE friend_id = 10').run();
  await ((w.clock.t += HOUR), w.rw.tick());
  r = await w.get();
  assert.equal(r.counted, 4, 'same connection: does not count');
  w.swap(15, 30, 0.15);
  await ((w.clock.t += HOUR), w.rw.tick());
  r = await w.get();
  assert.equal(r.counted, 5);
  assert.equal(r.week.credit, 750000, 'the fee of the account next door is not credited to me');
  assert.equal(r.week.pot, 720000);
  w.swap(12, 100, 0.5, { hash: '0xlate1', at: T0 + 6.5 * DAY });
  w.clock.t = T0 + WEEK + 4 * HOUR;
  await w.rw.tick();
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM reward_weeks').get().n, 0, 'a swap is still unknown: the week waits');
  w.clock.t += 6 * DAY;
  await w.rw.tick();
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM reward_weeks').get().n, 1, 'after three days it counts for nothing');
  let l = await w.rw.pays.list({ chainId: 1, contract: at(77), token: at(55), payer: at(66) });
  assert.deepEqual(l.people, [], 'under a dollar: it waits');
  assert.equal((await w.get()).waits, 720000);
  w.swap(12, 1000, 5, { at: w.clock.t });
  w.clock.t = T0 + 2 * WEEK + 4 * HOUR;
  await w.rw.tick();
  w.refused.add(at(1001));
  l = await w.rw.pays.list({ chainId: 1, contract: at(77), token: at(55), payer: at(66) });
  assert.deepEqual([l.people, l.refused], [[], [at(1001)]]);
  w.refused.clear();
  l = await w.rw.pays.list({ chainId: 1, contract: at(77), token: at(55), payer: at(66) });
  assert.equal(l.total, 720000 + 4000000, 'two weeks together');
  w.clock.t += 2 * HOUR;
  w.refused.add(at(1001));
  const again = await w.rw.pays.list({ chainId: 1, contract: at(77), token: at(55), payer: at(66) });
  assert.deepEqual(again.people, []);
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM reward_lines WHERE pay_id IS NULL').get().n, 2, 'nothing is lost: it waits');
  w.state.down = true;
  await assert.rejects(w.rw.pays.list({ chainId: 1, contract: at(77), token: at(55), payer: at(66) }), /timeout/);
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM reward_pays').get().n, 0, 'the network is silent: no list is made');
});

test('off: nothing is counted, and the older gift works as before', async () => {
  const db = open(':memory:');
  const app = express();
  const rw = mountRewards(app, {
    db,
    needAccount: none,
    RPC: {},
    env: {},
    chainById: none,
    dollarOf: none,
    referrals: {},
    confirmed: none,
    holderRule: none,
    makeLevel: none,
    noTimers: true,
  });
  assert.equal(rw.on(), false);
  await rw.tick();
  assert.equal(rw.sums().on, false);
});

test('the larger part: what is held at that moment, and an error is an error', async () => {
  const c = { t: 1e12, bal: 0n, down: false };
  const M = new Interface(['function aggregate3((address,bool,bytes)[]) payable returns ((bool,bytes)[])']);
  void M;
  const h = Holder.makeHolder({
    rule: {
      chainId: 1,
      address: at(5),
      name: 'x',
      tiers: [
        { min: 100_000, fee: 0.8 },
        { min: 1_000_000, fee: 0.6 },
      ],
    },
    chain: { id: 1 },
    now: () => c.t,
    call: async (n, m, [q]) => {
      if (c.down) throw new Error('timeout');
      return `0x${(q.data === '0x313ce567' ? 18n : c.bal).toString(16).padStart(64, '0')}`;
    },
  });
  const u = { id: 1, address: at(1) };
  c.bal = 10n ** 23n - 1n;
  assert.equal(await h.level(u), -1);
  c.bal += 1n;
  assert.equal(await h.level(u), 0);
  c.bal = 10n ** 24n;
  assert.equal(await h.level(u), 1);
  c.bal = 0n;
  assert.equal(await h.level(u), -1);
  c.down = true;
  await assert.rejects(h.level(u));
});
