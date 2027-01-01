'use strict';
// What the map of the town says about this moment (lib/live.js): what is public already, and nothing else.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { open } = require('../lib/db');
const { mountLive } = require('../lib/live');
const T0 = Date.UTC(2026, 11, 30, 9);
const DAY = 86_400_000;
const A = (n) => `0x${String(n).padStart(40, 'b')}`;
async function town(o = {}) {
  let clock = T0;
  const db = open(':memory:');
  const app = express();
  const fail = (r, s, m) => r.status(s).json({ error: m });
  let n = 0;
  mountLive(app, {
    db,
    fail,
    limiter: (max) => {
      let k = 0;
      return {
        check: () => k < max,
        hit() {
          k += 1;
        },
      };
    },
    place: () => 'x',
    now: () => clock,
    keyOf: (id) => (id === 8453 ? 'base' : String(id)),
    ...o,
    ...(o.crowd
      ? {
          crowd: () => ({
            feed: (b, k) => {
              n += 1;
              return o.crowd.slice(0, k);
            },
          }),
        }
      : {}),
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  return {
    db,
    asked: () => n,
    move: (ms) => {
      clock += ms;
    },
    get: async () => {
      const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/world/live`);
      return { status: r.status, ...(await r.json()) };
    },
    close: () => srv.close(),
  };
}
test('an empty town: nothing happens, and no error, whatever sections are on', async () => {
  const w = await town();
  const v = await w.get();
  assert.equal(v.status, 200);
  assert.deepEqual(v.events, []);
  assert.ok(Object.values(v.counts).every((x) => x === 0));
  assert.equal(v.riders, 0);
  w.close();
});
test('what is public: the purchases of those who show them, the tokens launched, the tokens locked, the newest first; never an address, an amount or an account', async () => {
  const w = await town({
    riders: () => 3,
    crowd: [
      { c: 8453, a: A(1), s: 'ONE', buy: true, at: T0 - 5000, name: 'ann', photo: 'k1', usd: 912.5, uid: 77 },
      { c: 8453, a: A(2), s: 'TWO', buy: false, at: T0 - 22 * DAY, name: 'old', photo: null },
    ],
    launch: () => ({
      newest: () => [
        { chain_id: 8453, token: A(3), symbol: 'NEW', name: 'New one', made: T0 - 60_000, at: T0 - 70_000, creator: A(8), user_id: 5 },
      ],
    }),
    facts: async (c, a) => (a === A(4) ? { symbol: 'LOCKED' } : null),
  });
  w.db.exec(
    'CREATE TABLE locks (n INTEGER PRIMARY KEY, chain_id INTEGER, token TEXT, until_at INTEGER, made INTEGER, at INTEGER, who TEXT, amount TEXT)'
  );
  w.db
    .prepare('INSERT INTO locks VALUES (7, 8453, ?, ?, ?, ?, ?, ?)')
    .run(A(4), Math.floor((T0 + 90 * DAY) / 1000), Math.floor((T0 - 30_000) / 1000), T0, A(9), '123456789');
  w.db.prepare('INSERT INTO locks VALUES (8, 8453, ?, ?, ?, ?, ?, ?)').run(A(5), 1, Math.floor((T0 + 9 * DAY) / 1000), T0, A(9), '1');
  const v = await w.get();
  assert.deepEqual(
    v.events.map((x) => [x.k, x.s]),
    [
      ['trade', 'ONE'],
      ['lock', 'LOCKED'],
      ['launch', 'NEW'],
    ]
  );
  assert.deepEqual([v.events[0].who, v.events[0].photo, v.events[0].buy, v.events[0].to], ['ann', 'k1', true, `/market/base/${A(1)}`]);
  assert.equal(v.events[1].to, '/lock/7');
  assert.equal(v.events[1].until, T0 + 90 * DAY);
  assert.equal(v.events[2].to, `/market/base/${A(3)}`);
  assert.equal(v.counts.lock, 2);
  assert.equal(v.riders, 3);
  const t = JSON.stringify(v);
  assert.ok(!t.includes('912') && !t.includes('123456789') && !t.includes(A(8)) && !t.includes(A(9)) && !/user|uid|"77"/.test(t), t);
  assert.ok(!/vault|backup|pocket|pact/i.test(t), 'nobody learns that somebody protects their money');
  w.close();
});
test('read once for everybody, again after a few seconds; a source that fails or sleeps never stops the others', async () => {
  const w = await town({ crowd: [{ c: 1, a: A(1), s: 'ONE', buy: true, at: T0 - 1000, name: 'ann' }], facts: () => new Promise(() => {}) });
  w.db.exec('CREATE TABLE locks (n INTEGER PRIMARY KEY, chain_id INTEGER, token TEXT, until_at INTEGER, made INTEGER, at INTEGER)');
  w.db.prepare('INSERT INTO locks VALUES (1, 1, ?, ?, ?, ?)').run(A(2), 1_900_000_000, Math.floor((T0 - 9000) / 1000), T0);
  const t = performance.now();
  const v = await w.get();
  assert.ok(performance.now() - t < 4000);
  assert.deepEqual(
    v.events.map((x) => [x.k, x.s]),
    [
      ['trade', 'ONE'],
      ['lock', null],
    ]
  );
  await w.get();
  assert.equal(w.asked(), 1);
  w.move(13_000);
  await w.get();
  assert.equal(w.asked(), 2);
  w.close();
  const b = await town({
    launch: () => {
      throw new Error('down');
    },
  });
  assert.equal((await b.get()).status, 502);
  b.close();
});
test('the direct sales: that one is open, that somebody bought, and nothing more', async () => {
  const w = await town({
    sales: () => ({
      open: () => 2,
      recent: () => ({
        opened: [{ n: 4, chain_id: 8453, token: A(4), made: T0 - 50_000, owner: A(9), user_id: 5 }],
        bought: [{ n: 4, chain_id: 8453, token: A(4), at: T0 - 1000, who: A(8), amount: '123456789', paid: '912' }],
      }),
    }),
    facts: async () => ({ symbol: 'FORT' }),
  });
  const v = await w.get();
  assert.deepEqual(
    v.events.map((x) => [x.k, x.sold, x.s, x.to]),
    [
      ['sale', true, 'FORT', '/sale/4'],
      ['sale', undefined, 'FORT', '/sale/4'],
    ]
  );
  assert.equal(v.counts.sale, 2);
  const t = JSON.stringify(v);
  assert.ok(!t.includes('912') && !t.includes('123456789') && !t.includes(A(8)) && !t.includes(A(9)) && !/user/.test(t), t);
  w.close();
});
