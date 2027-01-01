'use strict';
// The rules of a bot, played on the past by the same code as the bot itself (public/js/tradebotlib.js): what it refuses, how much it puts, when it sells, what each trade costs.
//   - Small tokens: what was seen on Solana and on Robinhood Chain from 27 November 2026 on, each token followed for one hour. Large ones: 200 days of hourly prices of those that are large today.
//   - It flatters: our first settings were chosen on this very past, the large tokens that died are not in it, and nobody else was there to buy before us. The page says it beside the result.
//   - What the past does not know is not checked, and is given back (unread), so that the page can say it.
// The file past.bin.gz is made by tools/tradebots/pack.js. It holds numbers only: no address, no name.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const L = require('../../public/js/tradebotlib');
const { HOUR, DAY } = L;
const TYPES = { Uint8Array, Uint16Array, Uint32Array, Int16Array, Float32Array, Float64Array };
const known = (x) => (Number.isNaN(x) ? null : x);
const LONGEST = 60 * 24; /* hours that a large token is followed when no end is asked */
/** rules that the past cannot check, for the small and for the large ones */ const BLIND = {
  small: ['volMin', 'up', 'upMax', 'calm', 'fell', 'flow', 'mark', 'locked'],
  large: ['size', 'ageMin', 'ageMax', 'holders', 'top10', 'dev', 'bundle', 'tax', 'mark', 'locked', 'links', 'smart'],
};

