'use strict';
// Everything a wallet holds on one network, not just the native coin and USDC.
// EVM: the native balance, then balanceOf for every token we know of on that network (the route service's
// token list without the tokens it flags, our own USDC list, and the tokens this user bought), read in batches
// through Multicall3, the same contract at the same address on every network we support.
// Solana: one read per token program returns every token account the wallet has.
// Prices come from the route service's list. A token with no known price is never counted in the total.
const { Interface } = require('ethers');

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);
const ERC20 = new Interface(['function balanceOf(address) view returns (uint256)']);
const BATCH = 400;
const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SPL_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const NATIVE_EVM = '0x0000000000000000000000000000000000000000';
const STABLE = new Set(['USDC', 'USDT']); // our fixed list's dollar tokens

// One retry with a longer wait: public endpoints sometimes drop a request (this is what showed Polygon as
// "unreachable" on 19 Dec 2026).
async function retry(fn) {
  try {
    return await fn(8000);
  } catch {
    return fn(15000);
  }
}

async function evm(chain, owner, { call, list = [], extra = [], scan = [], max = Infinity }) {
  const nativeRaw = await retry((ms) => call(chain, 'eth_getBalance', [owner, 'latest'], ms));
  // on a few networks (Celo) the coin is also a token contract: the same money, so it is counted once, as the coin
  const alias = chain.nativeAlias ? chain.nativeAlias.toLowerCase() : null;
  const twin = chain.twin ? chain.twin.toLowerCase() : null; // Metis: a token contract that shows the coin again; it is not used to trade
  const nat = list.find((t) => t.address === NATIVE_EVM || (alias && String(t.address).toLowerCase() === alias));
  const assets = [
    {
      symbol: chain.symbol,
      name: chain.symbol,
      token: null,
      decimals: 18,
      balance: BigInt(nativeRaw).toString(),
      price: nat && nat.priceUSD ? Number(nat.priceUSD) : null,
      known: true,
    },
  ];
  // tokens to look at: our own list first (always shown), then the user's bought tokens, then the route list
  const seen = new Set();
  const tokens = [];
  const add = (t, known) => {
    const k = String(t.address).toLowerCase();
    if (k === NATIVE_EVM || k === alias || k === twin || seen.has(k)) return;
    seen.add(k);
    tokens.push({ ...t, known });
  };
  (chain.tokens || []).forEach((t) => add({ ...t, priceUSD: STABLE.has(t.symbol) ? 1 : null }, true));
  // a bought token takes its name and price from the list when the list has it
  const inList = new Map(list.map((t) => [String(t.address).toLowerCase(), t]));
  extra.forEach((t) => add({ ...t, ...(inList.get(String(t.address).toLowerCase()) || {}) }, true));
  // other official tokens to look at (Robinhood Stock Tokens): shown only when held, read one by one if needed
  scan.forEach((t) => add({ ...t, probe: scan.length <= 25 }, false));
  list
    .filter((t) => t.verificationStatus !== 'flagged')
    .slice(0, max)
    .forEach((t) => add(t, false));
  let partial = false;
  const balances = new Map();
  for (let i = 0; i < tokens.length; i += BATCH) {
    const part = tokens.slice(i, i + BATCH);
    try {
      const data = MC.encodeFunctionData('aggregate3', [
        part.map((t) => ({ target: t.address, allowFailure: true, callData: ERC20.encodeFunctionData('balanceOf', [owner]) })),
      ]);
      const raw = await retry((ms) => call(chain, 'eth_call', [{ to: chain.multicall || MULTICALL3, data }, 'latest'], ms));
      const [res] = MC.decodeFunctionResult('aggregate3', raw);
      res.forEach((r, j) => {
        if (r.success && r.returnData.length >= 66) balances.set(part[j].address.toLowerCase(), BigInt(r.returnData.slice(0, 66)));
      });
    } catch {
      // no Multicall3 (a local test chain) or the endpoint refused the batch: read our own tokens one by one
      for (const t of part.filter((x) => x.known || x.probe)) {
        try {
          const b = await retry((ms) =>
            call(chain, 'eth_call', [{ to: t.address, data: ERC20.encodeFunctionData('balanceOf', [owner]) }, 'latest'], ms)
          );
          balances.set(t.address.toLowerCase(), BigInt(b === '0x' ? 0 : b));
        } catch {
          partial = true;
        }
      }
      if (part.some((x) => !x.known && !x.probe)) partial = true;
    }
  }
  for (const t of tokens) {
    const b = balances.get(t.address.toLowerCase());
    if (b === undefined || (b === 0n && !t.known)) continue;
    assets.push({
      symbol: t.symbol,
      name: t.name || t.symbol,
      token: t.address,
      decimals: t.decimals,
      balance: b.toString(),
      price: t.priceUSD ? Number(t.priceUSD) : null,
      known: t.known,
    });
  }
  return { assets, partial };
}

async function sol(chain, owner, { call, list = [] }) {
  const b = await retry((ms) => call(chain, 'getBalance', [owner, { commitment: 'confirmed' }], ms));
  const nat = list.find((t) => t.address === '11111111111111111111111111111111');
  const assets = [
    {
      symbol: 'SOL',
      name: 'Solana',
      token: null,
      decimals: 9,
      balance: String(b.value),
      price: nat && nat.priceUSD ? Number(nat.priceUSD) : null,
      known: true,
    },
  ];
  const byMint = new Map(list.map((t) => [t.address, t]));
  (chain.tokens || []).forEach((t) => {
    if (!byMint.has(t.mint))
      byMint.set(t.mint, { address: t.mint, symbol: t.symbol, decimals: t.decimals, priceUSD: t.symbol === 'USDC' ? 1 : null });
  });
  const sums = new Map();
  let partial = false;
  for (const programId of [SPL, SPL_2022]) {
    try {
      const r = await retry((ms) =>
        call(chain, 'getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }], ms)
      );
      for (const a of r.value || []) {
        const info = a.account.data.parsed.info;
        const m = info.mint;
        const prev = sums.get(m) || { amount: 0n, decimals: info.tokenAmount.decimals };
        prev.amount += BigInt(info.tokenAmount.amount);
        sums.set(m, prev);
      }
    } catch {
      partial = true;
    }
  }
  for (const [mint, s] of sums) {
    if (s.amount === 0n) continue;
    const t = byMint.get(mint);
    assets.push({
      symbol: t ? t.symbol : 'Unknown token',
      name: t ? t.name || t.symbol : mint,
      token: mint,
      decimals: s.decimals,
      balance: s.amount.toString(),
      price: t && t.priceUSD ? Number(t.priceUSD) : null,
      known: (chain.tokens || []).some((x) => x.mint === mint),
    });
  }
  return { assets, partial };
}

module.exports = { evm, sol, MULTICALL3 };
