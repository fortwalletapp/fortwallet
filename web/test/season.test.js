'use strict';
// What counts as an operation, the points of a badge, and what opens the reward of the day (lib/season.js): node --test test/season.test.js
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('../lib/db');
const { makeSeason, HYPER } = require('../lib/season');
const H = require('../public/js/huntlib');
const DAY = 86_400_000;
const T0 = Math.floor(Date.UTC(2026, 11, 30, 10) / DAY) * DAY + 10 * 3600_000;
const A = (n) => `0x${String(n).padStart(40, '0')}`;
const hash = (n) => `0x${Number(n).toString(16).padStart(64, '0')}`;
const WETH = '0x4200000000000000000000000000000000000006';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';

function world(o = {}) {
  const db = open(':memory:');
  const clock = { t: T0 };
  const now = () => clock.t;
  const ups = [];
  const ops = [];
  const skip = [];
  const s = makeSeason({
    db,
    now,
    skip: () => skip,
    onLevel: async (id, l) => {
      ups.push([id, l]);
    },
    onOp: async (id, op) => {
      ops.push([id, op.kind, op.usd, op.was]);
    },
    ...o,
  });
  const user = db.prepare(
    "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, sol_address, parent_id) VALUES (?, 's', 'h', ?, '{}', ?, 1, ?, ?)"
  );
  let n = 0;
  const person = (more = {}) => {
    n += 1;
    const id = Number(
      user.run(`p${n}@example.com`, more.address || A(n), more.born || T0 - 30 * DAY, more.sol || null, more.parent || null).lastInsertRowid
    );
    return { id, address: more.address || A(n) };
  };
  const put = db.prepare(
    'INSERT INTO moves (user_id, chain_id, hash, pos, at, dir, token, symbol, decimals, raw, who, usd, known, ok) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 18, ?, ?, ?, ?, ?) ON CONFLICT(user_id, chain_id, hash, pos) DO UPDATE SET ok = excluded.ok'
  );
  let k = 0;
  const move = (u, h, dir, usd, m = {}) => {
    k += 1;
    put.run(
      u.id,
      m.chain || 8453,
      typeof h === 'number' ? hash(h) : h,
      m.pos || `x${k}`,
      m.at || now(),
      dir,
      m.token || USDC,
      m.symbol || 'USDC',
      '1',
      m.who === undefined ? A(999) : m.who,
      usd,
      m.known === undefined ? 1 : m.known,
      m.ok === undefined ? 1 : m.ok
    );
  };
  const ip = (u, x) => db.prepare('INSERT INTO security_log (user_id, event, at, ip) VALUES (?, ?, ?, ?)').run(u.id, 'login', now(), x);
  return { db, clock, s, person, move, ip, ups, ops, skip };
}
const kinds = (w, u) => w.s.view(u.id).today.ops.map((o) => o.kind);

