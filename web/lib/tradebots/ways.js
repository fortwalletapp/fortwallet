'use strict';
// How a token bot with real money buys a token: the pools to go through, written as its contract wants them (evm/src/FortTrader.sol), and the same pools the other way round for the sale.
//   - The pool is the one that the bot looked at: the deepest one of the token. What it is (Uniswap v2, v3, v4 and their copies, Aerodrome, Algebra) is read on the blockchain itself, never guessed from
//     the name that a list gives it.
//   - A token that is not traded against the coin of the network (a dollar, VIRTUAL...) needs one more pool before: the deepest one between the coin and that money.
//   - What cannot be read with certainty gives no way, and the bot does not buy. The contract then plays the purchase and the sale once in a question to the network, before anything is sent (hands.js).
const { AbiCoder, Interface, keccak256, id: hashOf } = require('ethers');
const { MANAGER, WRAP } = require('./pulse');
const { NETS } = require('../market/feeds');
const coder = AbiCoder.defaultAbiCoder();
const low = (a) => String(a || '').toLowerCase();
const ZERO = `0x${'0'.repeat(40)}`;
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] out)',
]);
/** the contract of Uniswap v4 that remembers the rules of most of its pools (developers.uniswap.org, 1 January 2027) */ const POSITIONS = {
  1: '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e',
  8453: '0x7c5f5a4bbd8fd63184577525326123b519429bdc',
  4663: '0x58daec3116aae6d93017baaea7749052e8a04fa7',
};
/** how long a block lasts, and how many blocks of events a public node accepts in one question */ const PACE = {
  1: [12_000, 9000],
  8453: [2000, 9000],
  4663: [118, 9_000_000],
};
/** where Uniswap v3 writes its pools, and the coin that one must hold to stand in the middle of a way */ const FACTORY = {
  1: '0x1f98431c8ad98523631ae4a59f267346ea31f984',
  8453: '0x33128a8fc17869897dce68ed026d694621f6fdfd',
  4663: '0x1f7d7550b1b028f7571e69a784071f0205fd2efa',
};
const DEEP = 3n * 10n ** 18n;
const OPENED = hashOf('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)');
const SEL = {
  token0: '0x0dfe1681',
  token1: '0xd21220a7',
  reserves: '0x0902f1ac',
  slot0: '0x3850c7bd',
  algebra: '0xe76c01e4',
  liquidity: '0x1a686502',
  factory: '0xc45a0155',
};
const hex = (n) => `0x${Math.max(0, n).toString(16)}`;
const addr = (r) => (r && r.length >= 66 ? low(`0x${r.slice(26, 66)}`) : null);
/** the part that a copy of Uniswap v2 takes, in millionths. Where nobody knows, the one of most of them, then a larger one */ const CUTS =
  {
    '0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f': 3000,
    '0x8909dc15e40173ff4699343b6eb8132c65e18ec6': 3000,
    '0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f': 3000,
    '0xc0aee478e3658e2610c5f7a4a2e1777ce9e4f2ac': 3000,
    '0x1097053fd2ea711dad45caccc45eff7548fcb362': 2500,
    '0x02a84c1b3bbd7401a5f7fa98a384ebc70bb5749e': 2500,
  };
/** the same pools from the end to the start, as the contract writes them */
const backOf = (way, base) =>
  way.map((_, i) => {
    const s = way[way.length - 1 - i];
    return { kind: s.kind, pool: s.pool, out: i === way.length - 1 ? base : way[way.length - 2 - i].out, fee: s.fee, spacing: s.spacing };
  });
const tuple = (w) => w.map((s) => [s.kind, s.pool, s.out, s.fee, s.spacing]);

