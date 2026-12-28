'use strict';
// Direct trades: the user's wallet calls an exchange's own router, with no route service, no key and no fee of ours.
// Used (1) where LI.FI has no route or does not cover the network at all, and (2) on networks a user added by hand, with
// an exchange the user gave us. Prices are read from the pools themselves, through the network's own node:
//   - Uniswap V2 style: the router's getAmountsOut;
//   - Uniswap V3 style: evm/src/PoolQuoter.sol, run inside an eth_call and never deployed.
// The transaction is built by public/js/dexlib.js, which the browser runs again before signing (see its verify()).
const { Interface, AbiCoder, id: keccak, getAddress } = require('ethers');
const RPC = require('./rpc');
const DEX = require('../public/js/dexlib');
const BYTE = require('./poolquoter.json');
const LISTED = require('./dexes.json'); // found in real trades, then checked on chain on 24 Dec 2026: tools/check-dexes.js

const coder = AbiCoder.defaultAbiCoder();
const ZERO = DEX.ZERO;
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const Q = new Interface([
  'function best(address,address[],uint24[],uint256) returns (uint256, uint24[])',
  'function fixedPath(address,address[],uint24[],uint256) returns (uint256)',
]);
const R2 = new Interface(['function getAmountsOut(uint256,address[]) view returns (uint256[])']);
const TIERS = [100, 500, 2500, 3000, 10000];
const MAX_IMPACT = 0.5;
const WAIT = Number(process.env.RPC_TIMEOUT_MS) || 12000;
const err = (m, status = 400) => Object.assign(new Error(m), { user: true, status });

// ---- prices ----
const deployless = (data) => BYTE.deployless + coder.encode(['bytes', 'bytes'], [BYTE.quoter, data]).slice(2);
async function pools(chain, fn, args, t = WAIT) {
  const raw = await RPC.call(chain, 'eth_call', [{ data: deployless(Q.encodeFunctionData(fn, args)) }, 'latest'], t);
  return Q.decodeFunctionResult(fn, raw);
}
async function priceOf(chain, d, path, amount) {
  if (d.kind === 'v2') {
    const out = R2.decodeFunctionResult(
      'getAmountsOut',
      await RPC.call(chain, 'eth_call', [{ to: d.router, data: R2.encodeFunctionData('getAmountsOut', [amount, path]) }, 'latest'], WAIT)
    )[0];
    return { out: BigInt(out[out.length - 1]), fees: [] };
  }
  const [out, fees] = await pools(chain, 'best', [d.factory, path, TIERS, amount]);
  return { out: BigInt(out), fees: fees.map(Number) };
}
// what a trade a thousand times smaller gets per coin, against this one: the price impact, without any outside price
async function impactOf(chain, d, path, fees, amount, out) {
  const small = amount / 1000n;
  if (small < 1000n) return null;
  try {
    const o =
      d.kind === 'v2'
        ? (await priceOf(chain, d, path, small)).out
        : BigInt((await pools(chain, 'fixedPath', [d.factory, path, fees, small]))[0]);
    if (o < 1000n) return null; // too few units to compare
    return Math.max(0, 1 - Number((out * small * 1_000_000n) / (o * amount)) / 1e6);
  } catch {
    return null;
  }
}

