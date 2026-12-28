'use strict';
// The official Anubis Chain bridge ("HyperlaneTokenBridge", source verified on Sourcify, read on 24 Dec 2026): the same
// contract at the same address on the four networks. The server uses this file to read it; the browser uses the SAME file to
// build what is signed, so nothing received from the server can change the contract, the token, the amount or the recipient.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(require('ethers'));
  else root.FWAnubis = make(root.ethers);
})(typeof self !== 'undefined' ? self : this, (ethers) => {
  const { Interface, zeroPadValue, getAddress, id } = ethers;
  const CHAIN = 6714;
  const BRIDGE = '0x8932fe7726C1EE743F662f485C3e5a5D1D595F71';
  const CODE = '0xC625DeaABC944B503d81Dd2F8B39f844C2B04791'; // the code behind it that was read: any other one stops everything
  const SOURCES = [1, 56, 137];
  // shared: decimals carried by the bridge's message. What is finer than that would be lost, so it is refused.
  const TOKENS = {
    DAI: {
      id: id('DAI'),
      shared: 18,
      at: {
        1: ['0x6B175474E89094C44Da98b954EedeAC495271d0F', 18],
        56: ['0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', 18],
        137: ['0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', 18],
        6714: ['0x83fd06F0846d9D90B3016bF670Efe2E0B11cDe14', 18],
      },
    },
    USDT: {
      id: id('USDT'),
      shared: 6,
      at: {
        1: ['0xdAC17F958D2ee523a2206206994597C13D831ec7', 6],
        56: ['0x55d398326f99059fF775485246999027B3197955', 18],
        137: ['0xc2132D05D31c914a87C6611C10748AEb04B58e8F', 6],
        6714: ['0xDfb6a28BC6DC51fed17c27C880F2c66cDd040A3e', 6],
      },
    },
    USDC: {
      id: id('USDC'),
      shared: 6,
      at: {
        1: ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6],
        56: ['0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', 18],
        137: ['0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 6],
        6714: ['0x7DD9c7cBC32dF500Fa3C06fD60Cd62C4E97B2eEF', 6],
      },
    },
  };
  const ABI = new Interface([
    'function bridgeWithMaxFee(bytes32 tokenId, uint32 destDomain, bytes32 recipient, uint256 amount, uint256 maxFee) payable',
    'function claimPending(bytes32 tokenId, address recipient)',
    'function quoteBridge(bytes32 tokenId, uint32 destDomain, bytes32 recipient, uint256 amount) view returns (uint256)',
    'function getToken(bytes32 tokenId) view returns (bool enabled, bool isCollateral, address token, uint256 dailyLimit, uint256 current24hAmount, uint256 lastReset)',
    'function getTokenDecimalsConfig(bytes32 tokenId) view returns (bool configured, uint8 localDecimals, uint8 sharedDecimals)',
    'function remoteRouters(bytes32 tokenId, uint32 domain) view returns (bytes32)',
    'function getPendingClaim(bytes32 tokenId, address account) view returns (uint256)',
    'function mailbox() view returns (address)',
    'function paused() view returns (bool)',
    'function whitelistEnabled() view returns (bool)',
    'function delivered(bytes32) view returns (bool)',
  ]);
  const pad = (a) => zeroPadValue(getAddress(String(a).toLowerCase()), 32).toLowerCase();
  const routeOk = (from, to) => (from === CHAIN && SOURCES.includes(to)) || (to === CHAIN && SOURCES.includes(from));
  /** The smallest step of an amount on this network: 1, or more when the token has more decimals than the bridge carries. */
  const step = (sym, from) => 10n ** BigInt(TOKENS[sym].at[from][1] - TOKENS[sym].shared);
  /** What the other side receives, in its own units: the bridge itself takes nothing. */
  const received = (sym, from, to, amount) => {
    const a = BigInt(amount) / step(sym, from);
    return a * 10n ** BigInt(TOKENS[sym].at[to][1] - TOKENS[sym].shared);
  };
  function build({ sym, from, to, amount, me, fee }) {
    const t = TOKENS[sym];
    const a = BigInt(amount);
    const f = BigInt(fee);
    if (!t || !routeOk(from, to)) throw new Error('Unknown route.');
    if (a <= 0n || a % step(sym, from) !== 0n) throw new Error('Invalid amount.');
    return {
      chainId: from,
      to: BRIDGE,
      value: `0x${f.toString(16)}`,
      data: ABI.encodeFunctionData('bridgeWithMaxFee', [t.id, to, pad(me), a, f]),
    };
  }
  return { CHAIN, BRIDGE, CODE, SOURCES, TOKENS, ABI, pad, routeOk, step, received, build };
});
