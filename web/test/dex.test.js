'use strict';
// Direct trades (lib/dex.js, public/js/dexlib.js): node --test test/dex.test.js
const test = require('node:test');
const assert = require('node:assert');
const { isAddress, Interface } = require('ethers');
const DEX = require('../public/js/dexlib');
const Dex = require('../lib/dex');
const NETS = require('../lib/networks.json');
const ME = '0x58A57ed9d8d624cBD12e2C467D34787555bB1b25';
const THIEF = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const Z = DEX.ZERO;
const GOLD = '0x00000000000000000000000000000000000000cc';
const COIN = '0x00000000000000000000000000000000000000c0';
const R = '0x00000000000000000000000000000000000000aa';
// a proposal as the server makes it, from the real builder
function offer(kind, from, to, over = {}, chainId = 5031) {
  const nativeIn = from === Z;
  const nativeOut = to === Z;
  const deadline = Math.floor(Date.now() / 1000) + 1200;
  const direct = {
    kind,
    router: R,
    path: [nativeIn ? COIN : from, nativeOut ? COIN : to],
    fees: kind === 'v2' ? [] : [3000],
    nativeIn,
    nativeOut,
    coinIsToken: false,
    unwrap: 'unwrapWETH9',
    deadline,
    ...over,
  };
  const e = {
    fromAmount: '1000000',
    toAmount: '10001',
    toAmountMin: String(DEX.minOut('10001', 0.01)),
    approvalAddress: nativeIn ? null : R,
    approvalToken: nativeIn ? null : from,
  };
  return {
    direct,
    estimate: e,
    transactionRequest: { chainId, ...DEX.build(direct, { amount: e.fromAmount, min: e.toAmountMin, to: ME, deadline }) },
  };
}
const want = (from, to, o = {}) => ({ chainId: 5031, fromToken: from, toToken: to, amount: '1000000', slippage: 0.01, me: ME, ...o });

