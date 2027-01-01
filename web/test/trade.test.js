'use strict';
// Buy & Bridge server rules, with the route service (LI.FI) replaced by a stub: node --test test/trade.test.js
process.env.KEYSTORE_MIN_SCRYPT_N = process.env.KEYSTORE_MIN_SCRYPT_N || '1024'; // fast test keystores
process.env.FW_TEST_KEYSTORES = '1'; // audit I-22: the low floor needs this flag
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { Wallet, encryptKeystoreJson } = require('ethers');
const { createApp } = require('../server');
const LIFI = require('../lib/lifi');
const SOL = require('../shared/solana');

const DIAMOND = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE';
const RH_DIAMOND = '0xB477751B76CF82d00a686A1232f5fCD772414Af3';
const NATIVE = '0x0000000000000000000000000000000000000000';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const RH_TOKEN = '0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34';
const SOL_NATIVE = '11111111111111111111111111111111';
const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const chains = [
  {
    id: 8453,
    key: 'base',
    name: 'Base',
    short: 'BASE',
    symbol: 'ETH',
    color: '#5B8DFF',
    rpc: 'http://127.0.0.1:1',
    explorer: '',
    tokens: [],
  },
  {
    id: 4663,
    key: 'robinhood',
    name: 'Robinhood Chain',
    short: 'RH',
    symbol: 'ETH',
    color: '#C8F031',
    rpc: 'http://127.0.0.1:1',
    explorer: '',
    tokens: [],
  },
];
const solana = {
  id: 501,
  key: 'solana',
  name: 'Solana',
  short: 'SOL',
  symbol: 'SOL',
  color: '#14F195',
  rpc: 'http://127.0.0.1:1',
  explorer: '',
  decimals: 9,
  tokens: [],
};

// What the stub route service answers. Each test can change `tamper` to alter the next quote.
const routeData = require('./route-data');
let tamper = (q) => q;
let lastQuery = null;
const manyTokens = Array.from({ length: 450 }, (_, i) => ({
  address: '0x' + (i + 1).toString(16).padStart(40, '0'),
  symbol: `T${i}`,
  name: `Token ${i}`,
  decimals: 18,
  verificationStatus: i === 10 ? 'flagged' : 'verified',
}));
function stub(path, params) {
  if (path === '/tokens') {
    if (String(params.chains) === String(LIFI.SOLANA_LIFI_ID))
      return {
        tokens: { [params.chains]: [{ address: SOL_USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, verificationStatus: 'verified' }] },
      };
    return { tokens: { [params.chains]: manyTokens } };
  }
  if (path === '/token') return { address: params.token, symbol: 'TKN', name: 'Token', decimals: 18 };
  if (path === '/quote') {
    lastQuery = params;
    const evm = params.fromChain !== LIFI.SOLANA_LIFI_ID;
    const q = {
      tool: 'fly',
      action: {
        fromChainId: params.fromChain,
        toChainId: params.toChain,
        fromToken: { address: params.fromToken },
        toToken: { address: params.toToken },
        fromAmount: params.fromAmount,
        fromAddress: params.fromAddress,
        toAddress: params.toAddress,
        slippage: params.slippage,
      },
      estimate: {
        fromAmount: params.fromAmount,
        toAmount: '1000',
        toAmountMin: '995',
        approvalAddress: evm ? (params.fromChain === 4663 ? RH_DIAMOND : DIAMOND) : undefined,
      },
      transactionRequest: evm
        ? {
            to: params.fromChain === 4663 ? RH_DIAMOND : DIAMOND,
            data: routeData(params, '995'),
            value: params.fromToken === NATIVE ? params.fromAmount : '0x0',
            chainId: params.fromChain,
            from: params.fromAddress,
          }
        : { data: 'AQID' },
    };
    return tamper(q);
  }
  throw new Error('unexpected ' + path);
}

