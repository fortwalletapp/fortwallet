'use strict';
// The 3D world: how the helicopter flies. What one asks goes in (keys, the mouse, a thumb), where it is and how it leans comes out. Nothing is drawn here, and the same flight comes out at twenty
// pictures a second as at a hundred and twenty.
//   - It goes where it leans: forwards, backwards, to each side. When nobody asks for anything it straightens up, brakes by itself, and stays where it is.
//   - It feels the town below and around it (top: how high everything is, seen from above). A wall stops it; it lands where its two skids find something flat: the grass, a terrace, a roof. Never on
//     the sea, nor on a tree: then it slides by itself to the nearest place where it can stand.
//   - Two ways to ask. By hand (a computer): up, down, turn, lean, each on its own. With a thumb (auto): one says where to go, and it takes off and keeps above the roofs by itself.
(function () {
  const W = (window.FWWorld = window.FWWorld || {});
  const G = 9.81;
  const PI = Math.PI;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const soft = (k, dt) => 1 - Math.exp(-dt * k);
  const ramp = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  /** how far it leans (radians, at ease and in a hurry), how fast it climbs, sinks (metres a second) and turns; push and drag make it reach 23 metres a second, 37 in a hurry, 16 backwards */
  const CAN = {
    fore: [0.42, 0.62],
    back: 0.3,
    side: [0.46, 0.6],
    up: [8.5, 13],
    down: [7, 10.5],
    turn: 1.45,
    push: 1.75,
    drag: 0.33,
    slip: 0.5,
  };
  /** what can touch something: to the left, to the front, how high above the skids. The skids, the belly and the tail, then the great rotor */
  const SKIDS = [
    [1.18, 1.55],
    [-1.18, 1.55],
    [1.18, -1.2],
    [-1.18, -1.2],
  ];
  const BODY = [
    [0, 2.9, 1.05],
    [0, 1.2, 0.5],
    [0, -0.6, 0.5],
    [0, -2.6, 1.15],
    [0, -4.4, 1.6],
    [0, -6.5, 1.15],
  ];
  const DISC = [
    ...Array.from({ length: 12 }, (_, i) => [Math.sin((i / 6) * PI) * 4.65, Math.cos((i / 6) * PI) * 4.65, 3.1]),
    ...Array.from({ length: 6 }, (_, i) => [Math.sin((i / 3) * PI) * 2.6, Math.cos((i / 3) * PI) * 2.6, 3.1]),
  ];
  const PARTS = [...SKIDS.map(([x, z]) => [x, z, 0]), ...BODY, ...DISC];
  /** what it needs on its way, on each side: its belly, then its blades, which pass above what is low */ const WIDE = [
    [0, 0],
    [1.3, 0.2],
    [-1.3, 0.2],
    [2.6, 2.9],
    [-2.6, 2.9],
    [3.9, 2.9],
    [-3.9, 2.9],
  ];
  const AROUND = [
    [0.45, 0],
    [-0.45, 0],
    [0, 0.45],
    [0, -0.45],
  ];
  const SEA = 0.15;
  const WET = 1.9; // it hangs that far above the water; and as far above what is not flat, a little less

  /** top(x, z): how high the town is there, roofs and trees included; land(x, z): the ground alone; far: how far from the middle one can go, ceil: how high */
  W.flight = ({ top, land = top, far = 318, ceil = 185 }) => {
    const s = {
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      a: 0,
      w: 0,
      p: 0,
      q: 0,
      wp: 0,
      wq: 0,
      on: true,
      spin: 0,
      bump: 0,
      floor: 0,
      flat: true,
      wet: false,
      settle: false,
      v: 0,
      il: 0,
      is: 0,
      iu: 0,
    };
    const at = [0, 0];
    const there = (x, z) => {
      const c = Math.cos(s.a);
      const n = Math.sin(s.a);
      at[0] = s.x + n * z + c * x;
      at[1] = s.z + c * z - n * x;
      return at;
    };
    /** what is under the skids: how high it stands there, whether it can, and how it would lean */
    const under = () => {
      const h = SKIDS.map(([x, z]) => {
        const [u, v] = there(x, z);
        return top(u, v);
      });
      let most = Math.max(...h);
      const least = Math.min(...h);
      for (const z of [0.9, -0.5]) {
        const [u, v] = there(0, z);
        most = Math.max(most, top(u, v) - 0.3);
      }
      s.wet = land(s.x, s.z) < SEA && most < SEA + 1;
      s.flat = !s.wet && most - least < 0.8;
      s.floor = s.wet ? Math.max(most, 0) + WET : s.flat ? most : most + 1.2;
      s.gp = -Math.atan((h[0] + h[1] - h[2] - h[3]) / 2 / 2.75);
      s.gq = Math.atan((h[0] + h[2] - h[1] - h[3]) / 2 / 2.36);
      return s.floor;
    };
    /** the way down from there, on the roofs: where to go to be free */ const down = (x, z, o) => {
      const e = 1.1;
      const u = top(x - e, z) - top(x + e, z);
      const v = top(x, z - e) - top(x, z + e);
      const l = Math.hypot(u, v);
      if (l < 0.4) return false;
      o[0] = u / l;
      o[1] = v / l;
      return true;
    };
    const dir = [0, 0];
    /** a wall pushes it away, and takes the speed that went into it. Returns how hard it was */
    const walls = (dt) => {
      let nx = 0;
      let nz = 0;
      let n = 0;
      let step = 0;
      for (const [x, z, c] of PARTS) {
        const [u, v] = there(x, z);
        const h = top(u, v) - s.y - c;
        if (h <= 0.02) continue;
        if (h < 0.55 && c < 1.2) {
          step = Math.max(step, h);
          continue;
        }
        n += 1;
        const k = Math.min(h, 1.5);
        if (!down(u, v, dir)) {
          const l = Math.hypot(u - s.x, v - s.z) || 1;
          dir[0] = (s.x - u) / l;
          dir[1] = (s.z - v) / l;
        }
        nx += dir[0] * k;
        nz += dir[1] * k;
      }
      if (!n) return 0;
      const l = Math.hypot(nx, nz);
      if (l < 0.35) {
        s.y += Math.min(6, 2 + n) * dt;
        s.vy = Math.max(s.vy, 0);
        return 0;
      }
      nx /= l;
      nz /= l;
      const into = -(s.vx * nx + s.vz * nz);
      if (into > 0) {
        s.vx += nx * into * 1.22;
        s.vz += nz * into * 1.22;
      }
      s.x += nx * (1.5 + Math.max(into, 0)) * dt * 1.6;
      s.z += nz * (1.5 + Math.max(into, 0)) * dt * 1.6;
      return Math.max(into, 0);
    };
    /** where it goes to land, when it cannot stand just below: a bench, a hedge, a wall too near its blades. It keeps the place it chose, and goes there at the height that passes over the roofs in between (need).
     *  When it gets no nearer (still) it climbs a little (keep, tries), and in the end it chooses another one (no). held: since when it does not come down any more, its blades resting on two roofs (low: how far it came) */
    let spot = null;
    let seek = 0;
    let best = 0;
    let still = 0;
    let tries = 0;
    let need = 0;
    let keep = -1e9;
    const no = [];
    let held = 0;
    let low = 1e9;
    let deep = 0;
    /** one short moment. i: { up, turn, lean, side: from -1 to 1 (up, right, forwards, right), fast, auto, live: somebody is on board } */
    const beat = (i, dt) => {
      const f = i.fast ? 1 : 0;
      s.spin += ((i.live === false ? 0 : 1) - s.spin) * soft(i.live === false ? 0.5 : 0.95, dt);
      const ready = s.spin > 0.8;
      let { up, lean, side, turn } = i;
      const asks = Math.abs(lean) > 0.08 || Math.abs(side) > 0.08;
      if (up || asks || turn) s.settle = false;
      const sn = Math.sin(s.a);
      const cs = Math.cos(s.a);
      const vf = s.vx * sn + s.vz * cs;
      const vr = s.vz * sn - s.vx * cs;
      const v = Math.hypot(s.vx, s.vz);
      under();
      // ---- up and down. With a thumb, it takes off by itself, and it looks ahead for what it must pass over
      let rise = up > 0 ? up * CAN.up[f] : up * CAN.down[f];
      if (i.auto && asks && up >= 0 && ready) {
        let need = Math.max(s.floor, land(s.x, s.z)) + 9;
        for (const t of [0.3, 0.7, 1.2, 1.8, 2.5]) {
          const u = s.x + s.vx * t + sn * 5;
          const w = s.z + s.vz * t + cs * 5;
          for (const k of [0, 4, -4]) need = Math.max(need, top(u + cs * k, w - sn * k) + 4.5);
        }
        if (s.y < need) {
          rise = Math.max(rise, Math.min(12, 1.5 + (need - s.y) * 1.4));
          lean *= clamp(1.25 - (need - s.y) / 16, -0.35, 1); /* what is too high is not flown at: it climbs first */
        }
      }
      if (s.settle) rise = -CAN.down[0];
      if (s.on) {
        s.vy = 0;
        if (rise > 0 && ready) {
          s.on = false;
          s.vy = 0.6;
          s.off = true;
        } else rise = 0;
      }
      const high = s.y - s.floor;
      const comes = rise < 0;
      if (comes) rise = Math.max(rise, -(0.6 + high * 0.85));
      /* it always sets down softly */ rise = Math.min(rise, (ceil - s.y) * 0.9);
      if (comes && s.y > low - 0.4) held += dt;
      else {
        held = 0;
        low = comes ? s.y : 1e9;
      }
      if (comes && !s.on && !asks && !turn && (spot || high < 6 || held > 0.6)) {
        seek -= dt;
        if (!(seek > 0)) {
          seek = 0.3;
          const now = easy(s.x, s.z, s.a) ? [s.x, s.z] : !spot || !room(spot[0], spot[1], s.a) ? near(s.x, s.z, s.a, 40, no, s.y) : null;
          if (now) {
            if (!spot || Math.hypot(now[0] - spot[0], now[1] - spot[1]) > 1) {
              best = 1e9;
              still = tries = 0;
              keep = -1e9;
            }
            spot = now;
          }
          if (spot) need = Math.max(pass(s.x, s.z, spot[0], spot[1]), keep);
        }
        if (spot) {
          const d = Math.hypot(spot[0] - s.x, spot[1] - s.z);
          const way = d > 0.8 ? 1000 + d : s.y;
          if (d > 0.8) rise = Math.max(rise, Math.min(6, (need - s.y) * 1.7));
          if (way < best - 0.25) {
            if (way < best - 1.5 && best < 1e8) keep = -1e9;
            best = way;
            still = 0;
          } else if (d <= 0.8 || s.y > need - 0.5) still += dt;
          if (still > 0.9) {
            still = 0;
            best = 1e9;
            tries += 1;
            need = keep = s.y + 1 + tries * 1.5;
            if (d <= 0.8 || tries > 3) {
              no.push(spot);
              spot = null;
              seek = 0;
            }
          }
        }
      } else {
        spot = null;
        seek = still = tries = 0;
        no.length = 0;
      }
      if (s.on) {
        const k = soft(7, dt);
        s.vx -= s.vx * k;
        s.vz -= s.vz * k;
        s.w -= s.w * k;
        s.y += (s.floor - s.y) * soft(16, dt);
        s.p += (s.gp - s.p) * soft(6, dt);
        s.q += (s.gq - s.q) * soft(6, dt);
        s.wp = s.wq = 0;
        s.x += s.vx * dt;
        s.z += s.vz * dt;
        return;
      }
      s.vy += (rise - s.vy) * soft(s.vy < 0 && rise > s.vy ? 5 : 2.3, dt);
      s.y += s.vy * dt;
      // ---- it turns. Fast, its nose follows the way it goes, and it leans into the bend by itself
      const r = -s.w;
      /* how fast it turns to the right */ let want =
        turn * Math.min(CAN.turn, Math.max(0.6, 17 / Math.max(v, 1))); /* no faster than it can lean */
      if (Math.abs(side) > 0.08 && vf > 4) want += (G * Math.tan(s.q) * 1.35 * ramp(4, 15, vf)) / Math.max(vf, 13);
      if (!turn && vf > 0 && v > 8) want += Math.atan2(vr, vf) * 1.1 * ramp(8, 20, v);
      s.w += (-want - s.w) * soft(4.6, dt);
      s.a = angle(s.a + s.w * dt);
      // ---- it leans: what one asks, or what stops it
      const calm = clamp(high / 2.2, 0.15, 1);
      /* near the ground, softly */ let P =
        lean > 0.08 ? lean * CAN.fore[f] : lean < -0.08 ? lean * CAN.back : clamp(-vf * 0.034, -0.24, 0.2);
      let Q = Math.abs(side) > 0.08 ? side * CAN.side[f] : clamp(Math.atan((vf * r) / (G * CAN.push)) - vr * 0.045, -0.62, 0.62);
      P *= calm;
      Q *= calm;
      if (spot) {
        const dx = spot[0] - s.x;
        const dz = spot[1] - s.z;
        const l = Math.hypot(dx, dz) || 1;
        const go = (Math.min(3.4, l * 1.1) / l) * (l > 0.8 ? clamp(1 - (need - s.y - 0.4) / 2.5, 0, 1) : 1);
        P = clamp(((dx * sn + dz * cs) * go - vf) * 0.08, -0.17, 0.17);
        Q = clamp(((dz * sn - dx * cs) * go - vr) * 0.08, -0.17, 0.17);
      }
      const K = 11.5;
      const D = 2 * Math.sqrt(K) * 0.88;
      s.wp += (K * (P - s.p) - D * s.wp) * dt;
      s.wq += (K * (Q - s.q) - D * s.wq) * dt;
      s.p += s.wp * dt;
      s.q += s.wq * dt;
      // ---- and it goes there
      const af = G * CAN.push * Math.tan(s.p) - CAN.drag * vf - (asks ? 0 : 0.22 * vf);
      const ar = G * CAN.push * Math.tan(s.q) - CAN.slip * vr;
      s.vx += (sn * af - cs * ar) * dt;
      s.vz += (cs * af + sn * ar) * dt;
      if (!asks && !spot && Math.hypot(s.vx, s.vz) < 0.12) s.vx = s.vz = 0;
      s.x += s.vx * dt;
      s.z += s.vz * dt;
      const d = Math.hypot(s.x, s.z);
      if (d > far) {
        const k = far / d;
        const out = Math.max(0, (s.vx * s.x + s.vz * s.z) / (d * d));
        s.vx -= s.x * out;
        s.vz -= s.z * out;
        s.x *= k;
        s.z *= k;
      }
      // ---- what it touches
      const hit = walls(dt);
      if (hit > 1.2) s.bump = Math.max(s.bump, hit);
      deep = top(s.x, s.z) - s.y > 1.5 ? deep + dt : 0;
      if (deep > 0.4) {
        s.y += 13 * dt;
        s.vy = Math.max(s.vy, 0);
      }
      /* turned into a narrow tower: it comes out by the top */ under();
      if (s.y <= s.floor) {
        if (s.floor - s.y < 1.6 || s.vy > 0) s.y += Math.min(s.floor - s.y, 14 * dt + Math.max(0, -s.vy) * dt);
        if (s.flat && s.y >= s.floor - 0.03 && s.vy <= 0.05 && !(i.auto && asks)) {
          s.on = true;
          s.set = Math.abs(s.vy);
          s.settle = false;
        }
        s.vy = Math.max(s.vy, 0);
      }
    };
    /** dt may be long: it is cut into short moments, always the same ones */ let left = 0;
    const TICK = 1 / 75;
    const step = (i, dt) => {
      s.bump = 0;
      s.off = false;
      s.set = 0;
      s.il = i.lean;
      s.is = i.side || (i.auto ? i.turn : 0);
      s.iu = i.up;
      /* what the hands do */ left = Math.min(left + dt, 0.25);
      while (left >= TICK) {
        left -= TICK;
        beat(i, TICK);
      }
      const v = Math.hypot(s.vx, s.vz);
      s.v = v;
      s.fore = s.vx * Math.sin(s.a) + s.vz * Math.cos(s.a);
      return s;
    };
    /** it is there now, at rest, or in the air when y is higher than what is below */
    const put = (x, z, a, y = null) => {
      Object.assign(s, { x, z, a, vx: 0, vy: 0, vz: 0, w: 0, wp: 0, wq: 0, p: 0, q: 0, settle: false });
      under();
      s.y = Math.max(s.floor, y ?? -1e9);
      s.on = s.flat && s.y - s.floor < 0.05;
      if (s.on) {
        s.p = s.gp;
        s.q = s.gq;
      }
      return s;
    };
    /** how high it must be to go straight from here to there: over the roofs, its blades beside them */ const pass = (x, z, u, v) => {
      const l = Math.hypot(u - x, v - z);
      const i = (u - x) / (l || 1);
      const j = (v - z) / (l || 1);
      let m = -1e9;
      for (let r = Math.min(1.5, l); r <= l; r += 1.1)
        for (const [w, c] of WIDE) m = Math.max(m, top(x + i * r - j * w, z + j * r + i * w) - c);
      return m + 0.6;
    };
    /** can it stand there, its blades turning, without touching anything? */ const room = (x, z, a) => {
      const was = [s.x, s.z, s.a, s.y];
      Object.assign(s, { x, z, a });
      under();
      s.y = s.floor;
      const ok =
        s.flat &&
        Math.hypot(s.gp, s.gq) < 0.16 &&
        PARTS.every(([u, v, c]) => {
          const [i, j] = there(u, v);
          return top(i, j) - s.y - c < (c < 1.2 ? 0.3 : -0.12);
        });
      [s.x, s.z, s.a, s.y] = was;
      under();
      return ok;
    };
    /** the same, with a little room around */ const easy = (x, z, a) => room(x, z, a) && AROUND.every(([i, j]) => room(x + i, z + j, a));
    /** the nearest place where it can stand */ const near = (x, z, a, most = 46, but = [], y = null) => {
      let good = null;
      let cost = 1e9;
      for (let r = 0; r < Math.min(most, cost); r += 2)
        for (let k = 0; k < (r ? 12 : 1); k += 1) {
          const b = (k / 6) * PI + r;
          const u = x + Math.sin(b) * r;
          const v = z + Math.cos(b) * r;
          if (but.some((o) => Math.hypot(o[0] - u, o[1] - v) < 1.5) || !room(u, v, a)) continue;
          const c = r + (easy(u, v, a) ? 0 : 10) + (y === null ? 0 : Math.max(0, pass(x, z, u, v) - y) * 1.5);
          if (c < cost) {
            cost = c;
            good = [u, v];
          }
        }
      return good;
    };
    return { s, step, put, room, near, can: CAN };
  };
})();