test("the minimum is rounded in the user's favour", () => {
  assert.equal(DEX.minOut('10001', 0.01), 9901n);
  assert.equal(DEX.minOut('10000', 0.01), 9900n);
  assert.equal(DEX.minOut('1', 0.2), 1n);
});
test('honest trades pass the browser check, in every direction and for every kind of exchange', () => {
  for (const k of ['v2', 'v3a', 'v3b'])
    for (const [a, b] of [
      [Z, GOLD],
      [GOLD, Z],
      [GOLD, THIEF],
    ])
      assert.equal(DEX.verify(offer(k, a, b), want(a, b)), null, `${k} ${a} ${b}`);
});
test('a tampered trade is refused by the browser check', () => {
  for (const k of ['v2', 'v3a', 'v3b'])
    for (const [a, b] of [
      [Z, GOLD],
      [GOLD, Z],
    ]) {
      const base = () => offer(k, a, b);
      const t = (f) => {
        const q = base();
        f(q);
        return DEX.verify(q, want(a, b));
      };
      assert.equal(
        t((q) => {
          q.transactionRequest.data = DEX.build(q.direct, {
            amount: '1000000',
            min: q.estimate.toAmountMin,
            to: THIEF,
            deadline: q.direct.deadline,
          }).data;
        }),
        'other transaction'
      ); // paid to someone else
      assert.equal(
        t((q) => {
          q.transactionRequest.to = THIEF;
        }),
        'other transaction'
      );
      assert.equal(
        t((q) => {
          q.transactionRequest.value = '0xffffffffff';
        }),
        'other transaction'
      );
      assert.equal(
        t((q) => {
          q.estimate.toAmountMin = '1';
        }),
        'other minimum'
      );
      assert.equal(
        t((q) => {
          q.estimate.fromAmount = '2000000';
        }),
        'other amount'
      );
      assert.equal(
        t((q) => {
          q.transactionRequest.chainId = 1;
        }),
        'other network'
      );
      assert.equal(
        t((q) => {
          q.direct.deadline += 86400;
        }),
        'expired'
      );
      assert.equal(
        t((q) => {
          q.estimate.approvalAddress = THIEF;
          q.estimate.approvalToken = GOLD;
        }),
        'other approval'
      );
      assert.equal(DEX.verify(base(), want(a, b, { amount: '1' })), 'other amount');
    }
  assert.equal(DEX.verify(offer('v2', Z, GOLD), want(Z, THIEF)), 'other token received');
  assert.equal(DEX.verify(offer('v2', GOLD, Z), want(THIEF, Z)), 'other token paid');
  const q = offer('v2', GOLD, Z);
  q.estimate.approvalToken = THIEF;
  assert.equal(DEX.verify(q, want(GOLD, Z)), 'other approval');
});
test('on Celo and Metis the coin is that one token, and nowhere else', () => {
  const c = DEX.COIN_TOKEN[42220];
  const e = (path) => {
    const d = {
      kind: 'v3b',
      router: R,
      path,
      fees: [500],
      nativeIn: false,
      nativeOut: false,
      coinIsToken: true,
      deadline: Math.floor(Date.now() / 1000) + 1200,
    };
    const est = { fromAmount: '1000000', toAmount: '10001', toAmountMin: '9901', approvalAddress: R, approvalToken: path[0] };
    return {
      direct: d,
      estimate: est,
      transactionRequest: { chainId: 42220, ...DEX.build(d, { amount: '1000000', min: '9901', to: ME, deadline: d.deadline }) },
    };
  };
  assert.equal(DEX.verify(e([c, GOLD]), want(Z, GOLD, { chainId: 42220 })), null);
  assert.equal(DEX.verify(e([GOLD, c]), want(GOLD, Z, { chainId: 42220 })), null);
  assert.equal(DEX.verify(e([THIEF, GOLD]), want(Z, GOLD, { chainId: 42220 })), 'other token paid');
  assert.equal(DEX.verify(e([GOLD, THIEF]), want(GOLD, Z, { chainId: 42220 })), 'other token received');
  const x = e([c, GOLD]);
  x.transactionRequest.chainId = 5031;
  assert.equal(DEX.verify(x, want(Z, GOLD)), 'other coin');
});
test('selling for the coin: the router keeps the wrapped coin only inside the same transaction', () => {
  const q = offer('v3b', GOLD, Z);
  const I = new Interface([
    'function multicall(uint256,bytes[])',
    'function exactInput((bytes,address,uint256,uint256))',
    'function unwrapWETH9(uint256,address)',
  ]);
  const [, calls] = I.decodeFunctionData('multicall', q.transactionRequest.data);
  assert.equal(calls.length, 2);
  assert.equal(I.decodeFunctionData('exactInput', calls[0])[0][1], '0x0000000000000000000000000000000000000002');
  assert.deepEqual([...I.decodeFunctionData('unwrapWETH9', calls[1])], [9901n, ME]);
});
test('the list of exchanges is well formed', () => {
  for (const [id, x] of Object.entries(Dex.LISTED)) {
    const n =
      NETS.find((y) => y.id === Number(id)) ||
      require('../lib/chains')
        .load({})
        .find((y) => y.id === Number(id));
    assert.ok(n, id);
    assert.ok(x.dexes.length >= 1 && x.dexes.length <= 3 && x.hubs.length <= 3);
    for (const d of x.dexes) {
      for (const k of ['router', 'factory', 'coin']) assert.ok(isAddress(d[k]), `${n.name} ${k}`);
      assert.ok(['v2', 'v3a', 'v3b'].includes(d.kind));
      assert.equal(!!d.coinIsToken, !!DEX.COIN_TOKEN[id]);
      if (d.coinIsToken) assert.equal(d.coin.toLowerCase(), DEX.COIN_TOKEN[id].toLowerCase());
    }
    for (const a of x.hubs) assert.ok(isAddress(a));
    for (const t of x.tokens || []) assert.ok(isAddress(t.address) && t.symbol && Number.isInteger(t.decimals));
    if (!n.diamond && NETS.includes(n)) assert.ok(x.tokens && x.tokens.length, n.name);
  }
  assert.ok(/^0x[0-9a-f]+$/.test(require('../lib/poolquoter.json').quoter));
});
