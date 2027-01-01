'use strict';
// Pacts (lib/pacts.js, evm/src/pacts), on a local chain: ANVIL_URL=http://127.0.0.1:8645 node --test test/pacts.test.js   (after: cd evm && forge build)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { ethers } = require('ethers');
const URL_ = process.env.ANVIL_URL || 'http://127.0.0.1:8545';
const RPC = require('../lib/rpc');
const S = require('../lib/security');
const P = require('../public/js/pactlib');
const { open } = require('../lib/db');
const { makeChain, loadKeys } = require('../lib/xpay/chain');
const { mountPacts } = require('../lib/pacts');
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
const rnd = () => ethers.hexlify(ethers.randomBytes(32));
const I = Object.fromEntries(Object.entries(P.ABI).map(([k, v]) => [k, new ethers.Interface(v)]));

test('what the pages know is what the contracts say', () => {
  const M = {
    factory: 'FortPacts',
    bond: 'FortBond',
    legacy: 'FortLegacy',
    deal: 'FortDeal',
    goal: 'FortGoal',
    hold: 'FortHold',
    circle: 'FortCircle',
  };
  for (const [k, n] of Object.entries(M)) {
    const real = new ethers.Interface(art(`${n}.sol`, n).abi);
    I[k].forEachFunction((f) => {
      const r = real.getFunction(f.selector);
      assert.ok(r, `${k}.${f.name}`);
      assert.equal(f.outputs.map((o) => o.format()).join(), r.outputs.map((o) => o.format()).join(), `${k}.${f.name}`);
    });
  }
  const seen = new Set();
  for (const n of [...Object.values(M), 'Pact']) for (const x of art(`${n}.sol`, n).abi) if (x.type === 'error') seen.add(x.name);
  for (const e of seen) assert.ok(I.factory.getError(e), `the page has no word for ${e}`);
  assert.deepEqual(P.parts([33.33, 33.33, 33.34]), [3333, 3333, 3334]);
  assert.equal(P.parts([50, 49]), null);
  for (const l of P.LANGS) {
    const x = P.terms(l, ethers.ZeroAddress, 0);
    assert.ok(x.points.length === 4 && x.points.every((y) => x.text.includes(y)) && x.text.includes(`pacts-${P.VERSION}-${l}`));
  }
});

