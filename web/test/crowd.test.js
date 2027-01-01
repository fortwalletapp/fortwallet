'use strict';
// Many members at the same time: node --test test/crowd.test.js
// On 31 December 2026 each look at a wallet asked the balances of 18,000 tokens again, and a page that waited asked again every two seconds: a few members were enough to stop the site.
process.env.KEYSTORE_MIN_SCRYPT_N = process.env.KEYSTORE_MIN_SCRYPT_N || '1024';
process.env.FW_TEST_KEYSTORES = '1';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
const { Wallet, encryptKeystoreJson } = require('ethers');
const { createApp } = require('../server');
const SOL = require('../shared/solana');
const tok = (n) => `0x${n.toString(16).padStart(40, '0')}`;
const w32 = (v) => BigInt(v).toString(16).padStart(64, '0');
const { asked, reply } = require('./balances-node'); /* the stand-in must not be slower than what it measures */
/** a network that counts what it is asked. has: token -> amount; slow: how long it thinks */
async function net(t, has, slow = 40) {
  const seen = { whole: 0, small: 0, now: 0, most: 0, busy: false, refused: 0 };
  const srv = http.createServer((q, s) => {
    let b = '';
    q.on('data', (d) => {
      b += d;
    });
    q.on('end', () => {
      const j = JSON.parse(b);
      let result = '0x0';
      const q2 = j.method === 'eth_call' ? asked(j.params) : null;
      if (q2 && seen.busy && q2.list.length > 100) {
        seen.refused += 1;
        s.statusCode = 429;
        s.end('Too Many Requests');
        return;
      }
      if (q2) {
        if (q2.list.length > 100) {
          seen.whole += 1;
          seen.now += 1;
          seen.most = Math.max(seen.most, seen.now);
        } else seen.small += 1;
        result = reply(
          q2,
          q2.list.map((a) => has[a] || 0)
        );
      } else if (j.method === 'eth_getLogs') result = [];
      else if (j.method === 'eth_getBlockByNumber') result = { timestamp: '0x1' };
      const big = Boolean(q2) && q2.list.length > 100;
      setTimeout(() => {
        if (big) seen.now -= 1;
        s.setHeader('Content-Type', 'application/json');
        s.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, result }));
      }, slow);
    });
  });
  await new Promise((ok) => {
    srv.listen(0, '127.0.0.1', ok);
  });
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  return { seen, rpc: `http://127.0.0.1:${srv.address().port}` };
}
const LIST = Array.from({ length: 1700 }, (_, i) => ({
  address: tok(1000 + i),
  symbol: `T${i}`,
  name: `Token ${i}`,
  decimals: 18,
  priceUSD: '1',
  verificationStatus: 'verified',
  chainId: 8453,
}));
async function site(t, rpc, lifiGet = async () => ({ tokens: { 8453: LIST } })) {
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    solana: null,
    stocksEnabled: false,
    noTimers: true,
    tradeEnabled: true,
    lifi: { apiKey: '', integrator: 'fortwallet', fee: 0 },
    lifiGet,
    chains: [
      {
        id: 8453,
        key: 'base',
        name: 'Base',
        short: 'BASE',
        symbol: 'ETH',
        priceId: null,
        color: '#999',
        rpc,
        explorer: '',
        tokens: [{ symbol: 'USDC', address: tok(1), decimals: 6 }],
      },
    ],
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  let n = 0;
  const member = async () => {
    n += 1;
    const w = Wallet.createRandom();
    const k = SOL.fromSeed(crypto.randomBytes(64));
    const r = await fetch(`${base}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': `10.1.0.${n}` },
      body: JSON.stringify({
        email: `m${n}@crowd.test`,
        auth: 'aa'.repeat(32),
        address: w.address,
        keystore: await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, 'x', { scrypt: { N: 1024 } }),
        solAddress: k.address,
        solProof: SOL.sign(k.secret, `Fort Wallet Solana key\nAccount: ${w.address}`),
      }),
    });
    assert.equal(r.status, 200, await r.clone().text());
    const cookie = r.headers.get('set-cookie').split(';')[0];
    return {
      raw: async () => (await fetch(`${base}/api/portfolio`, { headers: { Cookie: cookie } })).json(),
      look: async (q = '') => {
        const p = await (await fetch(`${base}/api/portfolio${q}`, { headers: { Cookie: cookie } })).json();
        return Object.fromEntries(p.chains[0].assets.map((a) => [a.symbol, a.balance]));
      },
    };
  };
  return { member };
}
test('a page that asks again before the answer: the same reading serves everybody, and the whole list is read once', async (t) => {
  const { seen, rpc } = await net(t, { [tok(1)]: 5n, [tok(1003)]: 7n, [tok(2500)]: 9n }, 120);
  const s = await site(t, rpc);
  const m = await s.member();
  const all = await Promise.all(Array.from({ length: 12 }, () => m.look()));
  for (const x of all) assert.deepEqual(x, { ETH: '0', USDC: '5', T3: '7', T1500: '9' });
  assert.deepEqual([seen.whole, seen.small], [2, 1], '1,700 tokens in two light questions, and our own token, once');
  await m.look();
  assert.equal(seen.whole + seen.small, 3, 'kept for a minute');
});
test('then only what the wallet holds is read; everything again after five minutes, or when its owner asks', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 16) });
  const has = { [tok(1)]: 5n, [tok(1003)]: 7n };
  const { seen, rpc } = await net(t, has, 1);
  const s = await site(t, rpc);
  const m = await s.member();
  await m.look();
  assert.equal(seen.whole, 2);
  t.mock.timers.tick(61_000);
  has[tok(1003)] = 8n;
  assert.deepEqual(await m.look(), { ETH: '0', USDC: '5', T3: '8' });
  assert.deepEqual([seen.whole, seen.small], [2, 2], 'one small question');
  has[tok(1900)] = 3n;
  t.mock.timers.tick(61_000);
  assert.ok(!('T900' in (await m.look())), 'something sent by a stranger is not seen yet');
  assert.equal(seen.whole, 2);
  assert.equal((await m.look('?fresh=1')).T900, '3', 'Refresh looks at everything');
  assert.equal(seen.whole, 4);
  await m.look('?fresh=1');
  assert.equal(seen.whole, 4, 'not more than once a minute');
  t.mock.timers.tick(61_000);
  assert.equal((await m.look()).T900, '3', 'and it is not forgotten');
  assert.equal(seen.whole, 4);
  t.mock.timers.tick(5 * 60_000);
  await m.look();
  assert.equal(seen.whole, 6);
});
test('thirty members at the same moment: each one is served, and the networks are not all asked at once', async (t) => {
  let lists = 0;
  const { seen, rpc } = await net(t, { [tok(1)]: 5n }, 25);
  const s = await site(t, rpc, async () => {
    lists += 1;
    await new Promise((ok) => {
      setTimeout(ok, 60);
    });
    return { tokens: { 8453: LIST } };
  });
  const l = [];
  for (let i = 0; i < 30; i += 1) l.push(await s.member());
  const got = await Promise.all(l.map((m) => m.look()));
  for (const x of got) assert.equal(x.USDC, '5');
  assert.equal(seen.whole, 60);
  assert.ok(seen.most <= 16, `${seen.most} long questions at the same time`);
  assert.equal(lists, 1, 'the list of the tokens is asked once for everybody');
});
test('the route service does not answer: the tokens of a wallet stay on its page, without a price that is too old', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 16) });
  let up = 1;
  let asks = 0;
  const { rpc } = await net(t, { [tok(1)]: 5n, [tok(1003)]: 7n * 10n ** 18n }, 1);
  const s = await site(t, rpc, async (p) => {
    if (p !== '/tokens') throw new Error('no');
    asks += 1;
    if (!up) throw new Error('Route service error (503)');
    return { tokens: { 8453: up === 2 ? [] : LIST } };
  });
  const m = await s.member();
  const row = async () => (await m.raw()).chains[0].assets.find((a) => a.symbol === 'T3');
  assert.equal((await row()).usd, 1);
  up = 0;
  for (const [min, usd] of [
    [11, 1],
    [12, 1],
    [40, 1],
    [61, null],
    [300, null],
  ]) {
    t.mock.timers.setTime(Date.UTC(2026, 11, 31, 16, min));
    const r = await row();
    assert.ok(r, `after ${min} minutes: still there`);
    assert.equal(r.balance, String(7n * 10n ** 18n));
    assert.equal(r.usd ?? null, usd, `${min}`);
  }
  const before = asks;
  up = 2;
  t.mock.timers.setTime(Date.UTC(2026, 11, 31, 16, 302));
  assert.ok(await row(), 'an empty list is not believed either');
  assert.equal(asks, before + 1);
  up = 1;
  t.mock.timers.setTime(Date.UTC(2026, 11, 31, 16, 304));
  await row();
  t.mock.timers.setTime(Date.UTC(2026, 11, 31, 16, 306));
  assert.equal((await row()).usd, 1, 'and it is asked again every minute');
});
test('a list that is ten minutes old is given at once, while the next one is on its way: nobody waits for it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 16) });
  let price = '1';
  let open;
  let asks = 0;
  const { rpc } = await net(t, { [tok(1003)]: 7n }, 1);
  const s = await site(t, rpc, async () => {
    asks += 1;
    if (asks > 1)
      await new Promise((ok) => {
        open = ok;
      });
    return { tokens: { 8453: LIST.map((x) => ({ ...x, priceUSD: price })) } };
  });
  const m = await s.member();
  const usd = async () => (await m.raw()).chains[0].assets.find((a) => a.symbol === 'T3').usd;
  assert.equal(await usd(), 1);
  price = '2';
  t.mock.timers.tick(11 * 60_000);
  assert.equal(await usd(), 1, 'at once, with the last list');
  assert.equal(asks, 2);
  t.mock.timers.tick(61_000);
  assert.equal(await usd(), 1);
  assert.equal(asks, 2, 'asked once, however long it takes');
  open();
  await new Promise((ok) => {
    setTimeout(ok, 30);
  });
  t.mock.timers.tick(61_000);
  assert.equal(await usd(), 2);
  t.mock.timers.tick(25 * 60_000);
  price = '3';
  setTimeout(() => open(), 60);
  assert.equal(await usd(), 3, 'one that is older than twenty minutes is waited for');
});
test('a first look that is not whole says so, and is done again a few seconds later: no list at that moment, or a network that is busy', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 16) });
  let up = false;
  const { rpc } = await net(t, { [tok(1)]: 5n, [tok(1003)]: 7n }, 1);
  const s = await site(t, rpc, async () => {
    if (!up) throw new Error('Route service error (503)');
    return { tokens: { 8453: LIST } };
  });
  const m = await s.member();
  const p = await m.raw();
  assert.equal(p.updating, true, 'the page goes on asking');
  assert.deepEqual(
    p.chains[0].assets.map((a) => a.symbol),
    ['ETH', 'USDC']
  );
  up = true;
  t.mock.timers.tick(13_000);
  const q = await m.raw();
  assert.ok(!q.chains[0].updating);
  assert.deepEqual(
    q.chains[0].assets.map((a) => a.symbol),
    ['ETH', 'USDC', 'T3']
  );
  /* a network that is busy: the same, then it is left alone for two minutes */ const has = { [tok(1)]: 5n, [tok(1003)]: 7n };
  const b = await net(t, has, 1);
  b.seen.busy = true;
  const s2 = await site(t, b.rpc);
  const n = await s2.member();
  let r = await n.raw();
  assert.equal(r.updating, true);
  assert.deepEqual(
    r.chains[0].assets.map((a) => a.symbol),
    ['ETH', 'USDC']
  );
  t.mock.timers.tick(13_000);
  let was = b.seen.refused;
  r = await n.raw();
  assert.ok(b.seen.refused > was);
  assert.equal(r.updating, true, 'it never gave everything: the page goes on asking');
  was = b.seen.refused;
  t.mock.timers.tick(9000);
  r = await n.raw();
  assert.equal(r.updating, true);
  assert.equal(b.seen.refused, was, 'but it is left alone for a moment');
  t.mock.timers.tick(10_000);
  r = await n.raw();
  assert.ok(b.seen.refused > was, 'then looked at whole again');
  b.seen.busy = false;
  t.mock.timers.tick(31_000);
  assert.deepEqual(await n.look(), { ETH: '0', USDC: '5', T3: '7' });
  assert.ok(!(await n.raw()).updating);
  /* one that never answers whole does not keep the page waiting for ever */ const c = await net(t, has, 1);
  c.seen.busy = true;
  const s3 = await site(t, c.rpc);
  const o = await s3.member();
  let times = 0;
  for (let k = 0; k < 12; k += 1) {
    if ((await o.raw()).updating) times += 1;
    t.mock.timers.tick(125_000);
  }
  assert.equal(times, 5);
});
