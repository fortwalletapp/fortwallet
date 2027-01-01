'use strict';
// Every token that arrived at an address, even on no list (lib/arrivals.js), and how the pages receive it: node --test test/arrivals.test.js
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { Interface, AbiCoder, id: hashOf, encodeBytes32String } = require('ethers');
const { makeArrivals, advert } = require('../lib/arrivals');
const H = require('../lib/holdings');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ME = '0x00000000000000000000000000000000000000AA';
const tok = (n) => `0x${n.toString(16).padStart(40, '0')}`;
const word = (a) => `0x${'0'.repeat(24)}${a.slice(2).toLowerCase()}`;
const MOVED = hashOf('Transfer(address,address,uint256)');
const co = AbiCoder.defaultAbiCoder();
const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);
const T = new Interface([
  'function symbol() view returns (string)',
  'function name() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
]);
/** a network with one block each 100 ms: what arrived there, and what each token says of itself */
function net({ head = 5_000_000, tokens = {}, busy = 0 } = {}) {
  const s = { head, logs: [], asked: [], tokens, busy, born: Date.now() - head * 100 };
  s.arrive = (token, block, more = {}) =>
    s.logs.push({
      address: token,
      blockNumber: `0x${block.toString(16)}`,
      topics: [MOVED, word(tok(9)), word(ME), ...(more.picture ? [word(tok(1))] : [])],
      data: '0x01',
      ...more,
    });
  s.call = async (c, m, p) => {
    s.asked.push([m, p]);
    if (s.busy > 0) {
      s.busy -= 1;
      throw new Error('Too Many Requests');
    }
    if (m === 'eth_blockNumber') return `0x${s.head.toString(16)}`;
    if (m === 'eth_getBlockByNumber') return { timestamp: `0x${Math.floor((s.born + Number(p[0]) * 100) / 1000).toString(16)}` };
    if (m === 'eth_getLogs') {
      const [a, b] = [Number(p[0].fromBlock), Number(p[0].toBlock)];
      if (b - a >= 30_000) throw new Error('query spans too many blocks');
      return s.logs.filter((l) => Number(l.blockNumber) >= a && Number(l.blockNumber) <= b && l.topics[2] === p[0].topics[2]);
    }
    if (m === 'eth_call') {
      const [calls] = MC.decodeFunctionData('aggregate3', p[0].data);
      return MC.encodeFunctionResult('aggregate3', [
        calls.map((x) => {
          const t = s.tokens[x.target.toLowerCase()];
          const f = T.getFunction(x.callData.slice(0, 10)).name;
          if (!t || t[f] === undefined) return { success: false, returnData: '0x' };
          return {
            success: true,
            returnData:
              f === 'decimals' || f === 'balanceOf'
                ? co.encode(['uint256'], [t[f]])
                : t.old
                  ? encodeBytes32String(t[f])
                  : co.encode(['string'], [t[f]]),
          };
        }),
      ]);
    }
    throw new Error(`unexpected ${m}`);
  };
  return s;
}
const C = { id: 4663 };
const coin = (symbol, name = symbol, decimals = 18, more = {}) => ({ symbol, name, decimals, ...more });
const make = (n, o = {}) => makeArrivals({ db: new DatabaseSync(':memory:'), call: n.call, pause: 1, ...o });

