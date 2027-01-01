'use strict';
// Pockets to claim from (evm/src/FortClaim.sol, and the second part of solana/pocket/src/lib.rs): what the pages, the server and the tests have in common. Someone puts
// coins or tokens in a contract of its own, for whoever comes first: each wallet takes up to a maximum, the same for everyone, and pays the network itself. 0.25 % of what
// it takes goes to Fort Wallet. A pocket can ask for its link: the link then carries a key, made from the wallet of the person who opened it, that the server never sees.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWClaim = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const RULES = '(address token,uint128 most,uint64 from,uint64 backFrom,address key,address hold,uint256 atLeast)';
  const ERRORS = [
    'Reentered',
    'NotAllowed',
    'NotAlone',
    'NeedsLink',
    'NeedsToHold',
    'BadDate',
    'BadAmount',
    'OverMaximum',
    'Empty',
    'TooSoon',
    'TooEarly',
    'WrongMoney',
    'TransferFailed',
    'BadToken',
    'NotPaid',
  ];
  const ABI = [
    `function open(${RULES} rules,bytes32 salt,uint256 amount,(address token,uint256 amount,address to) price) payable returns (address)`,
    'function made(address) view returns (bool)',
    'function till() view returns (address)',
    `event Opened(address indexed pocket,address indexed owner,address indexed token,uint256 amount,${RULES} rules)`,
    'event Paid(address indexed pocket,address indexed token,address indexed to,uint256 amount)',
    'function claim(uint256 amount)',
    'function claimWith(uint256 amount,bytes pass)',
    'function takeBack(uint256 amount)',
    'function held() view returns (uint256)',
    'function state(address wallet) view returns (uint256 here,uint256 given,uint256 people,uint256 taken,uint256 holds)',
    'event Claimed(address indexed wallet,uint256 amount,uint256 part)',
    'event TakenBack(uint256 amount)',
    'function transfer(address to,uint256 amount) returns (bool)',
    'function approve(address spender,uint256 amount) returns (bool)',
    'function allowance(address owner,address spender) view returns (uint256)',
    'function balanceOf(address) view returns (uint256)',
    'function symbol() view returns (string)',
    'function decimals() view returns (uint8)',
    ...ERRORS.map((e) => `error ${e}()`),
  ];
  const COIN = '0x0000000000000000000000000000000000000000';
  const PART = 25n;
  const TYPES = { Pass: [{ name: 'wallet', type: 'address' }] };
  const domain = (chainId, pocket) => ({ name: 'Fort Wallet claim', version: '1', chainId: Number(chainId), verifyingContract: pocket });
  /** our part of what a wallet takes */
  const partOf = (raw) => (BigInt(raw) * PART) / 10_000n;
  const min = (a, b) => (a < b ? a : b);
  /** what a wallet can take now */
  const free = (p, taken) => {
    const left = BigInt(p.most) - BigInt(taken || 0);
    const here = BigInt(p.held || 0);
    return left > 0n && here > 0n ? min(left, here) : 0n;
  };
  /** 'closed' (its owner took everything back), 'soon' (it has not started), 'empty', 'open'. now: seconds */
  const stage = (p, now) => (p.closed ? 'closed' : Number(p.from) > now ? 'soon' : BigInt(p.held || 0) <= 0n ? 'empty' : 'open');
  /** how many wallets can take their maximum with this money */
  const places = (amount, most) => (BigInt(most) > 0n ? Number(BigInt(amount) / BigInt(most)) : 0);
  // The key of a link is made from the key of the wallet that opens the pocket and from the number of that pocket: nobody has to keep it, the same wallet finds it again. It cannot be
  // turned back into the key of the wallet. In a link it is written after the #: a browser never sends that part to a site
  const linkKey = (ethers, secret, salt) =>
    ethers.keccak256(
      ethers.concat([ethers.toUtf8Bytes('Fort Wallet claim link 1'), secret, ethers.zeroPadValue(ethers.toBeHex(BigInt(salt)), 32)])
    );
  const b64 = (hex) => {
    const b = hex
      .replace(/^0x/, '')
      .match(/../g)
      .map((x) => String.fromCharCode(parseInt(x, 16)))
      .join('');
    return (typeof btoa === 'function' ? btoa(b) : Buffer.from(b, 'binary').toString('base64'))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  };
  /** the 32 bytes of a link, as 0x..., or null */
  const unb64 = (text) => {
    const t = String(text || '');
    if (!/^[A-Za-z0-9_-]{43}$/.test(t)) return null;
    try {
      const s = t.replace(/-/g, '+').replace(/_/g, '/');
      const b = typeof atob === 'function' ? atob(`${s}=`) : Buffer.from(s, 'base64').toString('binary');
      if (b.length !== 32) return null;
      return `0x${[...b].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')}`;
    } catch {
      return null;
    }
  };
  const NO = {
    NotAlone: 'This pocket answers ordinary wallets only, not a contract.',
    NeedsLink: 'This pocket opens with its link only. Ask for the whole link, with what follows the #.',
    NeedsToHold: 'This wallet does not hold enough of the token that this pocket asks for.',
    OverMaximum: 'This wallet has already taken its maximum.',
    Empty: 'Nothing is left: others came first.',
    TooLittle: 'Nothing is left: others came first.',
    TooSoon: 'This pocket has not started yet.',
    TransferFailed: 'This token refuses the transfer. Nothing was taken.',
    BadAccount: 'This pocket is closed.',
    TooEarly: 'It is too early to take back what is left.',
    NotAllowed: 'Only the person who opened this pocket can do this.',
  };
  return { ABI, RULES, COIN, PART, TYPES, domain, partOf, free, stage, places, linkKey, b64, unb64, NO };
});
