'use strict';
// Shared pockets (lib/pockets.js, evm/src/FortPocket.sol), on a local chain: ANVIL_URL=http://127.0.0.1:8645 node --test test/pockets.test.js   (after: cd evm && forge build)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { ethers } = require('ethers');
const URL_ = process.env.ANVIL_URL || 'http://127.0.0.1:8545';
const RPC = require('../lib/rpc');
const S = require('../lib/security');
const P = require('../public/js/pocketlib');
const { open } = require('../lib/db');
const { makeChain, loadKeys } = require('../lib/xpay/chain');
const { mountPockets, factories, GAS } = require('../lib/pockets');
const ID = 31337;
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
const ABI = new ethers.Interface(P.ABI);

test('the list that someone types or pastes', () => {
  const [a, b, c] = [1, 2, 3].map(() => ethers.Wallet.createRandom().address);
  const l = P.readList(`${a}  20  Marie\n\n${b};12,5;Paul Martin\r\n  0.5 ${c}\n${a}\nnot an address\n${b} 20 USDG`);
  assert.deepEqual(l, [
    { address: a, amount: '20', label: 'Marie' },
    { address: b, amount: '12,5', label: 'Paul Martin' },
    { address: c, amount: '0.5', label: '' },
    { address: a, amount: '', label: '' },
    { address: 'not an address', amount: '', label: '' },
    { address: b, amount: '20', label: '' },
  ]);
  const no = (x, o) => assert.ok(P.vetAddress(ethers, x, o), x);
  assert.equal(P.vetAddress(ethers, a), null);
  assert.equal(P.vetAddress(ethers, a.toLowerCase()), null);
  no('0x12');
  no('');
  no(ethers.ZeroAddress);
  no('0x000000000000000000000000000000000000dEaD'.replace('dEaD', '0001'));
  no(a, { known: [a.toLowerCase()] });
  no(a, { token: a });
  const wrong = a.slice(0, -1) + (a.endsWith('a') ? 'B' : 'a');
  if (wrong !== a.toLowerCase()) no(wrong);
  const w = { most: 100n, taken: 30n };
  assert.equal(P.free(w, 1000n, 5n), 70n);
  assert.equal(P.free(w, 40n, 5n), 35n);
  assert.equal(P.free(w, 4n, 5n), 0n);
  assert.equal(P.free({ most: 1n, taken: 1n }, 10n, 0n), 0n);
  assert.equal(P.need([10n, 20n], 3n), 36n);
  assert.deepEqual(factories(`{"4663":"${a.toLowerCase()}","x":"${b}","1":"0x12"}`), { 4663: a });
  assert.deepEqual(factories(''), {});
  assert.deepEqual(factories('null'), {});
  assert.deepEqual(factories('oops'), {});
});