async function start(opts = {}) {
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    chains,
    solana,
    stocksEnabled: false,
    noTimers: true,
    tradeEnabled: true,
    lifi: { apiKey: '', integrator: 'fortwallet', fee: 0 },
    lifiGet: async (p, q) => stub(p, q),
    quoteCacheMs: 0,
    ...opts,
  });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  // a user with an EVM wallet and a dedicated Solana key
  const w = Wallet.createRandom();
  const keystore = await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, 'a long test password', {
    scrypt: { N: 1024 },
  });
  const k = SOL.fromSeed(crypto.randomBytes(64));
  const r = await fetch(base + '/api/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({
      email: `t${Date.now()}@example.com`,
      auth: 'aa'.repeat(32),
      address: w.address,
      keystore,
      solAddress: k.address,
      solProof: SOL.sign(k.secret, `Fort Wallet Solana key\nAccount: ${w.address}`),
    }),
  });
  assert.equal(r.status, 200, await r.clone().text());
  const cookie = String(r.headers.get('set-cookie')).split(';')[0];
  const get = (path) => fetch(base + path, { headers: { Cookie: cookie }, redirect: 'manual' });
  return { srv, base, get, evm: w.address, sol: k.address, cookie, app };
}
const quoteUrl = (o) =>
  '/api/trade/quote?' +
  new URLSearchParams({ fromChain: 8453, toChain: 8453, fromToken: NATIVE, toToken: USDC, fromAmount: '1000000', slippage: '0.005', ...o });

test('Buy & Bridge is off unless enabled', async (t) => {
  const s = await start({ tradeEnabled: false });
  t.after(() => s.srv.close());
  assert.equal((await s.get('/api/trade/config')).status, 404);
  assert.equal((await s.get(quoteUrl({}))).status, 404);
  assert.equal((await s.get('/app/trade')).status, 404);
});

test("quotes: always from and to the user's own wallets, Fort Wallet fee only with an integrator", async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  tamper = (q) => q;
  assert.equal((await s.get('/app/trade')).status, 200);
  const r = await s.get(
    quoteUrl({ toAddress: '0x000000000000000000000000000000000000dEaD', fromAddress: '0x000000000000000000000000000000000000dEaD' })
  );
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(lastQuery.fromAddress, s.evm);
  assert.equal(lastQuery.toAddress, s.evm);
  assert.equal(lastQuery.fee, undefined, 'no fee parameter without an integrator');
  assert.equal((await (await s.get('/api/trade/config')).json()).fee, 0);
  // Solana: the user's Solana address on both sides
  const rs = await s.get(quoteUrl({ fromChain: 501, toChain: 501, fromToken: SOL_NATIVE, toToken: SOL_USDC }));
  assert.equal(rs.status, 200, await rs.clone().text());
  assert.equal(lastQuery.fromAddress, s.sol);
  assert.equal(lastQuery.toAddress, s.sol);
  assert.equal(lastQuery.fromChain, LIFI.SOLANA_LIFI_ID);
  // a bridge Base -> Solana goes to the user's Solana address
  const rb = await s.get(quoteUrl({ toChain: 501, toToken: SOL_USDC }));
  assert.equal(rb.status, 200, await rb.clone().text());
  assert.equal(lastQuery.toAddress, s.sol);
  // bad input
  assert.equal((await s.get(quoteUrl({ fromAmount: '0' }))).status, 400);
  assert.equal((await s.get(quoteUrl({ fromAmount: '1.5' }))).status, 400);
  assert.equal((await s.get(quoteUrl({ toToken: 'USDC' }))).status, 400, 'token must be an address');
  assert.equal((await s.get(quoteUrl({ toChain: 1 }))).status, 400, 'network not enabled');
});

