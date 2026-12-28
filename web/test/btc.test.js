'use strict';
// Bitcoin on the server: key proofs, activation, balances, coins, and the relay that only accepts transactions
// signed by the account's own Bitcoin key. The Bitcoin network is a stub here: node --test test/btc.test.js
process.env.KEYSTORE_MIN_SCRYPT_N = process.env.KEYSTORE_MIN_SCRYPT_N || '1024';
process.env.FW_TEST_KEYSTORES = '1';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { Wallet, encryptKeystoreJson } = require('ethers');
const { createApp } = require('../server');
const SOL = require('../shared/solana');
const B = require('../shared/bitcoin');
const Chains = require('../lib/chains');

const seal = (w, pw) => encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, pw, { scrypt: { N: 1024 } });
const solFor = (evm) => {
  const k = SOL.fromSeed(crypto.randomBytes(64));
  return { solAddress: k.address, solProof: SOL.sign(k.secret, `Fort Wallet Solana key\nAccount: ${evm}`) };
};
const btcFor = (evm) => {
  const k = B.fromSeed(crypto.randomBytes(64));
  return { k, btcAddress: k.address, btcProof: B.signProof(k.secret, evm) };
};

function stubNetwork() {
  const s = { utxos: new Map(), sent: [], refuse: false, down: false };
  s.api = {
    async balance(a) {
      if (s.down) throw new Error('down');
      return (s.utxos.get(a) || []).reduce((n, u) => n + BigInt(u.value), 0n);
    },
    async utxos(a) {
      if (s.down) throw new Error('down');
      return s.utxos.get(a) || [];
    },
    async fees() {
      return { fast: 20, normal: 10, slow: 5, minimum: 1 };
    },
    async broadcast(hex) {
      if (s.refuse) {
        const e = new Error('bad-txns-inputs-missingorspent');
        e.refused = true;
        throw e;
      }
      s.sent.push(hex);
      return B.sign
        ? B.parse(hex) &&
            require('../shared/bitcoin').toHex(
              require('@noble/hashes/sha256')
                .sha256(require('@noble/hashes/sha256').sha256(Buffer.from(stripWitness(hex), 'hex')))
                .reverse()
            )
        : '';
    },
    async status() {
      return { confirmed: true };
    },
  };
  return s;
}
// the legacy serialization (for the txid), rebuilt from our own parser
function stripWitness(hex) {
  const t = B.parse(hex);
  const vi = (n) =>
    n < 0xfd ? n.toString(16).padStart(2, '0') : 'fd' + (n & 255).toString(16).padStart(2, '0') + (n >> 8).toString(16).padStart(2, '0');
  const le = (n, bytes) => {
    const b = Buffer.alloc(bytes);
    if (bytes === 8) b.writeBigUInt64LE(BigInt(n));
    else b.writeUInt32LE(n);
    return b.toString('hex');
  };
  let out = le(t.version, 4) + vi(t.inputs.length);
  for (const i of t.inputs) out += Buffer.from(i.txid, 'hex').reverse().toString('hex') + le(i.vout, 4) + '00' + 'fdffffff';
  out += vi(t.outputs.length);
  for (const o of t.outputs) out += le(o.value, 8) + vi(o.script.length) + B.toHex(o.script);
  return out + '00000000';
}

async function start(net, opts = {}) {
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    chains: [],
    solana: null,
    bitcoin: Chains.loadBitcoin({}),
    btcApi: net.api,
    ...opts,
  });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (path, body, cookie) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base, ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
  const get = (path, cookie) => fetch(base + path, { headers: cookie ? { Cookie: cookie } : {} });
  async function signup(extra = {}) {
    const w = Wallet.createRandom();
    const btc = btcFor(w.address);
    const body = {
      email: `b${crypto.randomBytes(5).toString('hex')}@example.com`,
      auth: 'aa'.repeat(32),
      address: w.address,
      keystore: await seal(w, 'a long test password'),
      ...solFor(w.address),
      btcAddress: btc.btcAddress,
      btcProof: btc.btcProof,
      ...extra,
    };
    const r = await post('/api/signup', body);
    return { r, w, btc, body, cookie: r.status === 200 ? String(r.headers.get('set-cookie')).split(';')[0] : null };
  }
  return { srv, base, post, get, signup };
}

