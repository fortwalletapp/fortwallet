'use strict';
// The server's side of the contract evm/src/FortXPay.sol, on each network where it is deployed. Two keys, made by this server at
// its first start and kept in a file next to the database (never in the code, never shown, never in a backup of the database):
//   attester: signs "this X account belongs to this wallet" and "this post orders this payment". Holds no money. The contract
//             bounds what it can do (people's own limits, caps, a daily budget, 24 hours for larger claims).
//   relayer:  sends those transactions and pays their network fee with a few dollars of coin. Has no right in the contract
//             except to pause it: whoever steals it only gets the few dollars.
const fs = require('node:fs');
const path = require('node:path');
const { Interface, Transaction, Wallet, ZeroAddress } = require('ethers');
const { pointer } = require('../../public/js/setcode');
const NETWORKS = Object.fromEntries(
  Object.entries(require('./networks.json'))
    .filter(([k]) => /^\d+$/.test(k))
    .map(([k, v]) => [Number(k), v])
);
const DEP =
  '(address sender,uint64 xId,uint8 state,address token,uint64 since,uint128 amount,uint64 readyAt,uint32 round,address claimTo,uint64 signedUntil)';
const ORDER = '(address from,uint64 fromX,address to,uint64 toX,address token,uint256 amount,uint64 post,uint256 deadline)';
const ABI = new Interface([
  'function deposit(uint64 xId,address token,uint256 amount,uint64 post) payable returns (uint256)',
  'function takeBack(uint256 id)',
  'function finish(uint256 id)',
  'function pause()',
  'function claim(uint256[] ids,uint64 xId,address to,uint256 deadline,bytes signature)',
  `function pay(${ORDER} o,bytes signature) returns (uint256)`,
  'function setAuto(address token,uint64 xId,uint128 each,uint128 daily,uint64 until) payable',
  'function stopAuto(address[] tokens)',
  'function fill() payable',
  'function takeOut(uint256 amount)',
  'function count() view returns (uint256)',
  `function depositsOf(uint256[] ids) view returns (${DEP}[])`,
  'function paused() view returns (bool)',
  'function attester() view returns (address)',
  'function owner() view returns (address)',
  'function guard() view returns (address)',
  'function caps(address) view returns (bool on,uint128 least,uint128 each,uint128 instant,uint128 daily)',
  'function autos(address,address) view returns (uint128 each,uint128 daily,uint128 used,uint64 since,uint64 until,uint64 xId)',
  'function pocket(address) view returns (uint256)',
  'function postDone(uint64) view returns (bool)',
  'function budgetLeft(address) view returns (uint256)',
  'event Deposited(uint256 indexed id,address indexed sender,uint64 indexed xId,address token,uint256 amount,uint64 post)',
  'event Claimed(uint256 indexed id,uint64 indexed xId,address indexed to,address token,uint256 amount)',
  'event ClaimStarted(uint256 indexed id,uint64 indexed xId,address indexed to,uint256 readyAt)',
  'event TakenBack(uint256 indexed id,address indexed sender,address token,uint256 amount)',
  'event AttesterProposed(address attester,uint256 readyAt)',
  'event AttesterIs(address attester,uint256 round)',
  'event Paid(address indexed from,address indexed to,uint64 indexed post,uint64 fromX,uint64 toX,address token,uint256 amount)',
  ...[
    'Closed',
    'Reentered',
    'NotAllowed',
    'TokenOff',
    'BadAmount',
    'BadAccount',
    'BadSignature',
    'BadToken',
    'NotWaiting',
    'TooEarly',
    'PostDone',
    'AutoOff',
    'OverLimit',
    'Busy',
    'TransferFailed',
  ].map((e) => `error ${e}()`),
]);
// the rules inside people's own addresses (evm/src/FortRules.sol): the same statement of the same attester, for another contract
const LINE = '(address token,uint128 each,uint128 daily)';
const HUB = new Interface([
  'function set(uint64 xId,uint64 until,bytes32 root)',
  'function stop()',
  `function pay(${ORDER} o,${LINE} l,bytes32[] proof,bytes signature)`,
  'function rules(address) view returns (uint64 xId,uint64 until,bytes32 root)',
  `function left(address person,${LINE}[] list) view returns (uint256[])`,
  'function postDone(uint64) view returns (bool)',
  'function budgetLeft(address) view returns (uint256)',
  'function XPAY() view returns (address)',
  ...[
    'NotHere',
    'NotAllowed',
    'Closed',
    'BadRule',
    'BadAccount',
    'BadSignature',
    'PostDone',
    'RuleOff',
    'NotInRule',
    'TokenOff',
    'OverLimit',
    'Busy',
    'NotObeying',
    'TransferFailed',
  ].map((e) => `error ${e}()`),
]);
const E20 = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function transfer(address,uint256) returns (bool)',
]);
const TYPES = {
  Claim: [
    { name: 'xId', type: 'uint64' },
    { name: 'to', type: 'address' },
    { name: 'deadline', type: 'uint256' },
  ],
  Pay: [
    ['from', 'address'],
    ['fromX', 'uint64'],
    ['to', 'address'],
    ['toX', 'uint64'],
    ['token', 'address'],
    ['amount', 'uint256'],
    ['post', 'uint64'],
    ['deadline', 'uint256'],
  ].map(([name, type]) => ({ name, type })),
};
// Multicall3, the same small public contract on every network: many questions in one
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
]);
const LIFE = 20 * 60;
const PAY_LIFE = 8 * 60; // seconds a statement stays valid. Short for a payment: until then, an order that failed could still be used by someone who saw it