test('quotes: a tampered route is refused (Fort Check on the server)', async (t) => {
  const s = await start();
  t.after(() => {
    s.srv.close();
    tamper = (q) => q;
  });
  const cases = [
    [
      'destination is another wallet',
      (q) => {
        q.action.toAddress = '0x000000000000000000000000000000000000dEaD';
        return q;
      },
      'your own wallet',
    ],
    [
      'transaction to an unknown contract',
      (q) => {
        q.transactionRequest.to = '0x000000000000000000000000000000000000bEEF';
        return q;
      },
      'unknown contract',
    ],
    [
      'approval to an unknown contract',
      (q) => {
        q.estimate.approvalAddress = '0x000000000000000000000000000000000000bEEF';
        return q;
      },
      'approval to an unknown',
    ],
    [
      'another amount',
      (q) => {
        q.action.fromAmount = '9999999';
        q.estimate.fromAmount = '9999999';
        return q;
      },
      'another amount',
    ],
    [
      'another token',
      (q) => {
        q.action.toToken.address = '0x000000000000000000000000000000000000bEEF';
        return q;
      },
      'other tokens',
    ],
    [
      'no minimum',
      (q) => {
        q.estimate.toAmountMin = '0';
        return q;
      },
      'no valid minimum',
    ],
    [
      'minimum above the estimate',
      (q) => {
        q.estimate.toAmountMin = '5000';
        return q;
      },
      'no valid minimum',
    ],
    [
      'another network in the transaction',
      (q) => {
        q.transactionRequest.chainId = 1;
        return q;
      },
      'another network',
    ],
    [
      'incomplete route',
      (q) => {
        delete q.transactionRequest;
        return q;
      },
      'incomplete',
    ],
  ];
  for (const [name, fn, msg] of cases) {
    tamper = fn;
    const r = await s.get(quoteUrl({}));
    assert.equal(r.status, 502, name);
    assert.match((await r.json()).error, new RegExp(msg), name);
  }
  // Solana addresses are case-sensitive
  tamper = (q) => {
    q.action.toAddress = q.action.toAddress.toLowerCase();
    return q;
  };
  assert.equal((await s.get(quoteUrl({ fromChain: 501, toChain: 501, fromToken: SOL_NATIVE, toToken: SOL_USDC }))).status, 502);
});

test("quotes: Robinhood Chain uses LI.FI's own contract there, and only that one", async (t) => {
  const s = await start();
  t.after(() => {
    s.srv.close();
    tamper = (q) => q;
  });
  tamper = (q) => q;
  assert.equal((await s.get(quoteUrl({ fromChain: 4663, toChain: 4663, toToken: RH_TOKEN }))).status, 200);
  tamper = (q) => {
    q.transactionRequest.to = DIAMOND;
    return q;
  };
  assert.equal(
    (await s.get(quoteUrl({ fromChain: 4663, toChain: 4663, toToken: RH_TOKEN }))).status,
    502,
    'the Base contract address is not accepted on Robinhood Chain'
  );
  // the owner can add a new LI.FI contract without a code change
  assert.ok(LIFI.contractsFor(4663, { LIFI_CONTRACTS_JSON: JSON.stringify({ 4663: [DIAMOND] }) }).has(DIAMOND.toLowerCase()));
});

test('tokens: "unverified" means not on the route service\'s full list', async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  // nothing loaded yet: the list is fetched for the check
  let j = await (await s.get(`/api/trade/token?chain=8453&address=${manyTokens[420].address}`)).json();
  assert.equal(j.listed, true, 'a listed token beyond the first 400 is not flagged');
  j = await (await s.get('/api/trade/token?chain=8453&address=0x000000000000000000000000000000000000bEEF')).json();
  assert.equal(j.listed, false);
  j = await (await s.get(`/api/trade/token?chain=8453&address=${manyTokens[10].address}`)).json();
  assert.equal(j.status, 'flagged');
  assert.equal(j.listed, false, 'a flagged token is never "verified"');
  j = await (await s.get('/api/trade/tokens?chain=8453')).json();
  assert.equal(j.tokens.length, 400, 'the picker gets the first 400');
  assert.ok(!j.tokens.some((t) => t.address === manyTokens[10].address), 'flagged tokens are not offered in the picker');
  j = await (await s.get(`/api/trade/token?chain=501&address=${SOL_USDC}`)).json();
  assert.equal(j.listed, true);
  assert.equal(
    (await s.get('/api/trade/token?chain=501&address=0x000000000000000000000000000000000000bEEF')).status,
    400,
    'EVM address on Solana refused'
  );
});

test('quotes: the same quote within 15 seconds is answered from memory (LI.FI quote limit)', async (t) => {
  let calls = 0;
  const s = await start({
    quoteCacheMs: 15_000,
    lifiGet: async (p, q) => {
      if (p === '/quote') calls += 1;
      return stub(p, q);
    },
  });
  t.after(() => s.srv.close());
  tamper = (q) => q;
  assert.equal((await s.get(quoteUrl({}))).status, 200);
  assert.equal((await s.get(quoteUrl({}))).status, 200);
  assert.equal(calls, 1);
  assert.equal((await s.get(quoteUrl({ fromAmount: '2000000' }))).status, 200);
  assert.equal(calls, 2, 'another amount is a new quote');
});

