'use strict';
// Holdings scan with a stub network: node --test test/holdings.test.js
const test = require('node:test');
const assert = require('node:assert');
const { Interface, AbiCoder } = require('ethers');
const H = require('../lib/holdings');
const L = require('../lib/balances');
const { asked, reply } = require('./balances-node');

const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);
const OWNER = '0x00000000000000000000000000000000000000AA';
const tok = (n) => '0x' + n.toString(16).padStart(40, '0');
const word = (v) => AbiCoder.defaultAbiCoder().encode(['uint256'], [v]);

// balances on the stub network: token -> amount
function stubEvm(balances, { multicall = true, failFirst = 0, light = true } = {}) {
  let fails = failFirst;
  const seen = { batches: 0, light: 0 };
  const call = async (chain, method, params) => {
    if (fails > 0) {
      fails -= 1;
      throw new Error('dropped');
    }
    if (method === 'eth_getBalance') return '0x' + (2n * 10n ** 18n).toString(16);
    if (method === 'eth_call') {
      const { to, data } = params[0];
      if (!to) {
        if (!light) throw Object.assign(new Error('missing field to'), { rpc: { code: -32602 }, status: 400 });
        seen.light += 1;
        const q = asked(params);
        return reply(
          q,
          q.list.map((a) => balances[a] ?? null)
        );
      }
      if (to.toLowerCase() === H.MULTICALL3.toLowerCase()) {
        if (!multicall) throw new Error('execution reverted');
        seen.batches += 1;
        const [calls] = MC.decodeFunctionData('aggregate3', data);
        return MC.encodeFunctionResult('aggregate3', [
          calls.map((c) => {
            const b = balances[c.target.toLowerCase()];
            return b === undefined ? { success: false, returnData: '0x' } : { success: true, returnData: word(b) };
          }),
        ]);
      }
      const b = balances[to.toLowerCase()];
      return b === undefined ? '0x' : word(b);
    }
    throw new Error('unexpected ' + method);
  };
  return { call, seen };
}
const chain = { id: 8453, symbol: 'ETH', tokens: [{ symbol: 'USDC', address: tok(1), decimals: 6 }] };

test('EVM: every token with a balance, flagged tokens skipped, prices from the list', async () => {
  const list = [{ address: '0x0000000000000000000000000000000000000000', symbol: 'ETH', decimals: 18, priceUSD: 3000 }];
  for (let i = 2; i < 900; i++)
    list.push({ address: tok(i), symbol: `T${i}`, name: `Token ${i}`, decimals: 18, priceUSD: 2, verificationStatus: 'verified' });
  list.push({ address: tok(950), symbol: 'SCAM', decimals: 18, priceUSD: 100, verificationStatus: 'flagged' });
  const { call, seen } = stubEvm({
    [tok(1)]: 5_000_000n,
    [tok(7)]: 10n ** 18n,
    [tok(850)]: 3n * 10n ** 18n,
    [tok(950)]: 10n ** 18n,
    [tok(3)]: 0n,
    [tok(990)]: 10n ** 18n,
  });
  const r = await H.evm(chain, OWNER, {
    call,
    list,
    extra: [
      { address: tok(990), symbol: 'MINE', decimals: 18 },
      { address: tok(850), symbol: 'T850', decimals: 18 },
    ],
    max: 10,
  });
  const by = Object.fromEntries(r.assets.map((a) => [a.symbol, a]));
  assert.equal(by.ETH.balance, (2n * 10n ** 18n).toString());
  assert.equal(by.ETH.price, 3000);
  assert.equal(by.USDC.balance, '5000000');
  assert.equal(by.USDC.price, 1);
  assert.equal(by.T7.balance, (10n ** 18n).toString());
  assert.equal(by.T7.price, 2);
  assert.equal(by.T850.price, 2, 'a bought token beyond the scan limit still gets its list price');
  assert.ok(by.MINE && by.MINE.known && by.MINE.price === null, 'a bought token with no list entry is shown, without a price');
  assert.ok(!by.SCAM, 'flagged tokens are not scanned');
  assert.ok(!by.T3, 'zero balances of list tokens are left out');
  assert.equal(seen.batches, 1, 'scan limited to 10 list tokens');
  const all = await H.evm(chain, OWNER, { call, list });
  assert.ok(
    all.assets.find((a) => a.symbol === 'T850'),
    'without a limit, tokens beyond the first batch are read too'
  );
  assert.deepEqual(seen, { batches: 1 + 1, light: 1 }, 'our own token in the usual way, the 900 others in one light question');
  assert.equal(r.partial, false);
});