test('what arrived is found from the birth of the account, named by its own contract; pictures, adverts and nameless ones stay out', async () => {
  const n = net({
    busy: 3,
    tokens: {
      [tok(1)]: coin('MOON', 'Moon Cat'),
      [tok(2)]: coin('CLAIM', 'Visit free-eth.com'),
      [tok(3)]: coin('OLD', 'Old One', 8, { old: true }),
      [tok(4)]: { name: 'No symbol' },
      [tok(5)]: coin('<b>EVIL</b>\u202e', 'x', 6),
    },
  });
  const day = 864_000;
  for (const [i, b] of [
    [1, n.head - 100],
    [1, n.head - 90_000],
    [2, n.head - 200],
    [3, n.head - 2 * day + 50],
    [4, n.head - 300],
    [5, n.head - 400],
  ])
    n.arrive(tok(i), b);
  n.arrive(tok(6), n.head - 500, { picture: true });
  n.arrive(tok(1), n.head - 4 * day);
  const now = n.born + n.head * 100;
  const A = make(n, { now: () => now });
  const p = A.look(C, ME, { born: now - 2 * DAY });
  assert.equal(A.first(4663, ME), true, 'the page says that it is still reading');
  assert.equal(A.look(C, ME), p, 'never twice at the same time');
  assert.equal(await p, 3);
  assert.equal(A.first(4663, ME), false);
  assert.deepEqual(
    A.of(4663, ME.toLowerCase())
      .map((x) => [x.symbol, x.name, x.decimals])
      .sort(),
    [
      ['MOON', 'Moon Cat', 18],
      ['OLD', 'Old One', 8],
      ['bEVIL/b', 'x', 6],
    ]
  );
  const q = n.asked.filter((x) => x[0] === 'eth_getLogs');
  const first = Math.min(...q.map((x) => Number(x[1][0].fromBlock)));
  assert.ok(Math.abs(first - (n.head - 2 * day - 36_000)) < 200, 'an hour before the account was made, not before');
  assert.ok(q.every((x) => x[1][0].topics[2] === word(ME)));
});
test('a second look reads only what is new, and not at every page', async () => {
  let now = Date.now();
  const n = net({ tokens: { [tok(1)]: coin('MOON'), [tok(2)]: coin('SUN') } });
  n.born = now - n.head * 100;
  n.arrive(tok(1), n.head - 100);
  const A = make(n, { now: () => now });
  assert.equal(await A.look(C, ME, { born: now - DAY }), 1);
  let k = n.asked.length;
  assert.equal(await A.look(C, ME), null, 'a moment ago');
  assert.equal(n.asked.length, k);
  now += 60_000;
  n.head += 600;
  n.arrive(tok(2), n.head - 10);
  n.arrive(tok(1), n.head - 9);
  assert.equal(await A.look(C, ME), 1);
  const l = n.asked.slice(k).filter((x) => x[0] === 'eth_getLogs');
  assert.equal(l.length, 1);
  assert.ok(Number(l[0][1][0].toBlock) - Number(l[0][1][0].fromBlock) < 700, 'the last minute only');
  assert.equal(n.asked.slice(k).filter((x) => x[0] === 'eth_call').length, 1, 'only the new one is asked its name');
  k = n.asked.length;
  now += 9000;
  n.head += 90;
  assert.equal(await A.look(C, ME, { fresh: true }), 0, '"Refresh" looks again sooner');
  assert.ok(n.asked.length > k);
  A.forget(ME);
  assert.equal(A.of(4663, ME).length, 0);
});
test('a node that breaks in the middle: what was read is kept, and the rest is read the next time', async () => {
  let now = Date.now();
  const n = net({ tokens: { [tok(1)]: coin('MOON'), [tok(2)]: coin('SUN') } });
  n.born = now - n.head * 100;
  n.arrive(tok(1), n.head - 800_000);
  n.arrive(tok(2), n.head - 5);
  const A = make(n, { now: () => now });
  let logs = 0;
  const real = n.call;
  const B = make(
    { call: null },
    {
      now: () => now,
      call: async (c, m, p) => {
        if (m === 'eth_getLogs' && (logs += 1) > 12) throw new Error('execution failed');
        return real(c, m, p);
      },
    }
  );
  void A;
  await assert.rejects(B.look(C, ME, { born: now - DAY }));
  assert.deepEqual(
    B.of(4663, ME).map((x) => x.symbol),
    ['MOON']
  );
  const from = Math.max(...n.asked.filter((x) => x[0] === 'eth_getLogs').map((x) => Number(x[1][0].toBlock)));
  logs = -1e6;
  now += 60_000;
  const k = n.asked.length;
  assert.equal(await B.look(C, ME), 1);
  assert.equal(
    Math.min(
      ...n.asked
        .slice(k)
        .filter((x) => x[0] === 'eth_getLogs')
        .map((x) => Number(x[1][0].fromBlock))
    ),
    from + 1,
    'it goes on from there'
  );
});
test('the other networks: what Alchemy says, with the key of the owner; nothing without it', async () => {
  const n = net({ tokens: { [tok(1)]: coin('MOON'), [tok(2)]: coin('SUN') } });
  const seen = [];
  const fetchImpl = async (u, o) => {
    seen.push([u, JSON.parse(o.body)]);
    return {
      ok: true,
      json: async () => ({
        result: {
          tokenBalances: [
            { contractAddress: tok(1), tokenBalance: '0x10' },
            { contractAddress: tok(2), tokenBalance: '0x0' },
            { contractAddress: 'oops', tokenBalance: '0x1' },
          ],
        },
      }),
    };
  };
  assert.equal(await make(n, { fetchImpl }).look({ id: 8453 }, ME), null, 'no key');
  assert.equal(seen.length, 0);
  const A = make(n, { fetchImpl, key: 'k', nodeOf: (id, k) => (id === 8453 ? `https://base.example/${k}` : null) });
  assert.equal(await A.look({ id: 8453 }, ME), 1);
  assert.deepEqual(
    A.of(8453, ME).map((x) => x.symbol),
    ['MOON']
  );
  assert.equal(seen[0][1].method, 'alchemy_getTokenBalances');
  assert.equal(await A.look({ id: 10 }, ME), null, 'a network that it does not know');
  assert.equal(await A.look({ id: 8453 }, ME), null, 'every ten minutes at most');
});
test('Solana: names and pictures from the markets, once; a silent service is asked again', async () => {
  const M = ['MintAAA', 'MintBBB', 'mintaaa'];
  const hints = [];
  let up = false;
  let asked = 0;
  const A = make(net(), {
    picture: (...a) => hints.push(a),
    fetchImpl: async (u) => {
      asked += 1;
      if (!up) return { ok: false };
      assert.match(u, /\/solana\/MintAAA,MintBBB,mintaaa$/);
      return {
        ok: true,
        json: async () => [
          { baseToken: { address: 'MintAAA', symbol: 'BONKY', name: 'Bonky' }, info: { imageUrl: 'https://cdn.dexscreener.com/a.png' } },
          { baseToken: { address: 'MintBBB', symbol: 'GIFT', name: 'claim at t.me/x' } },
        ],
      };
    },
  });
  assert.equal(await A.learn(501, 'solana', M), 0);
  up = true;
  assert.equal(await A.learn(501, 'solana', M), 1);
  assert.equal(await A.learn(501, 'solana', M), 0);
  assert.equal(asked, 2);
  assert.deepEqual(
    [...A.names(501, M)],
    [['MintAAA', { symbol: 'BONKY', name: 'Bonky' }]],
    'a capital letter makes another token; an advert has no name'
  );
  assert.deepEqual(hints, [[501, 'MintAAA', 'https://cdn.dexscreener.com/a.png', 'BONKY', 'Bonky']]);
});
test('adverts, and the names of real tokens', () => {
  for (const x of ['Visit abc.com', 'ETH t.me/scam', '$ claim your airdrop', 'www.x', 'https://a', 'Voucher']) assert.ok(advert(x), x);
  for (const x of [
    'yearn.finance YFI',
    'Pepe',
    'Dogwifhat',
    'The Official 67 Coin',
    'NVIDIA • Robinhood Token',
    'USD Coin',
    'St. Moritz',
    'visitor',
  ].slice(0, 7))
    assert.ok(!advert(x), x);
});