test('bitcoin: sign-up stores a proven Bitcoin address; a wrong proof is refused', async (t) => {
  const net = stubNetwork();
  const s = await start(net);
  t.after(() => s.srv.close());
  const a = await s.signup();
  assert.equal(a.r.status, 200);
  const me = await (await s.get('/api/me', a.cookie)).json();
  assert.equal(me.btcAddress, a.btc.btcAddress);
  const chains = await (await s.get('/api/chains')).json();
  assert.equal(chains.bitcoin.id, 20000000000001);
  assert.equal(chains.bitcoin.symbol, 'BTC');
  assert.equal(chains.bitcoin.api, undefined, 'no API address sent to the browser');
  // a proof made for another account, or a taproot/legacy address, is refused
  const other = btcFor('0x0000000000000000000000000000000000000001');
  assert.equal((await s.signup({ btcAddress: other.btcAddress, btcProof: other.btcProof })).r.status, 400);
  assert.equal((await s.signup({ btcAddress: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', btcProof: '00'.repeat(65) })).r.status, 400);
  // older pages that send no Bitcoin address still work
  const old = await s.signup({ btcAddress: undefined, btcProof: undefined });
  assert.equal(old.r.status, 200);
  assert.equal((await (await s.get('/api/me', old.cookie)).json()).btcAddress, null);
});

test('bitcoin: an older account activates once, with its password and the key proof', async (t) => {
  const net = stubNetwork();
  const s = await start(net);
  t.after(() => s.srv.close());
  const a = await s.signup({ btcAddress: undefined, btcProof: undefined });
  const btc = btcFor(a.w.address);
  assert.equal(
    (await s.post('/api/wallet/bitcoin', { auth: 'bb'.repeat(32), btcAddress: btc.btcAddress, btcProof: btc.btcProof }, a.cookie)).status,
    401,
    'wrong password'
  );
  const thief = btcFor(a.w.address); // a different key, with a valid proof for it, but sent with a bad proof pairing
  assert.equal(
    (await s.post('/api/wallet/bitcoin', { auth: 'aa'.repeat(32), btcAddress: btc.btcAddress, btcProof: thief.btcProof }, a.cookie)).status,
    400
  );
  assert.equal(
    (await s.post('/api/wallet/bitcoin', { auth: 'aa'.repeat(32), btcAddress: btc.btcAddress, btcProof: btc.btcProof }, a.cookie)).status,
    200
  );
  const again = await (
    await s.post('/api/wallet/bitcoin', { auth: 'aa'.repeat(32), btcAddress: thief.btcAddress, btcProof: thief.btcProof }, a.cookie)
  ).json();
  assert.equal(again.btcAddress, btc.btcAddress, 'set once: a later call cannot replace it');
  assert.equal((await s.post('/api/wallet/bitcoin', {}, null)).status, 401);
});

test('bitcoin: balance in the portfolio, coins and fees for the owner only', async (t) => {
  const net = stubNetwork();
  const s = await start(net);
  t.after(() => s.srv.close());
  const a = await s.signup();
  net.utxos.set(a.btc.btcAddress, [
    { txid: 'aa'.repeat(32), vout: 0, value: 150000, confirmed: true },
    { txid: 'bb'.repeat(32), vout: 1, value: 50000, confirmed: false },
  ]);
  const pf = await (await s.get('/api/portfolio', a.cookie)).json();
  const row = pf.chains.find((r) => r.chainId === 20000000000001);
  assert.equal(row.assets[0].symbol, 'BTC');
  assert.equal(row.assets[0].balance, '200000');
  assert.equal(row.assets[0].decimals, 8);
  const u = await (await s.get('/api/btc/utxos', a.cookie)).json();
  assert.equal(u.utxos.length, 2);
  assert.equal(u.address, a.btc.btcAddress);
  assert.equal((await (await s.get('/api/btc/fees', a.cookie)).json()).normal, 10);
  assert.equal((await s.get('/api/btc/utxos')).status, 401);
  net.down = true; // network down: the last balance is kept, marked as such
  const pf2 = await (await s.get('/api/portfolio?fresh=1', a.cookie)).json();
  const row2 = pf2.chains.find((r) => r.chainId === 20000000000001);
  assert.equal(row2.assets[0].balance, '200000');
  assert.equal(row2.stale, true);
  assert.equal((await s.get('/api/btc/utxos', a.cookie)).status, 502);
});

test("bitcoin relay: only a transaction spent by the account's own key; it is recorded in the history", async (t) => {
  const net = stubNetwork();
  const s = await start(net);
  t.after(() => s.srv.close());
  const a = await s.signup();
  const b = await s.signup();
  const utxos = [{ txid: 'cc'.repeat(32), vout: 0, value: 300000 }];
  const dest = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
  const mine = B.sign(a.btc.k.secret, B.plan({ utxos, to: dest, amount: 100000n, feeRate: 10, change: a.btc.btcAddress }));
  const theirs = B.sign(b.btc.k.secret, B.plan({ utxos, to: dest, amount: 100000n, feeRate: 10, change: b.btc.btcAddress }));
  let r = await s.post('/api/btc/broadcast', { hex: theirs.hex }, a.cookie);
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /not signed by your Bitcoin key/);
  assert.equal((await s.post('/api/btc/broadcast', { hex: 'zz' }, a.cookie)).status, 400);
  assert.ok([400, 413].includes((await s.post('/api/btc/broadcast', { hex: 'ab'.repeat(200001) }, a.cookie)).status), 'oversized: refused');
  assert.equal(net.sent.length, 0);
  r = await s.post('/api/btc/broadcast', { hex: mine.hex }, a.cookie);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.txid, mine.txid);
  assert.equal(net.sent.length, 1);
  const txs = (await (await s.get('/api/transactions', a.cookie)).json()).transactions;
  assert.equal(txs[0].hash, mine.txid);
  assert.equal(txs[0].recipient, dest);
  assert.equal(txs[0].amount, '100000');
  assert.equal(txs[0].kind, 'native');
  assert.equal(txs[0].status, 'confirmed', 'status read from the network');
  net.refuse = true;
  r = await s.post('/api/btc/broadcast', { hex: mine.hex }, a.cookie);
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /refused/);
  // contacts accept Bitcoin addresses (bc1 stored in lower case)
  assert.equal((await s.post('/api/contacts', { address: dest.toUpperCase(), label: 'Cold storage' }, a.cookie)).status, 200);
  const book = await (await s.get('/api/address-book', a.cookie)).json();
  assert.ok(book.contacts.some((c) => c.address === dest));
});

test('bitcoin: off with BTC_ENABLED=0', async (t) => {
  const net = stubNetwork();
  const s = await start(net, { bitcoin: null });
  t.after(() => s.srv.close());
  const a = await s.signup({ btcAddress: undefined, btcProof: undefined });
  assert.equal((await (await s.get('/api/chains')).json()).bitcoin, null);
  assert.equal((await s.get('/api/btc/utxos', a.cookie)).status, 404);
  assert.equal(Chains.loadBitcoin({ BTC_ENABLED: '0' }), null);
});

test('BNB Chain: in the network list with its 18-decimal USDT and USDC', () => {
  const bsc = Chains.load({}).find((c) => c.id === 56);
  assert.equal(bsc.symbol, 'BNB');
  assert.equal(bsc.explorer, 'https://bscscan.com');
  assert.deepEqual(
    bsc.tokens.map((t) => [t.symbol, t.decimals]),
    [
      ['USDT', 18],
      ['USDC', 18],
    ]
  );
});
