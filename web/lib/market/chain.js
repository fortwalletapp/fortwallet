'use strict';
// The exchanges of a token, read on the blockchain itself: each purchase and each sale in its deepest pool, a second or two after it happens. Candles are made from them, of any length.
// Only where the node of the network answers wide questions about events: Robinhood Chain. Uniswap v2, v3 and v4, against the coin of the network or a dollar.
//   - The price is the one that the pool shows after each exchange (v3, v4), or the one really paid (v2). In dollars with the price of the coin at that hour.
//   - Nothing is kept but numbers, in memory, for the tokens that somebody looks at.
const { AbiCoder, id: hashOf } = require('ethers');
const { V4 } = require('../trap');
const coder = AbiCoder.defaultAbiCoder();
const low = (a) => String(a || '').toLowerCase();
const Z = `0x${'0'.repeat(40)}`;
const EVENTS = {
  v2: hashOf('Swap(address,uint256,uint256,uint256,uint256,address)'),
  v3: hashOf('Swap(address,address,int256,int256,uint160,uint128,int24)'),
  v3p: hashOf('Swap(address,address,int256,int256,uint160,uint128,int24,uint128,uint128)'),
  v4: hashOf('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'),
};
const OPENED = hashOf('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)');
const REACH = 10_000_000;
const MOST = 30_000;
const POOLS = 40;
const Q96 = 2 ** 96;
const hex = (n) => `0x${Math.max(0, n).toString(16)}`;
const abs = (x) => (x < 0n ? -x : x);

/** one event -> { b: its block, px: money for one token, q: money, n: tokens, sell, hash }. pool: { kind, first: is the token the first of the two, dt, dq: decimals of the token and of the money } */
function readSwap(l, pool) {
  let a;
  let b;
  let px = null; // a, b: what the pool received of each (+) or gave (-)
  if (l.topics[0] === EVENTS.v2) {
    const [i0, i1, o0, o1] = coder.decode(['uint256', 'uint256', 'uint256', 'uint256'], l.data);
    a = i0 - o0;
    b = i1 - o1;
  } else if (l.topics[0] === EVENTS.v4) {
    const [x, y, sqrt] = coder.decode(['int128', 'int128', 'uint160'], l.data);
    a = -x;
    b = -y;
    px = Number(sqrt) / Q96;
  } // there, a plus is what the trader receives
  else {
    const [x, y, sqrt] = coder.decode(['int256', 'int256', 'uint160'], l.data);
    a = x;
    b = y;
    px = Number(sqrt) / Q96;
  }
  const [t, m] = pool.first ? [a, b] : [b, a];
  const n = Number(abs(t)) / 10 ** pool.dt;
  const q = Number(abs(m)) / 10 ** pool.dq;
  if (!(n > 0) || !(q > 0)) return null;
  if (px !== null) {
    const raw = px * px;
    px = (pool.first ? raw : 1 / raw) * 10 ** (pool.dt - pool.dq);
  } else px = q / n;
  return Number.isFinite(px) && px > 0 ? { b: Number(l.blockNumber), at: 0, px, q, n, sell: t > 0n, hash: l.transactionHash } : null;
}
/** exchanges, the oldest first -> [[second, open, high, low, close, dollars]]. A candle opens where the last one closed */
function toCandles(list, size, usdAt) {
  const out = [];
  let c = null;
  let last = null;
  for (const x of list) {
    const k = usdAt(x.at);
    if (!(k > 0)) continue;
    const p = x.px * k;
    const v = x.q * k;
    const s = Math.floor(x.at / 1000 / size) * size;
    if (!c || c[0] !== s) {
      const o = last ?? p;
      c = [s, o, Math.max(o, p), Math.min(o, p), p, v];
      out.push(c);
    } else {
      c[2] = Math.max(c[2], p);
      c[3] = Math.min(c[3], p);
      c[4] = p;
      c[5] += v;
    }
    last = p;
  }
  return out;
}