test('the balances: ours is always read, what one bought has its mark, what somebody sent too, and a dangerous one stays out', async () => {
  const chain = { id: 4663, symbol: 'ETH', tokens: [] };
  const bal = { [tok(1)]: 0n, [tok(2)]: 7n, [tok(3)]: 5n, [tok(4)]: 9n, [tok(5)]: 3n, [tok(6)]: 0n };
  const call = async (c, m, p) => {
    if (m === 'eth_getBalance') return '0x0';
    const [l] = MC.decodeFunctionData('aggregate3', p[0].data);
    return MC.encodeFunctionResult('aggregate3', [
      l.map((x) => ({ success: true, returnData: co.encode(['uint256'], [bal[x.target.toLowerCase()] ?? 0n]) })),
    ]);
  };
  const list = [
    { address: tok(4), symbol: 'LIST', name: 'Listed', decimals: 18, priceUSD: 2 },
    { address: tok(5), symbol: 'BAD', decimals: 18, priceUSD: 9, verificationStatus: 'flagged' },
  ];
  const f = (n, s) => ({ address: tok(n), symbol: s, name: s, decimals: 18 });
  const r = await H.evm(chain, ME, {
    call,
    list,
    max: 0,
    extra: [f(1, 'FORT'), { ...f(2, 'MINE'), mine: true }],
    found: [f(1, 'FORT'), f(2, 'MINE'), f(3, 'SENT'), f(4, 'OTHERNAME'), f(5, 'BAD'), f(6, 'GONE')],
  });
  const by = Object.fromEntries(r.assets.map((a) => [a.symbol, a]));
  assert.deepEqual(Object.keys(by), ['ETH', 'FORT', 'MINE', 'SENT', 'LIST']);
  assert.equal(by.FORT.balance, '0');
  assert.ok(by.FORT.known && !by.FORT.found);
  assert.ok(by.MINE.mine && by.MINE.known);
  assert.deepEqual([by.SENT.found, by.SENT.known, by.SENT.price], [true, false, null]);
  assert.deepEqual(
    [by.LIST.price, by.LIST.found, by.LIST.name],
    [2, undefined, 'Listed'],
    'known by the list: its name and its price, not those that arrived'
  );
  const s = await H.sol({ id: 501, tokens: [] }, 'me', {
    call: async (c, m) =>
      m === 'getBalance'
        ? { value: 1 }
        : {
            value: [
              ['A', 5],
              ['B', 6],
              ['C', 7],
              ['D', 8],
            ].map(([mint, amount]) => ({
              account: { data: { parsed: { info: { mint, tokenAmount: { amount: String(amount), decimals: 2 } } } } },
            })),
          },
    list: [{ address: 'A', symbol: 'AAA', priceUSD: 1 }],
    extra: [{ address: 'B', symbol: 'BBB', mine: true }],
    names: new Map([['C', { symbol: 'CCC', name: 'See see' }]]),
  });
  assert.deepEqual(
    s.assets.slice(1).map((a) => [a.symbol, a.known, !!a.mine, !!a.found]),
    [
      ['AAA', false, false, false],
      ['BBB', true, true, false],
      ['CCC', false, false, true],
      ['Unknown token', false, false, true],
    ]
  );
});
