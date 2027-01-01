'use strict';
// Token locker (lib/locks.js, public/js/locklib.js, evm/src/FortLock.sol), on a local chain: ANVIL_URL=http://127.0.0.1:8645 node --test test/locks.test.js   (after: cd evm && forge build)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { ethers } = require('ethers');
const URL_ = process.env.ANVIL_URL || 'http://127.0.0.1:8545';
const RPC = require('../lib/rpc');
const L = require('../public/js/locklib');
const { open } = require('../lib/db');
const { mountLocks } = require('../lib/locks');
const { makeHolder } = require('../lib/holder');
const ID = 31337;
const DAY = 86400;
const usd = (n) => BigInt(Math.round(n * 1e6));
const eth = (n) => ethers.parseEther(String(n));
const raw = async (m, p = []) => {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: m, params: p }),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
};
const art = (f, n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'evm', 'out', f, `${n}.json`), 'utf8'));
const I = new ethers.Interface(L.ABI);
const free = { token: L.COIN, amount: 0n, to: L.COIN };

test('what the pages know is what the contract says', () => {
  const real = new ethers.Interface(art('FortLock.sol', 'FortLock').abi);
  I.forEachFunction((f) => {
    const r = real.getFunction(f.selector);
    assert.ok(r, f.name);
    assert.equal(f.outputs.map((o) => o.format()).join(), r.outputs.map((o) => o.format()).join(), f.name);
  });
  I.forEachEvent((e) => assert.ok(real.getEvent(e.topicHash), e.name));
  for (const x of art('FortLock.sol', 'FortLock').abi)
    if (x.type === 'error') {
      assert.ok(I.getError(x.name), x.name);
      assert.ok(L.WRONG[x.name], `the page has no word for ${x.name}`);
    }
});
test('the page knows the fingerprint of the tested contract', () => {
  assert.equal(L.CODE, ethers.keccak256(art('FortLock.sol', 'FortLock').deployedBytecode.object));
  assert.deepEqual(art('FortLock.sol', 'FortLock').deployedBytecode.immutableReferences || {}, {});
});
test('dates, shares and words', () => {
  const at = (s) => Date.parse(`${s}T12:00:00Z`) / 1000;
  assert.equal(L.addMonths(at('2027-01-31'), 1), at('2027-02-28'));
  assert.equal(L.addMonths(at('2027-12-31'), 2), at('2028-02-29'));
  assert.equal(L.addMonths(at('2026-12-29'), 120), at('2036-12-29'));
  assert.deepEqual(L.dates({ mode: 'date', now: at('2026-12-29'), months: 24 }), {
    from: at('2028-12-29'),
    until: at('2028-12-29'),
    parts: 0,
    first: 0,
  });
  for (const step of ['day', 'month'])
    assert.deepEqual(L.dates({ mode: 'slow', now: at('2027-01-01'), over: 1, step }), {
      from: at('2027-01-01'),
      until: at('2027-02-01'),
      parts: 31,
      first: 0,
    });
  assert.equal(L.dates({ mode: 'slow', now: at('2027-01-01'), over: 3, step: 'day' }).parts, 90);
  assert.equal(L.dates({ mode: 'slow', now: at('2027-01-01'), over: 3 }).parts, 3);
  assert.deepEqual(L.dates({ mode: 'slow', now: at('2026-12-29'), wait: 12, over: 36, first: 25 }), {
    from: at('2027-12-29'),
    until: at('2030-12-29'),
    parts: 36,
    first: 250_000_000,
  });
  assert.equal(L.dates({ mode: 'slow', now: at('2026-12-29'), over: 12, step: 'second' }).parts, 0);
  assert.deepEqual(L.split(1000n, [33.3, 33.3, 33.4]), [333n, 333n, 334n]);
  assert.deepEqual(L.split(10n, [50, 50]), [5n, 5n]);
  assert.equal(L.split(10n, [50, 49]), null);
  assert.equal(L.split(1n, [50, 50]), null);
  assert.equal(L.split(10n, [100, 0]), null);
  const t = L.split(1000n, [33.333333, 33.333333, 33.333334]);
  assert.equal(
    t.reduce((n, x) => n + x, 0n),
    1000n
  );
  assert.equal(L.share(28_748_271n, 1_000_000_000n), '2.87%');
  assert.equal(L.share(1n, 10n ** 12n), 'less than 0.0001%');
  assert.equal(L.share(5n, 100_000n), '0.005%');
  assert.equal(L.share(1n, 0n), null);
  assert.equal(L.share(1n, 1n), '100%');
  const l = { from: 1000, until: 1000 + 36 * 100, parts: 36, first: 200_000_000, amount: 1000n, claimed: 0n, made: 500 };
  assert.deepEqual(L.next(l, 600), { at: 1000, amount: 200n, flows: false });
  assert.deepEqual(L.next(l, 1000), { at: 1100, amount: 22n, flows: false });
  assert.equal(L.next(l, 4600), null);
  assert.equal(L.next({ ...l, parts: 0 }, 2000).flows, true);
  const c = { day: (s) => `D${s}`, amount: (r) => `${r} T` };
  const say = (x, now) => {
    const s = L.story(x, now, c);
    return `${s.badge}: ${s.lines.join(' ')}`;
  };
  assert.equal(say({ ...l, from: 5000, until: 5000, parts: 0, first: 0 }, 600), 'Locked: Nobody can take these tokens out before D5000.');
  assert.match(
    say(l, 600),
    /^Locked: Nothing can leave before D1000\. That day, 20% leave at once\. The rest follows in 36 equal parts, until D4600\.$/
  );
  assert.match(say(l, 1100), /^Leaving little by little: 778 T are still locked\. .* Next: 22 T on D1200\. 222 T are free now\.$/);
  assert.match(say({ ...l, claimed: 1000n }, 9999), /^Finished/);
  assert.match(say(l, 9999), /^Unlocked/);
  const good = { to: `0x${'11'.repeat(20)}`, amount: 5n, from: 2000, until: 3000, parts: 0, first: 0 };
  assert.equal(L.vet([good], 1000), null);
  for (const b of [
    { to: 'x' },
    { amount: 0n },
    { until: 1010, from: 1005 },
    { from: 3001 },
    { until: 1000 + L.LONGEST + 1 },
    { first: 2e9 },
    { amount: 1n << 128n },
  ])
    assert.ok(L.vet([{ ...good, ...b }], 1000));
  assert.ok(L.vet([], 1000));
  assert.ok(L.vet(Array(31).fill(good), 1000));
  for (const [t0, v] of L.curve(l)) {
    assert.ok(t0 >= 500 && t0 <= 4600);
    assert.ok(v >= 0 && v <= 1);
  }
  assert.equal(L.curve(l).at(-1)[1], 1);
});