function makeWays({ call, chainById, feeds, now = () => Date.now(), log = () => {} }) {
  const shapes = new Map();
  const hubs = new Map();
  const fresh = (m, k, ms) => {
    const h = m.get(k);
    return h && now() - h.at < ms ? h : null;
  };
  const keep = (m, k, v) => {
    if (m.size > 4000) m.clear();
    m.set(k, { at: now(), v });
    return v;
  };
  async function many(c, calls) {
    const r = await call(
      c,
      'eth_call',
      [
        {
          to: MULTI,
          data: MC.encodeFunctionData('aggregate3', [calls.map(([target, callData]) => ({ target, allowFailure: true, callData }))]),
        },
        'latest',
      ],
      7000
    );
    return MC.decodeFunctionResult('aggregate3', r)[0].map((x) => (x.success && x.returnData !== '0x' ? x.returnData : null));
  }
  /** the block of a moment: a guess, corrected by the hour of the blocks that one meets */
  async function blockAt(c, t) {
    const pace = PACE[c.id][0];
    const get = async (b) => {
      const x = await call(c, 'eth_getBlockByNumber', [b === 'latest' ? b : hex(b), false], 7000);
      return [Number(x.number), Number(x.timestamp) * 1000];
    };
    const [head, ht] = await get('latest');
    let [n, nt] = [head, ht];
    for (let i = 0; i < 9 && Math.abs(nt - t) > pace * 20; i += 1) {
      const g = Math.min(head, Math.max(1, n + Math.round((t - nt) / pace)));
      if (g === n) break;
      [n, nt] = await get(g);
    }
    return { n, head };
  }

  /** the rules of a pool of Uniswap v4: written by the contract of the positions, or in the event that opened it. Its number is their hash, so nobody can lie about them */
  async function keyOf(c, at, born) {
    const good = (k) => keccak256(coder.encode(['address', 'address', 'uint24', 'int24', 'address'], k)) === at;
    const [r] = await many(c, [[POSITIONS[c.id], `0x86b6be7d${at.slice(2, 52)}${'0'.repeat(14)}`]]).catch(() => [null]);
    if (r && r.length >= 322) {
      const k = [...coder.decode(['address', 'address', 'uint24', 'int24', 'address'], r)];
      if (good(k)) return k;
    }
    if (!(born > 0)) return null;
    const [, reach] = PACE[c.id];
    const { n, head } = await blockAt(c, born);
    for (const [a, b] of [
      [-0.1, 0.15],
      [-0.6, -0.1],
      [0.15, 0.8],
      [-1.5, -0.6],
      [0.8, 1.7],
    ]) {
      const from = Math.max(0, Math.round(n + a * reach));
      const to = Math.min(head, Math.round(n + b * reach));
      if (from > head || to < from) continue;
      const l = await call(
        c,
        'eth_getLogs',
        [{ address: MANAGER[c.id], topics: [OPENED, at], fromBlock: hex(from), toBlock: hex(to) }],
        12_000
      ).catch((e) => {
        log('pool', c.id, e.message);
        return [];
      });
      if (l && l[0]) {
        const [fee, spacing, hooks] = coder.decode(['uint24', 'int24', 'address', 'uint160', 'int24'], l[0].data);
        const k = [low(`0x${l[0].topics[2].slice(26)}`), low(`0x${l[0].topics[3].slice(26)}`), fee, spacing, hooks];
        return good(k) ? k : null;
      }
    }
    return null;
  }
  /** what a pool is: { kind, pool, a, b (its two moneys), cuts: the parts to try, spacing } or null */
  async function shape(c, where, born = null) {
    const at = low(where);
    const k = `${c.id}|${at}`;
    const h = fresh(shapes, k, 6 * 3_600_000);
    if (h) return h.v;
    if (/^0x[0-9a-f]{64}$/.test(at)) {
      if (!MANAGER[c.id] || !POSITIONS[c.id]) return null;
      const y = await keyOf(c, at, born);
      return y
        ? keep(shapes, k, { kind: 4, pool: low(y[4]), a: low(y[0]), b: low(y[1]), cuts: [Number(y[2])], spacing: Number(y[3]) })
        : null;
    }
    if (!/^0x[0-9a-f]{40}$/.test(at)) return null;
    const [t0, t1, res, slot, alg, liq, fac] = await many(
      c,
      [SEL.token0, SEL.token1, SEL.reserves, SEL.slot0, SEL.algebra, SEL.liquidity, SEL.factory].map((s) => [at, s])
    );
    const [a, b] = [addr(t0), addr(t1)];
    if (!a || !b) return null;
    const m = { pool: at, a, b, spacing: 0 };
    if ((slot || alg) && liq) return keep(shapes, k, { kind: 3, ...m, cuts: [0] });
    if (!res || res.length < 130) return null;
    const [own] = await many(c, [[at, `0xf140a35a${(10n ** 12n).toString(16).padStart(64, '0')}${a.slice(2).padStart(64, '0')}`]]);
    if (own) return keep(shapes, k, { kind: 5, ...m, cuts: [0] });
    const f = addr(fac);
    const cut = CUTS[f];
    return keep(shapes, k, { kind: 2, ...m, cuts: cut ? [cut] : [3000, 10_000] });
  }
  /** one step through a pool, from one money to the other. The coin of the network and its wrapping are the same thing for us */
  function step(c, s, from, to, cut) {
    const W = WRAP[c.id];
    const side = (x) => (s.kind === 4 && x === W && (s.a === ZERO || s.b === ZERO) ? ZERO : x);
    const [x, y] = [side(from), side(to)];
    if (!((s.a === x && s.b === y) || (s.a === y && s.b === x))) return null;
    return { kind: s.kind === 4 && (x === ZERO || y === ZERO) ? 6 : s.kind, pool: s.pool, out: to, fee: cut, spacing: s.spacing };
  }
  /** the deepest pool between the coin and another money, looked for once an hour: among those of Uniswap v3, asked to its factory, and those of a public list. What counts is the coin that each one holds */
  async function hub(c, money) {
    const k = `${c.id}|${money}`;
    const h = fresh(hubs, k, 3_600_000);
    if (h) return h.v;
    const W = WRAP[c.id];
    const word = (x) => low(x).slice(2).padStart(64, '0');
    const coin = (a) => a === W || a === ZERO;
    const l = await feeds.dex(`/token-pairs/v1/${NETS[c.id].ds}/${money}`).catch(() => null);
    const pairs = (Array.isArray(l) ? l : [])
      .map((p) => ({
        at: low(p.pairAddress),
        a: low((p.baseToken || {}).address),
        b: low((p.quoteToken || {}).address),
        liq: Number((p.liquidity || {}).usd) || 0,
        born: Number(p.pairCreatedAt) || null,
      }))
      .filter((p) => (p.a === money && coin(p.b)) || (p.b === money && coin(p.a)))
      .sort((x, y) => y.liq - x.liq)
      .slice(0, 5);
    const made = (
      await many(
        c,
        [100, 500, 3000, 10_000].map((f) => [FACTORY[c.id], `0x1698ee82${word(W)}${word(money)}${word(hex(f))}`])
      )
    )
      .map(addr)
      .filter((a) => a && a !== ZERO);
    const single = [...new Set([...made, ...pairs.map((p) => p.at)])].filter((a) => /^0x[0-9a-f]{40}$/.test(a));
    const held = single.length
      ? await many(
          c,
          single.map((a) => [W, `0x70a08231${word(a)}`])
        )
      : [];
    const order = [
      ...single
        .map((at, i) => ({ at, n: held[i] ? BigInt(held[i].slice(0, 66)) : 0n }))
        .filter((x) => x.n >= DEEP)
        .sort((x, y) => (x.n < y.n ? 1 : -1)),
      ...pairs.filter((p) => p.at.length === 66),
    ].slice(0, 6);
    for (const p of order) {
      const s = await shape(c, p.at, p.born || null).catch(() => null);
      if (!s || (s.kind === 4 && s.pool !== ZERO)) continue;
      /* a program in the middle of the way is one more thing that can go wrong */ const x = step(c, s, W, money, s.cuts[0]);
      if (x) return keep(hubs, k, x);
    }
    return Array.isArray(l) ? keep(hubs, k, null) : null;
  }
  /** every way to try for a token, the likeliest first: [{ way, back }]. pool: { at, born, quote: { address } } of its head (market/feeds.js) */
  async function find(id, token, pool) {
    const c = chainById(id);
    const W = WRAP[id];
    const t = low(token);
    if (!c || !W || !pool || !pool.at) return [];
    const s = await shape(c, pool.at, pool.born || null);
    if (!s || (s.a !== t && s.b !== t) || t === W) return [];
    const other = s.a === t ? s.b : s.a;
    const near = other === W || other === ZERO ? null : await hub(c, other);
    if (!near && other !== W && other !== ZERO) return [];
    return s.cuts
      .map((cut) => {
        const last = step(c, s, near ? other : W, t, cut);
        if (!last) return null;
        const way = near ? [near, last] : [last];
        return { way, back: backOf(way, W) };
      })
      .filter(Boolean);
  }
  return { find, shape, hub, backOf };
}
module.exports = { makeWays, backOf, tuple, POSITIONS, ZERO };
