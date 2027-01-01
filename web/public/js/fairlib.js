'use strict';
// A token that opens at one price, the same for everybody (evm/src/FortFair.sol). What the pages, the server and the tests have in common: what the contract understands, the limits that one can
// choose, and the sum that the contract does on the day: who buys, at what price, and what comes back. Nothing here can move money.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWFair = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const SUPPLY = 10n ** 27n;
  const LEVELS = 72;
  const FREE = 72;
  const MIN = 60;
  const HOUR = 3600;
  const DAY = 86_400;
  const SHORTEST = 10 * MIN;
  const LONGEST = 7 * DAY;
  const LATE = 7 * DAY;
  const WAIT = 30 * DAY;
  const STEP = [10n ** 18n, 1189207115002721066n, 1414213562373095048n, 1681792830507429086n];
  /** the most coins (wei) that all of it may make together, for the limit number k */ const level = (k) =>
    (STEP[k & 3] << BigInt(k >> 2)) / 100n;
  const WANT =
    '(string name,string symbol,string uri,bytes32 salt,uint40 from,uint40 until,uint8 least,uint16 back,uint64 keepFrom,uint64 keepUntil,uint32 keepParts,(address to,uint16 part)[] people,(address to,uint16 part,uint64 from,uint64 until,uint32 parts)[] asides)';
  const ERRORS = [
    'Reentered',
    'BadWords',
    'BadAddress',
    'BadDate',
    'BadLevel',
    'BadShares',
    'NotNow',
    'NotPaid',
    'TooMuch',
    'NotAllowed',
    'Unknown',
    'Failed',
  ];
  const ABI = [
    `function announce(${WANT} w,uint256 price,address payTo) payable returns (address token)`,
    'function put(address token,uint8 limit) payable',
    'function withdraw(address token,uint256 coins)',
    'function open(address token)',
    'function give(address token,address[] who)',
    'function clear(address token) view returns (uint256 coins,uint256 cut,uint256 cutIn)',
    'function mine(address token,address who) view returns (uint256 tokens,uint256 coins)',
    'function lastCall(address token) view returns (uint256)',
    'function levels(address token) view returns (uint256[73])',
    'function level(uint256 k) view returns (uint256)',
    'function places(address token) view returns (address creator,uint40 from,uint40 until,uint8 least,uint8 state,address pool,uint16 back,uint40 last,uint8 cut,uint128 sold,uint128 sum,uint128 used,uint128 cutIn,uint128 pot,uint128 liquidity)',
    'function stakes(address token,address who) view returns (uint128 coins,uint8 level,bool done)',
    'function keeps(address token) view returns (uint64 from,uint64 until,uint32 parts)',
    'function collect(address token)',
    'function take(address who,address[] tokens) returns (uint256)',
    'function due(address who) view returns (uint256)',
    'function sharesOf(address token) view returns ((address to,uint16 part)[])',
    'function treasury() view returns (address)',
    'function count() view returns (uint256)',
    'function tokenAt(uint256 i) view returns (address)',
    'function offered(address token,uint256 share) view returns (address)',
    'function offer(address token,uint256 share,address to)',
    'function accept(address token,uint256 share)',
    'function giveUp(address token,uint256 share)',
    'event Announced(address indexed token,address indexed creator,address pool,string name,string symbol,string uri,uint40 from,uint40 until,uint8 least,uint16 back)',
    'event Shared(address indexed token,(address to,uint16 part)[] people)',
    'event SetAside(address indexed token,uint256 indexed lock,uint256 locks,uint256 amount)',
    'event Kept(address indexed token,uint64 from,uint64 until,uint32 parts)',
    'event Put(address indexed token,address indexed who,uint256 coins,uint8 level,uint256 theirs,uint256 sum)',
    'event Left(address indexed token,address indexed who,uint256 coins,uint256 theirs,uint256 sum)',
    'event Opened(address indexed token,uint256 coins,uint256 sold,uint8 cut,uint256 cutIn)',
    'event NotOpened(address indexed token,uint256 coins)',
    'event Given(address indexed token,address indexed who,uint256 tokens,uint256 coins)',
    'event Paid(address indexed token,address indexed to,uint256 amount)',
    'event Collected(address indexed token,uint256 coins,uint256 burned)',
    'event BoughtBack(address indexed token,uint256 coins,uint256 burned)',
    'event Taken(address indexed who,uint256 coins)',
    'event Passed(address indexed token,uint256 indexed share,address from,address indexed to)',
    'event GivenUp(address indexed token,uint256 indexed share,address indexed from,uint16 part)',
    ...ERRORS.map((e) => `error ${e}()`),
  ];
  const TOKEN = ['function pool() view returns (address)', 'function opened() view returns (uint40)', 'error NotOpenYet()'];
  /** what makes the token: its address is counted from it before it exists (launchlib.js search). The same as evm/out, checked by test/fair.test.js */ const CODE =
    '0x60a06040523461050757610e4a803803806100198161050b565b92833981016060828203126105075781516001600160401b0381116105075781610044918401610530565b60208301519092906001600160401b0381116105075782610066918301610530565b60408201519092906001600160401b038111610507576100869201610530565b6b033b2e3c9fd0803ce80000006003553360805282516001600160401b03811161032c575f54600181811c911680156104fd575b602082101461030e57601f8111610490575b506020601f821160011461042f57819293945f92610424575b50508160011b915f199060031b1c1916175f555b81516001600160401b03811161032c57600154600181811c9116801561041a575b602082101461030e57601f81116103ac575b50602092601f821160011461034b57928192935f92610340575b50508160011b915f199060031b1c1916176001555b80516001600160401b03811161032c57600254600181811c91168015610322575b602082101461030e57601f81116102a0575b50602091601f8211600114610240579181925f92610235575b50508160011b915f199060031b1c1916176002555b335f5260046020526b033b2e3c9fd0803ce800000060405f20556040516b033b2e3c9fd0803ce800000081525f7fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef60203393a36040516108c8908161058282396080518181816102400152818161081401526108520152f35b015190505f806101a7565b601f1982169260025f52805f20915f5b85811061028857508360019510610270575b505050811b016002556101bc565b01515f1960f88460031b161c191690555f8080610262565b91926020600181928685015181550194019201610250565b8181111561018e5760025f52601f820160051c7f405787fa12a823e0f2b7631cc41b3ba8828b3321ca811111fa75cd3aa3bb5ace60208410610306575b81601f9101920160051c03905f5b8281106102f957505061018e565b5f828201556001016102eb565b5f91506102dd565b634e487b7160e01b5f52602260045260245ffd5b90607f169061017c565b634e487b7160e01b5f52604160045260245ffd5b015190505f80610146565b601f1982169360015f52805f20915f5b868110610394575083600195961061037c575b505050811b0160015561015b565b01515f1960f88460031b161c191690555f808061036e565b9192602060018192868501518155019401920161035b565b8181111561012c5760015f52601f820160051c7fb10e2d527612073b26eecdfd717e6a320cf44b4afac2b0732d9fcbe2b7fa0cf660208410610412575b81601f9101920160051c03905f5b82811061040557505061012c565b5f828201556001016103f7565b5f91506103e9565b90607f169061011a565b015190505f806100e5565b601f198216905f8052805f20915f5b81811061047857509583600195969710610460575b505050811b015f556100f9565b01515f1960f88460031b161c191690555f8080610453565b9192602060018192868b01518155019401920161043e565b818111156100cc575f8052601f820160051c7f290decd9548b62a8d60345a988386fc84ba6bc95484008f6362f93160ef3e563602084106104f5575b81601f9101920160051c03905f5b8281106104e85750506100cc565b5f828201556001016104da565b5f91506104cc565b90607f16906100ba565b5f80fd5b6040519190601f01601f191682016001600160401b0381118382101761032c57604052565b81601f82011215610507578051906001600160401b03821161032c5761055f601f8301601f191660200161050b565b928284526020838301011161050757815f9260208093018386015e830101529056fe608060405260033611610010575f80fd5b5f3560e01c806306fdde0314610634578063095ea7b3146105bb57806316f0115b1461059357806318160ddd1461057657806323b872dd146104e4578063313ce567146104c957806342966c681461044a5780635f88eade1461042357806370a08231146103eb57806395d89b41146102fa578063a9059cbb146102c9578063b95460f814610224578063dd62ed3e146101d45763e8a3d485146100b2575f80fd5b346101d0575f3660031901126101d0576040515f6002548060011c906001811680156101c6575b6020831081146101b2578285529081156101965750600114610140575b50819003601f01601f191681019067ffffffffffffffff82118183101761012c57604082905281906101289082610706565b0390f35b634e487b7160e01b5f52604160045260245ffd5b60025f9081529091507f405787fa12a823e0f2b7631cc41b3ba8828b3321ca811111fa75cd3aa3bb5ace5b8282106101805750602091508201015f6100f6565b600181602092548385880101520191019061016b565b90506020925060ff191682840152151560051b8201015f6100f6565b634e487b7160e01b5f52602260045260245ffd5b91607f16916100d9565b5f80fd5b346101d05760403660031901126101d0576101ed610730565b6101f5610746565b6001600160a01b039182165f908152600560209081526040808320949093168252928352819020549051908152f35b346101d05760203660031901126101d05761023d610730565b337f00000000000000000000000000000000000000000000000000000000000000006001600160a01b0316148015906102b4575b6102a557600680546001600160c81b0319164260a01b64ffffffffff60a01b16176001600160a01b03909216919091179055005b631eb49d6d60e11b5f5260045ffd5b5064ffffffffff60065460a01c161515610271565b346101d05760403660031901126101d0576102ef6102e5610730565b602435903361075c565b602060405160018152f35b346101d0575f3660031901126101d0576040515f6001548060011c906001811680156103e1575b6020831081146101b2578285529081156103c5575060011461036f5750819003601f01601f191681019067ffffffffffffffff82118183101761012c57604082905281906101289082610706565b60015f9081529091507fb10e2d527612073b26eecdfd717e6a320cf44b4afac2b0732d9fcbe2b7fa0cf65b8282106103af575060209150820101826100f6565b600181602092548385880101520191019061039a565b90506020925060ff191682840152151560051b820101826100f6565b91607f1691610321565b346101d05760203660031901126101d0576001600160a01b0361040c610730565b165f526004602052602060405f2054604051908152f35b346101d0575f3660031901126101d057602064ffffffffff60065460a01c16604051908152f35b346101d05760203660031901126101d057600435335f52600460205260405f2054908082106104ba57805f92338452600460205203604083205580600354036003556040519081527fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef60203392a3005b63d887771b60e01b5f5260045ffd5b346101d0575f3660031901126101d057602060405160128152f35b346101d05760603660031901126101d0576104fd610730565b610505610746565b6001600160a01b0382165f8181526005602090815260408083203384529091529020549092604435929160018101610543575b506102ef935061075c565b8381106104ba576102ef945f52600560205260405f2060018060a01b0333165f526020528360405f209103905584610538565b346101d0575f3660031901126101d0576020600354604051908152f35b346101d0575f3660031901126101d0576006546040516001600160a01b039091168152602090f35b346101d05760403660031901126101d0576105d4610730565b335f8181526005602090815260408083206001600160a01b03909516808452948252918290206024359081905591519182527f8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b92591a3602060405160018152f35b346101d0575f3660031901126101d0576040515f5f548060011c906001811680156106fc575b6020831081146101b2578285529081156103c557506001146106a85750819003601f01601f191681019067ffffffffffffffff82118183101761012c57604082905281906101289082610706565b5f8080529091507f290decd9548b62a8d60345a988386fc84ba6bc95484008f6362f93160ef3e5635b8282106106e6575060209150820101826100f6565b60018160209254838588010152019101906106d1565b91607f169161065a565b602060409281835280519182918282860152018484015e5f828201840152601f01601f1916010190565b600435906001600160a01b03821682036101d057565b602435906001600160a01b03821682036101d057565b6001600160a01b03909116919082158015610889575b61087b5764ffffffffff60065460a01c161580610844575b80610811575b610802576001600160a01b03165f818152600460205260409020549091908181106104ba57817fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef92602092855f52600484520360405f2055845f526004825260405f20818154019055604051908152a3565b63e6dd1a3160e01b5f5260045ffd5b507f00000000000000000000000000000000000000000000000000000000000000006001600160a01b0316831415610790565b506001600160a01b038181167f0000000000000000000000000000000000000000000000000000000000000000909116141561078a565b6267a91f60e71b5f5260045ffd5b5030831461077256fea26469706673582212204cf52dc309b870f938abad4b103be3dd5e0de02a70f9356072cd7d2015ad658864736f6c63430008260033';

  /** what would buy if it opened now: the most that can be in while each one accepts what they make together. at: the coins (wei) of each limit, the last one without any. -> { coins, cut, part }: all those above `cut` buy, `part` of those of this level */
  function clear(at) {
    let coins = at[FREE] || 0n;
    for (let k = LEVELS - 1; k >= 0; k -= 1) {
      const most = level(k);
      const here = at[k] || 0n;
      if (coins >= most) return { coins, cut: k, part: 0n };
      if (coins + here > most) return { coins: most, cut: k, part: most - coins };
      coins += here;
    }
    return { coins, cut: 0, part: at[0] || 0n };
  }
  /** what one wallet receives: its tokens, and the coins that come back. s: { coins, level }, c: what clear() said, here: the coins of the level where it was cut */
  function mine(s, c, here, sold) {
    let inside = s.coins;
    let back = 0n;
    if (s.level === c.cut) {
      if (!here) return { tokens: 0n, back: 0n };
      back = (inside * (here - c.part)) / here;
      inside = (inside * c.part) / here;
    } else if (s.level < c.cut) {
      back = inside;
      inside = 0n;
    }
    return { tokens: c.coins ? (sold * inside) / c.coins : 0n, back };
  }
  /** the tokens for those who put coins in: half of what is not set aside (ten-thousandths). The other half goes in the market with their coins */ const soldOf =
    (aside = 0) => ((SUPPLY / 10_000n) * BigInt(10_000 - aside)) / 2n;
  /** what all the tokens are worth when it opens with so many coins (wei, as a number of coins) */ const capOf = (wei, aside = 0) =>
    ((Number(wei) / 1e18) * 2) / (1 - aside / 10_000);
  /** the highest limit that keeps the whole under this value, in coins. -1: none is that low */ const limitFor = (cap, aside = 0) => {
    let r = -1;
    for (let k = 0; k < LEVELS; k += 1) if (capOf(level(k), aside) <= cap) r = k;
    return r;
  };
  /** from this moment, coins can only come */ const lastCall = (from, until) =>
    until - Math.min(HOUR, Math.max(2 * MIN, Math.floor((until - from) / 10)));
  /** the choices of a creator as the contract wants them. w: { name, symbol, uri }, salt: the number that was found */
  const want = (w, o, salt) => ({
    name: w.name,
    symbol: w.symbol,
    uri: w.uri,
    salt,
    from: o.fair.from || 0,
    until: o.fair.until,
    least: o.fair.least,
    back: o.back || 0,
    keepFrom: o.keep ? o.keep.from : 0,
    keepUntil: o.keep ? o.keep.until : 0,
    keepParts: o.keep ? o.keep.parts || 0 : 0,
    people: (o.people || []).map((x) => ({ to: x.to, part: x.part })),
    asides: (o.asides || []).map((x) => ({ to: x.to, part: x.part, from: x.from, until: x.until, parts: x.parts || 0 })),
  });
  /** what is wrong with the dates and the least: { begin, long, least, asides, keep }, empty when all is right. What the two ways have in common is in launchlib.js. now: in seconds */
  function wrongChoices(o, now = Date.now() / 1000) {
    const out = {};
    const f = o.fair;
    const from = f.from || now;
    if (f.from && !(f.from > now)) out.begin = 'This moment is already past.';
    else if (from > now + LONGEST - 600) out.begin = 'It can begin in 7 days at the latest.';
    if (!(f.until - from >= SHORTEST - 1 && f.until - from <= LONGEST + 1)) out.long = 'Between 10 minutes and 7 days.';
    if (!(Number.isInteger(f.least) && f.least >= 0 && f.least < LEVELS)) out.least = 'Choose the least for it to open.';
    if ((o.asides || []).some((x) => x.from < f.until + WAIT))
      out.asides = 'What is set aside stays locked for 30 days at least after the opening.';
    if (o.keep && o.keep.until < f.until + LATE) out.keep = 'What you buy is locked for one week at least after the opening.';
    return out;
  }
  const WRONG = {
    BadWords: 'The name or the symbol is too long.',
    BadAddress: 'This address cannot be used any more. Press the button again: another one is looked for.',
    BadDate: 'A date is not right. Look at your dates again.',
    BadLevel: 'This limit does not exist.',
    BadShares: 'The shares do not make 100%. Look at them again.',
    NotNow: 'It is too early, or too late, for this.',
    NotPaid: 'The amount is missing.',
    TooMuch: 'This is more than what you have there.',
    NotAllowed: 'This wallet cannot do this.',
    Unknown: 'This token was not opened here.',
    Failed: 'The network refused the payment.',
    Reentered: 'The network refused it. Try again.',
  };
  return {
    want,
    wrongChoices,
    CODE,
    SUPPLY,
    LEVELS,
    FREE,
    SHORTEST,
    LONGEST,
    LATE,
    WAIT,
    ABI,
    ERRORS,
    TOKEN,
    WRONG,
    level,
    clear,
    mine,
    soldOf,
    capOf,
    limitFor,
    lastCall,
  };
});