test('the token locker, on a chain', async (t) => {
  const p = new ethers.JsonRpcProvider(URL_, ID, { staticNetwork: true, cacheTimeout: -1 });
  const boss = await p.getSigner(0);
  const make = async (f, n, ...a) => {
    const A = art(f, n);
    return (await new ethers.ContractFactory(A.abi, A.bytecode.object, boss).deploy(...a)).waitForDeployment();
  };
  await raw('anvil_setCode', [
    '0xcA11bde05977b3631167028862bE2a173976CA11',
    fs.readFileSync(path.join(__dirname, 'multicall3.txt'), 'utf8').trim(),
  ]);
  const dollar = await make('MockUSD3009.sol', 'MockUSD3009');
  const USD = await dollar.getAddress();
  const fort = await make('Pacts.t.sol', 'Coin');
  const FORT = await fort.getAddress();
  const meme = await make('Pacts.t.sol', 'Coin');
  const MEME = await meme.getAddress();
  const box = await make('FortLock.sol', 'FortLock');
  const BOX = await box.getAddress();
  const till = ethers.Wallet.createRandom().address;
  const net = {
    id: ID,
    name: 'Local',
    symbol: 'ETH',
    rpc: URL_,
    tokens: [{ symbol: 'USDC', address: USD, decimals: 6 }],
    explorer: 'https://example.org',
  };
  const chainById = (id) => (Number(id) === ID ? net : null);
  const clock = { ms: Date.now() };
  const now = () => clock.ms;
  const db = open(':memory:');
  let me = null;
  const told = [];
  let coin = 2000;
  const priced = new Map();
  const family = (u) => db.prepare('SELECT * FROM users WHERE id = ?1 OR parent_id = ?1').all(u.parent_id || u.id);
  let M = null;
  const holder = makeHolder({
    rule: { chainId: ID, address: FORT, name: '$FORT' },
    chain: net,
    call: RPC.call,
    family,
    now,
    locksOf: (l) => M.of(ID, FORT, l),
  });
  const pass_ = (req, res, next) => {
    if (me) {
      req.user = me.row;
      req.account = db.prepare('SELECT * FROM users WHERE id = ?').get(me.row.parent_id || me.row.id);
    }
    return next();
  };
  const app = express();
  app.use(express.json());
  app.use(pass_);
  M = mountLocks(app, {
    db,
    needUser: (req, res, next) => (me ? next() : res.status(401).json({ error: 'no' })),
    fail: (r, s, m) => r.status(s).json({ error: m }),
    limiter: () => ({ check: () => true, hit: () => {} }),
    RPC,
    chainById,
    coinUsd: async () => coin,
    holder: () => holder,
    ours: () => ({ chainId: ID, address: FORT, symbol: 'FORT' }),
    prices: async (id, l) => new Map(l.map((a) => [a.toLowerCase(), priced.get(a.toLowerCase())]).filter(([, v]) => v)),
    look: async () => ({ found: true, notes: [['mintable'], ['sim-ok']] }),
    tell: async (u, code, d, link) => {
      told.push([u, code, d.amount, link]);
    },
    place: () => 'x',
    env: { LOCKS: JSON.stringify({ [ID]: BOX }), LOCKS_PAY_TO: till },
    now,
    noTimers: true,
  });
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
    p.destroy();
  });
  const call = async (m, u, b) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${u}`, {
      method: m,
      headers: { 'content-type': 'application/json' },
      body: b ? JSON.stringify(b) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };
  const as = async (who, f) => {
    const old = me;
    me = who;
    try {
      return await f();
    } finally {
      me = old;
    }
  };
  const person = async (email, parent = null) => {
    const w = ethers.Wallet.createRandom().connect(p);
    const id = Number(
      db
        .prepare(
          "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, parent_id) VALUES (?, 's', 'h', ?, '{}', 1, 1, ?)"
        )
        .run(email, w.address, parent).lastInsertRowid
    );
    await raw('anvil_setBalance', [w.address, ethers.toBeHex(eth('50'))]);
    await (await dollar.mint(w.address, usd(1000))).wait();
    await (await meme.mint(w.address, eth('1000000'))).wait();
    return { w, id, row: db.prepare('SELECT * FROM users WHERE id = ?').get(id) };
  };
  const time = async () => Number((await p.getBlock('latest')).timestamp);
  const pass = async (s) => {
    await raw('evm_increaseTime', [s]);
    await raw('evm_mine');
    clock.ms = (await time()) * 1000;
  };
  clock.ms = (await time()) * 1000;
  const [dev, anna, eve] = [await person('dev'), await person('anna'), await person('eve')];
  const second = await person('dev2', dev.id);
  const one = (to, n, from, until, more = {}) => ({ to, amount: n, from, until, parts: 0, first: 0, fixedTo: false, ...more });
  /** what the page does. pay: 'usd' | 'coin' | null. as_: the account that announces it (null: nobody is logged in) */
  async function lock(who, plans, { pay = 'usd', token = MEME, as_ = who, why = 'team', wallet, less = 0n } = {}) {
    const terms = (await as(as_, () => call('GET', `/api/locks/terms?chain=${ID}&wallet=${who.w.address}`))).body;
    const way = pay && terms.ways.find((x) => (pay === 'coin') === !!x.coin);
    const price = way ? { token: way.token, amount: BigInt(way.raw) - less, to: terms.to } : free;
    const sum = plans.reduce((n, x) => n + x.amount, 0n);
    await (await meme.attach(token).connect(who.w).approve(BOX, sum)).wait();
    if (pay === 'usd') await (await dollar.connect(who.w).approve(BOX, usd(4))).wait();
    const tx = await who.w.populateTransaction({
      to: BOX,
      data: I.encodeFunctionData('lock', [token, plans, price]),
      value: pay === 'coin' ? price.amount : 0n,
    });
    const s = await who.w.signTransaction(tx);
    const hash = ethers.keccak256(s);
    const r = await as(as_, () => call('POST', '/api/locks/sent', { chainId: ID, hash, why, wallet: wallet || who.w.address }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await call('GET', `/api/locks/sent?chain=${ID}&hash=${hash}`)).body.state, 'sent');
    await (await p.broadcastTransaction(s)).wait();
    return { terms, hash, ...(await call('GET', `/api/locks/sent?chain=${ID}&hash=${hash}`)).body };
  }
  const see = async (n, who = null) => (await as(who, () => call('GET', `/api/locks/of/${n}?fresh=1`))).body;

  await t.test('the sum of the page is the sum of the contract, at any moment', async () => {
    let seed = 7n;
    const r = (n) => {
      seed = BigInt(ethers.keccak256(ethers.toBeHex(seed, 32)));
      return Number(seed % BigInt(n));
    };
    const t0 = await time();
    await (await meme.connect(dev.w).approve(BOX, ethers.MaxUint256)).wait();
    const plans = Array.from({ length: 40 }, () => {
      const from = t0 + 100 + r(400 * DAY);
      return one(anna.w.address, BigInt(1 + r(1e9)) * (r(2) ? 1n : 10n ** 6n), from, from + r(3) * r(900 * DAY) + (r(4) ? 1 : 0), {
        parts: r(3) ? r(60) : 0,
        first: r(1e9 + 1),
      });
    });
    await (await box.connect(dev.w).lock(MEME, plans, free)).wait();
    for (let i = 0; i < plans.length; i += 1) {
      const c = await box.get(i);
      const l = {
        from: Number(c.from),
        until: Number(c.until),
        parts: Number(c.parts),
        first: Number(c.first),
        amount: c.amount,
        claimed: 0n,
      };
      const at = [l.from - 1, l.from, l.from + 1, l.until - 1, l.until, ...Array.from({ length: 12 }, () => t0 + r(1500 * DAY))];
      for (const x of at) assert.equal(L.released(l, x), await box.released(i, x), `lock ${i} at ${x}`);
      let m = t0;
      for (let k = 0; k < 5; k += 1) {
        const n = L.next(l, m);
        if (!n || n.flows) break;
        assert.equal((await box.released(i, n.at)) - (await box.released(i, m)), n.amount);
        if (n.amount > 0n) assert.equal(await box.released(i, n.at - 1), await box.released(i, m), 'nothing before that moment');
        m = n.at;
      }
    }
    assert.equal(db.prepare('SELECT COUNT(*) n FROM locks').get().n, 0, 'made without this site: no page here');
  });
  await t.test('paid in dollars: a page for each lock, that anyone can read', async () => {
    const t0 = await time();
    const x = await lock(dev, [
      one(anna.w.address, eth('600'), t0 + 365 * DAY, t0 + 365 * DAY),
      one(second.w.address, eth('400'), t0 + 30 * DAY, t0 + 390 * DAY, { parts: 12, first: 100_000_000, fixedTo: true }),
    ]);
    assert.deepEqual([x.terms.free, x.terms.usd, x.terms.need, x.terms.name, x.terms.to], [false, 4, 100000, '$FORT', till]);
    assert.deepEqual(
      x.terms.ways.map((w) => [w.symbol, w.raw]),
      [
        ['USDC', '4000000'],
        ['ETH', String(eth('0.002'))],
      ]
    );
    assert.equal(x.state, 'ok');
    assert.equal(x.locks.length, 2);
    assert.equal(await dollar.balanceOf(till), usd(4));
    const v = await see(x.locks[0]);
    assert.deepEqual(
      [v.token.symbol, v.token.address, v.amount, v.to, v.by, v.why, v.free, v.until, v.contract, v.hash, v.token.sure],
      ['MEME', MEME, String(eth('600')), anna.w.address, dev.w.address, 'team', false, t0 + 365 * DAY, BOX, x.hash, false]
    );
    assert.equal(v.others.count, 1);
    assert.equal(v.others.amount, String(eth('400')));
    assert.equal(v.forMe, undefined, 'a stranger is told nothing about accounts');
    assert.equal((await see(x.locks[0], anna)).forMe, true);
    assert.equal((await call('GET', '/api/locks/of/999')).status, 404);
    assert.equal((await call('GET', '/api/locks/of/x')).status, 404);
    const mine = (await as(second, () => call('GET', '/api/locks'))).body;
    assert.equal(mine.locks.length, 2, 'the whole account sees them, whatever the wallet in use');
    assert.equal((await as(eve, () => call('GET', '/api/locks'))).body.locks.length, 0);
    assert.equal((await as(anna, () => call('GET', '/api/locks'))).body.locks[0].forMe, true);
    assert.equal((await call('GET', '/api/locks')).status, 401);
    const f = (await call('GET', `/api/locks/find?token=${MEME}`)).body;
    assert.equal(f.locks.length, 2);
    assert.equal(BigInt(f.nets[0].others) > 0n, true, 'the forty others are said, without a page');
    const s = await M.summary(ID, MEME);
    assert.equal(s.count, 2);
    assert.equal(s.next, t0 + 30 * DAY);
    assert.ok(s.share > 0);
    assert.equal((await call('GET', `/api/locks/risks?address=${MEME}`)).body.notes.length, 1);
  });
  await t.test('without its price it stays unknown; a coin paid is weighed at its price', async () => {
    const t0 = await time();
    const plan = [one(eve.w.address, 5n, t0 + DAY, t0 + DAY)];
    assert.equal((await lock(eve, plan, { pay: null })).state, 'unpaid');
    assert.equal((await lock(eve, plan, { less: 1n })).state, 'unpaid', 'a cent less');
    assert.equal((await lock(eve, plan, { pay: 'coin', less: eth('0.0005') })).state, 'unpaid');
    assert.equal((await lock(eve, plan, { pay: 'coin', less: eth('0.0001') })).state, 'ok', 'the price moved a little');
    assert.equal((await lock(eve, plan, { pay: 'coin' })).state, 'ok');
    coin = null;
    assert.equal(
      (await as(eve, () => call('GET', `/api/locks/terms?chain=${ID}`))).body.ways.length,
      1,
      'the price of the coin is unknown: dollars only'
    );
    coin = 2000;
    assert.equal(await p.getBalance(till), eth('0.0054'));
    const other = ethers.Wallet.createRandom().address;
    const c = I.encodeFunctionData('lock', [MEME, plan, { token: USD, amount: usd(4), to: other }]);
    await (await meme.connect(eve.w).approve(BOX, 5n)).wait();
    await (await dollar.connect(eve.w).approve(BOX, usd(4))).wait();
    const h = (await (await eve.w.sendTransaction({ to: BOX, data: c })).wait()).hash;
    await as(eve, () => call('POST', '/api/locks/sent', { chainId: ID, hash: h, why: 'team' }));
    assert.equal((await call('GET', `/api/locks/sent?chain=${ID}&hash=${h}`)).body.state, 'unpaid', 'the price went to somebody else');
    for (const b of [{ hash: '0x12' }, { chainId: 1 }, {}])
      assert.equal((await call('POST', '/api/locks/sent', { chainId: ID, hash: undefined, ...b })).status, 400);
  });
  await t.test('free at once for who holds our token, in any wallet of the account, locked included', async () => {
    const t0 = await time();
    const plan = (to = dev.w.address) => [one(to, 5n, t0 + 9 * DAY, t0 + 9 * DAY)];
    const terms = async (who, w = '') => (await as(who, () => call('GET', `/api/locks/terms?chain=${ID}${w ? `&wallet=${w}` : ''}`))).body;
    assert.equal((await terms(dev)).free, false);
    await (await fort.mint(second.w.address, eth('99999'))).wait();
    assert.equal((await terms(dev)).free, false, 'one is missing');
    await (await fort.mint(dev.w.address, eth('1'))).wait();
    const x = await terms(dev);
    assert.deepEqual([x.free, x.ways], [true, []], 'both wallets together, and at once');
    assert.equal((await terms(second)).free, true);
    let r = await lock(dev, plan(), { pay: null });
    assert.equal(r.state, 'ok');
    assert.equal((await see(r.locks[0])).free, true);
    r = await lock(dev, [one(dev.w.address, eth('1'), t0 + 9 * DAY, t0 + 9 * DAY)], { pay: null, token: FORT });
    assert.equal(r.state, 'ok');
    assert.equal((await see(r.locks[0])).token.ours, true);
    assert.equal((await terms(dev)).free, true, 'what is locked here still counts');
    await (await fort.connect(second.w).transfer(eve.w.address, eth('1'))).wait();
    assert.equal((await terms(dev)).free, false, 'sold: over at once');
    // an address from outside: its own tokens, never those of an address that it names
    assert.equal((await terms(null, second.w.address)).free, false);
    await (await fort.mint(eve.w.address, eth('200000'))).wait();
    assert.equal((await terms(null, eve.w.address)).free, true);
    assert.equal((await terms(null)).free, false);
    const s = await lock(anna, plan(), { pay: null, as_: null, wallet: eve.w.address });
    assert.equal(s.state, 'unpaid', 'the wallet that locks is the one that counts');
    const u = await lock(eve, plan(), { pay: null, as_: null });
    assert.equal(u.state, 'ok');
    // someone rich announces the transaction of somebody else: it does not become theirs, and it is not free
    const z = await lock(anna, plan(), { pay: null, as_: eve });
    assert.equal(z.state, 'unpaid');
    const w = await lock(anna, plan(anna.w.address), { as_: eve });
    assert.equal(w.state, 'ok');
    assert.equal(
      (await as(eve, () => call('GET', '/api/locks'))).body.locks.some((l) => l.n === w.locks[0]),
      false
    );
    assert.equal(
      (await as(anna, () => call('GET', '/api/locks'))).body.locks.some((l) => l.n === w.locks[0]),
      true
    );
  });
  await t.test('claimed, moved later, given to someone else: the page follows the network', async () => {
    const t0 = await time();
    const x = await lock(dev, [one(anna.w.address, eth('100'), t0 + 10 * DAY, t0 + 110 * DAY)]);
    const [n] = x.locks;
    const id = (await see(n)).id;
    await pass(60 * DAY + 5);
    await (await box.claim(id, ethers.MaxUint256)).wait();
    let v = await see(n);
    assert.ok(BigInt(v.claimed) >= eth('50'));
    assert.equal(L.due(v, v.now), 0n);
    await (await box.connect(anna.w).extend(id, v.from, v.until + 100 * DAY)).wait();
    v = await see(n);
    assert.equal(v.until, t0 + 210 * DAY);
    await (await box.connect(anna.w).offer(id, eve.w.address)).wait();
    assert.equal((await see(n)).offered, eve.w.address);
    await (await box.connect(eve.w).accept(id)).wait();
    v = await see(n);
    assert.equal(v.to, eve.w.address);
    assert.equal(v.offered, null);
    assert.equal(
      (await as(anna, () => call('GET', '/api/locks'))).body.locks.some((l) => l.n === n),
      false
    );
    const { lock: l } = await M.title(n);
    assert.equal(l.until, v.until);
    assert.equal(await M.title(12345), null);
  });
  await t.test('messages: once at the end, once a month on the way, nothing about the unknown token of a stranger', async () => {
    told.length = 0;
    const t0 = await time();
    const a = await lock(dev, [one(dev.w.address, eth('10'), t0 + DAY, t0 + DAY)]);
    const b = await lock(dev, [one(dev.w.address, eth('120'), t0 + DAY, t0 + 361 * DAY, { parts: 12 })]);
    const e = await lock(eve, [one(anna.w.address, eth('10'), t0 + DAY, t0 + DAY)], { pay: null });
    assert.equal(e.state, 'ok');
    await M.tick();
    const mine = () => told.filter((x) => x[0] === dev.id && [a, b].some((y) => x[3].endsWith(`=${y.locks[0]}`))).map((x) => [x[1], x[2]]);
    assert.deepEqual(mine(), []);
    await pass(2 * DAY);
    await M.tick();
    await M.tick();
    assert.deepEqual(mine(), [['lock_free', '10 MEME']]);
    await pass(32 * DAY);
    await M.tick();
    await M.tick();
    assert.deepEqual(mine(), [
      ['lock_free', '10 MEME'],
      ['lock_free', '10 MEME'],
    ]);
    assert.equal(
      told.some((x) => x[3].endsWith(`=${e.locks[0]}`)),
      false,
      'eve is a stranger, and nobody knows her token'
    );
    await pass(400 * DAY);
    clock.ms += 11 * 60_000;
    await M.tick();
    assert.equal(mine().length, 3);
    assert.equal(mine()[2][1], '120 MEME');
  });
  await t.test('what a token calls itself is never repeated blindly; a pool is told by what is inside', async () => {
    const A = art('NamedToken.sol', 'NamedToken');
    assert.ok(A);
    await raw('anvil_setCode', [ethers.getAddress(`0x${'ab'.repeat(20)}`), '0x00']);
    assert.equal((await call('GET', `/api/locks/token?chain=${ID}&address=0x${'ab'.repeat(20)}`)).status, 404);
    assert.equal((await call('GET', `/api/locks/token?chain=${ID}&address=${eve.w.address}`)).status, 404);
    assert.equal((await call('GET', `/api/locks/token?chain=${ID}&address=hello`)).status, 400);
    const k = (await call('GET', `/api/locks/token?chain=${ID}&address=${MEME}&wallet=${anna.w.address}`)).body;
    assert.equal(k.symbol, 'MEME');
    assert.ok(BigInt(k.balance) > 0n);
    assert.equal(M.sums().on[0], 'Local');
    assert.ok(M.sums().unpaid >= 5);
  });
  await t.test('the token check says what is locked, and does not wait for a silent locker', async () => {
    const { mountTokenCheck } = require('../lib/tokencheck');
    const place = () => 'x';
    const t0 = await time();
    assert.equal((await lock(dev, [one(dev.w.address, eth('10'), t0 + 90 * DAY, t0 + 90 * DAY)])).state, 'ok');
    let how = (id, a) => M.summary(id, a);
    const b = express();
    b.use(express.json());
    mountTokenCheck(b, {
      fail: (r, s, m) => r.status(s).json({ error: m }),
      limiter: () => ({ check: () => true, hit: () => {} }),
      place,
      tokens: {
        find: (x) => [x],
        check: async (a) => (a === MEME ? { found: true, address: a, chainId: ID, level: 'ok', notes: [] } : { found: false, address: a }),
      },
      locked: (id, a) => how(id, a),
    });
    const s = b.listen(0);
    await new Promise((r) => {
      s.once('listening', r);
    });
    const ask = async (address) =>
      (
        await fetch(`http://127.0.0.1:${s.address().port}/api/check`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ address }),
        })
      ).json();
    try {
      const r = await ask(MEME);
      assert.ok(r.locked && r.locked.share > 0 && r.locked.count > 0 && r.locked.n > 0);
      assert.equal((await ask('nothing')).locked, undefined);
      how = async () => {
        throw new Error('silent');
      };
      assert.deepEqual(await ask(MEME), { found: true, address: MEME, chainId: ID, level: 'ok', notes: [] });
      how = async () => null;
      assert.equal((await ask(MEME)).locked, undefined);
    } finally {
      s.closeAllConnections();
      s.close();
    }
  });
});
