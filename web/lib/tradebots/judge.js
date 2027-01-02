'use strict';
// How good a token looks among those of the day: a mark, then its place. "The best 1 %" means: out of a hundred tokens of its network and of its size seen in the last 24 hours, ninety-nine have a lower mark.
//   - A small token: how large the purchases and the sales of the last five minutes are, without a crowd of tiny ones. Nothing else. Models that learn on everything one knows of a token were tried on
//     30,705 tokens of the past (tools/tradebots): what they found in one week was gone in the next, and this single look stood better (the numbers are in past.js).
//   - A large token: how much it fell in 24 hours. Large and old tokens often come back a part of the way; those that have just risen do not pay for the costs.
//   - A network is only compared with itself: a trade on Ethereum is always larger than one on Solana. A newborn is only compared with the newborns.
//   - A token gets its mark once, at its first look (index.js, weigh), then again six hours later. One that is read every few seconds always has a moment when it beats ninety-nine others: that moment is
//     its top, and the past that our rules come from looked at each token once.
//   - The mark is a guess, and most small tokens fall: this is why a bot has a size, a limit for the day and an hour when it leaves.
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ok = (x) => x !== null && x !== undefined && Number.isFinite(x);
const ln = (x) => (ok(x) && x >= 0 ? Math.log10(1 + x) : NaN);
const nn = (x) => (ok(x) ? x : NaN);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const SMALL = 3e6;
/* dollars: under it a token is small */ const YOUNG = 30 * MIN;
/* how long it is a newborn */ const FEW = { small: 150, large: 20 }; /* how many must have been seen before one says "the best" */

/** the mark of a small one: the average trade of five minutes (its logarithm), less what a crowd weighs. -1 when there are too few trades to say */
function mark(r) {
  const [b, s] = (r.tx || {}).m5 || [0, 0];
  const v = (r.vol || {}).m5;
  const n = b + s;
  return n >= 8 && v > 0 ? Math.log10(v / n) - Math.max(0, Math.log10(n) - 2.3) * 0.6 : -1;
}
/** the mark of a large one: what it lost in a day, in percent */ const dip = (r) => (ok((r.ch || {}).h24) ? -r.ch.h24 : NaN);
const young = (r, now) => ok(r.born) && r.born > 0 && now - r.born < YOUNG;
/** those that it is compared with. now: the moment of the look; without it, newborns are not set apart */ const group = (
  r,
  large,
  now = null
) => (large ? 'large' : `small:${r.c}:${r.cap >= SMALL ? 'm' : 's'}${now !== null && young(r, now) ? ':n' : ''}`);

/** what is known of a token at one moment, always in this order: kept with what it became, so that a better mark can be looked for later */
const LOOKS = [
  'cap',
  'liq',
  'deep',
  'age',
  'hold',
  'holdcap',
  'rug',
  'top10',
  'inside',
  'bundle',
  'dev',
  'snipe',
  'tax',
  'b5',
  's5',
  'flow5',
  'v5liq',
  'size5',
  'm1',
  'm5',
  'ath',
  'smart',
  'kol',
  'links',
  'rh',
  'sol',
];
function looks(r, now) {
  const [b, s] = (r.tx || {}).m5 || [NaN, NaN];
  const v = nn((r.vol || {}).m5);
  const c = r.ch || {};
  const cap = nn(r.cap);
  const liq = nn(r.liq);
  const age = r.born ? Math.max(0, now - r.born) / MIN : NaN;
  return [
    ln(cap),
    ln(liq),
    cap > 0 ? clamp(liq / cap, 0, 3) : NaN,
    ln(age),
    ln(r.hold),
    ok(r.hold) && cap > 0 ? ln(cap / Math.max(1, r.hold)) : NaN,
    nn(r.rug),
    nn(r.top10),
    nn(r.inside),
    nn(r.bundle),
    nn(r.dev),
    ln(r.snipe),
    nn(r.tax),
    ln(b),
    ln(s),
    b + s > 0 ? b / (b + s) : NaN,
    liq > 0 ? clamp(v / liq, 0, 20) : NaN,
    b + s > 0 ? ln(v / (b + s)) : NaN,
    ok(c.m1) ? clamp(c.m1, -100, 500) : NaN,
    ok(c.m5) ? clamp(c.m5, -100, 1000) : NaN,
    ok(r.ath) && cap > 0 ? clamp(cap / r.ath, 0, 1) : NaN,
    nn(r.smart),
    nn(r.kol),
    nn(r.links),
    r.c === 4663 ? 1 : 0,
    r.c === 501 ? 1 : 0,
  ];
}

function makeJudge({ now = () => Date.now() } = {}) {
  // the marks of the last 24 hours, one for each token: its last one
  const day = new Map();
  /* group -> Map(token -> { m, t }) */ const sorted = new Map();
  function note(k, g, m, t = now()) {
    if (!day.has(g)) day.set(g, new Map());
    const d = day.get(g);
    d.delete(k);
    d.set(k, { m, t });
    if (d.size > 20_000) d.delete(d.keys().next().value);
  }
  function list(g) {
    let s = sorted.get(g);
    if (!s) {
      s = { at: 0, l: [] };
      sorted.set(g, s);
    }
    const t = now();
    if (t - s.at > 5000 || s.at > t) {
      const d = day.get(g) || new Map();
      for (const [k, x] of d) {
        if (t - x.t <= DAY) break;
        d.delete(k);
      }
      s.l = Float64Array.from([...d.values()].map((x) => x.m)).sort();
      s.at = t;
    }
    return s.l;
  }
  /** its place: 0 for the best of the day, 100 for the last one. null: too few were seen to say */
  function rank(m, g) {
    const l = list(g);
    if (l.length < (g === 'large' ? FEW.large : FEW.small)) return null;
    let a = 0;
    let b = l.length;
    while (a < b) {
      const i = (a + b) >> 1;
      if (l[i] > m) b = i;
      else a = i + 1;
    }
    return ((l.length - a) / l.length) * 100;
  }
  const seen = (kind = 'small') => {
    let n = 0;
    for (const [g, d] of day) if (g.startsWith(kind)) n += d.size;
    return n;
  };
  return {
    mark,
    dip,
    group,
    young,
    looks,
    note,
    rank,
    seen,
    forget: () => {
      day.clear();
      sorted.clear();
    },
  };
}
module.exports = { makeJudge, mark, dip, group, young, looks, LOOKS, SMALL, YOUNG, FEW };
