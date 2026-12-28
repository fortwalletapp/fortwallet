'use strict';
// Sending dollars without the network's coin (lib/gasless.js), on a local chain: ANVIL_URL=http://127.0.0.1:8645 node --test test/gasless.test.js   (after: cd evm && forge build)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const express = require('express');
const { ethers } = require('ethers');
const URL_ = process.env.ANVIL_URL || 'http://127.0.0.1:8545';
const RPC = require('../lib/rpc');
const S = require('../lib/security');
const G = require('../public/js/gaslesslib');
const { open } = require('../lib/db');
const { makeChain, loadKeys } = require('../lib/xpay/chain');
const { mountGasless, GAS } = require('../lib/gasless');
const ID = 31337;
const usd = (n) => BigInt(Math.round(n * 1e6));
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
const nonce = () => ethers.hexlify(ethers.randomBytes(32));

test('what the browser accepts to sign: the right token, a sane fee, a recipient that is someone else', () => {
  const T = G.TOKENS[8453];
  const me = ethers.Wallet.createRandom().address;
  const to = ethers.Wallet.createRandom().address;
  const at = Date.now();
  const q = {
    ok: true,
    chainId: 8453,
    token: T.address,
    symbol: 'USDC',
    decimals: 6,
    name: T.name,
    version: T.version,
    to: ethers.Wallet.createRandom().address,
    fee: '20000',
    now: Math.floor(at / 1000),
  };
  const w = { chainId: 8453, token: T.address, amount: 5_000_000n, balance: 6_000_000n, to, me, now: at };
  assert.equal(G.vet(q, w), null);
  const no = (a, b = {}) =>
    assert.ok(
      G.vet({ ...q, ...a }, { ...w, ...b }),
      JSON.stringify([a, b], (k, v) => (typeof v === 'bigint' ? String(v) : v))
    );
  no({ ok: false });
  no({ token: G.TOKENS[1].address });
  no({ name: 'Evil' });
  no({ version: '1' });
  no({ decimals: 18 });
  no({ chainId: 1 });
  no({ to: me });
  no({ to: T.address });
  no({ to: 'x' });
  no({ fee: '0' });
  no({ fee: '-5' });
  no({ fee: '5000001' });
  no({ fee: 'abc' });
  no({ now: 5 });
  no({ now: undefined });
  no({}, { balance: 5_010_000n });
  no({}, { to: me });
  no({}, { to: T.address });
  no({}, { amount: 0n });
  assert.ok(G.vet(null, w));
  assert.ok(G.vet({ ...q, chainId: 56 }, { ...w, chainId: 56 }), 'BNB Chain is not on the list');
  const o = G.orders(q, { from: me, to, amount: 7n, nonce });
  assert.equal(o.payment.value, 7n);
  assert.equal(o.fee.value, 20000n);
  assert.equal(o.fee.to, q.to);
  assert.notEqual(o.payment.nonce, o.fee.nonce);
  assert.equal(o.payment.validBefore, BigInt(q.now + G.LIFE));
  for (const [id, t] of Object.entries(G.TOKENS)) assert.equal(ethers.getAddress(t.address), t.address, `checksum ${id}`);
});

