'use strict';
// Trap check, prices, gains and losses, alerts, push, Telegram, Discover, languages: node --test test/features.test.js
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const express = require('express');
const { makeTrap } = require('../lib/trap');
const { makeSpot } = require('../lib/spot');
const { mountPnl } = require('../lib/pnl');
const { mountAlerts } = require('../lib/alerts');
const { makeDiscover } = require('../lib/discover');
const PUSH = require('../lib/webpush');
const I18N = require('../lib/i18n');
const { open } = require('../lib/db');
const S = require('../lib/security');
const Z = `0x${'0'.repeat(40)}`;
const T1 = `0x${'a1'.repeat(20)}`;
const T2 = `0x${'b2'.repeat(20)}`;
const USDC = `0x${'c3'.repeat(20)}`;
const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
const BASE = { id: 8453, name: 'Base', symbol: 'ETH', nativeAlias: null };
function site(over = {}) {
  const db = open(':memory:');
  const add = (n) =>
    Number(
      db
        .prepare('INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1)')
        .run(n, 's', 'h', `0x${n.charCodeAt(0).toString(16).padStart(2, '0').repeat(20)}`, '{}', 1).lastInsertRowid
    );
  const ids = [add('a@x.io'), add('b@x.io')];
  const app = express();
  app.use(express.json());
  const users = ids.map((id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id));
  const needUser = (req, res, next) => {
    req.user = users[Number(req.headers['x-user'] || 0)];
    next();
  };
  const fail = (res, s, m) => res.status(s).json({ error: m });
  return { db, app, users, needUser, fail, ...over };
}
const serve = async (app, fn) => {
  const s = app.listen(0);
  await new Promise((r) => {
    s.once('listening', r);
  });
  const at = `http://127.0.0.1:${s.address().port}`;
  const call = async (m, p, b, user = 0) => {
    const r = await fetch(at + p, {
      method: m,
      headers: { 'Content-Type': 'application/json', 'x-user': String(user) },
      body: b && JSON.stringify(b),
    });
    return { status: r.status, body: await r.json() };
  };
  try {
    await fn(call);
  } finally {
    s.close();
  }
};

