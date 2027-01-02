'use strict';
// The pulse of what the bots hold: the price of each token in its own pool, a second or two old. DexScreener gives the same answer for half a minute, which is far too long for a stop.
//   - Networks of the Ethereum kind: the blockchain itself, one question for all the pools at once (Multicall3): what a pool of Uniswap v2 holds, the price written in a pool of v3 or v4.
//   - Solana: Jupiter, which reads the last exchanges, fifty tokens in one question, a question every two seconds at most.
//   - A pool that cannot be read like this, or whose price makes no sense beside the one we knew, is left to DexScreener (null): a wrong price would sell for nothing.
const { Interface, AbiCoder, keccak256 } = require('ethers');
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const coder = AbiCoder.defaultAbiCoder();
const low = (a) => String(a || '').toLowerCase();
const ZERO = `0x${'0'.repeat(40)}`;
const Q96 = 2 ** 96;
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] out)',
]);
const SIG = { token0: '0x0dfe1681', reserves: '0x0902f1ac', slot0: '0x3850c7bd', decimals: '0x313ce567', stable: '0x22be3de1' };
const holds = (a) => `0x70a08231${low(a).slice(2).padStart(64, '0')}`;
/** where each network keeps all its pools of Uniswap v4 */ const MANAGER = {
  4663: '0x8366a39cc670b4001a1121b8f6a443a643e40951',
  8453: '0x498581ff718922c3f8e6a244956af099b2652b2b',
  1: '0x000000000004444c5dc75cb358380d2e3de08a90',
};
/** the coin of the network in its wrapping */ const WRAP = {
  4663: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
  8453: '0x4200000000000000000000000000000000000006',
  1: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
};
const word = (x) => (x && x.length >= 66 ? BigInt(x.slice(0, 66)) : null);
const near = (a, b, k = 4) => a > 0 && b > 0 && a / b < k && b / a < k;