function makeChain({
  call,
  chainById,
  coinAt /* async (network) -> f(moment) -> dollars for one coin */,
  stable = () => false,
  now = () => Date.now(),
  every = 1400,
}) {
  // the events do not say their hour: some blocks are asked for theirs, and the ones between two of them are placed in proportion
  const clocks = new Map();
  const clockOf = (id) => clocks.get(id) || clocks.set(id, []).get(id);
  function pin(id, b, t) {
    const l = clockOf(id);
    let i = l.length;
    while (i > 0 && l[i - 1][0] > b) i -= 1;
    if (i > 0 && l[i - 1][0] === b) return;
    l.splice(i, 0, [b, t]);
    if (l.length > 6000) l.splice(0, l.length, ...l.filter((x, k) => k % 2 === 0 || k > 5000));
  }
  function hour(id, b) {
    const l = clockOf(id);
    if (!l.length) return 0;
    let lo = 0;
    let hi = l.length - 1;
    if (b <= l[0][0]) return l[0][1] - (l[0][0] - b) * nets[id].ms;
    if (b >= l[hi][0]) return l[hi][1] + (b - l[hi][0]) * nets[id].ms;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (l[m][0] <= b) lo = m;
      else hi = m;
    }
    const [b0, t0] = l[lo];
    const [b1, t1] = l[hi];
    return Math.round(t0 + ((t1 - t0) * (b - b0)) / (b1 - b0));
  }
  const blockAt = async (c, b) => {
    const x = await call(c, 'eth_getBlockByNumber', [b === 'latest' ? b : hex(b), false], 8000);
    if (!x || !x.number) throw new Error('no block');
    const n = Number(x.number);
    pin(c.id, n, Number(x.timestamp) * 1000);
    return n;
  };
  async function dated(c, list, many = 32) {
    const bs = [...new Set(list.map((x) => x.b))];
    const pick = bs.length <= many ? bs : Array.from({ length: many }, (_, i) => bs[Math.round((i * (bs.length - 1)) / (many - 1))]);
    const have = new Set(clockOf(c.id).map((x) => x[0]));
    const ask = pick.filter((b) => !have.has(b));
    let k = 0;
    await Promise.all(
      Array.from({ length: Math.min(6, ask.length) }, async () => {
        while (k < ask.length) {
          const b = ask[k];
          k += 1;
          await blockAt(c, b).catch(() => {});
        }
      })
    );
    for (const x of list) x.at = hour(c.id, x.b);
    return list;
  }
  const pools = new Map();
  const nets = V4;
  const covers = (id) => !!nets[id] && !!chainById(id);
  const word = async (c, to, data) => {
    const r = await call(c, 'eth_call', [{ to, data }, 'latest'], 8000);
    return r && r.length >= 66 ? r : null;
  };
  const addr = (w) => low(`0x${w.slice(26, 66)}`);
  const digits = new Map();
  async function decimals(c, token) {
    if (nets[c.id].coins.includes(token)) return 18;
    const k = `${c.id}|${token}`;
    if (!digits.has(k)) {
      const w = await word(c, token, '0x313ce567');
      const n = w ? Number(BigInt(w.slice(0, 66))) : NaN;
      if (!Number.isInteger(n) || n < 0 || n > 36) throw new Error('no decimals');
      digits.set(k, n);
    }
    return digits.get(k);
  }
  /** the pool that DexScreener names, as we need it: which side is the token, and what it trades against */
  async function open(c, token, h) {
    const n = nets[c.id];
    const at = low(h.pool.at);
    const four = /^0x[0-9a-f]{64}$/.test(at);
    let sides;
    let first = null;
    const head = await blockAt(c, 'latest');
    const guess = head - Math.round((now() - (h.pool.born || now())) / n.ms);
    if (four) {
      for (const o of [0, -1, -2, 1, -3]) {
        const from = Math.max(0, guess + o * REACH - REACH / 2);
        if (from > head || guess + o * REACH + REACH / 2 < 0) continue;
        const [l] = await call(
          c,
          'eth_getLogs',
          [{ address: n.manager, topics: [OPENED, at], fromBlock: hex(from), toBlock: hex(Math.min(head, from + REACH - 1)) }],
          12000
        );
        if (l) {
          sides = [low(`0x${l.topics[2].slice(26)}`), low(`0x${l.topics[3].slice(26)}`)];
          first = Number(l.blockNumber);
          break;
        }
      }
      if (!sides) throw new Error('unknown pool');
    } else {
      const [a, b] = await Promise.all([word(c, at, '0x0dfe1681'), word(c, at, '0xd21220a7')]);
      if (!a || !b) throw new Error('not a pool');
      sides = [addr(a), addr(b)];
    }
    const i = sides.indexOf(token);
    if (i < 0) throw new Error('another token');
    const money = sides[1 - i];
    const kind = n.coins.includes(money) || money === Z ? 'coin' : stable(c.id, money) ? 'usd' : null;
    if (!kind) throw new Error('against something else');
    const [dt, dq] = await Promise.all([decimals(c, token), decimals(c, money)]);
    return {
      id: at,
      first: i === 0,
      dt,
      dq,
      money: kind,
      filter: four ? { address: n.manager, topics: [EVENTS.v4, at] } : { address: at, topics: [[EVENTS.v2, EVENTS.v3, EVENTS.v3p]] },
      head,
      birth: first ?? Math.max(0, guess - 200_000),
      list: [],
      from: head + 1,
      to: head,
      whole: false,
      at: 0,
      used: now(),
    };
  }
  const read = async (c, p, from, to) => {
    const l = await call(c, 'eth_getLogs', [{ ...p.filter, fromBlock: hex(from), toBlock: hex(to) }], 15000);
    const out = [];
    for (const x of l) {
      if (x.removed) continue;
      const s = readSwap(x, p);
      if (s) out.push(s);
    }
    return dated(c, out, to - from > 400_000 ? 32 : 6);
  };
  /** further into the past, by windows that the node accepts: until there is enough, or until the birth of the pool */
  async function back(c, p, since, want) {
    let size = p.size || Math.min(REACH, Math.max(50_000, p.from - p.birth));
    for (let k = 0; k < 14 && !p.whole; k += 1) {
      if (p.list.length >= MOST || (p.list.length >= want && p.list.length && p.list[0].at <= since)) break;
      const to = p.from - 1;
      const from = Math.max(p.birth, to - size + 1);
      if (to < p.birth) {
        p.whole = true;
        break;
      }
      try {
        const l = await read(c, p, from, to);
        p.list = l.concat(p.list);
        p.from = from;
        if (from <= p.birth) p.whole = true;
        p.size = l.length < 1500 ? Math.min(REACH, size * 4) : size;
        size = p.size;
      } catch (e) {
        if (size <= 2000) throw e;
        size = Math.floor(size / 5);
        p.size = size;
      }
    }
  }
  const jobs = new Map();
  /** the exchanges of a token, up to date. since: how far back somebody needs them (a moment), want: how many at least */
  function feed(id, token, h, since = now() - 86_400_000, want = 60) {
    const k = `${id}|${token}`;
    if (jobs.has(k)) return jobs.get(k);
    const job = (async () => {
      const c = chainById(id);
      let p = pools.get(k);
      if (p && p.id !== low(h.pool.at)) p = null; // its deepest pool is another one now
      if (!p) {
        p = await open(c, token, h);
        if (pools.size >= POOLS) {
          const old = [...pools].sort((a, b) => a[1].used - b[1].used)[0];
          pools.delete(old[0]);
        }
        pools.set(k, p);
      }
      p.used = now();
      p.usd = p.money === 'usd' ? () => 1 : await coinAt(c);
      if (now() - p.at >= every && p.to) {
        const head = p.at ? await blockAt(c, 'latest') : p.head;
        if (head > p.to) {
          const from = Math.max(p.to + 1, head - 200_000);
          if (from > p.to + 1) {
            p.list = [];
            p.from = from;
            p.whole = false;
          }
          const l = await read(c, p, from, head);
          p.list.push(...l);
          p.to = head;
          if (p.list.length > MOST * 1.2) {
            p.list = p.list.slice(-MOST);
            p.whole = false;
            p.from = p.to;
          }
        }
        p.at = now();
      }
      if (!p.whole && (p.list.length < want || !p.list.length || p.list[0].at > since)) await back(c, p, since, want);
      return p;
    })().finally(() => jobs.delete(k));
    jobs.set(k, job);
    return job;
  }
  async function candles(id, token, h, size, before = 0) {
    const end = before ? before * 1000 : now();
    const p = await feed(id, token, h, end - size * 1000 * 500, 200);
    const l = before ? p.list.filter((x) => x.at < end) : p.list;
    return { list: toCandles(l, size, p.usd).slice(-500), whole: p.whole };
  }
  async function tape(id, token, h) {
    const p = await feed(id, token, h, now() - 6 * 3_600_000, 40);
    return p.list
      .slice(-100)
      .reverse()
      .map((x) => {
        const k = p.usd(x.at);
        return { at: x.at, sell: x.sell, usd: x.q * k, n: x.n, px: x.px * k, hash: x.hash };
      })
      .filter((x) => x.px > 0);
  }
  return {
    covers,
    candles,
    tape,
    feed,
    /** gives its hour to each event that has a block: { b } -> { b, at } */ dates: (id, list) => dated(chainById(id), list),
    pace: (id) => nets[id].ms,
    size: () => pools.size,
  };
}
module.exports = { makeChain, readSwap, toCandles, EVENTS };
