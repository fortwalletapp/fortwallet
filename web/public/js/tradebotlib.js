'use strict';
// The token bots: what one can ask of them, what they buy, when they sell, and what a trade really costs. No network, no clock and no state here: the page (which shows the settings and plays them on
// the past), the server (which runs the bots, lib/tradebots) and the tests share this file, so that a bot does what its page says.
//   - Three kinds. "careful": large and old tokens only, bought after a fall. "balanced": the best 2 % of the small tokens that were just born. "bold": the best 5 %, with a little less money in their pools. Each one starts with settings that
//     its owner changes as they like, within bounds checked here for the page and for the server.
//   - What is not known is never taken for good news: a careful bot refuses, the others refuse when it is about being able to sell.
//   - A trade of the past or of a test costs what a real one costs: it moves the price of its pool, the pool and Fort Wallet take their part, the network too, and it is made at the price that comes after
//     the decision, never at the one that decided.
(function (root, make) {
  const v = make();
  if (typeof module === 'object' && module.exports) module.exports = v;
  else root.FWTrader = v;
})(typeof self === 'undefined' ? this : self, () => {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const KINDS = ['careful', 'balanced', 'bold'];
  /** Robinhood Chain, Base, Ethereum, Solana */ const NETS = [4663, 8453, 1, 501];
  const FEE = 0.005;
  /* ours, on each purchase and on each sale */ const PAPER = 1000;
  /* dollars: what a test begins with */ const LEAST = 2; /* dollars: the smallest purchase */
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ok = (x) => x !== null && x !== undefined && Number.isFinite(x);
  const round = (x, n = 4) => Number(Number(x).toPrecision(n));

  // ================================================================ the settings
  /** key: [group, kind of number, the least, the most, careful, balanced, bold]. usd, pct (percent), int, h (hours), x (times), yes. Zero means "no limit" where the group of `NONE` says so.
   *  Where the three first values come from: 50,194 looks at 30,705 small tokens of Solana and Robinhood Chain from 27 November 2026 to 1 January 2027, each one followed for an hour, and 200 days of hourly
   *  prices of 50 large tokens (tools/tradebots). What was seen there, every cost paid: a token bought at random loses 10 %. A model that learns on many looks does no better from one week to the next
   *  than one simple look: how large the purchases are, without a crowd of tiny ones. It lives fifteen minutes. And it was seen on newborns: three tokens out of four had less than thirteen minutes when they
   *  were looked at. In their first night (2 January 2027) the bots met old ones in the lists of the day, bought them, and lost what the trades cost: so the small kinds only take a token in its first half
   *  hour, with $23K or $25K in its pool (between $15K and $23K, that past made nothing). A stop close to the price sells just before the price comes back: it is wide, and is there
   *  for the worst only. The holders, the ten largest wallets, the links: asking for them changed nothing or did harm, so nothing is asked at first. The large ones pay when they are bought after a fall
   *  of a day, not when they rise, and sold within three days. All of it is the past of a few months, chosen on that same past: see web/lib/tradebots/past.js for what it says today */
  const ASK = {
    per: ['money', 'usd', LEAST, 5000, 50, 25, 15],
    open: ['money', 'int', 1, 25, 6, 6, 8],
    day: ['money', 'usd', 0, 50000, 300, 500, 400],
    loss: ['money', 'usd', 0, 50000, 150, 150, 120],
    again: ['money', 'h', 0, 720, 24, 12, 12],
    pick: ['what', 'pct', 0.1, 100, 30, 2, 5],
    size: ['what', 'usd', 0, 100000, 0, 100, 100],
    fell: ['what', 'pct', 0, 95, 12, 0, 0],
    capMin: ['what', 'usd', 0, 1e11, 20e6, 20e3, 20e3],
    capMax: ['what', 'usd', 0, 1e11, 0, 3e6, 3e6],
    liqMin: ['what', 'usd', 1000, 1e9, 600e3, 25e3, 23e3],
    volMin: ['what', 'usd', 0, 1e10, 250e3, 0, 0],
    ageMin: ['what', 'h', 0, 87600, 720, 0, 0],
    ageMax: ['what', 'h', 0, 87600, 0, 0.5, 0.5],
    holders: ['what', 'int', 0, 1e7, 1000, 0, 0],
    top10: ['what', 'pct', 0, 100, 0, 0, 0],
    dev: ['what', 'pct', 0, 100, 0, 0, 0],
    bundle: ['what', 'pct', 0, 100, 0, 0, 0],
    tax: ['what', 'pct', 0, 20, 0, 2, 5],
    calm: ['what', 'pct', 0, 1000, 50, 0, 0],
    up: ['what', 'pct', -50, 500, 0, 0, 0],
    upMax: ['what', 'pct', 0, 5000, 0, 0, 0],
    flow: ['what', 'x', 0, 10, 0, 0, 0],
    locked: ['what', 'yes', 0, 1, 1, 1, 1],
    links: ['what', 'yes', 0, 1, 0, 0, 0],
    mark: ['what', 'int', 0, 95, 50, 0, 0],
    smart: ['what', 'int', 0, 50, 0, 0, 0],
    t1: ['sell', 'pct', 0, 100000, 20, 100, 100],
    s1: ['sell', 'pct', 0, 100, 50, 50, 50],
    t2: ['sell', 'pct', 0, 100000, 0, 0, 0],
    s2: ['sell', 'pct', 0, 100, 50, 50, 50],
    t3: ['sell', 'pct', 0, 100000, 0, 0, 0],
    s3: ['sell', 'pct', 0, 100, 50, 50, 50],
    stop: ['sell', 'pct', 1, 95, 50, 60, 60],
    from: ['sell', 'pct', 0, 100000, 0, 0, 0],
    trail: ['sell', 'pct', 0, 95, 0, 0, 0],
    safe: ['sell', 'yes', 0, 1, 0, 0, 0],
    hold: ['sell', 'h', 0, 8760, 72, 0.25, 0.2],
    flat: ['sell', 'h', 0, 8760, 0, 0, 0],
    drop: ['sell', 'pct', 0, 95, 40, 50, 50],
    slip: ['how', 'pct', 0.1, 50, 1.5, 12, 20],
    share: ['how', 'pct', 0.05, 5, 0.3, 0.8, 1.5],
    tip: ['how', 'int', 0, 2, 0, 1, 2],
    h0: ['how', 'int', 0, 23, 0, 0, 0],
    h1: ['how', 'int', 0, 23, 0, 0, 0],
  };
  /** where each kind begins: what the past covers. On Robinhood Chain the rules of the small ones lost in it, and it says nothing of Base and Ethereum: whoever wants them adds them */ const PLACES =
    { careful: NETS, balanced: [501], bold: [501] };
  /** zero means "no limit" for these ones */ const NONE = new Set([
    'day',
    'loss',
    'size',
    'fell',
    'capMin',
    'capMax',
    'volMin',
    'ageMin',
    'ageMax',
    'holders',
    'top10',
    'dev',
    'bundle',
    'calm',
    'up',
    'upMax',
    'flow',
    'smart',
    'mark',
    't1',
    't2',
    't3',
    'from',
    'trail',
    'hold',
    'flat',
    'drop',
  ]);
  const okAddress = (a) => /^0x[0-9a-fA-F]{40}$/.test(a) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
  const low = (a) => (/^0x/i.test(a) ? a.toLowerCase() : a);
  const first = (kind) => {
    const i = KINDS.indexOf(kind);
    if (i < 0) throw new Error('kind');
    return { nets: [...PLACES[kind]], ...Object.fromEntries(Object.entries(ASK).map(([k, a]) => [k, a[4 + i]])), never: [], only: [] };
  };
  /** what somebody asks, put in order: { opts } or { why: the setting that is wrong }. What is missing takes the value of its kind */
  function check(kind, ask = {}) {
    if (!KINDS.includes(kind) || !ask || typeof ask !== 'object') return { why: 'kind' };
    const d = first(kind);
    const o = {};
    const nets = [...new Set((Array.isArray(ask.nets) ? ask.nets : d.nets).map(Number))].filter((n) => NETS.includes(n));
    if (!nets.length) return { why: 'nets' };
    o.nets = NETS.filter((n) => nets.includes(n));
    for (const [k, [, type, lo, hi]] of Object.entries(ASK)) {
      const v = ask[k] === undefined || ask[k] === null || ask[k] === '' ? d[k] : Number(ask[k]);
      if (!Number.isFinite(v)) return { why: k };
      const x = type === 'int' || type === 'yes' ? Math.round(v) : v;
      if (!(NONE.has(k) && x === 0) && (x < lo || x > hi)) return { why: k };
      o[k] = type === 'int' || type === 'yes' ? x : round(x, 8);
    }
    for (const k of ['never', 'only']) {
      const l = Array.isArray(ask[k]) ? ask[k] : [];
      if (l.length > 200 || l.some((a) => typeof a !== 'string' || !okAddress(a.trim()))) return { why: k };
      o[k] = [...new Set(l.map((a) => low(a.trim())))];
    }
    // what cannot be true together
    if (o.capMax && o.capMax <= o.capMin) return { why: 'capMax' };
    if (o.ageMax && o.ageMax <= o.ageMin) return { why: 'ageMax' };
    if (o.upMax && o.upMax <= o.up) return { why: 'upMax' };
    if (o.calm && o.fell && o.calm <= o.fell) return { why: 'calm' };
    if (o.day && o.day < o.per) return { why: 'day' };
    const t = [
      [o.t1, o.s1],
      [o.t2, o.s2],
      [o.t3, o.s3],
    ].filter(([a, b]) => a > 0 && b > 0);
    for (let i = 1; i < t.length; i += 1) if (t[i][0] <= t[i - 1][0]) return { why: `t${i + 1}` };
    if (o.trail && !o.from) o.from = 0;
    return { opts: o };
  }

  // ================================================================ what it buys
  /** how large a trade was in the last five minutes, on average, in dollars. null: unknown, or too few of them to say */ const sizeOf = (
    r
  ) => {
    const [b, s] = (r.tx || {}).m5 || [0, 0];
    const v = (r.vol || {}).m5;
    return b + s >= 8 && v > 0 ? v / (b + s) : null;
  };
  /** how many hours old */ const ageOf = (r, now) => (r.born ? (now - r.born) / HOUR : null);
  /** why this bot does not want this token, or null. r: a line of the scan { c, a, usd, cap, liq, born, vol: { h24 }, ch: { h1, h24 }, tx: { h1: [bought, sold] }, hold, top10, dev, bundle, tax, trap, locked, links, smart, rank }. rank: 0 for the best token of the day, 100 for the last one */
  function refuse(o, r, now, kind = '', soft = false /* at first sight: what is not known yet is looked at later */) {
    const strict = kind === 'careful' && !soft;
    const miss = (x) => !ok(x);
    const age = ageOf(r, now);
    if (!o.nets.includes(r.c)) return 'nets';
    if (o.never.includes(low(r.a))) return 'never';
    if (o.only.length && !o.only.includes(low(r.a))) return 'only';
    if (o.h0 !== o.h1 && !awake(o, now)) return 'asleep';
    if (r.trap === true || r.bad) return 'trap';
    if (!(r.usd > 0)) return 'price';
    if (ok(r.rank) ? r.rank > o.pick : o.pick < 100) return 'pick';
    if (o.capMin && !(r.cap >= o.capMin)) return 'capMin';
    if (o.capMax && r.cap > o.capMax) return 'capMax';
    if (!(r.liq >= o.liqMin)) return 'liqMin';
    if (r.cap > 0 && r.liq > r.cap * 1.05) return 'odd'; /* more money in the pool than the token is worth: a decor */
    if (o.volMin && !((r.vol || {}).h24 >= o.volMin)) return 'volMin';
    if (o.ageMin && (miss(age) ? strict || o.ageMin >= 24 : age < o.ageMin)) return 'ageMin';
    if (o.ageMax && !miss(age) && age > o.ageMax) return 'ageMax';
    if (o.holders && (miss(r.hold) ? strict : r.hold < o.holders)) return 'holders';
    if (o.top10 && (miss(r.top10) ? false : r.top10 > o.top10)) return 'top10';
    if (o.dev && !miss(r.dev) && r.dev > o.dev) return 'dev';
    if (o.bundle && !miss(r.bundle) && r.bundle > o.bundle) return 'bundle';
    if (!miss(r.tax) && r.tax > o.tax) return 'tax';
    if (o.locked && r.locked === false) return 'locked';
    if (o.links && r.links === 0) return 'links';
    if (o.smart && !(r.smart >= o.smart)) return 'smart';
    if (o.mark && (miss(r.mark) ? !soft : r.mark < o.mark)) return 'mark'; /* whether it can be sold again is a part of this mark */
    const c = r.ch || {};
    if (o.calm && (miss(c.h24) ? strict : Math.abs(c.h24) > o.calm)) return 'calm';
    if (o.fell && !(ok(c.h24) && c.h24 <= -o.fell)) return 'fell';
    if (o.up && (ok(c.h1) ? c.h1 < o.up : strict)) return 'up';
    if (o.upMax && ok(c.h1) && c.h1 > o.upMax) return 'upMax';
    if (o.size && !(sizeOf(r) >= o.size)) return 'size';
    const [b, s] = (r.tx || {}).h1 || [0, 0];
    if (o.flow && (b + s < 4 ? strict : b < s * o.flow)) return 'flow';
    return null;
  }
  /** its hours of work, in the clock of its owner (tz: minutes to add to the universal time) */ const awake = (o, now) => {
    if (o.h0 === o.h1) return true;
    const h = Math.floor(((now + (o.tz || 0) * MIN) % DAY) / HOUR);
    return o.h0 < o.h1 ? h >= o.h0 && h < o.h1 : h >= o.h0 || h < o.h1;
  };
  /** how much it may put in this token now, in dollars, or why nothing. b: { cash, open, spent: bought in 24 hours, lost: lost in 24 hours, last: when it last had this token, has } */
  function purse(o, r, b, now) {
    if (b.has) return { why: 'has' };
    if (b.open >= o.open) return { why: 'open' };
    if (o.again && b.last && now - b.last < o.again * HOUR) return { why: 'again' };
    if (o.loss && b.lost >= o.loss) return { why: 'loss' };
    const most = Math.min(o.per, b.cash, o.day ? o.day - b.spent : Infinity, (r.liq * o.share) / 100);
    if (most < Math.min(LEAST, o.per)) return { why: b.cash < LEAST ? 'cash' : o.day && o.day - b.spent < LEAST ? 'day' : 'share' };
    return { usd: Math.floor(most * 100) / 100 };
  }

  // ================================================================ when it sells
  const gainOf = (p, px) => (px / p.px - 1) * 100;
  /** what to sell now. p: { px: what it paid for one, at, high: the highest since, liq: what the pool held then, left: 1 at first, hit: [t1, t2, t3 done] }. -> [{ part: of what is left, why }], in order. Nothing when the price is unknown */
  function exits(o, p, { px, liq, now }) {
    if (!(px > 0)) return [];
    const g = gainOf(p, px);
    const top = gainOf(p, Math.max(p.high || p.px, px));
    const all = (why) => [{ part: 1, why }];
    const hours = (now - p.at) / HOUR;
    if (o.drop && ok(liq) && p.liq > 0 && liq < p.liq * (1 - o.drop / 100)) return all('drop');
    if (g <= -o.stop) return all('stop');
    if (o.trail && top >= (o.from || 0) && top > 0 && px <= Math.max(p.high || p.px, px) * (1 - o.trail / 100)) return all('trail');
    if (o.safe && p.hit && p.hit.some(Boolean) && g <= 0) return all('safe');
    const out = [];
    [
      [o.t1, o.s1],
      [o.t2, o.s2],
      [o.t3, o.s3],
    ].forEach(([t, s], i) => {
      if (t > 0 && s > 0 && g >= t && !(p.hit || [])[i]) out.push({ part: s / 100, why: `t${i + 1}` });
    });
    if (out.length) return out;
    if (o.hold && hours >= o.hold) return all('hold');
    if (o.flat && hours >= o.flat && top < Math.max(5, (o.t1 || 20) / 3)) return all('flat');
    return [];
  }

  // ================================================================ what a trade costs
  /** what one pays to the pool itself: small pools take more */ const poolFee = (liq) => (liq >= 2e6 ? 0.003 : liq >= 3e5 ? 0.005 : 0.01);
  /** a purchase of so many dollars, all costs inside, in a pool that holds `liq` dollars (its two sides): { n: how many tokens, px: what one really cost, late: how much the price moved against it, in percent }. tax: of the token itself */
  function buy({ usd, px, liq, tax = 0, net = 0, fee = null }) {
    const into = Math.max(0, usd - net) * (1 - FEE) * (1 - (fee ?? poolFee(liq)));
    const side = Math.max(1, liq / 2);
    const n = (into / (px * (1 + into / side))) * (1 - tax / 100);
    return { n, px: n > 0 ? usd / n : Infinity, late: (into / side) * 100 };
  }
  /** a sale of so many tokens: { usd: what comes back, all costs paid } */
  function sell({ n, px, liq, tax = 0, net = 0, fee = null }) {
    const v = n * (1 - tax / 100) * px;
    const side = Math.max(1, liq / 2);
    const out = (v / (1 + v / side)) * (1 - (fee ?? poolFee(liq))) * (1 - FEE) - net;
    return { usd: Math.max(0, out), late: (v / side) * 100 };
  }

  // ================================================================ the same rules on the past
  /** a fall deeper than this under the line where one sells, inside one bar: the pool was emptied in a second, and nobody sells at the line */ const RUSH = 0.25;
  /** one token of the past: bars [[second, high, low, close, dollars traded]], bought at the close of the first one, sold by the rules. Inside a bar the worst comes first: the line under which it sells,
   *  then the targets, then the clock. -> { pct: what is won or lost, all costs paid, why, hours } */
  function replay(o, bars, { usd = 20, liq = 20_000, tax = 0, net = 0.02 } = {}) {
    if (!bars || bars.length < 2 || !(bars[0][3] > 0)) return null;
    const px = bars[0][3];
    const t0 = bars[0][0] * 1000;
    const b = buy({ usd, px, liq, tax, net });
    const e = b.px;
    /* what one of them really cost, everything inside: the gains are counted from there */ const p = {
      px: e,
      at: t0,
      high: px,
      liq,
      hit: [false, false, false],
    };
    let left = b.n;
    let got = 0;
    let why = 'end';
    let end = t0;
    /** a pool whose token loses its price loses its money too */ const pool = (x) => Math.max(500, liq * Math.sqrt(x / px));
    const out = (x, now, part, w) => {
      const n = left * part;
      got += sell({ n, px: x, liq: pool(x), tax, net }).usd;
      left -= n;
      why = w;
      end = now;
    };
    const steps = [
      [o.t1, o.s1],
      [o.t2, o.s2],
      [o.t3, o.s3],
    ];
    for (let i = 1; i < bars.length && left > 0; i += 1) {
      const [s, h, l, c] = bars[i];
      const now = s * 1000;
      const lines = [
        [e * (1 - o.stop / 100), 'stop'],
        [o.trail && p.high > e && gainOf(p, p.high) >= (o.from || 0) ? p.high * (1 - o.trail / 100) : 0, 'trail'],
        [o.safe && p.hit.some(Boolean) ? e : 0, 'safe'],
      ];
      const [line, w] = lines.reduce((a, x) => (x[0] > a[0] ? x : a));
      if (l <= line) {
        out(l < line * (1 - RUSH) ? l * 1.05 : line * 0.985, now, 1, w);
        break;
      }
      steps.forEach(([t, q], k) => {
        if (t > 0 && q > 0 && !p.hit[k] && left > 0 && h >= e * (1 + t / 100)) {
          out(e * (1 + t / 100), now, q / 100, `t${k + 1}`);
          p.hit[k] = true;
        }
      });
      p.high = Math.max(p.high, h);
      if (left < b.n * 1e-9) {
        left = 0;
        break;
      }
      const x = exits(o, p, { px: c, liq: null, now }).find((y) => y.part === 1 && !/^t\d/.test(y.why));
      if (x) {
        out(c, now, 1, x.why);
        left = 0;
        break;
      }
      end = now;
    }
    if (left > b.n * 1e-9 && why !== 'stop' && why !== 'trail' && why !== 'safe') {
      const last = bars[bars.length - 1];
      const w = why;
      out(last[3], last[0] * 1000, 1, w);
    }
    return { pct: (got / usd - 1) * 100, why, hours: (end - t0) / HOUR };
  }
  return {
    KINDS,
    NETS,
    PLACES,
    FEE,
    PAPER,
    LEAST,
    RUSH,
    ASK,
    NONE,
    sizeOf,
    first,
    check,
    refuse,
    purse,
    awake,
    exits,
    gainOf,
    buy,
    sell,
    poolFee,
    replay,
    ageOf,
    MIN,
    HOUR,
    DAY,
    round,
    clamp,
  };
});
