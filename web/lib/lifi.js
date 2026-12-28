'use strict';
// Buy (swap) and bridge routes through LI.FI (li.quest), which aggregates DEXs and bridges on all our
// networks, Robinhood Chain and Solana included (checked 19 Dec 2026).
// Fees: LI.FI takes its own 0.25% service fee. Fort Wallet's fee (LIFI_FEE, at most 0.005) is added only when
// LIFI_INTEGRATOR is set, after the integration and fee wallets are configured on https://portal.li.fi/.
const BASE = 'https://li.quest/v1';
const SOLANA_LIFI_ID = 1151111081099710;
const NATIVE_EVM = '0x0000000000000000000000000000000000000000';
const NATIVE_SOL = '11111111111111111111111111111111';

// LI.FI's own contracts (the "diamond"), from https://li.quest/v1/chains on 19 Dec 2026. An EVM route is refused unless
// both the transaction and the token approval go to one of these, so a tampered quote cannot point the user's
// signature at another contract. If LI.FI moves to a new contract, routes stop (fail closed) until it is added
// here or in LIFI_CONTRACTS_JSON, e.g. {"4663":["0x..."]}.
const DIAMONDS = { default: ['0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE'], 4663: ['0xB477751B76CF82d00a686A1232f5fCD772414Af3'] };
// the networks a user can add (lib/networks.json): their contract was read from LI.FI's API AND from LI.FI's own GitHub
// deployments (github.com/lifinance/contracts), and kept only when both agree (24 Dec 2026)
// (a network without one is not covered by LI.FI: every LI.FI route is refused there, see lib/dex.js)
for (const n of require('./networks.json')) DIAMONDS[n.id] = n.diamond ? [n.diamond] : [];
function contractsFor(chainId, env = process.env) {
  const extra = env.LIFI_CONTRACTS_JSON ? JSON.parse(env.LIFI_CONTRACTS_JSON)[String(chainId)] || [] : [];
  return new Set([...(DIAMONDS[chainId] || DIAMONDS.default), ...extra].map((a) => a.toLowerCase()));
}

const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
// Solana addresses are case-sensitive: compare them exactly.
const sameOn = (chainId, a, b) => (chainId === 501 ? String(a || '') === String(b || '') : same(a, b));
// Checks that a quote is exactly what was asked: networks, tokens, amount, the user's own wallets, and (EVM) that
// the transaction and approval go to LI.FI's contract. Returns an error message, or null when the quote is fine.
function vetQuote(q, want, env = process.env) {
  const a = q && q.action;
  const e = q && q.estimate;
  const tx = q && q.transactionRequest;
  if (!a || !e || !tx) return 'The route service sent an incomplete route.';
  if (Number(a.fromChainId) !== toLifi(want.fromChain) || Number(a.toChainId) !== toLifi(want.toChain))
    return 'The route is for other networks. Refused.';
  if (
    !sameOn(want.fromChain, a.fromToken && a.fromToken.address, want.fromToken) ||
    !sameOn(want.toChain, a.toToken && a.toToken.address, want.toToken)
  )
    return 'The route is for other tokens. Refused.';
  if (String(a.fromAmount) !== String(want.fromAmount) || String(e.fromAmount) !== String(want.fromAmount))
    return 'The route is for another amount. Refused.';
  if (!sameOn(want.fromChain, a.fromAddress, want.fromAddress) || !sameOn(want.toChain, a.toAddress, want.toAddress))
    return 'The route does not go to your own wallet. Refused.';
  if (!(BigInt(e.toAmountMin || 0) > 0n) || BigInt(e.toAmountMin) > BigInt(e.toAmount || 0))
    return 'The route has no valid minimum. Refused.';
  if (want.fromChain === 501) {
    if (typeof tx.data !== 'string' || !tx.data) return 'The route service sent an incomplete route.';
    return null;
  }
  const ok = contractsFor(want.fromChain, env);
  if (!ok.has(String(tx.to || '').toLowerCase())) return 'The route asks you to sign for an unknown contract. Refused.';
  if (e.approvalAddress && !ok.has(String(e.approvalAddress).toLowerCase()))
    return 'The route asks for an approval to an unknown contract. Refused.';
  if (tx.chainId !== undefined && Number(tx.chainId) !== want.fromChain) return 'The route is for another network. Refused.';
  if (tx.from && !same(tx.from, want.fromAddress)) return 'The route is for another wallet. Refused.';
  return null;
}

