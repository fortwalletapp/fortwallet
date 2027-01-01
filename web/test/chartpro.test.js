'use strict';
// The sums of the indicators of the charts (public/js/chartpro.js), against numbers worked out by hand or published: node --test test/chartpro.test.js
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const box = { window: {}, document: {}, console };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/chartpro.js'), 'utf8'), box);
const { sums: S, IND } = box.window.FWPro;
const near = (a, b, why = '', e = 1e-6) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${why} ${a} instead of ${b}`);
const same = (a, b, e) => {
  assert.equal(a.length, b.length);
  a.forEach((x, i) => (Number.isNaN(b[i]) ? assert.ok(Number.isNaN(x), `${i}: ${x}`) : near(x, b[i], `${i}:`, e)));
};
const N = NaN;
const flat = (l) => l.map((c, i) => [i * 60, c, c, c, c, 1]);

test('averages: simple, exponential (it begins with the simple one), Wilder', () => {
  same(S.sma([1, 2, 3, 4, 5], 3), [N, N, 2, 3, 4]);
  same(S.sma([N, 1, 2, 3], 2), [N, N, 1.5, 2.5]);
  /* a hole at the beginning is left out */ same(S.ema([1, 2, 3, 4, 5], 3), [N, N, 2, 3, 4]);
  same(S.ema([2, 4, 6, 12], 3), [N, N, 4, 8]);
  same(S.wilder([2, 4, 6, 10], 2), [N, 3, 4.5, 7.25]);
});
test("RSI: the example that J. Welles Wilder's formula is taught with", () => {
  const c = [
    44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0, 46.03, 46.41, 46.22,
    45.64,
  ];
  const r = S.rsi(c, 14);
  assert.ok(r.slice(0, 14).every(Number.isNaN));
  near(r[14], 70.46, 'first', 2e-3);
  near(r[15], 66.25, 'second', 2e-3);
  near(r[19], 57.92, 'later', 3e-3);
  near(S.rsi([1, 2, 3, 4], 2)[3], 100, 'only rises');
  near(S.rsi([5, 5, 5, 5], 2)[3], 50, 'nothing moves');
});
test('ATR and the highest of the last ones', () => {
  const B = [
    [0, 10, 12, 9, 11, 1],
    [60, 11, 15, 11, 14, 1],
    [120, 14, 14, 10, 10, 1],
    [180, 10, 11, 8, 9, 1],
  ];
  same(S.atr(B, 2), [N, 3.5, 3.75, 3.375]);
  same(S.top([3, 1, 4, 1, 5, 9, 2], 3, 1), [N, N, 4, 4, 5, 9, 9]);
  same(S.top([3, 1, 4, 1, 5, 9, 2], 3, -1), [N, N, 1, 1, 1, 1, 2]);
});
test('MACD, Bollinger, stochastic, as the page draws them', () => {
  const c = Array.from({ length: 60 }, (_, i) => 100 + i);
  const C = { up: '#4FD18B', down: '#F0646B' };
  const [h, m, g] = IND.macd.run(flat(c), { f: 12, s: 26, g: 9 }, C);
  near(m.v[59], 7, 'a straight line: half of the difference of the lengths', 1e-9);
  near(g.v[59], 7);
  near(h.v[59], 0);
  assert.ok(Number.isNaN(m.v[24]) && !Number.isNaN(m.v[25]));
  const [u, d, l] = IND.bb.run(flat([1, 2, 3, 4, 5]), { n: 5, k: 2 });
  near(d.v[4], 3);
  near(u.v[4], 3 + 2 * Math.SQRT2);
  near(l.v[4], 3 - 2 * Math.SQRT2);
  const [k] = IND.stoch.run(
    [
      [0, 5, 10, 0, 5, 1],
      [60, 5, 10, 0, 7.5, 1],
    ],
    { n: 2, k: 1, d: 1 }
  );
  near(k.v[1], 75);
});
test('VWAP begins again each day; OBV adds what rises and takes what falls; Heikin Ashi', () => {
  const D = 86_400;
  same(
    S.vwap([
      [0, 10, 10, 10, 10, 100],
      [60, 20, 20, 20, 20, 100],
      [D, 5, 5, 5, 5, 10],
    ]),
    [10, 200 / 15, 5]
  );
  same(
    S.obv([
      [0, 1, 1, 1, 1, 10],
      [60, 1, 2, 1, 2, 5],
      [120, 2, 2, 1, 1, 3],
      [180, 1, 1, 1, 1, 9],
    ]),
    [0, 5, 2, 2]
  );
  const h = S.heikin([
    [0, 10, 14, 8, 12, 1],
    [60, 12, 16, 12, 16, 1],
  ]);
  assert.deepEqual([...h[0]], [0, 11, 14, 8, 11, 1]);
  assert.deepEqual([...h[1]], [60, 11, 16, 11, 14, 1]);
});
test('SuperTrend and Parabolic SAR change side when the price does; ADX of a clear trend is high', () => {
  const rise = Array.from({ length: 40 }, (_, i) => [i * 60, 100 + i, 101 + i, 99 + i, 100.5 + i, 1]);
  const fall = Array.from({ length: 30 }, (_, i) => [(40 + i) * 60, 139 - 3 * i, 140 - 3 * i, 136 - 3 * i, 136.5 - 3 * i, 1]);
  const B = [...rise, ...fall];
  const [v, d] = S.superTrend(B, 10, 3);
  assert.equal(d[39], 1);
  assert.ok(v[39] < 139);
  assert.equal(d[69], -1);
  assert.ok(v[69] > B[69][4]);
  const s = S.sar(B, 0.02, 0.2);
  assert.ok(s[35] < B[35][3] && s[65] > B[65][2]);
  assert.ok(S.adx(rise, 14)[0][39] > 60);
  assert.ok(Number.isNaN(s[0]));
});
test('each indicator gives one value for each candle, or nothing, with any length', () => {
  const B = Array.from({ length: 120 }, (_, i) => {
    const c = 1e-6 * (1 + Math.sin(i / 7) * 0.2);
    return [i * 60, c, c * 1.02, c * 0.98, c * 1.01, i % 5 ? 100 : 0];
  });
  const C = { up: '#4FD18B', down: '#F0646B' };
  for (const [id, D] of Object.entries(IND)) {
    const p = Object.fromEntries(D.p.map(([n, , d]) => [n, d]));
    for (const L of D.run(B, p, C)) {
      assert.equal(L.v.length, 120, id);
      assert.ok(L.v.some(Number.isFinite), id);
      assert.ok(!L.v.some((x) => x === Infinity || x === -Infinity), id);
    }
    for (const L of D.run([], p, C)) assert.equal(L.v.length, 0);
    for (const L of D.run(B.slice(0, 2), p, C)) assert.equal(L.v.length, 2);
    for (const [n, , , lo, hi] of D.p)
      for (const x of [lo, hi]) for (const L of D.run(B, { ...p, [n]: x }, C)) assert.equal(L.v.length, 120, `${id} ${n} ${x}`);
  }
});
