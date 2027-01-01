'use strict';
// The tools of a professional chart, shared by Fort Trade and Fort Perps: the kinds of candles, the indicators, what one draws, the scales, the picture to share, the whole screen.
// They are laid on a chart that the page already made (TradingView Lightweight Charts, charts-lib.js). What one draws and chooses stays on this device; the drawings are kept for each market.
//   window.FWPro.attach({ LC, chart, main, vol, box, card, bar, rail, bars, k, off, step, say, space, market, title, alert, repaint, over })
//     main, vol   the series of the candles and of the volume.   bars()  [[time in seconds, open, high, low, close, dollars], …], as they are
//     k()         what a price is multiplied by to be drawn.      off()   the seconds added to a time, for the clock of the reader
(function () {
  const word = (x) => (window.FW_T ? window.FW_T(x) : x);
  const NS = 'http://www.w3.org/2000/svg';
  const ok = Number.isFinite;
  const CLEAR = 'rgba(0,0,0,0)';
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  };
  const raw = (tag, cls, text) => {
    const e = el(tag, cls, text);
    e.translate = false;
    return e;
  };
  function icon(d, n = 18) {
    const s = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({
      viewBox: '0 0 24 24',
      width: n,
      height: n,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.7,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    }))
      s.setAttribute(k, v);
    for (const x of d.split('|')) {
      const p = document.createElementNS(NS, 'path');
      if (x[0] === '*') {
        p.setAttribute('fill', 'currentColor');
        p.setAttribute('stroke', 'none');
      }
      p.setAttribute('d', x.replace(/^\*/, ''));
      s.append(p);
    }
    return s;
  }
  const fade = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };

  // ================================================================ the sums of the indicators. x: numbers, the oldest first; NaN where there is nothing yet
  const none = (n) => new Array(n).fill(NaN);
  const at = (B, i) => B.map((b) => b[i]);
  const closes = (B) => at(B, 4);
  function sma(x, n) {
    const r = none(x.length);
    let s = 0;
    let from = 0;
    for (let i = 0; i < x.length; i += 1) {
      if (!ok(x[i])) {
        s = 0;
        from = i + 1;
        continue;
      }
      s += x[i];
      if (i - from >= n) s -= x[i - n];
      if (i - from >= n - 1) r[i] = s / n;
    }
    return r;
  }
  /** a: how much the last number weighs. EMA: 2 / (n + 1), Wilder: 1 / n */ function smooth(x, n, a) {
    const r = none(x.length);
    let s = 0;
    let c = 0;
    let v = NaN;
    for (let i = 0; i < x.length; i += 1) {
      if (!ok(x[i])) continue;
      if (c < n) {
        s += x[i];
        c += 1;
        if (c === n) {
          v = s / n;
          r[i] = v;
        }
      } else {
        v += (x[i] - v) * a;
        r[i] = v;
      }
    }
    return r;
  }
  const ema = (x, n) => smooth(x, n, 2 / (n + 1));
  const wilder = (x, n) => smooth(x, n, 1 / n);
  function top(x, n, sign) {
    const r = none(x.length);
    const q = [];
    for (let i = 0; i < x.length; i += 1) {
      while (q.length && sign * x[q[q.length - 1]] <= sign * x[i]) q.pop();
      q.push(i);
      if (q[0] <= i - n) q.shift();
      if (i >= n - 1) r[i] = x[q[0]];
    }
    return r;
  }
  function dev(x, n, m) {
    const r = none(x.length);
    for (let i = n - 1; i < x.length; i += 1) {
      let s = 0;
      for (let j = i - n + 1; j <= i; j += 1) s += (x[j] - m[i]) ** 2;
      r[i] = Math.sqrt(s / n);
    }
    return r;
  }
  const range = (B) =>
    B.map((b, i) => (i ? Math.max(b[2] - b[3], Math.abs(b[2] - B[i - 1][4]), Math.abs(b[3] - B[i - 1][4])) : b[2] - b[3]));
  const atr = (B, n) => wilder(range(B), n);
  function rsi(c, n) {
    const up = c.map((v, i) => (i ? Math.max(0, v - c[i - 1]) : NaN));
    const down = c.map((v, i) => (i ? Math.max(0, c[i - 1] - v) : NaN));
    const u = wilder(up, n);
    const d = wilder(down, n);
    return u.map((v, i) => (!ok(v) ? NaN : d[i] === 0 ? (v === 0 ? 50 : 100) : 100 - 100 / (1 + v / d[i])));
  }
  function adx(B, n) {
    const p = B.map((b, i) => {
      if (!i) return NaN;
      const u = b[2] - B[i - 1][2];
      const d = B[i - 1][3] - b[3];
      return u > d && u > 0 ? u : 0;
    });
    const m = B.map((b, i) => {
      if (!i) return NaN;
      const u = b[2] - B[i - 1][2];
      const d = B[i - 1][3] - b[3];
      return d > u && d > 0 ? d : 0;
    });
    const t = atr(B, n);
    const P = wilder(p, n).map((v, i) => (t[i] > 0 ? (100 * v) / t[i] : NaN));
    const M = wilder(m, n).map((v, i) => (t[i] > 0 ? (100 * v) / t[i] : NaN));
    return [
      wilder(
        P.map((v, i) => (v + M[i] > 0 ? (100 * Math.abs(v - M[i])) / (v + M[i]) : NaN)),
        n
      ),
      P,
      M,
    ];
  }
  function superTrend(B, n, w) {
    const a = atr(B, n);
    const v = none(B.length);
    const dir = none(B.length);
    let hi = NaN;
    let lo = NaN;
    let d = 1;
    for (let i = 0; i < B.length; i += 1) {
      if (!ok(a[i])) continue;
      const m = (B[i][2] + B[i][3]) / 2;
      const u = m + w * a[i];
      const l = m - w * a[i];
      const c0 = i ? B[i - 1][4] : m;
      hi = !ok(hi) || u < hi || c0 > hi ? u : hi;
      lo = !ok(lo) || l > lo || c0 < lo ? l : lo;
      if (d < 0 && B[i][4] > hi) d = 1;
      else if (d > 0 && B[i][4] < lo) d = -1;
      v[i] = d > 0 ? lo : hi;
      dir[i] = d;
    }
    return [v, dir];
  }
  function sar(B, s0, most) {
    const r = none(B.length);
    if (B.length < 3) return r;
    let up = B[1][4] >= B[0][4];
    let ep = up ? B[0][2] : B[0][3];
    let v = up ? B[0][3] : B[0][2];
    let a = s0;
    for (let i = 1; i < B.length; i += 1) {
      v += a * (ep - v);
      if (up) v = Math.min(v, B[i - 1][3], i > 1 ? B[i - 2][3] : Infinity);
      else v = Math.max(v, B[i - 1][2], i > 1 ? B[i - 2][2] : -Infinity);
      if (up ? B[i][3] < v : B[i][2] > v) {
        up = !up;
        v = ep;
        ep = up ? B[i][2] : B[i][3];
        a = s0;
      } else if (up ? B[i][2] > ep : B[i][3] < ep) {
        ep = up ? B[i][2] : B[i][3];
        a = Math.min(most, a + s0);
      }
      r[i] = v;
    }
    return r;
  }
  /** the average price of the day, weighed by what was traded. The volume is in dollars: divided by the price, it is a number of tokens */ function vwap(
    B
  ) {
    let day = -1;
    let usd = 0;
    let n = 0;
    return B.map((b) => {
      const d = Math.floor(b[0] / 86_400);
      if (d !== day) {
        day = d;
        usd = 0;
        n = 0;
      }
      const p = (b[2] + b[3] + b[4]) / 3;
      const v = b[5] > 0 ? b[5] : 0;
      usd += v;
      n += p > 0 ? v / p : 0;
      return n > 0 ? usd / n : p;
    });
  }
  function obv(B) {
    let s = 0;
    return B.map((b, i) => {
      if (i) s += b[4] > B[i - 1][4] ? b[5] : b[4] < B[i - 1][4] ? -b[5] : 0;
      return s;
    });
  }
  /** candles whose noise is smoothed (Heikin Ashi) */ function heikin(B) {
    let o = NaN;
    let c = NaN;
    return B.map((b) => {
      const c1 = (b[1] + b[2] + b[3] + b[4]) / 4;
      const o1 = ok(o) ? (o + c) / 2 : (b[1] + b[4]) / 2;
      o = o1;
      c = c1;
      return [b[0], o1, Math.max(b[2], o1, c1), Math.min(b[3], o1, c1), c1, b[5]];
    });
  }
  function rising(B) {
    return B.map((b) => b[4] >= b[1]);
  }

  const INK = ['#F2C66B', '#7FA8E8', '#C792EA', '#5BC8C8', '#FF9F6B', '#E8EAED', '#4FD18B', '#F0646B'];
  /** p: [name, what it is called, at first, least, most, step]. run -> the lines: { v, w (width), c (colour), kind: 'line' | 'dots' | 'bars', by (a colour for each point) } */
  const IND = {
    ema: {
      name: 'Moving average, fast to react',
      tag: 'EMA',
      over: 1,
      p: [['n', 'Length', 20, 2, 500, 1]],
      run: (B, p) => [{ v: ema(closes(B), p.n), w: 2 }],
    },
    sma: {
      name: 'Moving average, simple',
      tag: 'SMA',
      over: 1,
      p: [['n', 'Length', 50, 2, 500, 1]],
      run: (B, p) => [{ v: sma(closes(B), p.n), w: 2 }],
    },
    vwap: { name: 'Average price of the day', tag: 'VWAP', over: 1, p: [], run: (B) => [{ v: vwap(B), w: 2 }] },
    bb: {
      name: 'Bollinger bands',
      tag: 'BB',
      over: 1,
      p: [
        ['n', 'Length', 20, 2, 300, 1],
        ['k', 'Width', 2, 0.5, 6, 0.1],
      ],
      run: (B, p) => {
        const c = closes(B);
        const m = sma(c, p.n);
        const d = dev(c, p.n, m);
        return [
          { v: m.map((x, i) => x + p.k * d[i]), w: 1 },
          { v: m, w: 1, dim: 1 },
          { v: m.map((x, i) => x - p.k * d[i]), w: 1 },
        ];
      },
    },
    dc: {
      name: 'Highest and lowest',
      tag: 'DC',
      over: 1,
      p: [['n', 'Length', 20, 2, 300, 1]],
      run: (B, p) => {
        const h = top(at(B, 2), p.n, 1);
        const l = top(at(B, 3), p.n, -1);
        return [
          { v: h, w: 1 },
          { v: h.map((x, i) => (x + l[i]) / 2), w: 1, dim: 1 },
          { v: l, w: 1 },
        ];
      },
    },
    st: {
      name: 'SuperTrend',
      tag: 'ST',
      over: 1,
      p: [
        ['n', 'Length', 10, 2, 100, 1],
        ['k', 'Width', 3, 0.5, 10, 0.1],
      ],
      run: (B, p, C) => {
        const [v, d] = superTrend(B, p.n, p.k);
        return [{ v, w: 2, by: d.map((x) => (x > 0 ? C.up : C.down)) }];
      },
    },
    sar: {
      name: 'Parabolic SAR',
      tag: 'SAR',
      over: 1,
      p: [
        ['s', 'Step', 0.02, 0.005, 0.2, 0.005],
        ['m', 'Maximum', 0.2, 0.05, 1, 0.05],
      ],
      run: (B, p) => [{ v: sar(B, p.s, p.m), kind: 'dots' }],
    },
    rsi: {
      name: 'Relative strength',
      tag: 'RSI',
      p: [['n', 'Length', 14, 2, 100, 1]],
      levels: [30, 70],
      span: [0, 100],
      run: (B, p) => [{ v: rsi(closes(B), p.n), w: 2 }],
    },
    macd: {
      name: 'Distance between two averages',
      tag: 'MACD',
      p: [
        ['f', 'Fast', 12, 2, 200, 1],
        ['s', 'Slow', 26, 3, 400, 1],
        ['g', 'Signal', 9, 2, 100, 1],
      ],
      levels: [0],
      scaled: 1,
      run: (B, p, C) => {
        const c = closes(B);
        const a = ema(c, p.f);
        const b = ema(c, p.s);
        const m = a.map((x, i) => x - b[i]);
        const g = ema(m, p.g);
        const h = m.map((x, i) => x - g[i]);
        return [
          {
            v: h,
            kind: 'bars',
            by: h.map((x, i) => fade(x >= 0 ? C.up : C.down, ok(h[i - 1]) && Math.abs(x) < Math.abs(h[i - 1]) ? 0.35 : 0.7)),
          },
          { v: m, w: 2 },
          { v: g, w: 1, c: '#FF9F6B' },
        ];
      },
    },
    stoch: {
      name: 'Stochastic',
      tag: 'Stoch',
      p: [
        ['n', 'Length', 14, 2, 200, 1],
        ['k', 'Smoothing', 3, 1, 50, 1],
        ['d', 'Signal', 3, 1, 50, 1],
      ],
      levels: [20, 80],
      span: [0, 100],
      run: (B, p) => {
        const h = top(at(B, 2), p.n, 1);
        const l = top(at(B, 3), p.n, -1);
        const k = sma(
          closes(B).map((c, i) => (h[i] > l[i] ? (100 * (c - l[i])) / (h[i] - l[i]) : ok(h[i]) ? 50 : NaN)),
          p.k
        );
        return [
          { v: k, w: 2 },
          { v: sma(k, p.d), w: 1, c: '#FF9F6B' },
        ];
      },
    },
    atr: {
      name: 'How much it moves',
      tag: 'ATR',
      p: [['n', 'Length', 14, 2, 100, 1]],
      scaled: 1,
      run: (B, p) => [{ v: atr(B, p.n), w: 2 }],
    },
    adx: {
      name: 'Strength of the trend',
      tag: 'ADX',
      p: [['n', 'Length', 14, 2, 100, 1]],
      levels: [25],
      run: (B, p, C) => {
        const [a, u, d] = adx(B, p.n);
        return [
          { v: a, w: 2 },
          { v: u, w: 1, c: C.up },
          { v: d, w: 1, c: C.down },
        ];
      },
    },
    obv: { name: 'Volume that pushes', tag: 'OBV', p: [], run: (B) => [{ v: obv(B), w: 2 }] },
  };
  const LOOKS = {
    bare: ['Nothing', []],
    trend: [
      'Trend',
      [
        ['ema', { n: 20 }],
        ['ema', { n: 50 }],
        ['ema', { n: 200 }],
      ],
    ],
    push: [
      'Momentum',
      [
        ['ema', { n: 20 }],
        ['rsi', {}],
        ['macd', {}],
      ],
    ],
    wild: [
      'Volatility',
      [
        ['bb', {}],
        ['atr', {}],
      ],
    ],
    day: [
      'Within the day',
      [
        ['vwap', {}],
        ['ema', { n: 9 }],
        ['stoch', {}],
      ],
    ],
  };
  const KINDS = [
    ['candles', 'Candles', 'M8 4v3|M8 17v3|*M5.500 7h5v10h-5z|M16 3v4|M16 14v6|M13.500 7h5v7h-5z'],
    ['hollow', 'Hollow candles', 'M8 4v3|M8 17v3|M5.500 7h5v10h-5z|M16 3v4|M16 14v6|M13.500 7h5v7h-5z'],
    ['ha', 'Heikin Ashi', 'M7 6v2|M7 17v2|*M5 8h4v9H5z|M12 5v2|M12 14v2|*M10 7h4v7h-4z|M17 4v2|M17 12v2|*M15 6h4v6h-4z'],
    ['bars', 'Bars', 'M8 4v16|M5 8h3|M8 16h3|M17 4v16|M14 7h3|M17 14h3'],
    ['line', 'Line', 'M4 17l5-6 4 3 7-9'],
    ['area', 'Area', 'M4 17l5-6 4 3 7-9|M4 20h16'],
    ['base', 'Above and below', 'M4 12h16|M4 16l4-9 4 10 4-7 4 3'],
  ];
  const TOOLS = [
    [
      'line',
      'Trend line',
      'M5 18.500L19 5.500|M3.500 20a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0-3 0|M17.500 4a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0-3 0',
      2,
    ],
    [
      'ray',
      'Ray',
      'M5 18L20.500 4.500|M3 19.500a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0-3 0|M11 12a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0-3 0',
      2,
    ],
    ['hor', 'Horizontal line', 'M3 12h7|M14 12h7|M10.500 12a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0-3 0', 1],
    ['ver', 'Vertical line', 'M12 3v7|M12 14v7|M10.500 12a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0-3 0', 1],
    ['chan', 'Channel', 'M4 15L17 4|M7 20L20 9', 3],
    ['rect', 'Rectangle', 'M4.500 6.500h15v11h-15z', 2],
    ['fib', 'Fibonacci', 'M4 5h16|M4 10h16|M4 14h16|M4 19h16', 2],
    ['long', 'Long position', 'M5 12h14|M5 5h14v7H5z|*M5 14h14v5H5z', 1],
    ['short', 'Short position', 'M5 12h14|M5 12h14v7H5z|*M5 5h14v5H5z', 1],
    ['path', 'Brush', 'M4 18c3 1 4-2 6-5s4-8 7-8 2 4-1 6-6 2-4 5 5 1 8 0', 0],
    ['text', 'Text', 'M5 6h14|M12 6v13', 1],
    ['ruler', 'Measure', 'M4 15.500L15.500 4 20 8.500 8.500 20z|M8 12l2 2|M11 9l2 2|M14 6l2 2', 2],
  ];
  const SETS = [
    ['line', 'ray', 'chan'],
    ['hor', 'ver'],
    ['fib'],
    ['rect'],
    ['long', 'short'],
    ['path'],
    ['text'],
    ['ruler'],
  ]; /* the bar on the left: one button for each family, with the one used last */
  const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618];
  const FIBC = ['#8F98A4', '#F0646B', '#FF9F6B', '#F2C66B', '#4FD18B', '#5BC8C8', '#7FA8E8', '#C792EA', '#C792EA'];
  const I = {
    cursor: 'M6 4l12 7-5.500 1.500L10 18z',
    undo: 'M9 7L5 11l4 4|M5 11h9a5 5 0 0 1 0 10h-3',
    redo: 'M15 7l4 4-4 4|M19 11h-9a5 5 0 0 0 0 10h3',
    wave: 'M4 17c2-8 4-8 6-3s4 4 5-3 3-7 5-6',
    photo: 'M4 8.500h3.500L9 6h6l1.500 2.500H20V19H4z|M9 13.500a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
    gear: 'M4 7h9|M17 7h3|M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0|M4 17h3|M11 17h9|M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
    full: 'M4 9V4h5|M20 9V4h-5|M4 15v5h5|M20 15v5h-5',
    small: 'M9 4v5H4|M15 4v5h5|M9 20v-5H4|M15 20v-5h5',
    magnet: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z|M6 8h4|M14 8h4',
    eye: 'M3 12s3.500-6 9-6 9 6 9 6-3.500 6-9 6-9-6-9-6z|M9.500 12a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0',
    shut: 'M4 4l16 16|M3 12s1.500-2.600 4.200-4.400|M10 6.200A9 9 0 0 1 12 6c5.500 0 9 6 9 6a17 17 0 0 1-2.700 3.300|M14 17.700A9 9 0 0 1 12 18c-3 0-5.400-1.700-7-3.300',
    bin: 'M5 7h14|M10 7V4.500h4V7|M7 7l1 12.500h8L17 7',
    bell: 'M6.500 16V11a5.500 5.500 0 0 1 11 0v5l1.500 2h-14z|M10 20.500h4',
    pen: 'M5 19l1-4L16 5l3 3L9 18z',
    lock: 'M7 11V8a5 5 0 0 1 10 0v3|M6 11h12v9H6z',
    copy: 'M8 8h11v11H8z|M5 15V5h10',
    x: 'M6 6l12 12|M18 6L6 18',
    keys: 'M3.500 7h17v10h-17z|M7 10.500h.01|M11 10.500h.01|M15 10.500h.01|M8 14h8',
  };
  const near = (x, y, a, b) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = dx * dx + dy * dy;
    const t = l ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
  };
  /** fewer points for the same hand-made line */ function thin(p, e) {
    if (p.length < 3) return p;
    let m = 0;
    let k = 0;
    for (let i = 1; i < p.length - 1; i += 1) {
      const d = near(p[i][0], p[i][1], p[0], p[p.length - 1]);
      if (d > m) {
        m = d;
        k = i;
      }
    }
    return m > e
      ? thin(p.slice(0, k + 1), e)
          .slice(0, -1)
          .concat(thin(p.slice(k), e))
      : [p[0], p[p.length - 1]];
  }

  function attach(cfg) {
    const { LC, chart, main, vol, box, card, bars, k, off, step, say } = cfg;
    const ts = chart.timeScale();
    const PREF = `fw-chart:${cfg.space}`;
    let market = cfg.market;
    const read = (key, d) => {
      try {
        return JSON.parse(localStorage.getItem(key)) ?? d;
      } catch {
        return d;
      }
    };
    const keep = (key, v) => {
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {
        /* private mode, or full */
      }
    };
    const view = {
      type: 'candles',
      ind: [],
      scale: 0,
      inv: false,
      grid: true,
      vol: true,
      mag: true,
      blue: false,
      left: true,
      ...read(PREF, {}),
    };
    if (!KINDS.some((x) => x[0] === view.type)) view.type = 'candles';
    view.ind = (Array.isArray(view.ind) ? view.ind : []).filter((x) => x && IND[x.id]).slice(0, 10);
    const save = () => keep(PREF, view);
    const phone = () => window.matchMedia('(max-width: 760px)').matches;
    const C = {
      get up() {
        return view.blue ? '#5AA9F5' : '#4FD18B';
      },
      get down() {
        return view.blue ? '#F29A4A' : '#F0646B';
      },
    };

    chart.applyOptions({
      layout: { panes: { separatorColor: '#262D35', separatorHoverColor: 'rgba(127,168,232,.16)', enableResize: true } },
    });
    // ---------------- a small window beside a button (from the bottom of the screen on a phone) ----------------
    let popped = null;
    const unpop = () => {
      if (popped) {
        popped.box.remove();
        popped.btn.setAttribute('aria-expanded', 'false');
        popped = null;
      }
    };
    function pop(btn, build, wide = false) {
      if (popped && popped.btn === btn) {
        unpop();
        return;
      }
      unpop();
      const w = el('div', `fc-pop${wide ? ' is-wide' : ''}`);
      w.setAttribute('role', 'dialog');
      popped = { btn, box: w };
      btn.setAttribute('aria-expanded', 'true');
      build(w);
      card.append(w);
      if (phone()) {
        w.classList.add('is-sheet');
        return;
      }
      const a = card.getBoundingClientRect();
      const b = btn.getBoundingClientRect();
      w.style.left = `${Math.max(8, Math.min(b.left - a.left, a.width - w.offsetWidth - 8))}px`;
      w.style.top = `${b.bottom - a.top + 6}px`;
      w.style.maxHeight = `${Math.max(220, window.innerHeight - b.bottom - 22)}px`;
    }
    document.addEventListener('pointerdown', (e) => {
      if (popped && !popped.box.contains(e.target) && !popped.btn.contains(e.target)) unpop();
    });
    const ic = (d, name, go, cls = '') => {
      const b = el('button', `fc-b ${cls}`);
      b.type = 'button';
      b.title = name;
      b.setAttribute('aria-label', name);
      b.append(icon(d));
      if (go) b.addEventListener('click', () => go(b));
      return b;
    };

    // ---------------- the kinds of candles ----------------
    let alt = null;
    const KIND = { ha: 'CandlestickSeries', bars: 'BarSeries', line: 'LineSeries', area: 'AreaSeries', base: 'BaselineSeries' };
    const T = (b) => b[0] + off();
    const bar = (b) => ({ time: T(b), open: b[1] * k(), high: b[2] * k(), low: b[3] * k(), close: b[4] * k() });
    const dot = (b) => ({ time: T(b), value: b[4] * k() });
    const fmt = { type: 'custom', minMove: 1e-9, formatter: (v) => say(v / k(), 5) };
    function kind(t) {
      view.type = t;
      if (alt) {
        chart.removeSeries(alt);
        alt = null;
      }
      const own = t === 'candles' || t === 'hollow';
      const c = own ? C : { up: CLEAR, down: CLEAR };
      main.applyOptions({
        upColor: t === 'hollow' ? CLEAR : c.up,
        downColor: c.down,
        wickUpColor: c.up,
        wickDownColor: c.down,
        borderVisible: t === 'hollow',
        borderUpColor: c.up,
        borderDownColor: c.down,
        lastValueVisible: own,
        priceLineVisible: own,
      });
      if (own) return;
      const o = { priceFormat: fmt, lastValueVisible: true, priceLineVisible: true, priceLineStyle: 2, crosshairMarkerVisible: false };
      const S = LC[KIND[t]];
      alt = chart.addSeries(
        S,
        t === 'ha'
          ? { ...o, upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false }
          : t === 'bars'
            ? { ...o, upColor: C.up, downColor: C.down, thinBars: false }
            : t === 'line'
              ? { ...o, color: '#B8C7D9', lineWidth: 2 }
              : t === 'area'
                ? { ...o, lineColor: '#B8C7D9', lineWidth: 2, topColor: 'rgba(127,168,232,.34)', bottomColor: 'rgba(127,168,232,0)' }
                : {
                    ...o,
                    topLineColor: C.up,
                    topFillColor1: fade(C.up, 0.26),
                    topFillColor2: fade(C.up, 0.02),
                    bottomLineColor: C.down,
                    bottomFillColor1: fade(C.down, 0.02),
                    bottomFillColor2: fade(C.down, 0.26),
                    lineWidth: 2,
                  }
      );
      drawAlt();
    }
    function drawAlt() {
      if (!alt) return;
      const B = bars();
      const t = view.type;
      if (t === 'base' && B.length) alt.applyOptions({ baseValue: { type: 'price', price: B[Math.max(0, B.length - 120)][4] * k() } });
      alt.setData(t === 'ha' ? heikin(B).map(bar) : t === 'bars' ? B.map(bar) : B.map(dot));
    }

    // ---------------- the indicators ----------------
    const legs = el('div', 'fc-legs');
    const over = el('div', 'fc-over');
    over.append(legs);
    box.append(over);
    let made = [];
    let hoverAt = null;
    const params = (x) =>
      Object.fromEntries(
        IND[x.id].p.map(([n, , d, a, b]) => {
          const v = Number((x.p || {})[n]);
          return [n, ok(v) ? Math.min(b, Math.max(a, v)) : d];
        })
      );
    const called = (x) => {
      const v = Object.values(params(x));
      return `${IND[x.id].tag}${v.length ? ` ${v.join(' ')}` : ''}`;
    };
    function build() {
      for (const m of made) for (const s of m.series) chart.removeSeries(s);
      made = [];
      let pane = 1;
      for (const [i, x] of view.ind.entries()) {
        const D = IND[x.id];
        const m = { x, D, series: [], lines: [], pane: 0 };
        made.push(m);
        if (x.hide) continue;
        const p = params(x);
        m.pane = D.over ? 0 : pane;
        if (!D.over) pane += 1;
        const c = x.c || INK[i % INK.length];
        const L = D.run(bars(), p, C);
        for (const l of L) {
          const o = {
            lastValueVisible: false,
            priceLineVisible: false,
            crosshairMarkerVisible: false,
            priceFormat: D.over ? fmt : { type: 'custom', minMove: 1e-9, formatter: (v) => small(D.scaled ? v / k() : v) },
          };
          const s =
            l.kind === 'bars'
              ? chart.addSeries(LC.HistogramSeries, { ...o, base: 0 }, m.pane)
              : chart.addSeries(
                  LC.LineSeries,
                  {
                    ...o,
                    color: l.c || (l.dim ? fade(c, 0.5) : c),
                    lineWidth: l.w || 1,
                    ...(l.kind === 'dots' ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.4 } : {}),
                  },
                  m.pane
                );
          if (D.span) s.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: D.span[0], maxValue: D.span[1] } }) });
          m.series.push(s);
        }
        if (!D.over && m.series[0]) {
          for (const v of D.levels || [])
            m.series[m.series.length - 1].createPriceLine({
              price: v,
              color: 'rgba(143,152,164,.4)',
              lineWidth: 1,
              lineStyle: 2,
              axisLabelVisible: false,
              title: '',
            });
        }
      }
      const P = chart.panes();
      for (let i = P.length - 1; i > 0; i -= 1)
        if (i >= pane)
          try {
            chart.removePane(i);
          } catch {
            /* already gone */
          }
      for (const [i, q] of chart.panes().entries()) q.setStretchFactor(i ? 1 : Math.max(2.6, 4.2 - 0.4 * pane));
      compute(true);
      legend();
      sizes();
    }
    const small = (v) => {
      const a = Math.abs(v);
      return !ok(v)
        ? '—'
        : a >= 1e9
          ? `${(v / 1e9).toFixed(2)}B`
          : a >= 1e6
            ? `${(v / 1e6).toFixed(2)}M`
            : a >= 1e4
              ? `${(v / 1e3).toFixed(1)}K`
              : a >= 100
                ? v.toFixed(1)
                : a >= 1
                  ? v.toFixed(2)
                  : a === 0
                    ? '0'
                    : v.toPrecision(3);
    };
    let was = '';
    /** all: everything is drawn again. Else only the end: a tick of the price */ function compute(all = false) {
      const B = bars();
      const n = B.length;
      const sig = n ? `${B[0][0]}|${n}` : '';
      const whole =
        all || !was || !n || (sig !== was && B[0][0] !== Number(was.split('|')[0])) || Math.abs(n - Number(was.split('|')[1])) > 1;
      was = sig;
      for (const m of made) {
        if (!m.series.length) continue;
        const s = m.D.over || m.D.scaled ? k() : 1;
        m.lines = m.D.run(B, params(m.x), C);
        for (const [i, l] of m.lines.entries()) {
          const pt = (j) => ({ time: T(B[j]), ...(ok(l.v[j]) ? { value: l.v[j] * s, ...(l.by ? { color: l.by[j] } : {}) } : {}) });
          if (whole) m.series[i].setData(B.map((b, j) => pt(j)));
          else for (let j = Math.max(0, n - 2); j < n; j += 1) m.series[i].update(pt(j));
        }
      }
    }
    /** the names of the indicators, with their value under the cross, each in its own part of the chart */
    function legend() {
      legs.replaceChildren();
      for (const m of made) {
        const r = el('div', `fc-leg${m.x.hide ? ' is-off' : ''}`);
        m.leg = r;
        m.vals = [];
        const n = raw('button', 'fc-leg-n', called(m.x));
        n.type = 'button';
        n.addEventListener('click', () => pop(n, (w) => tune(w, m.x)));
        r.append(n);
        const L = m.lines.length ? m.lines : [];
        for (const [i, l] of L.entries()) {
          if (l.dim) {
            m.vals.push(null);
            continue;
          }
          const v = raw('span', 'fc-leg-v');
          v.style.color = l.by ? '' : l.c || m.x.c || INK[view.ind.indexOf(m.x) % INK.length];
          m.vals.push(v);
          r.append(v);
          void i;
        }
        const eye = ic(
          m.x.hide ? I.shut : I.eye,
          'Show or hide',
          () => {
            m.x.hide = !m.x.hide;
            save();
            build();
          },
          'fc-leg-b'
        );
        const bin = ic(
          I.x,
          'Remove',
          () => {
            view.ind = view.ind.filter((y) => y !== m.x);
            save();
            build();
          },
          'fc-leg-b'
        );
        r.append(eye, bin);
        legs.append(r);
      }
      values();
      places();
    }
    function values() {
      const B = bars();
      const i = hoverAt === null ? B.length - 1 : hoverAt;
      for (const m of made)
        for (const [j, l] of (m.lines || []).entries()) {
          const v = m.vals && m.vals[j];
          if (!v) continue;
          const x = l.v[i];
          const t = !ok(x)
            ? '—'
            : m.D.over
              ? say(x, 5)
              : m.D.scaled
                ? say(Math.abs(x), 4) && `${x < 0 ? '−' : ''}${say(Math.abs(x), 4).replace(/^\$/, '')}`
                : small(x);
          if (v.textContent !== t) v.textContent = t;
          if (l.by) v.style.color = l.by[i] || '';
        }
    }
    function places() {
      const P = chart.panes();
      const b = box.getBoundingClientRect();
      const y = new Map();
      for (const m of made) {
        if (!m.leg) continue;
        const e = m.pane && P[m.pane] ? P[m.pane].getHTMLElement() : null;
        const t0 = e ? e.getBoundingClientRect().top - b.top : 0;
        const n = y.get(m.pane) || 0;
        y.set(m.pane, n + 1);
        m.leg.style.top = `${Math.round(e ? t0 + 4 - legs.offsetTop + n * 23 : 6 + n * 23)}px`;
      }
    }
    let sized = '';
    const sizes = () => {
      const s =
        chart
          .panes()
          .map((p) => p.getHeight())
          .join('|') + box.clientHeight;
      if (s !== sized) {
        sized = s;
        places();
      }
    };
    chart.subscribeCrosshairMove((e) => {
      if (!e.time) hoverAt = null;
      else {
        const t = Number(e.time) - off();
        hoverAt = where(t);
      }
      values();
    });

    // ---------------- where things are: a moment and a price, on the screen and back ----------------
    /** the candle that holds this moment */ function where(t) {
      const B = bars();
      let lo = 0;
      let hi = B.length - 1;
      if (hi < 0) return 0;
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (B[m][0] <= t) lo = m;
        else hi = m - 1;
      }
      return lo;
    }
    const X = (t) => {
      const B = bars();
      const n = B.length;
      if (!n) return -1e4;
      let i;
      if (t <= B[0][0]) i = (t - B[0][0]) / step();
      else if (t >= B[n - 1][0]) i = n - 1 + (t - B[n - 1][0]) / step();
      else {
        i = where(t);
        i += (t - B[i][0]) / Math.max(1, B[i + 1][0] - B[i][0]);
      }
      const a = ts.logicalToCoordinate(Math.floor(i));
      const b = ts.logicalToCoordinate(Math.floor(i) + 1);
      return a === null || b === null ? -1e4 : a + (b - a) * (i - Math.floor(i));
    };
    const Y = (p) => main.priceToCoordinate(p * k());
    const unX = (x) => {
      const B = bars();
      const n = B.length;
      const i = ts.coordinateToLogical(x);
      if (i === null || !n) return 0;
      return i < 0 ? B[0][0] + i * step() : i >= n ? B[n - 1][0] + (i - n + 1) * step() : B[i][0];
    };
    const unY = (y) => {
      const v = main.coordinateToPrice(y);
      return v === null ? NaN : v / k();
    };
    /** the point under the finger. With the magnet, it goes to the open, high, low or close of the candle when one of them is near */ function point(
      x,
      y,
      snap = view.mag
    ) {
      const t = unX(x);
      let p = unY(y);
      if (snap) {
        const B = bars();
        const b = B[where(t)];
        if (b && b[0] === t) {
          let d = 13;
          for (const v of [b[1], b[2], b[3], b[4]]) {
            const z = Y(v);
            if (z !== null && Math.abs(z - y) < d) {
              d = Math.abs(z - y);
              p = v;
            }
          }
        }
      }
      return { t, p };
    }

    // ---------------- what one draws ----------------
    const DRAW = () => `fw-draw:${cfg.space}:${market}`;
    let list = [];
    let sel = null;
    let tool = null;
    let draft = null;
    let hid = false;
    const past = [];
    let ahead = [];
    let orders = [];
    /* the lines of the orders, which one can pull */ let grab = null;
    let hover = null;
    let notes = { marks: [], flags: [], levels: [] }; /* what somebody did, moments and prices that count: given by the page */
    const bring = () => {
      const l = read(DRAW(), []);
      list = (Array.isArray(l) ? l : []).filter(
        (d) => d && TOOLS.some((x) => x[0] === d.k) && Array.isArray(d.a) && d.a.every((q) => ok(q.t) && ok(q.p))
      );
      sel = null;
      draft = null;
      past.length = 0;
      ahead = [];
    };
    const store = () => {
      try {
        if (list.length) localStorage.setItem(DRAW(), JSON.stringify(list.slice(-120)));
        else localStorage.removeItem(DRAW());
        const all = Object.keys(localStorage).filter((x) => x.startsWith('fw-draw:'));
        if (all.length > 80) localStorage.removeItem(all.find((x) => x !== DRAW()));
      } catch {
        /* private mode, or full */
      }
    };
    const mark = () => {
      past.push(JSON.stringify(list));
      if (past.length > 60) past.shift();
      ahead = [];
    };
    const changed = () => {
      store();
      redraw();
      buttons();
    };
    let ask = () => {};
    const redraw = () => ask();
    function undo(back = true) {
      const from = back ? past : ahead;
      if (!from.length) return;
      (back ? ahead : past).push(JSON.stringify(list));
      list = JSON.parse(from.pop());
      select(null);
      changed();
    }
    const pts = (d) => d.a.map((q) => [X(q.t), Y(q.p)]);
    const DASH = [[], [6, 5], [1.5, 4]];
    /** the lines that a drawing is made of, on the screen: to draw them, and to know what is under the finger */
    function shape(d, W, H) {
      const p = pts(d);
      const [a, b] = p;
      if (p.some((q) => q[1] === null)) return null;
      const go = (u, v, f) => {
        const dx = v[0] - u[0];
        const dy = v[1] - u[1];
        if (!dx && !dy) return v;
        const m = Math.max(W, H, 4000) * 3;
        const l = Math.hypot(dx, dy);
        return [u[0] + (dx / l) * m * f, u[1] + (dy / l) * m * f];
      };
      if (d.k === 'line') return { lines: [[a, b]], p };
      if (d.k === 'ray') return { lines: [[a, go(a, b, 1)]], p };
      if (d.k === 'hor')
        return {
          lines: [
            [
              [0, a[1]],
              [W, a[1]],
            ],
          ],
          p: [[Math.min(W - 30, Math.max(30, a[0])), a[1]]],
        };
      if (d.k === 'ver')
        return {
          lines: [
            [
              [a[0], 0],
              [a[0], H],
            ],
          ],
          p: [[a[0], H / 2]],
        };
      if (d.k === 'rect' || d.k === 'ruler')
        return { box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])], p };
      if (d.k === 'path') return { lines: p.slice(1).map((q, i) => [p[i], q]), p: [] };
      if (d.k === 'text') return { box: [a[0], a[1] - 12, d.w || 60, 24], p: [] };
      if (d.k === 'chan') {
        const c = p[2];
        if (!c) return { lines: [[a, b]], p };
        const s = (b[1] - a[1]) / (b[0] - a[0] || 1);
        const dy = c[1] - (a[1] + s * (c[0] - a[0]));
        const a2 = [a[0], a[1] + dy];
        const b2 = [b[0], b[1] + dy];
        return {
          lines: [
            [a, b],
            [a2, b2],
          ],
          mid: [
            [a[0], a[1] + dy / 2],
            [b[0], b[1] + dy / 2],
          ],
          fill: [a, b, b2, a2],
          p: [a, b, [(a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2]],
        };
      }
      if (d.k === 'fib') {
        const x0 = Math.min(a[0], b[0]);
        const x1 = Math.max(a[0], b[0]);
        return {
          lines: FIB.map((f) => {
            const y = Y(d.a[1].p + (d.a[0].p - d.a[1].p) * f);
            return y === null
              ? null
              : [
                  [x0, y],
                  [x1, y],
                ];
          }),
          diag: [a, b],
          p,
        };
      }
      if (d.k === 'long' || d.k === 'short') {
        const x0 = a[0];
        const x1 = p[1][0];
        return {
          box: [Math.min(x0, x1), Math.min(p[1][1], p[2][1]), Math.abs(x1 - x0), Math.abs(p[1][1] - p[2][1])],
          entry: a[1],
          take: p[1][1],
          stop: p[2][1],
          p: [
            [x0, a[1]],
            [x1, p[1][1]],
            [x1, p[2][1]],
          ],
        };
      }
      return { lines: [], p };
    }
    const pc = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(Math.abs(x) >= 100 ? 0 : 2)}%`;
    function tag(g, x, y, text, bg, fg = '#0B0D10', al = 'left') {
      g.font = "600 11px 'Inter',system-ui,sans-serif";
      const w = g.measureText(text).width + 12;
      const x0 = al === 'right' ? x - w : al === 'center' ? x - w / 2 : x;
      g.fillStyle = bg;
      g.beginPath();
      g.roundRect(x0, y - 9, w, 18, 5);
      g.fill();
      g.fillStyle = fg;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.fillText(text, x0 + 6, y + 0.5);
      return w;
    }
    function one(g, d, W, H, on) {
      const s = shape(d, W, H);
      if (!s) return;
      const c = d.c || '#7FA8E8';
      g.lineWidth = d.w0 || 2;
      g.strokeStyle = c;
      g.setLineDash(DASH[d.s || 0]);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const stroke = (l) => {
        g.beginPath();
        g.moveTo(l[0][0], l[0][1]);
        g.lineTo(l[1][0], l[1][1]);
        g.stroke();
      };
      if (d.k === 'fib') {
        g.lineWidth = 1;
        g.font = "500 11px 'Inter',system-ui,sans-serif";
        for (const [i, l] of s.lines.entries()) {
          if (!l) continue;
          const n = s.lines[i + 1];
          if (n) {
            g.fillStyle = fade(FIBC[i + 1], 0.07);
            g.fillRect(l[0][0], Math.min(l[0][1], n[0][1]), l[1][0] - l[0][0], Math.abs(n[0][1] - l[0][1]));
          }
          g.strokeStyle = FIBC[i];
          stroke(l);
          g.fillStyle = FIBC[i];
          g.textBaseline = 'bottom';
          g.textAlign = 'left';
          g.fillText(`${FIB[i]}  ${say(d.a[1].p + (d.a[0].p - d.a[1].p) * FIB[i], 5)}`, l[0][0] + 5, l[0][1] - 3);
        }
        g.strokeStyle = fade(c, 0.5);
        g.setLineDash([4, 4]);
        stroke(s.diag);
      } else if (d.k === 'path') {
        g.beginPath();
        for (const [i, l] of s.lines.entries()) {
          if (!i) g.moveTo(l[0][0], l[0][1]);
          g.lineTo(l[1][0], l[1][1]);
        }
        g.stroke();
      } else if (d.k === 'rect') {
        g.fillStyle = fade(c, 0.13);
        g.fillRect(...s.box);
        g.strokeRect(...s.box);
      } else if (d.k === 'text') {
        g.setLineDash([]);
        g.font = "600 14px 'Inter',system-ui,sans-serif";
        g.textBaseline = 'middle';
        g.textAlign = 'left';
        d.w = Math.max(16, g.measureText(d.x || '').width + 10);
        g.fillStyle = c;
        g.fillText(d.x || '', s.box[0] + 5, s.box[1] + 12);
      } else if (d.k === 'ruler') {
        const up = d.a[1].p >= d.a[0].p;
        const q = up ? C.up : C.down;
        g.setLineDash([]);
        g.fillStyle = fade(q, 0.14);
        g.fillRect(...s.box);
        g.strokeStyle = q;
        g.lineWidth = 1;
        const [a, b] = s.p;
        const mx = (a[0] + b[0]) / 2;
        stroke([
          [mx, a[1]],
          [mx, b[1]],
        ]);
        stroke([
          [a[0], (a[1] + b[1]) / 2],
          [b[0], (a[1] + b[1]) / 2],
        ]);
        const B = bars();
        const i0 = where(Math.min(d.a[0].t, d.a[1].t));
        const i1 = where(Math.max(d.a[0].t, d.a[1].t));
        let v = 0;
        for (let i = i0; i <= i1; i += 1) v += B[i] ? B[i][5] || 0 : 0;
        const sec = Math.abs(d.a[1].t - d.a[0].t);
        const dur =
          sec >= 86_400
            ? `${(sec / 86_400).toFixed(sec % 86_400 ? 1 : 0)}d`
            : sec >= 3600
              ? `${(sec / 3600).toFixed(sec % 3600 ? 1 : 0)}h`
              : `${Math.round(sec / 60)}m`;
        const yy = b[1] < a[1] ? Math.max(12, b[1] - 26) : Math.min(H - 30, b[1] + 16);
        tag(g, mx, yy, `${pc((d.a[1].p / d.a[0].p - 1) * 100)}   ${Math.round(sec / step())} × ${dur}`, q, '#0B0D10', 'center');
        if (v > 0) tag(g, mx, yy + (b[1] < a[1] ? -20 : 20), `$${small(v)}`, '#262D35', '#C9D2DC', 'center');
      } else if (d.k === 'long' || d.k === 'short') {
        const x = s.box[0];
        const w = s.box[2];
        g.setLineDash([]);
        g.fillStyle = fade(C.up, 0.15);
        g.fillRect(x, Math.min(s.entry, s.take), w, Math.abs(s.take - s.entry));
        g.fillStyle = fade(C.down, 0.15);
        g.fillRect(x, Math.min(s.entry, s.stop), w, Math.abs(s.stop - s.entry));
        g.strokeStyle = '#E8EAED';
        g.lineWidth = 1;
        stroke([
          [x, s.entry],
          [x + w, s.entry],
        ]);
        const e = d.a[0].p;
        const gain = (d.a[1].p / e - 1) * 100;
        const loss = (d.a[2].p / e - 1) * 100;
        const dir = d.k === 'long' ? 1 : -1;
        const m = x + w / 2;
        tag(g, m, s.take + (dir > 0 ? -12 : 12), `${word('Target')} ${say(d.a[1].p, 5)}  ${pc(gain)}`, C.up, '#0B0D10', 'center');
        tag(g, m, s.stop + (dir > 0 ? 12 : -12), `${word('Stop')} ${say(d.a[2].p, 5)}  ${pc(loss)}`, C.down, '#0B0D10', 'center');
        tag(
          g,
          m,
          s.entry,
          `${word('Ratio')} ${(Math.abs(d.a[1].p - e) / Math.max(1e-30, Math.abs(d.a[2].p - e))).toFixed(2)}`,
          '#262D35',
          '#E8EAED',
          'center'
        );
      } else {
        if (s.fill) {
          g.fillStyle = fade(c, 0.09);
          g.beginPath();
          s.fill.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
          g.closePath();
          g.fill();
        }
        for (const l of s.lines) if (l) stroke(l);
        if (s.mid) {
          g.setLineDash([4, 5]);
          g.lineWidth = 1;
          g.strokeStyle = fade(c, 0.6);
          stroke(s.mid);
        }
        if (d.k === 'hor') tag(g, 6, s.p[0][1] - 13, say(d.a[0].p, 5), fade('#0B0D10', 0.75), c);
      }
      g.setLineDash([]);
      if (on)
        for (const q of s.p) {
          g.beginPath();
          g.arc(q[0], q[1], 5.5, 0, Math.PI * 2);
          g.fillStyle = '#0B0D10';
          g.fill();
          g.lineWidth = 2;
          g.strokeStyle = '#E8EAED';
          g.stroke();
        }
    }
    /** the lines of the orders and of the position. drag: they can be pulled up and down */
    function order(g, o, W) {
      const y = Y(o.price);
      if (y === null) return;
      const c = o.color;
      g.strokeStyle = c;
      g.lineWidth = o.solid ? 1.5 : 1;
      g.setLineDash(o.solid ? [] : [5, 4]);
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
      g.setLineDash([]);
      if (!o.text) return;
      const t = `${word(o.text)}${o.sub ? `  ${o.sub}` : ''}`;
      g.font = "600 11px 'Inter',system-ui,sans-serif";
      const w = g.measureText(t).width + (o.drag ? 30 : 14);
      o.x0 = W - w - 10;
      o.x1 = W - 10;
      g.fillStyle = o.drag ? '#11161B' : fade('#11161B', 0.86);
      g.strokeStyle = c;
      g.lineWidth = grab && grab.o === o ? 2 : 1;
      g.beginPath();
      g.roundRect(o.x0, y - 11, w, 22, 6);
      g.fill();
      g.stroke();
      if (o.drag) {
        g.fillStyle = c;
        for (const dy of [-3.5, 0, 3.5])
          for (const dx of [8, 12]) {
            g.beginPath();
            g.arc(o.x0 + dx, y + dy, 1.1, 0, 7);
            g.fill();
          }
      }
      g.fillStyle = c;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.fillText(t, o.x0 + (o.drag ? 20 : 7), y + 0.5);
    }
    /** what somebody did, on the candle where it happened: under it what brings tokens in or puts them away, above it what goes out. Several at once: one above the other */
    function drawNotes(g, W, H) {
      const B = bars();
      if (!B.length) return;
      const font = (px) => {
        g.font = `700 ${px}px 'Inter',system-ui,sans-serif`;
      };
      g.setLineDash([]);
      for (const l of notes.levels) {
        const y = Y(l.price);
        if (y === null || y < 4 || y > H - 4) continue;
        g.strokeStyle = fade(l.color, 0.75);
        g.lineWidth = 1;
        g.setLineDash([7, 5]);
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(W, y);
        g.stroke();
        g.setLineDash([]);
        tag(g, 6, y - 13, l.label, fade('#0B0D10', 0.78), l.color);
      }
      for (const f of notes.flags) {
        if (f.at < B[0][0] - step()) continue;
        const x = X(B[where(f.at)][0]);
        if (x < -2 || x > W + 2) continue;
        g.strokeStyle = fade(f.color, 0.8);
        g.lineWidth = 1;
        g.setLineDash([3, 4]);
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, H);
        g.stroke();
        g.setLineDash([]);
        font(11);
        const w = g.measureText(f.label).width + 12;
        tag(g, Math.max(4, Math.min(W - w - 4, x + 5)), H - 40, f.label, f.color);
      }
      const seen = new Map();
      for (const m of notes.marks) {
        m.x = -1e3;
        if (m.at < B[0][0]) continue;
        const i = where(m.at);
        const b = B[i];
        const x = X(b[0]);
        if (x < -12 || x > W + 12) continue;
        const up = !!m.above;
        const k = `${i}|${up}`;
        const n = seen.get(k) || 0;
        seen.set(k, n + 1);
        if (n > 3) continue;
        const edge = Y(up ? b[2] : b[3]);
        if (edge === null) continue;
        const y = Math.max(11, Math.min(H - 11, edge + (up ? -1 : 1) * (17 + n * 20)));
        m.x = x;
        m.y = y;
        if (!n) {
          g.strokeStyle = fade(m.color, 0.7);
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(x, edge + (up ? -2 : 2));
          g.lineTo(x, y + (up ? 9 : -9));
          g.stroke();
        }
        font(10);
        const w = Math.max(21, g.measureText(m.tag).width + 9);
        g.fillStyle = '#0B0D10';
        g.beginPath();
        g.roundRect(x - w / 2 - 1.5, y - 10, w + 3, 20, 6.5);
        g.fill();
        g.fillStyle = m.color;
        g.beginPath();
        g.roundRect(x - w / 2, y - 8.5, w, 17, 5);
        g.fill();
        g.fillStyle = '#0B0D10';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(m.tag, x, y + 0.5);
      }
    }
    const noteAt = (x, y, far) => notes.marks.filter((m) => Math.abs(m.x - x) < far && Math.abs(m.y - y) < far);
    const card_ = el('div', 'fc-note');
    card_.hidden = true;
    box.append(card_);
    let shut_ = null;
    function showNote(l) {
      clearTimeout(shut_);
      if (!l.length || !cfg.note) {
        card_.hidden = true;
        return;
      }
      card_.replaceChildren(cfg.note(l));
      card_.hidden = false;
      const m = l[0];
      const w = card_.offsetWidth;
      const h = card_.offsetHeight;
      card_.style.left = `${Math.max(6, Math.min(box.clientWidth - w - 6, m.x - w / 2))}px`;
      card_.style.top = `${m.y - h - 16 > 4 ? m.y - h - 16 : m.y + 18}px`;
    }
    function paint(g, size) {
      const W = size.width;
      const H = size.height;
      g.save();
      drawNotes(g, W, H);
      if (!hid) {
        for (const d of list) if (d !== sel) one(g, d, W, H, d === hover);
        if (sel) one(g, sel, W, H, true);
        if (draft) one(g, draft, W, H, true);
      }
      for (const o of orders) if (o.price > 0) order(g, o, W);
      g.restore();
    }
    const plane = [
      { zOrder: () => 'top', renderer: () => ({ draw: (t) => t.useMediaCoordinateSpace((s) => paint(s.context, s.mediaSize)) }) },
    ];
    let axis = [];
    const flag = (p, color) => ({
      coordinate: () => {
        const y = Y(p());
        return y === null ? -100 : y;
      },
      text: () => say(p(), 5),
      textColor: () => '#0B0D10',
      backColor: () => color,
      visible: () => true,
      tickVisible: () => true,
    });
    const flags = () => {
      axis = [
        ...orders.filter((o) => o.price > 0).map((o) => flag(() => o.price, o.color)),
        ...list.filter((d) => d.k === 'hor' && !hid).map((d) => flag(() => d.a[0].p, d.c || '#7FA8E8')),
      ];
    };
    main.attachPrimitive({
      attached: (p) => {
        ask = () => {
          flags();
          p.requestUpdate();
        };
      },
      detached: () => {},
      updateAllViews: () => {},
      paneViews: () => plane,
      priceAxisViews: () => axis,
    });

    // ---------------- the finger: choosing, moving, drawing ----------------
    const glass = el('div', 'fc-glass');
    box.append(glass);
    const size = () => [ts.width(), chart.panes()[0].getHeight()];
    function under(x, y, far) {
      const [W, H] = size();
      if (x > W || y > H) return null;
      for (const o of orders) {
        if (!o.drag) continue;
        const z = Y(o.price);
        if (z !== null && Math.abs(z - y) < far && x >= o.x0 - 4) return { o };
      }
      if (hid) return null;
      if (sel) {
        const s = shape(sel, W, H);
        if (s && !sel.lk) for (const [i, q] of s.p.entries()) if (Math.hypot(q[0] - x, q[1] - y) < far + 5) return { d: sel, i };
      }
      for (const d of [...list].reverse()) {
        const s = shape(d, W, H);
        if (!s) continue;
        let hit = (s.lines || []).some((l) => l && near(x, y, l[0], l[1]) < far) || (s.diag && near(x, y, s.diag[0], s.diag[1]) < far);
        if (!hit && s.box) {
          const [bx, by, bw, bh] = s.box;
          const inside = x > bx - far && x < bx + bw + far && y > by - far && y < by + bh + far;
          hit = inside && (d.k !== 'rect' || d === sel || x < bx + far || x > bx + bw - far || y < by + far || y > by + bh - far);
        }
        if (hit) return { d, i: -1 };
      }
      return null;
    }
    const here = (e) => {
      const b = box.getBoundingClientRect();
      return [e.clientX - b.left, e.clientY - b.top];
    };
    const still = (on) => chart.applyOptions({ handleScroll: on, handleScale: on });
    const mini = el('div', 'fc-mini');
    mini.hidden = true;
    box.append(mini);
    function select(d) {
      sel = d;
      mini.hidden = !d;
      if (d) {
        const sw = el('div', 'fc-sw');
        for (const c of INK) {
          const b = el('button');
          b.type = 'button';
          b.style.background = c;
          b.setAttribute('aria-label', 'Colour');
          b.setAttribute('aria-pressed', String((d.c || '#7FA8E8') === c));
          b.addEventListener('click', () => {
            mark();
            d.c = c;
            view.ink = c;
            save();
            changed();
            select(d);
          });
          sw.append(b);
        }
        const plain = ['fib', 'long', 'short', 'ruler'].includes(d.k);
        const w = raw('button', 'fc-b', `${d.w0 || 2}px`);
        w.type = 'button';
        w.title = 'Width';
        w.addEventListener('click', () => {
          mark();
          d.w0 = ((d.w0 || 2) % 4) + 1;
          changed();
          select(d);
        });
        const s = raw('button', 'fc-b', ['—', '- -', '···'][d.s || 0]);
        s.type = 'button';
        s.title = 'Style';
        s.addEventListener('click', () => {
          mark();
          d.s = ((d.s || 0) + 1) % 3;
          changed();
          select(d);
        });
        const copy = ic(I.copy, 'Copy', () => {
          mark();
          const n = JSON.parse(JSON.stringify(d));
          const dp = unY(0) - unY(26) || 0;
          for (const q of n.a) q.p -= dp;
          list.push(n);
          changed();
          select(n);
        });
        const lk = ic(I.lock, 'Lock', () => {
          d.lk = !d.lk;
          changed();
          select(d);
        });
        lk.setAttribute('aria-pressed', String(!!d.lk));
        mini.replaceChildren(
          ...(plain ? [] : [sw, ...(d.k === 'text' ? [] : [w, s])]),
          copy,
          lk,
          ic(I.bin, 'Delete', () => drop(d), 'is-bin')
        );
      }
      redraw();
      buttons();
    }
    const drop = (d) => {
      mark();
      list = list.filter((x) => x !== d);
      select(null);
      changed();
    };
    /** the tool in hand. null: none, one moves the chart */
    function take(t) {
      unpop();
      tool = tool === t ? null : t;
      draft = null;
      select(null);
      glass.classList.toggle('is-on', !!tool);
      hint();
      buttons();
      redraw();
    }
    const tip = el('p', 'fc-tip');
    tip.hidden = true;
    box.append(tip);
    const FIRST = {
      alert: 'Press the price where you want to be told.',
      path: 'Draw with your finger, or with the mouse button down.',
      text: 'Press where the words go.',
      long: 'Press the price where you would buy.',
      short: 'Press the price where you would sell.',
      hor: 'Press the price.',
      ver: 'Press the moment.',
    };
    function hint() {
      tip.hidden = !tool;
      if (!tool) return;
      const n = draft ? draft.a.length : 0;
      tip.replaceChildren(
        el(
          'span',
          '',
          n > 1 && tool === 'chan' && draft.a.length === 3
            ? 'Now the width of the channel.'
            : n
              ? 'Now where it ends.'
              : FIRST[tool] || 'Press where it begins.'
        ),
        ic(I.x, 'Stop drawing', () => take(null))
      );
    }
    const finish = () => {
      const d = draft;
      draft = null;
      const t = tool;
      if (t === 'ruler') {
        list = list.filter((x) => x.k !== 'ruler');
      }
      mark();
      list.push(d);
      changed();
      tool = null;
      glass.classList.remove('is-on');
      hint();
      select(d);
    };
    function begin(x, y) {
      const q = point(x, y);
      if (!ok(q.p)) return;
      const c = view.ink || '#7FA8E8';
      if (tool === 'alert') {
        take(null);
        cfg.alert(q.p);
        return;
      }
      if (tool === 'hor' || tool === 'ver') {
        draft = { k: tool, a: [q], c };
        finish();
        return;
      }
      if (tool === 'text') {
        const i = el('input', 'fc-type');
        i.type = 'text';
        i.maxLength = 80;
        i.placeholder = word('Your words');
        i.style.left = `${Math.min(x, box.clientWidth - 190)}px`;
        i.style.top = `${y - 17}px`;
        box.append(i);
        const done = (yes) => {
          if (!i.isConnected) return;
          const v = i.value.trim();
          i.remove();
          if (yes && v) {
            draft = { k: 'text', a: [q], c, x: v };
            finish();
          } else take(null);
        };
        i.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') done(true);
          if (e.key === 'Escape') done(false);
        });
        i.addEventListener('blur', () => done(true));
        setTimeout(() => i.focus(), 0);
        return;
      }
      if (tool === 'long' || tool === 'short') {
        const B = bars();
        const a = atr(B, 14);
        const r = Math.max((a[a.length - 1] || 0) * 2, q.p * 0.004);
        const s = tool === 'long' ? 1 : -1;
        const [W] = size();
        const px = Math.abs(X(B[B.length - 1][0]) - X(B[B.length - 1][0] - step())) || 8;
        const n = Math.max(6, Math.round(Math.min(190, W * 0.32) / px));
        draft = {
          k: tool,
          a: [q, { t: q.t + n * step(), p: q.p + s * 2 * r }, { t: q.t + n * step(), p: Math.max(q.p * 0.02, q.p - s * r) }],
        };
        finish();
        return;
      }
      draft = { k: tool, a: tool === 'path' ? [q] : [q, { ...q }], c };
      hint();
    }
    let down = null;
    let moved = false;
    glass.addEventListener('pointerdown', (e) => {
      if (!tool || e.button > 0) return;
      e.preventDefault();
      glass.setPointerCapture(e.pointerId);
      const [x, y] = here(e);
      moved = false;
      down = [x, y];
      if (!draft) begin(x, y);
      else if (tool === 'chan' && draft.a.length === 2) {
        draft.a.push({ ...point(x, y) });
        hint();
      }
    });
    glass.addEventListener('pointermove', (e) => {
      const [x, y] = here(e);
      const q = point(x, y);
      try {
        chart.setCrosshairPosition(y >= 0 ? main.coordinateToPrice(y) : 0, q.t + off(), main);
      } catch {
        /* outside of the candles */
      }
      if (!draft) return;
      if (down && Math.hypot(x - down[0], y - down[1]) > 5) moved = true;
      if (tool === 'path') {
        if (down) {
          const p = { t: fine(x), p: unY(y) };
          if (ok(p.p)) draft.a.push(p);
        }
      } else draft.a[draft.a.length - 1] = e.shiftKey && draft.a.length === 2 && tool !== 'rect' ? { t: q.t, p: draft.a[0].p } : q;
      redraw();
    });
    glass.addEventListener('pointerup', (e) => {
      if (!draft) {
        down = null;
        return;
      }
      const [x, y] = here(e);
      if (tool === 'path') {
        down = null;
        if (draft.a.length < 2) {
          draft = null;
          return;
        }
        const p = thin(
          draft.a.map((q) => [X(q.t), Y(q.p), q]),
          1.2
        );
        draft.a = p.map((q) => q[2]);
        finish();
        return;
      }
      if (!moved && !draft.half) {
        draft.half = true;
        down = null;
        return;
      }
      if (tool === 'chan' && draft.a.length === 2) {
        draft.a.push({ ...point(x, y) });
        draft.half = true;
        down = null;
        moved = false;
        hint();
        return;
      }
      delete draft.half;
      down = null;
      if (draft.a[0].t === draft.a[1].t && draft.a[0].p === draft.a[1].p) {
        draft = null;
        hint();
        return;
      }
      finish();
    });
    glass.addEventListener('pointercancel', () => {
      down = null;
      draft = null;
      redraw();
    });
    /** a moment between two candles, for a line made by hand */ const fine = (x) => {
      const a = unX(x);
      const xa = X(a);
      const w = X(a + step()) - xa || 1;
      return a + ((x - xa) / w) * step();
    };
    glass.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const c = box.querySelector('.tv-lightweight-charts');
        if (c)
          c.dispatchEvent(
            new WheelEvent('wheel', {
              deltaX: e.deltaX,
              deltaY: e.deltaY,
              deltaMode: e.deltaMode,
              clientX: e.clientX,
              clientY: e.clientY,
              bubbles: true,
              cancelable: true,
            })
          );
      },
      { passive: false }
    );
    // nothing in hand: what is under the finger can be chosen and moved. The chart must not move with it, so its own listeners are left out
    const plot = cfg.plot || box;
    const stop = (e) => {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    };
    plot.addEventListener(
      'pointerdown',
      (e) => {
        if (tool || e.button > 0) return;
        const [x, y] = here(e);
        const h = under(x, y, e.pointerType === 'mouse' ? 7 : 15);
        if (!h) {
          if (sel) select(null);
          if (e.pointerType !== 'mouse') {
            const l = noteAt(x, y, 17);
            showNote(l);
            if (l.length) shut_ = setTimeout(() => showNote([]), 6000);
          }
          return;
        }
        grab = { ...h, x, y, id: e.pointerId, was: h.d ? JSON.stringify(h.d.a) : h.o.price, moved: false };
        if (h.d && h.d !== sel) select(h.d);
        still(false);
        plot.setPointerCapture(e.pointerId);
      },
      true
    );
    for (const n of ['mousedown', 'touchstart'])
      plot.addEventListener(
        n,
        (e) => {
          if (grab) stop(e);
        },
        { capture: true, passive: false }
      );
    for (const n of ['mousemove', 'touchmove'])
      plot.addEventListener(
        n,
        (e) => {
          if (grab) stop(e);
        },
        { capture: true, passive: false }
      );
    plot.addEventListener(
      'pointermove',
      (e) => {
        const [x, y] = here(e);
        if (!grab) {
          if (e.pointerType !== 'mouse' || tool) return;
          const h = under(x, y, 6);
          const d = h && h.d ? h.d : null;
          if (d !== hover) {
            hover = d;
            redraw();
          }
          const nt = h ? [] : noteAt(x, y, 12);
          if (nt.length || !card_.hidden) showNote(nt);
          plot.style.cursor = nt.length ? 'help' : h ? (h.o ? 'ns-resize' : h.i >= 0 ? 'grab' : 'pointer') : '';
          return;
        }
        if (e.pointerId !== grab.id) return;
        if (!grab.moved && Math.hypot(x - grab.x, y - grab.y) < 3) return;
        if (!grab.moved && grab.d && !grab.d.lk) mark();
        grab.moved = true;
        if (grab.o) {
          const p = unY(y);
          if (p > 0) {
            grab.o.price = p;
            if (cfg.pull) cfg.pull(grab.o, p, false);
            redraw();
          }
          return;
        }
        const d = grab.d;
        if (d.lk) return;
        const a = JSON.parse(grab.was);
        if (grab.i >= 0) {
          const q = point(x, y);
          if (d.k === 'long' || d.k === 'short') {
            const s = d.k === 'long' ? 1 : -1;
            if (grab.i === 0) {
              a[0].p = q.p;
              a[0].t = Math.min(q.t, a[1].t - step());
            } else {
              a[grab.i].p = q.p;
              a[1].t = a[2].t = Math.max(q.t, a[0].t + step());
            }
            if (s * (a[1].p - a[0].p) <= 0 || s * (a[0].p - a[2].p) <= 0) return;
            d.a = a;
          } else if (d.k === 'chan' && grab.i === 2) {
            d.a[2] = q;
          } else if (d.k === 'hor') {
            d.a = [{ ...a[0], p: q.p }];
          } else if (d.k === 'ver') {
            d.a = [{ ...a[0], t: q.t }];
          } else {
            a[grab.i] = q;
            d.a = a;
          }
        } else {
          const dt = Math.round((fine(x) - fine(grab.x)) / step()) * step();
          const r = unY(y) / unY(grab.y);
          const add = unY(y) - unY(grab.y);
          if (!ok(r)) return;
          d.a = a.map((q) => ({ t: d.k === 'hor' ? q.t : q.t + dt, p: d.k === 'ver' ? q.p : view.scale === 1 ? q.p * r : q.p + add }));
        }
        redraw();
      },
      true
    );
    const free = (e) => {
      if (!grab || e.pointerId !== grab.id) return;
      const g = grab;
      grab = null;
      still(true);
      if (g.o) {
        if (g.moved && cfg.pull) cfg.pull(g.o, g.o.price, true);
        redraw();
      } else if (g.moved) changed();
    };
    plot.addEventListener('pointerup', free, true);
    plot.addEventListener('pointercancel', free, true);
    plot.addEventListener('dblclick', (e) => {
      const [x, y] = here(e);
      const h = under(x, y, 7);
      if (h && h.d && h.d.k === 'text') {
        const t = window.prompt(word('Your words'), h.d.x || '');
        if (t !== null && t.trim()) {
          mark();
          h.d.x = t.trim().slice(0, 80);
          changed();
        }
      }
    });

    // ---------------- the bars of tools ----------------
    const rail = cfg.rail;
    const B = {};
    const toolOf = (t) => TOOLS.find((x) => x[0] === t);
    function family(set) {
      const w = el('span', 'fc-group');
      const put = (t) => {
        const [, n, d] = toolOf(t);
        const b = ic(d, n, () => take(t));
        b.dataset.tool = t;
        w.replaceChildren(b);
        if (set.length > 1) {
          const m = el('button', 'fc-more');
          m.type = 'button';
          m.title = 'Others';
          m.setAttribute('aria-label', 'Others');
          m.addEventListener('click', (e) => {
            e.stopPropagation();
            pop(m, (box_) => {
              for (const x of set) {
                const [, n2, d2] = toolOf(x);
                const r = el('button', 'fc-row');
                r.type = 'button';
                r.append(icon(d2), el('span', '', n2));
                r.addEventListener('click', () => {
                  put(x);
                  view.last = { ...view.last, [set[0]]: x };
                  save();
                  take(x);
                });
                box_.append(r);
              }
            });
          });
          w.append(m);
        }
      };
      const was_ = (view.last || {})[set[0]];
      put(set.includes(was_) ? was_ : set[0]);
      return w;
    }
    if (rail) {
      B.cur = ic(I.cursor, 'Move the chart', () => take(null));
      B.mag = ic(I.magnet, 'Magnet: stick to the candles', () => {
        view.mag = !view.mag;
        save();
        buttons();
      });
      B.hid = ic(I.eye, 'Show or hide the drawings', () => {
        hid = !hid;
        select(null);
        buttons();
        redraw();
      });
      B.bin = ic(I.bin, 'Delete all the drawings', () => {
        if (!list.length) return;
        mark();
        list = [];
        select(null);
        changed();
      });
      rail.replaceChildren(B.cur, ...SETS.map(family), el('i', 'fc-sep'), B.mag, B.hid, B.bin);
    }
    const bar_ = cfg.bar;
    B.kind = el('button', 'fc-b fc-t');
    B.kind.type = 'button';
    B.kind.title = 'Kind of candles';
    B.kind.addEventListener('click', () =>
      pop(B.kind, (w) => {
        for (const [t, n, d] of KINDS) {
          const b = el('button', 'fc-row');
          b.type = 'button';
          b.setAttribute('aria-pressed', String(view.type === t));
          b.append(icon(d), el('span', '', n));
          b.addEventListener('click', () => {
            kind(t);
            save();
            unpop();
            buttons();
          });
          w.append(b);
        }
      })
    );
    B.ind = el('button', 'fc-b fc-t');
    B.ind.type = 'button';
    B.ind.append(icon(I.wave), el('span', '', 'Indicators'));
    B.ind.addEventListener('click', () => pop(B.ind, choose, true));
    B.draw = el('button', 'fc-b fc-t fc-phone');
    B.draw.type = 'button';
    B.draw.append(icon(I.pen), el('span', '', 'Draw'));
    B.draw.addEventListener('click', () =>
      pop(
        B.draw,
        (w) => {
          w.append(el('h3', '', 'Draw on the chart'));
          const g = el('div', 'fc-grid');
          for (const [t, n, d] of TOOLS) {
            const b = el('button', 'fc-cell');
            b.type = 'button';
            b.dataset.tool = t;
            b.append(icon(d, 22), el('span', '', n));
            b.addEventListener('click', () => take(t));
            g.append(b);
          }
          w.append(g);
          const r = el('div', 'fc-two');
          const mag = el('button', 'btn btn-neutral btn-sm', view.mag ? 'Magnet is on' : 'Magnet is off');
          mag.type = 'button';
          mag.addEventListener('click', () => {
            view.mag = !view.mag;
            save();
            mag.textContent = view.mag ? 'Magnet is on' : 'Magnet is off';
            buttons();
          });
          const all = el('button', 'btn btn-neutral btn-sm', 'Delete all');
          all.type = 'button';
          all.disabled = !list.length;
          all.addEventListener('click', () => {
            mark();
            list = [];
            select(null);
            changed();
            unpop();
          });
          r.append(mag, all);
          w.append(r);
        },
        true
      )
    );
    B.undo = ic(I.undo, 'Undo', () => undo(true));
    B.redo = ic(I.redo, 'Redo', () => undo(false));
    if (cfg.alert) B.bell = ic(I.bell, 'Tell me when it reaches a price', () => take('alert'));
    B.shot = ic(I.photo, 'A picture of this chart', () => picture());
    B.gear = ic(I.gear, 'Settings of the chart', (b) => pop(b, settings));
    B.full = ic(I.full, 'Whole screen', () => full());
    if (bar_) bar_.append(B.kind, B.ind, B.draw, el('i', 'fc-gap'), B.undo, B.redo, ...(B.bell ? [B.bell] : []), B.shot, B.gear, B.full);
    function buttons() {
      const kd = KINDS.find((x) => x[0] === view.type);
      if (B.kind.dataset.k !== view.type) {
        B.kind.dataset.k = view.type;
        B.kind.replaceChildren(icon(kd[2]));
      }
      B.ind.classList.toggle('is-some', view.ind.length > 0);
      B.undo.disabled = !past.length;
      B.redo.disabled = !ahead.length;
      if (B.bell) B.bell.setAttribute('aria-pressed', String(tool === 'alert'));
      B.draw.setAttribute('aria-pressed', String(!!tool && tool !== 'alert'));
      if (rail) {
        B.cur.setAttribute('aria-pressed', String(!tool));
        B.mag.setAttribute('aria-pressed', String(view.mag));
        B.hid.setAttribute('aria-pressed', String(hid));
        B.bin.disabled = !list.length;
        for (const b of rail.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
      }
    }
    /** the list of the indicators: some looks that are ready, then each of them */
    function choose(w) {
      const draw = () => {
        w.replaceChildren();
        w.append(el('h3', '', 'Indicators'));
        const ch = el('div', 'fc-chips');
        for (const [, [n, l]] of Object.entries(LOOKS)) {
          const b = el('button', '', n);
          b.type = 'button';
          b.addEventListener('click', () => {
            view.ind = l.map(([id, p]) => ({ id, p }));
            save();
            build();
            buttons();
            draw();
          });
          ch.append(b);
        }
        w.append(ch);
        if (view.ind.length) {
          const u = el('ul', 'fc-list');
          for (const x of view.ind) {
            const li = el('li');
            const n = el('button', 'fc-row');
            n.type = 'button';
            const i = el('i', 'fc-dot');
            i.style.background = x.c || INK[view.ind.indexOf(x) % INK.length];
            n.append(i, raw('strong', '', called(x)), el('span', 'muted', IND[x.id].name));
            n.addEventListener('click', () => {
              w.replaceChildren();
              tune(w, x, draw);
            });
            li.append(
              n,
              ic(
                I.x,
                'Remove',
                () => {
                  view.ind = view.ind.filter((y) => y !== x);
                  save();
                  build();
                  buttons();
                  draw();
                },
                'fc-leg-b'
              )
            );
            u.append(li);
          }
          w.append(el('h4', '', 'On the chart'), u);
        }
        for (const [title, on] of [
          ['On the price', 1],
          ['Under the price', 0],
        ]) {
          w.append(el('h4', '', title));
          for (const [id, D] of Object.entries(IND)) {
            if (!!D.over !== !!on) continue;
            const b = el('button', 'fc-row');
            b.type = 'button';
            b.append(raw('strong', '', D.tag), el('span', '', D.name));
            b.disabled = view.ind.length >= 10;
            b.addEventListener('click', () => {
              const used = view.ind.filter((x) => x.id === id).length;
              const p = {};
              if ((id === 'ema' || id === 'sma') && used) p.n = [50, 200, 9, 100][(used - 1) % 4];
              view.ind.push({ id, p });
              save();
              build();
              buttons();
              draw();
            });
            w.append(b);
          }
        }
      };
      draw();
    }
    /** the settings of one indicator */
    function tune(w, x, back = null) {
      const D = IND[x.id];
      const h = el('h3');
      h.append(raw('span', '', D.tag), ' ', el('span', 'muted', D.name));
      w.append(h);
      for (const [n, name, d, a, b, st] of D.p) {
        const l = el('label', 'fc-f');
        const i = el('input');
        i.type = 'text';
        i.inputMode = 'decimal';
        i.value = String(params(x)[n]);
        i.addEventListener('input', () => {
          const v = Number(i.value.replace(',', '.'));
          if (!ok(v) || v < a || v > b) {
            i.classList.add('is-bad');
            return;
          }
          i.classList.remove('is-bad');
          x.p = { ...x.p, [n]: st >= 1 ? Math.round(v) : v };
          save();
          build();
        });
        void d;
        l.append(el('span', '', name), i);
        w.append(l);
      }
      const sw = el('div', 'fc-sw');
      for (const c of INK) {
        const b = el('button');
        b.type = 'button';
        b.style.background = c;
        b.setAttribute('aria-label', 'Colour');
        b.addEventListener('click', () => {
          x.c = c;
          save();
          build();
          for (const y of sw.children) y.setAttribute('aria-pressed', String(y === b));
        });
        b.setAttribute('aria-pressed', String((x.c || INK[view.ind.indexOf(x) % INK.length]) === c));
        sw.append(b);
      }
      if (x.id !== 'st') w.append(sw);
      const r = el('div', 'fc-two');
      const rm = el('button', 'btn btn-neutral btn-sm', 'Remove');
      rm.type = 'button';
      rm.addEventListener('click', () => {
        view.ind = view.ind.filter((y) => y !== x);
        save();
        build();
        buttons();
        if (back) back();
        else unpop();
      });
      const done = el('button', 'btn btn-safe btn-sm', back ? 'Back' : 'Done');
      done.type = 'button';
      done.addEventListener('click', () => (back ? back() : unpop()));
      r.append(rm, done);
      w.append(r);
    }
    const look = () => {
      chart.priceScale('right').applyOptions({ mode: view.scale, invertScale: !!view.inv });
      const g = view.grid ? 'rgba(58,65,75,.22)' : CLEAR;
      chart.applyOptions({ grid: { vertLines: { color: g }, horzLines: { color: g } } });
      if (vol) vol.applyOptions({ visible: view.vol });
    };
    function settings(w) {
      w.append(el('h3', '', 'Settings of the chart'));
      const seg = (name, l, get, set) => {
        const r = el('div', 'fc-f');
        const g = el('div', 'fc-seg');
        for (const [v, n] of l) {
          const b = el('button', '', n);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(get() === v));
          b.addEventListener('click', () => {
            set(v);
            save();
            look();
            for (const y of g.children) y.setAttribute('aria-pressed', String(y === b));
          });
          g.append(b);
        }
        r.append(el('span', '', name), g);
        w.append(r);
      };
      const sw = (name, get, set) => {
        const l = el('label', 'fc-f');
        const i = el('input');
        i.type = 'checkbox';
        i.checked = get();
        i.addEventListener('change', () => {
          set(i.checked);
          save();
          look();
        });
        l.append(el('span', '', name), i);
        w.append(l);
      };
      seg(
        'Scale',
        [
          [0, 'Normal'],
          [1, 'Logarithmic'],
          [2, 'Percent'],
        ],
        () => view.scale,
        (v) => {
          view.scale = v;
        }
      );
      seg(
        'Colours',
        [
          [false, 'Green and red'],
          [true, 'Blue and orange'],
        ],
        () => !!view.blue,
        (v) => {
          view.blue = v;
          kind(view.type);
          if (cfg.repaint) cfg.repaint();
          build();
        }
      );
      sw(
        'Upside down',
        () => !!view.inv,
        (v) => {
          view.inv = v;
        }
      );
      sw(
        'Grid',
        () => view.grid,
        (v) => {
          view.grid = v;
        }
      );
      sw(
        'Volume',
        () => view.vol,
        (v) => {
          view.vol = v;
        }
      );
      if (!phone()) {
        const b = el('button', 'fc-row');
        b.type = 'button';
        b.append(icon(I.keys), el('span', '', 'Keys of the keyboard'));
        b.addEventListener('click', () => {
          w.replaceChildren(el('h3', '', 'Keys of the keyboard'));
          const dl = el('dl', 'fc-keys');
          for (const [a, n] of KEYS) {
            const d = el('div');
            d.append(raw('dt', '', a), el('dd', '', n));
            dl.append(d);
          }
          w.append(dl);
        });
        w.append(b);
      }
    }
    const KEYS = [
      ['1 … 9', 'Length of a candle'],
      ['Alt T', 'Trend line'],
      ['Alt H', 'Horizontal line'],
      ['Alt V', 'Vertical line'],
      ['Alt F', 'Fibonacci'],
      ['Alt R', 'Back to now'],
      ['I', 'Indicators'],
      ['L', 'Logarithmic scale'],
      ['F', 'Whole screen'],
      ['Del', 'Delete the drawing'],
      ['Ctrl Z', 'Undo'],
      ['Esc', 'Stop drawing'],
      ...(cfg.keys || []),
    ];
    let isFull = false;
    function full(v = !isFull) {
      isFull = v;
      card.classList.toggle('fc-full', v);
      document.documentElement.classList.toggle('fc-lock', v);
      B.full.replaceChildren(icon(v ? I.small : I.full));
      setTimeout(() => {
        sizes();
        if (cfg.resized) cfg.resized();
      }, 60);
    }
    document.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t && (t.closest('input,textarea,select,[contenteditable]') || t.closest('dialog'))) return;
      const c = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const go = (f) => {
        e.preventDefault();
        f();
      };
      if (e.key === 'Escape') {
        if (popped) unpop();
        else if (tool) take(null);
        else if (sel) select(null);
        else if (isFull) full(false);
        return;
      }
      if (c && key === 'z') {
        go(() => undo(!e.shiftKey));
        return;
      }
      if (c && key === 'y') {
        go(() => undo(false));
        return;
      }
      if (c) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        go(() => drop(sel));
        return;
      }
      if (e.altKey) {
        const m = { KeyT: 'line', KeyH: 'hor', KeyV: 'ver', KeyF: 'fib' }[e.code];
        if (m) go(() => take(m));
        else if (e.code === 'KeyR') go(() => ts.scrollToRealTime());
        return;
      }
      if (/^[1-9]$/.test(e.key) && cfg.frame) go(() => cfg.frame(Number(e.key) - 1));
      else if (key === 'i') go(() => B.ind.click());
      else if (key === 'l')
        go(() => {
          view.scale = view.scale === 1 ? 0 : 1;
          save();
          look();
        });
      else if (key === 'f') go(() => full());
    });

    // ---------------- how long until this candle closes, under the price ----------------
    const left = raw('span', 'fc-left');
    over.append(left);
    function clock() {
      const B0 = bars();
      const b = B0[B0.length - 1];
      const s = b ? b[0] + step() - Date.now() / 1000 : -1;
      const y = b ? Y(b[4]) : null;
      const show = view.left && s > 0 && s < step() + 1 && y !== null && y > 0 && y < size()[1] - 26;
      left.hidden = !show;
      if (!show) return;
      const n = Math.floor(s);
      const p = (x) => String(x).padStart(2, '0');
      left.textContent =
        n >= 86_400
          ? `${Math.floor(n / 86_400)}d ${p(Math.floor(n / 3600) % 24)}h`
          : n >= 3600
            ? `${Math.floor(n / 3600)}:${p(Math.floor(n / 60) % 60)}:${p(n % 60)}`
            : `${p(Math.floor(n / 60))}:${p(n % 60)}`;
      left.style.top = `${Math.round(y + 11)}px`;
      left.style.width = `${Math.round(chart.priceScale('right').width())}px`;
      left.style.background = b[4] >= b[1] ? fade(C.up, 0.92) : fade(C.down, 0.92);
    }
    setInterval(() => {
      if (!document.hidden) {
        clock();
        sizes();
      }
    }, 500);

    // ---------------- a picture to keep or to share ----------------
    async function picture() {
      unpop();
      select(null);
      const s = chart.takeScreenshot(true, false);
      const W = 1600;
      const x0 = 48;
      const y0 = 138;
      const w = W - 96;
      const f = Math.min(w / s.width, 1000 / s.height);
      const iw = s.width * f;
      const ih = s.height * f;
      const ix = x0 + (w - iw) / 2;
      const H = Math.round(y0 + ih + 92);
      const c = el('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d');
      const bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#12171C');
      bg.addColorStop(1, '#0A0C0F');
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
      const t = cfg.title();
      const head = getComputedStyle(document.documentElement).getPropertyValue('--head') || 'system-ui';
      g.imageSmoothingQuality = 'high';
      g.drawImage(s, ix, y0, iw, ih);
      if (cfg.over) await cfg.over(g, ix, y0, iw / box.clientWidth);
      g.textBaseline = 'alphabetic';
      g.fillStyle = '#F2F4F6';
      g.font = `700 52px ${head}`;
      g.fillText(t.name, x0, 84);
      let x = x0 + g.measureText(t.name).width + 26;
      g.font = `700 52px ${head}`;
      g.fillText(t.price, x, 84);
      x += g.measureText(t.price).width + 20;
      g.font = `700 34px ${head}`;
      g.fillStyle = t.up ? C.up : C.down;
      g.fillText(t.change, x, 84);
      g.fillStyle = '#8F98A4';
      g.font = "500 24px 'Inter',system-ui";
      g.fillText(t.sub, x0, 120);
      g.fillStyle = '#C9D2DC';
      g.font = `600 27px ${head}`;
      g.fillText('Fort Wallet', x0 + 46, H - 34);
      g.fillStyle = '#8F98A4';
      g.font = "500 22px 'Inter',system-ui";
      g.textAlign = 'right';
      g.fillText(`fortwallet.app   ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, W - 48, H - 34);
      g.textAlign = 'left';
      await new Promise((done) => {
        const m = new Image();
        m.onload = () => {
          g.drawImage(m, x0, H - 62, 36, 36);
          done();
        };
        m.onerror = done;
        m.src = '/img/logo.svg';
      });
      await shot(c, t);
    }

    // ---------------- for the page ----------------
    let tick = null;
    /** the candles changed. all: they are others; else it is a movement of the last ones */ function refresh(all = false) {
      if (all) {
        clearTimeout(tick);
        tick = null;
        drawAlt();
        compute(true);
        values();
        clock();
        redraw();
        places();
        return;
      }
      if (tick) return;
      tick = setTimeout(() => {
        tick = null;
        if (alt) {
          const b = bars();
          const n = b.length;
          if (n) {
            if (view.type === 'ha') alt.setData(heikin(b).map(bar));
            else alt.update(view.type === 'bars' ? bar(b[n - 1]) : dot(b[n - 1]));
          }
        }
        compute(false);
        values();
        clock();
        redraw();
      }, 350);
    }
    bring();
    kind(view.type);
    look();
    build();
    buttons();
    return {
      refresh,
      colors: C,
      fade,
      view,
      market(m) {
        if (m === market) return;
        market = m;
        bring();
        select(null);
        redraw();
        buttons();
      },
      orders(l) {
        orders = l;
        redraw();
      },
      /** { marks: [{ at, tag, color, above, … }], flags: [{ at, label, color }], levels: [{ price, label, color }] } */ notes(n) {
        notes = { marks: [], flags: [], levels: [], ...n };
        showNote([]);
        redraw();
      },
      pulling: () => !!(grab && grab.o),
      full,
      isFull: () => isFull,
      take,
      tool: () => tool,
      list: () => list,
      unpop,
      pane: () => chart.panes()[0].getHeight(),
    };
  }
  /** a picture that was drawn: to keep, to share or to copy. t: { name, file, text, url } */
  async function shot(c, t) {
    const blob = await new Promise((r) => {
      c.toBlob(r, 'image/png');
    });
    const url = URL.createObjectURL(blob);
    const name = `fort-${t.file}.png`;
    const file = new File([blob], name, { type: 'image/png' });
    const d = el('dialog', 'ct fc-shot');
    const hd = el('header');
    const xb = el('button', 'ct-x', '×');
    xb.type = 'button';
    xb.setAttribute('aria-label', 'Close');
    hd.append(el('h2', '', 'Your picture'), xb);
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', t.name);
    const r = el('div', 'cta-row');
    const a = el('a', 'btn btn-safe', 'Save the picture');
    a.href = url;
    a.download = name;
    r.append(a);
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      const sh = el('button', 'btn btn-neutral', 'Share');
      sh.type = 'button';
      sh.addEventListener('click', () => navigator.share({ files: [file], text: t.text, url: t.url }).catch(() => {}));
      r.append(sh);
    } else if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      const cp = el('button', 'btn btn-neutral', 'Copy');
      cp.type = 'button';
      cp.addEventListener('click', async () => {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          cp.textContent = 'Copied';
        } catch {
          cp.textContent = 'Not possible here';
        }
      });
      r.append(cp);
    }
    const m = el('div', 'fc-shot-in');
    m.append(c, r);
    d.append(hd, m);
    document.body.append(d);
    d.addEventListener('close', () => {
      URL.revokeObjectURL(url);
      d.remove();
    });
    xb.addEventListener('click', () => d.close());
    d.addEventListener('click', (e) => {
      if (e.target === d) d.close();
    });
    d.showModal();
  }
  void rising;
  window.FWPro = { attach, shot, IND, sums: { sma, ema, wilder, atr, rsi, adx, superTrend, sar, vwap, obv, heikin, top, dev } };
})();
