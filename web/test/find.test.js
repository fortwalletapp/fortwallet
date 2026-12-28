'use strict';
// "Where is my money?" (lib/find.js): node --test test/find.test.js
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { Interface, zeroPadValue, AbiCoder } = require('ethers');
const { open } = require('../lib/db');
const S = require('../lib/security');
const { mountFind, readText, pool } = require('../lib/find');
const { makeMoves } = require('../lib/moves');
const SOL = require('../shared/solana');
const T = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const A = (n) => `0x${n.toString(16).padStart(2, '0').repeat(20)}`;
const ME = A(0x11);
const PAUL = A(0x22);
const EVE = A(0x33);
const USDC = A(0xc1);
const FAKE = A(0xfa);
const E = 10n ** 18n;
const h = (c) => `0x${c.repeat(64)}`;
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
]);
const line = (token, f, t, raw) => ({
  address: token,
  topics: [T, zeroPadValue(f, 32), zeroPadValue(t, 32)],
  data: `0x${raw.toString(16).padStart(64, '0')}`,
});

async function desk(t, over = {}) {
  const db = open(':memory:');
  const add = (a, more = {}) => {
    const id = Number(
      db
        .prepare(
          "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, sol_address, btc_address) VALUES (?, 's', 'h', ?, '{}', 1, 1, ?, ?)"
        )
        .run(`${Math.random()}@x.io`, a, more.sol || null, more.btc || null).lastInsertRowid
    );
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  };
  const me = add(ME, over.me);
  const net = (id, name, more = {}) => ({ id, name, symbol: 'ETH', rpc: name, explorer: `https://${name}.example`, tokens: [], ...more });
  const base = net(8453, 'base', { tokens: [{ symbol: 'USDC', address: USDC, decimals: 6 }] });
  const avax = net(43114, 'avax', { symbol: 'AVAX' });
  const linea = net(59144, 'linea');
  const dead = net(99, 'dead');
  const txs = {};
  const coins = {};
  const held = {};
  const asked = [];
  const RPC = {
    call: async (c, m, p) => {
      asked.push([c.name, m]);
      if (c.name === 'dead') throw new Error('fetch failed');
      if (m === 'eth_getBalance') return `0x${(coins[c.name] || 0n).toString(16)}`;
      if (m === 'eth_getTransactionByHash') {
        const x = (txs[c.name] || {})[p[0]];
        return x
          ? {
              hash: p[0],
              from: x.from,
              to: x.to,
              value: `0x${(x.value || 0n).toString(16)}`,
              input: x.input,
              blockNumber: x.wait ? null : '0x10',
            }
          : null;
      }
      if (m === 'eth_getTransactionReceipt') {
        const x = txs[c.name][p[0]];
        if (x.old) return null;
        return { status: x.bad ? '0x0' : '0x1', blockNumber: '0x10', logs: x.logs || [] };
      }
      if (m === 'eth_getBlockByNumber') return { timestamp: '0x6b000000' };
      if (m === 'eth_call') {
        if (p[0].data === '0x95d89b41') return AbiCoder.defaultAbiCoder().encode(['string'], ['USDC <b>']);
        if (p[0].data === '0x313ce567') return zeroPadValue('0x06', 32);
        const [l] = MC.decodeFunctionData('aggregate3', p[0].data);
        return MC.encodeFunctionResult('aggregate3', [
          l.map((x) => [true, `0x${((held[c.name] || {})[x.target.toLowerCase()] || 0n).toString(16).padStart(64, '0')}`]),
        ]);
      }
      throw new Error(m);
    },
  };
  const added = [];
  const nets = { catalog: new Map([avax, linea, dead].map((c) => [c.id, c])), added: () => added };
  const app = express();
  app.use(express.json());
  const who = { u: me };
  const needUser = (req, res, next) => {
    req.user = who.u;
    next();
  };
  const fail = (r, s, m) => r.status(s).json({ error: m });
  const solana = { id: 501, name: 'Solana', symbol: 'SOL', rpc: 's', explorer: 'https://solscan.io', tokens: [] };
  const moves = makeMoves({ db, RPC, nets: () => [], solana });
  const F = mountFind(app, {
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC: over.RPC ? over.RPC(RPC) : RPC,
    chains: [base],
    nets,
    solana,
    bitcoin: { id: 20000000000001, name: 'Bitcoin', symbol: 'BTC', explorer: 'https://mempool.space' },
    btcApi: over.btcApi,
    coinUsd: async (c) => (c.symbol === 'AVAX' ? 6 : 1500),
    moves,
    holdings: async () => [
      {
        chainId: 8453,
        assets: [
          { token: FAKE, symbol: 'X', balance: '5', decimals: 0, price: null, known: false },
          { token: USDC, symbol: 'USDC', balance: '5000000', decimals: 6, price: 1, known: true },
        ],
      },
    ],
    tokensOf: async () => ({
      43114: [
        { address: USDC, symbol: 'USDC', decimals: 6, priceUSD: 1, verificationStatus: 'verified' },
        { address: FAKE, symbol: 'SCAM', decimals: 18, priceUSD: 900, verificationStatus: 'flagged' },
      ],
    }),
    slow: 500,
    ...over.find,
  });
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => srv.close());
  const post = async (p, b) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(b || {}),
    });
    return { status: r.status, body: await r.json() };
  };
  return { db, me, add, F, post, txs, coins, held, added, avax, asked, who, look: (text) => F.trace(who.u, text) };
}

