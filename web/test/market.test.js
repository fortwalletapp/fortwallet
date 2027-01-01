'use strict';
// The trading pages (lib/market): their sources, the exchanges read on the blockchain, the people who show their trades, what each address answers: node --test test/market.test.js
const test = require('node:test');
const assert = require('node:assert');
const { makeFeeds } = require('../lib/market/feeds');
const { makeChain, readSwap, toCandles } = require('../lib/market/chain');
const { makeCoins } = require('../lib/market/coins');
const { makeMock, makeNode, MOON, DOLL, FOUR, SOLT, POOL, USDG, ETH, A } = require('./mock-market');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const near = (a, b, why = '', e = 1e-6) => assert.ok(Math.abs(a / b - 1) < e, `${why} ${a} instead of ${b}`);
const byId = (id) =>
  [1, 10, 56, 137, 501, 8453, 42161, 4663].includes(Number(id))
    ? { id: Number(id), key: { 4663: 'robinhood', 501: 'solana', 8453: 'base' }[id] || `n${id}`, name: `Net ${id}`, symbol: 'ETH' }
    : null;
const feedsOf = (m, o = {}) => makeFeeds({ chainById: byId, fetchImpl: m.fetch, gap: 1, ...o });

test('lists: without a key, the public sources; advertising, copies of dollars and tiny markets stay out', async () => {
  const m = makeMock();
  const hints = [];
  const f = feedsOf(m, { hint: (...x) => hints.push(x) });
  const l = await f.list(4663, 'hot');
  assert.deepEqual(l.map((x) => x.s).sort(), ['DOLL', 'FOUR', 'MOON'], 'no advertising, no USDC, nothing under 5000 dollars of liquidity');
  const moon = l.find((x) => x.s === 'MOON');
  assert.deepEqual(
    [moon.usd, moon.ch, moon.ch1, moon.ch6, moon.ch5, moon.cap, moon.liq, moon.buys],
    [0.0002, 12, 2.5, -4, 1, 200_000, 30_000, 120]
  );
  assert.ok(
    hints.some((h) => h[1] === MOON && h[2].startsWith('https://cdn.dexscreener.com')),
    'its picture is told to lib/logos.js'
  );
  assert.ok(!m.asked.some((x) => x.startsWith('/v1/market')));
  const all = await f.list(0, 'vol');
  assert.deepEqual(
    all.slice(0, 2).map((x) => x.s),
    ['BASED', 'WIFF'],
    'all networks, the most traded first'
  );
  assert.deepEqual(await f.list(4663, 'nothing'), []);
  assert.deepEqual(await f.list(99, 'hot'), []);
  const n = m.asked.length;
  await Promise.all(Array.from({ length: 30 }, () => f.list(4663, 'hot')));
  assert.equal(m.asked.length, n, 'one answer for everybody');
});
test('lists: a source that says "too fast" is asked again once; one that is silent leaves the last answer', async () => {
  const c = { t: Date.now() };
  const m = makeMock({ now: () => c.t });
  const f = feedsOf(m, { now: () => c.t });
  m.busy = 1;
  assert.equal((await f.list(8453, 'hot')).length, 2);
  m.down.gecko = true;
  m.down.dex = true;
  c.t += 10 * MIN;
  assert.equal((await f.list(8453, 'hot')).length, 2, 'an old answer is better than none');
  c.t += 2 * HOUR;
  await assert.rejects(f.list(8453, 'hot'));
  assert.equal(f.sources().gecko.ok, false);
});
test('lists: the last one is given at once, and read again behind it; after half an hour, one waits for the new one', async () => {
  const c = { t: Date.now() };
  const m = makeMock({ now: () => c.t });
  const f = feedsOf(m, { now: () => c.t });
  const a = await f.list(8453, 'hot');
  assert.equal(a.length, 2);
  assert.equal(f.soon(8453, 'hot'), false);
  const n = m.asked.length;
  c.t += 10 * MIN;
  const b = await f.list(8453, 'hot');
  assert.equal(b, a, 'the same list, without waiting');
  assert.equal(f.soon(8453, 'hot'), true, 'a new one is on its way');
  assert.equal(f.soon(0, 'hot'), true);
  assert.equal(await f.list(8453, 'hot'), a);
  for (let k = 0; k < 400 && f.soon(8453, 'hot'); k += 1)
    await new Promise((r) => {
      setTimeout(r, 5);
    });
  assert.equal(f.soon(8453, 'hot'), false);
  assert.ok(m.asked.length > n);
  const d = await f.list(8453, 'hot');
  assert.notEqual(d, a);
  assert.equal(d.length, 2);
  c.t += 40 * MIN;
  const e = await f.list(8453, 'hot');
  assert.notEqual(e, d, 'too old to be shown: one waits');
});
test('all the networks together: the slowest one does not hold the others, and comes at the next look', async () => {
  const m = makeMock();
  const real = m.fetch;
  const slow = async (u, o) => {
    if (/networks\/base\//.test(String(u)))
      await new Promise((r) => {
        setTimeout(r, 2600);
      });
    return real(u, o);
  };
  const f = feedsOf({ ...m, fetch: slow });
  const t0 = Date.now();
  const l = await f.list(0, 'hot');
  assert.ok(Date.now() - t0 < 2400, `${Date.now() - t0} ms`);
  assert.ok(l.length > 0 && !l.some((x) => x.c === 8453));
  assert.equal(f.soon(0, 'hot'), true);
  await new Promise((r) => {
    setTimeout(r, 2200);
  });
  assert.ok((await f.list(0, 'hot')).some((x) => x.c === 8453));
});
test('with the key of GMGN: asked first, never shown, and the others take over when it refuses', async () => {
  const c = { t: Date.now() };
  const m = makeMock({ now: () => c.t });
  m.trap = DOLL;
  const f = feedsOf(m, { key: m.key, now: () => c.t });
  const l = await f.list(4663, 'hot');
  assert.ok(
    m.asked[0].startsWith('/v1/market/rank?chain=robinhood&') &&
      /client_id=[0-9a-f-]{36}/.test(m.asked[0]) &&
      /timestamp=\d{10}(&|$)/.test(m.asked[0])
  );
  assert.deepEqual(l.map((x) => x.s).sort(), ['FOUR', 'MOON'], 'what it calls a trap stays out');
  assert.deepEqual([l[0].hold, l[0].pad], [321, 'Pump.fun']);
  assert.ok(!m.asked.some((x) => x.includes(m.key)), 'the key is never in an address');
  const k = await f.candles(8453, A('2a'), '15m');
  assert.deepEqual([k.from, k.list.length, k.list[0].slice(1)], ['gmgn', 40, [7, 8, 6, 7.5, 10]]);
  assert.ok(k.list[1][0] - k.list[0][0] === 900 && k.list[0][0] < 2e9, 'in seconds');
  const m2 = makeMock({ now: () => c.t });
  const g = feedsOf(m2, { key: 'a-bad-key-000', now: () => c.t });
  assert.equal((await g.candles(8453, A('2a'), '1h')).from, 'gecko');
  assert.equal(g.sources().gmgn.ok, false);
  const n = m2.asked.filter((x) => x.startsWith('/v1')).length;
  await g.list(8453, 'hot');
  assert.equal(m2.asked.filter((x) => x.startsWith('/v1')).length, n, 'after a refusal, it is left alone for some minutes');
  assert.ok(!JSON.stringify(g.sources()).includes('a-bad-key'));
});
test('candles, last trades, and the price at a moment', async () => {
  const m = makeMock();
  const f = feedsOf(m);
  const k = await f.candles(8453, A('2a').toUpperCase().replace('0X', '0x'), '15m');
  assert.equal(k.from, 'gecko');
  assert.equal(k.list.length, 60);
  for (let i = 1; i < 60; i += 1) assert.ok(k.list[i][0] > k.list[i - 1][0]);
  for (const x of k.list) assert.ok(x[2] >= Math.max(x[1], x[4]) && x[3] <= Math.min(x[1], x[4]));
  const old = await f.candles(8453, A('2a'), '15m', k.list[0][0]);
  assert.ok(old.list.at(-1)[0] < k.list[0][0], 'further into the past');
  assert.deepEqual((await f.candles(8453, A('2a'), '7m')).list, []);
  await assert.rejects(f.candles(8453, A('2a'), '15s'), 'no candles of 15 seconds there');
  const t = await f.tape(8453, A('2a'));
  assert.equal(t.length, 12);
  assert.deepEqual([t[0].sell, t[1].sell, t[0].usd, t[0].px], [true, false, 30, 3]);
  assert.equal(await f.priceAt(8453, A('2a'), Date.now() - 1000), 3, 'now: the price of the market');
  const p = await f.priceAt(8453, A('2a'), Date.now() - 30 * MIN);
  assert.ok(p > 2 && p < 4.1);
  assert.equal(await f.priceAt(8453, A('2a'), Date.now() - 300 * DAY), null);
});
test('the page of a token: links are only https, the search puts ours first, an address finds what the lists hide', async () => {
  const m = makeMock();
  const f = feedsOf(m, { ours: () => ({ chainId: 4663, address: MOON, symbol: 'MOON' }) });
  const h = await f.head(4663, MOON);
  assert.deepEqual(h.links, [
    { kind: 'x', url: 'https://x.com/moon', host: 'x.com' },
    { kind: 'site', url: 'https://moon.example/', host: 'moon.example' },
  ]);
  assert.equal(await f.head(4663, A('ee')), null, 'nobody trades it');
  const l = await f.find('$moon');
  assert.deepEqual(
    l.map((x) => [x.c, x.a, !!x.own]),
    [
      [4663, MOON, true],
      [8453, A('2b'), false],
    ],
    'ours first, although a copy is deeper; networks that we do not have are left out'
  );
  assert.deepEqual((await f.find('claim')).length, 0, 'an advertisement is not found by its name');
  assert.equal((await f.find(A('1a')))[0].s, 'SCAM', 'but by its address');
  assert.deepEqual(await f.find('x'), []);
  assert.equal((await f.find(SOLT))[0].c, 501);
});
test('the price of a coin at any moment: the finest candles that go back far enough, in proportion between two', async () => {
  const c = { t: Math.floor(Date.now() / 300_000) * 300_000 };
  const m = makeMock({ now: () => c.t });
  m.coin = (s) => s / 1e6;
  const coins = makeCoins({ fetchImpl: m.fetch, now: () => c.t });
  const at = await coins('ETH');
  near(at(c.t - 10 * HOUR), (c.t - 10 * HOUR) / 1e9);
  near(at(c.t - 10 * HOUR - 77_000), (c.t - 10 * HOUR - 77_000) / 1e9, 'between two');
  near(at(c.t - 6 * DAY), (c.t - 6 * DAY) / 1e9, 'by the hour');
  near(at(c.t - 40 * DAY), (c.t - 40 * DAY) / 1e9, 'by six hours');
  const n = m.asked.length;
  await coins('ETH');
  assert.equal(m.asked.length, n);
  m.down.coins = true;
  c.t += HOUR;
  assert.ok((await coins('ETH'))(c.t) > 0, 'silent: the last answer');
  await assert.rejects(makeCoins({ fetchImpl: m.fetch })('ETH'), /no price/);
});

test('one exchange, as each kind of pool writes it', () => {
  const c = { t: Date.now() };
  const node = makeNode(() => c.t);
  node.trade(MOON, c.t - 1000, false, 5000, 0.0004);
  node.trade(DOLL, c.t - 900, true, 20, 0.5);
  node.trade(FOUR, c.t - 800, false, 300, 0.001);
  node.trade(FOUR, c.t - 700, true, 100, 0.002);
  const [a, b, d, e] = node.logs;
  const x = readSwap(a, { first: true, dt: 18, dq: 18 });
  near(x.px, 0.0004, 'v3');
  near(x.n, 5000);
  near(x.q, 2);
  assert.equal(x.sell, false);
  const y = readSwap(b, { first: false, dt: 18, dq: 6 });
  near(y.px, 0.5, 'v2');
  assert.equal(y.sell, true);
  near(y.q, 10);
  const z = readSwap(d, { first: false, dt: 18, dq: 18 });
  near(z.px, 0.001, 'v4, the coin first');
  assert.equal(z.sell, false, 'a plus is what the trader receives there');
  near(z.n, 300);
  const w = readSwap(e, { first: false, dt: 18, dq: 18 });
  assert.equal(w.sell, true);
  near(w.px, 0.002);
  const k = toCandles(
    [
      { at: 60_000, px: 1, q: 2 },
      { at: 61_000, px: 3, q: 1 },
      { at: 200_000, px: 2, q: 5 },
    ],
    60,
    () => 10
  );
  assert.deepEqual(
    k,
    [
      [60, 10, 30, 10, 30, 30],
      [180, 30, 30, 20, 20, 50],
    ],
    'a candle opens where the last one closed'
  );
});
test('the chart of Robinhood Chain: read on the blockchain, and only what is new after that', async () => {
  const c = { t: Date.now() };
  const now = () => c.t;
  const node = makeNode(now);
  const m = makeMock({ now });
  for (let i = 0; i < 300; i += 1) node.trade(MOON, c.t - (300 - i) * 10 * MIN, i % 3 === 0, 1000, 1e-7 * (1 + i / 300));
  const chain = makeChain({
    call: node.call,
    chainById: byId,
    coinAt: async () => () => ETH,
    stable: (id, a) => a === USDG,
    now,
    every: 0,
  });
  const f = feedsOf(m, { chain, now });
  assert.ok(chain.covers(4663) && !chain.covers(8453));
  const k = await f.candles(4663, MOON, '15m');
  assert.deepEqual([k.from, k.whole], ['chain', true]);
  near(k.list.at(-1)[4], 2e-7 * (599 / 600) * ETH, 'the last price, in dollars', 1e-3);
  assert.ok(k.list.length > 190 && k.list.length <= 210, `${k.list.length} candles`);
  for (let i = 1; i < k.list.length; i += 1) assert.equal(k.list[i][1], k.list[i - 1][4]);
  const vol = k.list.reduce((n, x) => n + x[5], 0);
  near(vol, node.logs.length * 1000 * 1.5e-7 * ETH, 'all the dollars traded', 0.02);
  const t = await f.tape(4663, MOON);
  assert.equal(t.length, 100);
  assert.ok(Math.abs(t[0].at - (c.t - 10 * MIN)) < 3000, 'dated to the second');
  assert.ok(t[0].at > t[1].at);
  const asked = () => node.asked.filter((x) => x[0] === 'eth_getLogs').length;
  const n = asked();
  c.t += 3000;
  node.trade(MOON, c.t - 500, false, 7777, 3e-7);
  const t2 = await f.tape(4663, MOON);
  near(t2[0].n, 7777);
  near(t2[0].px, 3e-7 * ETH, '', 1e-3);
  assert.equal(asked(), n + 1, 'one short question');
  const last = node.asked.filter((x) => x[0] === 'eth_getLogs').at(-1)[1][0];
  assert.ok(Number(last.toBlock) - Number(last.fromBlock) < 60);
  const s = await f.candles(4663, MOON, '15s');
  assert.equal(s.from, 'chain');
  near(s.list.at(-1)[4], 3e-7 * ETH, '', 1e-3);
  near(await f.priceAt(4663, MOON, c.t - 24 * HOUR), 1e-7 * (1 + 156 / 300) * ETH, 'the price of yesterday', 0.02);
  for (let i = 0; i < 20; i += 1) {
    node.trade(DOLL, c.t - (20 - i) * HOUR, false, 10, 0.5 + i / 100);
    node.trade(FOUR, c.t - (20 - i) * HOUR, i % 2 === 0, 10, 0.000005);
  }
  near((await f.candles(4663, DOLL, '1h')).list.at(-1)[4], 0.69, 'against a dollar', 1e-3);
  near((await f.candles(4663, FOUR, '1h')).list.at(-1)[4], 0.01, 'a pool of Uniswap v4', 1e-3);
  node.broken = 1;
  c.t += 5000;
  const old = await f.candles(4663, MOON, '15m');
  assert.ok(old.list.length > 100, 'the node is silent: another source, or the last answer');
});
test('a node that refuses wide questions is asked smaller ones', async () => {
  const c = { t: Math.floor(Date.now() / MIN) * MIN + 30_000 };
  /* in the middle of a minute: at its edge, two of these exchanges could fall in the same candle */ const now = () => c.t;
  const node = makeNode(now);
  node.wide = 90_000;
  for (let i = 0; i < 200; i += 1) node.trade(MOON, c.t - (200 - i) * MIN, false, 10, 1e-7);
  const chain = makeChain({ call: node.call, chainById: byId, coinAt: async () => () => ETH, now, every: 0 });
  const m = makeMock({ now });
  const h = await feedsOf(m, { now }).head(4663, MOON);
  const k = await chain.candles(4663, MOON, h, 60, 0);
  assert.ok(k.list.length >= 195, `${k.list.length}`);
  await assert.rejects(chain.candles(4663, A('77'), { ...h, pool: { ...h.pool, at: POOL[MOON] } }, 60, 0), /another token/);
  await assert.rejects(chain.candles(4663, A('77'), { ...h, pool: { ...h.pool, at: A('dd') } }, 60, 0), /not a pool/);
});

test('the site: who is seen, what each address answers', async (t) => {
  const clock = { t: Date.now() };
  const now = () => clock.t;
  const node = makeNode(now);
  const mock = makeMock({ now });
  for (let i = 0; i < 100; i += 1) node.trade(MOON, clock.t - (100 - i) * 10 * MIN, false, 1000, 1e-7);
  process.env.TRADE_ENABLED = '1';
  t.after(() => {
    delete process.env.TRADE_ENABLED;
  });
  const { createApp } = require('../server');
  const S = require('../lib/security');
  const PH = require('./photos.json');
  const app = createApp({
    dbFile: ':memory:',
    dev: true,
    noTimers: true,
    tradeEnabled: true,
    people: { now },
    market: { now, call: node.call, fetchImpl: mock.fetch, bases: { gap: 1 }, chain: { every: 0 } },
  });
  const { db, market } = app.locals;
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => srv.close());
  const at = `http://127.0.0.1:${srv.address().port}`;
  const ask = async (u, { token, body, method = body ? 'POST' : 'GET' } = {}) => {
    const r = await fetch(at + u, {
      method,
      redirect: 'manual',
      headers: { ...(token ? { cookie: `fw_session=${token}` } : {}), origin: at, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const type = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  let n = 0;
  const person = (nick) => {
    n += 1;
    const id = Number(
      db
        .prepare(
          "INSERT INTO users (email, auth_salt, auth_hash, address, sol_address, keystore, created_at, updated_at) VALUES (?, 's', 'h', ?, ?, '{}', 1, 1)"
        )
        .run(`${nick}@example.com`, `0x${String(n).padStart(40, '0')}`, `So1Owner${n}`).lastInsertRowid
    );
    const token = S.newToken();
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
      S.sha256(token),
      id,
      Date.now(),
      Date.now() + DAY
    );
    db.prepare('INSERT INTO chat_profiles (user_id, nickname, changed_at) VALUES (?, ?, 1)').run(id, nick);
    return { id, token, nick, get: (u) => ask(u, { token }), post: (u, body) => ask(u, { token, body }) };
  };
  const anna = person('Anna');
  const bob = person('Bob');
  const add = db.prepare(
    'INSERT INTO moves (user_id, chain_id, hash, pos, at, dir, token, symbol, decimals, raw, known) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 18, ?, 1)'
  );
  let h = 0;
  const swap = (u, ago, out, inn, chain = 4663) => {
    h += 1;
    const x = `0xh${h}`;
    add.run(u.id, chain, x, 'o', clock.t - ago, 'out', out[0], out[2] || out[0], String(BigInt(Math.round(out[1] * 1e6)) * 10n ** 12n));
    add.run(u.id, chain, x, 'i', clock.t - ago, 'in', inn[0], inn[2] || inn[0], String(BigInt(Math.round(inn[1] * 1e6)) * 10n ** 12n));
    return x;
  };
  const share = (p, o = {}) => p.post('/api/people/share', { on: true, wallet: 'main', buys: false, agree: 1, ...o });
  const feed = async (q = '') => (await ask(`/api/market/feed${q}`)).body.list;

  await t.test('nothing is shown before it is chosen; then only what happens after, and never an amount unless asked', async () => {
    swap(anna, HOUR, ['native', 0.01, 'ETH'], [MOON, 100_000, 'MOON']);
    await market.crowd.tick();
    assert.equal((await feed()).length, 0);
    assert.equal((await share(anna)).status, 200);
    await market.crowd.tick();
    assert.equal((await feed()).length, 0, 'sharing a performance does not show the trades');
    assert.equal((await share(anna, { open: true })).status, 400, 'its own text has to be read');
    assert.equal((await share(anna, { open: true, agreeOpen: 1 })).status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM risk_acceptances WHERE kind = 'share-open'").get().n, 1);
    await market.crowd.tick();
    assert.equal((await feed()).length, 0, 'not what was done before');
    clock.t += MIN;
    swap(anna, 2000, ['native', 0.01, 'ETH'], [MOON, 100_000, 'MOON']);
    await market.crowd.tick();
    assert.equal((await feed()).length, 0, 'a moment is left to the networks to write both sides');
    clock.t += 20_000;
    await market.crowd.tick();
    await market.crowd.tick();
    const l = await feed();
    assert.equal(l.length, 1);
    assert.deepEqual(
      [l[0].name, l[0].buy, l[0].s, l[0].c, l[0].a, l[0].usd, l[0].photo, l[0].net],
      ['Anna', true, 'MOON', 4663, MOON, undefined, null, 'robinhood']
    );
    near(l[0].px, 0.0002, 'the price of that moment', 1e-3);
    near(l[0].now, 0.0002);
    const raw = JSON.stringify(l);
    assert.ok(!/0xh|user|uid|wallet|qty|@example/.test(raw), raw);
    await share(anna, { open: true, amounts: true, agreeOpen: 1 });
    near((await feed())[0].usd, 20, 'the dollars, once they are chosen', 1e-3);
    swap(anna, 0, [MOON, 40_000, 'MOON'], ['native', 0.004, 'ETH']);
    swap(anna, 0, ['native', 1, 'ETH'], [USDG, 2000, 'USDG']);
    clock.t += 20_000;
    await market.crowd.tick();
    const l2 = await feed();
    assert.deepEqual(
      l2.map((x) => [x.buy, x.s]),
      [
        [false, 'MOON'],
        [true, 'MOON'],
      ],
      'one money for another is not a trade'
    );
  });
  await t.test('photos: only of those who show their trades, and not the ones set aside', async () => {
    const r = await anna.post('/api/people/photo', { jpeg: PH.good });
    const key = r.body.photo;
    assert.equal((await feed())[0].photo, key);
    const f = await ask(`/api/market/face/${key}`);
    assert.deepEqual([f.status, f.headers.get('content-type')], [200, 'image/jpeg']);
    assert.match(f.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal((await ask(`/api/people/photo/${key}`)).status, 401, 'the other door stays for members');
    const b = await bob.post('/api/people/photo', { jpeg: PH.good });
    await share(bob);
    assert.equal((await ask(`/api/market/face/${b.body.photo}`)).status, 404, 'Bob shares a percentage, not his trades');
    db.prepare('UPDATE people_photos SET hidden = 1 WHERE user_id = ?').run(anna.id);
    assert.equal((await ask(`/api/market/face/${key}`)).status, 404);
    assert.equal((await feed())[0].photo, null);
    db.prepare('UPDATE people_photos SET hidden = 0 WHERE user_id = ?').run(anna.id);
    for (const x of ['a..b', 'zz', key.slice(1), `${key}0`]) assert.equal((await ask(`/api/market/face/${x}`)).status, 404);
  });
  await t.test("the page of a token: its market, the trades of the people, and one's own", async () => {
    const r = await ask(`/api/market/token/robinhood/${MOON}`);
    assert.equal(r.status, 200);
    assert.deepEqual(
      [r.body.head.symbol, r.body.net.key, r.body.live, r.body.starred, r.body.crowd.length],
      ['MOON', 'robinhood', true, false, 2]
    );
    for (const u of [
      '/api/market/token/nowhere/0x1',
      `/api/market/token/robinhood/${SOLT}`,
      '/api/market/token/robinhood/0x12',
      `/api/market/candles/robinhood/${MOON}?tf=2m`,
      '/api/market/list?tab=zz',
      '/api/market/list?net=zz',
    ])
      assert.equal((await ask(u)).status, 404, u);
    const k = (await ask(`/api/market/candles/robinhood/${MOON}?tf=1h`)).body;
    assert.deepEqual([k.from, k.whole], ['chain', true]);
    const lv = (await ask(`/api/market/live/robinhood/${MOON}?since=0&crowd=0`)).body;
    assert.ok(lv.tape.length > 10 && lv.crowd.length === 2 && lv.top > 0);
    const lv2 = (await ask(`/api/market/live/robinhood/${MOON}?since=${lv.tape[0].at}&crowd=${lv.top}`)).body;
    assert.deepEqual([lv2.tape.length, lv2.crowd.length], [0, 0]);
    assert.equal((await ask(`/api/market/mine/robinhood/${MOON}`)).status, 401);
    const mine = (await anna.get(`/api/market/mine/robinhood/${MOON}`)).body.trades;
    assert.deepEqual(
      mine.map((x) => [x.buy, Math.round(x.n)]),
      [
        [true, 100_000],
        [true, 100_000],
        [false, 40_000],
      ],
      'mine: all of them, for me only'
    );
    assert.deepEqual((await bob.get(`/api/market/mine/robinhood/${MOON}`)).body.trades, []);
    const u = (await bob.get('/api/market/u/Anna')).body.list;
    assert.equal(u.length, 2);
    assert.deepEqual((await anna.get('/api/market/u/Bob')).body.list, [], 'Bob does not show his');
    assert.equal((await ask('/api/market/u/Anna')).status, 401);
  });
  await t.test('following, what the community trades, the watchlist', async () => {
    assert.deepEqual((await bob.get('/api/market/feed?who=following')).body.list, []);
    await bob.post('/api/people/follow', { name: 'Anna' });
    assert.equal((await bob.get('/api/market/feed?who=following')).body.list.length, 2);
    const l = (await ask('/api/market/list?tab=loved')).body.list;
    assert.deepEqual(
      l.map((x) => [x.s, x.people]),
      [['MOON', 1]]
    );
    assert.equal((await ask('/api/market/star', { body: { net: 'robinhood', token: MOON } })).status, 401);
    assert.equal((await bob.post('/api/market/star', { net: 'robinhood', token: MOON.toUpperCase().replace('0X', '0x') })).status, 200);
    assert.equal((await bob.get(`/api/market/token/robinhood/${MOON}`)).body.starred, true);
    assert.deepEqual(
      (await bob.get('/api/market/list?tab=stars')).body.list.map((x) => x.s),
      ['MOON']
    );
    await bob.post('/api/market/star', { net: 'robinhood', token: MOON, on: false });
    assert.deepEqual((await bob.get('/api/market/list?tab=stars')).body.list, []);
    assert.equal((await bob.post('/api/market/star', { net: 'robinhood', token: 'zz' })).status, 404);
  });
  await t.test('who stops, changes wallet, is closed or deletes the account disappears at once', async () => {
    await share(anna, { open: false });
    assert.equal((await feed()).length, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM market_trades').get().n, 0, 'nothing is kept');
    await share(anna, { open: true, agreeOpen: 1 });
    clock.t += MIN;
    await market.crowd.tick();
    assert.equal((await feed()).length, 0, 'what was erased does not come back');
    swap(anna, 0, ['native', 0.01, 'ETH'], [MOON, 1, 'MOON']);
    clock.t += 20_000;
    await market.crowd.tick();
    assert.equal((await feed()).length, 1);
    await anna.post('/api/people/share', { on: false });
    assert.equal((await feed()).length, 0);
    await share(anna, { open: true, agreeOpen: 1 });
    clock.t += MIN;
    swap(anna, 0, ['native', 0.01, 'ETH'], [MOON, 1, 'MOON']);
    clock.t += 20_000;
    await market.crowd.tick();
    assert.equal((await feed()).length, 1);
    db.prepare('DELETE FROM users WHERE id = ?').run(anna.id);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM market_trades').get().n, 0);
  });
  await t.test('a robot is not a person: at most 200 lines a day; the oldest go away', async () => {
    await share(bob, { open: true, agreeOpen: 1 });
    clock.t += MIN;
    for (let i = 0; i < 260; i += 1) swap(bob, 0, ['native', 0.001, 'ETH'], [MOON, 1, 'MOON']);
    clock.t += 20_000;
    await market.crowd.tick();
    assert.equal(db.prepare('SELECT COUNT(*) n FROM market_trades').get().n, 200);
    clock.t += 91 * DAY;
    await market.crowd.tick();
    assert.equal(db.prepare('SELECT COUNT(*) n FROM market_trades').get().n, 0);
  });
  await t.test('the pages: open to everybody, and the ones of a member', async () => {
    let r = await ask('/market');
    assert.equal(r.status, 200);
    assert.ok(String(r.body).includes('Fort Trade'));
    r = await ask(`/market/robinhood/${MOON}`);
    assert.equal(r.status, 200);
    const page = String(r.body);
    assert.ok(page.includes('MOON $0.0002') && page.includes('/signup?next=market-robinhood-') && !page.includes('id="trade-form"'));
    assert.equal(r.headers.get('x-robots-tag'), 'noindex');
    for (const u of ['/market/robinhood/0x12', '/market/zz/0x1', `/market/robinhood/${SOLT}`]) assert.equal((await ask(u)).status, 404, u);
    r = await bob.get('/market');
    assert.deepEqual([r.status, r.headers.get('location')], [302, '/app/market']);
    r = await bob.get(`/market/robinhood/${MOON}?t=12`);
    assert.match(r.headers.get('location'), /^\/app\/market\/robinhood\/0x[0-9a-fA-F]{40}\?t=12$/);
    r = await bob.get(`/app/market/robinhood/${MOON}`);
    assert.ok(String(r.body).includes('id="trade-form"') && r.headers.get('cache-control') === 'no-store');
    assert.equal((await ask('/app/market')).status, 302);
    r = await ask(`/app/market/robinhood/${MOON}`);
    assert.match(r.headers.get('location'), /^\/market\/robinhood\//);
    r = await bob.get(`/login?next=market-robinhood-${MOON}`);
    assert.equal(r.headers.get('location'), `/app/market/robinhood/${MOON}`);
    r = await bob.get('/login?next=market-robinhood-0xevil');
    assert.equal(r.headers.get('location'), '/app');
    assert.ok(String((await ask('/sitemap.xml')).body).includes('/market<'));
  });
  await t.test('too many questions from one place', async () => {
    let s = 200;
    for (let i = 0; i < 80 && s === 200; i += 1) s = (await ask('/api/market/find?q=moon')).status;
    assert.equal(s, 429);
  });
});
