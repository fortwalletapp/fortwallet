'use strict';
// The wallet test (/score) and the token check (/check), without a network: the public list, the nodes and the prices are played here.
//   node --test test/score.test.js
const test = require('node:test');
const assert = require('node:assert');
const { AbiCoder, Interface } = require('ethers');
const { makeScore, judge, lentBy } = require('../lib/score');
const { makeTokenCheck, addresses } = require('../lib/tokencheck');
const { createApp } = require('../server');
const SOL = require('../shared/solana');
const V = require('../views/pages');
const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);
const word = (n) => AbiCoder.defaultAbiCoder().encode(['uint256'], [n]);
const ME = '0x1111111111111111111111111111111111111111';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const TOK = '0x2222222222222222222222222222222222222222';
const SPAM = '0x3333333333333333333333333333333333333333';
const APP = '0x4444444444444444444444444444444444444444';
const THIEF = '0x5555555555555555555555555555555555555555';
const MAX = (1n << 256n) - 1n;
/** allow: { 'token|spender': [left now, balance] }, list: what the public list says, code: { address: code } */
function world({
  allow = {},
  list = [],
  code = {},
  count = 3,
  coin = 0n,
  listCode = 1,
  usd = { [USDC]: 1, [TOK]: 2, native: 3000 },
  down = false,
  chains = [{ id: 8453, name: 'Base', symbol: 'ETH' }],
} = {}) {
  const asked = [];
  const call = async (c, method, params) => {
    if (down) throw new Error('down');
    if (method === 'eth_getCode') return code[params[0].toLowerCase()] || '0x';
    if (method === 'eth_getTransactionCount') return `0x${count.toString(16)}`;
    if (method === 'eth_getBalance') return `0x${coin.toString(16)}`;
    const [calls] = MC.decodeFunctionData('aggregate3', params[0].data);
    return MC.encodeFunctionResult('aggregate3', [
      calls.map((x) => {
        const t = x.target.toLowerCase();
        if (x.callData.startsWith('0xdd62ed3e')) {
          const sp = `0x${x.callData.slice(-40)}`;
          const v = allow[`${t}|${sp}`];
          return v === undefined ? { success: false, returnData: '0x' } : { success: true, returnData: word(v[0]) };
        }
        const b = Object.entries(allow).find(([k]) => k.startsWith(t));
        return { success: true, returnData: word(b ? b[1][1] : 0n) };
      }),
    ]);
  };
  const fetchImpl = async (u) => {
    asked.push(String(u));
    return {
      ok: true,
      json: async () =>
        String(u).includes('address_security')
          ? { code: 1, result: { phishing_activities: '1' } }
          : {
              code: listCode,
              result: list.map(([token, spender, info = {}, extra = {}]) => ({
                token_address: token,
                token_symbol: 'TOK<b>',
                decimals: 6,
                ...extra,
                approved_list: [
                  {
                    approved_contract: spender,
                    approved_amount: 'Unlimited',
                    approved_time: 1700000000,
                    address_info: {
                      is_contract: 1,
                      is_open_source: 1,
                      contract_name: 'Router',
                      malicious_behavior: [],
                      doubt_list: 0,
                      ...info,
                    },
                  },
                ],
              })),
            },
    };
  };
  const s = makeScore({
    chains: () => chains,
    call,
    spot: { prices: async (id, l) => new Map(l.filter((t) => usd[t]).map((t) => [t, usd[t]])) },
    fetchImpl,
    gap: 0,
  });
  return { s, asked };
}
test('the mark: every open door takes points, and it stays between 0 and 100', () => {
  const p = (danger, usd = 0, unlimited = true) => ({ danger, usd, unlimited });
  const m = (o) => judge({ perms: [], codes: [], usd: 0, contract: false, ...o });
  assert.deepEqual(m({}), { score: 100, level: 'strong', lines: [] });
  assert.equal(m({ perms: [p('bad')] }).level, 'danger');
  assert.equal(m({ perms: [p('person')] }).level, 'weak');
  assert.equal(m({ perms: [p('bad'), p('bad'), p('person')] }).score, 0);
  assert.equal(m({ perms: [p(null, 50)] }).score, 95);
  assert.equal(m({ perms: Array(40).fill(p(null, 50)) }).score, 80);
  assert.equal(m({ perms: Array(40).fill(p(null)) }).score, 90);
  assert.equal(m({ perms: [p(null, 50, false)] }).score, 100, 'a limited permission of an app costs nothing');
  assert.equal(m({ usd: 5000 }).score, 90);
  assert.equal(m({ usd: 5000, contract: true }).score, 100);
  assert.equal(m({ codes: [{ bad: true }], perms: Array(9).fill(p('bad')) }).score, 0);
  assert.equal(m({ codes: [{ name: 'MetaMask' }] }).score, 100);
  assert.equal(lentBy(`0xef0100${'ab'.repeat(20)}`), `0x${'ab'.repeat(20)}`);
  assert.equal(lentBy('0x6080'), null);
  assert.equal(lentBy('0x'), null);
});
test('only what is still allowed now counts, and a token without a market frightens nobody', async () => {
  const { s, asked } = world({
    allow: { [`${USDC}|${APP}`]: [MAX, 250_000000n], [`${TOK}|${APP}`]: [0n, 5_000000n], [`${SPAM}|${THIEF}`]: [MAX, 10n ** 12n] },
    list: [
      [USDC, APP],
      [TOK, APP],
      [SPAM, THIEF, { is_contract: 0 }],
    ],
  });
  const r = await s.score(ME);
  assert.equal(r.open, 1);
  assert.equal(r.dust, 1);
  assert.deepEqual(r.lines, [['open-money', 1, 5]]);
  assert.equal(r.score, 95);
  assert.equal(r.risk, 250);
  assert.equal(r.permissions[0].symbol, 'TOKb', 'no tag comes through');
  assert.deepEqual(r.missed, []);
  const n = asked.length;
  await s.score(ME.toUpperCase().replace('0X', '0x'));
  assert.equal(asked.length, n, 'kept ten minutes');
});
test('a thief, an ordinary wallet, a hidden code, a borrowed program', async () => {
  let r = await world({ allow: { [`${USDC}|${THIEF}`]: [MAX, 1000_000000n] }, list: [[USDC, THIEF, { doubt_list: 1 }]] }).s.score(ME);
  assert.equal(r.permissions[0].danger, 'bad');
  assert.deepEqual(
    r.lines.map((l) => l[0]),
    ['bad', 'one-key']
  );
  assert.equal(r.score, 12);
  r = await world({ allow: { [`${USDC}|${THIEF}`]: [5n, 0n] }, list: [[USDC, THIEF, { is_contract: 0 }]] }).s.score(ME);
  assert.equal(r.permissions[0].danger, 'person');
  r = await world({
    allow: { [`${USDC}|${THIEF}`]: [MAX, 0n] },
    list: [[USDC, THIEF, { is_contract: 0 }]],
    code: { [THIEF]: '0x6080' },
  }).s.score(ME);
  assert.equal(r.permissions[0].danger, null, 'the network says that it is a contract after all');
  r = await world({ allow: { [`${USDC}|${APP}`]: [MAX, 0n] }, list: [[USDC, APP, { is_open_source: 0 }]] }).s.score(ME);
  assert.equal(r.permissions[0].danger, 'closed');
  r = await world({ allow: { [`${USDC}|${APP}`]: [3n, 0n] }, list: [[USDC, APP, { is_open_source: 0 }]] }).s.score(ME);
  assert.equal(r.score, 100);
  r = await world({ code: { [ME]: `0xef0100${THIEF.slice(2)}` } }).s.score(ME);
  assert.deepEqual(r.lines, [['lent-bad', 1, 85]]);
  r = await world({ code: { [ME]: '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b' } }).s.score(ME);
  assert.equal(r.score, 100);
  assert.equal(r.codes[0].name, 'MetaMask');
});
test('when something does not answer, the page is told, and nothing is invented', async () => {
  let r = await world({ allow: { [`${USDC}|${APP}`]: [MAX, 1n] }, list: [[USDC, APP]], listCode: 2 }).s.score(ME);
  assert.deepEqual(r.missed, ['Base'], 'a part of the list only');
  r = await world({ listCode: 4029 }).s.score(ME);
  assert.deepEqual(r.missed, ['Base']);
  assert.deepEqual(r.listed, []);
  r = await world({ allow: { [`${USDC}|${APP}`]: [MAX, 1n] }, list: [[USDC, APP]], usd: {} }).s.score(ME);
  assert.deepEqual(r.missed, ['Base'], 'no price at all: nothing is called worthless');
  await assert.rejects(world({ down: true }).s.score(ME), (e) => e.silent === true);
  const w = world({ count: 0 });
  r = await w.s.score(ME);
  assert.equal(r.fresh, true);
  assert.equal(w.asked.length, 0, 'a wallet that never sent anything has no permission to look for');
  r = await world({ chains: [{ id: 4663, name: 'Robinhood Chain', symbol: 'ETH' }] }).s.score(ME);
  assert.deepEqual(r.unlisted, ['Robinhood Chain']);
});
test('the address of a token, in a text or in a link', () => {
  const f = (t) => addresses(t, (a) => SOL.isAddress(a));
  assert.deepEqual(f(`CA: ${TOK} and https://dexscreener.com/base/${USDC.toUpperCase().replace('0X', '0x')}?x=1`), [TOK, USDC]);
  assert.deepEqual(f('https://pump.fun/coin/6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN'), [
    '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN',
  ]);
  assert.deepEqual(f(`0x${'a'.repeat(64)} hello world thisisaverylongwordwithoutanyspaceinside 0x${'0'.repeat(40)}`), []);
});
test('the check: the network is found, and a new or empty market is said', async () => {
  const pair = (chainId, liq, born, a = TOK) => ({
    chainId,
    baseToken: { address: a, symbol: 'T\u202eK<i>', name: 'Tok' },
    liquidity: { usd: liq },
    pairCreatedAt: born,
  });
  const now = Date.now();
  const make = (pairs, v, more = {}) =>
    makeTokenCheck({
      trap: { check: async (o) => (typeof v === 'function' ? v(o) : v) },
      chains: () => [{ id: 8453, name: 'Base' }],
      solana: { id: 501, name: 'Solana', tokens: [] },
      anyNet: (id) => ({ 8453: { id: 8453, name: 'Base' }, 1: { id: 1, name: 'Ethereum' } })[id] || null,
      call: async () => '0x',
      dsChain: { 8453: 'base', 1: 'ethereum', 501: 'solana' },
      fetchImpl: async () => ({ ok: true, json: async () => ({ pairs }) }),
      ...more,
    });
  let r = await make([pair('ethereum', 500, now - 9e8), pair('base', 90_000, now - 9e8), pair('unknown', 1e9, now)], {
    level: 'ok',
    notes: [['sim-ok', null]],
  }).check(TOK);
  assert.equal(r.chainId, 8453);
  assert.equal(r.level, 'ok');
  assert.equal(r.symbol, 'TKi');
  r = await make([pair('base', 5000, now - 2 * 3600_000)], { level: 'ok', notes: [] }).check(TOK);
  assert.equal(r.level, 'warn');
  assert.deepEqual(r.notes, [
    ['thin', 5000],
    ['young', 2],
  ]);
  r = await make([pair('base', 90, now - 9e8)], { level: 'warn', notes: [] }).check(TOK);
  assert.equal(r.level, 'danger');
  r = await make([pair('base', 90_000, now - 9e8)], () => {
    throw new Error('x');
  }).check(TOK);
  assert.equal(r.level, 'unknown');
  r = await make(null, { level: 'ok', notes: [] }).check(TOK);
  assert.deepEqual(r, { found: false, address: TOK });
  await assert.rejects(
    make(
      null,
      { level: 'ok', notes: [] },
      {
        call: async () => {
          throw new Error('down');
        },
      }
    ).check(TOK)
  );
});
test('the pages and their requests, without an account', async () => {
  const w = world({ allow: { [`${USDC}|${APP}`]: [MAX, 250_000000n] }, list: [[USDC, APP]] });
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    noTimers: true,
    solana: null,
    bitcoin: null,
    stocksEnabled: false,
    chains: [],
    score: w.s,
    tokens: { find: (t) => addresses(t, () => false), check: async (a) => ({ found: false, address: a }) },
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (u, b) => {
    const r = await fetch(base + u, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify(b),
    });
    return { status: r.status, cache: r.headers.get('cache-control'), ...(await r.json()) };
  };
  try {
    const r = await post('/api/score', { address: ` ${ME} ` });
    assert.equal(r.score, 95);
    assert.equal(r.cache, 'no-store');
    assert.match((await post('/api/score', { address: `0x${'a'.repeat(64)}` })).error, /secret/);
    assert.match((await post('/api/score', { address: 'one two three four five six seven eight nine ten eleven twelve' })).error, /secret/);
    assert.match((await post('/api/score', { address: 'vitalik.eth' })).error, /not its name/);
    assert.equal((await post('/api/score', {})).status, 400);
    assert.equal((await post('/api/check', { address: TOK })).found, false);
    assert.equal((await post('/api/check', { address: 'hello' })).status, 400);
    for (let i = 0; i < 14; i += 1) await post('/api/score', { address: ME });
    assert.equal((await post('/api/score', { address: ME })).status, 429);
    const html = async (u) => (await fetch(base + u, { headers: { 'accept-language': 'en' } })).text();
    assert.match(await html('/score?got=72'), /<title>This wallet got 72 out of 100/);
    assert.match(await html('/score?got=72'), /img\/score-good\.png/);
    assert.match(await html('/score?got=101'), /<title>How easy is your wallet to hack/);
    assert.match(await html('/score?got=<script>'), /img\/score\.png/);
    assert.match(await html('/check'), /img\/check\.png/);
    assert.match(await html('/'), /img\/og\.png/);
    assert.match(await html('/'), /id="sc-form"/);
    assert.ok(!/[?&](address|a)=/.test(await html('/score')));
    assert.ok(V.PAGES.includes('score') && V.PAGES.includes('check'));
    const dump = JSON.stringify(
      app.locals.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((t) => app.locals.db.prepare(`SELECT * FROM "${t.name}"`).all())
    );
    assert.ok(!dump.toLowerCase().includes(ME), 'nothing about the address is written');
  } finally {
    srv.close();
  }
});