test('what people paste: a number, a link, an address by mistake, anything', () => {
  const n = 'ab'.repeat(32);
  assert.deepEqual(readText(`https://basescan.org/tx/0x${n.toUpperCase()}#eventlog`), { evm: `0x${n}` });
  assert.deepEqual(readText(`https://mempool.space/tx/${n}`), { btc: n, evm: `0x${n}` });
  assert.equal(readText(`  ${'5'.repeat(88)} `).sol, '5'.repeat(88));
  assert.equal(readText(ME).address, ME);
  assert.equal(readText(`https://etherscan.io/address/${ME}`).address, ME);
  for (const bad of ['', 'hello', '123456', `0x${n}a`, null, undefined, {}, '<script>', '0x12'])
    assert.deepEqual(readText(bad), {}, String(bad));
});
test('money on a network the wallet does not show, small amounts, bridges on their way, networks that stay silent', async (t) => {
  const s = await desk(t);
  let r = await s.F.scan(s.me);
  assert.deepEqual([r.found, r.silent, r.small.n], [[], ['dead'], 1]);
  assert.equal(r.looked, 5, 'two of the list answered, and the three shown');
  s.coins.avax = E / 2n;
  s.held.avax = { [USDC]: 25_000_000n, [FAKE]: 9n * E };
  r = await s.F.scan(s.me);
  assert.equal(r.found.length, 1);
  assert.deepEqual(
    r.found[0].assets.map((a) => [a.symbol, a.amount, a.usd]),
    [
      ['AVAX', '0.5', 3],
      ['USDC', '25', 25],
    ],
    'a flagged token is not money'
  );
  assert.equal(r.found[0].usd, 28);
  s.added.push(s.avax);
  r = await s.F.scan(s.me);
  assert.equal(r.found.length, 0, 'shown already: it is on the wallet page');
  s.db
    .prepare(
      "INSERT INTO crossings (hash, user_id, kind, from_chain, to_chain, symbol, at) VALUES ('0x1', ?, 'lifi', 8453, 43114, 'ETH', ?)"
    )
    .run(s.me.id, Date.now());
  s.db
    .prepare("INSERT INTO transactions (user_id, chain_id, hash, kind, status, created_at) VALUES (?, 8453, '0x9', 'native', 'pending', ?)")
    .run(s.me.id, Date.now());
  r = await s.F.scan(s.me);
  assert.equal(r.moving[0].to, 'avax');
  assert.equal(r.pending[0].network, 'base');
  assert.deepEqual(
    await pool([1, 2, 3], 2, async (x) => {
      if (x === 2) throw new Error('no');
      return x;
    }),
    [1, null, 3]
  );
});
test('a transaction number: arrived, sent, to someone else, failed, waiting, unknown; on the right network, with real names', async (t) => {
  const s = await desk(t);
  s.db.prepare('INSERT INTO contacts (user_id, address, label) VALUES (?, ?, ?)').run(s.me.id, PAUL, 'Paul');
  s.txs.avax = {
    [h('a')]: { from: EVE, to: USDC, logs: [line(USDC, EVE, ME, 25_000_000n)] },
    [h('1')]: { from: EVE, to: FAKE, logs: [line(FAKE, EVE, ME, 5_000_000n)] },
  };
  s.txs.base = {
    [h('b')]: { from: ME, to: PAUL, value: E },
    [h('c')]: { from: EVE, to: PAUL, value: 2n * E },
    [h('d')]: { from: EVE, to: ME, value: E, bad: true },
    [h('e')]: { from: EVE, to: ME, value: E, wait: true },
    [h('f')]: { from: EVE, to: A(9), logs: [] },
  };
  await s.F.scan(s.me);
  let r = await s.look(h('a'));
  assert.equal(r.list[0].state, 'yours');
  assert.equal(r.list[0].network.shown, false);
  assert.equal(r.list[0].network.listed, true);
  assert.deepEqual(
    r.list[0].parts.map((p) => [p.symbol, p.amount, p.mine, p.known]),
    [['USDC', '25', 'in', true]]
  );
  r = await s.look(h('1'));
  assert.equal(r.list[0].state, 'yours');
  assert.deepEqual(
    [r.list[0].parts[0].symbol, r.list[0].parts[0].known],
    ['USDC b', false],
    'a token that takes the name of another is not called known'
  );
  r = await s.look(h('b'));
  assert.deepEqual(
    [r.list[0].state, r.list[0].parts[0].name, r.list[0].parts[0].amount, r.list[0].network.shown],
    ['sent', 'Paul', '1', true]
  );
  r = await s.look(h('c'));
  assert.deepEqual([r.list[0].state, r.list[0].parts[0].to, r.list[0].parts[0].mine], ['other', PAUL, null]);
  r = await s.look(h('d'));
  assert.equal(r.list[0].state, 'failed');
  r = await s.look(h('e'));
  assert.deepEqual([r.list[0].state, r.list[0].mine], ['pending', true]);
  r = await s.look(h('f'));
  assert.deepEqual([r.list[0].state, r.list[0].call], ['other', true]);
  r = await s.look(h('0'));
  assert.deepEqual([r.state, r.silent], ['none', ['dead']], 'a network that did not answer is said');
  assert.equal((await s.look(ME)).state, 'my-address');
  assert.deepEqual([(await s.look(PAUL)).state, (await s.look(PAUL)).name], ['address', 'Paul']);
  assert.equal((await s.look('4822')).state, 'unread');
  // coin paid by a contract: no line in the receipt, but the history has read it
  s.txs.base[h('7')] = { from: EVE, to: A(0x99), logs: [] };
  s.db
    .prepare(
      "INSERT INTO moves (user_id, chain_id, hash, pos, at, dir, token, symbol, decimals, raw) VALUES (?, 8453, ?, 'c-in2', 1, 'in', 'native', 'ETH', 18, ?)"
    )
    .run(s.me.id, h('7'), String(3n * E));
  r = await s.look(h('7'));
  assert.deepEqual([r.list[0].state, r.list[0].parts[0].amount], ['yours', '3']);
  const eve = s.add(EVE);
  s.who.u = eve;
  assert.notEqual((await s.look(h('7'))).list[0].state, 'yours', 'what one person knows is not told to another');
});
test('a transaction so old that no node gives its receipt any more: never "still waiting"', async (t) => {
  const s = await desk(t);
  s.txs.base = {
    [h('a')]: { from: EVE, to: ME, value: 3n * E, old: true },
    [h('b')]: { from: EVE, to: USDC, input: '0xa9059cbb', old: true },
    [h('c')]: { from: ME, to: PAUL, value: E, input: '0x', old: true },
    [h('d')]: { from: EVE, to: ME, value: E, wait: true, old: true },
  };
  let r = await s.look(h('a'));
  assert.deepEqual([r.list[0].state, r.list[0].parts[0].amount], ['yours', '3'], 'a plain payment in a block went through');
  assert.equal((await s.look(h('c'))).list[0].state, 'sent');
  r = await s.look(h('b'));
  assert.deepEqual([r.list[0].state, r.list[0].at > 0, r.list[0].mine], ['unsure', true, false]);
  assert.equal((await s.look(h('d'))).list[0].state, 'pending');
});
test('Solana and Bitcoin numbers', async (t) => {
  const kp = SOL.fromSeed(Buffer.alloc(64, 3)).address;
  const pal = SOL.fromSeed(Buffer.alloc(64, 4)).address;
  const G = 1_000_000_000;
  const sig = '5'.repeat(88);
  const id = 'c'.repeat(64);
  const odd = {};
  const s = await desk(t, {
    me: { sol: kp, btc: 'bc1qme' },
    RPC: (r) => ({
      call: async (c, m, p) =>
        m === 'getTransaction'
          ? p[0] === sig || odd[p[0]]
            ? {
                blockTime: 1_790_000_000,
                meta: {
                  err: null,
                  fee: 5000,
                  preBalances: [5 * G, 0],
                  postBalances: [3 * G - 5000, 2 * G],
                  preTokenBalances: [],
                  postTokenBalances: [],
                  ...odd[p[0]],
                },
                transaction: { message: { accountKeys: [{ pubkey: pal }, { pubkey: kp }] } },
              }
            : null
          : r.call(c, m, p),
    }),
    btcApi: {
      tx: async (x) => {
        if (x !== id) throw Object.assign(new Error('nope'), { status: 404 });
        return {
          vin: [{ prevout: { scriptpubkey_address: 'bc1qpal' } }],
          vout: [
            { scriptpubkey_address: 'bc1qme', value: 5000 },
            { scriptpubkey_address: 'bc1qpal', value: 1 },
          ],
          status: { confirmed: true, block_time: 1_790_000_000 },
        };
      },
    },
  });
  let r = await s.look(sig);
  assert.deepEqual([r.list[0].state, r.list[0].parts[0].amount, r.list[0].parts[0].symbol], ['yours', '2', 'SOL']);
  s.who.u = { ...s.me, sol_address: null };
  r = await s.look(sig);
  assert.deepEqual([r.list[0].state, r.list[0].parts[0].to], ['other', kp]);
  s.who.u = s.me;
  s.who.u = { ...s.me, sol_address: pal };
  for (const [k, more, want] of [
    ['7', { err: { X: 1 } }, ['failed', true]],
    ['8', { postBalances: [5 * G - 5000, 0] }, ['sent', undefined]],
  ]) {
    odd[k.repeat(88)] = more;
    r = await s.look(k.repeat(88));
    assert.deepEqual([r.list[0].state, r.list[0].mine], want, "one's own, that failed or moved nothing");
  }
  s.who.u = s.me;
  r = await s.look(id);
  assert.deepEqual([r.list.length, r.list[0].state, r.list[0].parts[0].amount], [1, 'yours', '0.00005']);
  assert.equal((await s.look('d'.repeat(64))).state, 'none');
  assert.equal((await s.look('6'.repeat(88))).state, 'none');
});
test('one search at a time, a few per person, and never a load on the networks', async (t) => {
  let go;
  const s = await desk(t, {
    find: {
      holdings: () =>
        new Promise((r) => {
          go = () => r([]);
        }),
    },
  });
  const first = s.post('/api/find/scan');
  await new Promise((r) => {
    setTimeout(r, 150);
  });
  assert.equal((await s.post('/api/find/scan')).status, 429);
  assert.equal((await s.post('/api/find/transaction', { text: h('a') })).status, 429);
  go();
  assert.equal((await first).status, 200);
  for (const bad of [{}, { text: 5 }, { text: ' ' }]) assert.equal((await s.post('/api/find/transaction', bad)).status, 400);
  let blocked = 0;
  for (let i = 0; i < 12; i += 1) if ((await s.post('/api/find/transaction', { text: 'x' })).status === 429) blocked += 1;
  assert.ok(blocked >= 2, 'then a pause is asked');
});