// ---- what the EVM transaction itself says ----
// The checks above read what the route service WRITES ABOUT the route. This one reads the transaction the user will sign, with the
// public layout of LI.FI's contract: who receives, the minimum the contract enforces, the token bought, the network, the amount taken.
// So even a hacked route service cannot send the money of a swap to someone else. Same network: every point is enforced by the contract.
// To another network: the receiver and the network written for the bridge are checked. (Sampled on 100 live routes, 25 Dec 2026.)
const { AbiCoder, id: sig } = require('ethers');
const { base58, hex } = require('@scure/base');
const SWAP_T =
  '(address callTo,address approveTo,address sendingAssetId,address receivingAssetId,uint256 fromAmount,bytes callData,bool requiresDeposit)';
const SWAP_S = '(address,address,address,address,uint256,bytes,bool)';
const BRIDGE_T =
  'tuple(bytes32 transactionId,string bridge,string integrator,address referrer,address sendingAssetId,address receiver,uint256 minAmount,uint256 destinationChainId,bool hasSourceSwaps,bool hasDestinationCall)';
const SWAPS = new Map(); // selector -> is the list of swaps an array?
SWAPS.set(sig(`swapTokensGeneric(bytes32,string,string,address,uint256,${SWAP_S}[])`).slice(0, 10), true);
for (const k of ['ERC20ToERC20', 'ERC20ToNative', 'NativeToERC20']) {
  SWAPS.set(sig(`swapTokensSingleV3${k}(bytes32,string,string,address,uint256,${SWAP_S})`).slice(0, 10), false);
  SWAPS.set(sig(`swapTokensMultipleV3${k}(bytes32,string,string,address,uint256,${SWAP_S}[])`).slice(0, 10), true);
}
const NOT_EVM = '0x11f111f111f111f111f111f111f111f111f111f1'; // LI.FI's mark for "the receiver is not an EVM address"
const usdMax = (usd) => Math.max(5, usd * 0.05);
/** want: as for vetQuote. alias: the token address of the network's coin, where it has one. coinUsd: our own price of the coin, or null.
 *  Returns { bad } or { note } (`note`: 'recipient' when the bridge does not write the final address in the transaction). */
