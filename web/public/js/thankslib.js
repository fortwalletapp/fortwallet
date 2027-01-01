'use strict';
// The community sale (evm/src/FortThanks.sol): what the pages, the server and the tests have in common. Tokens at one fixed price, written in the contract when the sale opens, for the people who
// have an account here: each up to the same maximum. A pass says "this wallet belongs to this person": the contract counts what each person has, whatever the wallet.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWThanks = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const ERRORS = [
    'Reentered',
    'NotAllowed',
    'NoSale',
    'BadNumbers',
    'BadToken',
    'BadPass',
    'TooLate',
    'OverMaximum',
    'Empty',
    'NotEnough',
    'TransferFailed',
  ];
  const SALE = '(address owner,address token,address guide,uint32 people,uint128 price,uint128 each,uint128 left,uint128 sold)';
  const ABI = [
    'function open(address token,uint128 amount,uint128 price,uint128 each,address guide) returns (uint256)',
    'function buy(uint256 id,bytes32 person,uint256 amount,uint256 until,bytes pass) payable',
    'function setGuide(uint256 id,address guide)',
    'function takeBack(uint256 id)',
    'function costOf(uint256 id,uint256 amount) view returns (uint256)',
    `function sale(uint256 id) view returns (${SALE})`,
    'function bought(uint256 id,bytes32 person) view returns (uint256)',
    'function sales() view returns (uint256)',
    'function till() view returns (address)',
    'event Opened(uint256 indexed sale,address indexed owner,address indexed token,uint256 amount,uint256 price,uint256 each)',
    'event Bought(uint256 indexed sale,bytes32 indexed person,address indexed wallet,uint256 amount,uint256 cost,uint256 part)',
    'event TakenBack(uint256 indexed sale,uint256 amount)',
    'event Guided(uint256 indexed sale,address guide)',
    'function approve(address spender,uint256 amount) returns (bool)',
    'function allowance(address owner,address spender) view returns (uint256)',
    'function balanceOf(address) view returns (uint256)',
    'function totalSupply() view returns (uint256)',
    'function transfer(address to,uint256 amount) returns (bool)',
    ...ERRORS.map((e) => `error ${e}()`),
  ];
  const ONE = 10n ** 18n;
  const PART = 50n;
  const TYPES = {
    Pass: [
      { name: 'sale', type: 'uint256' },
      { name: 'person', type: 'bytes32' },
      { name: 'wallet', type: 'address' },
      { name: 'until', type: 'uint256' },
    ],
  };
  const domain = (chainId, contract) => ({
    name: 'Fort Wallet sale for its users',
    version: '1',
    chainId: Number(chainId),
    verifyingContract: contract,
  });
  /** what so many tokens cost, in the smallest units of the coin: the same sum as the contract, rounded up */
  const costOf = (raw, price) => {
    const x = BigInt(raw) * BigInt(price);
    return x === 0n ? 0n : (x - 1n) / ONE + 1n;
  };
  const partOf = (cost) => (BigInt(cost) * PART) / 10_000n;
  /** the price that the contract keeps (for 10^18 units of the token), from what all the tokens together would be worth. supply: whole tokens */
  const priceFor = (cap, supply, coinUsd, decimals) => {
    const usd = cap / supply;
    if (!(usd > 0) || !(coinUsd > 0)) return 0n;
    const wei = usd / coinUsd;
    const e = Math.floor(Math.log10(wei));
    const m = BigInt(Math.round(wei * 10 ** (11 - e)));
    const up = 18 + 18 - Number(decimals) + e - 11;
    return up >= 0 ? m * 10n ** BigInt(up) : m / 10n ** BigInt(-up);
  };
  /** and back: what all the tokens together are worth at this price, in dollars */
  const capOf = (price, supply, coinUsd, decimals) => (Number(BigInt(price)) / 10 ** (36 - Number(decimals))) * coinUsd * supply;
  const PACK = { amount: 6_000_000, each: 50_000, cap: 6_000 }; // what the owner's page proposes
  const NO = {
    BadPass: 'This purchase was prepared for another wallet. Reload the page and try again.',
    TooLate: 'It took too long. Press the button again.',
    OverMaximum: 'You would have more than the maximum for one person.',
    Empty: 'There is not enough left for this amount.',
    NotEnough: 'The amount sent does not pay for it. Reload the page and try again.',
    TransferFailed: 'The transfer was refused. Nothing was paid.',
    NoSale: 'This sale does not exist.',
    NotAllowed: 'Only the wallet that opened this sale can do this.',
    BadNumbers: 'These numbers do not make a sale.',
    BadToken: 'This token cannot be sold here.',
  };
  return { ABI, TYPES, domain, PART, costOf, partOf, priceFor, capOf, PACK, NO };
});