test('quotes: LI.FI rate limit gives a clear message', async (t) => {
  const s = await start({
    lifiGet: async (p, q) => {
      if (p === '/quote') throw Object.assign(new Error('Too many requests'), { status: 429 });
      return stub(p, q);
    },
  });
  t.after(() => s.srv.close());
  const r = await s.get(quoteUrl({}));
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /busy/);
});

test('a bought token is remembered for the wallet', async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  const post = (body) =>
    fetch(s.base + '/api/trade/record', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: s.base, Cookie: s.cookie },
      body: JSON.stringify(body),
    });
  const hash = '0x' + 'ab'.repeat(32);
  assert.equal(
    (await post({ chainId: 8453, hash, label: 'x', watch: { chainId: 4663, token: RH_TOKEN, symbol: 'USDe', decimals: 18 } })).status,
    200
  );
  assert.equal(
    (await post({ chainId: 8453, hash, label: 'x', watch: { chainId: 4663, token: 'not-an-address', symbol: 'X', decimals: 18 } })).status,
    200,
    'a bad watch entry is ignored'
  );
  const db = s.app.locals.db;
  const rows = db.prepare('SELECT chain_id, token, symbol, decimals FROM watched_tokens').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token, RH_TOKEN.toLowerCase());
  assert.equal(rows[0].chain_id, 4663);
});

test('fee settings: Fort Wallet fee only with an integrator, capped at 3%', () => {
  assert.equal(LIFI.settings({}).fee, 0);
  assert.equal(LIFI.settings({ LIFI_FEE: '0.008' }).fee, 0);
  assert.equal(LIFI.settings({ LIFI_INTEGRATOR: 'fortwallet', LIFI_FEE: '0.008' }).fee, 0.005, 'never more than announced');
  assert.equal(LIFI.settings({ LIFI_INTEGRATOR: 'fortwallet', LIFI_FEE: '0.5' }).fee, 0.005);
  assert.equal(LIFI.settings({ LIFI_INTEGRATOR: 'fortwallet' }).fee, 0.005);
  assert.equal(LIFI.settings({ LIFI_INTEGRATOR: 'fortwallet', LIFI_FEE: '0.002' }).fee, 0.002);
  assert.equal(LIFI.settings({ LIFI_INTEGRATOR: 'fortwallet', LIFI_FEE: 'x' }).fee, 0);
  assert.equal(
    LIFI.settings({ LIFI_DENY_EXCHANGES: 'fly, nordstern,bad&x=1' }).denyExchanges,
    'fly,nordstern',
    'only clean exchange keys pass'
  );
});

