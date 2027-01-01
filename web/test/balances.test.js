'use strict';
// The light question about the balances of a whole list (lib/balances.js), answered by a real node: ANVIL_URL=http://127.0.0.1:8545 node --test test/balances.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../lib/holdings');
const L = require('../lib/balances');
const { asked, reply } = require('./balances-node');
const URL_ = process.env.ANVIL_URL || 'http://127.0.0.1:8545';
const OWNER = '0x00000000000000000000000000000000deadBEEF';
const rpc = async (method, params = []) => {
  const j = await (
    await fetch(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  ).json();
  if (j.error) throw Object.assign(new Error(j.error.message), { rpc: j.error, status: 200 });
  return j.result;
};
const tok = (n) => `0x${(0x7070000 + n).toString(16).padStart(40, '0')}`;
const byte = (n) => n.toString(16).padStart(2, '0');
/** contracts of a few bytes that behave like tokens, good ones and bad ones */
const GIVES = (n) => `0x60${byte(n)}60005260206000f3`;
const HUGE = `0x7f${'ff'.repeat(32)}60005260206000f3`;
const WHO = '0x60043560005260206000f3';
const WHAT = '0x60003560e01c60005260206000f3';
const LENGTH = '0x3660005260206000f3';
const CALLER = '0x3360005260206000f3';
const REVERTS = '0x60006000fd';
const LOOPS = '0x5b600056';
const SHORT = '0x6001600052601f6000f3';
const LONG = '0x600760005260406000f3';
const WRITES = '0x600160005560016000526020' + '6000f3';
const SILENT = '0x00';
const FAILS = '0x600760005260206000fd';
const DIES = '0x33ff';
const CODES = new Map([
  [0, GIVES(1)],
  [3, GIVES(0)],
  [4, REVERTS],
  [5, LOOPS],
  [6, SHORT],
  [7, LONG],
  [8, WRITES],
  [9, SILENT],
  [10, HUGE],
  [11, WHO],
  [12, WHAT],
  [13, LENGTH],
  [14, FAILS],
  [15, DIES],
  [1499, GIVES(41)],
  [1500, GIVES(42)],
  [1501, REVERTS],
  [2999, GIVES(43)],
  [3199, GIVES(44)],
]);
const WANT = { 0: 1n, 7: 7n, 10: 2n ** 256n - 1n, 11: BigInt(OWNER), 12: 0x70a08231n, 13: 36n, 1499: 41n, 1500: 42n, 2999: 43n, 3199: 44n };
const list = Array.from({ length: 3200 }, (_, i) => ({
  address: tok(i),
  symbol: `T${i}`,
  name: '',
  decimals: 18,
  priceUSD: 1,
  verificationStatus: 'verified',
}));

test.before(async () => {
  for (const [n, code] of CODES) await rpc('anvil_setCode', [tok(n), code]);
  await rpc('anvil_setCode', [H.MULTICALL3, fs.readFileSync(path.join(__dirname, 'multicall3.txt'), 'utf8').trim()]);
});
test.after(async () => {
  for (const a of [H.MULTICALL3, ...[...CODES.keys()].map(tok)]) await rpc('anvil_setCode', [a, '0x']);
}); // the other tests of this network find it as it was

test('a real node reads the balances of a list: only what is not zero comes back, each one at its place, and a bad token spoils nothing', async () => {
  const row = L.rows(list)[0];
  const raw = await rpc('eth_call', [{ data: L.ask(OWNER, row) }, 'latest']);
  const got = new Map(L.read(raw, row.list.length));
  assert.equal(row.list.length, 1500);
  for (const [n, v] of Object.entries(WANT)) if (n < 1500) assert.equal(got.get(Number(n)), v, `T${n}`);
  for (const n of [3, 4, 5, 6, 8, 9, 14, 15, 100]) assert.equal(got.has(n), false, `T${n}: zero, or it did not answer`);
  assert.equal(got.size, Object.keys(WANT).filter((n) => n < 1500).length);
});

test('both ways of asking say the same thing, and the light one asks far less', async () => {
  const seen = { n: 0, sent: 0, got: 0, bare: 0 };
  const call = async (c, m, p) => {
    const r = await rpc(m, p);
    if (m === 'eth_call') {
      seen.n += 1;
      seen.sent += p[0].data.length;
      seen.got += r.length;
      if (!p[0].to) seen.bare += 1;
    }
    return r;
  };
  // with Multicall3, a token that never stops eats all the gas of a question, and the 399 others are lost with it; and one that writes something while it is asked is believed. Without these two, both ways must agree
  await rpc('anvil_setCode', [tok(5), REVERTS]);
  await rpc('anvil_setCode', [tok(8), REVERTS]);
  const chain = { id: 8453, symbol: 'ETH', rpc: 'light', tokens: [{ symbol: 'USDC', address: tok(1499), decimals: 6 }] };
  const light = await H.evm(chain, OWNER, { call, list });
  assert.deepEqual([seen.n, seen.bare], [4, 3], 'one question for our own token, three for 3,200 others');
  const few = { ...seen };
  const heavy = await H.evm({ ...chain, rpc: 'heavy' }, OWNER, {
    list,
    call: async (c, m, p) => {
      if (m === 'eth_call' && !p[0].to) throw Object.assign(new Error('missing field to'), { rpc: { code: -32602 }, status: 200 });
      return call(c, m, p);
    },
  });
  const flat = (r) => Object.fromEntries(r.assets.map((a) => [a.symbol, a.balance]));
  assert.deepEqual(flat(light), flat(heavy));
  assert.deepEqual(flat(light), {
    ETH: '0',
    USDC: '41',
    ...Object.fromEntries(
      Object.entries(WANT)
        .filter(([n]) => n !== '1499')
        .map(([n, v]) => [`T${n}`, String(v)])
    ),
  });
  assert.equal(light.partial, false);
  assert.equal(heavy.partial, false);
  assert.ok(few.sent * 10 < seen.sent && few.got * 5 < seen.got, JSON.stringify([few, seen]));
  for (const n of [5, 8]) await rpc('anvil_setCode', [tok(n), CODES.get(n)]);
  assert.deepEqual(
    flat(await H.evm({ ...chain, rpc: 'light2' }, OWNER, { call, list })),
    flat(light),
    'asked lightly, the one that never stops changes nothing'
  );
});

test('a node that has little gas says nothing rather than half of it', async () => {
  const row = L.rows(list)[0];
  const small = { list: row.list.slice(0, 400), text: row.text.slice(0, 16_000) };
  await assert.rejects(rpc('eth_call', [{ data: L.ask(OWNER, small), gas: '0x1e8480' }, 'latest']));
  assert.equal(L.read(await rpc('eth_call', [{ data: L.ask(OWNER, small), gas: '0x1312d00' }, 'latest']), 400).length, 6);
});

test('the stand-in of the other tests answers like the real node', async () => {
  const row = L.rows(list)[1];
  const params = [{ data: L.ask(OWNER, row) }, 'latest'];
  const raw = await rpc('eth_call', params);
  const q = asked(params);
  assert.equal(q.owner, OWNER.toLowerCase());
  assert.deepEqual(
    q.list,
    row.list.map((t) => t.address)
  );
  const got = new Map(L.read(raw, row.list.length));
  assert.equal(
    reply(
      q,
      q.list.map((_, i) => (got.has(i) ? got.get(i) : 0n))
    ),
    raw
  );
});