test('the points of a day, and the four badges: at three operations a day, two days, a week, three weeks', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 40].map(H.pointsOf), [0, 10, 20, 40, 40, 40]);
  const days = (k) => {
    let d = 0;
    let p = 0;
    while (H.LEVELS[H.levelOf(p)].k !== k) {
      d += 1;
      p += H.pointsOf(3);
    }
    return d;
  };
  assert.deepEqual(['common', 'rare', 'epic', 'legend'].map(days), [0, 2, 6, 20]);
  assert.deepEqual([0, 59, 60, 239, 240, 799, 800, 9e9].map(H.levelOf), [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.deepEqual(
    H.PACK.reduce((n, [c, a]) => [n[0] + c, n[1] + c * a], [0, 0]),
    [40, 1_250_000]
  );
  assert.deepEqual([80_000, 30_000, 10_000, 5_000].map(H.lookOf), ['legend', 'epic', 'rare', 'common']);
  assert.deepEqual(
    [String(H.partOf(10n ** 18n * 80_000n) / 10n ** 18n), String(H.netOf(10n ** 18n * 80_000n) / 10n ** 18n)],
    ['400', '79600']
  );
  assert.deepEqual([null, 0, 18, 19, 38, 39, 64, 65, 100, 101, 400].map(H.heatOf), [0, 5, 5, 4, 4, 3, 3, 2, 2, 1, 1]);
});
test('a swap, a bridge, money sent, money received: each of them once, whatever the number of its lines', async () => {
  const w = world();
  const u = w.person();
  await w.s.look();
  w.move(u, 1, 'out', 25);
  await w.s.look();
  assert.deepEqual(kinds(w, u), ['send']);
  w.move(u, 1, 'in', 24.8, { token: 'native', symbol: 'ETH' });
  await w.s.look();
  assert.deepEqual(kinds(w, u), ['swap'], 'the second half of the same transaction');
  assert.equal(w.s.view(u.id).points, 10);
  w.move(u, 2, 'in', 12);
  w.move(u, 3, 'out', 11);
  await w.s.look();
  assert.deepEqual([kinds(w, u), w.s.view(u.id).points, w.s.view(u.id).today.points], [['swap', 'receive', 'send'], 40, 40]);
  w.move(u, 4, 'out', 500);
  await w.s.look();
  assert.equal(w.s.view(u.id).points, 40, 'three a day at most');
  assert.deepEqual(
    w.s.worth(u.id, 10).map((o) => o.hash),
    [hash(1), hash(2), hash(3), hash(4)]
  );
  assert.deepEqual(
    w.s.worth(u.id, 20).map((o) => o.hash),
    [hash(1), hash(4)]
  );
  w.clock.t += DAY;
  assert.deepEqual([w.s.view(u.id).today.n, w.s.worth(u.id, 10).length, w.s.view(u.id).points], [0, 0, 40], 'another day');
  await w.s.look();
  await w.s.look();
  assert.equal(w.s.view(u.id).points, 40, 'read again, counted once');
});
test('a bridge is one operation, not two: what arrives on the other side is recognised', async () => {
  const w = world();
  const u = w.person();
  await w.s.look();
  w.db
    .prepare("INSERT INTO crossings (hash, user_id, kind, from_chain, to_chain, symbol, at) VALUES (?, ?, 'lifi', 8453, 4663, 'USDC', ?)")
    .run(hash(5), u.id, w.clock.t);
  w.move(u, 5, 'out', 40);
  await w.s.look();
  assert.deepEqual(kinds(w, u), ['bridge']);
  w.db.exec('DELETE FROM crossings');
  w.clock.t += 5 * 60_000;
  w.move(u, 6, 'in', 39.7, { chain: 4663 });
  await w.s.look();
  assert.deepEqual(kinds(w, u), ['bridge'], 'it arrived');
  w.move(u, 7, 'in', 39, { chain: 4663 });
  await w.s.look();
  assert.deepEqual(kinds(w, u), ['bridge', 'receive'], 'the next one is something else');
  w.move(u, 5, 'out', 1, { pos: 'fee' });
  await w.s.look();
  assert.deepEqual(kinds(w, u), ['bridge', 'receive'], 'still a bridge once the crossing is over');
});
test("what does not count: one's own wallets, a neighbour, a wrapping, what one takes out oneself, no price, less than a dollar, perps, and what comes from a chest", async () => {
  const w = world();
  const u = w.person();
  const own = w.person({ parent: u.id });
  const mate = w.person();
  const far = w.person();
  w.ip(u, '10.0.0.7');
  w.ip(mate, '::ffff:10.0.0.7');
  w.ip(far, '10.0.0.9');
  w.skip.push('0x7092C7cdcaAfF02512f9269181B000025fc454F2');
  await w.s.look();
  w.move(u, 1, 'out', 50, { who: own.address });
  w.move(own, 1, 'in', 50, { who: u.address });
  w.move(u, 2, 'out', 50, { who: mate.address });
  w.move(mate, 2, 'in', 50, { who: u.address });
  w.move(u, 3, 'out', 50, { token: 'native', who: WETH });
  w.move(u, 4, 'out', 50, { token: 'native', who: null });
  w.move(u, 4, 'in', 50, { token: WETH, who: null });
  w.move(u, 5, 'in', 20);
  w.db.prepare("INSERT INTO transactions (user_id, chain_id, hash, kind, created_at) VALUES (?, 8453, ?, 'claim', 1)").run(u.id, hash(5));
  w.move(u, 6, 'in', null);
  w.move(u, 7, 'in', 0.99);
  w.move(u, 8, 'out', 50, { chain: 42161, who: HYPER.toUpperCase().replace('0X', '0x') });
  w.move(u, 9, 'in', 70, { chain: 4663, who: '0x7092c7cdcaaff02512f9269181b000025fc454f2' });
  w.move(u, 10, 'in', 5000, { known: 0 });
  await w.s.look();
  assert.deepEqual([kinds(w, u), kinds(w, mate), w.s.view(u.id).points], [[], [], 0]);
  w.move(u, 11, 'out', 50, { who: far.address });
  w.move(far, 11, 'in', 50, { who: u.address });
  await w.s.look();
  assert.deepEqual([kinds(w, u), kinds(w, far)], [['send'], ['receive']], 'somebody else, somewhere else');
  assert.equal(w.s.near(u.id, mate.id), true);
  assert.equal(w.s.near(u.id, far.id), false);
});
test('the life of a wallet before it was here does not count, nor a payment that is not confirmed yet', async () => {
  const w = world();
  const u = w.person({ born: T0 - DAY });
  await w.s.look();
  w.move(u, 1, 'out', 900, { at: T0 - 5 * DAY });
  w.move(u, 2, 'in', 30, { ok: 0, pos: 'b-in', at: T0 });
  w.move(u, 3, 'out', 30);
  await w.s.look();
  assert.deepEqual([kinds(w, u), w.s.view(u.id).points], [['send'], 10]);
  w.move(u, 2, 'in', 30, { ok: 1, pos: 'b-in', at: T0 });
  await w.s.look();
  assert.deepEqual(kinds(w, u), ['receive', 'send'], 'its first confirmation, much later');
});
test('a badge goes up, never down; its owner is told once, and not of what was there before', async () => {
  const w = world();
  const u = w.person();
  for (let d = 0; d < 6; d += 1) for (let i = 0; i < 3; i += 1) w.move(u, 100 + d * 3 + i, 'out', 20, { at: T0 - (8 - d) * DAY + i });
  await w.s.look();
  assert.deepEqual([w.s.view(u.id).points, w.s.view(u.id).level, w.ups, w.s.level(u.id)], [240, 2, [], 2]);
  assert.deepEqual(w.s.view(u.id).next, { level: 3, at: 800 });
  for (let d = 0; d < 14; d += 1) {
    w.clock.t += DAY;
    for (let i = 0; i < 3; i += 1) w.move(u, 500 + d * 3 + i, 'in', 20);
    await w.s.look();
  }
  assert.deepEqual([w.s.view(u.id).points, w.ups, w.s.view(u.id).next], [800, [[u.id, 3]], null]);
  w.db.exec("DELETE FROM moves WHERE hash > '0x00'");
  w.move(u, 541, 'in', 0.1);
  await w.s.look();
  assert.equal(w.s.level(u.id), 3, 'never taken back');
});
test('the operation that opens the reward is announced when it is counted; ten thousand lines are read in pieces', async () => {
  const w = world({ step: 100 });
  const u = w.person();
  await w.s.look();
  w.move(u, 1, 'out', 4);
  await w.s.look();
  w.move(u, 1, 'in', 14, { token: 'native' });
  await w.s.look();
  assert.deepEqual(w.ops, [
    [u.id, 'send', 4, 0],
    [u.id, 'swap', 14, 4],
  ]);
  w.db.exec('BEGIN');
  for (let i = 0; i < 3000; i += 1) w.move(u, 1000 + i, 'in', 2, { at: T0 - 20 * DAY + i });
  w.db.exec('COMMIT');
  await w.s.look();
  assert.equal(w.s.view(u.id).points, 50);
  assert.equal(w.s.sums().week.n, 1);
});