test('EVM: a token whose node says nothing is named, it is not taken for an empty one', async () => {
  const mute = tok(7);
  const call = async (c, m, p) => {
    if (m === 'eth_getBalance') return word(5n);
    const { to, data } = p[0];
    if (!to || to.toLowerCase() === H.MULTICALL3?.toLowerCase() || data.includes(mute.slice(2)))
      throw Object.assign(new Error('historical state is not available'), { rpc: { code: -32000 }, status: 200 });
    if (to.toLowerCase() === mute)
      throw Object.assign(new Error('historical state is not available'), { rpc: { code: -32000 }, status: 200 });
    return word(3n);
  };
  const r = await H.evm(
    {
      id: 1,
      symbol: 'ETH',
      rpc: 'mute',
      tokens: [
        { symbol: 'USDC', address: tok(7), decimals: 6 },
        { symbol: 'USDT', address: tok(8), decimals: 6 },
      ],
    },
    OWNER,
    { call, held: new Set([tok(9)]), list: [{ symbol: 'PEPE', address: tok(9), decimals: 18 }] }
  );
  assert.ok(r.missed.includes(mute));
  assert.ok(!r.missed.includes(tok(8)));
  assert.ok(!r.assets.some((x) => x.token === mute));
  assert.equal(r.assets.find((x) => x.token === tok(8)).balance, '3');
  assert.equal(r.partial, true);
});
test('EVM: without Multicall3 our own tokens are read one by one; a dropped request is retried', async () => {
  const { call } = stubEvm({ [tok(1)]: 7_000_000n }, { multicall: false, failFirst: 1 });
  const r = await H.evm(chain, OWNER, { call, list: [] });
  assert.equal(r.assets.find((a) => a.symbol === 'USDC').balance, '7000000');
  assert.equal(r.assets[0].balance, (2n * 10n ** 18n).toString());
});

test('Solana: all token accounts of both token programs, unknown mints marked', async () => {
  const acct = (mint, amount, decimals) => ({
    account: { data: { parsed: { info: { mint, tokenAmount: { amount: String(amount), decimals } } } } },
  });
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const ODD = 'So11111111111111111111111111111111111111112x';
  const call = async (c, method, params) => {
    if (method === 'getBalance') return { value: 1_500_000_000 };
    if (params[1].programId.startsWith('Tokenkeg'))
      return { value: [acct(USDC, 2_000_000, 6), acct(USDC, 1_000_000, 6), acct(BONK, 5, 5)] };
    return { value: [acct(ODD, 9, 0)] };
  };
  const sol = { id: 501, tokens: [{ symbol: 'USDC', mint: USDC, decimals: 6 }] };
  const r = await H.sol(sol, 'owner', {
    call,
    list: [
      { address: '11111111111111111111111111111111', symbol: 'SOL', priceUSD: 150 },
      { address: BONK, symbol: 'BONK', decimals: 5, priceUSD: 0.00002 },
    ],
  });
  const by = Object.fromEntries(r.assets.map((a) => [a.symbol, a]));
  assert.equal(by.SOL.price, 150);
  assert.equal(by.USDC.balance, '3000000', 'two USDC accounts added up');
  assert.equal(by.BONK.price, 0.00002);
  assert.equal(by['Unknown token'].known, false);
});

// ---- the question written by hand (31 December 2026: the general encoder made one wallet cost four seconds of the processor, and the site stood still)
test('EVM: the question asked is letter for letter the one of the general encoder, and every shape of answer is read the same way', async () => {
  const seen = [];
  const odd = AbiCoder.defaultAbiCoder();
  const shapes = [
    { success: true, returnData: word(0n) },
    { success: true, returnData: word(12_345_678_901_234_567_890n) },
    { success: false, returnData: '0x' },
    { success: true, returnData: '0x' },
    { success: true, returnData: word((1n << 256n) - 1n) },
    { success: true, returnData: odd.encode(['uint256', 'uint256'], [7n, 9n]) },
    { success: false, returnData: odd.encode(['string'], ['no']) },
    { success: true, returnData: '0x01' },
  ];
  for (const n of [1, 2, 7, 8, 399, 400]) {
    const list = Array.from({ length: n }, (_, i) => ({
      address: tok(5000 + i),
      symbol: `T${i}`,
      name: '',
      decimals: 18,
      priceUSD: 1,
      verificationStatus: 'verified',
    }));
    const call = async (c, m, p) => {
      if (m === 'eth_getBalance') return '0x0';
      seen.push(p[0].data);
      return MC.encodeFunctionResult('aggregate3', [list.map((_, i) => shapes[i % shapes.length])]);
    };
    const r = await H.evm({ id: 1, symbol: 'ETH', tokens: [] }, OWNER, { call, list });
    const E = new Interface(['function balanceOf(address) view returns (uint256)']);
    assert.equal(
      seen.pop(),
      MC.encodeFunctionData('aggregate3', [
        list.map((t) => ({ target: t.address, allowFailure: true, callData: E.encodeFunctionData('balanceOf', [OWNER]) })),
      ]),
      `${n} tokens`
    );
    const got = Object.fromEntries(r.assets.filter((a) => a.token).map((a) => [a.symbol, a.balance]));
    const want = Object.fromEntries(
      list
        .map((t, i) => [t.symbol, shapes[i % shapes.length]])
        .filter(([, s]) => s.success && s.returnData.length >= 66 && BigInt(s.returnData.slice(0, 66)) > 0n)
        .map(([k, s]) => [k, BigInt(s.returnData.slice(0, 66)).toString()])
    );
    assert.deepEqual(got, want);
    assert.equal(r.partial, false);
  }
});

