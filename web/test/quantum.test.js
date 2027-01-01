'use strict';
// "Is the public key already visible?" (/quantum), without a network: the nodes and the Bitcoin index are played here.
//   node --test test/quantum.test.js
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { HDNodeWallet, Mnemonic } = require('ethers');
const { makeQuantum, makeSigned, mountQuantum } = require('../lib/quantum');
const BTC = require('../shared/bitcoin');
const SOL = require('../shared/solana');
const { makeApi } = require('../lib/btcapi');
const NETS = [
  { id: 1, name: 'Ethereum' },
  { id: 8453, name: 'Base' },
  { id: 4663, name: 'Robinhood Chain' },
];
const A = '0x1111111111111111111111111111111111111111';
/** sent: { net: count }, code: { net: code }, down: the nets that do not answer, spent: coins that left a Bitcoin address */
function world({ sent = {}, code = {}, down = [], spent = 0 } = {}) {
  const asked = [];
  let t = 1_000_000;
  const now = { sent, code, down, spent };
  const call = async (c, method, [a]) => {
    asked.push(`${c.id} ${method} ${a}`);
    if (now.down.includes(c.id)) throw new Error('down');
    return method === 'eth_getCode' ? now.code[c.id] || '0x' : `0x${(now.sent[c.id] || 0).toString(16)}`;
  };
  const q = makeQuantum({
    chains: () => NETS,
    call,
    now: () => t,
    btc: () => ({
      is: BTC.isAddress,
      type: BTC.addressType,
      seen: async () => {
        asked.push('btc');
        return { spent: now.spent, got: 1 };
      },
    }),
    sol: () => ({ is: SOL.isAddress, key: SOL.isWallet }),
  });
  return {
    q,
    asked,
    now,
    wait: (ms) => {
      t += ms;
    },
  };
}
test('Ethereum and its family: one transaction anywhere shows the key everywhere', async () => {
  let r = await world().q.look(A);
  assert.equal(r.state, 'hidden');
  assert.equal(r.signed, 0);
  assert.deepEqual(
    r.nets.map((n) => [n.id, n.n]),
    [
      [1, 0],
      [8453, 0],
      [4663, 0],
    ]
  );
  assert.deepEqual(r.unread, []);
  r = await world({ sent: { 4663: 2, 1: 5 } }).q.look(A.toLowerCase());
  assert.equal(r.state, 'shown');
  assert.equal(r.signed, 7);
  assert.deepEqual(
    r.nets.map((n) => n.n),
    [5, 0, 2]
  );
  r = await world({ code: { 8453: `0xef0100${'ab'.repeat(20)}` } }).q.look(A);
  assert.equal(r.state, 'shown', 'a wallet that borrows code has signed for it');
  assert.equal(r.nets[1].lent, true);
  r = await world({ sent: { 1: 1 }, code: { 1: '0x6080', 8453: '0x6080' } }).q.look(A);
  assert.equal(r.state, 'contract', 'a contract has no key: its count is not a signature');
  assert.equal(r.nets[0].n, 0);
  r = await world({ sent: { 8453: 1 }, code: { 1: '0x6080' } }).q.look(A);
  assert.equal(r.state, 'shown', 'the same address, a contract on one network and a person on another');
});
test('a network that does not answer: never "not visible"', async () => {
  const w = world({ down: [8453] });
  let r = await w.q.look(A);
  assert.equal(r.state, 'unsure');
  assert.deepEqual(r.unread, ['Base']);
  w.now.down = [];
  r = await w.q.look(A);
  assert.equal(r.state, 'hidden', 'and it is asked again at once');
  r = await world({ down: [8453], sent: { 1: 1 } }).q.look(A);
  assert.equal(r.state, 'shown', 'one signature is enough to be sure');
  await assert.rejects(world({ down: [1, 8453, 4663] }).q.look(A));
});
test('Solana and Bitcoin: what the address itself says', async () => {
  const w = world({ spent: 0 });
  const look = async (a) => (await w.q.look(a)).state;
  assert.equal(await look('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'), 'always');
  assert.equal(
    await look(
      SOL.tokenAccountOf('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', SOL.TOKEN_PROGRAM)
    ),
    'program'
  );
  assert.equal(await look('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'), 'always');
  assert.equal(w.asked.length, 0, 'nothing to ask for these');
  assert.equal(await look('BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ'), 'hidden');
  assert.equal(await look('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'), 'shown', 'the first address: its key is in the first block');
  const s = world({ spent: 3 });
  const r = await s.q.look('3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy');
  assert.equal(r.state, 'shown');
  assert.equal(r.signed, 3);
  for (const bad of ['', 'hello', '0x12', `${A}00`, 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdz', null, {}])
    assert.equal(await w.q.look(bad), null);
});
test('an answer is kept a few minutes, "not visible" one minute only', async () => {
  const w = world();
  await w.q.look(A);
  const n = w.asked.length;
  await w.q.look(A);
  assert.equal(w.asked.length, n);
  w.wait(61_000);
  w.now.sent = { 1: 1 };
  assert.equal((await w.q.look(A)).state, 'shown');
  const m = w.asked.length;
  w.wait(300_000);
  await w.q.look(A);
  assert.equal(w.asked.length, m);
});
test('the coins that left a Bitcoin address, those on their way too', async () => {
  const api = makeApi({ api: 'http://x' }, async () => ({
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        chain_stats: { spent_txo_count: 2, funded_txo_count: 5 },
        mempool_stats: { spent_txo_count: 1, funded_txo_count: 0 },
      }),
  }));
  assert.deepEqual(await api.seen('a'), { spent: 3, got: 5 });
});
test('a payment without gas or an order on Hyperliquid shows the key too, and only the wallets of the account are read', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    "CREATE TABLE gasless (user_id INTEGER); CREATE TABLE transactions (user_id INTEGER, chain_id INTEGER); CREATE TABLE perp_agents (address TEXT, user_id INTEGER); INSERT INTO gasless VALUES (1); INSERT INTO transactions VALUES (2, 501), (3, 8453), (6, 77); INSERT INTO perp_agents VALUES ('0xAbC', 9)"
  );
  const signed = makeSigned(db, { sol: 501, btc: 77 });
  assert.deepEqual(
    [signed({ id: 6 }), signed({ id: 6 }, 'btc'), signed({ id: 3 }, 'btc')],
    [false, true, false],
    'each key has its own networks'
  );
  assert.equal(makeSigned(db)({ id: 2 }, 'btc'), false);
  assert.deepEqual(
    [1, 2, 3, 4].map((id) => signed({ id, address: '0x' })),
    [true, false, true, false]
  );
  assert.equal(signed({ id: 5, address: '0xABC' }), true, 'the order was signed by this address');
  const routes = {};
  const app = {
    post: (p, ...f) => {
      routes[p] = f;
    },
    get: (p, ...f) => {
      routes[p] = f;
    },
  };
  const res = () => {
    const r = {
      code: 200,
      set: () => r,
      json: (b) => {
        r.body = b;
        return r;
      },
    };
    return r;
  };
  const fail = (r, code, error) => {
    r.code = code;
    r.body = { error };
    return r;
  };
  let left = 2;
  const limiter = () => ({
    check: () => left > 0,
    hit: () => {
      left -= 1;
    },
  });
  const w = world();
  const B58 = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
  mountQuantum(app, {
    fail,
    limiter,
    quantum: w.q,
    place: () => 'p',
    needAccount: null,
    family: () => [
      { id: 1, address: A, sol: B58, ref: 'main' },
      { id: 4, address: `0x${'22'.repeat(20)}`, ref: 'abcdefghij' },
    ],
    view: (x) => ({ id: x.ref, name: null, kind: 'evm', address: x.address, solAddress: x.sol || null, btcAddress: null }),
    signed,
  });
  const mine = res();
  await routes['/api/quantum/mine'][1]({ account: { id: 1 } }, mine);
  assert.deepEqual(
    mine.body.wallets.map((x) => [x.id, x.evm.state, !!x.evm.quiet, x.sol && x.sol.state]),
    [
      ['main', 'shown', true, 'always'],
      ['abcdefghij', 'hidden', false, null],
    ]
  );
  const one = res();
  await routes['/api/quantum'][0]({ body: { address: A } }, one);
  assert.equal(one.body.state, 'hidden', 'what we know of a member is not told to a stranger');
  const stop = res();
  await routes['/api/quantum'][0]({ body: { address: A } }, stop);
  assert.equal(stop.code, 429);
});
test('a reserve address is the next one of the same words, as the other wallet apps count them', () => {
  const words = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const seed = Mnemonic.fromPhrase(words).computeSeed();
  const b = Uint8Array.from(Buffer.from(seed.slice(2), 'hex'));
  // the two first addresses of the official test of BIP84, and the two first accounts that MetaMask shows for these words
  assert.equal(BTC.fromSeed(b).address, 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
  assert.equal(BTC.fromSeed(b, 1).address, 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g');
  assert.equal(HDNodeWallet.fromPhrase(words).address, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
  assert.equal(HDNodeWallet.fromPhrase(words, '', "m/44'/60'/0'/0/1").address, '0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0');
});
