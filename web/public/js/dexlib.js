'use strict';
// Builds the transaction of a "direct" trade: the wallet calls an exchange's own router (Uniswap V2 or V3 style), with no
// route service in between. The server uses this file to propose a trade; the browser uses the SAME file to build it again
// from what is on screen, and refuses to sign when the two differ. So the server alone cannot change who receives the
// tokens, how much is paid or the minimum received.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(require('ethers'));
  else root.FWDex = make(root.ethers);
})(typeof self !== 'undefined' ? self : this, (ethers) => {
  const { Interface, solidityPacked, getAddress } = ethers;
  const ZERO = '0x0000000000000000000000000000000000000000';
  const V2 = new Interface([
    'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable',
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
    'function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  ]);
  const V3A = new Interface([
    'function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) p) payable returns (uint256)',
    'function multicall(bytes[] data) payable returns (bytes[])',
  ]);
  const V3B = new Interface([
    'function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) p) payable returns (uint256)',
    'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[])',
  ]);
  // most routers call it unwrapWETH9; a few renamed it after their own coin (Sei)
  const UNWRAP = {
    unwrapWETH9: new Interface(['function unwrapWETH9(uint256 min, address to) payable']),
    unwrapWSEI: new Interface(['function unwrapWSEI(uint256 min, address to) payable']),
  };
  // networks whose coin is itself a token contract (Celo, Metis, Anubis): it is approved and traded like any token
  const COIN_TOKEN = {
    42220: '0x471EcE3750Da237f93B8E339c536989b8978a438',
    1088: '0xDeadDeAddeAddEAddeadDEaDDEAdDeaDDeAD0000',
    6714: '0x83fd06F0846d9D90B3016bF670Efe2E0B11cDe14',
  }; // Anubis Chain, added by hand: its gasDAI is its DAI
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  /** The least the trade may give: slippage is counted in hundredths of a percent, rounded in the user's favour. */
  const minOut = (out, slippage) => {
    const bps = BigInt(Math.round(Number(slippage) * 10000));
    const n = BigInt(out) * (10000n - bps);
    return n / 10000n + (n % 10000n ? 1n : 0n);
  };

  /**
   * r: { kind 'v2' | 'v3a' | 'v3b', router, path [addresses], fees [v3 only], nativeIn, nativeOut, unwrap }
   * t: { amount, min, to, deadline }  ->  { to, data, value }
   */
  function build(r, t) {
    const amount = BigInt(t.amount);
    const min = BigInt(t.min);
    const to = getAddress(String(t.to).toLowerCase());
    const path = r.path.map((a) => getAddress(String(a).toLowerCase()));
    if (path.length < 2 || path.length > 4 || amount <= 0n || min <= 0n || same(to, ZERO)) throw new Error('Invalid trade.');
    if (r.nativeIn && r.nativeOut) throw new Error('Invalid trade.');
    const value = r.nativeIn ? amount : 0n;
    const router = getAddress(String(r.router).toLowerCase());
    if (r.kind === 'v2') {
      const data = r.nativeIn
        ? V2.encodeFunctionData('swapExactETHForTokensSupportingFeeOnTransferTokens', [min, path, to, t.deadline])
        : V2.encodeFunctionData(
            r.nativeOut ? 'swapExactTokensForETHSupportingFeeOnTransferTokens' : 'swapExactTokensForTokensSupportingFeeOnTransferTokens',
            [amount, min, path, to, t.deadline]
          );
      return { to: router, data, value: `0x${value.toString(16)}` };
    }
    if (r.kind !== 'v3a' && r.kind !== 'v3b') throw new Error('Unknown exchange type.');
    if (!Array.isArray(r.fees) || r.fees.length !== path.length - 1) throw new Error('Invalid trade.');
    const types = ['address'];
    const vals = [path[0]];
    r.fees.forEach((f, i) => {
      types.push('uint24', 'address');
      vals.push(f, path[i + 1]);
    });
    const p = solidityPacked(types, vals);
    const I = r.kind === 'v3a' ? V3A : V3B;
    // selling for the network's coin: the router keeps the wrapped coin, then unwraps it to the user in the same transaction
    const hold = r.kind === 'v3a' ? ZERO : '0x0000000000000000000000000000000000000002';
    const first = r.nativeOut ? hold : to;
    const calls = [I.encodeFunctionData('exactInput', [r.kind === 'v3a' ? [p, first, t.deadline, amount, min] : [p, first, amount, min]])];
    if (r.nativeOut) {
      const u = UNWRAP[r.unwrap || 'unwrapWETH9'];
      if (!u) throw new Error('Unknown exchange type.');
      calls.push(u.encodeFunctionData(r.unwrap || 'unwrapWETH9', [min, to]));
    }
    const data =
      r.kind === 'v3b'
        ? I.encodeFunctionData('multicall', [t.deadline, calls])
        : calls.length === 1
          ? calls[0]
          : I.encodeFunctionData('multicall', [calls]);
    return { to: router, data, value: `0x${value.toString(16)}` };
  }

  /**
   * The browser's check: the proposed transaction is exactly a trade of `amount` of `fromToken` for `toToken`, paid to
   * `me`, with the minimum shown. want: { chainId, fromToken, toToken, native, nativeAlias, amount, slippage, me }
   */
  function verify(q, want) {
    const d = q.direct;
    const e = q.estimate;
    const tx = q.transactionRequest;
    const now = Math.floor(Date.now() / 1000);
    const nat = (a) => same(a, ZERO) || (want.nativeAlias && same(a, want.nativeAlias));
    const coin = COIN_TOKEN[Number(want.chainId)] || null;
    if (!!d.coinIsToken !== !!coin) return 'other coin';
    const fromNat = nat(want.fromToken);
    const toNat = nat(want.toToken);
    const first = d.path[0];
    const last = d.path[d.path.length - 1];
    if (Number(tx.chainId) !== Number(want.chainId)) return 'other network';
    if (String(e.fromAmount) !== String(want.amount)) return 'other amount';
    if (fromNat ? !(coin ? same(first, coin) && !d.nativeIn : d.nativeIn) : !(same(first, want.fromToken) && !d.nativeIn))
      return 'other token paid';
    if (toNat ? !(coin ? same(last, coin) && !d.nativeOut : d.nativeOut) : !(same(last, want.toToken) && !d.nativeOut))
      return 'other token received';
    if (Number(d.deadline) > now + 3700 || Number(d.deadline) < now) return 'expired';
    if (minOut(e.toAmount, want.slippage) !== BigInt(e.toAmountMin)) return 'other minimum';
    if (d.nativeIn ? e.approvalAddress : !(same(e.approvalAddress, d.router) && same(e.approvalToken, first))) return 'other approval';
    let b;
    try {
      b = build(d, { amount: want.amount, min: e.toAmountMin, to: want.me, deadline: d.deadline });
    } catch {
      return 'unreadable';
    }
    return same(b.to, tx.to) && same(b.data, tx.data) && BigInt(b.value) === BigInt(tx.value || 0) ? null : 'other transaction';
  }
  return { build, verify, minOut, ZERO, COIN_TOKEN };
});