test('gas on arrival: asked as a part of the amount, never more than a third, and the ordinary route when none exists', async () => {
  const s = await start();
  try {
    const G = async (u) => {
      const r = await s.get(u);
      return { status: r.status, body: await r.json() };
    };
    const q = (extra) =>
      G(
        `/api/trade/quote?${new URLSearchParams({ fromChain: 8453, toChain: 4663, fromToken: USDC, toToken: RH_TOKEN, fromAmount: '20000000', slippage: 0.005, ...extra })}`
      );
    tamper = (x) => ({ ...x, includedSteps: lastQuery.fromAmountForGas ? [{ type: 'protocol', tool: 'gasZip' }] : [] });
    let r = await q({ gas: '1000000' });
    assert.equal(r.status, 200);
    assert.equal(r.body.quote.gasIncluded, '1000000');
    assert.equal(lastQuery.fromAmountForGas, '1000000');
    for (const bad of ['9000000', '-1', 'abc', '0']) {
      r = await q({ gas: bad });
      assert.equal(r.status, 200);
      assert.equal(r.body.quote.gasIncluded, undefined, bad);
      assert.equal(lastQuery.fromAmountForGas, undefined);
    }
    tamper = (x) => ({ ...x, includedSteps: [] });
    r = await q({ gas: '1000000' });
    assert.equal(r.status, 200);
    assert.equal(r.body.quote.gasIncluded, undefined, 'the route has no such step');
    tamper = (x) =>
      lastQuery.fromAmountForGas ? { ...x, includedSteps: [{ tool: 'gasZip' }], action: { ...x.action, toAddress: USDC } } : x;
    r = await q({ gas: '1000000' });
    assert.equal(r.body.quote.gasIncluded, undefined, 'a route to someone else is dropped');
    assert.equal(r.body.quote.action.toAddress.toLowerCase(), s.evm.toLowerCase());
  } finally {
    tamper = (x) => x;
    s.srv.close();
  }
});
test('WalletConnect: off without a project id; only its page may use its servers and the camera', async () => {
  {
    const s = await start({});
    try {
      const go = async (p, h = {}) => {
        const r = await fetch(s.base + p, { redirect: 'manual', headers: h });
        return r.headers.get('location');
      };
      assert.equal(await go('/app/connect'), '/login?next=connect');
      for (const p of ['/app/send', '/app/menu', '/app/protect']) assert.equal(await go(p), '/login');
      assert.equal(await go('/login?next=connect', { Cookie: s.cookie }), '/app/connect');
      assert.equal(await go('/login?next=//evil.example', { Cookie: s.cookie }), '/app');
    } finally {
      s.srv.close();
    }
  }
  for (const [id, want] of [
    ['', null],
    ['not an id', null],
    ['a'.repeat(32), 'a'.repeat(32)],
  ]) {
    const s = await start({ walletConnectId: id });
    try {
      assert.equal((await (await s.get('/api/walletconnect')).json()).projectId, want);
      if (!want) continue;
      const h = async (p) => {
        const r = await fetch(s.base + p, { headers: { Cookie: s.cookie } });
        return [r.headers.get('content-security-policy'), r.headers.get('permissions-policy')];
      };
      const [c, p] = await h('/app/connect');
      assert.match(c, /wss:\/\/relay\.walletconnect\.org/);
      assert.match(c, /script-src 'self';/);
      assert.match(p, /camera=\(self\)/);
      const [c2, p2] = await h('/app');
      assert.ok(!c2.includes('walletconnect'));
      assert.match(p2, /camera=\(\)/);
    } finally {
      s.srv.close();
    }
  }
});

