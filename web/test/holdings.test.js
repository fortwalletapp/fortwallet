'use strict';
// Holdings scan with a stub network: node --test test/holdings.test.js
const test = require('node:test');
const assert = require('node:assert');
const { Interface, AbiCoder } = require('ethers');
const H = require('../lib/holdings');

const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);
const OWNER = '0x00000000000000000000000000000000000000AA';
const tok = (n) => '0x' + n.toString(16).padStart(40, '0');
const word = (v) => AbiCoder.defaultAbiCoder().encode(['uint256'], [v]);

// balances on the stub network: token -> amount
function stubEvm(balances, { multicall = true, failFirst = 0 } = {}) {
  let fails = failFirst;
  const seen = { batches: 0 };
  const call = async (chain, method, params) => {
    if (fails > 0) {
      fails -= 1;
      throw new Error('dropped');
    }
    if (method === 'eth_getBalance') return '0x' + (2n * 10n ** 18n).toString(16);
    if (method === 'eth_call') {
      const { to, data } = params[0];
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
  assert.equal(seen.batches, 1 + 3, 'all 901 tokens in batches of 400');
  assert.equal(r.partial, false);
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
