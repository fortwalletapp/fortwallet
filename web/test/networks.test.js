'use strict';
// Networks added by users, the guarded RPC client, invites and permissions: node --test test/networks.test.js
process.env.KEYSTORE_MIN_SCRYPT_N = '1024';
process.env.FW_TEST_KEYSTORES = '1';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Wallet, encryptKeystoreJson, isAddress, Interface, AbiCoder } = require('ethers');
const { createApp } = require('../server');
const Safe = require('../lib/saferpc');
const LIFI = require('../lib/lifi');
const SOL = require('../shared/solana');
const { CATALOG } = require('../lib/networks');
const Dex = require('../lib/dex');
const { readApproval } = require('../lib/permissions');
const NATIVE = '0x0000000000000000000000000000000000000000';
const VAULT = '0x00000000000000000000000000000000000000fa';

// a tiny EVM node: one token, one vault factory, receipts always fine
const E = new Interface([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
]);
const TOKEN = '0x00000000000000000000000000000000000000cc';
const coder = AbiCoder.defaultAbiCoder();
function node(chainId, state = {}) {
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => {
      b += d;
    });
    req.on('end', () => {
      if (state.redirect) {
        res.writeHead(302, { Location: state.redirect });
        res.end();
        return;
      }
      const { method, params } = JSON.parse(b);
      let result = '0x0';
      if (method === 'eth_chainId') result = '0x' + chainId.toString(16);
      if (method === 'eth_blockNumber') result = '0x10';
      if (method === 'eth_getBalance') result = '0xde0b6b3a7640000';
      if (method === 'eth_getTransactionReceipt') result = { status: state.status || '0x1' };
      if (method === 'eth_sendRawTransaction') result = '0x' + '11'.repeat(32);
      if (method === 'eth_call') {
        const to = params[0].to.toLowerCase();
        const sel = params[0].data.slice(0, 10);
        result = '0x';
        if (to === VAULT.toLowerCase())
          result = coder.encode(['address'], [state.vaults && state.vaults.has('0x' + params[0].data.slice(-40)) ? TOKEN : NATIVE]);
        if (to === TOKEN)
          result =
            sel === '0x95d89b41'
              ? coder.encode(['string'], ['<b>GOLD</b>'])
              : sel === '0x313ce567'
                ? coder.encode(['uint8'], [8])
                : sel === '0xdd62ed3e'
                  ? coder.encode(['uint256'], [2n ** 256n - 1n])
                  : coder.encode(['uint256'], [500000000n]);
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
  });
  return new Promise((ok) => {
    srv.listen(0, '127.0.0.1', () => ok({ srv, url: `http://127.0.0.1:${srv.address().port}`, state }));
  });
}
async function start(t, opts = {}) {
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    solana: null,
    bitcoin: null,
    stocksEnabled: false,
    noTimers: true,
    tradeEnabled: true,
    quoteCacheMs: 0,
    lifi: { apiKey: '', integrator: 'fortwallet', fee: 0.008 },
    chains: [{ id: 8453, key: 'base', name: 'Base', short: 'BASE', symbol: 'ETH', rpc: 'http://127.0.0.1:1', explorer: '', tokens: [] }],
    ...opts,
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, () => ok(s));
  });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  let n = 0;
  async function user(extra = {}, fromIp = '9.9.9.9') {
    const w = Wallet.createRandom();
    const k = SOL.fromSeed(crypto.randomBytes(64));
    const keystore = await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, 'a long test password', {
      scrypt: { N: 1024 },
    });
    const H = { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': fromIp };
    const r = await fetch(base + '/api/signup', {
      method: 'POST',
      headers: H,
      body: JSON.stringify({
        email: `u${n++}-${Date.now()}@example.com`,
        auth: 'aa'.repeat(32),
        address: w.address,
        keystore,
        solAddress: k.address,
        solProof: SOL.sign(k.secret, `Fort Wallet Solana key\nAccount: ${w.address}`),
        ...extra,
      }),
    });
    assert.equal(r.status, 200, await r.clone().text());
    const Cookie = String(r.headers.get('set-cookie')).split(';')[0];
    const get = async (p) => {
      const x = await fetch(base + p, { headers: { Cookie } });
      return { s: x.status, j: await x.json() };
    };
    const post = async (p, b) => {
      const x = await fetch(base + p, { method: 'POST', headers: { ...H, Cookie }, body: JSON.stringify(b) });
      return { s: x.status, j: await x.json() };
    };
    return { w, get, post };
  }
  return { user, base };
}