function readRoute(q, want, { fromAlias = null, toAlias = null, coinUsd = null } = {}) {
  if (want.fromChain === 501) return {}; // read in the browser, by shared/solana.js inspectSwap()
  const no = (m) => ({ bad: `The transaction prepared by the route service ${m}. Refused.` });
  const A = AbiCoder.defaultAbiCoder();
  const tx = q.transactionRequest;
  const amount = BigInt(want.fromAmount);
  const isCoin = (a, alias) => same(a, NATIVE_EVM) || (!!alias && same(a, alias));
  const is = (a, w, alias) => same(a, w) || (isCoin(a, alias) && isCoin(w, alias));
  const data = String(tx.data || '');
  const sel = data.slice(0, 10).toLowerCase();
  const body = `0x${data.slice(10)}`;
  const paysCoin = isCoin(want.fromToken, null);
  const extra = BigInt(tx.value || 0) - (paysCoin ? amount : 0n);
  const badSwaps = (list) => {
    // what the contract takes from the wallet
    let sum = 0n;
    for (const s of list)
      if (s.requiresDeposit) {
        if (!is(s.sendingAssetId, want.fromToken, fromAlias)) return true;
        sum += s.fromAmount;
      }
    return sum > amount || !list.length || !is(list[0].sendingAssetId, want.fromToken, fromAlias);
  };
  try {
    if (SWAPS.has(sel)) {
      if (want.fromChain !== want.toChain) return no('is not a bridge');
      const [, , , receiver, min, raw] = A.decode(
        ['bytes32', 'string', 'string', 'address', 'uint256', `tuple${SWAP_T}${SWAPS.get(sel) ? '[]' : ''}`],
        body
      );
      const list = SWAPS.get(sel) ? [...raw] : [raw];
      if (!same(receiver, want.toAddress)) return no('sends the tokens to another address');
      if (min < BigInt(q.estimate.toAmountMin)) return no('guarantees less than the minimum shown');
      if (badSwaps(list)) return no('takes something else than what you pay');
      if (!is(list[list.length - 1].receivingAssetId, want.toToken, toAlias)) return no('buys another token');
      if (extra !== 0n && !(isCoin(want.fromToken, fromAlias) && extra === amount))
        return no("takes more of the network's coin than shown");
      return {};
    }
    if (want.fromChain === want.toChain) return no('is of a kind we do not know');
    const [b] = A.decode([BRIDGE_T], body);
    if (Number(b.destinationChainId) !== toLifi(want.toChain)) return no('goes to another network');
    if (b.hasSourceSwaps) {
      const [, list] = A.decode([BRIDGE_T, `tuple${SWAP_T}[]`], body);
      if (badSwaps([...list])) return no('takes something else than what you pay');
    } else if (!is(b.sendingAssetId, want.fromToken, fromAlias) || b.minAmount > amount)
      return no('takes something else than what you pay');
    let note = null;
    if (want.toChain === 501) {
      if (!same(b.receiver, NOT_EVM)) return no('sends the money to another address');
      if (!data.toLowerCase().includes(hex.encode(base58.decode(want.toAddress)))) note = 'recipient';
    } else if (!same(b.receiver, want.toAddress)) return no('sends the money to another address');
    if (extra < 0n) return no('does not match the amount');
    if (extra > 0n) {
      // the bridge's own fee, in the network's coin: our own price decides whether it is reasonable
      const paid = Number(q.estimate.fromAmountUSD) || 0;
      if (!coinUsd || (Number(extra) / 1e18) * coinUsd > usdMax(paid)) return no("takes too much of the network's coin");
      return { note, bridgeFee: extra.toString() };
    }
    return note ? { note } : {};
  } catch {
    return no('could not be read');
  }
}

const toLifi = (id) => (id === 501 ? SOLANA_LIFI_ID : id);
const fromLifi = (id) => (id === SOLANA_LIFI_ID ? 501 : id);

// The fee announced on the public Fees page. LIFI_FEE can lower it, never raise it: nobody pays more than what is announced.
const PUBLIC_FEE = 0.005;
function settings(env = process.env) {
  const fee = Math.min(Number(env.LIFI_FEE || PUBLIC_FEE), PUBLIC_FEE);
  return {
    apiKey: env.LIFI_API_KEY || '',
    integrator: env.LIFI_INTEGRATOR || 'fortwallet',
    fee: env.LIFI_INTEGRATOR && fee > 0 ? fee : 0,
    // optional: exchanges never to route through, e.g. "fly,nordstern" (letters, digits, dashes; comma-separated)
    denyExchanges: (env.LIFI_DENY_EXCHANGES || '')
      .split(',')
      .map((x) => x.trim())
      .filter((x) => /^[a-z0-9-]{2,40}$/i.test(x))
      .join(','),
  };
}

async function get(path, params, cfg, timeoutMs = 15000) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: cfg.apiKey ? { 'x-lifi-api-key': cfg.apiKey } : {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(j.message || `Route service error (${r.status})`);
      e.status = r.status;
      // LI.FI blocks tokenized real-world assets (stock tokens...) unless the integrator account allows them
      const why =
        j && j.errors && Array.isArray(j.errors.filteredOut) ? j.errors.filteredOut.map((f) => String(f.reason || '')).join(' ') : '';
      if (/\bRWA\b/.test(why)) {
        e.message =
          'Buying and selling stock tokens is not switched on for Fort Wallet yet (the route service, LI.FI, blocks tokenized real-world assets until our account allows them).';
        e.rwa = true;
      }
      throw e;
    }
    return j;
  } finally {
    clearTimeout(t);
  }
}

module.exports = {
  readRoute,
  SWAP_T,
  BRIDGE_T,
  PUBLIC_FEE,
  get,
  settings,
  vetQuote,
  contractsFor,
  toLifi,
  fromLifi,
  SOLANA_LIFI_ID,
  NATIVE_EVM,
  NATIVE_SOL,
};
