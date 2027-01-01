'use strict';
// The pockets of the agents (evm/src/FortAgent.sol): what the pages, the server and the tests have in common. An agent is a program that pays in somebody's name: Claude, ChatGPT, Grok, a script...
// It never receives the key of a wallet. It has a key of its own, which opens one small contract and nothing else, within the limits that its owner wrote there.
//   - That key is made in the browser of the owner, from the key of their wallet and the address of the pocket (keyOf): nothing has to be kept, it can be made again.
//   - To let an agent use it, the browser shuts it with a secret drawn for this connection (shut). The secret goes to the agent, the shut key goes to our server: neither of the two can pay
//     alone. When the agent asks for a payment, its secret comes with the question, the key is opened for the time of one signature, then forgotten.
//   - Whoever had both (somebody who took over our server and waited for the agent to come) could pay what the agent can pay, and nothing more: that is why the limits are in the contract.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWAgent = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const S = globalThis.crypto && globalThis.crypto.subtle;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const COIN = '0x0000000000000000000000000000000000000000';
  const low = (a) => String(a || '').toLowerCase();
  const LIMIT = '(address token,uint128 each,uint128 day,uint128 fee)';
  const RULES = `(address agent,uint40 until,bool listed,${LIMIT}[] limits,address[] add,address[] remove)`;
  const ORDER = '(address token,address to,uint128 amount,uint128 fee,uint40 from,uint40 every,uint40 until,uint16 times)';
  const ERRORS = [
    'NotAllowed',
    'IsStopped',
    'TooLate',
    'TooEarly',
    'WasUsed',
    'BadSignature',
    'BadAmount',
    'BadPerson',
    'BadOrder',
    'TooMany',
    'OverEach',
    'OverDay',
    'FeeTooHigh',
    'NotListed',
    'TransferFailed',
    'NotMade',
  ];
  const ABI = [
    `function open(uint256 number,${RULES} rules,${ORDER}[] orders) payable returns (address)`,
    'function addressOf(address owner,uint256 number) view returns (address)',
    'function made(address) view returns (bool)',
    'event Opened(address indexed pocket,address indexed owner,uint256 number)',
    'function pay(address token,address to,uint256 amount,uint256 fee,address feeTo,bytes32 ref,uint256 deadline,bytes signature)',
    'function run(uint256 id,uint256 fee,address feeTo,bytes32 ref,uint256 deadline,bytes signature)',
    `function change(${RULES} rules)`,
    'function stop(bool yes)',
    `function order(${ORDER}[] more)`,
    'function cancel(uint256[] ids)',
    'function take(address token,uint256 amount,address to)',
    'function look(address[] tokens) view returns (address owner_,address agent_,uint40 until_,bool listed_,bool stopped_,uint256 orders_,uint256[5][] sums)',
    `function ordersFrom(uint256 from,uint256 most) view returns ((${ORDER} order,uint16 done,uint40 last)[])`,
    'function list(address) view returns (bool)',
    'function used(bytes32) view returns (bool)',
    'event Paid(bytes32 indexed ref,address indexed token,address indexed to,uint256 amount,uint256 fee,address feeTo)',
    'event Ran(uint256 indexed id,bytes32 indexed ref,uint16 done)',
    `event Ordered(uint256 indexed id,${ORDER} order)`,
    'event Cancelled(uint256 indexed id)',
    'event Taken(address indexed token,address indexed to,uint256 amount)',
    'event Stopped(bool yes)',
    'event Changed(address indexed agent,uint40 until,bool listed)',
    'event Limited(address indexed token,uint128 each,uint128 day,uint128 fee)',
    'event Listed(address indexed who,bool yes)',
    'event Transfer(address indexed from,address indexed to,uint256 value)',
    'function transfer(address to,uint256 value) returns (bool)',
    'function balanceOf(address) view returns (uint256)',
    ...ERRORS.map((e) => `error ${e}()`),
  ];
  const fields = (l) => l.map(([name, type]) => ({ name, type }));
  const TYPES = {
    Pay: fields([
      ['token', 'address'],
      ['to', 'address'],
      ['amount', 'uint256'],
      ['fee', 'uint256'],
      ['feeTo', 'address'],
      ['ref', 'bytes32'],
      ['deadline', 'uint256'],
    ]),
    Now: fields([
      ['order', 'uint256'],
      ['fee', 'uint256'],
      ['feeTo', 'address'],
      ['ref', 'bytes32'],
      ['deadline', 'uint256'],
    ]),
  };
  const domain = (chainId, pocket) => ({ name: 'Fort Wallet agent', version: '1', chainId: Number(chainId), verifyingContract: pocket });
  /** the dollars that pay a web page by themselves (x402): a signature of the one who has them is enough (EIP-3009) */
  const EIP3009 = {
    TransferWithAuthorization: fields([
      ['from', 'address'],
      ['to', 'address'],
      ['value', 'uint256'],
      ['validAfter', 'uint256'],
      ['validBefore', 'uint256'],
      ['nonce', 'bytes32'],
    ]),
  };
  const LIFE = 10 * 60; // seconds that a signed payment stays valid

  // ---------------- the key of an agent, and the two halves of a connection ----------------
  const hex = (u) => `0x${[...new Uint8Array(u)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const bytes = (h) => Uint8Array.from(String(h).replace(/^0x/, '').match(/../g) || [], (x) => parseInt(x, 16));
  const b64 = (u) => {
    let s = '';
    for (const b of new Uint8Array(u)) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const unb64 = (t) => Uint8Array.from(atob(String(t).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  /** the key that opens this pocket: always the same for the same wallet, pocket and number. no: 1, then 2 when the first one is replaced... */
  async function keyOf(walletKey, pocket, no) {
    const k = await S.importKey('raw', bytes(walletKey), 'HKDF', false, ['deriveBits']);
    return hex(
      await S.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('fort-wallet agent key v1'), info: enc.encode(`${low(pocket)}|${Number(no)}`) },
        k,
        256
      )
    );
  }
  const KINDS = { code: 'fwc_', access: 'fwa_', refresh: 'fwr_', key: 'fwk_' }; // a code of a minute, what an agent sends with each question, what renews it, and the key that one copies by hand
  const secretOf = (kind) => KINDS[kind] + b64(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const isSecret = (t, kind) => typeof t === 'string' && t.length === 47 && t.startsWith(KINDS[kind]) && /^[\w-]{43}$/.test(t.slice(4));
  /** what our server keeps of a secret: enough to know it again, not to find it */ const markOf = async (secret) =>
    b64(await S.digest('SHA-256', enc.encode(`fort-wallet agent secret v1|${secret}`)));
  const lockOf = async (secret, about, how) =>
    S.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('fort-wallet agent link v1'), info: enc.encode(String(about)) },
      await S.importKey('raw', unb64(String(secret).slice(4)), 'HKDF', false, ['deriveKey']),
      { name: 'AES-GCM', length: 256 },
      false,
      [how]
    );
  /** the key of an agent, shut with a secret. about: the agent that it is for, so that it opens nowhere else */
  async function shut(secret, key, about) {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv }, await lockOf(secret, about, 'encrypt'), bytes(key)));
    const out = new Uint8Array(12 + c.length);
    out.set(iv);
    out.set(c, 12);
    return b64(out);
  }
  /** the key again, or null when this is not its secret */
  async function opened(secret, blob, about) {
    try {
      const b = unb64(blob);
      return hex(await S.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, await lockOf(secret, about, 'decrypt'), b.slice(12)));
    } catch {
      return null;
    }
  }
  const isShut = (b) => typeof b === 'string' && /^[\w-]{80}$/.test(b); // 12 + 32 + 16 bytes

  // ---------------- the limits ----------------
  const big = (x) => BigInt(x || 0);
  const min = (...l) => l.reduce((a, b) => (b < a ? b : a));
  /** what the agent can pay at once, now, when `fee` comes out of the pocket too. m: { each, day, fee, spent, held }, as the contract gives them */
  function now(m, fee = 0n) {
    const day = big(m.day) - big(m.spent) - big(fee);
    const here = big(m.held) - big(fee);
    if (day <= 0n || here <= 0n) return 0n;
    return min(big(m.each), day, here);
  }
  /** why this payment cannot leave, in one word of the contract, or null */
  function wrong(m, amount, fee) {
    const a = big(amount);
    if (a <= 0n) return 'BadAmount';
    if (a > big(m.each)) return 'OverEach';
    if (big(fee) > big(m.fee)) return 'FeeTooHigh';
    if (a + big(fee) + big(m.spent) > big(m.day)) return 'OverDay';
    if (a + big(fee) > big(m.held)) return 'TransferFailed';
    return null;
  }

  // ---------------- what an order says ----------------
  const DAY = 86_400;
  const TIMES = { once: 0, day: DAY, week: 7 * DAY, month: 30 * DAY };
  /** the dates of the contract for a rhythm: a little less than the rhythm itself, because a month has 28 to 31 days, and because a payment is sometimes a few minutes late */
  const every = (rhythm) => (rhythm === 'once' ? 0 : rhythm === 'day' ? 20 * 3600 : rhythm === 'week' ? 6 * DAY : 27 * DAY);

  return {
    ABI,
    TYPES,
    EIP3009,
    domain,
    LIFE,
    COIN,
    ERRORS,
    KINDS,
    keyOf,
    secretOf,
    isSecret,
    markOf,
    shut,
    opened,
    isShut,
    now,
    wrong,
    TIMES,
    every,
    b64,
    unb64,
    hex,
    bytes,
    dec,
    can: () => !!S,
  };
});
