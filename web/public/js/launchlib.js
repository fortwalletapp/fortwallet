'use strict';
// Tokens launched with Fort Wallet (evm/src/FortLaunch.sol). What the pages, the server and the tests have in common: what the contract understands, the address that a token
// will have, how many tokens the first purchase brings (the same sum as Uniswap, to the last unit), and the words. Nothing here can move money.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWLaunch = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const ZERO = '0x0000000000000000000000000000000000000000';
  const SUPPLY = 10n ** 27n;
  const MOST_FIRST = 10n ** 26n;
  const FEE = 10_000n;
  const WHOLE = 10_000;
  const Q96 = 1n << 96n;
  const BOTTOM = 4310618292n;
  const DAY = 86_400;
  /** what all the tokens can be worth at the first second: the exact prices of the contract (_start). size: the place in this list */
  const STARTS = [
    2500031419217008302293562112940196n,
    1779478419032188924193855251423147n,
    1442432316961625490732652291379981n,
    1026697968360616260456004021582340n,
    723514490590902422466588638939286n,
    456753369703717676765742555242947n,
  ];
  const SIZE = 2;
  const START = STARTS[SIZE];
  const MOST_ASIDE = 2000;
  const MOST_PEOPLE = 6;
  const MOST_ASIDES = 5;
  const WAIT = 30 * DAY;
  const LATEST = 7 * DAY;
  const low = (a) => String(a || '').toLowerCase();
  const same = (a, b) => low(a) === low(b);
  const MARK = 'f027';
  const ERRORS = [
    'Reentered',
    'BadWords',
    'BadAddress',
    'BadDate',
    'BadSize',
    'BadRule',
    'BadShares',
    'NotPaid',
    'TooMuch',
    'NotAllowed',
    'Unknown',
    'Failed',
  ];
  const ABI = [
    'function launch((string name,string symbol,string uri,bytes32 salt,uint8 size,uint40 opens,uint32 calm,uint16 most,uint16 back,uint64 from,uint64 until,uint32 parts,(address to,uint16 part)[] people,(address to,uint16 part,uint64 from,uint64 until,uint32 parts)[] asides) w,uint256 price,address payTo) payable returns (address token,uint256 bought)',
    'function collect(address token)',
    'function take(address who,address[] tokens) returns (uint256 coins)',
    'function offer(address token,uint256 share,address to)',
    'function accept(address token,uint256 share)',
    'function giveUp(address token,uint256 share)',
    'function places(address token) view returns (address creator,address pool,uint8 size,uint16 back,uint40 last,uint128 pot,uint128 liquidity)',
    'function sharesOf(address token) view returns ((address to,uint16 part)[])',
    'function offered(address token,uint256 share) view returns (address)',
    'function treasury() view returns (address)',
    'function due(address who) view returns (uint256)',
    'function count() view returns (uint256)',
    'function tokenAt(uint256 i) view returns (address)',
    'function creatorShare() view returns (uint256)',
    'function factory() view returns (address)',
    'function wrapped() view returns (address)',
    'function locker() view returns (address)',
    'event Launched(address indexed token,address indexed creator,address pool,string name,string symbol,string uri,uint256 spent,uint256 bought,uint64 until)',
    'event Paid(address indexed token,address indexed to,uint256 amount)',
    'event Collected(address indexed token,uint256 coins,uint256 burned)',
    'event Taken(address indexed who,uint256 coins)',
    'event Rules(address indexed token,uint8 size,uint40 opens,uint40 calm,uint16 most,uint16 back)',
    'event Shared(address indexed token,(address to,uint16 part)[] people)',
    'event SetAside(address indexed token,uint256 indexed lock,uint256 locks,uint256 amount)',
    'event BoughtBack(address indexed token,uint256 coins,uint256 burned)',
    'event Offered(address indexed token,uint256 indexed share,address indexed to)',
    'event Passed(address indexed token,uint256 indexed share,address from,address indexed to)',
    'event GivenUp(address indexed token,uint256 indexed share,address indexed from,uint16 part)',
    ...ERRORS.map((e) => `error ${e}()`),
  ];
  /** what a token says of its first minutes */
  const TOKEN = [
    'function pool() view returns (address)',
    'function opens() view returns (uint40)',
    'function calm() view returns (uint40)',
    'function most() view returns (uint16)',
    'error NotOpenYet()',
    'error TooMuchForNow()',
  ];
  /** what the contract says when it refuses */
  const WRONG = {
    BadWords: 'The name or the symbol is too long.',
    BadAddress: 'This address cannot be used any more. Press the button again: another one is looked for.',
    BadDate: 'A date is not right: nothing was bought, or what is set aside would leave too soon. Look at your dates again.',
    BadSize: 'This starting value does not exist.',
    BadRule: 'The rule of the first minutes is not right. Choose another one.',
    BadShares: 'The shares do not make 100%.',
    NotPaid: 'The price could not be paid. Look at your balance.',
    TooMuch: 'This is more than what the contract allows: a tenth of the tokens for the first purchase, a fifth for what is set aside.',
    NotAllowed: 'Only the person who receives this share can do this.',
    Unknown: 'This token was not launched here.',
    Failed: 'The money could not be sent. Try again.',
  };
  /** the code of every token. The hash of these bytes, with its three words after them, decides its address with the salt */
  const CODE =
    '0x60a06040523461050057610f288038038061001981610504565b92833981016060828203126105005781516001600160401b0381116105005781610044918401610529565b60208301519092906001600160401b0381116105005782610066918301610529565b60408201519092906001600160401b038111610500576100869201610529565b6b033b2e3c9fd0803ce80000006003553360805282516001600160401b038111610325575f54600181811c911680156104f6575b602082101461030757601f8111610489575b506020601f821160011461042857819293945f9261041d575b50508160011b915f199060031b1c1916175f555b81516001600160401b03811161032557600154600181811c91168015610413575b602082101461030757601f81116103a5575b50602092601f821160011461034457928192935f92610339575b50508160011b915f199060031b1c1916176001555b80516001600160401b03811161032557600254600181811c9116801561031b575b602082101461030757601f8111610299575b50602091601f8211600114610239579181925f9261022e575b50508160011b915f199060031b1c1916176002555b335f5260046020526b033b2e3c9fd0803ce800000060405f20556040516b033b2e3c9fd0803ce800000081525f7fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef60203393a36040516109ad908161057b8239608051818181610114015261091d0152f35b015190505f806101a7565b601f1982169260025f52805f20915f5b85811061028157508360019510610269575b505050811b016002556101bc565b01515f1960f88460031b161c191690555f808061025b565b91926020600181928685015181550194019201610249565b8181111561018e5760025f52601f820160051c7f405787fa12a823e0f2b7631cc41b3ba8828b3321ca811111fa75cd3aa3bb5ace602084106102ff575b81601f9101920160051c03905f5b8281106102f257505061018e565b5f828201556001016102e4565b5f91506102d6565b634e487b7160e01b5f52602260045260245ffd5b90607f169061017c565b634e487b7160e01b5f52604160045260245ffd5b015190505f80610146565b601f1982169360015f52805f20915f5b86811061038d5750836001959610610375575b505050811b0160015561015b565b01515f1960f88460031b161c191690555f8080610367565b91926020600181928685015181550194019201610354565b8181111561012c5760015f52601f820160051c7fb10e2d527612073b26eecdfd717e6a320cf44b4afac2b0732d9fcbe2b7fa0cf66020841061040b575b81601f9101920160051c03905f5b8281106103fe57505061012c565b5f828201556001016103f0565b5f91506103e2565b90607f169061011a565b015190505f806100e5565b601f198216905f8052805f20915f5b81811061047157509583600195969710610459575b505050811b015f556100f9565b01515f1960f88460031b161c191690555f808061044c565b9192602060018192868b015181550194019201610437565b818111156100cc575f8052601f820160051c7f290decd9548b62a8d60345a988386fc84ba6bc95484008f6362f93160ef3e563602084106104ee575b81601f9101920160051c03905f5b8281106104e15750506100cc565b5f828201556001016104d3565b5f91506104c5565b90607f16906100ba565b5f80fd5b6040519190601f01601f191682016001600160401b0381118382101761032557604052565b81601f82011215610500578051906001600160401b03821161032557610558601f8301601f1916602001610504565b928284526020838301011161050057815f9260208093018386015e830101529056fe608060405260033611610010575f80fd5b5f3560e01c806306fdde03146106ba578063095ea7b31461064157806316f0115b1461061957806318160ddd146105fc57806323b872dd1461056a578063313ce5671461054f57806342966c68146104d0578063567865d7146104a957806358d7889c1461048957806370a082311461045157806395d89b411461037c578063a9059cbb1461034b578063c96dc2a214610324578063dd62ed3e146102d4578063e8a3d485146101b65763fa611f49146100c8575f80fd5b346101b25760803660031901126101b2576100e16107b6565b60243564ffffffffff811681036101b25760443564ffffffffff811681036101b25760643561ffff811681036101b257337f00000000000000000000000000000000000000000000000000000000000000006001600160a01b03161480159061019e575b61018f5760a09290921b64ffffffffff60a01b1660c89190911b64ffffffffff60c81b1660f09290921b6001600160f01b03191691909117176001600160a01b0390911617600655005b631eb49d6d60e11b5f5260045ffd5b506006546001600160a01b03161515610145565b5f80fd5b346101b2575f3660031901126101b2576040515f6002548060011c906001811680156102ca575b6020831081146102b65782855290811561029a5750600114610244575b50819003601f01601f191681019067ffffffffffffffff821181831017610230576040829052819061022c908261078c565b0390f35b634e487b7160e01b5f52604160045260245ffd5b60025f9081529091507f405787fa12a823e0f2b7631cc41b3ba8828b3321ca811111fa75cd3aa3bb5ace5b828210610284575060209150820101826101fa565b600181602092548385880101520191019061026f565b90506020925060ff191682840152151560051b820101826101fa565b634e487b7160e01b5f52602260045260245ffd5b91607f16916101dd565b346101b25760403660031901126101b2576102ed6107b6565b6102f56107cc565b6001600160a01b039182165f908152600560209081526040808320949093168252928352819020549051908152f35b346101b2575f3660031901126101b257602064ffffffffff60065460a01c16604051908152f35b346101b25760403660031901126101b2576103716103676107b6565b60243590336107e2565b602060405160018152f35b346101b2575f3660031901126101b2576040515f6001548060011c90600181168015610447575b6020831081146102b65782855290811561029a57506001146103f15750819003601f01601f191681019067ffffffffffffffff821181831017610230576040829052819061022c908261078c565b60015f9081529091507fb10e2d527612073b26eecdfd717e6a320cf44b4afac2b0732d9fcbe2b7fa0cf65b828210610431575060209150820101826101fa565b600181602092548385880101520191019061041c565b91607f16916103a3565b346101b25760203660031901126101b2576001600160a01b036104726107b6565b165f526004602052602060405f2054604051908152f35b346101b2575f3660031901126101b257602060065460f01c604051908152f35b346101b2575f3660031901126101b257602064ffffffffff60065460c81c16604051908152f35b346101b25760203660031901126101b257600435335f52600460205260405f20549080821061054057805f92338452600460205203604083205580600354036003556040519081527fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef60203392a3005b63d887771b60e01b5f5260045ffd5b346101b2575f3660031901126101b257602060405160128152f35b346101b25760603660031901126101b2576105836107b6565b61058b6107cc565b6001600160a01b0382165f81815260056020908152604080832033845290915290205490926044359291600181016105c9575b5061037193506107e2565b83811061054057610371945f52600560205260405f2060018060a01b0333165f526020528360405f2091039055846105be565b346101b2575f3660031901126101b2576020600354604051908152f35b346101b2575f3660031901126101b2576006546040516001600160a01b039091168152602090f35b346101b25760403660031901126101b25761065a6107b6565b335f8181526005602090815260408083206001600160a01b03909516808452948252918290206024359081905591519182527f8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b92591a3602060405160018152f35b346101b2575f3660031901126101b2576040515f5f548060011c90600181168015610782575b6020831081146102b65782855290811561029a575060011461072e5750819003601f01601f191681019067ffffffffffffffff821181831017610230576040829052819061022c908261078c565b5f8080529091507f290decd9548b62a8d60345a988386fc84ba6bc95484008f6362f93160ef3e5635b82821061076c575060209150820101826101fa565b6001816020925483858801015201910190610757565b91607f16916106e0565b602060409281835280519182918282860152018484015e5f828201840152601f01601f1916010190565b600435906001600160a01b03821682036101b257565b602435906001600160a01b03821682036101b257565b6001600160a01b0390911691908215801561096e575b610960576001600160a01b03165f81815260046020526040902054909190818110610540576006546001600160a01b03811684148061094d575b8061091a575b61088b575b50817fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef92602092855f52600484520360405f2055845f526004825260405f20818154019055604051908152a3565b64ffffffffff8160a01c16421061090b57845f52600460205260405f2054908382018092116108f75760f01c9069152d02c7e14af680000082029180830469152d02c7e14af680000014901517156108f757116108e8575f61083d565b6327a80da560e21b5f5260045ffd5b634e487b7160e01b5f52601160045260245ffd5b63e6dd1a3160e01b5f5260045ffd5b507f00000000000000000000000000000000000000000000000000000000000000006001600160a01b0316851415610838565b5064ffffffffff8160c81c164210610832565b6267a91f60e71b5f5260045ffd5b503083146107f856fea26469706673582212208ad18e188bf6df8e4154fe3e01b318fef48eeeb8b1a791f7691ffb8cae1bd2ca64736f6c63430008260033';

  /** how long, in words */
  const span = (s) => {
    const [n, u] = s % DAY === 0 ? [s / DAY, 'day'] : s % 3600 === 0 ? [s / 3600, 'hour'] : [Math.round(s / 60), 'minute'];
    return u === 'day'
      ? n === 1
        ? 'one day'
        : `${n} days`
      : u === 'hour'
        ? n === 1
          ? 'one hour'
          : `${n} hours`
        : n === 1
          ? 'one minute'
          : `${n} minutes`;
  };
  const pc = (n) => `${Number(Number(n).toFixed(2))}%`;
  /** what buyers read about each point of seen(): [the fact, what it means]. v: { first (%), until (a date in words), aside (%), days, calm (seconds), most, back (ten-thousandths), opens (a moment in words) } */
  const say = (key, v = {}) =>
    ({
      pool: ['Its liquidity stays for ever', 'Nobody can take it out: not its creator, not Fort Wallet.'],
      owner: ['Nobody owns it', 'No new tokens, no tax, no list of blocked people.'],
      nofirst: ['Its creator bought nothing before the others', 'They begin like everybody else.'],
      free: [`Its creator bought ${pc(v.first)} first, and can sell it when they want`, 'Look at what their wallet does.'],
      kept: [
        `Its creator bought ${pc(v.first)} first, locked until ${v.until}`,
        'A contract keeps these tokens. Nobody can take them out before.',
      ],
      noaside: ['Nothing is set aside', 'Every other token was for sale from the first second.'],
      aside: [`${pc(v.aside)} of the tokens are set aside`, `A contract keeps them for ${v.days} days or more.`],
      calm: [
        `One wallet buys ${pc((v.most || 0) / 100)} at most for ${span(v.calm || 60)}`,
        'Programs cannot take a large part in the first seconds. Selling is always free.',
      ],
      nocalm: ['No rule in its first minutes', 'Somebody can buy a large part at the opening.'],
      one: ['One price for everybody', 'Nobody buys before the others. Twenty wallets pay the same as one.'],
      whole: ['All the coins that buy go in its market', 'With as many tokens, for ever. Nobody can take them out.'],
      putnone: ['Its creator put nothing in', 'They have no token of it.'],
      putfree: ['Its creator put coins in, at the same price', 'They cannot take them back before the opening. Then they can sell.'],
      putkept: [`What its creator buys is locked until ${v.until}`, 'At the same price as the others. A contract keeps these tokens.'],
      half: ['Nothing is set aside', 'Half of the tokens are for those who come, the other half is in its market.'],
      opens: [`It opens on ${v.opens}`, 'Nobody can buy before: everybody starts together.'],
      back: [`${pc((v.back || 0) / 100)} of what its creators earn buys it back`, 'What is bought that way is destroyed.'],
    })[key];

  // ---- the address ----
  const hexOf = (b) => {
    let s = '';
    for (const x of b) s += (x < 16 ? '0' : '') + x.toString(16);
    return s;
  };
  const bytesOf = (h) => {
    const s = h.replace(/^0x/, '');
    const b = new Uint8Array(s.length / 2);
    for (let i = 0; i < b.length; i += 1) b[i] = parseInt(s.substr(i * 2, 2), 16);
    return b;
  };
  /** the code that makes this token, and its hash */
  const init = (ethers, w, code = CODE) =>
    ethers.keccak256(code + ethers.AbiCoder.defaultAbiCoder().encode(['string', 'string', 'string'], [w.name, w.symbol, w.uri]).slice(2));
  const addressOf = (ethers, shop, salt, w, code = CODE) =>
    ethers.getCreate2Address(ethers.getAddress(low(shop)), salt, init(ethers, w, code));
  /** tries numbers until the address of the token begins with 0xF027, for FORT. The first half of the number is the wallet that launches: nobody else can use it. On this device, a few
   *  seconds at most. look(n): how many were tried. -> { salt, address, tries } */
  async function search(ethers, { shop, who, words, code = CODE, look = () => {}, stop = () => false, seed = null, most = 4_000_000 }) {
    const b = new Uint8Array(85);
    b[0] = 0xff;
    b.set(bytesOf(low(shop)), 1);
    b.set(bytesOf(low(who)), 21);
    const s =
      seed ||
      (() => {
        const r = new Uint8Array(12);
        globalThis.crypto.getRandomValues(r);
        return r;
      })();
    b.set(s, 41);
    b.set(bytesOf(init(ethers, words, code)), 53);
    let n = 0;
    let t = Date.now();
    for (;;) {
      for (let i = 52; i >= 41; i -= 1) {
        b[i] = (b[i] + 1) & 255;
        if (b[i]) break;
      }
      n += 1;
      const h = ethers.keccak256(b);
      if (h.startsWith(MARK, 26)) {
        const a = ethers.getAddress(`0x${h.slice(26)}`);
        if (a[2] === 'F') return { salt: `0x${hexOf(b.subarray(21, 53))}`, address: a, tries: n };
      } // with a capital F, as explorers write it
      if (n % 256 === 0) {
        if (n >= most) throw new Error('No address was found. Try again.');
        if (Date.now() - t > 24) {
          look(n);
          await new Promise((r) => {
            setTimeout(r);
          });
          if (stop()) throw new Error('stopped');
          t = Date.now();
        }
      }
    }
  }

  // ---- the first purchase: the sum of Uniswap ----
  /** what is in the pool: o.size, and o.aside = the part that is set aside, in ten-thousandths */
  const inside = (o = {}) => {
    const start = STARTS[o.size === undefined ? SIZE : o.size];
    return { start, liquidity: (((SUPPLY * BigInt(WHOLE - (o.aside || 0))) / BigInt(WHOLE)) << 96n) / (start - BOTTOM) };
  };
  const after = (wei, { start, liquidity }) => {
    const v = BigInt(wei);
    const x = v > 0n ? (v * (1_000_000n - FEE)) / 1_000_000n : 0n;
    if (x === 0n) return start;
    const n = liquidity << 96n;
    const d = n + x * start;
    return (n * start + d - 1n) / d;
  };
  /** coins (wei) spent at the first second -> tokens (wei) received */
  function firstBuy(wei, o) {
    const m = inside(o);
    return (m.liquidity * (m.start - after(wei, m))) / Q96;
  }
  /** the most that can be spent in the launch: a tenth of the tokens, with a little room */
  const mostFirst = (o) => {
    let a = 0n;
    let b = 10n ** 20n;
    while (b - a > 10n ** 12n) {
      const m = (a + b) / 2n;
      if (firstBuy(m, o) <= (MOST_FIRST * 995n) / 1000n) a = m;
      else b = m;
    }
    return a;
  };
  /** what all the tokens are worth once people bought for so many coins (wei) */
  const capAfter = (wei, o) => priceOf(after(wei, inside(o))) * 1e9;
  /** the price of a token in coins from the number that the pool keeps (token: always the second of the two) */
  const priceOf = (sqrt) => {
    const s = Number(BigInt(sqrt)) / 2 ** 96;
    return s > 0 ? 1 / (s * s) : 0;
  };
  const startCap = (size = SIZE) => priceOf(STARTS[size]) * 1e9; // in coins, for all of them

  // ---- the choices ----
  const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
  const KINDS = {
    meme: 'Meme',
    animal: 'Animal',
    culture: 'Culture',
    art: 'Art',
    game: 'Game',
    ai: 'AI',
    tech: 'Technology',
    cause: 'Good cause',
    other: 'Something else',
  };
  /** what somebody chose, when they chose nothing: { size, opens (seconds, 0: at once), calm (seconds), most, back (ten-thousandths), keep: { from, until, parts } or null, people: [{ to, part }], asides: [{ to, part, from, until, parts }] } */
  const plain = () => ({ size: SIZE, opens: 0, calm: 0, most: 0, back: 0, keep: null, people: [], asides: [] });
  const sumOf = (l) => l.reduce((n, x) => n + Number(x.part || 0), 0);
  const asideOf = (o) => sumOf(o.asides || []);
  const isPart = (n, most = WHOLE) => Number.isInteger(n) && n > 0 && n <= most;
  /** what is wrong with the choices: { size, opens, calm, back, people, asides, keep }, empty when all is right. The contract says it again. now: in seconds */
  function wrongChoices(o, now = Date.now() / 1000) {
    const out = {};
    if (!STARTS[o.size]) out.size = 'Choose a starting value.';
    if (o.opens && !(o.opens > now)) out.opens = 'This moment is already past.';
    else if (o.opens > now + LATEST - 600) out.opens = 'It can open in 7 days at the latest.';
    if (o.calm && !(Number.isInteger(o.calm) && o.calm >= 60 && o.calm <= DAY)) out.calm = 'Between one minute and one day.';
    else if (o.calm && !(Number.isInteger(o.most) && o.most >= 10 && o.most <= 500))
      out.calm = 'Between 0.1% and 5% of the tokens for one wallet.';
    if (!(Number.isInteger(o.back) && o.back >= 0 && o.back <= WHOLE)) out.back = 'Choose a part between 0% and 100%.';
    const P = o.people || [];
    if (P.length > MOST_PEOPLE) out.people = 'Six people at most.';
    else if (P.some((x) => !ADDRESS.test(x.to || '') || same(x.to, ZERO)))
      out.people = 'Write the address of each person: 0x, then 40 characters.';
    else if (P.some((x) => !isPart(x.part))) out.people = 'Write the part of each person.';
    else if (P.length && sumOf(P) + (o.back || 0) !== WHOLE)
      out.people = `The parts make ${(sumOf(P) + (o.back || 0)) / 100}%. They must make 100%.`;
    const A = o.asides || [];
    if (A.length > MOST_ASIDES) out.asides = 'Five lines at most.';
    else if (A.some((x) => !ADDRESS.test(x.to || '') || same(x.to, ZERO)))
      out.asides = 'Write the address of who receives each part: 0x, then 40 characters.';
    else if (A.some((x) => !isPart(x.part))) out.asides = 'Write how much is set aside.';
    else if (sumOf(A) > MOST_ASIDE) out.asides = 'At most 20% of the tokens can be set aside.';
    else if (A.some((x) => !(x.from >= now + WAIT))) out.asides = 'What is set aside stays locked for 30 days at least.';
    else if (A.some((x) => !(x.until >= x.from) || x.until > now + 3650 * DAY))
      out.asides = 'Its last date comes before the first one, or is more than ten years away.';
    if (o.keep && !(o.keep.until > now && o.keep.from <= o.keep.until && o.keep.until < now + 3650 * DAY))
      out.keep = 'Choose a date to come, within ten years.';
    return out;
  }
  /** what the contract is given. w: { name, symbol, uri }, salt: the number that was found */
  const want = (w, o, salt) => ({
    name: w.name,
    symbol: w.symbol,
    uri: w.uri,
    salt,
    size: o.size,
    opens: o.opens || 0,
    calm: o.calm || 0,
    most: o.calm ? o.most : 0,
    back: o.back || 0,
    from: o.keep ? o.keep.from : 0,
    until: o.keep ? o.keep.until : 0,
    parts: o.keep ? o.keep.parts || 0 : 0,
    people: (o.people || []).map((x) => ({ to: x.to, part: x.part })),
    asides: (o.asides || []).map((x) => ({ to: x.to, part: x.part, from: x.from, until: x.until, parts: x.parts || 0 })),
  });
  /** what buyers look at, the best first: [{ key, level: 'ok' | 'info' | 'warn' }]. o: the choices, or what the network says of them. first: the part (%) that the creator bought, until: when it can leave (seconds, 0: at once) */
  function seen(o, { first = 0, until = 0, now = Date.now() / 1000 } = {}) {
    const days = until ? (until - now) / DAY : 0;
    if (o.fair) {
      const a = asideOf(o);
      return [
        { key: 'one', level: 'ok' },
        { key: 'whole', level: 'ok' },
        { key: 'owner', level: 'ok' },
        { key: !first ? 'putnone' : until ? 'putkept' : 'putfree', level: !first || until ? 'ok' : 'info' },
        { key: a ? 'aside' : 'half', level: a > 1000 ? 'info' : 'ok' },
        ...(o.back ? [{ key: 'back', level: 'ok' }] : []),
      ];
    }
    const l = [
      { key: 'pool', level: 'ok' },
      { key: 'owner', level: 'ok' },
    ];
    l.push({ key: !first ? 'nofirst' : !until || days <= 0 ? 'free' : 'kept', level: !first ? 'ok' : !until || days < 25 ? 'warn' : 'ok' });
    const a = asideOf(o);
    l.push({ key: a ? 'aside' : 'noaside', level: a > 1000 ? 'info' : 'ok' });
    l.push({ key: o.calm ? 'calm' : 'nocalm', level: o.calm ? 'ok' : 'info' });
    if (o.opens && o.opens > now) l.push({ key: 'opens', level: 'ok' });
    if (o.back) l.push({ key: 'back', level: 'ok' });
    return l;
  }

  // ---- the words ----
  const NAME = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,'’!?&#+\-_:()]*$/u;
  const SYMBOL = /^[\p{L}\p{N}]+$/u;
  const size = (s) => new TextEncoder().encode(s).length;
  const tidy = (s) =>
    String(s || '')
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .trim();
  /** what is wrong with what was typed: { name, symbol, words, site, x, telegram }, empty when all is right. The server says it again, and more */
  function wrong(w) {
    const out = {};
    const n = tidy(w.name);
    const s = tidy(w.symbol).replace(/^\$/, '');
    if (!n) out.name = 'Give your token a name.';
    else if (size(n) > 32) out.name = 'This name is too long.';
    else if (!NAME.test(n)) out.name = 'Use letters, digits and simple signs.';
    if (!s) out.symbol = 'Give it a symbol, for example MOON.';
    else if (size(s) > 12 || [...s].length > 10) out.symbol = 'A symbol has at most 10 letters.';
    else if (!SYMBOL.test(s)) out.symbol = 'A symbol has only letters and digits.';
    if (tidy(w.words).length > 280) out.words = 'At most 280 characters.';
    for (const k of LINKS)
      if (tidy(w[k]) && !link(k, w[k]))
        out[k] = {
          site: 'Write the address of a site, for example https://example.com',
          x: 'Write the link of an X account, or its @name.',
          telegram: 'Write the link of a public Telegram group, for example https://t.me/name',
          discord: 'Write an invitation, for example https://discord.gg/name',
          tiktok: 'Write the link of a TikTok account, or its @name.',
          youtube: 'Write the link of a YouTube channel, or its @name.',
        }[k];
    return out;
  }
  const LINKS = ['site', 'x', 'telegram', 'discord', 'tiktok', 'youtube'];
  /** a link as the page shows it, or null. The name of an account is enough */
  function link(kind, text) {
    let t = String(text || '').trim();
    if (!t || t.length > 160) return null;
    if (kind === 'x') {
      const m = /^(?:@|(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/)([A-Za-z0-9_]{1,15})\/?$/i.exec(t);
      return m ? `https://x.com/${m[1]}` : null;
    }
    if (kind === 'telegram') {
      const m = /^(?:@|(?:https?:\/\/)?(?:t|telegram)\.me\/)([A-Za-z][A-Za-z0-9_]{3,31})\/?$/i.exec(t);
      return m ? `https://t.me/${m[1]}` : null;
    }
    if (kind === 'discord') {
      const m = /^(?:https?:\/\/)?(?:www\.)?discord(?:\.gg|(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,32})\/?$/i.exec(t);
      return m ? `https://discord.gg/${m[1]}` : null;
    }
    if (kind === 'tiktok' || kind === 'youtube') {
      const m = (
        kind === 'tiktok'
          ? /^(?:@|(?:https?:\/\/)?(?:www\.)?tiktok\.com\/@)([A-Za-z0-9_.]{2,24})\/?$/i
          : /^(?:@|(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/@)([A-Za-z0-9_.-]{3,30})\/?$/i
      ).exec(t);
      return m ? `https://www.${kind}.com/@${m[1]}` : null;
    }
    if (!/^[a-z]+:/i.test(t)) t = `https://${t}`;
    let u;
    try {
      u = new URL(t);
    } catch {
      return null;
    }
    return u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      /\.[a-z]{2,}$/i.test(u.hostname) &&
      !/^\d+(\.\d+)+$/.test(u.hostname)
      ? u.href
      : null;
  }
  const REASONS = {
    copy: 'It passes for another project',
    stolen: 'It uses a picture or a name that belongs to somebody else',
    hate: 'Hate, violence or sexual content',
    fraud: 'It is a fraud',
    other: 'Something else',
  };
  // ---- numbers, as the lists write them ----
  const big = (n, sign = '$') => {
    if (!(n > 0)) return '—';
    if (n < 1000) return `${sign}${n < 10 ? n.toFixed(2) : Math.round(n)}`;
    const [k, u] = n >= 999.5e6 ? [1e9, 'B'] : n >= 999.5e3 ? [1e6, 'M'] : [1e3, 'K'];
    return `${sign}${(n / k)
      .toPrecision(3)
      .replace(/(\.\d*?)0+$/, '$1')
      .replace(/\.$/, '')}${u}`;
  };
  const pct = (n) =>
    n === null || n === undefined || !Number.isFinite(n)
      ? '—'
      : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n) >= 1000 ? big(Math.abs(n), '') : Math.abs(n).toFixed(Math.abs(n) >= 100 ? 0 : 1)}%`;
  const age = (t, now = Date.now()) => {
    const m = Math.max(0, (now - t) / 60_000);
    return m < 1
      ? `${Math.floor(m * 60)}s`
      : m < 60
        ? `${Math.floor(m)}m`
        : m < 1440
          ? `${Math.floor(m / 60)}h`
          : `${Math.floor(m / 1440)}d`;
  };
  const part = (raw) => {
    const v = Number((BigInt(raw) * 1_000_000n) / SUPPLY) / 1e4;
    return `${v >= 1 ? Number(v.toFixed(2)) : Number(v.toPrecision(2))}%`;
  };
  return {
    LINKS,
    big,
    pct,
    age,
    part,
    ABI,
    WRONG,
    CODE,
    ZERO,
    SUPPLY,
    MOST_FIRST,
    START,
    STARTS,
    SIZE,
    MOST_ASIDE,
    MOST_PEOPLE,
    MOST_ASIDES,
    WAIT,
    LATEST,
    WHOLE,
    KINDS,
    TOKEN,
    MARK,
    REASONS,
    low,
    same,
    init,
    addressOf,
    search,
    firstBuy,
    mostFirst,
    capAfter,
    priceOf,
    startCap,
    plain,
    wrongChoices,
    want,
    seen,
    asideOf,
    sumOf,
    span,
    say,
    tidy,
    wrong,
    link,
    size,
  };
});