/** dollars: a pool with less than this was emptied, and the price that is left in it means nothing */ const DRY = 50;
function makePulse({
  call,
  chainById,
  coinUsd /* (chain) -> dollars for one coin */,
  stable = () => false,
  fetchImpl = fetch,
  now = () => Date.now(),
  jup = 'https://lite-api.jup.ag/price/v3',
}) {
  const shapes = new Map(); // pool -> { kind, first: is the token the first of the two, dt, dq, money: 'coin' | 'usd', quote } or { kind: null }: cannot be read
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
      6000
    );
    return MC.decodeFunctionResult('aggregate3', r)[0].map((x) => (x.success && x.returnData !== '0x' ? x.returnData : null));
  }
  const spot = (id) =>
    `0x1e2eaeaf${keccak256(coder.encode(['bytes32', 'uint256'], [id, 6])).slice(2)}`; /* extsload of the first words of a pool, in the manager of v4 */
  /** what a pool is, asked once. x: { a: the token, pool, quote: what it trades against } */
  async function shape(c, x) {
    const at = low(x.pool);
    const k = `${c.id}|${at}`;
    if (shapes.has(k)) return shapes.get(k);
    const q = low(x.quote);
    const money = q === ZERO || q === WRAP[c.id] ? 'coin' : stable(c.id, q) ? 'usd' : null;
    let s = { kind: null };
    const keep = (v) => {
      if (shapes.size > 4000) shapes.clear();
      shapes.set(k, v);
      return v;
    };
    if (!money) return keep(s);
    const four = /^0x[0-9a-f]{64}$/.test(at);
    if (!four && !/^0x[0-9a-f]{40}$/.test(at)) return keep(s);
    if (four && !MANAGER[c.id]) return keep(s);
    const dec = (r) => {
      const n = word(r);
      return n !== null && n <= 36n ? Number(n) : null;
    };
    if (four) {
      const [dt, dq, a] = await many(c, [
        [x.a, SIG.decimals],
        [q === ZERO ? x.a : q, SIG.decimals],
        [MANAGER[c.id], spot(at)],
      ]);
      if (dec(dt) !== null && a && word(a) !== 0n)
        s = { kind: 'v4', first: BigInt(x.a) < BigInt(q), dt: dec(dt), dq: q === ZERO ? 18 : (dec(dq) ?? 18), money, quote: q };
      return keep(s);
    }
    const [t0, res, slot, dt, dq, st] = await many(c, [
      [at, SIG.token0],
      [at, SIG.reserves],
      [at, SIG.slot0],
      [x.a, SIG.decimals],
      [q, SIG.decimals],
      [at, SIG.stable],
    ]);
    if (!t0 || dec(dt) === null || (st && word(st) === 1n)) return keep(s);
    const first = low(`0x${t0.slice(26, 66)}`) === low(x.a);
    const m = { first, dt: dec(dt), dq: dec(dq) ?? 18, money, quote: q };
    if (slot) s = { kind: 'v3', ...m };
    else if (res) s = { kind: 'v2', ...m };
    return keep(s);
  }
  /** list: [{ a, pool, quote, px: the last price that we knew }] -> Map token -> { usd, liq or null, at } */
  async function read(id, list) {
    return id === 501 ? solana(list) : evm(id, list);
  }
  async function evm(id, list) {
    const out = new Map();
    const c = chainById(id);
    if (!c) return out;
    const l = [];
    for (const x of list) {
      if (!x.pool || !x.quote) continue;
      const s = await shape(c, x).catch(() => null);
      if (s && s.kind) l.push([x, s]);
    }
    if (!l.length) return out;
    const coin = l.some(([, s]) => s.money === 'coin') ? await coinUsd(c) : 1;
    if (!(coin > 0)) return out;
    const t = now();
    const calls = l.flatMap(([x, s]) => {
      const at = low(x.pool);
      return s.kind === 'v2'
        ? [[at, SIG.reserves]]
        : s.kind === 'v3'
          ? [
              [at, SIG.slot0],
              [x.a, holds(at)],
              [s.quote, holds(at)],
            ]
          : [[MANAGER[id], spot(at)]];
    });
    const r = await many(c, calls);
    let i = 0;
    for (const [x, s] of l) {
      const money = s.money === 'usd' ? 1 : coin;
      let px = null;
      let liq = null;
      let deep = null; /* the coin or the dollars of the pool, twice: what its tokens are said to be worth does not count */
      if (s.kind === 'v2') {
        const w = r[i];
        i += 1;
        if (w && w.length >= 130) {
          const r0 = Number(BigInt(w.slice(0, 66)));
          const r1 = Number(BigInt(`0x${w.slice(66, 130)}`));
          const [a, b] = s.first ? [r0, r1] : [r1, r0];
          if (a > 0 && b > 0) {
            px = (b / 10 ** s.dq / (a / 10 ** s.dt)) * money;
            liq = 2 * (b / 10 ** s.dq) * money;
            deep = liq;
          } else {
            px = null;
          }
        }
      } else {
        const w = word(r[i]);
        const n = s.kind === 'v3' ? [word(r[i + 1]), word(r[i + 2])] : null;
        i += s.kind === 'v3' ? 3 : 1;
        const sq = w === null ? null : w & ((1n << 160n) - 1n);
        if (sq) {
          const v = (Number(sq) / Q96) ** 2;
          px = (s.first ? v : 1 / v) * 10 ** (s.dt - s.dq) * money;
          if (n && n[0] !== null && n[1] !== null) {
            liq = (Number(n[0]) / 10 ** s.dt) * px + (Number(n[1]) / 10 ** s.dq) * money;
            deep = 2 * (Number(n[1]) / 10 ** s.dq) * money;
          }
        }
      }
      if (!(px > 0) || !Number.isFinite(px)) continue;
      if (!s.sure) {
        /* the first time, it has to agree with what DexScreener says of this pool: some exchanges count in their own way */ if (
          x.px &&
          near(px, x.px, 1.2)
        )
          s.sure = true;
        else {
          s.doubts = (s.doubts || 0) + 1;
          if (s.doubts >= 6) s.kind = null;
          continue;
        }
      }
      out.set(x.a, { usd: px, liq, at: t, sure: true /* written in the pool itself */, dry: deep !== null && deep < DRY });
    }
    return out;
  }
  let last = 0;
  let shut = 0;
  async function solana(list) {
    const out = new Map();
    if (now() < shut) return out;
    const gap = 2000 - (now() - last);
    if (gap > 0)
      await new Promise((r) => {
        setTimeout(r, gap);
      });
    const ids = list.slice(0, 50).map((x) => x.a);
    last = now();
    const r = await fetchImpl(`${jup}?ids=${ids.join(',')}`, {
      signal: AbortSignal.timeout(6000),
      headers: { Accept: 'application/json' },
    });
    if (r.status === 429) {
      shut = now() + 10_000;
      return out;
    }
    if (!r.ok) throw new Error(`http ${r.status}`);
    const j = await r.json();
    for (const a of ids) {
      const x = j && j[a];
      if (!x) continue;
      const liq = Number(x.liquidity);
      const dry = x.liquidity !== undefined && x.liquidity !== null && Number.isFinite(liq) && liq < DRY;
      /* Jupiter gives no price then, and says how little is left */ if (dry)
        out.set(a, { usd: Number(x.usdPrice) || 0, liq: 0, at: last, dry });
      else if (Number(x.usdPrice) > 0) out.set(a, { usd: Number(x.usdPrice), liq: liq > 0 ? liq : null, at: last });
    }
    return out;
  }
  return { read, shape, shapes };
}
module.exports = { makePulse, MANAGER, WRAP };