/** The two keys: read, or made once. In a test without a file they live in memory. */
function loadKeys(file) {
  const fresh = () => ({ attester: Wallet.createRandom().privateKey, relayer: Wallet.createRandom().privateKey });
  if (!file) return fresh();
  try {
    const k = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { attester: new Wallet(k.attester).privateKey, relayer: new Wallet(k.relayer).privateKey };
  } catch (e) {
    if (e.code !== 'ENOENT')
      throw new Error(`The keys of the payments by post cannot be read (${path.basename(file)}). They were not replaced.`);
  }
  const k = fresh();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({
      about:
        'Keys of the payments by post (web/lib/xpay/chain.js). Secret. No user money depends on keeping them: a lost attester can be replaced in the contract after 48 hours.',
      ...k,
    }),
    { mode: 0o600, flag: 'wx' }
  );
  return k;
}

function makeChain({
  chainById,
  contracts = {},
  rules = {},
  keys,
  RPC,
  coinUsd,
  spend = { today: () => 0, add: () => {} },
  dayUsd = 3,
  now = () => Date.now(),
  networks = NETWORKS,
  tick = 1200,
}) {
  const attester = new Wallet(keys.attester);
  const relayer = new Wallet(keys.relayer);
  const at = (id) => (Object.hasOwn(contracts, id) && networks[id] && chainById(id) ? contracts[id] : null);
  const ids = () => Object.keys(contracts).map(Number).filter(at);
  const net = (id) => {
    const c = chainById(id);
    if (!c) throw new Error('unknown network');
    return c;
  };
  const rpc = (id, method, params, ms = 9000) => RPC.call(net(id), method, params, ms);
  async function view(id, fn, args = [], { to = at(id), abi = ABI } = {}) {
    const r = await rpc(id, 'eth_call', [{ to, data: abi.encodeFunctionData(fn, args) }, 'latest']);
    const d = abi.decodeFunctionResult(fn, r);
    return d.length === 1 ? d[0] : d;
  }
  const domain = (id) => ({ name: 'FortXPay', version: '1', chainId: id, verifyingContract: at(id) });
  const until = (life = LIFE) => Math.floor(now() / 1000) + life;

  /** what the contract refused, in one word (its own error names) */
  function why(e) {
    const data =
      e &&
      e.rpc &&
      (typeof e.rpc.data === 'string' ? e.rpc.data : e.rpc.data && (e.rpc.data.data || (e.rpc.data.originalError || {}).data));
    let name = null;
    if (typeof data === 'string' && data.length >= 10)
      for (const abi of [ABI, HUB]) {
        try {
          const p = abi.parseError(data);
          name = name || (p && p.name);
        } catch {
          /* another contract's error */
        }
      }
    if (!name) {
      const m = /custom error '?(\w+)\(/.exec(String((e.rpc || {}).message || ''));
      if (m) name = m[1];
    }
    return name;
  }

  // the contract as it is now (kept one minute): paused, ours, and the caps of its tokens
  const kept = new Map();
  async function status(id, fresh = false) {
    const h = kept.get(id);
    if (!fresh && h && now() - h.t < 60_000) return h.v;
    if (!at(id)) return null;
    const [paused, who, guard, ...caps] = await Promise.all([
      view(id, 'paused'),
      view(id, 'attester'),
      view(id, 'guard'),
      ...networks[id].tokens.map((t) => view(id, 'caps', [t.address])),
    ]);
    const v = {
      paused,
      ours: who.toLowerCase() === attester.address.toLowerCase(),
      guard: guard.toLowerCase() === relayer.address.toLowerCase(),
      caps: Object.fromEntries(
        networks[id].tokens.map((t, i) => [
          t.address.toLowerCase(),
          { on: caps[i].on, least: caps[i].least, each: caps[i].each, instant: caps[i].instant, daily: caps[i].daily },
        ])
      ),
    };
    v.open = !paused && v.ours;
    kept.set(id, { t: now(), v });
    return v;
  }
  // the caps of other tokens (Stock Tokens), read many at a time and kept ten minutes
  const more = new Map();
  const slot = (id, token) => `${id}|${String(token).toLowerCase()}`;
  const asCap = (c) => ({ on: c.on, least: c.least, each: c.each, instant: c.instant, daily: c.daily });
  async function loadCaps(id, tokens, fresh = false) {
    if (!at(id)) return;
    const want = [...new Set(tokens.map((t) => String(t).toLowerCase()))].filter(
      (t) => fresh || !(more.get(slot(id, t)) && now() - more.get(slot(id, t)).t < 600_000)
    );
    for (let i = 0; i < want.length; i += 80) {
      const part = want.slice(i, i + 80);
      let got = null;
      if (part.length > 1) {
        try {
          const [r] = MC.decodeFunctionResult(
            'aggregate3',
            await rpc(id, 'eth_call', [
              {
                to: MULTI,
                data: MC.encodeFunctionData('aggregate3', [
                  part.map((t) => ({ target: at(id), allowFailure: false, callData: ABI.encodeFunctionData('caps', [t]) })),
                ]),
              },
              'latest',
            ])
          );
          got = r.map((x) => ABI.decodeFunctionResult('caps', x.returnData));
        } catch {
          /* not on this network: one by one */
        }
      }
      if (!got) {
        got = [];
        for (const t of part) got.push(await view(id, 'caps', [t]));
      }
      part.forEach((t, k) => more.set(slot(id, t), { t: now(), v: asCap(got[k]) }));
    }
  }
  /** what is known now, without asking: null when nothing is */
  const cap = (id, token) =>
    (kept.get(id) || { v: { caps: {} } }).v.caps[String(token).toLowerCase()] || (more.get(slot(id, token)) || {}).v || null;
  const balance = async (id, token, who) =>
    token === ZeroAddress
      ? BigInt(await rpc(id, 'eth_getBalance', [who, 'latest']))
      : view(id, 'balanceOf', [who], { to: token, abi: E20 });
  /** the permission someone gave to their own posts, and what is left of it now. `have`: in their wallet, or for the network's coin in their pocket in the contract */
  const shape = (a, have, can) => {
    const t = BigInt(Math.floor(now() / 1000));
    const used = t >= a.since + 86400n ? 0n : a.used;
    const total = can === null ? have : can;
    const min = (...l) => l.reduce((x, y) => (y < x ? y : x));
    const on = a.until >= t && a.each > 0n;
    return {
      on,
      xId: String(a.xId),
      each: a.each,
      daily: a.daily,
      today: a.daily > used ? a.daily - used : 0n,
      total,
      have,
      until: Number(a.until) * 1000,
      now: on ? min(a.each, a.daily > used ? a.daily - used : 0n, total, have) : 0n,
    };
  };
  async function auto(id, who, token) {
    return shape(
      ...(await Promise.all([
        view(id, 'autos', [who, token]),
        token === ZeroAddress ? view(id, 'pocket', [who]) : balance(id, token, who),
        token === ZeroAddress ? null : view(id, 'allowance', [who, at(id)], { to: token, abi: E20 }),
      ]))
    );
  }
  /** the same for many tokens at once (hundreds of stocks): a list in the same order, null where nothing was answered */
  async function autosOf(id, who, tokens) {
    const three = (t) =>
      t === ZeroAddress
        ? [
            [at(id), ABI, 'autos', [who, t]],
            [at(id), ABI, 'pocket', [who]],
          ]
        : [
            [at(id), ABI, 'autos', [who, t]],
            [t, E20, 'balanceOf', [who]],
            [t, E20, 'allowance', [who, at(id)]],
          ];
    const parts = [];
    for (let i = 0; i < tokens.length; i += 60) parts.push(tokens.slice(i, i + 60));
    const read = async (part) => {
      if (part.length > 1)
        try {
          const calls = part.flatMap(three);
          const [r] = MC.decodeFunctionResult(
            'aggregate3',
            await rpc(
              id,
              'eth_call',
              [
                {
                  to: MULTI,
                  data: MC.encodeFunctionData('aggregate3', [
                    calls.map(([target, abi, fn, args]) => ({ target, allowFailure: true, callData: abi.encodeFunctionData(fn, args) })),
                  ]),
                },
                'latest',
              ],
              15_000
            )
          );
          let i = 0;
          return part.map((t) => {
            const got = three(t).map(([, abi, fn]) => {
              const x = r[i];
              i += 1;
              try {
                return x.success ? abi.decodeFunctionResult(fn, x.returnData) : null;
              } catch {
                return null;
              }
            });
            return got.every(Boolean) ? shape(got[0], got[1][0], got[2] ? got[2][0] : null) : null;
          });
        } catch {
          /* not on this network: one by one */
        }
      const out = [];
      for (const t of part) out.push(await auto(id, who, t).catch(() => null));
      return out;
    };
    return (await Promise.all(parts.map(read))).flat();
  }
  const deposits = async (id, list) => {
    const out = [];
    for (let i = 0; i < list.length; i += 40)
      out.push(
        ...(await view(id, 'depositsOf', [list.slice(i, i + 40)])).map((d, k) => ({
          id: list[i + k],
          sender: d.sender,
          xId: String(d.xId),
          state: Number(d.state),
          token: d.token,
          raw: d.amount,
          since: Number(d.since) * 1000,
          readyAt: Number(d.readyAt) * 1000,
          claimTo: d.claimTo,
        }))
      );
    return out;
  };

  // ---- statements ----
  async function claimCall(id, { ids: list, xId, to }) {
    const deadline = until();
    const signature = await attester.signTypedData(domain(id), { Claim: TYPES.Claim }, { xId, to, deadline });
    return { to: at(id), data: ABI.encodeFunctionData('claim', [list, xId, to, deadline, signature]) };
  }
  async function payCall(id, o) {
    const order = { ...o, deadline: until(PAY_LIFE) };
    const signature = await attester.signTypedData(domain(id), { Pay: TYPES.Pay }, order);
    return { to: at(id), data: ABI.encodeFunctionData('pay', [order, signature]) };
  }

  // ---- the rules inside people's own addresses: someone's address borrows the code of `hub.at(id)`, which alone can make it pay (evm/src/FortRules.sol) ----
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const hubAt = (id) => (at(id) && Object.hasOwn(rules, id) ? rules[id] : null);
  const ask = (id, fn, args) => view(id, fn, args, { to: hubAt(id), abi: HUB });
  const fits = new Map();
  const hub = {
    at: hubAt,
    left: (id, who, list) => ask(id, 'left', [who, list]),
    budgetLeft: (id, t) => ask(id, 'budgetLeft', [t]),
    postDone: (id, p) => ask(id, 'postDone', [p]),
    /** the rule of someone, and whose code their address borrows on this network (`place`: null for an ordinary address). `on`: tweets can pay with it now */
    async state(id, who) {
      if (!fits.get(id)) {
        if (!same(await ask(id, 'XPAY', []), at(id))) throw new Error('these rules belong to another contract');
        fits.set(id, true);
      }
      const [r, code] = await Promise.all([ask(id, 'rules', [who]), rpc(id, 'eth_getCode', [who, 'latest'])]);
      const place = pointer(code);
      const obeys = !!place && same(place, hubAt(id));
      const until = Number(r.until) * 1000;
      return { place, obeys, xId: String(r.xId), until, root: String(r.root).toLowerCase(), on: obeys && r.xId > 0n && until >= now() };
    },
    async payCall(id, o, line, proof) {
      const order = { ...o, deadline: until(PAY_LIFE) };
      const signature = await attester.signTypedData(
        { name: 'FortRules', version: '1', chainId: id, verifyingContract: hubAt(id) },
        { Pay: TYPES.Pay },
        order
      );
      return { to: hubAt(id), data: HUB.encodeFunctionData('pay', [order, line, proof, signature]) };
    },
  };

  // ---- sending: one transaction at a time per network, never past the day's spending ----
  const lanes = new Map();
  const mine = new Map(); // the number of our next transaction, for nodes that are a second late
  const lane = (id, job) => {
    const p = (lanes.get(id) || Promise.resolve()).then(job, job);
    lanes.set(
      id,
      p.catch(() => {})
    );
    return p;
  };
  const fault = (w, m) => Object.assign(new Error(m || w), { why: w });
  /** Sends a call of the contract. `before(hash, raw)` runs once it is signed and before it leaves, so that it can never be forgotten. */
  // purse: another budget than the one of the tweets { today, add, dayUsd }; keep: coin that must stay in this wallet for them; maxGas: what the call may use, tried first (lib/gasless.js)
  const send = (
    id,
    { to, data },
    { maxUsd = 0.25, before = () => {}, urgent = false, purse = { ...spend, dayUsd }, keep = 0n, maxGas = null } = {}
  ) =>
    lane(id, async () => {
      const c = net(id);
      const from = relayer.address;
      let gas;
      try {
        gas = BigInt(await rpc(id, 'eth_estimateGas', [{ from, to, data }], 12_000));
      } catch (e) {
        throw fault(why(e) || (e.rpc && !e.transport ? 'refused' : 'silent'), e.message);
      }
      if (maxGas !== null && gas > maxGas) throw fault('heavy', `${gas} of gas`);
      const [block, tipHex, count, have, usd] = await Promise.all([
        rpc(id, 'eth_getBlockByNumber', ['latest', false]),
        rpc(id, 'eth_maxPriorityFeePerGas', []).catch(() => null),
        rpc(id, 'eth_getTransactionCount', [from, 'pending']).then(Number),
        balance(id, ZeroAddress, from),
        coinUsd(c).catch(() => null),
      ]).catch((e) => {
        throw fault('silent', e.message);
      });
      gas = (gas * 13n) / 10n;
      let fee;
      let price;
      if (block && block.baseFeePerGas) {
        const base = BigInt(block.baseFeePerGas);
        const tip = tipHex ? BigInt(tipHex) : 1_000_000_000n;
        fee = { type: 2, maxFeePerGas: base * 2n + tip, maxPriorityFeePerGas: tip };
        price = base + tip;
      } else {
        price = BigInt(await rpc(id, 'eth_gasPrice', []));
        fee = { type: 0, gasPrice: (price * 12n) / 10n };
      }
      const cost = usd ? (Number(gas * price) / 1e18) * usd : null;
      if (gas > 1_500_000n || cost === null || cost > maxUsd)
        throw fault('costly', `network fee ${cost === null ? 'unknown' : `$${cost.toFixed(3)}`}`);
      if (!urgent && purse.today() + cost > purse.dayUsd) throw fault('spent', "the day's network fees are used up");
      if (have < gas * (fee.maxFeePerGas || fee.gasPrice) + keep) throw fault('empty', 'no coin left to pay network fees');
      const m = mine.get(id);
      const nonce = m && now() - m.t < 60_000 && m.n > count ? m.n : count;
      const raw = await relayer.signTransaction({ to, data, chainId: id, nonce, gasLimit: gas, value: 0n, ...fee });
      const { hash } = Transaction.from(raw);
      before(hash, raw);
      mine.set(id, { n: nonce + 1, t: now() });
      purse.add(cost);
      try {
        await RPC.send(c, 'eth_sendRawTransaction', [raw], hash);
      } catch (e) {
        if (!e.unsure) {
          mine.delete(id);
          throw Object.assign(fault('refused', e.message), { hash });
        }
      } // unsure: it may have left, wait() will know
      return { hash, raw, cost };
    });
  /** what a transaction of `gas` would cost now, in dollars, and the coin this wallet has: { usd, have, price } */
  async function costOf(id, gas) {
    const [block, tipHex, have, usd] = await Promise.all([
      rpc(id, 'eth_getBlockByNumber', ['latest', false]),
      rpc(id, 'eth_maxPriorityFeePerGas', []).catch(() => null),
      balance(id, ZeroAddress, relayer.address),
      coinUsd(net(id)).catch(() => null),
    ]);
    const price =
      block && block.baseFeePerGas
        ? BigInt(block.baseFeePerGas) + (tipHex ? BigInt(tipHex) : 1_000_000_000n)
        : BigInt(await rpc(id, 'eth_gasPrice', []));
    return { usd: usd ? (Number(gas * price) / 1e18) * usd : null, have, coin: usd || null, price };
  }
  /** what a transaction has really cost, in dollars; null when the price of the coin is unknown */
  async function paidFor(id, r) {
    const usd = await coinUsd(net(id)).catch(() => null);
    return usd ? (Number(BigInt(r.gasUsed || 0) * BigInt(r.effectiveGasPrice || 0) + BigInt(r.l1Fee || 0)) / 1e18) * usd : null;
  }
  /** would the network accept this call from `from` now? true, or in one word why not. null: nobody answers. Nothing is sent */
  async function tries(id, from, { to, data }) {
    try {
      await rpc(id, 'eth_call', [{ from, to, data }, 'latest'], 9000);
      return true;
    } catch (e) {
      return why(e) || (e.rpc && !e.transport ? 'refused' : null);
    }
  }
  const receipt = (id, hash) => rpc(id, 'eth_getTransactionReceipt', [hash], 8000);
  /** the receipt, or null when the network has not said anything after `ms` */
  async function wait(id, hash, ms = 45_000) {
    const end = now() + ms;
    for (;;) {
      const r = await receipt(id, hash).catch(() => null);
      if (r) return r;
      if (now() > end) return null;
      await new Promise((y) => {
        setTimeout(y, tick);
      });
    }
  }
  const again = (id, raw) => rpc(id, 'eth_sendRawTransaction', [raw]).catch(() => {}); // the same signed transaction: it can only happen once
  const events = (id, r) =>
    (r.logs || [])
      .filter((l) => same(l.address, at(id)) || (hubAt(id) && same(l.address, hubAt(id))))
      .map((l) => {
        try {
          return ABI.parseLog(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);

  return {
    attester: attester.address,
    relayer: relayer.address,
    at,
    ids,
    networks,
    tokens: (id) => (networks[id] || { tokens: [] }).tokens,
    status,
    balance,
    auto,
    autosOf,
    gasPrice: async (id) => BigInt(await rpc(id, 'eth_gasPrice', [])),
    deposits,
    count: async (id) => Number(await view(id, 'count')),
    owner: (id) => view(id, 'owner'),
    budgetLeft: (id, t) => view(id, 'budgetLeft', [t]),
    hub,
    postDone: async (id, p) => {
      const l = await Promise.all([view(id, 'postDone', [p]), hubAt(id) ? hub.postDone(id, p) : false]);
      return l.some(Boolean);
    }, // paid once, by one contract or the other
    claimCall,
    payCall,
    tries,
    send,
    costOf,
    paidFor,
    receipt,
    wait,
    again,
    events,
    why,
    loadCaps,
    cap,
    forget: (id) => {
      kept.delete(id);
      more.clear();
    },
  };
}
module.exports = { makeChain, loadKeys, ABI, HUB, E20, NETWORKS };