/** want: { fromToken, toToken, amount, slippage, me }. Throws an error for the user when nothing can be bought. */
async function quote(chain, { dexes, hubs = [] }, want, now = Math.floor(Date.now() / 1000)) {
  const amount = BigInt(want.amount);
  const isNat = (a) => same(a, ZERO) || (chain.nativeAlias && same(a, chain.nativeAlias));
  const natIn = isNat(want.fromToken);
  const natOut = isNat(want.toToken);
  let best = null;
  let reached = false;
  await Promise.all(
    dexes.map(async (d) => {
      const a = natIn ? d.coin : want.fromToken;
      const b = natOut ? d.coin : want.toToken;
      if (same(a, b)) return;
      const mids = [d.coin, ...hubs].filter((h, i, l) => !same(h, a) && !same(h, b) && l.findIndex((x) => same(x, h)) === i).slice(0, 5);
      await Promise.all(
        [[a, b], ...mids.map((m) => [a, m, b])].map(async (path) => {
          try {
            const p = await priceOf(chain, d, path, amount);
            reached = true;
            if (p.out > 0n && (!best || p.out > best.out)) best = { d, path, ...p };
          } catch (e) {
            if (e.rpc) reached = true; /* a refused call = no such pool */
          }
        })
      );
    })
  );
  if (!best)
    throw err(
      reached
        ? 'No exchange route was found for this token on this network, in this amount.'
        : `${chain.name} did not answer. Try again in a moment.`,
      reached ? 404 : 502
    );
  const { d, path, fees, out } = best;
  const min = DEX.minOut(out, want.slippage);
  const [impact, gasPrice] = await Promise.all([
    impactOf(chain, d, path, fees, amount, out),
    RPC.call(chain, 'eth_gasPrice', [])
      .then(BigInt)
      .catch(() => 0n),
  ]);
  if (impact !== null && impact > MAX_IMPACT)
    throw err(
      'There is too little of this token on the exchanges: more than half of your money would be lost in the trade. Try a much smaller amount.'
    );
  const direct = {
    kind: d.kind,
    router: d.router,
    path: path.map((x) => getAddress(x.toLowerCase())),
    fees,
    nativeIn: natIn && !d.coinIsToken,
    nativeOut: natOut && !d.coinIsToken,
    coinIsToken: !!d.coinIsToken,
    unwrap: d.unwrap || 'unwrapWETH9',
    deadline: now + 1200,
    name: d.name,
    byUser: !!d.byUser,
  };
  const tx = DEX.build(direct, { amount, min, to: want.me, deadline: direct.deadline });
  const step = { type: 'swap', tool: 'direct', toolDetails: { name: d.name } };
  const gas = gasPrice * BigInt(170_000 + 90_000 * (path.length - 1));
  return {
    ...step,
    action: {
      fromChainId: chain.id,
      toChainId: chain.id,
      fromToken: { address: want.fromToken },
      toToken: { address: want.toToken },
      fromAmount: String(amount),
      slippage: want.slippage,
      fromAddress: want.me,
      toAddress: want.me,
    },
    estimate: {
      fromAmount: String(amount),
      toAmount: String(out),
      toAmountMin: String(min),
      approvalAddress: direct.nativeIn ? null : d.router,
      approvalToken: direct.nativeIn ? null : direct.path[0],
      executionDuration: 0,
      priceImpact: impact,
      feeCosts: fees.length
        ? [{ name: 'Exchange fee', percentage: String(1 - fees.reduce((n, f) => n * (1 - f / 1e6), 1)), included: true }]
        : [],
      gasCosts: [{ amount: String(gas) }],
    },
    includedSteps: [step],
    transactionRequest: { from: want.me, ...tx, chainId: chain.id },
    direct,
  };
}

// ---- an exchange given by a user (its router's address) ----
const sel = (f) => keccak(f).slice(2, 10);
const NEED = {
  v2: [
    'getAmountsOut(uint256,address[])',
    'swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
    'swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)',
    'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
  ],
  v3a: ['exactInput((bytes,address,uint256,uint256,uint256))', 'multicall(bytes[])'],
  v3b: ['exactInput((bytes,address,uint256,uint256))', 'multicall(uint256,bytes[])'],
};
async function inspect(chain, router) {
  const code = String(await RPC.call(chain, 'eth_getCode', [router, 'latest'])).toLowerCase();
  if (code.length < 200) return null;
  const has = (l) => l.every((f) => code.includes(sel(f)));
  const kind = Object.keys(NEED).find((k) => has(NEED[k]));
  if (!kind) return null;
  const read = async (f) => {
    try {
      const r = await RPC.call(chain, 'eth_call', [{ to: router, data: `0x${sel(`${f}()`)}` }, 'latest']);
      return /^0x0{24}[0-9a-f]{40}$/i.test(r) && !/^0x0+$/.test(r) ? getAddress(`0x${r.slice(26)}`) : null;
    } catch {
      return null;
    }
  };
  const factory = await read('factory');
  if (!factory) return null;
  let coin = null;
  const s = String(chain.symbol || '').replace(/[^A-Za-z0-9]/g, '');
  for (const f of ['WETH', 'WETH9', `W${s}`, 'WNATIVE', 'WNativeToken']) {
    coin = await read(f);
    if (coin) break;
  }
  if (!coin) return null;
  const unwrap = ['unwrapWETH9', 'unwrapWSEI'].find((f) => code.includes(sel(`${f}(uint256,address)`)));
  if (kind !== 'v2' && !unwrap) return null;
  return { kind, router: getAddress(router.toLowerCase()), factory, coin, ...(unwrap ? { unwrap } : {}) };
}
// Exchanges deployed at the SAME address on many networks (only their own deployer could put a contract there): looked for
// by itself when a network is added by hand.
const COMMON = [
  ['Uniswap V3', '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45'],
  ['Uniswap V3', '0xE592427A0AEce92De3Edee1F18E0157C05861564'],
  ['PancakeSwap V3', '0x1b81D678ffb9C0263b24A97847620C99d213eB14'],
  ['PancakeSwap V2', '0x8cFe327CEc66d1C090Dd72bd0FF11d690C33a2Eb'],
  ['SushiSwap', '0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506'],
];
async function discover(chain) {
  const known = (require('./known')[chain.id] || {}).exchanges || [];
  const found = await Promise.all(
    [...known, ...COMMON].map(async ([name, a]) => {
      try {
        const d = await inspect(chain, a);
        return d ? { ...d, name } : null;
      } catch {
        return null;
      }
    })
  );
  return found.filter(Boolean);
}

module.exports = { ZERO, priceOf, quote, inspect, discover, LISTED, TIERS, COMMON };