const gp = (o) => async () => reply({ code: 1, result: { [T1]: { is_open_source: '1', ...o } } });
const dead = async () => {
  throw new Error('off');
};
test('trap check: what the security database says becomes a level', async () => {
  const lv = async (o, opt = {}) =>
    await makeTrap({ fetchImpl: gp(o), call: dead }).check({ chain: BASE, exchanges: null, token: T1, coinUsd: 3000, ...opt });
  assert.equal((await lv({})).level, 'ok');
  assert.equal((await lv({ is_honeypot: '1' })).level, 'trap');
  assert.equal((await lv({ cannot_sell_all: '1' })).level === 'ok', false);
  assert.ok(['danger', 'trap'].includes((await lv({ sell_tax: '0.6' })).level));
  assert.equal((await lv({ owner_change_balance: '1', owner_address: T2 })).level, 'danger');
  assert.equal((await lv({ transfer_pausable: '1', owner_address: T2 })).level, 'warn');
  assert.equal((await lv({ transfer_pausable: '1', owner_address: Z })).level, 'ok', 'nobody owns it any more');
  assert.equal((await lv({ transfer_pausable: '1', owner_address: Z, hidden_owner: '1' })).level === 'ok', false);
  assert.equal((await lv({ transfer_pausable: '1', owner_address: T2 }, { trusted: true })).level, 'ok');
  assert.equal(
    (await makeTrap({ fetchImpl: dead, call: dead }).check({ chain: BASE, exchanges: null, token: T1, coinUsd: 3000 })).level,
    'unknown',
    'no answer is said, never "fine"'
  );
});
test('trap check in a pool of Uniswap v4: its rules are found, then bought and sold in the simulation', async () => {
  const { AbiCoder } = require('ethers');
  const { poolOf, V4 } = require('../lib/trap');
  const { code4 } = require('../lib/roundtrip.json');
  const co = AbiCoder.defaultAbiCoder();
  const HOOD = { id: 4663, name: 'Robinhood Chain', symbol: 'ETH' };
  const ID = `0x${'4d'.repeat(32)}`;
  const pad = (a) => `0x${a.slice(2).padStart(64, '0')}`;
  const WETH = V4[4663].coins[1];
  const BORN = Date.now() - 3_600_000;
  const pair = (o) => ({
    chainId: 'robinhood',
    labels: ['v4'],
    pairAddress: ID,
    pairCreatedAt: BORN,
    baseToken: { address: T1 },
    quoteToken: { address: Z },
    liquidity: { usd: 6000 },
    txns: { h24: { buys: 90, sells: 60 } },
    ...o,
  });
  assert.deepEqual(
    poolOf(
      [
        pair({ pairAddress: `0x${'aa'.repeat(32)}`, liquidity: { usd: 9 } }),
        pair(),
        pair({ labels: ['v3'], liquidity: { usd: 1e9 } }),
        pair({ quoteToken: { address: T2 }, liquidity: { usd: 1e9 } }),
        pair({ chainId: 'base', liquidity: { usd: 1e9 } }),
      ],
      4663
    ),
    { id: ID, born: BORN, buys: 90, sells: 60 }
  );
  assert.equal(poolOf([pair()], 1), null);
  assert.equal(poolOf(null, 4663), null);
  const run = async ({ stage = 2, coin = Z, at = 0, pairs = [pair()], pool, got = 100n, back = 98n } = {}) => {
    const seen = [];
    const call = async (c, m, [p]) => {
      seen.push(m);
      if (m === 'eth_blockNumber') return '0x8e27933';
      if (m === 'eth_getLogs') {
        assert.equal(Number(p.toBlock) - Number(p.fromBlock) < 10_000_000, true);
        assert.deepEqual(p.topics[1], ID);
        if (seen.filter((x) => x === 'eth_getLogs').length <= at) return [];
        return [
          {
            topics: [p.topics[0], ID, pad(coin === Z ? Z : T1 < coin ? T1 : coin), pad(coin === Z ? T1 : T1 < coin ? coin : T1)],
            data: co.encode(['uint24', 'int24', 'address', 'uint160', 'int24'], [0, 200, T2, 1, 1]),
          },
        ];
      }
      if (m === 'eth_call' && p.data.startsWith(code4)) {
        assert.equal(p.from, V4[4663].manager);
        assert.ok(BigInt(p.value) > 0n);
        const [, key, by] = co.decode(
          ['address', 'tuple(address,address,uint24,int24,address)', 'address'],
          `0x${p.data.slice(code4.length)}`
        );
        assert.equal(by.toLowerCase(), coin);
        assert.equal(Number(key[3]), 200);
        return co.encode(['uint256', 'uint256', 'uint256', 'uint256', 'uint256'], [stage, got, 100n, back, 98n]);
      }
      throw new Error('nothing there');
    };
    const f = async (u) => (u.includes('dexscreener') ? reply({ pairs }) : reply({ code: 1, result: { [T1]: { is_open_source: '1' } } }));
    const v = await makeTrap({ fetchImpl: f, call }).check({
      chain: HOOD,
      exchanges: { dexes: [] },
      token: T1,
      coinUsd: 3000,
      ...(pool !== undefined ? { pool } : {}),
    });
    return { v, seen };
  };
  let r = await run();
  assert.equal(r.v.level, 'ok');
  assert.deepEqual(r.v.notes, [['sim-ok', 'Uniswap v4']]);
  r = await run({ coin: WETH, at: 2 });
  assert.deepEqual(r.v.notes, [['sim-ok', 'Uniswap v4']], 'found further back, against the wrapped coin');
  assert.equal(r.seen.filter((x) => x === 'eth_getLogs').length, 3);
  assert.deepEqual(
    (await run({ got: 60n })).v.notes.map(([k]) => k),
    ['sim-ok', 'buy-tax'],
    'a token that keeps a part of each transfer'
  );
  r = await run({ stage: 1, pairs: [pair({ txns: { h24: { buys: 90, sells: 0 } } })] });
  assert.equal(r.v.level, 'trap');
  assert.deepEqual(r.v.notes, [['sim-stuck']]);
  r = await run({ stage: 1 });
  assert.equal(r.v.level, 'ok');
  assert.deepEqual(r.v.notes, [['no-sim']], 'refused in the same block, but people do sell: we do not know');
  assert.deepEqual((await run({ stage: 0 })).v.notes, [['no-sim']]);
  assert.deepEqual((await run({ at: 9 })).v.notes, [['no-sim']], 'its opening is not found');
  r = await run({ pool: null });
  assert.deepEqual(r.v.notes, [['no-sim']]);
  assert.deepEqual(r.seen, [], 'known to have no such pool: nobody is asked');
});
test('prices: the deepest pool speaks, tiny pools do not, GeckoTerminal completes', async () => {
  const seen = [];
  const f = async (u) => {
    seen.push(u);
    if (u.includes('dexscreener'))
      return reply([
        { baseToken: { address: T1 }, priceUsd: '2', liquidity: { usd: 50000 } },
        { baseToken: { address: T1 }, priceUsd: '900', liquidity: { usd: 2000 } },
        { baseToken: { address: T2 }, priceUsd: '777', liquidity: { usd: 3 } },
      ]);
    return reply({ data: { attributes: { token_prices: { [T2]: '0.5' } } } });
  };
  const s = makeSpot({ dsChain: { 8453: 'base' }, coinPrice: async () => 3000, chainById: () => BASE, fetchImpl: f });
  const p = await s.prices(8453, [T1.toUpperCase().replace('0X', '0x'), T2, Z]);
  assert.deepEqual([p.get(T1), p.get(T2), p.get(Z)], [2, 0.5, 3000]);
  const n = seen.length;
  await s.prices(8453, [T1, T2]);
  assert.equal(seen.length, n, 'kept for a while');
  assert.equal(
    (await makeSpot({ dsChain: {}, coinPrice: async () => null, chainById: () => BASE, fetchImpl: dead }).prices(8453, [T1, Z])).size,
    0
  );
});
test('gains and losses: average cost, sales, tokens sent away, failed trades, other people', async () => {
  const x = site();
  const px = new Map([[T1, 3]]);
  let held = new Map();
  const receipts = {};
  let at = 1000;
  const topic = require('ethers').id('Transfer(address,address,uint256)');
  const pad = (a) => `0x${a.slice(2).padStart(64, '0')}`;
  const P = mountPnl(x.app, {
    ...x,
    chainFor: () => BASE,
    spot: { prices: async () => px, isCoin: (i, t) => t === Z, norm: (i, t) => t.toLowerCase() },
    balances: async () => held,
    validToken: (i, t) => S.validAddress(t),
    now: () => (at += 1),
    call: async (c, m, [h]) => receipts[h] ?? null,
  });
  const side = (token, symbol, decimals, n, usd) => ({
    chainId: 8453,
    token,
    symbol,
    decimals,
    amount: String(BigInt(Math.round(n * 1e6)) * 10n ** BigInt(decimals - 6)),
    usd,
  });
  const buy = (h, n, usd) => P.record(x.users[0], h, { from: side(USDC, 'USDC', 6, usd, usd), to: side(T1, 'GOLD', 18, n, usd * 0.99) });
  const sell = (h, n, usd) =>
    P.record(x.users[0], h, { from: side(T1, 'GOLD', 18, n, usd * 1.01), to: side(Z, 'ETH', 18, usd / 3000, usd) });
  buy('0x1', 100, 100);
  buy('0x2', 100, 200);
  let r = await P.report(x.users[0]);
  assert.equal(r.rows.length, 1, 'dollar tokens and coins are not followed');
  assert.equal(r.rows[0].avg, 1.5);
  assert.equal(r.rows[0].open, 300);
  assert.equal(r.rows[0].openPct, 1);
  sell('0x3', 100, 250);
  r = await P.report(x.users[0]);
  assert.equal(r.rows[0].qty, 100);
  assert.equal(Math.round(r.realized), 100);
  assert.equal(r.rows[0].cost, 150);
  assert.equal(r.open, 150);
  held = new Map([[`8453|${T1}`, String(50n * 10n ** 18n)]]);
  assert.equal((await P.report(x.users[0])).open, 75, 'half was sent elsewhere');
  held = new Map();
  buy('0x4', 1000, 1);
  receipts['0x4'] = { status: '0x0', logs: [] };
  assert.equal((await P.report(x.users[0])).rows[0].qty, 100, 'a failed trade is forgotten');
  buy('0x5', 100, 100);
  receipts['0x5'] = {
    status: '0x1',
    logs: [{ address: T1, topics: [topic, pad(T2), pad(x.users[0].address)], data: `0x${(90n * 10n ** 18n).toString(16)}` }],
  };
  assert.equal((await P.report(x.users[0])).rows[0].qty, 190, 'what was really received');
  sell('0x6', 1000, 999);
  r = await P.report(x.users[0]);
  assert.equal(r.rows[0].qty, 0, 'more than bought here: the rest has no known price');
  assert.ok(r.realized < 600);
  assert.equal((await P.report(x.users[1])).rows.length, 0);
  const n = x.db.prepare('SELECT COUNT(*) n FROM trades').get().n;
  for (const bad of [
    null,
    {},
    { from: side(T1, 'A', 18, 1, 1) },
    { from: side('nope', 'A', 18, 1, 1), to: side(T1, 'A', 18, 1, 1) },
    { from: { ...side(T1, 'A', 18, 1, 1), amount: '-5' }, to: side(T2, 'A', 18, 1, 1) },
  ])
    P.record(x.users[0], '0x9', bad);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM trades').get().n, n);
  await serve(x.app, async (call) => {
    const j = await call('GET', '/api/pnl');
    assert.equal(j.status, 200);
    assert.equal(j.body.rows[0].symbol, 'GOLD');
  });
});
function alertSite(over = {}) {
  const x = site();
  const px = new Map([[T1, 10]]);
  const sent = [];
  const clock = { t: 1_000_000 };
  const st = { bridge: null, push: 201, tg: () => ({}) };
  const A = mountAlerts(x.app, {
    ...x,
    spot: { prices: async () => px, norm: (i, t) => t.toLowerCase() },
    canUse: (u, id) => id === 8453,
    validToken: (i, t) => S.validAddress(t),
    chainName: (i) => (i === 8453 ? 'Base' : 'Arbitrum'),
    langOf: () => 'en',
    bridgeStatus: async () => st.bridge,
    arrival: async () => st.bridge,
    limiter: S.limiter,
    noTimers: true,
    now: () => clock.t,
    telegramToken: 'T',
    fetchImpl: async (u, o) => {
      sent.push([u, o]);
      return u.includes('telegram') ? reply({ ok: true, result: st.tg() }) : reply({}, st.push);
    },
    ...over,
  });
  return { ...x, A, px, sent, clock, st };
}
test('price alerts: created from the real price, fire once, only for their owner', async () => {
  const x = alertSite();
  await serve(x.app, async (call) => {
    const mk = (b, u) => call('POST', '/api/alerts', { chainId: 8453, token: T1, symbol: 'GOLD', ...b }, u);
    assert.equal((await mk({ pct: 20 })).body.target, 12);
    assert.equal((await mk({ pct: -50 })).body.target, 5);
    assert.equal((await mk({ target: 11 }, 1)).status, 200);
    for (const b of [
      { pct: 0 },
      { pct: -100 },
      { target: -1 },
      { target: 'x' },
      {},
      { target: 10 },
      { pct: 5, chainId: 1 },
      { pct: 5, token: 'x' },
    ])
      assert.equal((await mk(b)).status, 400, JSON.stringify(b));
    assert.equal((await mk({ pct: 5, token: T2 })).status, 400, 'no price, no alert');
    await x.A.round();
    assert.equal((await call('GET', '/api/notices')).body.unread, 0);
    x.px.set(T1, 12.5);
    await x.A.round();
    await x.A.round();
    let n = (await call('GET', '/api/notices')).body;
    assert.equal(n.unread, 1, 'once');
    assert.equal(n.notices[0].text, 'GOLD went up to $12.5. Your alert was set at $12.');
    assert.match(n.notices[0].link, /^\/app\/buy\?chain=8453&ca=0x/);
    assert.equal((await call('GET', '/api/notices', null, 1)).body.unread, 1);
    await call('POST', '/api/notices/read', {});
    assert.equal((await call('GET', '/api/notices?count=1')).body.unread, 0);
    const l = (await call('GET', '/api/alerts')).body.alerts;
    assert.equal(l.filter((a) => a.active).length, 1);
    const fired = l.find((a) => !a.active);
    await call('POST', '/api/alerts/again', { id: fired.id }, 1);
    await call('POST', '/api/alerts/delete', { id: fired.id }, 1);
    assert.equal((await call('GET', '/api/alerts')).body.alerts.find((a) => a.id === fired.id).active, false, "not somebody else's");
    await call('POST', '/api/alerts/again', { id: fired.id });
    await x.A.round();
    assert.equal((await call('GET', '/api/notices?count=1')).body.unread, 1);
    await call('POST', '/api/alerts/delete', { id: fired.id });
    assert.equal((await call('GET', '/api/alerts')).body.alerts.length, 1);
  });
});
test('small prices are written exactly', () => {
  const { textOf } = require('../lib/alerts');
  for (const [n, w] of [
    [0.01493, '0.01493'],
    [0.4643, '0.4643'],
    [0.3918, '0.3918'],
    [0.0000000123456, '0.00000001235'],
    [0.1, '0.1'],
    [1845.9, '1,845.9'],
  ])
    assert.ok(textOf('en', 'above', { symbol: 'A', price: n, target: 1 }).includes(`$${w}.`), String(n));
});
test('bridges: a message on arrival, one only, and none for ever', async () => {
  const x = alertSite();
  const go = (h) => x.A.follow(x.users[0], { hash: h, kind: 'lifi', from: 8453, to: 42161, symbol: 'ETH' });
  const texts = async (call) => (await call('GET', '/api/notices')).body.notices.map((n) => n.text);
  await serve(x.app, async (call) => {
    go('0x1');
    await x.A.round();
    assert.deepEqual(await texts(call), []);
    x.clock.t += 60_000;
    x.st.bridge = 'arrived';
    await x.A.round();
    x.clock.t += 60_000;
    await x.A.round();
    assert.deepEqual(await texts(call), ['Your bridge has arrived: ETH is on Arbitrum.']);
    x.st.bridge = 'refunded';
    go('0x2');
    x.clock.t += 1000;
    await x.A.round();
    assert.match((await texts(call))[0], /sent back to your wallet on Base/);
    x.st.bridge = null;
    go('0x3');
    x.clock.t += 4 * 86_400_000;
    await x.A.round();
    assert.equal(x.db.prepare('SELECT COUNT(*) n FROM crossings').get().n, 0);
  });
});
test('push: real push services only, signed, no text inside, dead browsers forgotten', async () => {
  for (const u of [
    'http://fcm.googleapis.com/x',
    'https://evil.com/fcm.googleapis.com',
    'https://fcm.googleapis.com.evil.com/x',
    'https://127.0.0.1/',
    'https://u@fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/x',
    '',
  ])
    assert.equal(PUSH.allowed(u), false, u);
  for (const u of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/x',
    'https://wns2-par02p.notify.windows.com/w/?token=x',
    'https://web.push.apple.com/x',
  ])
    assert.equal(PUSH.allowed(u), true, u);
  const x = alertSite();
  const ep = 'https://fcm.googleapis.com/fcm/send/abc';
  await serve(x.app, async (call) => {
    assert.equal((await call('POST', '/api/push', { endpoint: 'https://evil.com/' })).status, 400);
    assert.equal((await call('POST', '/api/push', { endpoint: ep })).status, 200);
    await call('POST', '/api/alerts/test', {});
    const [u, o] = x.sent.at(-1);
    assert.equal(u, ep);
    assert.equal(o.body, undefined);
    const k = PUSH.keys(x.db);
    const jwt = /t=([^,]+), k=(.+)/.exec(o.headers.Authorization);
    assert.equal(jwt[2], k.pub);
    const [h, p, s] = jwt[1].split('.');
    assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://fcm.googleapis.com');
    const { d, ...pub } = k.jwk;
    assert.ok(d);
    assert.ok(
      crypto.verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: crypto.createPublicKey({ key: pub, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
        Buffer.from(s, 'base64url')
      )
    );
    x.st.push = 410;
    await call('POST', '/api/alerts/test', {});
    assert.equal(x.db.prepare('SELECT COUNT(*) n FROM push_subs').get().n, 0);
    assert.equal(JSON.stringify((await call('GET', '/api/alerts')).body).includes(k.jwk.d), false, 'the key never leaves');
  });
});
test('Telegram: linked by a one-time code only, /stop ends it, off without a bot', async () => {
  const x = alertSite();
  await serve(x.app, async (call) => {
    assert.equal((await call('POST', '/api/telegram/link', {})).status, 400);
    x.A.setBot('fort_bot');
    const { url } = (await call('POST', '/api/telegram/link', {})).body;
    const code = /^https:\/\/t\.me\/fort_bot\?start=(.+)$/.exec(url)[1];
    const msg = (text, id, type = 'private') => x.A.telegram([{ update_id: 1, message: { text, chat: { id, type } } }]);
    await msg('/start AAAAAAAAAAAAAAAAAAAAAAAA', 9);
    await msg(`/start ${code}`, 9, 'group');
    assert.equal((await call('GET', '/api/alerts')).body.telegram.linked, false);
    await msg(`/start ${code}`, 7);
    assert.equal((await call('GET', '/api/alerts')).body.telegram.linked, true);
    await msg(`/start ${code}`, 8);
    assert.equal(x.db.prepare('SELECT chat_id FROM telegram_links').get().chat_id, '7', 'a code works once');
    await call('POST', '/api/alerts/test', {});
    const b = JSON.parse(x.sent.at(-1)[1].body);
    assert.equal(b.chat_id, '7');
    assert.match(b.text, /It works/);
    await msg('/stop', 7);
    assert.equal((await call('GET', '/api/alerts')).body.telegram.linked, false);
  });
  const y = alertSite({ telegramToken: '' });
  await serve(y.app, async (call) => {
    assert.equal((await call('GET', '/api/alerts')).body.telegram.on, false);
  });
});
test('Discover: real activity only, traps left out and counted, asked once every 5 minutes', async () => {
  let asked = 0;
  const tok = (a, symbol) => ({ id: `base_${a}`, type: 'token', attributes: { address: a, symbol, name: `${symbol} <b>` } });
  const pool = (a, liq, vol) => ({
    attributes: {
      reserve_in_usd: String(liq),
      base_token_price_usd: '1.5',
      volume_usd: { h24: String(vol) },
      price_change_percentage: { h24: '12' },
    },
    relationships: { base_token: { data: { id: `base_${a}` } } },
  });
  const T3 = `0x${'d4'.repeat(20)}`;
  const T4 = `0x${'e5'.repeat(20)}`;
  const f = async () => {
    asked += 1;
    return reply({
      data: [pool(T1, 1e6, 1e6), pool(T1, 1e6, 1e6), pool(T2, 1e6, 1e6), pool(T3, 10, 1e6), pool(USDC, 1e9, 1e9), pool(T4, 1e6, 1e6)],
      included: [tok(T1, 'GOOD'), tok(T2, 'BAD'), tok(T3, 'TINY'), tok(USDC, 'USDC'), tok(T4, 'RISKY')],
    });
  };
  const clock = { t: 1e9 };
  const D = makeDiscover({
    chainById: () => BASE,
    trap: { check: async ({ token }) => ({ level: token === T2 ? 'trap' : token === T4 ? 'danger' : 'ok', notes: [] }) },
    fetchImpl: f,
    now: () => clock.t,
    gap: 0,
  });
  const r = await D.read(8453);
  assert.deepEqual(
    r.list.map((t) => t.symbol),
    ['GOOD']
  );
  assert.equal(r.traps, 2);
  assert.equal(r.list[0].name.includes('<'), false);
  await D.read(8453);
  assert.equal(asked, 1);
  clock.t += 6 * 60_000;
  await D.read(8453);
  assert.equal(asked, 2);
  assert.equal((await D.read(999999)).covered, false);
});
test("languages: the country decides, the visitor's choice wins, English otherwise", () => {
  const is = (ip, l) => assert.equal(I18N.langOfIp(ip), l, ip);
  for (const ip of ['114.114.114.114', '::ffff:223.5.5.5', '2400:3200::1']) is(ip, 'zh');
  for (const ip of ['80.58.61.250', '200.52.196.1', '200.45.191.35', '2a02:9000::1']) is(ip, 'es');
  for (const ip of ['151.99.125.1', '2001:b00::1']) is(ip, 'it');
  for (const ip of [
    '8.8.8.8',
    '212.27.40.240',
    '91.198.174.192',
    '127.0.0.1',
    '::1',
    '10.0.0.4',
    '202.45.84.58',
    '168.95.1.1',
    '2001:4860:4860::8888',
    'nonsense',
    '',
    undefined,
  ])
    is(ip, 'en'); // USA, France, Netherlands, local, Hong Kong, Taiwan
  assert.equal(I18N.langOf({ headers: { cookie: 'a=1; fw_lang=it' }, ip: '114.114.114.114' }), 'it');
  assert.equal(I18N.langOf({ headers: { cookie: 'fw_lang=xx' }, ip: '114.114.114.114' }), 'zh');
  assert.equal(I18N.langOf({ headers: {}, ip: '8.8.8.8' }), 'en');
});
test('translations: no lost mark, no lost value, pages keep their structure, English untouched', () => {
  const V = require('../views/pages');
  const marks = (s) => (s.match(/<\/?\d+\/?>/g) || []).sort().join();
  const vals = (s) => new Set(s.match(/\{\w+\}/g) || []);
  for (const c of ['zh', 'es', 'it']) {
    const d = I18N.DICT[c];
    assert.ok(Object.keys(d).length > 1500, c);
    for (const [k, v] of Object.entries(d)) {
      assert.equal(marks(v), marks(k), `${c}: ${k}`);
      for (const x of vals(v)) assert.ok(vals(k).has(x), `${c}: ${k}`);
      assert.ok(!/<(?!\/?\d+\/?>)/.test(v), `${c}: no html in ${k}`);
    }
    for (const p of V.PAGES) {
      const en = V.render(p, { user: { id: 1 }, lang: c });
      const out = I18N.page(en, c);
      const bones = (h) => (h.match(/<\/?[a-z][a-z0-9]*|id="[^"]*"/gi) || []).sort().join();
      assert.equal(bones(out), bones(en), `${c} ${p}`);
    }
    assert.match(I18N.page(V.render('home', { lang: c }), c), { zh: /59 个网络/, es: /59 redes/, it: /59 reti/ }[c]);
  }
  const h = V.render('home', { lang: 'en' });
  assert.equal(I18N.page(h, 'en'), h);
  assert.ok(!h.includes('/lang/'));
  assert.deepEqual([...new Set([...h.matchAll(/<option value="(\w\w)"/g)].map((m) => m[1]))], ['en', 'zh', 'es', 'it']);
});
test('the group on Telegram and the code, on the home page: nothing until they exist, then their own marks', () => {
  const V = require('../views/pages');
  const old = [process.env.TELEGRAM_GROUP, process.env.SOURCE_URL];
  const home = (g, s = '') => {
    process.env.TELEGRAM_GROUP = g;
    process.env.SOURCE_URL = s;
    return V.render('home', {});
  };
  try {
    for (const no of ['', '-1001234567890', '@ab', 'fortpeople', '@fort"><script>', 'https://t.me/fortpeople']) {
      const h = home(no);
      assert.ok(!/href="https:\/\/t\.me/.test(h), no);
      assert.ok(!h.includes('class="hero-open"'), no);
    }
    const h = home('@fortpeople', 'https://github.com/a/b');
    assert.equal((h.match(/href="https:\/\/t\.me\/fortpeople"/g) || []).length, 2);
    const row = h.slice(h.indexOf('class="hero-open"'));
    assert.ok(row.indexOf('/img/links/github.svg') > 0 && row.indexOf('/img/links/github.svg') < row.indexOf('/img/links/telegram.svg'));
  } finally {
    ['TELEGRAM_GROUP', 'SOURCE_URL'].forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    });
  }
});
test('the link to the public code: nothing by default, a GitHub repository and nothing else, in the four languages', () => {
  const V = require('../views/pages');
  const old = process.env.SOURCE_URL;
  const links = (url) => {
    process.env.SOURCE_URL = url;
    return ['home', 'security', 'faq'].map((p) => (V.render(p, {}).match(/href="https:\/\/github\.com\/[^"]*"/g) || []).join(' '));
  };
  try {
    for (const no of [
      '',
      'https://github.com/only-a-name',
      'http://github.com/a/b',
      'https://github.com.evil.example/a/b',
      'https://github.com/a/b" onclick="x',
      'javascript:alert(1)//https://github.com/a/b',
    ])
      assert.deepEqual(links(no), ['', '', ''], no);
    const at = 'href="https://github.com/some-name/fort.wallet"';
    assert.deepEqual(links(' https://github.com/some-name/fort.wallet/ '), [
      `${at} ${at} ${at}`,
      `${at} ${at} ${at}`,
      `${at} ${at}`,
    ]); /* the line and the mark at the bottom of each page, the button of the home page, the words of Security */
    for (const [c, word] of [
      ['zh', '源代码'],
      ['es', 'Código fuente'],
      ['it', 'Codice sorgente'],
    ])
      for (const p of ['security', 'faq']) {
        const h = I18N.page(V.render(p, { lang: c }), c);
        assert.ok(h.includes(`>${word}</a>`), `${c} ${p}`);
        assert.ok(!/Our code is public|Can I read the code/.test(h), `${c} ${p}: translated`);
      }
  } finally {
    if (old === undefined) delete process.env.SOURCE_URL;
    else process.env.SOURCE_URL = old;
  }
});
