'use strict';
// The pocket of a token bot that trades with real money (evm/src/FortTrader.sol; on Solana solana/trader, whose bytes are in shared/solana-trader.js): its questions and its orders, and the limits that its
// owner signs. No network and no state here: the page, which makes the owner sign them, the server, which trades within them (lib/tradebots/real.js), and the tests share this file.
//   - The limits are in the coin of the network, because the contract knows no dollar. They are written a little above what the settings say in dollars: the price of the coin moves.
(function (root, make) {
  const v = make();
  if (typeof module === 'object' && module.exports) module.exports = v;
  else root.FWTradePocket = v;
})(typeof self === 'undefined' ? this : self, () => {
  const RULES = '(address bot,uint40 until,uint128 each,uint128 day,uint128 fee)';
  const STEP = '(uint8 kind,address pool,address out,uint24 fee,int24 spacing)';
  const ABI = [
    `function open(uint256 number,${RULES} rules,uint256 fuel) payable returns (address)`,
    'function addressOf(address owner,uint256 number) view returns (address)',
    'function made(address) view returns (bool)',
    'function model() view returns (address)',
    `function buy(${STEP}[] way,uint256 amount,uint256 least,uint256 fee,uint256 deadline) returns (uint256)`,
    `function sell(${STEP}[] way,address token,uint256 amount,uint256 least,uint256 fee,uint256 deadline) returns (uint256)`,
    `function rehearse(${STEP}[] way,${STEP}[] back,uint256 amount)`,
    `function change(${RULES} rules)`,
    'function stop(bool yes)',
    'function take(address token,uint256 amount,address to)',
    'function quit(address[] tokens)',
    'function look(address[] tokens) view returns (address owner_,address bot_,uint40 until_,bool stopped_,uint256[3] limits,uint256 spent_,uint256 coin,uint256[] held)',
    'function home(address) view returns (bytes32)',
    'function base() view returns (address)',
    'function manager() view returns (address)',
    'function till() view returns (address)',
    'event Opened(address indexed pocket,address indexed owner,uint256 number,uint256 fuel)',
    'event Changed(address indexed bot,uint40 until,uint128 each,uint128 day,uint128 fee)',
    'event Stopped(bool yes)',
    'event Bought(address indexed token,uint256 paid,uint256 got,uint256 fee)',
    'event Sold(address indexed token,uint256 amount,uint256 got,uint256 fee)',
    'event Taken(address indexed token,address indexed to,uint256 amount)',
    'event Kept(address indexed token)',
    ...[
      'NotAllowed()',
      'IsStopped()',
      'TooLate()',
      'BadAmount()',
      'BadWay()',
      'BadPerson()',
      'OverEach()',
      'OverDay()',
      'FeeTooHigh()',
      'OtherPool()',
      'TooLittle()',
      'TransferFailed()',
      'Rehearsed(uint256 got,uint256 back)',
      'NotMade()',
      'BadFuel()',
    ].map((e) => `error ${e}`),
  ];
  const DAY = 86_400;
  const E18 = 10n ** 18n;
  const SOL = 501;
  /** where real money works, in the order of the page */ const NETS = [SOL, 8453, 4663, 1];
  /** how far above the settings the limits are written; how long the program may work before its owner signs again; how many purchases a day when the settings do not say */ const ROOM = 1.3;
  const LIFE = 90;
  const MANY = 12;
  /** in dollars: what the network can cost for one trade at most, what the wallet of the program starts with, and the least that makes sense in a pocket. Ethereum is another world than the others */ const COST =
    {
      1: { fee: 12, fuel: 8, least: 150 },
      8453: { fee: 0.4, fuel: 0.6, least: 15 },
      4663: { fee: 0.4, fuel: 0.6, least: 15 },
      [SOL]: { fee: 0.35, fuel: 0.35, least: 15 },
    };
  /** what stays in a pocket of Solana, in lamports: the deposits of the accounts that a purchase opens, and what an address must hold to stay open. They come back when it closes */ const KEEP =
    3_000_000n;
  /** dollars -> the smallest units of the coin of this network, rounded to a billionth of it (which is one lamport) */ const wei = (
    usd,
    px,
    id
  ) => (px > 0 && usd > 0 ? BigInt(Math.round((usd / px) * 1e9)) * (Number(id) === SOL ? 1n : 1_000_000_000n) : 0n);
  const coin = (raw, id) => Number(BigInt(raw)) / (Number(id) === SOL ? 1e9 : 1e18);
  /** the limits that go with some settings (tradebotlib.js), on a network whose coin is worth px dollars. until: seconds */
  function rules(o, px, id, bot, now) {
    const day = o.day > 0 ? o.day : o.per * MANY;
    const c = COST[id];
    return {
      bot,
      until: Math.floor(now / 1000) + LIFE * DAY,
      each: wei(o.per * ROOM, px, id),
      day: wei(day * ROOM + c.fee * 2, px, id),
      fee: wei(c.fee, px, id),
    };
  }
  const list = (r) => [r.bot, r.until, r.each, r.day, r.fee];
  /** do the limits that are signed still let these settings work? the names of those that are too low */ const short = (
    o,
    signed,
    px,
    id
  ) => {
    const l = [];
    if (!(px > 0)) return l;
    if (coin(signed.each, id) * px < o.per * 1.02) l.push('each');
    if (coin(signed.day, id) * px < (o.day > 0 ? o.day : o.per) * 1.02) l.push('day');
    return l;
  };
  /** what the contract refused, in the words of the page */
  const SAY = {
    NotAllowed: 'This pocket does not know this wallet.',
    IsStopped: 'This pocket is stopped.',
    TooLate: 'The time of this bot is over: give it a new last day.',
    OverDay: 'The limit of the day is reached.',
    OverEach: 'This is more than one purchase can take.',
    TooLittle: 'The price moved too much.',
    OtherPool: 'This token can only be sold where it was bought.',
    TransferFailed: 'This token refuses to move.',
    BadAmount: 'There is nothing to take.',
    NotMade: 'This pocket exists already.',
    BadFuel: 'The network fees could not be set aside.',
  };
  return { ABI, RULES, STEP, NETS, COST, KEEP, SOL, LIFE, ROOM, E18, rules, list, short, wei, coin, SAY };
});