test('EVM: an answer that is not the one of these questions is never read as balances', async () => {
  const list = [2, 3].map((n) => ({ address: tok(n), symbol: `T${n}`, decimals: 18, verificationStatus: 'verified' }));
  const one = MC.encodeFunctionResult('aggregate3', [[{ success: true, returnData: word(5n) }]]);
  const two = MC.encodeFunctionResult('aggregate3', [[2, 3].map(() => ({ success: true, returnData: word(5n) }))]);
  for (const bad of ['0x', '0x00', one, two.slice(0, 200), `0x${'ff'.repeat(400)}`, null]) {
    const r = await H.evm({ id: 1, symbol: 'ETH', tokens: [] }, OWNER, {
      call: async (c, m) => (m === 'eth_getBalance' ? '0x1' : bad),
      list,
    });
    assert.deepEqual(
      r.assets.map((a) => a.symbol),
      ['ETH'],
      String(bad).slice(0, 20)
    );
    assert.equal(r.partial, true);
  }
});

test('EVM: with "pick", of the whole list only these are read; an address that is not one does not spoil the others', async () => {
  const list = [{ address: 'nonsense', symbol: 'BAD', decimals: 18, verificationStatus: 'verified' }];
  for (let i = 2; i < 1500; i += 1)
    list.push({ address: tok(i), symbol: `T${i}`, decimals: 18, verificationStatus: i === 9 ? 'flagged' : 'verified' });
  const { call, seen } = stubEvm({ [tok(1)]: 1n, [tok(5)]: 2n, [tok(9)]: 3n, [tok(800)]: 4n, [tok(1400)]: 6n });
  const all = await H.evm(chain, OWNER, { call, list });
  assert.deepEqual(
    all.assets
      .filter((a) => a.token)
      .map((a) => a.symbol)
      .sort(),
    ['T1400', 'T5', 'T800', 'USDC']
  );
  assert.equal(all.partial, false);
  assert.deepEqual(seen, { batches: 1, light: 1 });
  const few = await H.evm(chain, OWNER, { call, list, pick: new Set([tok(5), tok(9), tok(800)]) });
  assert.deepEqual(
    few.assets
      .filter((a) => a.token)
      .map((a) => a.symbol)
      .sort(),
    ['T5', 'T800', 'USDC'],
    'the flagged one stays out'
  );
  assert.deepEqual(seen, { batches: 2, light: 1 }, 'one small question');
});

// ---- the light question (lib/balances.js; test/balances.test.js asks it to a real node)
const LONG = Array.from({ length: 3300 }, (_, i) => ({
  address: tok(20_000 + i),
  symbol: `L${i}`,
  name: '',
  decimals: 18,
  priceUSD: 1,
  verificationStatus: i === 50 ? 'flagged' : 'verified',
}));
const HAS = { [tok(1)]: 5n, [tok(20_003)]: 1n, [tok(20_050)]: 9n, [tok(21_501)]: 2n, [tok(23_299)]: 3n };
const names = (r) =>
  r.assets
    .filter((a) => a.token)
    .map((a) => a.symbol)
    .sort();