test('guarded RPC: private, local and odd addresses are refused', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '172.17.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    '::ffff:127.0.0.1',
    '::ffff:a00:1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    'x',
  ])
    assert.equal(Safe.publicIp(ip), false, ip);
  for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(Safe.publicIp(ip), true, ip);
  for (const u of [
    'http://example.com',
    'https://localhost',
    'https://127.0.0.1',
    'https://2130706433',
    'https://0x7f.1',
    'https://[::1]/',
    'https://[::ffff:127.0.0.1]/',
    'https://10.0.0.5',
    'https://proxy',
    'https://db.internal',
    'https://metadata.google.internal/',
    'https://u:p@example.com',
    'https://example.com:22',
    'ftp://example.com',
    'file:///etc/passwd',
    '',
    'https://169.254.169.254/latest',
    'http://127.0.0.1:8080',
  ])
    assert.throws(() => Safe.checkUrl(u), Error, u);
  assert.equal(Safe.checkUrl(' https://rpc.example.org/v1 '), 'https://rpc.example.org/v1');
});
test('guarded RPC: a public name that points to this machine is refused, and redirects are not followed', async (t) => {
  const dns = require('node:dns');
  const real = dns.lookup;
  t.after(() => {
    dns.lookup = real;
  });
  let answer = [{ address: '127.0.0.1', family: 4 }];
  let asked = 0;
  dns.lookup = (h, o, cb) => {
    asked += 1;
    cb(null, answer);
  };
  await assert.rejects(Safe.call('https://rpc.example.org', 'eth_chainId', [], 2000), /did not answer/);
  answer = [
    { address: '1.1.1.1', family: 4 },
    { address: '10.0.0.1', family: 4 },
  ]; // one bad address is enough
  await assert.rejects(Safe.call('https://rpc.example.org', 'eth_chainId', [], 2000), /did not answer/);
  assert.equal(asked, 2);
  dns.lookup = real;
  process.env.FW_TEST_LOCAL_RPC = '1';
  t.after(() => {
    delete process.env.FW_TEST_LOCAL_RPC;
  });
  const inner = await node(5);
  const n = await node(5, { redirect: inner.url });
  t.after(() => {
    n.srv.close();
    inner.srv.close();
  });
  await assert.rejects(Safe.call(n.url, 'eth_chainId', [], 2000), /did not answer/);
});
test('the network list is well formed', () => {
  assert.ok(CATALOG.length >= 40);
  const ids = new Set();
  const names = new Set();
  for (const n of CATALOG) {
    assert.ok(Number.isSafeInteger(n.id) && !ids.has(n.id), n.name);
    ids.add(n.id);
    assert.ok(!names.has(n.name));
    names.add(n.name);
    assert.doesNotThrow(() => Safe.checkUrl(n.rpc));
    if (n.fallbackRpc) assert.doesNotThrow(() => Safe.checkUrl(n.fallbackRpc));
    assert.ok(/^https:\/\/[^\s]+[^/]$/.test(n.explorer), n.explorer); // without LI.FI's contract, no LI.FI route is ever accepted there, and the network must have its own exchange
    if (n.diamond === undefined) {
      assert.equal(LIFI.contractsFor(n.id, {}).size, 0);
      assert.ok(Dex.LISTED[n.id].dexes.length, n.name);
    } else {
      assert.ok(isAddress(n.diamond) && !/^0x0{40}$/.test(n.diamond));
      assert.deepEqual([...LIFI.contractsFor(n.id, {})], [n.diamond.toLowerCase()]);
    }
    if (n.icon) assert.ok(fs.existsSync(path.join(__dirname, '..', 'public/img/crypto/networks', `${n.icon}.svg`)), n.icon);
  }
  for (const id of [1, 10, 56, 137, 4663, 8453, 42161, 501]) assert.ok(!ids.has(id));
});
test('adding a listed network: only for that user, and it can then be traded', async (t) => {
  let asked = null;
  const s = await start(t, {
    lifiGet: async (p, q) => {
      asked = q;
      if (p === '/tokens') return { tokens: { [q.chains]: [] } };
      throw Object.assign(new Error('no route'), { status: 404 });
    },
  });
  const a = await s.user();
  const b = await s.user();
  const quote = `/api/trade/quote?fromChain=43114&toChain=43114&fromToken=${NATIVE}&toToken=${TOKEN}&fromAmount=1000`;
  assert.equal((await a.get(quote)).s, 400);
  assert.equal((await a.get('/api/trade/tokens?chain=43114')).s, 400);
  assert.equal((await a.post('/api/networks', { chainId: 43114 })).s, 200);
  assert.ok((await a.get('/api/chains')).j.chains.some((c) => c.id === 43114 && c.icon === 'avalanche' && !('rpc' in c)));
  assert.ok(!(await b.get('/api/chains')).j.chains.some((c) => c.id === 43114));
  assert.ok((await a.get('/api/trade/config')).j.chains.includes(43114));
  asked = null;
  assert.equal((await a.get(quote)).s, 502);
  assert.equal(asked.fromChain, 43114);
  assert.equal(asked.fee, 0.008);
  assert.equal((await b.get(quote)).s, 400);
  assert.equal((await b.post('/api/rpc/43114', { method: 'eth_blockNumber' })).j.error.message, 'Unknown network.');
  assert.equal((await a.post('/api/networks/remove', { chainId: 43114 })).s, 200);
  assert.equal((await a.get(quote)).s, 400);
  assert.equal((await a.post('/api/networks', { chainId: 424242 })).s, 400);
});
test('adding a network by hand: checked, private to the user, never a fake of a known one, never traded', async (t) => {
  process.env.FW_TEST_LOCAL_RPC = '1';
  t.after(() => {
    delete process.env.FW_TEST_LOCAL_RPC;
  });
  const n = await node(777001);
  const eth = await node(8453);
  const ava = await node(43114);
  t.after(() => {
    n.srv.close();
    eth.srv.close();
    ava.srv.close();
  });
  const s = await start(t);
  const a = await s.user();
  const b = await s.user();
  assert.deepEqual((await a.post('/api/networks/check', { rpc: n.url })).j, { chainId: 777001, state: 'unknown' });
  assert.equal((await a.post('/api/networks/check', { rpc: 'http://127.0.0.1:1' })).s, 400);
  const add = (o) => a.post('/api/networks', { rpc: n.url, name: 'My Chain', symbol: 'MYC', ...o });
  assert.match((await add({ rpc: eth.url })).j.error, /already has/);
  assert.match((await add({ name: 'avalanche' })).j.error, /another network/);
  assert.match((await add({ name: 'Base' })).j.error, /another network/);
  assert.match((await add({ chainId: 5 })).j.error, /belongs to chain 777001/);
  assert.equal((await add({ explorer: 'javascript:alert(1)' })).s, 400);
  assert.equal((await add({ symbol: '<>' })).s, 400);
  const l = await add({ rpc: ava.url, name: 'Trap' });
  assert.equal(l.j.name, 'Avalanche'); // our address is used, not theirs
  assert.ok(!(await a.get('/api/networks')).j.added.some((x) => x.rpc === ava.url));
  await a.post('/api/networks/remove', { chainId: 43114 });
  assert.equal((await add({ name: '<img> My "Chain"' })).s, 200);
  const c = (await a.get('/api/chains')).j.chains.find((x) => x.id === 777001);
  assert.equal(c.name, 'img My Chain');
  assert.equal(c.custom, true);
  assert.ok(!('rpc' in c));
  const row = (await a.get('/api/portfolio')).j.chains.find((x) => x.chainId === 777001);
  assert.equal(row.assets[0].balance, '1000000000000000000');
  assert.equal(row.assets[0].usd, null);
  assert.ok(!(await b.get('/api/portfolio')).j.chains.some((x) => x.chainId === 777001));
  assert.ok(!(await a.get('/api/trade/config')).j.chains.includes(777001));
  // a token on it: read from the contract, its name cleaned
  assert.equal((await a.post('/api/tokens', { chainId: 777001, address: '0x00000000000000000000000000000000000000dd' })).s, 404);
  const tk = await a.post('/api/tokens', { chainId: 777001, address: TOKEN });
  assert.deepEqual(tk.j.token, { chainId: 777001, address: TOKEN, symbol: 'bGOLD/b', decimals: 8 });
  const row2 = (await a.get('/api/portfolio')).j.chains.find((x) => x.chainId === 777001);
  assert.ok(row2.assets.some((x) => x.token === TOKEN && x.balance === '500000000'));
  await a.post('/api/tokens/remove', { chainId: 777001, address: TOKEN });
  assert.equal((await a.get('/api/tokens')).j.tokens.length, 0);
  // an approval sent there is listed as a permission
  const data = new Interface(['function approve(address,uint256)']).encodeFunctionData('approve', [VAULT, 5n]);
  const raw = await a.w.signTransaction({ chainId: 777001, nonce: 0, to: TOKEN, data, gasLimit: 60000n, gasPrice: 1n, type: 0 });
  assert.ok((await a.post('/api/rpc/777001', { method: 'eth_sendRawTransaction', params: [raw] })).j.result);
  const p = (await a.get('/api/permissions')).j.permissions;
  assert.equal(p.length, 1);
  assert.equal(p[0].unlimited, true);
  assert.equal(p[0].spender, VAULT.toLowerCase());
  assert.equal((await b.get('/api/permissions')).j.permissions.length, 0);
});
test('permissions: approvals are recognised in a transaction', () => {
  const I = new Interface([
    'function approve(address,uint256)',
    'function setApprovalForAll(address,bool)',
    'function transfer(address,uint256)',
  ]);
  assert.deepEqual(readApproval(I.encodeFunctionData('approve', [VAULT, 1n])), { spender: VAULT.toLowerCase(), nft: false });
  assert.deepEqual(readApproval(I.encodeFunctionData('setApprovalForAll', [VAULT, true])), { spender: VAULT.toLowerCase(), nft: true });
  assert.equal(readApproval(I.encodeFunctionData('transfer', [VAULT, 1n])), null);
  assert.equal(readApproval('0x'), null);
  assert.equal(readApproval('0x095ea7b3'), null);
});
test('invites: 5 friends with a vault and a real $20 swap make swaps free for good', async (t) => {
  const vaults = new Set();
  const n = await node(31337, { vaults });
  t.after(() => n.srv.close());
  const DIA = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE';
  let usd = '25';
  let seq = 0;
  let lastFee;
  const s = await start(t, {
    vaultFactories: { 31337: VAULT },
    chains: [{ id: 31337, key: 'local', name: 'Local', short: 'L', symbol: 'ETH', rpc: n.url, explorer: '', tokens: [], testnet: true }],
    lifiGet: async (p, q) => {
      lastFee = q.fee;
      seq += 1;
      return {
        action: {
          fromChainId: 31337,
          toChainId: 31337,
          fromToken: { address: q.fromToken },
          toToken: { address: q.toToken },
          fromAmount: q.fromAmount,
          fromAddress: q.fromAddress,
          toAddress: q.toAddress,
        },
        estimate: { fromAmount: q.fromAmount, toAmount: '10', toAmountMin: '9', fromAmountUSD: usd, toAmountUSD: usd },
        transactionRequest: {
          to: DIA,
          data: require('./route-data')(q, '9') + String(seq).padStart(64, '0'),
          value: q.fromToken === NATIVE ? q.fromAmount : '0x0',
          chainId: 31337,
        },
      };
    },
  });
  const boss = await s.user({}, '1.2.3.4');
  const { code, need } = (await boss.get('/api/referrals')).j;
  assert.match(code, /^[A-HJKMNP-Z2-9]{8}$/);
  assert.equal(need, 5);
  const swap = async (u) => {
    const { j } = await u.get(`/api/trade/quote?fromChain=31337&toChain=31337&fromToken=${NATIVE}&toToken=${TOKEN}&fromAmount=1000`);
    const tr = j.quote.transactionRequest;
    const raw = await u.w.signTransaction({
      chainId: 31337,
      nonce: 0,
      to: tr.to,
      data: tr.data,
      value: 1n,
      gasLimit: 90000n,
      gasPrice: 1n,
      type: 0,
    });
    assert.ok((await u.post('/api/rpc/31337', { method: 'eth_sendRawTransaction', params: [raw] })).j.result);
  };
  const DB = Date.now;
  let shift = 0;
  Date.now = () => DB() + shift;
  t.after(() => {
    Date.now = DB;
  });
  const look = async () => {
    shift += 61_000;
    return (await boss.get('/api/referrals')).j;
  };
  const same = await s.user({ ref: code }, '1.2.3.4');
  vaults.add(same.w.address.toLowerCase());
  await swap(same); // same connection: shown, not counted
  usd = '5';
  const small = await s.user({ ref: code.toLowerCase() }, '8.8.8.1');
  vaults.add(small.w.address.toLowerCase());
  await swap(small);
  usd = '25'; // under $20
  const noVault = await s.user({ ref: code }, '8.8.8.2');
  await swap(noVault);
  await s.user({ ref: 'WRONG234' }, '8.8.8.3');
  await s.user({ ref: { a: 1 } }, '8.8.8.4');
  let r = await look();
  assert.equal(r.friends.length, 3);
  assert.equal(r.counted, 0);
  assert.ok(r.friends.some((f) => f.samePlace));
  assert.ok(!JSON.stringify(r).includes('@') && !JSON.stringify(r).includes('0x'));
  for (let i = 0; i < 4; i++) {
    const f = await s.user({ ref: code }, `7.7.7.${i}`);
    vaults.add(f.w.address.toLowerCase());
    await swap(f);
  }
  r = await look();
  assert.equal(r.counted, 4);
  assert.equal(r.free, false);
  await swap(boss);
  assert.equal(lastFee, 0.008);
  vaults.add(noVault.w.address.toLowerCase());
  r = await look();
  assert.equal(r.counted, 5);
  assert.equal(r.free, true);
  await swap(boss);
  assert.equal(lastFee, undefined);
  assert.equal((await boss.get('/api/trade/config')).j.fee, 0);
});
