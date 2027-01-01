'use strict';
// How the helicopter of the town flies (public/js/world/fly.js), over a town of a few shapes: flat ground, a tower, a terrace, a roof with two slopes, trees, the sea.
const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('../public/js/world/fly.js');
const { flight } = global.window.FWWorld;
const PI = Math.PI;
const NONE = { up: 0, turn: 0, lean: 0, side: 0, fast: false };
const box = (x, z, X, Z, r) => Math.abs(x - X) < r && Math.abs(z - Z) < r;
/** the ground is 5 metres high up to x = -200, then the sea; a tower of 45 m at (0, 100), a terrace of 12 m at (60, 0), a pointed roof at (120, 0), a wood at (0, -80) */
const land = (x) => (x < -200 ? -4 : 5);
const top = (x, z) =>
  box(x, z, 0, 100, 9)
    ? 45
    : box(x, z, 60, 0, 9)
      ? 12
      : box(x, z, 120, 0, 9)
        ? 8 + Math.max(0, 9 - Math.abs(x - 120))
        : box(x, z, 0, -80, 12)
          ? 9 + 3 * Math.sin(x * 1.9) * Math.cos(z * 2.3)
          : land(x);
const town = (x = 0, z = 0, a = 0, y = null) => {
  const f = flight({ top, land });
  f.put(x, z, a, y);
  return f;
};
/** plays it. seen(s, t): called at each picture */ const play = (f, i, sec, fps = 60, seen = null) => {
  const n = Math.round(sec * fps);
  for (let k = 0; k < n; k += 1) {
    f.step({ ...NONE, ...i }, 1 / fps);
    if (seen) seen(f.s, k / fps);
  }
  return f.s;
};
const warm = (f) => {
  f.s.spin = 1;
  return f;
};
test('on the ground it waits: the blades start, and it leaves when one asks, not before', () => {
  const f = town();
  let s = play(f, {}, 4);
  assert.ok(s.on && s.y === 5 && s.spin > 0.95, 'nothing asked, nothing moves');
  const g = town();
  s = play(g, { up: 1 }, 0.6);
  assert.ok(s.on, 'the blades are not ready');
  s = play(g, { up: 1 }, 3.4);
  assert.ok(!s.on && s.y > 15, `${s.y}`);
  const y = s.y;
  s = play(g, {}, 5);
  assert.ok(Math.abs(s.y - y) < 6, 'it stays up there');
  const y2 = s.y;
  s = play(g, {}, 20);
  assert.ok(Math.abs(s.y - y2) < 0.1 && Math.hypot(s.x, s.z) < 0.1, 'and does not drift');
});
test('it goes where it leans: forwards, backwards without turning round, to the right, to the left', () => {
  let s = play(warm(town(0, 0, 0, 60)), { lean: 1 }, 3);
  assert.ok(s.p > 0.35 && s.z > 15 && Math.abs(s.x) < 0.01, `${s.p} ${s.z}`);
  s = play(warm(town(0, -300, 0, 60)), { lean: 1 }, 14);
  assert.ok(s.v > 21 && s.v < 25, `${s.v}`);
  s = play(warm(town(0, -300, 0, 60)), { lean: 1, fast: true }, 12);
  assert.ok(s.v > 33 && s.v < 39, `${s.v}`);
  s = play(warm(town(0, 0, 0, 60)), { lean: -1 }, 9);
  assert.ok(s.z < -60 && s.p < -0.2 && Math.abs(s.a) < 0.02 && s.v < 17.5, `${s.z} ${s.v}`);
  s = play(warm(town(0, 0, 0, 60)), { side: 1 }, 1.6);
  assert.ok(s.x < -2 && s.q > 0.3, 'the right is towards -x when one looks at z');
  s = play(warm(town(0, 0, 0, 60)), { side: -1 }, 1.6);
  assert.ok(s.x > 2 && s.q < -0.3);
});
test('nobody touches anything any more: it brakes with its nose up, straightens and stays there', () => {
  const f = warm(town(0, -300, 0, 60));
  play(f, { lean: 1 }, 10);
  const z = f.s.z;
  let up = 0;
  let s = play(f, {}, 9, 60, (q) => {
    up = Math.min(up, q.p);
  });
  assert.ok(up < -0.1, `${up}`);
  assert.ok(s.v < 0.2 && s.z - z < 75 && Math.abs(s.p) < 0.02, `${s.v} ${s.z - z} ${s.p}`);
  assert.ok(Math.abs(s.y - 60) < 1);
});
test('it turns on the spot, and in a bend it leans and its nose follows', () => {
  let s = play(warm(town(0, 0, 0, 60)), { turn: 1 }, 1);
  assert.ok(s.a < -0.9 && s.a > -1.6, `the right is a smaller angle: ${s.a}`);
  assert.ok(Math.hypot(s.x, s.z) < 0.6);
  const f = warm(town(0, -200, 0, 60));
  play(f, { lean: 1 }, 8);
  s = play(f, { lean: 1, turn: 1 }, 1.5);
  assert.ok(s.q > 0.2, 'it leans to the right by itself');
  const side = Math.abs(Math.sin(Math.atan2(s.vx, s.vz) - s.a));
  assert.ok(side < 0.45, `it does not slide much: ${side}`);
  const g = warm(town(0, -200, 0, 60));
  play(g, { lean: 1 }, 8);
  s = play(g, { lean: 1, side: 1 }, 5);
  assert.ok(s.a < -0.5, `leaning is enough to turn: ${s.a}`);
});
test('a wall stops it, whatever the speed and the angle: it is never inside, and it can leave', () => {
  for (const [x, a] of [
    [0, 0],
    [6, 0],
    [-8, 0.12],
    [40, -0.45],
    [12, -0.1],
  ])
    for (const fast of [false, true]) {
      const f = warm(town(x, 20, a, 25));
      let hit = 0;
      play(f, { lean: 1, fast }, 9, 60, (q) => {
        hit = Math.max(hit, q.bump);
        assert.ok(!(q.y < 40 && box(q.x, q.z, 0, 100, 8.6)), `inside: ${q.x} ${q.y} ${q.z}`);
      });
      if (!x) {
        assert.ok(hit > 8, `${hit}`);
        assert.ok(f.s.z < 91);
      }
      play(f, { lean: -1 }, 4);
      assert.ok(Math.hypot(f.s.x, f.s.z - 100) > 18, 'it goes away backwards');
    }
});
test('it lands softly: on the grass, on a terrace; never lower than what is there', () => {
  for (const [x, z, y] of [
    [0, 0, 5],
    [60, 0, 12],
    [0, 100, 45],
  ]) {
    const f = warm(town(x, z, 0.7, y + 25));
    let hard = 0;
    const s = play(f, { up: -1 }, 14, 60, (q) => {
      hard = Math.max(hard, q.set);
      assert.ok(q.y > y - 0.05);
    });
    assert.ok(s.on && Math.abs(s.y - y) < 0.02, `${s.y}`);
    assert.ok(hard > 0 && hard < 1.6, `${hard}`);
    play(f, { up: 1 }, 2);
    assert.ok(!f.s.on && f.s.y > y + 4, 'and it leaves again');
  }
});
test('neither on the sea, nor on a tree, nor on a pointed roof: it stays just above the sea, and slides beside the others to land', () => {
  let f = warm(town(-260, 0, 0, 40));
  let s = play(f, { up: -1 }, 15);
  assert.ok(!s.on && s.wet && s.y > 1.5 && s.y < 2.3, `${s.y}`);
  s = play(f, { up: 1 }, 2);
  assert.ok(s.y > 9, `${s.y}`);
  for (const [x, z, a] of [
    [120, 0, 0],
    [0, -80, 0.8],
    [6, -74, 2],
  ]) {
    f = warm(town(x, z, a, 50));
    s = play(f, { up: -1 }, 30, 60, (q) => {
      assert.ok(q.y > top(q.x, q.z) - 0.1 && q.v < 5, `${q.y} ${q.v}`);
    });
    assert.ok(s.on && Math.abs(s.y - 5) < 0.02 && top(s.x, s.z) === 5, `${s.x} ${s.y} ${s.z} ${s.on}`);
  }
  /* one takes it back at any time */ f = warm(town(0, -80, 0, 30));
  play(f, { up: -1 }, 5);
  s = play(f, { up: 1 }, 2);
  assert.ok(s.y > 20, `${s.y}`);
  s = play(f, {}, 4);
  assert.ok(s.v < 0.3, `${s.v}`);
});
/** how high everything stands around the citadel (test/citadel.txt): 64 metres, a point every 34 centimetres, as the page itself reads it in the picture of the town taken from above (light.js) */
const citadel = () => {
  const N = 188;
  const RAW = require('node:zlib').inflateRawSync(
    Buffer.from(require('node:fs').readFileSync(require('node:path').join(__dirname, 'citadel.txt'), 'utf8'), 'base64')
  );
  const g = new Float32Array(N * N);
  let h = 0;
  for (let i = 0; i < g.length; i += 1) {
    h = (h + RAW[i] + RAW[N * N + i] * 256) & 65535;
    g[i] = h / 20;
  }
  const f = 1024 / 352;
  return (x, z) => {
    const u = (x + 176) * f - 0.5 - 418;
    const v = (176 - z) * f - 0.5 - 418;
    const i = Math.floor(u);
    const j = Math.floor(v);
    if (i < 0 || j < 0 || i > N - 2 || j > N - 2) return 3;
    const q = j * N + i;
    const [a, b, c, d] = [g[q], g[q + 1], g[q + N], g[q + N + 1]];
    const most = Math.max(a, b, c, d);
    if (most - Math.min(a, b, c, d) > 0.45) return most;
    const s = u - i;
    const t = v - j;
    return (a * (1 - s) + b * s) * (1 - t) + (c * (1 - s) + d * s) * t;
  };
};
// pointed roofs close together, small terraces between them: there, it changed its mind three times a second and turned round for a minute (31 December 2026)
test('above the citadel: it chooses one place and goes there, over the roofs, from wherever it looks', () => {
  const roofs = citadel();
  assert.ok(roofs(0, 0) > 39 && Math.abs(roofs(14.2, -3.4) - 9) < 0.1, 'it is the right way round');
  const times = [];
  for (let k = 0; k < 36; k += 1) {
    const f = flight({ top: roofs, land: () => 3 });
    f.put(0, 0, (k / 18) * PI, 60);
    f.s.spin = 1;
    let t = 0;
    let inside = 0;
    while (!f.s.on && t < 70) {
      f.step({ ...NONE, up: -1 }, 1 / 60);
      t += 1 / 60;
      if (roofs(f.s.x, f.s.z) - f.s.y > 1.2) inside += 1 / 60;
    }
    assert.ok(f.s.on, `heading ${k}: never landed`);
    assert.ok(inside < 0.6, `heading ${k}: ${inside} s in a tower`);
    times.push(t);
  }
  times.sort((x, y) => x - y);
  assert.ok(times[18] < 13 && times[35] < 28, `${times.map((t) => t.toFixed(0))}`);
});
test('turned into a tower that is narrower than itself, it comes out by the top', () => {
  const f = warm(town(0, 100, 0, 60));
  f.s.y = 20;
  const s = play(f, {}, 4);
  assert.ok(s.y > 44.9, `${s.y}`);
});
test('with a thumb: one only says where to go. It takes off, passes over the tower without touching it, stays up when the thumb is lifted, and lands when asked', () => {
  const f = town();
  let hit = 0;
  let low = 1e9;
  let s = play(f, { lean: 1, auto: true }, 14, 60, (q) => {
    hit = Math.max(hit, q.bump);
    if (box(q.x, q.z, 0, 100, 9)) low = Math.min(low, q.y);
  });
  assert.ok(s.z > 130, `${s.z}`);
  assert.ok(hit < 1.5, `${hit}`);
  assert.ok(low > 45, `${low}`);
  s = play(f, { auto: true }, 6);
  assert.ok(!s.on && s.y > 13);
  s = play(f, { auto: true, up: -1 }, 16);
  assert.ok(s.on && Math.abs(s.y - 5) < 0.05);
  const g = town();
  s = play(g, { lean: 1, auto: true }, 1);
  assert.ok(s.on || s.y < 7, 'the blades first');
});
test('the same flight at 20 pictures a second, at 60 and at 144', () => {
  const trip = (fps) => {
    const f = warm(town(0, -150, 0.2));
    play(f, { up: 1 }, 3, fps);
    play(f, { lean: 1, turn: 0.4 }, 4, fps);
    play(f, { lean: 1, side: -1, fast: true }, 3, fps);
    play(f, { up: -0.5 }, 2, fps);
    return f.s;
  };
  const [a, b, c] = [20, 60, 144].map(trip);
  for (const q of [a, c]) assert.ok(Math.hypot(q.x - b.x, q.y - b.y, q.z - b.z) < 1.5, `${q.x - b.x} ${q.y - b.y} ${q.z - b.z}`);
});
test('it neither leaves the bay nor goes up for ever; a moment without a picture does not throw it away', () => {
  let s = play(warm(town(250, 0, PI / 2, 60)), { lean: 1, fast: true }, 12);
  assert.ok(Math.hypot(s.x, s.z) < 318.5 && s.x > 316, `${s.x}`);
  s = play(warm(town()), { up: 1, fast: true }, 40);
  assert.ok(s.y < 185.1 && s.y > 180, `${s.y}`);
  const f = warm(town(0, -300, 0, 60));
  play(f, { lean: 1 }, 8);
  const z = f.s.z;
  f.step({ ...NONE, lean: 1 }, 30);
  assert.ok(f.s.z - z < 8 && Number.isFinite(f.s.z));
});
test('set down by itself: after it was carried somewhere, until one touches something', () => {
  const f = warm(town(0, 0, 0, 40));
  f.s.settle = true;
  let s = play(f, {}, 12);
  assert.ok(s.on);
  const g = warm(town(0, 0, 0, 40));
  g.s.settle = true;
  play(g, {}, 1);
  play(g, { up: 1 }, 0.5);
  s = play(g, {}, 6);
  assert.ok(!s.on && s.y > 20, `${s.y}`);
});