test('EVM: a node that never answers a light question is asked in the usual way, and one no longer tries for ten minutes; the others are not concerned', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 18) });
  const no = stubEvm(HAS, { light: false });
  let tries = 0;
  const call = (c, m, p) => {
    if (m === 'eth_call' && !p[0].to) tries += 1;
    return no.call(c, m, p);
  };
  const c = { ...chain, rpc: 'https://old.example' };
  const want = ['L1501', 'L3', 'L3299', 'USDC'];
  let r = await H.evm(c, OWNER, { call, list: LONG });
  assert.deepEqual(names(r), want);
  assert.equal(r.partial, false);
  assert.equal(tries, 6, 'three questions, twice each');
  assert.equal(no.seen.batches, 1 + 9);
  r = await H.evm(c, OWNER, { call, list: LONG });
  assert.deepEqual(names(r), want);
  assert.equal(tries, 6);
  const yes = stubEvm(HAS);
  await H.evm({ ...chain, rpc: 'https://new.example' }, OWNER, { call: yes.call, list: LONG });
  assert.deepEqual(yes.seen, { batches: 1, light: 3 });
  t.mock.timers.tick(11 * 60_000);
  await H.evm(c, OWNER, { call, list: LONG });
  assert.equal(tries, 12);
});
test('EVM: a wallet that holds too many tokens for one answer is read in the usual way, and its node keeps the light questions for the others', async () => {
  const s = stubEvm(HAS);
  const rich = '0x00000000000000000000000000000000000000BB';
  const c = { ...chain, rpc: 'https://size.example' };
  const call = (x, m, p) => {
    if (m === 'eth_call' && !p[0].to && asked(p).owner === rich.toLowerCase())
      throw Object.assign(new Error('max code size exceeded'), { rpc: { code: -32000 }, status: 200 });
    return s.call(x, m, p);
  };
  await H.evm(c, OWNER, { call, list: LONG });
  assert.deepEqual(s.seen, { batches: 1, light: 3 });
  const r = await H.evm(c, rich, { call, list: LONG });
  assert.deepEqual(names(r), ['L1501', 'L3', 'L3299', 'USDC']);
  assert.deepEqual(s.seen, { batches: 1 + 10, light: 3 });
  await H.evm(c, OWNER, { call, list: LONG });
  assert.deepEqual(s.seen, { batches: 12, light: 6 });
});
test('EVM: a node that is only busy is not asked five times more: what the wallet had is asked by its name, the rest waits for the next look', async () => {
  const s = stubEvm(HAS);
  const c = { ...chain, rpc: 'https://busy.example' };
  for (const e of [
    Object.assign(new Error('RPC HTTP 429'), { transport: true, status: 429 }),
    Object.assign(new Error('Too many requests'), { rpc: { code: -32005 }, status: 200 }),
    Object.assign(new Error('RPC HTTP 502'), { status: 502 }),
    Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }),
    new TypeError('fetch failed'),
  ]) {
    s.seen.batches = s.seen.light = 0;
    const call = (x, m, p) => {
      if (m === 'eth_call' && !p[0].to) throw e;
      return s.call(x, m, p);
    };
    const r = await H.evm(c, OWNER, { call, list: LONG, held: new Set([tok(21_501), tok(20_050)]) });
    assert.deepEqual(names(r), ['L1501', 'USDC'], e.message);
    assert.equal(r.partial, true);
    assert.equal(s.seen.batches, 1);
  }
  const r = await H.evm(c, OWNER, { call: s.call, list: LONG });
  assert.equal(s.seen.light, 3, 'and it is asked lightly again at once');
  assert.equal(r.partial, false);
});
test('EVM: a strange answer to a light question is never read as an empty wallet', async () => {
  const [row] = L.rows(LONG.slice(0, 500));
  const w = (n) => n.toString(16).padStart(64, '0');
  const one = `${'3'.padStart(8, '0')}${w(7)}`;
  assert.deepEqual(L.read(`0x${w(500)}${one}`, row.list.length), [[3, 7n]]);
  assert.deepEqual(L.read(`0x${w(500)}`, 500), []);
  const bad = [
    '0x',
    null,
    '',
    '0x00',
    `0x${w(499)}`,
    `0x${w(500)}00`,
    `0x${w(500)}${one}${one}`,
    `0x${w(500)}${(500).toString(16).padStart(8, '0')}${w(7)}`,
    `0x${w(500)}${'3'.padStart(8, '0')}${w(0)}`,
    `0x${w(500)}${one.slice(0, 60)}`,
    `0x${w(500)}zz${one.slice(2)}`,
    { a: 1 },
  ];
  for (const b of bad) assert.throws(() => L.read(b, 500), /not an answer/, String(b).slice(0, 90));
  let k = 0;
  for (const b of bad) {
    k += 1;
    const s = stubEvm({ [tok(1)]: 5n, [tok(20_103)]: 1n });
    const r = await H.evm({ ...chain, rpc: `https://odd${k}.example` }, OWNER, {
      list: LONG.slice(100, 600),
      call: (c, m, p) => (m === 'eth_call' && !p[0].to ? b : s.call(c, m, p)),
    });
    assert.deepEqual(names(r), ['L103', 'USDC']);
    assert.equal(r.partial, false);
  }
});
test('EVM: the coin that does not answer stops everything; the tokens and the coin are asked together', async () => {
  let n = 0;
  const dead = async () => {
    n += 1;
    await new Promise((ok) => {
      setTimeout(ok, 5);
    });
    throw new Error('fetch failed');
  };
  await assert.rejects(H.evm({ ...chain, rpc: 'https://dead.example' }, OWNER, { call: dead, list: LONG }), /fetch failed/);
  await new Promise((ok) => {
    setTimeout(ok, 60);
  });
  assert.ok(n < 14, `${n} questions to a network that is gone`);
});