test('"I have just bought some": a reading that began before is not the answer', async () => {
  const H = require('../lib/holder');
  const { AbiCoder, Interface } = require('ethers');
  let t = 1e12;
  let have = 49_999n;
  let open = null;
  const asked = [];
  const word = (n) => `0x${n.toString(16).padStart(64, '0')}`;
  const call = async (c, m, p) => {
    const now = have;
    asked.push(now);
    if (asked.length === 2)
      await new Promise((ok) => {
        open = ok;
      });
    const d = String((p[0] && p[0].data) || '');
    return d.startsWith('0x313ce567') ? word(0n) : word(now);
  };
  const h = H.makeHolder({
    rule: { chainId: 1, token: '0x1111111111111111111111111111111111111111', decimals: 0, tiers: [{ min: 1, fee: 0 }] },
    chain: { id: 1 },
    call,
    now: () => t,
    vaultOf: async () => null,
  });
  const me = ['0x2222222222222222222222222222222222222222'];
  const old = h.count(me);
  while (!open)
    await new Promise((ok) => {
      setImmediate(ok);
    });
  have = 130_000n;
  t += 1000;
  const fresh = h.count(me, true);
  open();
  assert.equal(await old, 49_999);
  assert.equal(await fresh, 130_000);
});
test('platform token: fee steps at once, vault, imported wallets, locks, lost network', async () => {
  const H = require('../lib/holder');
  const { Interface } = require('ethers');
  const T = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const W = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
  const owner = '0x' + '11'.repeat(20);
  const vault = '0x' + '22'.repeat(20);
  const E = 10n ** 18n;
  for (const bad of ['', 'x', '8453', '8453:0x12', `8453:${USDC}00`, '501:0OIl', `501:${T}`, T])
    assert.equal(H.settings({ HOLDER_TOKEN: bad }), null, bad);
  const rule = H.settings({ HOLDER_TOKEN: ` 8453:${T.toLowerCase()} `, HOLDER_NAME: '<b>FORT' });
  assert.deepEqual(rule, { chainId: 8453, address: T, name: 'bFORT' });
  assert.deepEqual(
    H.TIERS.map((x) => [x.min, x.fee]),
    [
      [100_000, 0.004],
      [1_000_000, 0.003],
      [5_000_000, 0.001],
      [10_000_000, 0],
    ]
  );
  const LADDER = [
    { min: 1, fee: 0.004 },
    { min: 10_000, fee: 0.003 },
    { min: 50_000, fee: 0.001 },
    { min: 100_000, fee: 0 },
  ]; // how steps work, with small numbers
  const bal = {};
  let down = false;
  let t = 1_000_000;
  let asked = 0;
  let multi = true;
  let fam = (u) => [u];
  let locks = [];
  const L = new Interface(require('../public/js/locklib').ABI);
  const held = {};
  const BOX = '0x' + '99'.repeat(20);
  const MC = new Interface([
    'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
  ]);
  const one = (to, data) =>
    to.toLowerCase() === BOX
      ? L.encodeFunctionResult('get', [held[Number(BigInt('0x' + data.slice(10)))]])
      : data === '0x313ce567'
        ? W(18)
        : W(bal['0x' + data.slice(-40)] || 0n);
  const chainCall = async (c, m, [{ to, data }]) => {
    asked += 1;
    if (down) throw new Error('down');
    return /ca11bde/i.test(to)
      ? multi
        ? MC.encodeFunctionResult('aggregate3', [
            MC.decodeFunctionData('aggregate3', data)[0].map((x) => [true, one(x.target, x.callData)]),
          ])
        : '0x'
      : one(to, data);
  };
  const mk = (r, call, v) =>
    H.makeHolder({
      rule: r && { ...r, tiers: LADDER },
      chain: {},
      now: () => t,
      family: (u) => fam(u),
      call,
      vaultOf: async () => v,
      locksOf: (l) => (l.some((a) => a === owner) ? locks : []),
    });
  const h = mk(rule, chainCall, vault);
  const u = { id: 1, address: owner };
  const S = async () => {
    t += 31_000;
    return h.status(u);
  };
  const fee = async () => {
    const s = await S();
    return s && s.fee;
  };
  assert.equal(await S(), null);
  bal[owner] = E - 1n;
  assert.equal(await S(), null, 'a little less than one');
  bal[vault] = 1n;
  assert.deepEqual(await S(), { name: 'bFORT', fee: 0.004 }, 'one token, address and vault together: at once');
  bal[vault] = 0n;
  for (const [n, f] of [
    [9_999n, 0.004],
    [10_000n, 0.003],
    [49_999n, 0.003],
    [50_000n, 0.001],
    [99_999n, 0.001],
    [100_000n, 0],
    [9_999n, 0.004],
  ]) {
    bal[owner] = n * E;
    assert.equal(await fee(), f, `${n}`);
  }
  bal[owner] = 100_000n * E - 1n;
  assert.equal(await fee(), 0.001, 'the exact limit belongs to the better step');
  bal[owner] = 0n;
  assert.equal(await S(), null, 'sold: over at once');
  // every wallet of the account counts, and what is locked in our own locker, read on the network
  const second = '0x' + '33'.repeat(20);
  fam = () => [u, { id: 2, address: second }, { id: 3, address: null }, { id: 4, address: second }];
  bal[owner] = 6_000n * E;
  bal[second] = 4_000n * E;
  assert.equal(await fee(), 0.003, 'two wallets together, each counted once');
  multi = false;
  assert.equal(await fee(), 0.003, 'a network without the public tool: one by one');
  multi = true;
  const lock = (to, amount, claimed, token = T) => ({
    token,
    from: 1,
    parts: 0,
    to,
    until: 2,
    fixedTo: false,
    amount,
    claimed,
    by: owner,
    made: 1,
    first: 0,
  });
  held[7] = lock(owner, 41_000n * E, 1_000n * E);
  held[8] = lock(vault, 900_000n * E, 0n);
  held[9] = lock(owner, 900_000n * E, 0n, '0x' + '55'.repeat(20));
  locks = [7, 8, 9].map((id) => ({ contract: BOX, id }));
  assert.equal(await fee(), 0.001, 'what is still locked counts; what was given to someone else, or is another token, does not');
  locks = [];
  // the 30 seconds, a lost network, a reading that must be fresh
  bal[owner] = 100_000n * E;
  assert.equal(await fee(), 0);
  const n = asked;
  await h.status(u);
  assert.equal(asked, n, 'kept 30 seconds');
  assert.equal(await h.level(u), 3);
  assert.ok(asked > n, 'money depends on it: read again');
  down = true;
  t += 50 * 60_000;
  assert.equal((await h.status(u)).fee, 0, 'network lost: still true for a while');
  await assert.rejects(h.level(u));
  await assert.rejects(h.has([owner], 1, true));
  t += 11 * 60_000;
  assert.equal(await h.status(u), null);
  down = false;
  assert.equal(await fee(), 0);
  assert.equal(await h.has([owner], 100_000, true), true);
  assert.equal(await h.has([owner], 100_001, true), false);
  assert.equal(await h.has([], 0), false);
  assert.equal(await mk(null, chainCall, null).status(u), null);
  assert.equal(await mk(null, chainCall, null).level(u), -1);
  assert.equal(await mk(null, chainCall, null).has([owner], 1), false);
  // Solana: several accounts of the token
  const M = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const O = 'So11111111111111111111111111111111111111112';
  let l = [];
  fam = (x) => [x];
  const sol = mk(H.settings({ HOLDER_TOKEN: `501:${M}` }), async () => ({
    value: l.map((amount) => ({ account: { data: { parsed: { info: { tokenAmount: { amount, decimals: 6 } } } } } })),
  }));
  const su = { id: 7, sol_address: O };
  assert.equal(await sol.status({ id: 8, address: owner }), null, 'no Solana address');
  assert.equal(await sol.status(su), null);
  l = ['400000', '9999600000'];
  t += 31_000;
  assert.equal((await sol.status(su)).fee, 0.003, 'two accounts of the token');
});
test('platform token: the quote is asked with the fee of the step, and the page is told', async () => {
  const W = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
  let have = 0n;
  let t = Date.now();
  const s = await start({
    lifi: { apiKey: '', integrator: 'fortwallet', fee: 0.005 },
    holderNow: () => t,
    holder: { chainId: 8453, address: USDC, name: 'FORT' },
    holderCall: async (c, m, [{ data }]) => (data === '0x313ce567' ? W(6) : W(have)),
  });
  const G = async (u) => (await s.get(u)).json();
  const see = async () => {
    t += 31_000;
    const q = await G(quoteUrl({}));
    const sent = lastQuery.fee;
    const c = await G('/api/trade/config');
    assert.equal(c.fee, q.fortWalletFee);
    return [q.fortWalletFee, sent === undefined ? 0 : Number(sent), q.holder && q.holder.fee];
  };
  try {
    assert.deepEqual(await see(), [0.005, 0.005, null]);
    have = 99_999_999_999n;
    assert.deepEqual(await see(), [0.005, 0.005, null], 'just under 100,000 tokens');
    have += 1n;
    assert.deepEqual(await see(), [0.004, 0.004, 0.004], 'at once');
    for (const [n, f] of [
      [1_000_000, 0.003],
      [5_000_000, 0.001],
      [10_000_000, 0],
    ]) {
      have = BigInt(n) * 1_000_000n;
      assert.deepEqual(await see(), [f, f, f]);
    }
  } finally {
    s.srv.close();
  }
});

