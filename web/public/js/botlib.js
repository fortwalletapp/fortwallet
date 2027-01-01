'use strict';
// The automatic bots of Fort Perps: what they look at, what they decide, and what the same rules would have given in the past. No network and no state here: the page (which tests a bot on
// the past), the server (which runs it, lib/perps/engine.js) and the tests share this file, so that a bot does what its test did.
//   - Our own model ("fort"): it follows the trend of BTC, ETH and SOL, one decision a day. It comes from the owner's trading bot, where it was the best of six methods over six years of prices.
//     Its sums are those of the original, to the last digit (test/perps.test.js): never change them without doing the replay again (tools/perps-model.js).
//   - A bot of one's own ("own"): signals that vote, filters that must agree, then a stop, a target, a size and limits. Everything has bounds, checked here for the page and for the server.
//   - A decision is taken when a candle is finished, never on the one that is being drawn. What is written of the past counts the fees, the slippage and the funding, and when a candle touches
//     both the stop and the target, it is the stop that counts.
(function (root, make) {
  const v = make();
  if (typeof module === 'object' && module.exports) module.exports = v;
  else root.FWBot = v;
})(typeof self === 'undefined' ? this : self, () => {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const TF = { '15m': 15 * MIN, '1h': HOUR, '4h': 4 * HOUR, '1d': DAY };
  const day = (t) => Math.floor(t / DAY);
  const MAJORS = ['BTC', 'ETH', 'SOL'];
  const LEAST = 10.5;
  /* dollars: the smallest order, and a little more */ const PAPER = 1000; /* dollars: what a bot plays with before it has real money */
  const sum = (l) => l.reduce((a, b) => a + b, 0);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  // ================================================================ our model
  const RULE = { RISK: 0.011, CAP: 1, STOP_MIN: 0.06, STOP_MAX: 0.22, MIN_DAYS: 90, DAYS: 130, LIQ: 0.5 };
  const LOOKS = { standard: [14, 28, 56], fast: [7, 14, 28] };
  /** the closes of the finished days. null when yesterday is missing, or a day in the middle: nothing is decided on late or broken numbers */
  function closedDays(k, today) {
    const x = k.filter((b) => b.c > 0 && day(b.t) < today).sort((a, b) => a.t - b.t);
    if (x.length < RULE.MIN_DAYS || day(x[x.length - 1].t) !== today - 1) return null;
    for (let i = 1; i < x.length; i += 1) if (day(x[i].t) !== day(x[i - 1].t) + 1) return null;
    return x.map((b) => b.c);
  }
  /** how much it moves in a day: the squares of the changes, those of twenty days ago count for half */
  function daySigma(c, half = 20) {
    const a = 0.5 ** (1 / half);
    let s = 0;
    let w = 0;
    for (let i = 1; i < c.length; i += 1) {
      const r = c[i] / c[i - 1] - 1;
      s = a * s + (1 - a) * r * r;
      w = a * w + (1 - a);
    }
    return Math.max(0.01, Math.sqrt(s / Math.max(w, 1e-9)));
  }
  /** up (1), down (-1) or nothing (0): the price of today against three days of the past, the majority decides */
  function trend(c, speed) {
    if (c.length < RULE.MIN_DAYS) return 0;
    let s = 0;
    for (const n of LOOKS[speed]) s += Math.sign(c[c.length - 1] - c[c.length - 1 - n]);
    return Math.sign(s);
  }
  const stopPart = (sigma, k) => clamp(k * sigma, RULE.STOP_MIN, RULE.STOP_MAX);
  const exposure = (sigma, risk) => Math.min((RULE.RISK * risk) / Math.max(0.01, sigma), RULE.CAP);
  /** the highest leverage under `most` that keeps the forced closing twice as far as the stop */
  const safeLev = (stop, most, coinMax) => {
    for (let l = Math.max(1, Math.floor(Math.min(most, coinMax))); l > 1; l -= 1)
      if (stop <= RULE.LIQ * (1 / l - 1 / (2 * Math.max(1, coinMax)))) return l;
    return 1;
  };
  /** what our model says of a coin today: { dir, sigma, close } or null */
  function fortSignal(k, today, speed) {
    const c = closedDays(k, today);
    return c && { dir: trend(c, speed), sigma: daySigma(c), close: c[c.length - 1] };
  }

  // ================================================================ the indicators: a list as long as the candles, NaN where it is too early
  const NA = (n) => new Float64Array(n).fill(NaN);
  const closes = (K) => K.map((x) => x.c);
  function sma(x, n) {
    const o = NA(x.length);
    let s = 0;
    let bad = 0;
    for (let i = 0; i < x.length; i += 1) {
      if (Number.isNaN(x[i])) bad += 1;
      else s += x[i];
      if (i >= n) {
        if (Number.isNaN(x[i - n])) bad -= 1;
        else s -= x[i - n];
      }
      if (i >= n - 1 && !bad) o[i] = s / n;
    }
    return o;
  }
  function ema(x, n) {
    const o = NA(x.length);
    const a = 2 / (n + 1);
    let p = NaN;
    let s = 0;
    let c = 0;
    for (let i = 0; i < x.length; i += 1) {
      if (Number.isNaN(x[i])) continue;
      if (Number.isNaN(p)) {
        s += x[i];
        c += 1;
        if (c === n) {
          p = s / n;
          o[i] = p;
        }
      } else {
        p += a * (x[i] - p);
        o[i] = p;
      }
    }
    return o;
  }
  const mean = (type, x, n) => (type === 'sma' ? sma(x, n) : ema(x, n));
  /** the average of Wilder, for RSI, ATR and ADX */ function wilder(x, n) {
    const o = NA(x.length);
    let p = NaN;
    let s = 0;
    let c = 0;
    for (let i = 0; i < x.length; i += 1) {
      if (Number.isNaN(x[i])) continue;
      if (Number.isNaN(p)) {
        s += x[i];
        c += 1;
        if (c === n) {
          p = s / n;
          o[i] = p;
        }
      } else {
        p = (p * (n - 1) + x[i]) / n;
        o[i] = p;
      }
    }
    return o;
  }
  function rsi(c, n) {
    const u = NA(c.length);
    const d = NA(c.length);
    for (let i = 1; i < c.length; i += 1) {
      const x = c[i] - c[i - 1];
      u[i] = Math.max(0, x);
      d[i] = Math.max(0, -x);
    }
    const a = wilder(u, n);
    const b = wilder(d, n);
    return a.map((x, i) => (Number.isNaN(x) ? NaN : b[i] === 0 ? (x === 0 ? 50 : 100) : 100 - 100 / (1 + x / b[i])));
  }
  const range = (K) => K.map((x, i) => (i ? Math.max(x.h - x.l, Math.abs(x.h - K[i - 1].c), Math.abs(x.l - K[i - 1].c)) : x.h - x.l));
  const atr = (K, n) => wilder(range(K), n);
  function macd(c, f, s, g) {
    const a = ema(c, f);
    const b = ema(c, s);
    const m = a.map((x, i) => x - b[i]);
    return { line: m, signal: ema(m, g) };
  }
  function bands(c, n, w) {
    const m = sma(c, n);
    const up = NA(c.length);
    const down = NA(c.length);
    for (let i = n - 1; i < c.length; i += 1) {
      let v = 0;
      for (let j = i - n + 1; j <= i; j += 1) v += (c[j] - m[i]) ** 2;
      const d = Math.sqrt(v / n) * w;
      up[i] = m[i] + d;
      down[i] = m[i] - d;
    }
    return { mid: m, up, down };
  }
  /** the highest and the lowest of the n candles before each one */ function channel(K, n) {
    const up = NA(K.length);
    const down = NA(K.length);
    for (let i = n; i < K.length; i += 1) {
      let a = -Infinity;
      let b = Infinity;
      for (let j = i - n; j < i; j += 1) {
        if (K[j].h > a) a = K[j].h;
        if (K[j].l < b) b = K[j].l;
      }
      up[i] = a;
      down[i] = b;
    }
    return { up, down };
  }
  /** two lines around the price, that only come closer while it stays between them: the one it follows is crossed, and it turns */
  function superTrend(K, n, m) {
    const a = atr(K, n);
    const o = new Int8Array(K.length);
    let up = NaN;
    let down = NaN;
    let d = 0;
    for (let i = 1; i < K.length; i += 1) {
      if (Number.isNaN(a[i])) continue;
      const mid = (K[i].h + K[i].l) / 2;
      const u = mid + m * a[i];
      const l = mid - m * a[i];
      const c0 = K[i - 1].c;
      if (!(u >= up && c0 <= up)) up = u;
      if (!(l <= down && c0 >= down)) down = l;
      if (d === 0) d = K[i].c >= mid ? 1 : -1;
      else if (d > 0 && K[i].c < down) d = -1;
      else if (d < 0 && K[i].c > up) d = 1;
      o[i] = d;
    }
    return o;
  }
  function adx(K, n) {
    const p = NA(K.length);
    const m = NA(K.length);
    const r = NA(K.length);
    const R = range(K);
    for (let i = 1; i < K.length; i += 1) {
      const u = K[i].h - K[i - 1].h;
      const d = K[i - 1].l - K[i].l;
      p[i] = u > d && u > 0 ? u : 0;
      m[i] = d > u && d > 0 ? d : 0;
      r[i] = R[i];
    }
    const P = wilder(p, n);
    const M = wilder(m, n);
    const T = wilder(r, n);
    const up = P.map((x, i) => (T[i] > 0 ? (100 * x) / T[i] : 0));
    const down = M.map((x, i) => (T[i] > 0 ? (100 * x) / T[i] : 0));
    const dx = up.map((x, i) => (Number.isNaN(P[i]) ? NaN : x + down[i] > 0 ? (100 * Math.abs(x - down[i])) / (x + down[i]) : 0));
    return { up, down, adx: wilder(dx, n) };
  }
  function stoch(K, n, s) {
    const x = NA(K.length);
    for (let i = n - 1; i < K.length; i += 1) {
      let a = -Infinity;
      let b = Infinity;
      for (let j = i - n + 1; j <= i; j += 1) {
        if (K[j].h > a) a = K[j].h;
        if (K[j].l < b) b = K[j].l;
      }
      x[i] = a > b ? (100 * (K[i].c - b)) / (a - b) : 50;
    }
    return sma(x, s);
  }
  function vwap(K, n) {
    const o = NA(K.length);
    let a = 0;
    let v = 0;
    for (let i = 0; i < K.length; i += 1) {
      const p = (K[i].h + K[i].l + K[i].c) / 3;
      a += p * K[i].v;
      v += K[i].v;
      if (i >= n) {
        const q = (K[i - n].h + K[i - n].l + K[i - n].c) / 3;
        a -= q * K[i - n].v;
        v -= K[i - n].v;
      }
      if (i >= n - 1) o[i] = v > 0 ? a / v : K[i].c;
    }
    return o;
  }

  // ================================================================ the variables of a bot of one's own
  /* p: a number, [name, words, least, most, step, at first, unit]. c: a choice, [name, words, [[value, words]...], at first] */
  const len = (k, w, d, a = 2, b = 400) => ({ p: 1, k, w, a, b, s: 1, d });
  const amt = (k, w, a, b, s, d, u = '') => ({ p: 1, k, w, a, b, s, d, u });
  const pick = (k, w, list, d) => ({ c: 1, k, w, list, d });
  const cut = (a, b) => (a > b ? 1 : a < b ? -1 : 0);
  const WAY = pick(
    'way',
    'Read it as',
    [
      ['with', 'Go with the move'],
      ['back', 'Bet on the return'],
    ],
    'with'
  );
  const TYPE = pick(
    'type',
    'Kind of average',
    [
      ['ema', 'Exponential (EMA)'],
      ['sma', 'Simple (SMA)'],
    ],
    'ema'
  );
  /** the signals: each says up (1), down (-1) or nothing (0) at the end of each candle */
  const SIGNALS = {
    trend: {
      name: 'Momentum',
      what: 'The price against what it was some candles ago. The majority of the three decides.',
      f: [len('a', 'Candles ago, 1', 14, 1), len('b', 'Candles ago, 2', 28, 1), len('c', 'Candles ago, 3', 56, 1)],
      run: (K, s) => {
        const c = closes(K);
        return c.map((x, i) => (i < Math.max(s.a, s.b, s.c) ? 0 : Math.sign(cut(x, c[i - s.a]) + cut(x, c[i - s.b]) + cut(x, c[i - s.c]))));
      },
    },
    cross: {
      name: 'Two moving averages',
      what: 'Up while the fast average is above the slow one, down while it is under.',
      f: [len('fast', 'Fast average', 20), len('slow', 'Slow average', 50), TYPE],
      run: (K, s) => {
        const c = closes(K);
        const a = mean(s.type, c, s.fast);
        const b = mean(s.type, c, s.slow);
        return c.map((x, i) => cut(a[i], b[i]));
      },
    },
    price: {
      name: 'Price and its average',
      what: 'Up while the price is above its average, down while it is under.',
      f: [len('len', 'Length', 100), TYPE, amt('gap', 'Distance at least', 0, 10, 0.1, 0, '%')],
      run: (K, s) => {
        const c = closes(K);
        const a = mean(s.type, c, s.len);
        return c.map((x, i) => (x > a[i] * (1 + s.gap / 100) ? 1 : x < a[i] * (1 - s.gap / 100) ? -1 : 0));
      },
    },
    rsi: {
      name: 'RSI',
      what: 'How strong the last moves were, from 0 to 100.',
      f: [len('len', 'Length', 14), amt('low', 'Low level', 5, 50, 1, 45), amt('high', 'High level', 50, 95, 1, 55), WAY],
      run: (K, s) => {
        const r = rsi(closes(K), s.len);
        const w = s.way === 'back' ? -1 : 1;
        return Array.from(r, (x) => (x > s.high ? w : x < s.low ? -w : 0));
      },
    },
    macd: {
      name: 'MACD',
      what: 'Up while the MACD line is above its signal line, down while it is under.',
      f: [
        len('fast', 'Fast', 12),
        len('slow', 'Slow', 26),
        len('sig', 'Signal', 9),
        pick(
          'zero',
          'Also ask for the side of zero',
          [
            ['no', 'No'],
            ['yes', 'Yes'],
          ],
          'no'
        ),
      ],
      run: (K, s) => {
        const m = macd(closes(K), s.fast, s.slow, s.sig);
        return Array.from(m.line, (x, i) => {
          const d = cut(x, m.signal[i]);
          return s.zero === 'yes' && Math.sign(x) !== d ? 0 : d;
        });
      },
    },
    bands: {
      name: 'Bollinger bands',
      what: 'When the price leaves its usual range.',
      f: [len('len', 'Length', 20), amt('width', 'Width', 0.5, 5, 0.1, 2, '×'), WAY],
      run: (K, s) => {
        const c = closes(K);
        const b = bands(c, s.len, s.width);
        const w = s.way === 'back' ? -1 : 1;
        return c.map((x, i) => (x > b.up[i] ? w : x < b.down[i] ? -w : 0));
      },
    },
    out: {
      name: 'Breakout',
      what: 'The highest or the lowest price of many candles is passed. It stays up, or down, until the other side breaks.',
      f: [len('len', 'Candles for a new high or low', 20), len('leave', 'Candles for the way back', 10)],
      run: (K, s) => {
        const a = channel(K, s.len);
        const b = channel(K, Math.min(s.leave, s.len));
        let d = 0;
        return K.map((x, i) => {
          if (x.c > a.up[i]) d = 1;
          else if (x.c < a.down[i]) d = -1;
          else if (d > 0 && x.c < b.down[i]) d = 0;
          else if (d < 0 && x.c > b.up[i]) d = 0;
          return d;
        });
      },
    },
    super: {
      name: 'Supertrend',
      what: 'A line that follows the price at some distance, and turns when it is crossed.',
      f: [len('len', 'Length', 10), amt('times', 'Distance', 0.5, 10, 0.1, 3, '×')],
      run: (K, s) => Array.from(superTrend(K, s.len, s.times)),
    },
    stoch: {
      name: 'Stochastic',
      what: 'Where the price is between the lowest and the highest of the last candles, from 0 to 100.',
      f: [
        len('len', 'Length', 14),
        len('smooth', 'Smoothing', 3, 1, 50),
        amt('low', 'Low level', 5, 50, 1, 20),
        amt('high', 'High level', 50, 95, 1, 80),
        WAY,
      ],
      run: (K, s) => {
        const x = stoch(K, s.len, s.smooth);
        const w = s.way === 'back' ? -1 : 1;
        return Array.from(x, (v) => (v > s.high ? w : v < s.low ? -w : 0));
      },
    },
    vwap: {
      name: 'Average price paid (VWAP)',
      what: 'Up while the price is above what people paid on average, down while it is under.',
      f: [len('len', 'Length', 48)],
      run: (K, s) => {
        const v = vwap(K, s.len);
        return K.map((x, i) => cut(x.c, v[i]));
      },
    },
    force: {
      name: 'Direction of the trend (DI)',
      what: 'Compares the push up and the push down of the last candles.',
      f: [len('len', 'Length', 14)],
      run: (K, s) => {
        const a = adx(K, s.len);
        return K.map((x, i) => cut(a.up[i], a.down[i]));
      },
    },
    row: {
      name: 'Candles in a row',
      what: 'Several candles in the same direction.',
      f: [len('n', 'How many', 3, 2, 12), WAY],
      run: (K, s) => {
        let n = 0;
        const w = s.way === 'back' ? -1 : 1;
        return K.map((x) => {
          const d = cut(x.c, x.o);
          n = d === 0 ? 0 : Math.sign(n) === d ? n + d : d;
          return Math.abs(n) >= s.n ? Math.sign(n) * w : 0;
        });
      },
    },
  };
  /** the filters: a position opens only where each of them says yes. They never close one. X: { btc: the candles of Bitcoin, funding: what a buyer pays in a day, in %, or null } */
  const FILTERS = {
    adx: {
      name: 'Strength of the trend (ADX)',
      what: 'Under 20 a market goes nowhere, above 25 it has a direction.',
      f: [len('len', 'Length', 14), amt('min', 'At least', 5, 60, 1, 20)],
      run: (K, s) => {
        const a = adx(K, s.len).adx;
        return (i) => a[i] >= s.min;
      },
    },
    volume: {
      name: 'Volume',
      what: 'The candle must be busier than usual.',
      f: [len('len', 'Compared with so many candles', 20), amt('times', 'At least', 0.2, 10, 0.1, 1.2, '×')],
      run: (K, s) => {
        const m = sma(
          K.map((x) => x.v),
          s.len
        );
        return (i) => i > 0 && K[i].v >= s.times * m[i - 1];
      },
    },
    calm: {
      name: 'Size of the moves (ATR)',
      what: 'Leaves out markets that sleep, and markets that go mad.',
      f: [len('len', 'Length', 14), amt('min', 'At least', 0, 10, 0.05, 0.2, '%'), amt('max', 'At most', 0.1, 40, 0.1, 10, '%')],
      run: (K, s) => {
        const a = atr(K, s.len);
        return (i) => {
          const p = (a[i] / K[i].c) * 100;
          return p >= s.min && p <= s.max;
        };
      },
    },
    slow: {
      name: 'The long trend',
      what: 'Buys only above a long average, sells only under it.',
      f: [len('len', 'Length', 200, 10, 600), TYPE],
      run: (K, s) => {
        const m = mean(s.type, closes(K), s.len);
        return (i, d) => (d > 0 ? K[i].c > m[i] : K[i].c < m[i]);
      },
    },
    btc: {
      name: 'Bitcoin agrees',
      what: 'Buys only while Bitcoin is above its average, sells only while it is under.',
      f: [len('len', 'Length', 50, 5, 400)],
      run: (K, s, X) => {
        if (!X.btc || !X.btc.length) return () => false;
        const m = ema(closes(X.btc), s.len);
        const at = new Map(X.btc.map((x, i) => [x.t, i]));
        return (i, d) => {
          const j = at.get(K[i].t);
          return j !== undefined && (d > 0 ? X.btc[j].c > m[j] : X.btc[j].c < m[j]);
        };
      },
    },
    funding: {
      name: 'Cost of holding (funding)',
      what: 'Does not open when holding this side costs too much. It is not in the test on the past: old funding is not known here.',
      f: [amt('max', 'At most, a day', 0, 2, 0.01, 0.1, '%')],
      run: (K, s, X) => (i, d) => X.funding === null || X.funding === undefined || d * X.funding <= s.max,
    },
    hours: {
      name: 'Hours of the day',
      what: 'Opens only between these two hours, in UTC. From 22 to 6 works too.',
      f: [amt('from', 'From', 0, 23, 1, 8, 'h'), amt('to', 'To', 0, 24, 1, 20, 'h')],
      run: (K, s, X) => (i) => {
        const h = Math.floor(((K[i].t + X.step) % DAY) / HOUR);
        return s.from <= s.to ? h >= s.from && h < s.to : h >= s.from || h < s.to;
      },
    },
    week: {
      name: 'Not on the weekend',
      what: 'Opens nothing on Saturday and Sunday, in UTC.',
      f: [],
      run: (K, s, X) => (i) => {
        const d = new Date(K[i].t + X.step).getUTCDay();
        return d !== 0 && d !== 6;
      },
    },
  };
  const SIZES = {
    risk: ['Lose this part of the budget at the stop', 0.1, 5, 0.1, 1, '%'],
    part: ['This part of the budget in each position', 1, 200, 1, 30, '%'],
    usd: ['The same amount each time', 11, 100_000, 1, 50, '$'],
    calm: ['Smaller when the market moves more (1 is what our model does)', 0.1, 1.5, 0.05, 0.5, ''],
  };
  const LEAVE = [
    ['flip', 'When the signals turn to the other side'],
    ['gone', 'As soon as the signals are gone'],
    ['never', 'Never: only the stop, the target or the time'],
  ];

  // ================================================================ what is allowed
  const LIMITS = {
    lev: 50 /* the highest of Hyperliquid: each market has its own maximum under it, and `safeLev` keeps the forced closing twice as far as the stop */,
    fort: 2 /* our model was tested with this one, never more without a new test on the past */,
    coins: 10,
    signals: 6,
  };
  const bad = (m, field) => {
    throw Object.assign(new Error(m), { field });
  };
  const inside = (v, a, b, s, what, field) => {
    const n = typeof v === 'number' ? v : NaN;
    if (!Number.isFinite(n) || n < a - 1e-9 || n > b + 1e-9) bad(`${what}: between ${a} and ${b}.`, field);
    const d = s >= 1 ? 0 : s >= 0.1 ? 1 : 2;
    return Number((Math.round(n / s) * s).toFixed(d));
  };
  const among = (v, list, what, field) => {
    if (!list.includes(v)) bad(`${what}: choose one of the list.`, field);
    return v;
  };
  function part(x, all, what, i) {
    if (!x || typeof x !== 'object' || !Object.hasOwn(all, x.k)) bad(`${what}: this one is not known.`, what);
    const D = all[x.k];
    const o = { k: x.k };
    for (const f of D.f)
      o[f.k] = f.c
        ? among(
            x[f.k] ?? f.d,
            f.list.map((y) => y[0]),
            `${D.name}, ${f.w}`,
            `${what}-${i}-${f.k}`
          )
        : inside(x[f.k] ?? f.d, f.a, f.b, f.s, `${D.name}, ${f.w}`, `${what}-${i}-${f.k}`);
    return o;
  }
  const nameOf = (v, d) => {
    const s = String(v ?? '')
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 30);
    return s || d;
  };
  const budgetOf = (b) => {
    const how = among((b || {}).how ?? 'part', ['part', 'usd'], 'Budget', 'budget');
    return {
      how,
      v:
        how === 'part'
          ? inside((b || {}).v ?? 100, 5, 100, 1, 'Budget, in %', 'budget')
          : inside((b || {}).v ?? 100, 20, 1_000_000, 1, 'Budget, in dollars', 'budget'),
    };
  };
  /** Reads a bot that somebody wrote and gives it whole, or throws a sentence. known: the coins that exist, or null; lev: the highest leverage of this site */
  function clean(b, { known = null, lev = LIMITS.lev } = {}) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) bad('These settings cannot be read.');
    const coins = Array.isArray(b.coins) ? [...new Set(b.coins.map(String))] : [];
    const base = (d, day0, drop0) => ({
      day: inside(b.day ?? day0, 1, 50, 0.5, 'Most lost in a day', 'day'),
      drop: inside(b.drop ?? drop0, 5, 80, 1, 'Most lost from the top', 'drop'),
      slip: inside(b.slip ?? 0.5, 0.1, 3, 0.1, 'Slippage', 'slip'),
      budget: budgetOf(b.budget),
    });
    if (b.kind === 'fort') {
      const list = coins.length ? coins : MAJORS;
      if (!list.every((c) => MAJORS.includes(c))) bad('Our model knows BTC, ETH and SOL only.', 'coins');
      return {
        v: 1,
        kind: 'fort',
        name: nameOf(b.name, 'Fort model'),
        coins: MAJORS.filter((c) => list.includes(c)),
        speed: among(b.speed ?? 'standard', ['standard', 'fast'], 'Speed', 'speed'),
        side: among(b.side ?? 'both', ['both', 'long'], 'Direction', 'side'),
        risk: inside(b.risk ?? 0.5, 0.1, 1, 0.05, 'Risk', 'risk'),
        stopK: inside(b.stopK ?? 4, 3, 6, 0.5, 'Distance of the stop', 'stopK'),
        lev: inside(b.lev ?? Math.min(LIMITS.fort, lev), 1, Math.min(LIMITS.fort, lev), 1, 'Highest leverage', 'lev'),
        ...base(b, 8, 40),
      };
    }
    if (b.kind !== 'own') bad('These settings cannot be read.');
    if (!coins.length) bad('Choose at least one crypto.', 'coins');
    if (coins.length > LIMITS.coins) bad(`At most ${LIMITS.coins} cryptos for one bot.`, 'coins');
    if (!coins.every((c) => /^[A-Za-z0-9]{1,12}$/.test(c) && (!known || known.has(c))))
      bad('One of these cryptos is not on Hyperliquid.', 'coins');
    const signals = Array.isArray(b.signals) ? b.signals : [];
    const filters = Array.isArray(b.filters) ? b.filters : [];
    if (!signals.length) bad('Add at least one signal: a bot needs a reason to buy or to sell.', 'signals');
    if (signals.length > LIMITS.signals) bad(`At most ${LIMITS.signals} signals.`, 'signals');
    if (filters.length > Object.keys(FILTERS).length || new Set(filters.map((f) => f && f.k)).size !== filters.length)
      bad('Each filter once.', 'filters');
    const S = signals.map((x, i) => part(x, SIGNALS, 'signals', i));
    const F = filters.map((x, i) => part(x, FILTERS, 'filters', i));
    for (const [i, x] of S.entries())
      if ((x.k === 'cross' || x.k === 'macd') && x.fast >= x.slow)
        bad(`${SIGNALS[x.k].name}: the fast one must be shorter than the slow one.`, `signals-${i}-fast`);
    const need = b.need === 'all' || b.need === undefined ? 'all' : inside(b.need, 1, S.length, 1, 'How many signals must agree', 'need');
    const st = b.stop || {};
    const how = among(st.how ?? 'pct', ['pct', 'atr'], 'Stop', 'stop');
    const stop =
      how === 'pct'
        ? { how, v: inside(st.v ?? 5, 0.5, 25, 0.1, 'Stop, in %', 'stop') }
        : {
            how,
            v: inside(st.v ?? 3, 0.5, 10, 0.1, 'Stop, in ATR', 'stop'),
            len: inside(st.len ?? 14, 2, 100, 1, 'Length of the ATR', 'stop'),
          };
    const tk = b.take || {};
    const th = among(tk.how ?? 'none', ['none', 'pct', 'r'], 'Target', 'take');
    const take =
      th === 'none'
        ? { how: th }
        : {
            how: th,
            v:
              th === 'pct'
                ? inside(tk.v ?? 10, 0.5, 90, 0.1, 'Target, in %', 'take')
                : inside(tk.v ?? 2, 0.2, 20, 0.1, 'Target, in times the stop', 'take'),
          };
    const tr = b.trail || {};
    const trail =
      tr.v > 0
        ? {
            v: inside(tr.v, 0.3, 25, 0.1, 'Stop that follows, in %', 'trail'),
            after: inside(tr.after ?? 0, 0, 50, 0.1, 'It starts after a gain of', 'trail'),
          }
        : { v: 0, after: 0 };
    const sz = b.size || {};
    const sh = among(sz.how ?? 'risk', Object.keys(SIZES), 'Size', 'size');
    const Z = SIZES[sh];
    return {
      v: 1,
      kind: 'own',
      name: nameOf(b.name, 'My bot'),
      coins,
      tf: among(b.tf ?? '1h', Object.keys(TF), 'Candles', 'tf'),
      side: among(b.side ?? 'both', ['both', 'long', 'short'], 'Direction', 'side'),
      signals: S,
      need,
      fresh: b.fresh === true,
      filters: F,
      stop,
      take,
      trail,
      even: b.even > 0 ? inside(b.even, 0.3, 50, 0.1, 'Stop at the entry price after a gain of', 'even') : 0,
      leave: among(
        b.leave ?? 'flip',
        LEAVE.map((x) => x[0]),
        'Closing on the signals',
        'leave'
      ),
      bars: b.bars > 0 ? inside(b.bars, 1, 1000, 1, 'Closed after so many candles', 'bars') : 0,
      size: { how: sh, v: inside(sz.v ?? Z[4], Z[1], Z[2], Z[3], 'Size', 'size') },
      lev: inside(b.lev ?? 1, 1, lev, 1, 'Highest leverage', 'lev'),
      most: inside(b.most ?? Math.min(3, coins.length), 1, LIMITS.coins, 1, 'Positions at the same time', 'most'),
      trades: b.trades > 0 ? inside(b.trades, 1, 100, 1, 'Trades in a day', 'trades') : 0,
      row: b.row > 0 ? inside(b.row, 1, 20, 1, 'Losses in a row', 'row') : 0,
      cool: b.cool > 0 ? inside(b.cool, 1, 200, 1, 'Candles to wait after a stop', 'cool') : 0,
      ...base(b, 5, 25),
    };
  }
  /** how many finished candles a bot needs before its first decision */
  const depth = (b) => {
    if (b.kind === 'fort') return RULE.DAYS;
    const n = [30];
    for (const x of [...b.signals, ...b.filters])
      for (const f of (SIGNALS[x.k] && b.signals.includes(x) ? SIGNALS : FILTERS)[x.k].f) if (f.p && f.s === 1 && f.b > 24) n.push(x[f.k]);
    if (b.stop.len) n.push(b.stop.len);
    return Math.min(1500, Math.ceil(Math.max(...n) * 3) + 20);
  };
  /** the money under which the positions of this bot would be too small for Hyperliquid */
  function least(b) {
    if (b.kind === 'fort') return Math.ceil(Math.max(50, 50 / Math.max(0.1, b.risk)) / 10) * 10;
    const z = b.size;
    const stop = b.stop.how === 'pct' ? b.stop.v / 100 : 0.05;
    const share =
      z.how === 'risk'
        ? Math.min(b.lev, z.v / 100 / stop)
        : z.how === 'part'
          ? Math.min(b.lev, z.v / 100)
          : z.how === 'calm'
            ? 0.35 * z.v
            : null;
    return Math.max(20, share === null ? Math.ceil(z.v / b.lev / 0.9) : Math.ceil(LEAST / share / 5) * 5);
  }

  // ================================================================ the decisions of a bot of one's own
  /** Reads the candles of one coin once, for all of them. K: finished candles, X: see FILTERS. -> { K, dir, atr, ok(i, d) } */
  function read(b, K, X = {}) {
    const step = TF[b.tf];
    const S = b.signals.map((s) => SIGNALS[s.k].run(K, s));
    const need = b.need === 'all' ? S.length : b.need;
    const dir = new Int8Array(K.length);
    const early = Math.min(K.length, 2);
    for (let i = early; i < K.length; i += 1) {
      let u = 0;
      let d = 0;
      for (const s of S) {
        if (s[i] > 0) u += 1;
        else if (s[i] < 0) d += 1;
      }
      dir[i] = u >= need && u > d ? 1 : d >= need && d > u ? -1 : 0;
    }
    const F = b.filters.map((f) => FILTERS[f.k].run(K, f, { ...X, step }));
    return { K, step, dir, atr: b.stop.how === 'atr' ? atr(K, b.stop.len) : null, ok: (i, d) => F.every((f) => f(i, d)) };
  }
  /** what the end of candle i says: { dir } what the signals want, { open } whether a position may open there, { stop } how far, in part of the price */
  function look(b, R, i) {
    const raw = R.dir[i] || 0;
    const dir = (b.side === 'long' && raw < 0) || (b.side === 'short' && raw > 0) ? 0 : raw;
    const s = b.stop.how === 'pct' ? b.stop.v / 100 : clamp((b.stop.v * R.atr[i]) / R.K[i].c, 0.005, 0.25);
    return { dir, raw, open: dir !== 0 && Number.isFinite(s) && (!b.fresh || (R.dir[i - 1] || 0) !== raw) && R.ok(i, dir), stop: s };
  }
  /** should a position be closed on the signals? */
  const leaves = (b, side, raw) => (b.leave === 'flip' ? raw === -side : b.leave === 'gone' ? raw !== side : false);
  const takeOf = (b, stop) => (b.take.how === 'none' ? null : b.take.how === 'pct' ? b.take.v / 100 : b.take.v * stop);
  /** how large, in dollars, and with which leverage. budget: what the bot may use, used: the margin already taken, free: what the account can still give, sigma: how much the coin moves in a day */
  function size(b, { budget, used, free, stop, maxLev, sigma }) {
    const lev = safeLev(stop, b.lev, maxLev);
    const room = Math.max(0, Math.min(budget * 0.9 - used, free * 0.95)) * lev;
    const z = b.size;
    const want =
      b.kind === 'fort'
        ? exposure(sigma, b.risk) * budget
        : z.how === 'risk'
          ? (budget * z.v) / 100 / stop
          : z.how === 'part'
            ? (budget * z.v) / 100
            : z.how === 'usd'
              ? z.v
              : exposure(sigma, z.v) * budget;
    return { value: Math.max(0, Math.min(want, room, budget * lev)), lev };
  }
  /** the stop after a candle: it only ever comes closer. p: { side, entry, stop, top } top: the best price since the opening */
  function follow(b, p, k) {
    const top = p.side > 0 ? Math.max(p.top, k.h) : Math.min(p.top, k.l);
    let s = p.stop;
    const gain = (p.side * (top - p.entry)) / p.entry;
    const near = (x) => {
      if (p.side > 0 ? x > s : x < s) s = x;
    };
    if (b.even > 0 && gain >= b.even / 100) near(p.entry * (1 + p.side * 0.001));
    /* a little better than the entry: the fees */ if (b.trail.v > 0 && gain >= b.trail.after / 100)
      near(top * (1 - (p.side * b.trail.v) / 100));
    return { top, stop: s };
  }

  // ================================================================ the test on the past
  const COST = {
    fee: 0.00045,
    ours: 0,
    slip: 0.00015,
    small: 0.0005 /* a market that is less busy than the three large ones */,
    stop: 0.002 /* a stop is done a little further than its price */,
    funding: 0.0000125 /* an hour: the usual one. A buyer pays it; a seller receives nothing here */,
  };
  /**
   * Plays a bot on finished candles. D: { coin: [candles] }, each candle may have f, the funding of the whole candle. o: { start: dollars, ours: our part of an order, maxLev: { coin: n }, from, to }
   * -> { start, end, total, year, worst, trades, wins, win, loss, factor, fees, funding, row, curve: [[t, dollars]], list: [the trades], hold, days, off, months }
   */
  function past(bot, D, o = {}) {
    const C = { ...COST, ...o };
    const start = o.start || PAPER;
    const fort = bot.kind === 'fort';
    const step = fort ? DAY : TF[bot.tf];
    const coins = bot.coins.filter((c) => D[c] && D[c].length);
    const ix = Object.fromEntries(coins.map((c) => [c, new Map(D[c].map((k, i) => [k.t, i]))]));
    const R = fort ? null : Object.fromEntries(coins.map((c) => [c, read(bot, D[c], { btc: o.btc || D.BTC || null, funding: null })]));
    const cost = (c) => C.fee + C.ours + (MAJORS.includes(c) ? C.slip : C.small);
    const maxLev = (c) => (o.maxLev && o.maxLev[c]) || 20;
    const share = bot.budget.how === 'part' ? bot.budget.v / 100 : null;
    let eq = start;
    let peak = start;
    let off = null;
    let fees = 0;
    let paid = 0;
    let row = 0;
    let worstRow = 0;
    let dayNow = null;
    let dayEq = start;
    let rest = null;
    let count = 0;
    const pos = {};
    const cool = {};
    const list = [];
    const curve = [];
    const budget = () => (share === null ? Math.min(bot.budget.v, eq) : eq * share);
    const warm = fort ? RULE.MIN_DAYS + 1 : depth(bot);
    const times = [...new Set(coins.flatMap((c) => D[c].slice(Math.min(warm, D[c].length)).map((k) => k.t)))]
      .filter((t) => (!o.from || t >= o.from) && (!o.to || t < o.to))
      .sort((a, b) => a - b);
    if (fort && coins.length) {
      const t0 = Math.max(...coins.map((c) => D[c][0].t)) + warm * DAY;
      while (times.length && times[0] < t0) times.shift();
    }
    const close = (c, px, t, why, extra = 0) => {
      const p = pos[c];
      const f = p.q * px * (cost(c) + extra);
      const r = p.q * p.side * (px - p.last) - f;
      eq += r;
      p.pnl += r;
      fees += f;
      list.push({
        coin: c,
        side: p.side,
        from: p.at,
        to: t,
        entry: p.entry,
        exit: px,
        value: p.n0,
        pnl: p.pnl,
        pct: (p.pnl / p.n0) * 100,
        why,
      });
      row = p.pnl < 0 ? row + 1 : 0;
      worstRow = Math.max(worstRow, row);
      delete pos[c];
    };
    const first = Object.fromEntries(coins.map((c) => [c, null]));
    const last = {};
    for (const t of times) {
      if (day(t) !== dayNow) {
        dayNow = day(t);
        dayEq = eq;
        count = 0;
        if (bot.row > 0 && row >= bot.row) row = 0; /* a new day: the losses in a row are forgotten */
      }
      const here = coins.filter((c) => ix[c].has(t));
      const at = (c) => ix[c].get(t);
      for (const c of here) {
        const k = D[c][at(c)];
        if (first[c] === null) first[c] = k.o;
        last[c] = k.c;
      }
      if (!off) {
        const want = {};
        for (const c of here) {
          const i = at(c);
          const K = D[c];
          const prev = K[i - 1];
          if (!prev || prev.t !== t - step) continue; /* the candle before is missing: nothing is decided */
          if (fort) {
            const from = Math.max(0, i - RULE.DAYS);
            const cl = [];
            let whole = true;
            for (let j = from; j < i; j += 1) {
              cl.push(K[j].c);
              if (j > from && K[j].t !== K[j - 1].t + DAY) whole = false;
            }
            const d = whole ? trend(cl, bot.speed) : 0;
            const g = { raw: d, dir: d && !(bot.side === 'long' && d < 0) ? d : 0 };
            if (g.dir) {
              g.sigma = daySigma(cl);
              g.stop = stopPart(g.sigma, bot.stopK);
              g.open = true;
            }
            want[c] = g;
          } else {
            want[c] = look(bot, R[c], i - 1);
            if (bot.size.how === 'calm') {
              const per = DAY / step;
              const cl = K.slice(Math.max(0, i - 400), i).map((x) => x.c);
              want[c].sigma = daySigma(cl, Math.max(10, 20 * per > 400 ? 200 : 20 * per)) * Math.sqrt(per);
            }
          }
        }
        for (const c of Object.keys(pos)) {
          const g = want[c];
          if (!g) continue;
          const p = pos[c];
          const i = at(c);
          if (fort ? g.dir !== p.side : leaves(bot, p.side, g.raw))
            close(c, D[c][i].o, t, fort ? (g.dir ? 'flip' : 'end') : g.raw === -p.side ? 'flip' : 'end');
          else if (!fort && bot.bars && i - p.i >= bot.bars) close(c, D[c][i].o, t, 'time');
        }
        if (rest !== dayNow && !(bot.row > 0 && row >= bot.row)) {
          for (const c of here) {
            const g = want[c];
            if (!g || !g.open || pos[c] || (cool[c] !== undefined && t < cool[c])) continue;
            if (!fort && (Object.keys(pos).length >= bot.most || (bot.trades > 0 && count >= bot.trades))) continue;
            const px = D[c][at(c)].o;
            const B0 = budget();
            let v;
            let lev;
            if (fort) {
              v = exposure(g.sigma, bot.risk) * B0;
              lev = safeLev(g.stop, bot.lev, maxLev(c));
              const m = sum(Object.values(pos).map((p) => (p.q * p.last) / bot.lev));
              if (v < LEAST || m + v / lev > B0 * 0.9) continue;
            } else {
              const z = size(bot, {
                budget: B0,
                used: sum(Object.values(pos).map((p) => (p.q * p.last) / p.lev)),
                free: eq - sum(Object.values(pos).map((p) => (p.q * p.last) / p.lev)),
                stop: g.stop,
                maxLev: maxLev(c),
                sigma: g.sigma,
              });
              v = z.value;
              lev = z.lev;
              if (v < LEAST) continue;
            }
            const f = v * cost(c);
            eq -= f;
            fees += f;
            const take = fort ? null : takeOf(bot, g.stop);
            pos[c] = {
              side: g.dir,
              q: v / px,
              last: px,
              entry: px,
              stop: px * (1 - g.dir * g.stop),
              take: take ? px * (1 + g.dir * take) : null,
              n0: v,
              pnl: -f,
              at: t,
              i: at(c),
              lev,
              top: px,
            };
            count += 1;
          }
        }
      }
      for (const c of Object.keys(pos)) {
        if (!ix[c].has(t)) continue;
        const p = pos[c];
        const k = D[c][at(c)];
        const fund = k.f === undefined || k.f === null ? (p.side > 0 ? C.funding * (step / HOUR) : 0) : k.f * p.side;
        const pay = p.q * k.c * fund;
        eq -= pay;
        p.pnl -= pay;
        paid += pay;
        if (p.side > 0 ? k.l <= p.stop : k.h >= p.stop) {
          const gap = p.side > 0 ? k.o < p.stop : k.o > p.stop;
          const moved = p.side > 0 ? p.stop > p.entry : p.stop < p.entry;
          close(c, (gap ? k.o : p.stop) * (1 - p.side * C.stop), t, moved ? 'trail' : 'stop');
          cool[c] = fort ? (day(t) + 2) * DAY : t + step * (1 + (bot.cool || 0));
          continue;
        }
        if (p.take && (p.side > 0 ? k.h >= p.take : k.l <= p.take)) {
          const gap = p.side > 0 ? k.o > p.take : k.o < p.take;
          close(c, gap ? k.o : p.take, t, 'take');
          cool[c] = t + step;
          continue;
        }
        const r = p.q * p.side * (k.c - p.last);
        eq += r;
        p.pnl += r;
        p.last = k.c;
        if (!fort) {
          const n = follow(bot, p, k);
          p.top = n.top;
          p.stop = n.stop;
        }
      }
      if (rest !== dayNow && (eq / dayEq - 1) * 100 <= -bot.day) {
        for (const c of Object.keys(pos)) {
          close(c, pos[c].last, t, 'day');
          if (fort) cool[c] = (day(t) + 1) * DAY;
        }
        rest = dayNow;
      }
      peak = Math.max(peak, eq);
      if (!off && (eq / peak - 1) * 100 <= -bot.drop) {
        off = t;
        for (const c of Object.keys(pos)) close(c, pos[c].last, t, 'drop');
      }
      curve.push([t + step, eq]);
      if (eq <= 0) {
        eq = 0;
        off = off || t;
        break;
      }
    }
    return {
      start,
      ...tell(start, curve, list),
      fees,
      funding: paid,
      row: worstRow,
      off,
      curve,
      list,
      open: Object.keys(pos).length,
      hold: coins.length ? (sum(coins.map((c) => (first[c] ? last[c] / first[c] - 1 : 0))) / coins.length) * 100 : 0,
    };
  }
  /** the numbers of a curve and of its trades */
  function tell(start, curve, list) {
    const end = curve.length ? curve[curve.length - 1][1] : start;
    let pk = start;
    let worst = 0;
    for (const [, e] of curve) {
      pk = Math.max(pk, e);
      worst = Math.min(worst, e / pk - 1);
    }
    const days = curve.length ? (curve[curve.length - 1][0] - curve[0][0]) / DAY + 1 : 0;
    const W = list.filter((x) => x.pnl > 0);
    const L = list.filter((x) => x.pnl <= 0);
    const g = sum(W.map((x) => x.pnl));
    const l = -sum(L.map((x) => x.pnl));
    const months = {};
    {
      let prev = start;
      for (const [t, e] of curve) months[new Date(t - 1).toISOString().slice(0, 7)] = e;
      for (const k of Object.keys(months)) {
        const e = months[k];
        months[k] = (e / prev - 1) * 100;
        prev = e;
      }
    }
    const years = {};
    for (const [k, v] of Object.entries(months)) {
      const y = k.slice(0, 4);
      years[y] = (1 + (years[y] || 0) / 100) * (1 + v / 100) * 100 - 100;
    }
    return {
      end,
      total: (end / start - 1) * 100,
      year: days >= 300 && end > 0 ? ((end / start) ** (365.25 / days) - 1) * 100 : null,
      worst: worst * 100,
      days,
      trades: list.length,
      wins: list.length ? (W.length / list.length) * 100 : 0,
      win: W.length ? sum(W.map((x) => x.pct)) / W.length : 0,
      loss: L.length ? sum(L.map((x) => x.pct)) / L.length : 0,
      factor: l > 0 ? g / l : g > 0 ? Infinity : 0,
      months,
      years,
    };
  }
  /** the same bot on the first part of the past, then on the end that it was not made for */
  function halves(bot, D, o = {}) {
    const all = past(bot, D, o);
    if (all.curve.length < 60) return { all, before: null, after: null };
    const cutAt = all.curve[Math.floor(all.curve.length * 0.7)][0];
    const a = all.curve.filter(([t]) => t <= cutAt);
    const b = all.curve.filter(([t]) => t > cutAt);
    const mid = a[a.length - 1][1];
    return {
      all,
      cut: cutAt,
      before: tell(
        all.start,
        a,
        all.list.filter((x) => x.to < cutAt)
      ),
      after: tell(
        mid,
        b,
        all.list.filter((x) => x.to >= cutAt)
      ),
    };
  }

  // ================================================================ bots to begin with. None is advice: they show what the variables do
  const MODELS = {
    trend: {
      name: 'Trend follower',
      what: 'Goes where the price has been going, and stays in until it turns.',
      bot: {
        kind: 'own',
        coins: ['BTC', 'ETH', 'SOL'],
        tf: '4h',
        side: 'both',
        signals: [{ k: 'trend', a: 42, b: 84, c: 168 }],
        filters: [{ k: 'adx', len: 14, min: 20 }],
        stop: { how: 'atr', v: 4, len: 14 },
        take: { how: 'none' },
        leave: 'flip',
        size: { how: 'calm', v: 0.5 },
        lev: 2,
        most: 3,
        cool: 6,
        day: 6,
        drop: 30,
      },
    },
    averages: {
      name: 'Two averages',
      what: 'The classic one: buys when the fast average passes above the slow one.',
      bot: {
        kind: 'own',
        coins: ['BTC', 'ETH'],
        tf: '4h',
        side: 'long',
        signals: [{ k: 'cross', fast: 20, slow: 100, type: 'ema' }],
        filters: [],
        stop: { how: 'pct', v: 8 },
        take: { how: 'none' },
        leave: 'flip',
        size: { how: 'part', v: 40 },
        lev: 1,
        most: 2,
        day: 6,
        drop: 25,
      },
    },
    breakout: {
      name: 'Breakout',
      what: 'Waits for a new high or a new low, with a stop that follows the price.',
      bot: {
        kind: 'own',
        coins: ['BTC', 'ETH', 'SOL', 'HYPE'],
        tf: '1h',
        side: 'both',
        signals: [{ k: 'out', len: 72, leave: 24 }],
        filters: [{ k: 'volume', len: 48, times: 1.3 }],
        fresh: true,
        stop: { how: 'atr', v: 3, len: 14 },
        take: { how: 'none' },
        trail: { v: 5, after: 4 },
        leave: 'gone',
        size: { how: 'risk', v: 1 },
        lev: 2,
        most: 3,
        trades: 6,
        cool: 12,
        day: 5,
        drop: 25,
      },
    },
    back: {
      name: 'Back to the average',
      what: 'Buys what fell too fast and sells what rose too fast. Often right, and sometimes very wrong.',
      bot: {
        kind: 'own',
        coins: ['BTC', 'ETH', 'SOL'],
        tf: '1h',
        side: 'both',
        signals: [
          { k: 'rsi', len: 14, low: 25, high: 75, way: 'back' },
          { k: 'bands', len: 20, width: 2, way: 'back' },
        ],
        need: 'all',
        filters: [{ k: 'calm', len: 14, min: 0.2, max: 4 }],
        stop: { how: 'pct', v: 3 },
        take: { how: 'r', v: 1 },
        leave: 'never',
        bars: 48,
        size: { how: 'risk', v: 0.5 },
        lev: 2,
        most: 2,
        cool: 12,
        day: 4,
        drop: 20,
      },
    },
  };
  /** three ways to run our model. The numbers come from tools/perps-model.js (2021 to 2026): never shown without the worst fall */
  const MODES = {
    prudent: { name: 'Careful', set: { risk: 0.25, day: 5, drop: 25 } },
    balanced: { name: 'Balanced', set: { risk: 0.5, day: 8, drop: 40 } },
    offensive: { name: 'Bold', set: { risk: 1, day: 12, drop: 60 } },
  };
  return {
    TF,
    DAY,
    HOUR,
    MAJORS,
    RULE,
    LOOKS,
    PAPER,
    LEAST,
    LIMITS,
    SIGNALS,
    FILTERS,
    SIZES,
    LEAVE,
    MODELS,
    MODES,
    COST,
    day,
    closedDays,
    daySigma,
    trend,
    stopPart,
    exposure,
    safeLev,
    fortSignal,
    sma,
    ema,
    wilder,
    rsi,
    atr,
    macd,
    bands,
    channel,
    superTrend,
    adx,
    stoch,
    vwap,
    clean,
    depth,
    least,
    read,
    look,
    leaves,
    takeOf,
    size,
    follow,
    past,
    tell,
    halves,
  };
});
