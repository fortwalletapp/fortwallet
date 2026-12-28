'use strict';
// Sending dollars without holding the network's coin. The dollar tokens of six networks accept a signed order (EIP-3009): "move this much from
// my address to that one, before this time, once". The person signs two orders on their own device, the payment and the network fee, in
// dollars; the server's small wallet carries both to the network in one transaction and pays the coin. It can change nothing in them.
// The same rules are used by the browser (before signing) and by the server (before sending). BNB Chain's dollar tokens do not accept such orders.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWGasless = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const usdc = (address) => ({ address, symbol: 'USDC', decimals: 6, name: 'USD Coin', version: '2' });
  // names and versions compared with each contract's own DOMAIN_SEPARATOR on 26 December 2026
  const TOKENS = {
    1: usdc('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'),
    8453: usdc('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'),
    42161: usdc('0xaf88d065e77c8cC2239327C5EDb3A432268e5831'),
    10: usdc('0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85'),
    137: usdc('0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'),
    4663: { address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', symbol: 'USDG', decimals: 6, name: 'Global Dollar', version: '1' },
  };
  const TYPES = {
    TransferWithAuthorization: [
      ['from', 'address'],
      ['to', 'address'],
      ['value', 'uint256'],
      ['validAfter', 'uint256'],
      ['validBefore', 'uint256'],
      ['nonce', 'bytes32'],
    ].map(([name, type]) => ({ name, type })),
  };
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const domain = (chainId, t) => ({ name: t.name, version: t.version, chainId: Number(chainId), verifyingContract: t.address });
  const LIFE = 15 * 60; // seconds an order stays valid: long enough for a slow network, short enough that a forgotten one is worth nothing
  const MOST = 5_000_000n; // a network fee above 5 dollars is never signed this way
  /** what is about to be signed is what the person sees. q: the server's offer { chainId, token, symbol, decimals, name, version, fee, to }. Returns an error message or null */
  function vet(q, { chainId, token, amount, balance, to, me, now = Date.now() }) {
    const own = TOKENS[chainId];
    if (!q || q.ok !== true) return 'This network cannot take its fee in dollars right now.';
    if (
      own
        ? !(same(own.address, q.token) && own.name === q.name && own.version === q.version && own.decimals === q.decimals)
        : Number(chainId) !== 31337
    )
      return 'The offer is for another token. Refused.';
    if (
      Number(q.chainId) !== Number(chainId) ||
      !same(q.token, token) ||
      !/^0x[0-9a-fA-F]{40}$/.test(q.to || '') ||
      same(q.to, me) ||
      same(q.to, token)
    )
      return 'The offer is not the one that was asked. Refused.';
    if (!(Math.abs(Number(q.now) * 1000 - now) < 2 * 3600_000)) return 'The clock of this device is wrong. Set it, then try again.';
    let fee;
    try {
      fee = BigInt(q.fee);
    } catch {
      return 'The offer has no fee. Refused.';
    }
    if (fee <= 0n || fee > MOST) return 'The network fee is far too high right now. Try again later.';
    if (amount <= 0n || same(to, me) || same(to, token)) return 'Choose another recipient.';
    if (balance !== null && balance !== undefined && amount + fee > balance) return 'Not enough left for the network fee.';
    return null;
  }
  /** the two orders: { payment, fee } */
  function orders(q, { from, to, amount, nonce }) {
    const until = BigInt(Number(q.now) + LIFE);
    const one = (dest, value) => ({ from, to: dest, value: BigInt(value), validAfter: 0n, validBefore: until, nonce: nonce() });
    return { payment: one(to, amount), fee: one(q.to, q.fee) };
  }
  return { TOKENS, TYPES, LIFE, MOST, domain, vet, orders, same };
});
