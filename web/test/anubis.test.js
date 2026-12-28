'use strict';
// Bridge to Anubis Chain and network facts: node --test test/anubis.test.js
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const { isAddress } = require('ethers');
const A = require('../public/js/anubislib');
const { mountAnubis, IMPL_SLOT } = require('../lib/anubis');
const S = require('../lib/security');
const Known = require('../lib/known');
const DEX = require('../public/js/dexlib');
const ME = '0x58A57ed9d8d624cBD12e2C467D34787555bB1b25';
const pol = { id: 137, name: 'Polygon', symbol: 'POL' };

test('the transaction pays the same wallet, the exact amount, with a bounded fee', () => {
  const t = A.build({ sym: 'USDT', from: 56, to: 6714, amount: 5n * 10n ** 18n, me: ME, fee: 7n });
  assert.equal(t.to, A.BRIDGE);
  assert.equal(BigInt(t.value), 7n);
  const d = A.ABI.decodeFunctionData('bridgeWithMaxFee', t.data);
  assert.equal(d[0], A.TOKENS.USDT.id);
  assert.equal(d[1], 6714n);
  assert.equal(d[2], A.pad(ME));
  assert.equal(d[3], 5n * 10n ** 18n);
  assert.equal(d[4], 7n);
  assert.equal(A.received('USDT', 56, 6714, 5n * 10n ** 18n), 5_000_000n);
  assert.equal(A.received('USDT', 6714, 56, 5_000_000n), 5n * 10n ** 18n);
  assert.equal(A.received('DAI', 137, 6714, 9n), 9n);
});
test('amounts finer than what the bridge carries, unknown routes and tokens are refused', () => {
  assert.throws(() => A.build({ sym: 'USDT', from: 56, to: 6714, amount: 10n ** 18n + 1n, me: ME, fee: 0 }));
  for (const [f, t] of [
    [1, 137],
    [6714, 6714],
    [8453, 6714],
    [6714, 10],
  ])
    assert.throws(() => A.build({ sym: 'DAI', from: f, to: t, amount: 1n, me: ME, fee: 0 }));
  assert.throws(() => A.build({ sym: 'LGNS', from: 137, to: 6714, amount: 1n, me: ME, fee: 0 }));
  assert.throws(() => A.build({ sym: 'DAI', from: 137, to: 6714, amount: 0n, me: ME, fee: 0 }));
});
test('known facts are well formed and agree with each other', () => {
  for (const k of Object.values(Known)) {
    for (const t of k.tokens) assert.ok(isAddress(t.address));
    for (const [, a] of k.exchanges) assert.ok(isAddress(a));
  }
  assert.equal(DEX.COIN_TOKEN[6714], A.TOKENS.DAI.at[6714][0]);
  for (const t of Object.values(A.TOKENS)) for (const [a] of Object.values(t.at)) assert.ok(isAddress(a));
});

// the four contracts, played by a small fake node
function world(o = {}) {
  const E = (fn, v) => A.ABI.encodeFunctionResult(fn, v);
  const U = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
  return async (c, method, [p, a]) => {
    if (method === 'eth_getStorageAt')
      return '0x' + (o.code && c.id === o.codeOn ? o.code : A.CODE).slice(2).toLowerCase().padStart(64, '0');
    if (method === 'eth_getBalance') return U(o.coin ?? 10n ** 18n);
    assert.equal(method, 'eth_call');
    if (p.to !== A.BRIDGE)
      return U(
        p.data.startsWith('0x70a08231') && p.data.toLowerCase().endsWith(A.BRIDGE.slice(2).toLowerCase())
          ? (o.reserve ?? 10n ** 24n)
          : 10n ** 20n
      );
    const f = A.ABI.parseTransaction({ data: p.data });
    const t = Object.values(A.TOKENS).find((x) => f.args.length && x.id === f.args[0]);
    if (f.name === 'paused') return E('paused', [c.id === o.paused]);
    if (f.name === 'whitelistEnabled') return E('whitelistEnabled', [false]);
    if (f.name === 'getToken')
      return E('getToken', [
        true,
        c.id !== 6714,
        o.token && c.id === 6714 ? o.token : t.at[c.id][0],
        10n ** 24n,
        o.used && c.id === o.usedOn ? 10n ** 24n : 0n,
        BigInt(Math.floor(Date.now() / 1000)),
      ]);
    if (f.name === 'getTokenDecimalsConfig') return E('getTokenDecimalsConfig', [true, t.at[c.id][1], t.shared]);
    if (f.name === 'remoteRouters') return E('remoteRouters', [A.pad(o.router || A.BRIDGE)]);
    if (f.name === 'quoteBridge') return E('quoteBridge', [0n]);
    throw new Error(f.name + a);
  };
}
async function ask(t, o, q = 'from=137&to=6714&token=DAI&amount=1000') {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE risk_acceptances (id INTEGER PRIMARY KEY, user_id INTEGER, kind TEXT, version INTEGER, at INTEGER)');
  const app = express();
  app.use(express.json());
  mountAnubis(app, {
    db,
    chainById: new Map([[137, pol]]),
    needUser: (r, s, n) => {
      r.user = { id: 1, address: ME };
      n();
    },
    fail: (s, c, m) => s.status(c).json({ error: m }),
    limiter: S.limiter,
    log: () => {},
    on: () => o.on !== false,
    env: {},
    call: world(o),
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, () => ok(s));
  });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (b) =>
    (await fetch(base + '/api/anubis/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }))
      .status;
  const r = await fetch(`${base}/api/anubis/state?${q}`);
  return { s: r.status, j: await r.json(), post, db };
}
test('the bridge is stopped as soon as something is not what was reviewed', async (t) => {
  assert.equal(IMPL_SLOT.length, 66);
  assert.deepEqual((await ask(t, {})).j.problems, []);
  assert.match((await ask(t, { code: '0x' + '11'.repeat(20), codeOn: 6714 })).j.problems[0], /code on Anubis Chain was changed/);
  assert.match((await ask(t, { code: '0x' + '11'.repeat(20), codeOn: 137 })).j.problems[0], /code on Polygon was changed/);
  assert.match((await ask(t, { paused: 137 })).j.problems[0], /paused/);
  assert.match((await ask(t, { token: ME })).j.problems[0], /settings/);
  assert.match((await ask(t, { router: ME })).j.problems[0], /settings/);
  assert.match((await ask(t, { reserve: 5n }, 'from=6714&to=137&token=DAI&amount=1000')).j.problems[0], /does not hold enough/);
  assert.equal((await ask(t, { used: true, usedOn: 6714 })).j.waits, true);
  for (const q of [
    'from=1&to=137&token=DAI',
    'from=137&to=6714&token=constructor',
    'from=137&to=6714&token=DAI&amount=-1',
    'from=56&to=6714&token=DAI',
  ])
    assert.equal((await ask(t, {}, q)).s, 400, q);
  assert.equal((await ask(t, { on: false })).s, 404);
});
test('the acceptance is recorded, only for the text shown', async (t) => {
  const x = await ask(t, {});
  assert.equal(await x.post({ accepted: true, version: 1 }), 200);
  assert.equal(await x.post({ accepted: true, version: 0 }), 400);
  assert.equal(await x.post({ version: 1 }), 400);
  const rows = x.db.prepare('SELECT * FROM risk_acceptances').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'anubis-bridge');
});