test('pacts, on a chain', async (t) => {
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
  const meme = await make('Pacts.t.sol', 'Coin');
  const MEME = await meme.getAddress();
  const till = ethers.Wallet.createRandom().address;
  const ours = ethers.Wallet.createRandom().address;
  const models = [];
  for (const n of ['FortBond', 'FortLegacy', 'FortDeal', 'FortGoal', 'FortHold', 'FortCircle'])
    models.push(await (await make(`${n}.sol`, n, ...(['FortDeal', 'FortGoal'].includes(n) ? [ours] : []))).getAddress());
  const shop = await make('FortPacts.sol', 'FortPacts', models);
  const shopAt = await shop.getAddress();
  let at = shopAt;
  const net = { id: ID, name: 'Local', symbol: 'ETH', rpc: URL_, tokens: [], explorer: 'https://example.org' };
  const chainById = (id) => (Number(id) === ID ? net : null);
  const clock = { ms: Date.now() };
  const now = () => clock.ms;
  const chain = makeChain({ chainById, contracts: {}, keys: loadKeys(null), RPC, coinUsd: async () => 30, tick: 100 });
  await raw('anvil_setBalance', [chain.relayer, ethers.toBeHex(eth('1'))]);
  const db = open(':memory:');
  let me = null;
  const told = [];
  const fares = {
    fare: async (req, id, what) => ({
      ...(await fares.ways(id)),
      ...(fares.till ? { counter: what, ...(fares.till.has(req.account.id, what) ? { ticket: true } : {}) } : {}),
    }),
    ways: async () => ({ usd: 4, to: till, ways: [{ token: USD, symbol: 'USDC', decimals: 6, raw: '4000000', usd: 4, off: 0 }] }),
    moneyOn: (id) =>
      id === ID
        ? [
            { token: 'native', symbol: 'ETH', decimals: 18 },
            { token: USD, symbol: 'USDC', decimals: 6 },
          ]
        : [],
    NOPAY: { unknown: 'no price' },
    OFF: 0.9,
    to: till,
  };
  const app = express();
  app.use(express.json());
  const mount = (env = {}, more = {}) => {
    const a = express();
    return [
      a,
      mountPacts(a, {
        db,
        needUser: (req, res, next) => {
          if (!me) return res.status(401).json({ error: 'no' });
          req.account = me.row;
          req.user = me.row;
          return next();
        },
        fail: (r, s, m) => r.status(s).json({ error: m }),
        limiter: () => ({ check: () => true, hit: () => {} }),
        RPC,
        chain,
        chainById,
        coinUsd: async () => 30,
        fares,
        tell: async (u, code, d, link) => {
          told.push({ u, code, d, link });
        },
        admins: () => [999],
        ip: () => 'x',
        env: { PACTS_DEBUG: process.env.PACTS_DEBUG, PACTS: JSON.stringify({ [ID]: shopAt }), ...env },
        now,
        ...more,
        noTimers: true,
      }),
    ];
  };
  let [cur, M] = mount();
  app.use((req, res, next) => {
    if (/^\/api\/pact\//.test(req.url)) req.account = me ? me.row : undefined;
    return cur(req, res, next);
  });
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => srv.close());
  const call = async (m, u, b) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${u}`, {
      method: m,
      headers: { 'content-type': 'application/json' },
      body: b ? JSON.stringify(b, (k, v) => (typeof v === 'bigint' ? String(v) : v)) : undefined,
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
  const person = async (email) => {
    const w = ethers.Wallet.createRandom().connect(p);
    const id = Number(
      db
        .prepare(
          "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at) VALUES (?, 's', 'h', ?, '{}', 1, 1)"
        )
        .run(email, w.address).lastInsertRowid
    );
    await raw('anvil_setBalance', [w.address, ethers.toBeHex(eth('50'))]);
    await (await dollar.mint(w.address, usd(1000))).wait();
    return { w, id, row: { id, email, address: w.address } };
  };
  const time = async () => Number((await p.getBlock('latest')).timestamp);
  const pass = async (s) => {
    await raw('evm_increaseTime', [s]);
    await raw('evm_mine');
    clock.ms = (await time()) * 1000;
  };
  const news = async () => {
    told.length = 0;
    await M.tick(true);
    return told.map((x) => [x.u, x.code]);
  };
  const sorted = (l) => l.map((x) => x.join()).sort();
  clock.ms = (await time()) * 1000;
  const sign = (who) =>
    as(who, async () =>
      call('POST', '/api/pacts/agree', {
        lang: 'en',
        at: now(),
        signature: await who.w.signMessage(P.terms('en', who.w.address, now()).text),
      })
    );
  const [anna, bob, eve, zoe] = [await person('anna'), await person('bob'), await person('eve'), await person('zoe')];
  /** what the page does to open one */
  async function start(
    who,
    type,
    rules,
    { money = P.COIN, amount = 0n, pay = true, name = 'Anna', note = null, quiet = false, more = {} } = {}
  ) {
    told.length = 0;
    const price = pay ? [USD, usd(4), till] : [P.COIN, 0n, P.COIN];
    await (await dollar.connect(who.w).approve(at, usd(4) + (P.same(money, USD) ? amount : 0n))).wait();
    const tx = await who.w.populateTransaction({
      to: at,
      data: I.factory.encodeFunctionData('open', [P.TYPES[type], money, amount, P.encode(ethers, type, rules), rnd(), price]),
      value: P.same(money, P.COIN) ? amount : 0n,
    });
    const s = await who.w.signTransaction(tx);
    const hash = ethers.keccak256(s);
    const r = await as(who, () =>
      call('POST', '/api/pacts', { chainId: ID, type, hash, name, note, quiet, pay: { token: USD, raw: '4000000' }, ...more })
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await (await p.broadcastTransaction(s)).wait();
    await M.tick(true);
    const v = await see(who, r.body.id);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.ok(v.body.s, 'the state is read');
    return v.body;
  }
  const see = (who, id) => as(who, () => call('GET', `/api/pacts/${id}?fresh=1`));
  const act = (type, v, who) =>
    P.actions(type, v.s, (v.yours.find((x) => P.same(x.address, who.w.address)) || { y: {} }).y, v.now, who.w.address);
  const fmt = { money: 0, thing: 1, day: (s) => `D${s}`, amount: (r) => `${r}` };
  /** presses a button of the page: the action has to be offered, and the network has to accept it */
  async function press(who, id, action, args = []) {
    const v = (await see(who, id)).body;
    const a = act(v.type, v, who).find((x) => x.id === action);
    assert.ok(a, `${action} is not offered: ${act(v.type, v, who).map((x) => x.id)}`);
    const ap =
      a.approve ||
      (a.approveAsked
        ? { token: a.approveAsked, raw: args[0] }
        : a.pays && !P.same(v.s.token, P.COIN)
          ? { token: v.s.token, raw: args[0] }
          : null);
    if (ap) await (await dollar.attach(ap.token).connect(who.w).approve(v.address, ap.raw)).wait();
    const value = a.value ? BigInt(a.value) : a.pays && P.same(v.s.token, P.COIN) ? args[0] : 0n;
    await (
      await who.w.sendTransaction({ to: v.address, data: I[P.kindOf(v.type)].encodeFunctionData(a.fn, [...a.args, ...args]), value })
    ).wait();
    return (await see(who, id)).body;
  }
  const ids = (who, v) => act(v.type, v, who).map((x) => x.id);
  const cash = (who) => dollar.balanceOf(who.w.address);

  await t.test('the risk is signed first; a false price or a false pact stays unknown', async () => {
    assert.equal((await as(anna, () => call('POST', '/api/pacts', { chainId: ID, type: 'deal', hash: rnd(), name: 'Anna' }))).status, 403);
    assert.equal(
      (
        await as(anna, async () =>
          call('POST', '/api/pacts/agree', {
            lang: 'en',
            at: now(),
            signature: await bob.w.signMessage(P.terms('en', anna.w.address, now()).text),
          })
        )
      ).status,
      400
    );
    for (const x of [anna, bob, eve]) assert.equal((await sign(x)).status, 200);
    for (const [b, s] of [
      [{ type: 'nothing' }, 400],
      [{ name: '' }, 400],
      [{ name: 'Fort Wallet support' }, 400],
      [{ note: 'see www.evil.com' }, 400],
      [{ pay: { token: USD, raw: '3999999' } }, 409],
      [{ pay: null }, 409],
      [{ hash: '0x12' }, 400],
    ])
      assert.equal(
        (
          await as(anna, () =>
            call('POST', '/api/pacts', { chainId: ID, type: 'deal', hash: rnd(), name: 'Anna', pay: { token: USD, raw: '4000000' }, ...b })
          )
        ).status,
        s,
        JSON.stringify(b)
      );
    const c = (await as(anna, () => call('GET', '/api/pacts'))).body;
    assert.deepEqual([c.on, c.canOpen, c.types.length, c.most, c.networks[0].factory], [true, true, 7, 400, shopAt]);
    const q = (await as(anna, () => call('GET', `/api/pacts/token?chain=${ID}&address=${MEME}&wallets=${anna.w.address}`))).body;
    assert.equal(q.token, MEME);
    assert.equal(q.balances[P.low(anna.w.address)], '0');
    assert.equal((await as(anna, () => call('GET', `/api/pacts/token?chain=${ID}&address=${bob.w.address}`))).status, 404);
    const v = await start(
      anna,
      'deal',
      { seller: bob.w.address, judge: null, by: (await time()) + 5 * DAY, review: 2 * DAY },
      { money: USD, amount: usd(10), pay: false }
    );
    assert.equal(v.unpaid, true);
    assert.equal((await see(bob, v.id)).status, 404, 'opened without its price: nobody else hears of it');
    assert.equal((await call('GET', `/api/pact/${v.id}`)).status, 404);
    assert.equal(told.length, 0);
    await press(anna, v.id, 'pay');
    const lost = await as(anna, () =>
      call('POST', '/api/pacts', { chainId: ID, type: 'deal', hash: rnd(), name: 'Anna', pay: { token: USD, raw: '4000000' } })
    );
    clock.ms += 2 * 3600_000;
    await M.tick(true);
    assert.equal((await see(anna, lost.body.id)).status, 404, 'a transaction that never came is forgotten');
    clock.ms = (await time()) * 1000;
  });
  await t.test('paid when it is done: said done, an objection, a decision', async () => {
    let v = await start(
      anna,
      'deal',
      { seller: bob.w.address, judge: eve.w.address, by: (await time()) + 5 * DAY, review: 2 * DAY },
      { money: USD, amount: usd(100), note: 'A logo' }
    );
    assert.deepEqual(
      told.map((x) => [x.u, x.code, x.d.title]),
      [
        [bob.id, 'pact_named', 'A logo'],
        [eve.id, 'pact_named', 'A logo'],
      ]
    );
    assert.equal((await see(zoe, v.id)).status, 404);
    const pub = (await call('GET', `/api/pact/${v.id}`)).body;
    assert.ok(!/0x/.test(JSON.stringify(pub)), 'the link says who asks, never who is named');
    const b = (await see(bob, v.id)).body;
    assert.deepEqual(ids(bob, b), ['done', 'give', 'propose']);
    assert.deepEqual(ids(anna, v), ['pay', 'propose']);
    assert.deepEqual(ids(eve, b), []);
    assert.equal((await as(bob, () => call('GET', '/api/pacts'))).body.forMe.length, 1);
    v = await press(bob, v.id, 'done');
    assert.deepEqual(await news(), [[anna.id, 'pact_done']]);
    assert.deepEqual(await news(), [], 'told once');
    v = (await see(anna, v.id)).body;
    assert.deepEqual(ids(anna, v), ['pay', 'object', 'propose']);
    v = await press(anna, v.id, 'object');
    assert.deepEqual((await news()).map((x) => x[0]).sort(), [bob.id, eve.id].sort());
    assert.deepEqual(ids(eve, (await see(eve, v.id)).body), ['decide']);
    const before = await cash(bob);
    const mine = await dollar.balanceOf(ours);
    v = await press(eve, v.id, 'decide', [usd(40)]);
    assert.equal((await cash(bob)) - before, usd(39.8), 'forty, less 0.5 %');
    assert.equal((await dollar.balanceOf(ours)) - mine, usd(0.2));
    assert.equal(v.s.state, 3);
    assert.equal(P.story('deal', v.s, v.now, fmt).level, 'end');
    assert.deepEqual(
      (await news()).map((x) => x[1]),
      ['pact_closed', 'pact_closed']
    );
    v = await start(
      anna,
      'deal',
      { seller: bob.w.address, judge: null, by: (await time()) + 5 * DAY, review: 2 * DAY },
      { amount: eth('1') }
    );
    await pass(6 * DAY);
    assert.deepEqual(await news(), [[anna.id, 'pact_back']]);
    v = (await see(anna, v.id)).body;
    assert.deepEqual(ids(anna, v), ['pay', 'back', 'propose']);
    assert.deepEqual(ids(bob, (await see(bob, v.id)).body), ['give', 'propose']);
    await press(anna, v.id, 'back');
  });
  await t.test('an inheritance: reminders, then the heirs; quiet if one wants it', async () => {
    let v = await start(
      anna,
      'legacy',
      { heirs: [bob.w.address, eve.w.address], parts: [7500, 2500], silence: 180 * DAY },
      { amount: eth('2'), quiet: true, more: { labels: { [bob.w.address]: 'My brother' } } }
    );
    assert.ok(!told.some((x) => x.code === 'pact_named'), 'the heirs do not know');
    assert.equal(v.names[P.low(bob.w.address)], 'My brother');
    await (await dollar.connect(anna.w).transfer(v.address, usd(100))).wait();
    v = (await see(anna, v.id)).body;
    assert.deepEqual(
      v.s.things.map((x) => [x.symbol, x.held]),
      [
        ['ETH', String(eth('2'))],
        ['USDC', String(usd(100))],
      ]
    );
    assert.deepEqual(ids(anna, v), ['here', `back-${P.COIN}`, `back-${P.low(USD)}`]);
    assert.deepEqual(ids(bob, (await see(bob, v.id)).body), []);
    await pass(151 * DAY);
    assert.deepEqual(await news(), [[anna.id, 'pact_alive']]);
    assert.deepEqual(await news(), []);
    await pass(23 * DAY);
    assert.deepEqual(await news(), [[anna.id, 'pact_alive']]);
    assert.equal(told[0].d.days, 6);
    await press(anna, v.id, 'here');
    assert.deepEqual(await news(), []);
    await pass(181 * DAY);
    assert.deepEqual(
      (await news()).map((x) => x[1]),
      ['pact_open', 'pact_open']
    );
    v = (await see(bob, v.id)).body;
    assert.deepEqual(ids(bob, v), [`inherit-${P.COIN}`, `inherit-${P.low(USD)}`]);
    const c = await cash(bob);
    v = await press(bob, v.id, `inherit-${P.low(USD)}`);
    assert.equal((await cash(bob)) - c, usd(75));
    assert.deepEqual(ids(anna, (await see(anna, v.id)).body), [], 'it is an inheritance now');
    v = await press(eve, v.id, `inherit-${P.COIN}`);
    assert.equal(v.s.things.find((x) => x.symbol === 'ETH').held, String(eth('1.5')));
  });
  await t.test('a bond: the broken promise is written by the site itself, and the holders take their share', async () => {
    await (await meme.mint(anna.w.address, eth('100'))).wait();
    await (await meme.mint(bob.w.address, eth('300'))).wait();
    const end = (await time()) + 30 * DAY;
    let v = await start(
      anna,
      'bond',
      { project: MEME, wallets: [], keep: [{ token: MEME, least: eth('80') }], until: end },
      { money: USD, amount: usd(100) }
    );
    assert.equal(v.thing.symbol, 'MEME', 'the name that this token gives itself');
    assert.equal(v.thing.sure, false);
    const open_ = (await call('GET', `/api/pact/${v.id}`)).body;
    assert.equal(open_.s.isKept, true);
    assert.ok(P.story('bond', open_.s, open_.now, fmt).lines[0].includes(String(end) === '' ? '' : `D${end}`));
    assert.equal(open_.hash, undefined);
    assert.deepEqual(ids(anna, v), ['longer']);
    assert.deepEqual(ids(bob, (await see(bob, v.id)).body), []);
    await as(bob, () => call('POST', `/api/pacts/${v.id}/keep`, {}));
    await (await meme.connect(anna.w).transfer(eve.w.address, eth('30'))).wait();
    assert.ok(ids(zoe, (await see(zoe, v.id)).body).includes('break'), 'anyone can');
    await news();
    await new Promise((r) => {
      setTimeout(r, 400);
    });
    v = (await see(bob, v.id)).body;
    assert.ok(v.s.brokenAt > 0, 'written by the site');
    assert.deepEqual(
      sorted(await news()),
      sorted([
        [anna.id, 'pact_broken'],
        [bob.id, 'pact_broken'],
      ])
    );
    const c = await cash(bob);
    assert.deepEqual(ids(bob, v), ['redeem']);
    await press(bob, v.id, 'redeem', [eth('300')]);
    assert.equal((await cash(bob)) - c, usd(75));
    assert.deepEqual(await news(), []);
  });
  await t.test('a pot: given, kept on the page of who gave, missed, taken back', async () => {
    let v = await start(
      anna,
      'goal',
      { to: zoe.w.address, goal: usd(100), until: (await time()) + 10 * DAY },
      { money: USD, amount: usd(10), note: 'A new roof' }
    );
    assert.deepEqual(
      told.map((x) => [x.u, x.code]),
      [[zoe.id, 'pact_named']]
    );
    await press(bob, v.id, 'give', [usd(20)]);
    await as(bob, () => call('POST', `/api/pacts/${v.id}/keep`, {}));
    assert.equal((await as(bob, () => call('GET', '/api/pacts'))).body.forMe.filter((x) => x.type === 'goal').length, 1);
    await pass(11 * DAY);
    assert.deepEqual(
      sorted(await news()),
      sorted([
        [anna.id, 'pact_back'],
        [bob.id, 'pact_back'],
      ])
    );
    const c = await cash(bob);
    v = await press(bob, v.id, 'refund');
    assert.equal((await cash(bob)) - c, usd(20));
    assert.deepEqual(ids(bob, v), []);
    v = await start(anna, 'goal', { to: anna.w.address, goal: eth('1'), until: (await time()) + 10 * DAY }, {});
    await press(eve, v.id, 'give', [eth('1')]);
    assert.deepEqual(await news(), [[anna.id, 'pact_goal']]);
    assert.deepEqual(
      act('goal', (await see(anna, v.id)).body, anna).find((x) => x.id === 'collect').gives,
      { raw: String(eth('0.995')), unit: 'money' },
      'the button says what arrives'
    );
    v = await press(anna, v.id, 'collect');
    assert.equal(await p.getBalance(ours), eth('0.005'));
    assert.equal(v.s.part, 50);
    assert.equal(v.s.held, '0');
    await as(bob, () => call('POST', `/api/pacts/${v.id}/keep`, { hide: true }));
    for (const x of [bob, eve, zoe]) await as(x, () => call('POST', `/api/pacts/${v.id}/report`, {}));
    assert.equal((await call('GET', `/api/pact/${v.id}`)).body.reported, true);
    assert.ok(told.some((x) => x.u === 999 && x.code === 'pact_reported'));
    M.silence(v.id);
    assert.equal((await call('GET', `/api/pact/${v.id}`)).body.name, 'Someone');
  });
  await t.test('hold: a reward for those who stay, a penalty for those who leave', async () => {
    let v = await start(
      anna,
      'reward',
      { kept: MEME, from: (await time()) + 3 * DAY, until: (await time()) + 33 * DAY, penalty: 0, least: 0n },
      { money: USD, amount: usd(60) }
    );
    await (await meme.mint(bob.w.address, eth('10'))).wait();
    await (await meme.mint(eve.w.address, eth('20'))).wait();
    await press(bob, v.id, 'enter', [eth('10')]);
    await press(eve, v.id, 'enter', [eth('20')]);
    await as(bob, () => call('POST', `/api/pacts/${v.id}/keep`, {}));
    await pass(4 * DAY);
    v = (await see(bob, v.id)).body;
    assert.deepEqual(ids(bob, v), ['quit']);
    assert.equal(v.s.people, 2);
    await pass(30 * DAY);
    assert.deepEqual(
      sorted(await news()),
      sorted([
        [anna.id, 'pact_end'],
        [bob.id, 'pact_end'],
      ])
    );
    const c = await cash(bob);
    await press(bob, v.id, 'finish');
    assert.equal((await cash(bob)) - c, usd(20));
    v = await start(
      anna,
      'challenge',
      { kept: MEME, from: (await time()) + 3 * DAY, until: (await time()) + 33 * DAY, penalty: 1000, least: eth('1') },
      {}
    );
    await press(bob, v.id, 'enter', [eth('10')]);
    await press(eve, v.id, 'enter', [eth('20')]);
    await pass(4 * DAY);
    const m0 = await meme.balanceOf(eve.w.address);
    await press(eve, v.id, 'quit');
    assert.equal((await meme.balanceOf(eve.w.address)) - m0, eth('18'));
    v = (await see(bob, v.id)).body;
    assert.equal(v.yours[0].y.gained, String(eth('2')));
  });
  await t.test('a savings circle: turns closed by the site, reminders, one who forgets', async () => {
    const from = (await time()) + 2 * DAY;
    let v = await start(
      anna,
      'circle',
      { members: [bob.w.address, eve.w.address, zoe.w.address], each: usd(10), deposit: usd(20), period: 7 * DAY, from },
      { money: USD, note: 'Friends' }
    );
    assert.equal(told.filter((x) => x.code === 'pact_named').length, 3);
    for (const x of [bob, eve, zoe]) await press(x, v.id, 'join');
    assert.deepEqual(ids(bob, (await see(bob, v.id)).body), ['quit']);
    await pass(2 * DAY + 10);
    assert.deepEqual(
      sorted(await news()),
      sorted([
        [eve.id, 'pact_pay'],
        [zoe.id, 'pact_pay'],
      ])
    );
    await press(eve, v.id, 'pay-0');
    await press(zoe, v.id, 'pay-0');
    await news();
    await new Promise((r) => {
      setTimeout(r, 400);
    });
    v = (await see(bob, v.id)).body;
    assert.equal(v.s.next, 1, 'closed by the site as soon as everyone has paid');
    assert.ok(ids(bob, v).includes('withdraw'));
    assert.ok((await news()).some(([u, c]) => u === bob.id && c === 'pact_turn'));
    const c = await cash(bob);
    await press(bob, v.id, 'withdraw');
    assert.equal((await cash(bob)) - c, usd(20));
    await press(zoe, v.id, 'pay-1');
    await pass(14 * DAY);
    await news();
    await new Promise((r) => {
      setTimeout(r, 400);
    });
    v = (await see(eve, v.id)).body;
    assert.equal(v.s.next, 2);
    assert.equal(v.s.members[0].left, String(usd(10)), 'Bob forgot: taken from his deposit');
    assert.equal(v.s.members[1].owed, String(usd(20)));
    await pass(8 * DAY);
    await news();
    await new Promise((r) => {
      setTimeout(r, 400);
    });
    v = (await see(zoe, v.id)).body;
    assert.equal(v.s.next, 3);
    for (const x of [eve, zoe]) await press(x, v.id, 'withdraw');
    v = (await see(bob, v.id)).body;
    assert.equal(v.s.held, v.s.members[0].left);
    assert.ok((await news()).every(([, c2]) => ['pact_turn', 'pact_end'].includes(c2)));
  });
  await t.test(
    'the first contracts, without our part: the pacts opened there go on as they were, also the one that was on its way',
    async () => {
      const MAKER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
      const salt = ethers.encodeBytes32String('FortPacts 1');
      const old = [];
      for (const line of fs
        .readFileSync(path.join(__dirname, '..', '..', 'evm', 'pacts-code-1.txt'), 'utf8')
        .trim()
        .split('\n')) {
        let [n, c] = line.split(' ');
        if (n === 'FortPacts') c = ethers.concat([c, ethers.AbiCoder.defaultAbiCoder().encode(['address[]'], [old])]);
        await (await boss.sendTransaction({ to: MAKER, data: ethers.concat([salt, c]) })).wait();
        old.push(ethers.getCreate2Address(MAKER, salt, ethers.keccak256(c)));
      }
      assert.equal(old.at(-1), P.FIRST, 'the address that is on the real networks');
      const was = [cur, M];
      assert.equal((await as(anna, () => call('GET', '/api/pacts'))).body.networks[0].part, 50);
      [cur, M] = mount({ PACTS: JSON.stringify({ [ID]: P.FIRST }) });
      at = P.FIRST;
      assert.equal((await as(anna, () => call('GET', '/api/pacts'))).body.networks[0].part, 0);
      const rules = async () => ({ seller: bob.w.address, judge: null, by: (await time()) + 5 * DAY, review: 2 * DAY });
      let v = await start(anna, 'deal', await rules(), { money: USD, amount: usd(50) });
      assert.equal(v.s.part, 0);
      assert.match(act('deal', v, anna).find((x) => x.id === 'pay').note, /everything at once/);
      const c = await cash(bob);
      const mine = await dollar.balanceOf(ours);
      await press(anna, v.id, 'pay');
      assert.equal((await cash(bob)) - c, usd(50), 'the whole price');
      assert.equal(await dollar.balanceOf(ours), mine);
      [cur, M] = was;
      v = await start(anna, 'deal', await rules(), { money: USD, amount: usd(20) });
      assert.equal(v.s.part, 0, 'sent to the first address, seen after the change');
      at = shopAt;
      await press(anna, v.id, 'pay');
      v = await start(anna, 'deal', await rules(), { money: USD, amount: usd(20) });
      assert.equal(v.s.part, 50);
      assert.match(act('deal', v, anna).find((x) => x.id === 'pay').note, /less 0\.5%/);
      await press(bob, v.id, 'done');
      await pass(3 * DAY);
      v = (await see(bob, v.id)).body;
      assert.deepEqual(act('deal', v, bob).find((x) => x.id === 'collect').gives, { raw: String(usd(19.9)), unit: 'money' });
      const d = await cash(bob);
      await press(bob, v.id, 'collect');
      assert.equal((await cash(bob)) - d, usd(19.9));
      await news();
    }
  );
  await t.test('paid beforehand at the counter: a ticket instead of the price, once', async () => {
    const stub = () => {
      const s = {
        left: 1,
        used: [],
        given: [],
        free: false,
        has: () => s.left,
        gift: () => s.free,
        use: (u, w, k) => {
          if (s.used.includes(`${w} ${k}`)) return true;
          if (!s.left) return false;
          s.left -= 1;
          s.used.push(`${w} ${k}`);
          return true;
        },
        back: (u, w, k) => {
          s.given.push(`${w} ${k}`);
          s.left += 1;
          return 1;
        },
      };
      return s;
    };
    const T = stub();
    fares.till = T;
    const old = [cur, M];
    [cur, M] = mount({}, { counter: () => T });
    const h = rnd();
    const price = (await as(anna, () => call('GET', `/api/pacts/price?chain=${ID}`))).body.price;
    assert.equal(price.counter, 'pact');
    assert.equal(price.ticket, true);
    const r = await as(anna, () => call('POST', '/api/pacts', { chainId: ID, type: 'deal', hash: h, name: 'Anna', pay: { ticket: true } }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(T.used, [`pact ${ID}:${h}`]);
    assert.equal(
      (await as(anna, () => call('POST', '/api/pacts', { chainId: ID, type: 'deal', hash: rnd(), name: 'Anna', pay: { ticket: true } })))
        .status,
      409,
      'one ticket, one pact'
    );
    db.prepare('UPDATE pacts SET at = at - 7200000 WHERE id = ?').run(r.body.id);
    await as(anna, () => call('GET', `/api/pacts/${r.body.id}`));
    assert.deepEqual(T.given, [`pact ${ID}:${h}`]);
    fares.till = null;
    [cur, M] = old;
  });
  await t.test('what can be opened is the choice of the owner of the site; the others still work', async () => {
    const list = (await as(anna, () => call('GET', '/api/pacts'))).body.mine;
    const [a, m] = [cur, M];
    [cur, M] = mount({ PACTS_TYPES: 'bond, legacy,nonsense' });
    assert.deepEqual((await as(anna, () => call('GET', '/api/pacts'))).body.types, ['bond', 'legacy']);
    assert.equal(
      (
        await as(anna, () =>
          call('POST', '/api/pacts', { chainId: ID, type: 'circle', hash: rnd(), name: 'Anna', pay: { token: USD, raw: '4000000' } })
        )
      ).status,
      400
    );
    assert.equal((await as(anna, () => call('GET', '/api/pacts'))).body.mine.length, list.length);
    [cur, M] = mount({ PACTS_OPEN: '0' });
    assert.equal((await as(anna, () => call('GET', '/api/pacts'))).body.canOpen, false);
    [cur, M] = mount({ PACTS: 'oops' });
    assert.equal((await as(anna, () => call('GET', '/api/pacts'))).body.on, false);
    [cur, M] = [a, m];
    for (const v of list)
      if (v.s) {
        const x = P.story(v.type, v.s, v.now, fmt);
        assert.ok(x.badge && x.lines.length, v.type);
        assert.ok(!/undefined|NaN|null/.test(x.lines.join()), `${v.type}: ${x.lines}`);
      }
    db.prepare('DELETE FROM users WHERE id = ?').run(anna.id);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM pacts WHERE user_id IS NOT NULL').get().n, 0);
    await M.tick(true);
  });
});