test('dollars without coin, on a chain', async (t) => {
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
  const TK = { address: at, symbol: 'USDC', decimals: 6, name: 'USD Coin', version: '2' };
  const tokens = { [ID]: TK };
  assert.equal(await token.DOMAIN_SEPARATOR(), ethers.TypedDataEncoder.hashDomain(G.domain(ID, TK)));
  const box = ethers.Wallet.createRandom().address;
  const net = { id: ID, name: 'Local', symbol: 'ETH', rpc: URL_, tokens: [] };
  const clock = { t: 0 };
  const now = () => Date.now() + clock.t;
  const price = { usd: 30 }; /* a local chain asks 1 gwei: at this price, cents */
  const chain = makeChain({
    chainById: (id) => (id === ID ? net : null),
    contracts: {},
    keys: loadKeys(null),
    RPC,
    coinUsd: async () => price.usd,
    tick: 100,
  });
  await raw('anvil_setBalance', [chain.relayer, ethers.toBeHex(ethers.parseEther('0.1'))]);
  const db = open(':memory:');
  const app = express();
  app.use(express.json());
  let me = null;
  const history = [];
  const mount = (env) => {
    const a = express();
    a.use(express.json());
    const m = mountGasless(a, {
      db,
      needUser: (req, res, next) => {
        req.user = me.row;
        next();
      },
      fail: (r, s, m2) => r.status(s).json({ error: m2 }),
      limiter: S.limiter,
      RPC,
      chain,
      chainById: (id) => (id === ID ? net : null),
      log: () => {},
      sent: (u, x) => history.push([u.id, x]),
      env: { GASLESS_FEE_WALLET: box, ...env },
      tokens,
      now,
    });
    return [a, m];
  };
  let [cur, M] = mount({});
  app.use((req, res, next) => cur(req, res, next));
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
  const person = async (dollars) => {
    const w = ethers.Wallet.createRandom();
    const id = Number(
      db
        .prepare(
          "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at) VALUES (?, 's', 'h', ?, '{}', 1, 1)"
        )
        .run(`${w.address}@x.io`, w.address).lastInsertRowid
    );
    if (dollars) await (await token.mint(w.address, usd(dollars))).wait();
    return { w, id, row: { id, address: w.address } };
  };
  const quote = async () => (await call('GET', `/api/gasless?chain=${ID}&token=${at}`)).body;
  const sign = async (w, o) => ({ ...o, signature: await w.signTypedData(G.domain(ID, TK), G.TYPES, o) });
  const prepare = async (who, to, dollars, q) => {
    const o = G.orders(q, { from: who.w.address, to, amount: usd(dollars), nonce });
    return { chainId: ID, token: at, payment: await sign(who.w, o.payment), fee: await sign(who.w, o.fee) };
  };
  const send = (b) => call('POST', '/api/gasless', b);
  const bal = (a) => token.balanceOf(a);

  await t.test('someone who has 20 dollars and no coin pays 5: exact, in one transaction, the fee in dollars', async () => {
    const a = await person(20);
    const b = ethers.Wallet.createRandom().address;
    me = a;
    const q = await quote();
    assert.equal(q.ok, true, JSON.stringify(q));
    assert.equal(q.to, box);
    assert.ok(BigInt(q.fee) >= 10_000n);
    assert.equal(G.vet(q, { chainId: ID, token: at, amount: usd(5), balance: usd(20), to: b, me: a.w.address }), null);
    const r = await send(await prepare(a, b, 5, q));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rc = await p.waitForTransaction(r.body.hash);
    assert.equal(rc.status, 1);
    assert.ok(rc.gasUsed < GAS, `gas ${rc.gasUsed}`);
    assert.equal(await p.getBalance(a.w.address), 0n);
    assert.equal(await bal(b), usd(5));
    assert.equal(await bal(box), BigInt(q.fee));
    assert.equal(await bal(a.w.address), usd(15) - BigInt(q.fee));
    assert.deepEqual(history.at(-1), [a.id, { chainId: ID, hash: r.body.hash, to: b, token: at, amount: '5000000' }]);
    await M.tick();
    assert.equal(db.prepare('SELECT state FROM gasless WHERE hash = ?').get(r.body.hash).state, 'done');
    const again = await prepare(a, b, 5, q);
    const x = await send(again);
    assert.equal(x.status, 200);
    await p.waitForTransaction(x.body.hash);
    const many = await p.getTransactionCount(chain.relayer);
    const twice = await send(again);
    assert.deepEqual(
      [twice.status, twice.body.hash],
      [200, x.body.hash],
      'the same orders again (an answer lost on the way): the same payment, not a second one'
    );
    assert.equal(await p.getTransactionCount(chain.relayer), many);
    assert.equal((await send({ ...again, fee: (await prepare(a, b, 5, q)).fee })).status, 409, 'the same payment with another fee');
    [cur, M] = mount({});
    assert.equal((await send(again)).status, 502, 'and after a restart, the network itself refuses them');
    assert.equal(await bal(b), usd(10));
  });
  await t.test('attacks: nothing signed can be changed, nobody signs for another, the fee is real, both or none', async () => {
    const a = await person(50);
    const eve = await person(50);
    const b = ethers.Wallet.createRandom().address;
    me = a;
    const q = await quote();
    const good = await prepare(a, b, 5, q);
    const other = ethers.Wallet.createRandom().address;
    const start = await bal(a.w.address);
    const coin = await p.getBalance(chain.relayer);
    const no = async (b2, why) => {
      const r = await send(b2);
      assert.ok(r.status >= 400, `${why}: ${JSON.stringify(r.body)}`);
    };
    await no({ ...good, payment: { ...good.payment, value: usd(6) } }, 'a larger amount');
    await no({ ...good, payment: { ...good.payment, to: other } }, 'another recipient');
    await no({ ...good, fee: { ...good.fee, to: other } }, 'the fee to someone else');
    const f = await prepare(a, b, 5, { ...q, to: other });
    await no(f, 'a fee signed for another wallet');
    await no(await prepare(a, b, 5, { ...q, fee: '9999' }), 'a fee too small');
    await no(await prepare(a, b, 5, { ...q, fee: '5000001' }), 'an absurd fee');
    me = eve;
    await no(good, 'the orders of someone else');
    const stolen = await prepare(a, b, 5, q);
    stolen.fee = (await prepare(eve, b, 5, q)).fee;
    await no(stolen, 'the payment of one, the fee of another');
    me = a;
    await no({ ...good, payment: good.fee, fee: good.fee }, 'the same order twice');
    await no(await prepare(a, a.w.address, 5, q), 'to oneself');
    await no(await prepare(a, at, 5, q), 'to the token');
    await no(await prepare(a, ethers.ZeroAddress, 5, q), 'to nobody');
    await no(await prepare(a, b, 50, q), 'nothing left for the fee');
    await no(await prepare(a, b, 5, { ...q, now: q.now - 3600 }), 'expired');
    await no(await prepare(a, b, 5, { ...q, now: q.now + 86_400 }), 'valid for a day');
    for (const bad of [
      {},
      { chainId: ID },
      { chainId: ID, token: at, payment: null, fee: null },
      { ...good, chainId: 1 },
      { ...good, token: other },
      { ...good, payment: { ...good.payment, signature: '0x12' } },
      { ...good, payment: { ...good.payment, value: '1e9' } },
      { ...good, payment: { ...good.payment, value: -5 } },
    ])
      await no(bad, 'not complete');
    assert.equal(await bal(a.w.address), start);
    assert.equal(await p.getBalance(chain.relayer), coin, 'refused before it costs anything');
    // both or none: the payment is good, the fee cannot be taken any more. Straight to the network, without our checks
    const MC = new ethers.Interface([
      'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
    ]);
    const T = new ethers.Interface(['function transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)']);
    const c = (o) => ({
      target: at,
      allowFailure: false,
      callData: T.encodeFunctionData('transferWithAuthorization', [
        o.from,
        o.to,
        o.value,
        o.validAfter,
        o.validBefore,
        o.nonce,
        o.signature,
      ]),
    });
    const h = await prepare(a, b, 5, q);
    await assert.rejects(
      p.call({
        to: '0xcA11bde05977b3631167028862bE2a173976CA11',
        data: MC.encodeFunctionData('aggregate3', [[c(h.payment), c({ ...h.fee, value: usd(1) })]]),
      })
    );
  });
  await t.test('an address that borrows the code of the rules (EIP-7702) answers for its own signature, and only for its own', async () => {
    const hub = (() => {
      const x = execFileSync('node', [path.join(__dirname, 'xpay-setup.js'), URL_, at, at], {
        encoding: 'utf8',
        env: { ...process.env, NODE_NO_WARNINGS: '1' },
      })
        .trim()
        .split('\n')
        .at(-1);
      return execFileSync('node', [path.join(__dirname, 'xpay-setup-rules.js'), URL_, x], {
        encoding: 'utf8',
        env: { ...process.env, NODE_NO_WARNINGS: '1' },
      })
        .trim()
        .split('\n')
        .at(-1);
    })();
    const a = await person(30);
    await raw('anvil_setCode', [a.w.address, `0xef0100${hub.slice(2).toLowerCase()}`]);
    const b = ethers.Wallet.createRandom().address;
    me = a;
    const q = await quote();
    const r = await send(await prepare(a, b, 4, q));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await p.waitForTransaction(r.body.hash);
    assert.equal(await bal(b), usd(4));
    const eve = await person(1);
    const o = G.orders(q, { from: a.w.address, to: b, amount: usd(4), nonce });
    const forged = { chainId: ID, token: at, payment: await sign(eve.w, o.payment), fee: await sign(eve.w, o.fee) };
    assert.equal((await send(forged)).status, 502, 'signed by another key: the network refuses it');
    assert.equal(await bal(b), usd(4));
  });
  await t.test('an address whose borrowed code burns gas: refused before it costs anything', async () => {
    const burner = await (await make('MockUSD3009.sol', 'GasBurner')).getAddress();
    const a = await person(50);
    await raw('anvil_setCode', [a.w.address, `0xef0100${burner.slice(2).toLowerCase()}`]);
    me = a;
    const b = ethers.Wallet.createRandom().address;
    const coin = await p.getBalance(chain.relayer);
    const n = await p.getTransactionCount(chain.relayer);
    const r = await send(await prepare(a, b, 1, await quote()));
    assert.equal(r.status, 502, JSON.stringify(r.body));
    assert.equal(await p.getBalance(chain.relayer), coin, 'not a coin spent');
    assert.equal(await p.getTransactionCount(chain.relayer), n);
    assert.equal(await bal(b), 0n);
    await assert.doesNotReject(chain.tries(ID, chain.relayer, { to: at, data: '0x' }));
    assert.equal(Number(db.prepare('SELECT COUNT(*) n FROM gasless WHERE user_id = ?').get(a.id).n), 0);
  });
  await t.test('two payments at once: the second waits, and never fails at our expense', async () => {
    const a = await person(10);
    me = a;
    const b = ethers.Wallet.createRandom().address;
    const q = await quote();
    const [x, y] = [await prepare(a, b, 6, q), await prepare(a, b, 6, q)];
    await raw('evm_setAutomine', [false]);
    let both;
    try {
      both = await Promise.all([send(x), send(y)]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], 'at the same moment');
      assert.equal((await send(both[0].status === 200 ? y : x)).status, 409, 'while the first is waiting');
      assert.equal(
        (await send(both[0].status === 200 ? x : y)).body.hash,
        both.find((r) => r.status === 200).body.hash,
        'the same one again'
      );
      const z = await prepare(a, b, 1, q);
      assert.equal((await send(z)).status, 200, 'another one that fits is fine');
    } finally {
      await raw('evm_setAutomine', [true]);
      await raw('evm_mine');
    }
    await M.tick();
    assert.equal(await bal(b), usd(7));
    const rows = db.prepare('SELECT state, cost FROM gasless WHERE user_id = ?').all(a.id);
    assert.deepEqual(
      rows.map((r) => r.state),
      ['done', 'done']
    );
    assert.ok(
      rows.every((r) => r.cost > 0 && r.cost < 0.02),
      JSON.stringify(rows)
    );
    assert.equal((await send(both[0].status === 200 ? y : x)).status, 400, 'then there is not enough left');
  });
  await t.test(
    'bounds: what we can lose, coin kept for the tweets, a network too dear, someone who fails on purpose, switched off',
    async () => {
      const a = await person(100);
      me = a;
      const b = ethers.Wallet.createRandom().address;
      price.usd = 300_000;
      assert.equal((await quote()).why, 'costly');
      price.usd = 30;
      const have = await p.getBalance(chain.relayer);
      await raw('anvil_setBalance', [chain.relayer, ethers.toBeHex(ethers.parseEther('0.005'))]);
      assert.equal((await quote()).why, 'empty', 'the last coin stays for the payments by tweet');
      await raw('anvil_setBalance', [chain.relayer, ethers.toBeHex(have)]);
      assert.equal((await quote()).ok, true);
      const q = await quote();
      const late = await prepare(a, b, 1, q);
      price.usd = 120;
      assert.equal((await send(late)).status, 409, 'dearer than what was signed: asked again');
      price.usd = 30;
      db.prepare(
        "INSERT INTO gasless (user_id, chain_id, hash, token, raw, fee, cost, state, at) VALUES (?, ?, 'x', 'x', '1', 0, 4.999, 'failed', ?)"
      ).run(a.id, ID, now());
      assert.equal((await quote()).why, 'busy', 'the budget of the day');
      db.prepare("UPDATE gasless SET cost = 0.01 WHERE hash = 'x'").run();
      for (const h of ['y', 'z'])
        db.prepare(
          "INSERT INTO gasless (user_id, chain_id, hash, token, raw, fee, cost, state, at) VALUES (?, ?, ?, 'x', '1', 0, 0.01, 'failed', ?)"
        ).run(a.id, ID, h, now());
      assert.equal((await quote()).why, 'busy', 'three failures: stopped for a day');
      assert.equal((await send(late)).status, 429);
      clock.t = 25 * 3600_000;
      assert.equal((await quote()).ok, true);
      clock.t = 0;
      const gone = await person(1);
      db.prepare(
        "INSERT INTO gasless (user_id, chain_id, hash, token, raw, fee, cost, state, at) VALUES (?, ?, 'w', 'x', '1', 0, 0.02, 'failed', ?)"
      ).run(gone.id, ID, now());
      db.prepare('DELETE FROM users WHERE id = ?').run(gone.id);
      await M.tick();
      assert.equal(
        db.prepare("SELECT user_id FROM gasless WHERE hash = 'w'").get().user_id,
        null,
        'an account deleted to be forgiven still counts today'
      );
      clock.t = 3 * 86_400_000;
      await M.tick();
      assert.equal(db.prepare("SELECT COUNT(*) n FROM gasless WHERE hash = 'w'").get().n, 0, 'then nothing of it stays');
      clock.t = 0;
      assert.equal((await call('GET', `/api/gasless?chain=${ID}&token=${b}`)).body.why, 'token');
      [cur, M] = mount({ GASLESS: '0' });
      assert.equal((await quote()).why, 'off');
      me = await person(1);
      [cur, M] = mount({ GASLESS_FEE_WALLET: '' });
      assert.equal((await quote()).ok, false, 'nobody to pay: not offered');
    }
  );
});
