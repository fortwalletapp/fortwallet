'use strict';
// The treasures (evm/src/FortHunt.sol): what the pages, the server and the tests have in common. The chests hidden in Fort City, and the reward of the day, are parcels of a treasure: a pass signed
// for one wallet opens one parcel, and the tokens go to that wallet. 0.5 % of a parcel goes to Fort Wallet: the contract counts it. The person who opens it pays the network fee.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWHunt = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const ERRORS = [
    'Reentered',
    'NotAllowed',
    'NoTreasure',
    'BadSizes',
    'BadDate',
    'BadToken',
    'BadPass',
    'TooLate',
    'Gone',
    'DayIsFull',
    'TooEarly',
    'Empty',
    'TransferFailed',
  ];
  const TREASURE =
    '(address owner,uint64 backFrom,address token,uint32 count,uint32 opened,address guide,uint64 day,uint128 perDay,uint128 today,uint128 left)';
  const SIZES = '(uint32 count,uint128 amount)[]';
  const ABI = [
    `function fill(address token,${SIZES} sizes,address guide,uint128 perDay,uint64 backFrom) returns (uint256)`,
    'function open(uint256 id,uint256 parcel,address wallet,uint256 until,bytes pass)',
    'function setGuide(uint256 id,address guide)',
    'function takeBack(uint256 id)',
    'function till() view returns (address)',
    'function treasures() view returns (uint256)',
    'function sizeOf(uint256 id,uint256 parcel) view returns (uint256)',
    `function treasure(uint256 id) view returns (${TREASURE} t,${SIZES} sizes)`,
    'function gone(uint256 id,uint256 word) view returns (uint256)',
    'event Filled(uint256 indexed treasure,address indexed owner,address indexed token,uint256 count,uint256 total)',
    'event Opened(uint256 indexed treasure,uint256 indexed parcel,address indexed wallet,uint256 amount,uint256 part)',
    'event TakenBack(uint256 indexed treasure,uint256 amount)',
    'event Guided(uint256 indexed treasure,address guide)',
    'function approve(address spender,uint256 amount) returns (bool)',
    'function allowance(address owner,address spender) view returns (uint256)',
    'function balanceOf(address) view returns (uint256)',
    'function transfer(address to,uint256 amount) returns (bool)',
    ...ERRORS.map((e) => `error ${e}()`),
  ];
  const PART = 50n;
  const COIN = '0x0000000000000000000000000000000000000000';
  const partOf = (raw) => (BigInt(raw) * PART) / 10_000n;
  /** what arrives in the wallet */ const netOf = (raw) => BigInt(raw) - partOf(raw);
  const TYPES = {
    Pass: [
      { name: 'treasure', type: 'uint256' },
      { name: 'parcel', type: 'uint256' },
      { name: 'wallet', type: 'address' },
      { name: 'until', type: 'uint256' },
    ],
  };
  const domain = (chainId, contract) => ({
    name: 'Fort Wallet treasure',
    version: '1',
    chainId: Number(chainId),
    verifyingContract: contract,
  });
  /** the pack that Fort City hides: how many chests, how many tokens in each */
  const PACK = [
    [10, 80_000],
    [10, 30_000],
    [10, 10_000],
    [10, 5_000],
  ];
  /** from this many tokens, a chest is kept for the people who already use their wallet, unless the owner says otherwise */ const BIG = 30_000;
  // What the chests and the badges look like goes by the same four names
  const RANKS = ['common', 'rare', 'epic', 'legend'];
  const NAMES = { common: 'Common', rare: 'Rare', epic: 'Epic', legend: 'Legendary' };
  /** the look of a chest, from what is in it: whole tokens */
  const lookOf = (n) => (n >= 60_000 ? 'legend' : n >= 20_000 ? 'epic' : n >= 8_000 ? 'rare' : 'common');
  // ---- activity ----
  const DAY_OPS = 3;
  const EACH = 10;
  const BONUS = 10;
  const LEVELS = [
    { k: 'common', at: 0 },
    { k: 'rare', at: 60 },
    { k: 'epic', at: 240 },
    { k: 'legend', at: 800 },
  ];
  /** the points of one day, from the number of operations that count */
  const pointsOf = (n) => Math.min(DAY_OPS, n) * EACH + (n >= DAY_OPS ? BONUS : 0);
  const levelOf = (points) => LEVELS.reduce((a, l, i) => (points >= l.at ? i : a), 0);
  /** how close the nearest chest is, in five steps: a rider is told this much, and the place itself only once they are near */
  const WARM = [18, 38, 64, 100];
  const heatOf = (d) => (d === null || d === undefined ? 0 : 5 - WARM.filter((x) => d > x).length); // 5: a few steps away, 1: far, 0: no chest at all
  const NO = {
    BadPass: 'This pass does not open this chest. Reload the page and try again.',
    TooLate: 'This pass is over: what was in it is hidden again.',
    Gone: 'This one was opened already.',
    DayIsFull: 'Everything that can leave today has left. It is kept for you: try again after midnight, UTC.',
    Empty: 'The team took back what was left: nothing can be opened any more.',
    TransferFailed: 'The token refuses the transfer. Nothing was taken.',
    NoTreasure: 'This treasure does not exist.',
    NotAllowed: 'Only the wallet that filled this treasure can do this.',
    TooEarly: 'It is too early to take back what is left.',
    BadToken: 'This token cannot be put in a treasure.',
    BadSizes: 'These numbers do not make a treasure.',
    BadDate: 'This date is too far away.',
  };
  return {
    ABI,
    PART,
    COIN,
    partOf,
    netOf,
    TYPES,
    domain,
    PACK,
    BIG,
    RANKS,
    NAMES,
    lookOf,
    DAY_OPS,
    EACH,
    BONUS,
    LEVELS,
    pointsOf,
    levelOf,
    WARM,
    heatOf,
    NO,
  };
});