function makePast({ file = path.join(__dirname, 'past.bin.gz') } = {}) {
  let P = null; /** read once, the first time that somebody asks */
  function read() {
    if (P) return P;
    const b = zlib.gunzipSync(fs.readFileSync(file));
    const n = b.readUInt32LE(0);
    const head = JSON.parse(b.subarray(4, 4 + n));
    const from = 4 + n;
    const body = new Uint8Array(b.subarray(from)).buffer;
    /* a copy, so that each list begins where the machine wants it */ P = {
      ...head,
      of: Object.fromEntries(Object.entries(head.parts).map(([k, [t, at, len]]) => [k, new TYPES[t](body, at, len)])),
    };
    return P;
  }
  let about = null;
  try {
    about = read().about;
  } catch {
    P = null;
  }

  /** the trades of a bot that meets these tokens one after the other. want: (take) => void, calls take(r, at, bars) in the order of time */
  function live(kind, o, want, soft) {
    const b = { cash: L.PAPER, open: [], buys: [], ends: [], had: new Map() };
    const out = [];
    let worst = L.PAPER;
    const settle = (at) => {
      b.open.sort((x, y) => x.end - y.end);
      while (b.open.length && b.open[0].end <= at) {
        const d = b.open.shift();
        b.cash += d.usd * (1 + d.pct / 100);
        b.ends.push({ at: d.end, usd: (d.usd * d.pct) / 100 });
        b.had.set(d.a, d.end);
      }
    };
    want((r, at, bars) => {
      settle(at);
      const no = L.refuse(soft, r, at, kind, true);
      if (no) return;
      const since = at - DAY;
      b.buys = b.buys.filter((x) => x.at > since);
      b.ends = b.ends.filter((x) => x.at > since);
      const sum = b.ends.reduce((n, x) => n + x.usd, 0);
      const p = L.purse(
        o,
        r,
        {
          cash: b.cash,
          open: b.open.length,
          spent: b.buys.reduce((n, x) => n + x.usd, 0),
          lost: Math.max(0, -sum),
          last: b.had.get(r.a) || 0,
          has: b.open.some((d) => d.a === r.a),
        },
        at
      );
      if (p.why) return;
      const z = L.replay(o, bars(), { usd: p.usd, liq: r.liq, tax: r.tax || 0, net: r.c === 1 ? 0.5 : 0.02 });
      if (!z) return;
      b.cash -= p.usd;
      b.buys.push({ at, usd: p.usd });
      const d = { a: r.a, at, end: at + z.hours * HOUR, usd: p.usd, pct: z.pct, why: z.why };
      b.open.push(d);
      out.push(d);
      worst = Math.min(worst, b.cash + b.open.reduce((n, x) => n + x.usd, 0));
    });
    settle(Infinity);
    return { out, cash: b.cash, worst };
  }

  function play(kind, o) {
    const p = read();
    const A = p.of;
    const large = kind === 'careful';
    const blind = BLIND[large ? 'large' : 'small'];
    const soft = { ...o, never: [], only: [], h0: 0, h1: 0, ...Object.fromEntries(blind.map((k) => [k, k === 'tax' ? 100 : 0])) };
    if (o.h0 !== o.h1) Object.assign(soft, { h0: o.h0, h1: o.h1, tz: o.tz });
    const px = (x) => 2 ** (x / p.Q);
    let run;
    if (!large) {
      const col = (k) => A[`s.${k}`];
      const C = Object.fromEntries(
        [
          'at',
          'c',
          'tok',
          'place',
          'cap',
          'liq',
          'size',
          'age',
          'hold',
          'top10',
          'dev',
          'bundle',
          'tax',
          'smart',
          'links',
          'from',
          'dt',
          'h',
          'l',
          'p',
        ].map((k) => [k, col(k)])
      );
      run = live(
        kind,
        o,
        (take) => {
          for (let i = 0; i < p.n; i += 1) {
            const at = C.at[i] * 1000;
            const age = known(C.age[i]);
            const r = {
              c: C.c[i],
              a: `t${C.tok[i]}`,
              usd: 1,
              cap: C.cap[i],
              liq: C.liq[i],
              born: age === null ? null : at - age * HOUR,
              rank: C.place[i],
              hold: known(C.hold[i]),
              top10: known(C.top10[i]),
              dev: known(C.dev[i]),
              bundle: known(C.bundle[i]),
              tax: C.tax[i],
              smart: C.smart[i],
              links: C.links[i],
              tx: { m5: [8, 0] },
              vol: { m5: C.size[i] * 8 },
              ch: {},
            };
            take(r, at, () => {
              const bars = [];
              for (let k = C.from[i]; k < C.from[i + 1]; k += 1) bars.push([C.at[i] + C.dt[k] * 60, px(C.h[k]), px(C.l[k]), px(C.p[k])]);
              return bars;
            });
          }
        },
        soft
      );
    } else {
      const { N, H, t0 } = p;
      const [h, l, c, v] = ['h', 'l', 'p', 'v'].map((k) => A[`b.${k}`]);
      const none = -32768;
      const sum = new Float64Array(N);
      const traded = (x) => 2 ** (x / 2000) - 1;
      const span = o.hold ? Math.ceil(o.hold) + 1 : LONGEST;
      run = live(
        kind,
        o,
        (take) => {
          for (let j = 0; j < H - 2; j += 1) {
            for (let i = 0; i < N; i += 1) {
              sum[i] += traded(v[i * H + j]);
              if (j >= 24) sum[i] -= traded(v[i * H + j - 24]);
            }
            if (j < 24) continue;
            const there = [];
            for (let i = 0; i < N; i += 1) {
              const a = c[i * H + j];
              const b = c[i * H + j - 24];
              if (a !== none && b !== none) there.push([i, (px(a - b) - 1) * 100]);
            }
            there.sort((x, y) => x[1] - y[1]);
            for (let k = 0; k < there.length; k += 1) {
              const [i, h24] = there[k];
              const rank = (k / there.length) * 100;
              if (rank > o.pick && o.pick < 100) break;
              if (o.fell && h24 > -o.fell) break;
              const at = (t0 + (j + 1) * 3600) * 1000;
              /* the close of an hour is known at its end */ const r = {
                c: A['b.c'][i],
                a: `b${i}`,
                usd: 1,
                cap: A['b.cap'][i] * px(c[i * H + j]),
                liq: A['b.liq'][i],
                born: 1,
                rank,
                vol: { h24: sum[i] },
                ch: { h1: j && c[i * H + j - 1] !== none ? (px(c[i * H + j] - c[i * H + j - 1]) - 1) * 100 : null, h24 },
                tx: {},
              };
              take(r, at, () => {
                const e = Math.min(H, j + span + 1);
                const bars = [];
                for (let q = j; q < e; q += 1) bars.push([t0 + (q + 1) * 3600, px(h[i * H + q]), px(l[i * H + q]), px(c[i * H + q])]);
                return bars;
              });
            }
          }
        },
        soft
      );
    }
    const t = run.out;
    const n = t.length;
    const from = large ? p.about.large.from : p.about.from;
    const to = large ? p.about.large.to : p.about.to;
    const pct = t.map((x) => x.pct).sort((x, y) => x - y);
    const mean = (l) => (l.length ? l.reduce((s, x) => s + x.pct, 0) / l.length : null);
    // the same thing for each part of the period: months for the large ones, weeks for the small ones
    const size = large ? 30 * DAY : 7 * DAY;
    const parts = [];
    for (let a = from; a < to; a += size) {
      const l = t.filter((x) => x.at >= a && x.at < a + size);
      parts.push({ at: a, n: l.length, avg: l.length ? L.round(mean(l), 4) : null });
    }
    const ends = [...t].sort((x, y) => x.end - y.end);
    let money = L.PAPER;
    const curve = [[from, money]];
    const gap = Math.max(1, Math.ceil(n / 160));
    ends.forEach((x, i) => {
      money += (x.usd * x.pct) / 100;
      if (i % gap === 0 || i === n - 1) curve.push([x.end, L.round(money, 7)]);
    });
    const unread = blind
      .filter((k) => (k === 'tax' ? false : k === 'locked' ? false : o[k] > 0))
      .concat(o.never.length ? ['never'] : [], o.only.length ? ['only'] : []);
    return {
      large,
      seen: large ? p.about.large.n : p.about.looks,
      tokens: large ? p.about.large.n : p.about.tokens,
      from,
      to,
      n,
      won: t.filter((x) => x.pct > 0).length,
      avg: n ? L.round(mean(t), 4) : null,
      mid: n ? L.round(pct[n >> 1], 4) : null,
      best: n ? L.round(pct[n - 1], 4) : null,
      worst: n ? L.round(pct[0], 4) : null,
      put: L.PAPER,
      end: L.round(run.cash, 7),
      parts,
      curve,
      unread,
      short: !large && (!o.hold || o.hold > 1),
    };
  }
  /** the three kinds with our first settings: for the public page. Counted once */
  let first = null;
  const ours = () => {
    if (!about) return null;
    first =
      first ||
      Object.fromEntries(
        L.KINDS.map((k) => {
          const { curve, ...x } = play(k, L.first(k));
          void curve;
          return [k, x];
        })
      );
    return first;
  };
  return { about, play, ours };
}
module.exports = { makePast, BLIND };