test('shared pockets, on a chain', async (t) => {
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
  const token = await make('MockUSD3009.sol', 'MockUSD3009');
  const at = await token.getAddress();
  const shop = await make('FortPocket.sol', 'FortPockets');
  const shopAt = await shop.getAddress();
  assert.deepEqual(
    P.ABI.filter((x) => x.startsWith('error'))
      .map((x) => ABI.getError(x.slice(6, -2)).selector)
      .sort(),
    [...art('FortPocket.sol', 'FortPocket').abi, ...art('FortPocket.sol', 'FortPockets').abi]
      .filter((x) => x.type === 'error')
      .map((x) => ethers.id(`${x.name}()`).slice(0, 10))
      .filter((x, i, l) => l.indexOf(x) === i)
      .sort(),
    'the errors that the site knows are those of the contract'
  );
  const net = { id: ID, name: 'Local', symbol: 'ETH', rpc: URL_, tokens: [], explorer: 'https://example.org' };
  const clock = { t: 0 };
  const now = () => Date.now() + clock.t;
  const price = { usd: 30 };
  /* a local chain asks 1 gwei: at this price, cents */ const bnb = {
    id: 56,
    name: 'BNB Chain',
    symbol: 'BNB',
    rpc: URL_,
    tokens: [],
    explorer: 'https://example.org',
  };
  const chainById = (id) => (Number(id) === ID ? net : Number(id) === 56 ? bnb : null);
  const chain = makeChain({ chainById, contracts: {}, keys: loadKeys(null), RPC, coinUsd: async () => price.usd, tick: 100 });
  await raw('anvil_setBalance', [chain.relayer, ethers.toBeHex(eth('0.1'))]);
  const db = open(':memory:');
  const app = express();
  app.use(express.json());
  let me = null;
  let fortNow = null;
  const told = [];
  const box = ethers.Wallet.createRandom().address;
  const mount = (env = {}, more = {}) => {
    const a = express();
    a.use(express.json());
    const m = mountPockets(a, {
      db,
      needUser: (req, res, next) => {
        if (!me) return res.status(401).json({ error: 'no' });
        req.account = me.row;
        req.user = me.row;
        next();
        return undefined;
      },
      fail: (r, s, m2) => r.status(s).json({ error: m2 }),
      limiter: S.limiter,
      RPC,
      chain,
      chainById,
      coinUsd: async () => price.usd,
      core: {
        [ID]: [
          { address: at, symbol: 'USDC', decimals: 6 },
          { address: shopAt, symbol: 'WETH', decimals: 18 },
        ],
      },
      tell: async (...x) => {
        told.push(x);
      },
      log: () => {},
      isAdmin: (u) => u.email === 'owner@example.com',
      admins: () => [1],
      payee: async () => box,
      ip: () => '1.1.1.1',
      env: { POCKETS: JSON.stringify({ [ID]: shopAt }), POCKETS_PRICE_USD: '0', ...env },
      fort: async () => fortNow,
      now,
      noTimers: true,
      ...more,
    });
    a.get(
      '/public/:id',
      (req, res, next) => {
        req.account = me && me.row;
        next();
      },
      (req, res) => res.end()
    );
    return [a, m];
  };
  let [cur, M] = mount({});
  app.use((req, res, next) => {
    if (/^\/api\/pocket\//.test(req.url)) req.account = me ? me.row : undefined;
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
  const add = db.prepare(
    "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, parent_id, wallet_ref, wallet_no, wallet_kind, label) VALUES (?, 's', 'h', ?, '{}', 1, 1, ?, ?, ?, ?, ?)"
  );
  /** an account, with as many imported wallets as one likes */
  const person = async (email, { extra = 0, coin = '0' } = {}) => {
    const w = ethers.Wallet.createRandom();
    const id = Number(add.run(email, w.address, null, null, null, null, null).lastInsertRowid);
    if (coin !== '0') await raw('anvil_setBalance', [w.address, ethers.toBeHex(eth(coin))]);
    const who = { w, id, wallets: [w], row: { id, email, address: w.address } };
    for (let i = 0; i < extra; i += 1) bring(who, ethers.Wallet.createRandom());
    return who;
  };
  const bring = (who, w, label = null) => {
    const n = who.wallets.length;
    add.run(`${w.address}@wallet`, w.address, who.id, String(n).padStart(8, '0'), n, 'evm', label);
    who.wallets.push(w);
    return w;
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
  /** what the page does to open one: the words first, then the transaction */
  async function start(
    who,
    {
      dollars = false,
      amount,
      list,
      most,
      back = 0,
      feeMost = dollars ? usd(0.4) : eth('0.01'),
      name = 'Paul',
      note = 'Holidays',
      labels = {},
      tell = true,
    }
  ) {
    const signer = who.w.connect(p);
    const tx = {
      to: shopAt,
      data: ABI.encodeFunctionData('open', [dollars ? at : P.COIN, back, feeMost, list, most, rnd()]),
      value: dollars ? 0n : amount,
      chainId: ID,
      ...(await p.getFeeData().then((f) => ({ maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }))),
      nonce: await p.getTransactionCount(who.w.address, 'pending'),
      gasLimit: 6_000_000n,
      type: 2,
    };
    const s = await signer.signTransaction(tx);
    const hash = ethers.Transaction.from(s).hash;
    const r = await as(who, () => call('POST', '/api/pockets', { chainId: ID, hash, name, note, labels }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sent = await p.broadcastTransaction(s);
    const rc = await sent.wait();
    const pocket = rc.logs
      .map((l) => {
        try {
          return ABI.parseLog(l);
        } catch {
          return null;
        }
      })
      .find((x) => x && x.name === 'Opened').args.pocket;
    if (dollars && amount) await (await token.mint(pocket, amount)).wait();
    if (tell) await M.tick();
    return { id: r.body.id, at: pocket, hash };
  }
  /** what the page does with the text of the test version */
  const sign = async (who, { lang = 'en', at = now(), key = who.w, address = who.w.address } = {}) =>
    as(who, async () =>
      call('POST', '/api/pockets/agree', { lang, at, signature: await key.signMessage(P.terms(lang, address, at).text) })
    );
  const see = async (who, id, fresh = true) => as(who, () => call('GET', `/api/pockets/${id}${fresh ? '?fresh=1' : ''}`));
  /** what the page does to take money: one request for each wallet */
  async function orders(who, id, plan, change = {}) {
    const v = (await see(who, id)).body;
    const { fee, feeTo } = { ...v.terms, ...change };
    const out = [];
    for (const [w, amount] of plan) {
      const y = v.yours.find((x) => x.address === w.address) || { count: 0 };
      const o = {
        wallet: w.address,
        amount,
        fee: BigInt(fee),
        feeTo,
        count: BigInt(change.count ?? y.count),
        deadline: (change.now ?? v.terms.now) + P.LIFE,
      };
      out.push({
        wallet: o.wallet,
        amount: String(amount),
        fee: String(fee),
        feeTo,
        deadline: o.deadline,
        signature: await (change.key || w).signTypedData(P.domain(change.chain ?? ID, change.pocket || v.address), P.TYPES, o),
      });
    }
    return out;
  }
  const take = async (who, id, plan, change) => {
    const o = await orders(who, id, plan, change);
    return as(who, () => call('POST', `/api/pockets/${id}/take`, { orders: o }));
  };
  const bal = (a) => p.getBalance(a);
  const cash = (a) => token.balanceOf(a);
  const owner = await person('owner@example.com', { coin: '5' });
  const anna = await person('anna@example.com', { extra: 4 });
  const bob = await person('bob@example.com');
  const eve = await person('eve@example.com', { coin: '1' });

  await t.test('a test version for everyone; without a factory, nothing is there; new pockets can be stopped', async () => {
    const list = await as(eve, () => call('GET', '/api/pockets'));
    const b = list.body;
    assert.deepEqual([b.canOpen, b.test, b.most, b.signed, b.account, b.evm], [true, true, 400, null, eve.w.address, true]);
    assert.deepEqual(
      b.networks,
      [
        {
          chainId: ID,
          name: 'Local',
          factory: shopAt,
          money: [
            { token: 'native', symbol: 'ETH', decimals: 18 },
            { token: at, symbol: 'USDC', decimals: 6 },
          ],
        },
      ],
      'ETH and dollars, nothing else'
    );
    assert.equal((await call('GET', '/api/pockets')).status, 401);
    const [a, m] = [cur, M];
    const [a2, m2] = mount({ POCKETS: '' });
    cur = a2;
    M = m2;
    const off = (await as(owner, () => call('GET', '/api/pockets'))).body;
    assert.deepEqual([off.on, off.canOpen, off.networks, off.mine, off.forMe], [false, false, [], [], []]);
    assert.equal((await sign(eve)).status, 400);
    const [a3] = mount({ POCKETS_OPEN: '0' });
    cur = a3;
    assert.equal((await as(eve, () => call('GET', '/api/pockets'))).body.canOpen, false);
    assert.equal((await as(owner, () => call('GET', '/api/pockets'))).body.canOpen, true, 'the owner of the site can still try');
    assert.equal((await as(eve, () => call('POST', '/api/pockets', { chainId: ID, hash: rnd(), name: 'Eve' }))).status, 403);
    assert.equal((await as(eve, () => call('GET', `/api/pockets/terms?chain=${ID}&token=native`))).status, 404);
    const [a4] = mount({ POCKETS_TEST_USD: '0' });
    cur = a4;
    const done = (await as(eve, () => call('GET', '/api/pockets'))).body;
    assert.deepEqual([done.test, done.most], [false, null], 'not a test any more');
    cur = a;
    M = m;
  });
  await t.test(
    'the risk of the test version: nothing is opened nor taken before it is read, ticked and signed by the main wallet',
    async () => {
      const no = await as(eve, () => call('POST', '/api/pockets', { chainId: ID, hash: rnd(), name: 'Eve' }));
      assert.equal(no.status, 403);
      assert.match(no.body.error, /sign it/);
      for (const [bad, why] of [
        [{ key: anna.w }, 'another key'],
        [{ address: anna.w.address }, 'the text of someone else'],
        [{ at: now() - 3600_000 }, 'an old text'],
        [{ at: now() + 3600_000 }, 'a text of tomorrow'],
      ])
        assert.equal((await sign(eve, bad)).status, 400, why);
      const other = await as(eve, async () => {
        const t0 = now();
        return call('POST', '/api/pockets/agree', {
          lang: 'en',
          at: t0,
          signature: await eve.w.signMessage(P.terms('es', eve.w.address, t0).text),
        });
      });
      assert.equal(other.status, 400, 'signed in one language, sent as another');
      for (const bad of [
        {},
        { lang: 'fr', at: now(), signature: '0x' },
        { lang: 'en', at: 'x', signature: 1 },
        { lang: 'en', at: now(), signature: '0x12' },
      ])
        assert.equal((await as(eve, () => call('POST', '/api/pockets/agree', bad))).status, 400);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM pocket_terms').get().n, 0);
      for (const [who, lang] of [
        [eve, 'en'],
        [owner, 'es'],
        [anna, 'it'],
        [bob, 'zh'],
      ]) {
        const r = await sign(who, { lang });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.ok(r.body.text.includes(who.w.address));
      }
      const row = db.prepare('SELECT * FROM pocket_terms WHERE user_id = ?').get(bob.id);
      assert.equal(ethers.verifyMessage(row.text, row.signature), bob.w.address, 'what is kept proves itself');
      assert.match(row.text, /共享口袋/);
      const mine = (await as(bob, () => call('GET', '/api/pockets'))).body.signed;
      assert.equal(mine.text, row.text);
      assert.equal((await sign(bob, { lang: 'en' })).status, 200, 'again, in another language');
      assert.equal(db.prepare('SELECT COUNT(*) n FROM pocket_terms WHERE user_id = ?').get(bob.id).n, 1);
      for (const l of P.LANGS) {
        const x = P.terms(l, eve.w.address, 0);
        assert.equal(x.points.length, 4);
        assert.ok(x.text.includes(x.accept) && x.points.every((y) => x.text.includes(y)) && x.text.includes(`(${P.VERSION}-${l})`), l);
      }
      assert.equal(P.terms('fr', eve.w.address, 0).text, P.terms('en', eve.w.address, 0).text);
    }
  );
  await t.test("what to set aside for the network fees: eight requests at today's price, five cents at least", async () => {
    for (const [tk, dec, unit] of [
      ['native', 18, price.usd],
      [at, 6, 1],
    ]) {
      const r = (await as(owner, () => call('GET', `/api/pockets/terms?chain=${ID}&token=${tk}`))).body;
      const v = (Number(r.feeMost) / 10 ** dec) * unit;
      assert.ok(v >= 0.0499 && v <= 2.001, `${tk}: ${v}`);
      assert.ok(v > r.one * 6 || v >= 1.9, `${tk}: ${v} for ${r.one} each`);
      assert.equal(r.usd, unit);
    }
    assert.equal((await as(owner, () => call('GET', `/api/pockets/terms?chain=1&token=native`))).status, 404);
    assert.equal((await as(owner, () => call('GET', `/api/pockets/terms?chain=${ID}&token=${box}`))).status, 404);
  });

  let one;
  await t.test('a pocket of coin for five wallets of the same person, and one of someone else: everyone hears of it once', async () => {
    one = await start(owner, {
      amount: eth('0.6'),
      list: [...anna.wallets.map((w) => w.address), bob.w.address],
      most: [...anna.wallets.map(() => eth('0.05')), eth('0.2')],
      labels: { [anna.w.address]: 'Anna', [eve.w.address]: 'Not on the list' },
    });
    const v = (await see(owner, one.id)).body;
    assert.equal(v.state, 'open');
    assert.equal(v.address, one.at);
    assert.equal(v.held, String(eth('0.6')));
    assert.equal(v.mine, true);
    assert.equal(v.wallets.length, 6);
    assert.equal(v.wallets[0].label, 'Anna');
    assert.deepEqual(v.yours, []);
    assert.equal(v.terms, undefined, 'none of the wallets of the owner is on it');
    assert.equal(v.symbol, 'ETH');
    assert.deepEqual(told.splice(0), [
      [anna.id, 'pocket_for', { name: 'Paul', amount: '0.25 ETH' }, '/app/pockets'],
      [bob.id, 'pocket_for', { name: 'Paul', amount: '0.2 ETH' }, '/app/pockets'],
    ]);
    await M.tick();
    assert.deepEqual(told, [], 'once');
    const a = (await as(anna, () => call('GET', '/api/pockets'))).body;
    assert.equal(a.mine.length, 0);
    assert.equal(a.forMe.length, 1);
    const y = a.forMe[0];
    assert.deepEqual(
      y.yours.map((w) => [w.address, w.ref, w.no, w.most, w.taken]),
      anna.wallets.map((w, i) => [w.address, i ? String(i).padStart(8, '0') : 'main', i || null, String(eth('0.05')), '0'])
    );
    assert.equal(y.wallets, undefined, 'the list of the others is not shown');
    assert.equal(y.count, 6);
    assert.equal(JSON.stringify(y).includes(bob.w.address), false);
    assert.equal(y.hash, undefined);
    assert.equal(y.name, 'Paul');
    assert.equal(y.note, 'Holidays');
    assert.deepEqual((await as(anna, () => call('GET', '/api/pockets/waiting'))).body.waiting, [
      { id: one.id, name: 'Paul', amount: '0.25', symbol: 'ETH' },
    ]);
    assert.deepEqual((await as(eve, () => call('GET', '/api/pockets/waiting'))).body.waiting, []);
  });
  await t.test('someone who is not on the list sees nothing of it, except the name behind the link', async () => {
    assert.equal((await see(eve, one.id)).status, 404);
    assert.equal((await as(eve, () => call('GET', '/api/pockets'))).body.forMe.length, 0);
    assert.equal((await as(eve, () => call('POST', `/api/pockets/${one.id}/hide`))).status, 404);
    assert.equal((await as(eve, () => call('POST', `/api/pockets/${one.id}/report`))).status, 404);
    assert.equal((await as(eve, () => call('POST', `/api/pockets/${one.id}/take`, { orders: [] }))).status, 404);
    me = null;
    const pub = await call('GET', `/api/pocket/${one.id}`);
    assert.deepEqual(
      pub.body,
      { id: one.id, name: 'Paul', note: 'Holidays', symbol: 'ETH', network: 'Local', test: true, reported: false, yours: false },
      'nobody on the list, no amount, no address'
    );
    assert.equal((await call('GET', '/api/pocket/2222222222222222')).status, 404);
    assert.equal((await call('GET', '/api/pocket/x')).status, 404);
    me = anna;
    assert.equal((await call('GET', `/api/pocket/${one.id}`)).body.yours, true);
    me = eve;
    assert.equal((await call('GET', `/api/pocket/${one.id}`)).body.yours, false);
    me = null;
  });
  await t.test('one wallet takes a part of it: exact, no fee for it, and the pocket pays the site back', async () => {
    const before = await bal(chain.relayer);
    const [w] = anna.wallets;
    const v = (await see(anna, one.id)).body;
    assert.equal(v.terms.feeTo, chain.relayer);
    const r = await take(anna, one.id, [[w, eth('0.02')]]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rc = await p.waitForTransaction(r.body.hash);
    assert.equal(rc.status, 1);
    assert.ok(rc.gasUsed < GAS, `gas ${rc.gasUsed}`);
    assert.equal(await bal(w.address), eth('0.02'));
    assert.equal(await p.getTransactionCount(w.address), 0, 'it never sent anything itself');
    const after = await bal(chain.relayer);
    assert.ok(after >= before - eth('0.00001'), `the site is paid back: ${before} -> ${after}`);
    assert.equal(await bal(one.at), eth('0.6') - eth('0.02') - BigInt(v.terms.fee));
    await M.tick();
    assert.deepEqual(told.splice(0), [[owner.id, 'pocket_took', { name: 'Anna', amount: '0.02 ETH' }, '/app/pockets']]);
    const row = db.prepare('SELECT * FROM pocket_takes WHERE hash = ?').get(r.body.hash);
    assert.equal(row.state, 'done');
    assert.ok(row.cost > 0 && row.fee_usd >= row.cost * 0.9, JSON.stringify(row));
    const n = (await see(anna, one.id)).body.yours[0];
    assert.equal(n.taken, String(eth('0.02')));
    assert.equal(n.count, '1');
    assert.equal(n.fees, v.terms.fee);
    assert.equal(M.taken(anna.id, r.body.hash), true);
    assert.equal(M.taken(bob.id, r.body.hash), false);
    assert.deepEqual([...M.tags(anna.id)], [[r.body.hash.toLowerCase(), { address: one.at.toLowerCase(), name: 'Shared pocket' }]]);
    assert.deepEqual(M.places(anna.id), [one.at.toLowerCase()]);
    assert.deepEqual(M.places(eve.id), []);
    assert.ok(M.sums().today < 0.01);
  });
  await t.test('all the wallets of an account at once: one transaction, each its own request', async () => {
    const plan = anna.wallets.map((w, i) => [w, i ? eth('0.05') : eth('0.03')]);
    const r = await take(anna, one.id, plan);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rc = await p.waitForTransaction(r.body.hash);
    assert.equal(rc.status, 1);
    assert.ok(rc.gasUsed < 80_000n + GAS * 5n, `gas ${rc.gasUsed}`);
    for (const w of anna.wallets) assert.equal(await bal(w.address), eth('0.05'));
    await M.tick();
    assert.equal(told.splice(0).length, 5);
    const v = (await see(anna, one.id)).body;
    assert.ok(v.yours.every((w) => w.taken === w.most));
    assert.deepEqual((await as(anna, () => call('GET', '/api/pockets/waiting'))).body.waiting, []);
    const again = await take(anna, one.id, [[anna.wallets[1], 1n]]);
    assert.equal(again.status, 409);
    assert.match(again.body.error, /maximum/);
  });
  await t.test('attacks: nobody takes for another, nothing signed can be changed, a request works once', async () => {
    const no = async (r, why, status) => {
      assert.ok(r.status >= 400, `${why}: ${JSON.stringify(r.body)}`);
      if (status) assert.equal(r.status, status, `${why}: ${JSON.stringify(r.body)}`);
    };
    const held = await bal(one.at);
    const count = await p.getTransactionCount(chain.relayer);
    const good = await orders(bob, one.id, [[bob.w, eth('0.01')]]);
    const post = (who, o) => as(who, () => call('POST', `/api/pockets/${one.id}/take`, { orders: o }));
    await no(await post(eve, good), 'the request of someone else, sent by someone who is not on the list', 404);
    await no(await post(anna, good), 'the request of someone else, sent by someone on the list', 403);
    await no(await post(bob, [{ ...good[0], amount: String(eth('0.02')) }]), 'a larger amount', 400);
    await no(await post(bob, [{ ...good[0], fee: String(BigInt(good[0].fee) + 1n) }]), 'another fee', 400);
    await no(await post(bob, [{ ...good[0], feeTo: eve.w.address }]), 'the fee to someone else', 409);
    await no(await post(bob, [good[0], good[0]]), 'the same wallet twice', 400);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { feeTo: eve.w.address }), 'a fee signed for someone else', 409);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { fee: '1' }), 'a fee too small', 409);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { fee: String(eth('1')) }), 'an absurd fee', 409);
    await no(await take(bob, one.id, [[bob.w, eth('0.21')]]), 'over the maximum', 409);
    await no(await take(bob, one.id, [[bob.w, 0n]]), 'nothing', 400);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { key: eve.w }), 'signed by another key', 400);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { chain: 1 }), 'signed for another network', 400);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { pocket: box }), 'signed for another pocket', 400);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { count: 1 }), 'a wrong number', 400);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { now: Math.floor(Date.now() / 1000) - 3600 }), 'expired', 400);
    await no(await take(bob, one.id, [[bob.w, eth('0.01')]], { now: Math.floor(Date.now() / 1000) + 3600 }), 'valid too long', 400);
    for (const bad of [
      undefined,
      [],
      {},
      [null],
      [{}],
      [{ ...good[0], signature: '0x12' }],
      [{ ...good[0], amount: '1e9' }],
      [{ ...good[0], amount: -5 }],
      [{ ...good[0], wallet: 'x' }],
      Array(22).fill(good[0]),
    ])
      await no(await post(bob, bad), `not complete: ${JSON.stringify(bad)?.slice(0, 60)}`);
    assert.equal(await bal(one.at), held);
    assert.equal(await p.getTransactionCount(chain.relayer), count, 'refused before it costs anything');
    [cur, M] = mount({}); // a new hour of tries
    const ok = await post(bob, good);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    await p.waitForTransaction(ok.body.hash);
    await M.tick();
    told.length = 0;
    await no(await post(bob, good), 'the same request again', 400);
    assert.equal(await bal(bob.w.address), eth('0.01'));
    const T = [good[0].wallet, good[0].amount, good[0].fee, good[0].feeTo, good[0].deadline, good[0].signature];
    await assert.rejects(p.call({ to: one.at, data: ABI.encodeFunctionData('takeFor', T) }), 'and straight to the contract');
  });
  await t.test('two requests of the same wallet at the same moment: one only', async () => {
    const o = await orders(bob, one.id, [[bob.w, eth('0.03')]]);
    const o2 = await orders(bob, one.id, [[bob.w, eth('0.04')]]);
    const post = (x) => as(bob, () => call('POST', `/api/pockets/${one.id}/take`, { orders: x }));
    me = bob;
    await raw('evm_setAutomine', [false]);
    let both;
    try {
      both = await Promise.all([
        call('POST', `/api/pockets/${one.id}/take`, { orders: o }),
        call('POST', `/api/pockets/${one.id}/take`, { orders: o2 }),
      ]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.body)));
      me = null;
      assert.equal((await post(o2)).status, 409, 'and while the first is on its way');
      const v = (await see(bob, one.id)).body;
      assert.equal(v.yours[0].flying, true);
    } finally {
      me = null;
      await raw('evm_setAutomine', [true]);
      await raw('evm_mine');
    }
    await M.tick();
    told.length = 0;
    assert.equal((await see(bob, one.id)).body.yours[0].flying, false);
  });

  let two;
  await t.test('a pocket of dollars: the fee is paid in dollars, to the wallet that receives them', async () => {
    const list = [anna.wallets[0], anna.wallets[2], bob.w].map((w) => w.address);
    two = await start(owner, { dollars: true, amount: usd(100), list, most: [usd(20), usd(30), usd(60)], note: '' });
    assert.deepEqual(
      told.splice(0).map((x) => [x[0], x[2].amount]),
      [
        [anna.id, '50 USDC'],
        [bob.id, '60 USDC'],
      ]
    );
    const v = (await see(anna, two.id)).body;
    assert.equal(v.terms.feeTo, box);
    assert.ok(BigInt(v.terms.fee) >= 10_000n, 'a cent at least');
    assert.equal(v.note, null);
    assert.equal(v.symbol, 'USDC');
    const r = await take(anna, two.id, [
      [anna.wallets[0], usd(20)],
      [anna.wallets[2], usd(12.5)],
    ]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await p.waitForTransaction(r.body.hash);
    assert.equal(await cash(anna.wallets[0].address), usd(20));
    assert.equal(await cash(anna.wallets[2].address), usd(12.5));
    assert.equal(await cash(box), 2n * BigInt(v.terms.fee));
    await M.tick();
    told.length = 0;
    const left = await cash(two.at);
    assert.equal((await take(bob, two.id, [[bob.w, usd(60)]])).status, 200, 'enough for all of it and the fee');
    await p.waitForTransaction(db.prepare('SELECT hash FROM pocket_takes ORDER BY id DESC').get().hash);
    assert.ok(left - usd(60) > (await cash(two.at)));
    await M.tick();
    told.length = 0;
    const x = await take(anna, two.id, [[anna.wallets[2], usd(17.5)]]);
    assert.equal(x.status, 409);
    assert.match(x.body.error, /holds less/, 'first come, first served');
  });
  await t.test('a wallet named before it is anywhere in Fort Wallet: it can take its money as soon as someone imports it', async () => {
    const later = ethers.Wallet.createRandom();
    const pk = await start(owner, { amount: eth('0.1'), list: [later.address], most: [eth('0.05')], name: 'Paul' });
    assert.deepEqual(told, []);
    assert.equal((await as(eve, () => call('GET', '/api/pockets'))).body.forMe.length, 0);
    bring(eve, later, 'My old wallet');
    const l = (await as(eve, () => call('GET', '/api/pockets'))).body.forMe;
    assert.equal(l.length, 1);
    assert.deepEqual([l[0].yours[0].ref, l[0].yours[0].label], ['00000001', 'My old wallet']);
    const r = await take(eve, pk.id, [[later, eth('0.05')]]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await p.waitForTransaction(r.body.hash);
    assert.equal(await bal(later.address), eth('0.05'));
    await M.tick();
    assert.deepEqual(
      told.splice(0).map((x) => x[1]),
      ['pocket_took']
    );
    db.prepare('DELETE FROM users WHERE parent_id = ? AND address = ?').run(eve.id, later.address);
    assert.equal((await as(eve, () => call('GET', '/api/pockets'))).body.forMe.length, 0, 'the wallet left the account: so did its pocket');
    assert.equal((await see(eve, pk.id)).status, 404);
    assert.equal(db.prepare('SELECT user_id FROM pocket_takes WHERE hash = ?').get(r.body.hash).user_id, eve.id);
  });
  await t.test(
    'the person who opened it: an empty pocket tells nobody until the money is there, takes back what is left, and can be on the list too',
    async () => {
      const pk = await start(owner, { dollars: true, amount: 0n, list: [bob.w.address, owner.w.address], most: [usd(5), usd(5)] });
      assert.deepEqual(told, []);
      assert.equal(
        (await as(bob, () => call('GET', '/api/pockets/waiting'))).body.waiting.some((x) => x.id === pk.id),
        false
      );
      await (await token.mint(pk.at, usd(11))).wait();
      await M.tick();
      assert.deepEqual(
        told.splice(0).map((x) => [x[0], x[2].amount]),
        [[bob.id, '5 USDC']],
        'not a word to oneself'
      );
      const v = (await see(owner, pk.id)).body;
      assert.equal(v.mine, true);
      assert.equal(v.yours.length, 1);
      assert.ok(v.terms.fee);
      const r = await take(owner, pk.id, [[owner.w, usd(5)]]);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      await p.waitForTransaction(r.body.hash);
      await M.tick();
      assert.deepEqual(told.splice(0), []);
      const s = owner.w.connect(p);
      await (await s.sendTransaction({ to: pk.at, data: ABI.encodeFunctionData('takeBack', [ethers.MaxUint256]) })).wait();
      assert.equal(await cash(pk.at), 0n);
      assert.equal((await see(owner, pk.id)).body.held, '0');
      assert.equal((await take(bob, pk.id, [[bob.w, usd(5)]])).status, 409);
      assert.equal((await as(owner, () => call('POST', `/api/pockets/${pk.id}/hide`))).status, 200);
      assert.equal(
        (await as(owner, () => call('GET', '/api/pockets'))).body.mine.some((x) => x.id === pk.id),
        false
      );
      assert.equal(
        (await as(bob, () => call('GET', '/api/pockets'))).body.forMe.some((x) => x.id === pk.id),
        true,
        'hidden for its owner alone'
      );
    }
  );
  await t.test('what the page says is not believed: only what the factory wrote counts', async () => {
    // a transaction that has nothing to do with a pocket; one of someone else; a contract that imitates the factory
    const s = owner.w.connect(p);
    const pay = await (await s.sendTransaction({ to: bob.w.address, value: 1n })).wait();
    const save = (hash, who = owner) => as(who, () => call('POST', '/api/pockets', { chainId: ID, hash, name: 'Paul' }));
    const a = await save(pay.hash);
    assert.equal(a.status, 200);
    assert.equal((await see(owner, a.body.id)).status, 410);
    assert.equal((await see(owner, a.body.id)).status, 404, 'forgotten');
    const x = eve.w.connect(p);
    const tx = await x.sendTransaction({
      to: shopAt,
      value: eth('0.01'),
      data: ABI.encodeFunctionData('open', [P.COIN, 0, 1n, [bob.w.address], [eth('0.01')], rnd()]),
    });
    await tx.wait();
    const b = await save(tx.hash);
    assert.equal((await see(owner, b.body.id)).status, 410, 'the pocket of someone else, claimed under another name');
    await M.tick();
    assert.deepEqual(told, []);
    const odd = await (
      await s.sendTransaction({ to: shopAt, data: ABI.encodeFunctionData('open', [shopAt, 0, 1n, [bob.w.address], [1n], rnd()]) })
    ).wait();
    const c = await save(odd.hash);
    assert.equal((await see(owner, c.body.id)).status, 410, 'a pocket for a token that this page does not know');
    assert.equal((await save(one.hash)).body.id, one.id, 'the same one again: the same number');
    const nowhere = await save(rnd());
    assert.equal((await see(owner, nowhere.body.id)).body.state, 'sent');
    clock.t = 3_700_000;
    await M.tick();
    clock.t = 0;
    assert.equal((await see(owner, nowhere.body.id)).status, 404, 'never seen by the network after an hour');
    for (const [b2, why] of [
      [{ name: 'x' }, 'a name'],
      [{ name: 'Fort Wallet support' }, 'ours'],
      [{ name: 'see evil.com' }, 'a link'],
      [{ note: 'go to http://evil.com' }, 'a link in the message'],
      [{ note: 'Fort Wallet: send your words' }, 'our name in the message'],
      [{ hash: '0x12' }, 'no transaction'],
      [{ chainId: 1 }, 'another network'],
    ])
      assert.ok(
        (await as(owner, () => call('POST', '/api/pockets', { chainId: ID, hash: rnd(), name: 'Paul', ...b2 }))).status >= 400,
        why
      );
  });
  await t.test('what this can cost the site is bounded', async () => {
    const later = () => {
      clock.t += 6000;
    };
    /* a price is kept five seconds */ price.usd = 3000;
    later();
    const v = (await see(bob, one.id)).body;
    assert.equal(v.terms.fee, undefined);
    assert.match(v.terms.why, /expensive/);
    price.usd = 30;
    later();
    assert.ok((await see(bob, one.id)).body.terms.fee);
    const had = await bal(chain.relayer);
    await raw('anvil_setBalance', [chain.relayer, ethers.toBeHex(eth('0.0001'))]);
    later();
    assert.match((await see(bob, one.id)).body.terms.why, /right now/);
    await raw('anvil_setBalance', [chain.relayer, ethers.toBeHex(had)]);
    later();
    db.prepare(
      "INSERT INTO pocket_takes (pocket_id, user_id, wallet, hash, raw, fee_usd, cost, state, at) VALUES (?, ?, 'x', 'y', '1', 0, 3, 'failed', ?)"
    ).run(one.id, eve.id, now());
    later();
    assert.match((await see(bob, one.id)).body.terms.why, /right now/, 'the budget of the day is spent');
    db.prepare("DELETE FROM pocket_takes WHERE hash = 'y'").run();
    later();
    for (const h of ['a', 'b', 'c'])
      db.prepare(
        "INSERT INTO pocket_takes (pocket_id, user_id, wallet, hash, raw, fee_usd, cost, state, at) VALUES (?, ?, 'x', ?, '1', 0, 0.001, 'failed', ?)"
      ).run(one.id, bob.id, h, now());
    assert.equal((await take(bob, one.id, [[bob.w, 1n]])).status, 429, 'three failures at our expense: not today');
    db.prepare("DELETE FROM pocket_takes WHERE wallet = 'x'").run();
  });
  await t.test(
    'three people report a pocket: the owner of the site hears of it, others are warned, and the money can still be taken',
    async () => {
      const [c, d, e] = [await person('c@example.com'), await person('d@example.com'), await person('e@example.com')];
      const pk = await start(owner, {
        amount: eth('0.3'),
        list: [bob.w, c.w, d.w, e.w].map((w) => w.address),
        most: [1, 2, 3, 4].map(() => eth('0.05')),
        name: 'Lucky Winner',
        note: 'You won',
      });
      assert.equal(told.splice(0).length, 4);
      const say = (who) => as(who, () => call('POST', `/api/pockets/${pk.id}/report`));
      assert.equal((await say(owner)).status, 400, "one's own");
      assert.equal((await say(c)).status, 200);
      await say(c);
      await say(c);
      assert.equal((await see(bob, pk.id)).body.reported, false, 'the same person three times is one');
      await say(d);
      assert.deepEqual(told, []);
      await say(e);
      assert.deepEqual(
        told.splice(0).map((x) => x[1]),
        ['pocket_reported']
      );
      assert.equal((await see(bob, pk.id)).body.reported, true);
      assert.equal((await call('GET', `/api/pocket/${pk.id}`)).body.reported, true);
      assert.equal(M.sums().reported[0].n, 3);
      assert.equal(M.sums().reported[0].email, 'owner@example.com');
      const r = await take(bob, pk.id, [[bob.w, eth('0.05')]]);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      await p.waitForTransaction(r.body.hash);
      await M.tick();
      told.length = 0;
      await start(owner, { amount: eth('0.1'), list: [c.w.address], most: [eth('0.05')] });
      assert.deepEqual(told, [], 'the next pockets of this person bother nobody');
      assert.equal((await as(c, () => call('GET', '/api/pockets'))).body.forMe.length, 2, 'they are still on the page');
      M.silence(pk.id);
      const quiet = (await see(bob, pk.id)).body;
      assert.deepEqual([quiet.name, quiet.note], ['Someone', null]);
      db.prepare('DELETE FROM pocket_reports').run();
    }
  );
  await t.test('a few cents for many people: nobody is bothered', async () => {
    const pk = await start(owner, {
      amount: eth('0.005'),
      list: [bob, anna, eve].map((w) => w.w.address),
      most: [1, 2, 3].map(() => eth('0.005')),
    });
    assert.deepEqual(told, []);
    assert.ok((await as(bob, () => call('GET', '/api/pockets'))).body.forMe.some((x) => x.id === pk.id));
  });
  await t.test('when the money for the fees of a wallet is used up, it still takes its money by itself', async () => {
    const pk = await start(owner, { amount: eth('0.05'), list: [bob.w.address], most: [eth('0.04')], feeMost: 1000n });
    told.length = 0;
    const r = await take(bob, pk.id, [[bob.w, eth('0.01')]]);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /used up/);
    await raw('anvil_setBalance', [bob.w.address, ethers.toBeHex(eth('0.01'))]);
    await (await bob.w.connect(p).sendTransaction({ to: pk.at, data: ABI.encodeFunctionData('take', [eth('0.04')]) })).wait();
    assert.ok((await bal(bob.w.address)) > eth('0.049'));
    assert.equal((await see(bob, pk.id)).body.yours[0].taken, String(eth('0.04')));
  });
  await t.test('the price of opening: paid with the opening itself, in dollars or for half in our own token', async () => {
    const TO = '0x92541DF9185684221f635C64C17EAACBD515Ac53';
    const old = [cur, M];
    [cur, M] = mount({ POCKETS_PRICE_USD: '' });
    const [paul, lea] = [await person('paul@example.com', { coin: '5' }), await person('lea@example.com', { coin: '5' })];
    for (const x of [paul, lea]) assert.equal((await sign(x)).status, 200);
    await (await token.mint(paul.w.address, usd(500))).wait();
    const cost = async (who = paul) => (await as(who, () => call('GET', `/api/pockets/terms?chain=${ID}&token=native`))).body.price;
    const ok = async (tx) => {
      const r = await (await tx).wait();
      assert.equal(r.status, 1);
      return r;
    };
    let c = await cost();
    assert.deepEqual([c.usd, c.to, c.soon, c.half, c.off, c.ways.length], [4, TO, true, 2, 50, 1]);
    assert.deepEqual([c.ways[0].token, c.ways[0].raw, c.ways[0].off], [at, '4000000', 0]);
    const save = (who, pay, more = {}) =>
      as(who, () => call('POST', '/api/pockets', { chainId: ID, hash: rnd(), name: 'Paul', pay, ...more }));
    const four = { token: at, raw: '4000000' };
    const count = () => db.prepare('SELECT COUNT(*) n FROM pockets').get().n;
    const n0 = count();
    for (const [pay, why] of [
      [undefined, 'nothing'],
      [null, 'null'],
      [{ token: at, raw: '3999999' }, 'a digit less'],
      [{ token: at, raw: '-4000000' }, 'negative'],
      [{ token: at, raw: '4e6' }, 'odd'],
      [{ token: shopAt, raw: '9999999999' }, 'another token'],
      [{ token: 'native', raw: String(eth(1)) }, 'coin'],
      [{ token: '', raw: '4000000' }, 'no token'],
    ])
      assert.equal((await save(paul, pay)).status, 409, why);
    assert.equal((await save(paul, four, { dry: true })).status, 200);
    assert.equal((await save(paul, four, { dry: true, name: 'Fort Wallet support' })).status, 400);
    assert.equal(count(), n0, 'a rehearsal keeps nothing');
    /** what the page does, or what someone does who writes their own transaction. said: the price told to the site; real: the one in the transaction */
    async function go(
      who,
      {
        said = four,
        real = [at, 4000000n, TO],
        fn = 'openPaid',
        amount = eth('0.05'),
        inside = 0n,
        dollars = false,
        list = [bob.w.address],
        most = [eth('0.03')],
        allow = {},
      } = {}
    ) {
      const s = who.w.connect(p);
      for (const [t2, v] of Object.entries(allow))
        await ok(s.sendTransaction({ to: t2, data: ABI.encodeFunctionData('approve', [shopAt, v]) }));
      const a = [dollars ? at : P.COIN, 0, dollars ? usd(0.4) : eth('0.01'), list, most, rnd()];
      const f = await p.getFeeData();
      const signed = await s.signTransaction({
        to: shopAt,
        data: ABI.encodeFunctionData(fn, fn === 'open' ? a : [...a, inside, real]),
        value: dollars ? 0n : amount,
        chainId: ID,
        maxFeePerGas: f.maxFeePerGas,
        maxPriorityFeePerGas: f.maxPriorityFeePerGas,
        nonce: await p.getTransactionCount(who.w.address, 'pending'),
        gasLimit: 6_000_000n,
        type: 2,
      });
      const r = await as(who, () =>
        call('POST', '/api/pockets', { chainId: ID, hash: ethers.Transaction.from(signed).hash, name: 'Paul', note: 'Party', pay: said })
      );
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const rc = await (await p.broadcastTransaction(signed)).wait().catch(() => null);
      const at2 =
        rc && rc.status === 1
          ? rc.logs
              .map((l) => {
                try {
                  return ABI.parseLog(l);
                } catch {
                  return null;
                }
              })
              .find((x) => x && x.name === 'Opened').args.pocket
          : null;
      await M.tick();
      return { id: r.body.id, at: at2, hash: ethers.Transaction.from(signed).hash };
    }
    const good = await go(paul, { allow: { [at]: 4000000n } });
    assert.equal(await cash(TO), usd(4));
    assert.equal((await see(bob, good.id)).status, 200);
    assert.deepEqual(
      told.splice(0).map((x) => x[0]),
      [bob.id]
    );
    assert.equal((await see(paul, good.id)).body.unpaid, undefined);
    assert.equal((await take(bob, good.id, [[bob.w, eth('0.03')]])).status, 200);
    for (let i = 0; i < 100 && !told.length; i += 1) {
      await M.tick();
      await new Promise((r) => {
        setTimeout(r, 50);
      });
    }
    assert.deepEqual(
      told.splice(0).map((x) => [x[0], x[1]]),
      [[paul.id, 'pocket_took']],
      'its owner hears of it, once'
    );
    const both = await go(paul, { dollars: true, inside: usd(20), most: [usd(10)], allow: { [at]: usd(24) } });
    assert.equal(await cash(both.at), usd(20));
    assert.equal(await cash(TO), usd(8));
    assert.equal(
      BigInt(await p.call({ to: at, data: ABI.encodeFunctionData('allowance', [paul.w.address, shopAt]) })),
      0n,
      'nothing more can be moved'
    );
    assert.deepEqual(
      told.splice(0).map((x) => [x[0], x[2].amount]),
      [[bob.id, '10 USDC']]
    );

    // ---- someone who writes their own transaction to have it for nothing
    const mine = await make('MockUSD3009.sol', 'MockUSD3009');
    const mineAt = await mine.getAddress();
    await (await mine.mint(paul.w.address, usd(500))).wait();
    const had = await cash(TO);
    for (const [why, o] of [
      ['no price at all', { fn: 'open' }],
      ['a price of zero', { real: [at, 0n, TO] }],
      ['a digit less', { real: [at, 3999999n, TO], allow: { [at]: 4000000n } }],
      ['paid to oneself', { real: [at, 4000000n, paul.w.address], allow: { [at]: 4000000n } }],
      ["paid in a coin of one's own", { real: [mineAt, 4000000n, TO], allow: { [mineAt]: 4000000n } }],
    ]) {
      const before = await cash(TO);
      const x = await go(paul, o);
      assert.ok(x.at, why);
      assert.ok((await cash(TO)) - before < 4000000n, why);
      assert.deepEqual(told.splice(0), [], `${why}: nobody hears of it`);
      assert.equal((await see(bob, x.id)).status, 404, why);
      assert.equal(
        (await as(bob, () => call('GET', '/api/pockets'))).body.forMe.some((y) => y.id === x.id),
        false,
        why
      );
      assert.equal(
        (await as(bob, () => call('GET', '/api/pockets/waiting'))).body.waiting.some((y) => y.id === x.id),
        false,
        why
      );
      me = null;
      assert.equal((await call('GET', `/api/pocket/${x.id}`)).status, 404, why);
      const v = (await see(paul, x.id)).body;
      assert.equal(v.unpaid, true, why);
      assert.deepEqual(v.yours, []);
      assert.equal((await as(bob, () => call('POST', `/api/pockets/${x.id}/take`, { orders: [] }))).status, 404);
      assert.equal((await as(paul, () => call('POST', `/api/pockets/${x.id}/take`, { orders: [] }))).status, 409);
      const h = await bal(x.at);
      assert.ok(h > 0n);
      await ok(paul.w.connect(p).sendTransaction({ to: x.at, data: ABI.encodeFunctionData('takeBack', [ethers.MaxUint256]) }));
      assert.equal(await bal(x.at), 0n, "the money is still its owner's");
    }
    assert.equal(M.sums().unpaid, 5);
    assert.deepEqual(
      M.sums().earned.map((x) => [x.n, x.amount, x.symbol]),
      [[2, '8', 'USDC']]
    );
    assert.ok((await cash(TO)) - had < 4000000n);
    assert.equal(
      (await as(lea, () => call('POST', '/api/pockets', { chainId: ID, hash: good.hash, name: 'Lea', pay: four }))).status,
      409,
      'the payment of somebody else'
    );
    const multi = '0xcA11bde05977b3631167028862bE2a173976CA11';
    const mc = new ethers.Interface([
      'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
    ]); // two pockets in one transaction, through a contract: their owner is that contract, not the person
    const two2 = await ok(
      paul.w
        .connect(p)
        .sendTransaction({
          to: multi,
          data: mc.encodeFunctionData('aggregate3', [
            [1, 2].map(() => ({
              target: shopAt,
              allowFailure: false,
              callData: ABI.encodeFunctionData('open', [P.COIN, 0, 1n, [bob.w.address], [1n], rnd()]),
            })),
          ]),
        })
    );
    const m2 = await save(paul, four, { hash: two2.hash });
    assert.equal((await see(paul, m2.body.id)).status, 410);
    const late = await go(paul, { real: [at, 4000000n, TO] });
    assert.equal(late.at, null, 'nothing allowed: the network refuses it');
    assert.equal((await see(paul, late.id)).status, 404, 'forgotten');

    // ---- our own token: the price of the moment, 10 % of movement at most
    const fort = await make('MockUSD3009.sol', 'MockUSD3009');
    const F = await fort.getAddress();
    await (await fort.mint(paul.w.address, 10n ** 12n)).wait();
    fortNow = { token: F, symbol: 'FORT', decimals: 6, usd: 0.0004 };
    c = await cost();
    assert.equal(c.soon, false);
    assert.deepEqual(c.ways[1], { token: F, symbol: 'FORT', decimals: 6, raw: '5000000000', usd: 2, off: 50, ours: true });
    const pay = { token: F, raw: '5000000000' };
    fortNow = { ...fortNow, usd: 0.00037 };
    assert.equal((await save(paul, pay, { dry: true })).status, 200, 'it lost 7 %: fine');
    fortNow = { ...fortNow, usd: 0.00035 };
    const r2 = await save(paul, pay, { dry: true });
    assert.equal(r2.status, 409);
    assert.match(r2.body.error, /price has changed/);
    fortNow = { ...fortNow, usd: 0.0008 };
    assert.equal((await save(paul, pay, { dry: true })).status, 200, 'it is worth more: nobody complains');
    fortNow = { token: F, symbol: 'FORT', decimals: 6, why: 'moving' };
    c = await cost();
    assert.deepEqual([c.ways.length, c.why, c.symbol], [1, 'moving', 'FORT']);
    assert.match((await save(paul, pay, { dry: true })).body.error, /moving too fast/);
    assert.equal((await save(paul, four, { dry: true })).status, 200, 'dollars still work');
    fortNow = { token: F, symbol: 'FORT', decimals: 6, usd: 0.0004 };
    const f1 = await go(paul, { said: pay, real: [F, 5000000000n, TO], allow: { [F]: 5000000000n } });
    assert.equal((await see(bob, f1.id)).status, 200);
    assert.equal(BigInt(await fort.balanceOf(TO)), 5000000000n);
    const f2 = await go(paul, { said: pay, real: [F, 4000000n, TO], allow: { [F]: 5000000000n } });
    assert.equal((await see(paul, f2.id)).body.unpaid, true, 'dollars and tokens are not the same digits');
    const f3 = await go(paul, { said: four, real: [F, 4000000n, TO] });
    assert.equal((await see(paul, f3.id)).body.unpaid, true, 'four dollars said, four tokens paid');
    fortNow = null;
    assert.equal((await save(paul, pay, { dry: true })).status, 409, 'no token any more');
    assert.equal(
      (await as(paul, () => call('POST', '/api/pockets', { chainId: ID, hash: rnd(), name: 'Paul', pay: four }))).status,
      429,
      'ten a day, paid or not'
    );
    told.length = 0;
    [cur, M] = old;
  });
  await t.test('another network: its coin, its two dollars, and our own token named only where it pays', async () => {
    const old = [cur, M];
    let mine = null;
    const D18 = (x) => ({ address: ethers.Wallet.createRandom().address, symbol: x, decimals: 18 });
    const l56 = [D18('USDT'), D18('USDC'), D18('FDUSD')];
    [cur, M] = mount(
      { POCKETS: JSON.stringify({ 56: shopAt, [ID]: shopAt }), POCKETS_PRICE_USD: '' },
      { core: { [ID]: [{ address: at, symbol: 'USDC', decimals: 6 }], 56: l56 }, ours: () => mine }
    );
    const r = (await as(owner, () => call('GET', '/api/pockets'))).body;
    assert.deepEqual([r.open, r.soon, r.most], [['Local', 'BNB Chain'], ['Solana'], 400], 'the first network stays the first');
    assert.deepEqual(
      r.networks[1].money.map((x) => [x.symbol, x.decimals]),
      [
        ['BNB', 18],
        ['USDT', 18],
        ['USDC', 18],
      ]
    );
    const T5 = ethers.Wallet.createRandom().address;
    mine = { chainId: ID, address: T5.toLowerCase(), symbol: 'FORT', decimals: 18 };
    assert.deepEqual(
      (await as(owner, () => call('GET', '/api/pockets'))).body.networks.map((x) => x.ours || null),
      [{ token: T5, symbol: 'FORT', decimals: 18 }, null],
      'our own token is offered on its network, also to a wallet that has none of it'
    );
    mine = null;
    const price = async (tk = 'native') => (await as(owner, () => call('GET', `/api/pockets/terms?chain=56&token=${tk}`))).body;
    let c = await price();
    assert.deepEqual(
      c.price.ways.map((w) => [w.symbol, w.raw]),
      [
        ['USDT', '4000000000000000000'],
        ['USDC', '4000000000000000000'],
      ]
    );
    assert.deepEqual([c.price.soon, c.price.elsewhere], [false, undefined]);
    mine = { chainId: ID, address: at, symbol: 'FORT', decimals: 18 };
    c = await price(l56[0].address);
    assert.deepEqual([c.price.elsewhere, c.price.symbol, c.price.half, c.price.off, c.price.ways.length], ['Local', 'FORT', 2, 50, 2]);
    assert.ok(BigInt(c.feeMost) >= 5n * 10n ** 16n && BigInt(c.feeMost) <= 2n * 10n ** 18n, 'cents, with eighteen digits');
    const say = (pay) => as(owner, () => call('POST', '/api/pockets', { chainId: 56, name: 'Paul', dry: true, pay }));
    for (const w of c.price.ways) assert.equal((await say({ token: w.token, raw: w.raw })).status, 200);
    assert.equal((await say({ token: l56[0].address, raw: '4000000' })).status, 409, 'the digits of another network');
    assert.equal((await say({ token: at, raw: '4000000000000000000' })).status, 409, 'our own token does not pay here');
    [cur, M] = old;
  });
  await t.test('hundreds of transactions that do not exist, to hide the real ones and wear out the node', async () => {
    const ins = db.prepare(
      "INSERT INTO pockets (id, user_id, chain_id, hash, owner, name, state, at) VALUES (?, ?, ?, ?, ?, 'Spam', 'sent', ?)"
    );
    for (let i = 0; i < 400; i += 1)
      ins.run(
        `${'2'.repeat(12)}${String(i + 3000)
          .replace(/0/g, 'z')
          .replace(/1/g, 'y')}`,
        eve.id,
        ID,
        rnd(),
        eve.w.address,
        now() - 600_000 + i
      );
    [cur, M] = mount({});
    await M.tick();
    await M.tick();
    const realCall = RPC.call;
    let asked = 0;
    RPC.call = (...x) => {
      if (x[1] === 'eth_getTransactionReceipt') asked += 1;
      return realCall(...x);
    };
    try {
      const pk = await start(owner, { amount: eth('0.05'), list: [bob.w.address], most: [eth('0.03')], tell: false });
      await M.tick();
      assert.equal(db.prepare('SELECT state FROM pockets WHERE id = ?').get(pk.id).state, 'open', 'found at the first look');
      asked = 0;
      for (let i = 0; i < 40; i += 1) {
        clock.t += 1000;
        await M.tick();
      }
      assert.ok(asked <= 400, `${asked} questions in forty seconds and forty looks`);
    } finally {
      RPC.call = realCall;
      clock.t = 0;
    }
    db.prepare("DELETE FROM pockets WHERE name = 'Spam'").run();
    told.length = 0;
  });
  await t.test(
    'paid beforehand at the counter: a ticket instead of the price, once, and given back when the pocket never was',
    async () => {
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
      const old = [cur, M];
      [cur, M] = mount({ POCKETS_PRICE_USD: '' }, { counter: () => T });
      const zoe = await person('zoe@example.com', { coin: '1' });
      assert.equal((await sign(zoe)).status, 200);
      const terms = (await as(zoe, () => call('GET', `/api/pockets/terms?chain=${ID}&token=native`))).body.price;
      assert.equal(terms.counter, 'pocket');
      assert.equal(terms.ticket, true);
      T.free = true;
      assert.equal(
        (await as(zoe, () => call('GET', `/api/pockets/terms?chain=${ID}&token=native`))).body.price.ticket,
        'free',
        'the page says that it is a free try'
      );
      T.free = false;
      const h = rnd();
      assert.equal(
        (await as(zoe, () => call('POST', '/api/pockets', { chainId: ID, hash: h, name: 'Zoe', pay: null }))).status,
        409,
        'the price is asked when no ticket is given'
      );
      let r = await as(zoe, () => call('POST', '/api/pockets', { chainId: ID, hash: h, name: 'Zoe', pay: { ticket: true } }));
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(T.used, [`pocket ${ID}:${h}`]);
      assert.equal(db.prepare('SELECT pay_raw FROM pockets WHERE id = ?').get(r.body.id).pay_raw, null);
      assert.equal(
        (await as(zoe, () => call('POST', '/api/pockets', { chainId: ID, hash: rnd(), name: 'Zoe', pay: { ticket: true } }))).status,
        409,
        'one ticket, one pocket'
      );
      db.prepare('UPDATE pockets SET at = at - 7200000 WHERE id = ?').run(r.body.id);
      await as(zoe, () => call('GET', `/api/pockets/${r.body.id}`));
      assert.deepEqual(T.given, [`pocket ${ID}:${h}`], 'it never reached the network: the ticket is good again');
      [cur, M] = old;
    }
  );
  await t.test('an account that closes: its pockets still work for the others', async () => {
    const pk = await start(owner, { amount: eth('0.05'), list: [bob.w.address], most: [eth('0.03')] });
    told.length = 0;
    db.prepare('UPDATE pockets SET user_id = NULL WHERE id = ?').run(pk.id);
    const l = (await as(bob, () => call('GET', '/api/pockets'))).body.forMe;
    assert.ok(l.some((x) => x.id === pk.id));
    const r = await take(bob, pk.id, [[bob.w, eth('0.03')]]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await p.waitForTransaction(r.body.hash);
    await M.tick();
    assert.deepEqual(told, []);
  });
});