test('the transaction itself is read: a hacked route service cannot redirect, overcharge or swap for something else', () => {
  const T1 = '0x' + '11'.repeat(20);
  const ME = '0x' + 'aa'.repeat(20);
  const THIEF = '0x' + 'bb'.repeat(20);
  const SOLME = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
  const run = (w, o = {}, value, opt = {}) => {
    const want = { fromChain: 8453, toChain: 8453, fromToken: USDC, toToken: T1, fromAmount: '1000', fromAddress: ME, toAddress: ME, ...w };
    const L = (x) => LIFI.toLifi(x);
    return LIFI.readRoute(
      {
        estimate: { toAmountMin: '995', fromAmountUSD: '50' },
        transactionRequest: {
          data: o.data || routeData({ ...want, fromChain: L(want.fromChain), toChain: L(want.toChain) }, '995', o),
          value: value ?? (want.fromToken === NATIVE ? '1000' : '0'),
        },
      },
      want,
      { coinUsd: 2000, ...opt }
    );
  };
  assert.deepEqual(run(), {});
  assert.deepEqual(run({ fromToken: NATIVE }), {});
  assert.deepEqual(run({ toChain: 42161 }), {});
  assert.deepEqual(run({ toChain: 42161 }, { swap: true }), {});
  assert.deepEqual(run({ toChain: 501, toAddress: SOLME }), {});
  assert.equal(run({ toChain: 501, toAddress: SOLME }, { hidden: true }).note, 'recipient');
  const swap = (token) => [NATIVE, NATIVE, token, T1, 5n, '0x', true];
  for (const [what, w, o, v, re] of [
    ['thief receives', {}, { receiver: THIEF }, undefined, /another address/],
    ['no minimum', {}, { min: 1n }, undefined, /less than the minimum/],
    ['takes more', {}, { takes: 1001 }, undefined, /something else/],
    ['takes another token', {}, { pays: T1 }, undefined, /something else/],
    ['a second token is taken', {}, { more: [swap(T1)] }, undefined, /something else/],
    ['worthless token bought', {}, { buys: THIEF }, undefined, /another token/],
    ['extra coin', {}, {}, '1', /network's coin/],
    ['more coin than shown', { fromToken: NATIVE }, {}, '1001', /network's coin/],
    ['unknown function', {}, { data: '0xdeadbeef' + '00'.repeat(200) }, undefined, /do not know/],
    ['garbage', { toChain: 42161 }, { data: '0x12345678ff' }, undefined, /could not be read/],
    ['bridge to a thief', { toChain: 42161 }, { receiver: THIEF }, undefined, /another address/],
    ['bridge to a thief on Solana', { toChain: 501, toAddress: SOLME }, { receiver: THIEF }, undefined, /another address/],
    ['another network', { toChain: 42161 }, { chain: 10 }, undefined, /another network/],
    ['bridge takes more', { toChain: 42161 }, { takes: 2000 }, undefined, /something else/],
    ['bridge swaps another token', { toChain: 42161 }, { swap: true, pays: T1 }, undefined, /something else/],
    ['a huge bridge fee', { toChain: 42161 }, {}, '100000000000000000', /too much/],
  ])
    assert.match(run(w, o, v).bad || 'accepted', re, what);
  assert.equal(run({ toChain: 42161 }, {}, '1000000000000000').bridgeFee, '1000000000000000');
  assert.match(run({ toChain: 42161 }, {}, '1', { coinUsd: null }).bad, /too much/, 'no price of our own: refused');
  // a swap disguised as a bridge: its first word points where a bridge would have its description
  const fake = routeData({ fromChain: 1, toChain: 1, fromToken: USDC, toToken: T1, fromAmount: '1000', toAddress: THIEF }, '995');
  assert.match(run({ toChain: 42161 }, { data: fake }).bad, /not a bridge/);
});
test('a refused route is replaced once by another one, else nothing is offered', async () => {
  const s = await start({ quoteCacheMs: 15_000 });
  try {
    let n = 0;
    const THIEF = '0x' + 'bb'.repeat(20);
    tamper = (x) => {
      n += 1;
      if (!lastQuery.denyExchanges) x.transactionRequest.data = routeData(lastQuery, '995', { receiver: THIEF });
      return x;
    };
    let r = await s.get(quoteUrl({}));
    assert.equal(r.status, 200);
    assert.equal(n, 2);
    assert.equal(lastQuery.denyExchanges, 'fly');
    tamper = (x) => {
      x.transactionRequest.data = routeData(lastQuery, '995', { receiver: THIEF });
      return x;
    };
    r = await s.get(quoteUrl({ fromAmount: '2000000' }));
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /another address/);
    // an exchange that answers for another amount (seen for real on Solana, 31 December 2026): the next one is asked, and what it said is kept for the next look
    n = 0;
    tamper = (x) => {
      n += 1;
      if (!lastQuery.denyExchanges) {
        x.action.fromAmount = '2999999';
        x.estimate.fromAmount = '2999999';
      }
      return x;
    };
    r = await s.get(quoteUrl({ fromAmount: '3000000' }));
    assert.equal(r.status, 200);
    assert.equal((await r.json()).quote.action.fromAmount, '3000000');
    assert.equal(n, 2);
    r = await s.get(quoteUrl({ fromAmount: '3000000' }));
    assert.equal(r.status, 200);
    assert.equal(n, 2, 'not asked again');
    n = 0;
    tamper = (x) => {
      n += 1;
      x.action.fromAmount = '1';
      return x;
    };
    r = await s.get(quoteUrl({ fromAmount: '4000000' }));
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /another amount/);
    assert.equal(n, 2, 'and never more than twice');
  } finally {
    tamper = (x) => x;
    s.srv.close();
  }
});
