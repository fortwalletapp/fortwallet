'use strict';
// The 3D world (views/world.js), part 1: what it is built with. The mason (W.Mason) puts walls together: one mesh for a whole building, whatever it is made of, because the material is a number in
// each point (matter.js). The small parts come last in the mesh, and are not drawn when one is too far to see them: a phone can draw the whole town.
(function () {
  const T = window.FW3;
  const W = (window.FWWorld = { T });
  const TAU = Math.PI * 2;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const random = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** a noise that repeats itself every n cells */
  function lattice(seed, n) {
    const r = random(seed);
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i += 1) g[i] = r();
    return (x, y) => {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const xf = x - xi;
      const yf = y - yi;
      const u = xf * xf * (3 - 2 * xf);
      const v = yf * yf * (3 - 2 * yf);
      const x0 = ((xi % n) + n) % n;
      const y0 = (((yi % n) + n) % n) * n;
      const x1 = (x0 + 1) % n;
      const y1 = (y0 + n) % (n * n);
      return lerp(lerp(g[y0 + x0], g[y0 + x1], u), lerp(g[y1 + x0], g[y1 + x1], u), v);
    };
  }
  /** several of them, finer and finer. u and v from 0 to 1 */
  function cloudy(seed, n, times = 4, gain = 0.5) {
    const l = [];
    for (let i = 0; i < times; i += 1) l.push([lattice(seed + i * 17, n << i), n << i, gain ** i]);
    const all = l.reduce((s, x) => s + x[2], 0);
    return (u, v) => {
      let s = 0;
      for (const [f, k, a] of l) s += f(u * k, v * k) * a;
      return s / all;
    };
  }
  const wide = cloudy(7, 8, 5);
  const noise = (x, z) => wide(x / 256, z / 256); // over the ground, in metres
  Object.assign(W, { TAU, clamp, lerp, smooth, random, lattice, cloudy, noise });

  // ---------------- pictures ----------------
  const tex = (data, n, srgb, repeat = true) => {
    const t = new T.DataTexture(data, n, n, T.RGBAFormat, T.UnsignedByteType);
    t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
    t.wrapS = t.wrapT = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping;
    t.magFilter = T.LinearFilter;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = W.fine ? 8 : 4;
    t.needsUpdate = true;
    return t;
  };
  /** draw(u, v) gives [red, green, blue, height, roughness, metal]: out come the colour, the relief and the shine of a surface that repeats itself */
  function surface(n, draw, relief = 2) {
    const c = new Uint8Array(n * n * 4);
    const o = new Uint8Array(n * n * 4);
    const h = new Float32Array(n * n);
    const m = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y += 1)
      for (let x = 0; x < n; x += 1) {
        const i = y * n + x;
        const p = draw((x + 0.5) / n, (y + 0.5) / n);
        c[i * 4] = p[0];
        c[i * 4 + 1] = p[1];
        c[i * 4 + 2] = p[2];
        c[i * 4 + 3] = 255;
        h[i] = p[3];
        o[i * 4] = 255;
        o[i * 4 + 1] = p[4] * 255;
        o[i * 4 + 2] = (p[5] || 0) * 255;
        o[i * 4 + 3] = 255;
      }
    for (let y = 0; y < n; y += 1)
      for (let x = 0; x < n; x += 1) {
        const i = y * n + x;
        const dx = (h[y * n + ((x + 1) % n)] - h[y * n + ((x + n - 1) % n)]) * relief;
        const dy = (h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x]) * relief;
        const l = 1 / Math.hypot(dx, dy, 1);
        m[i * 4] = (-dx * l * 0.5 + 0.5) * 255;
        m[i * 4 + 1] = (-dy * l * 0.5 + 0.5) * 255;
        m[i * 4 + 2] = (l * 0.5 + 0.5) * 255;
        m[i * 4 + 3] = 255;
      }
    return { map: tex(c, n, true), normalMap: tex(m, n, false), roughnessMap: tex(o, n, false) };
  }
  /** four noises in one picture, for the ground, the water and the sky */
  function noises(n) {
    const a = cloudy(3, 4, 6, 0.55);
    const b = cloudy(21, 16, 4, 0.6);
    const c = cloudy(33, 8, 5, 0.6);
    const r = random(5);
    const K = 12;
    const pts = [];
    for (let i = 0; i < K * K; i += 1) pts.push([((i % K) + 0.15 + r() * 0.7) / K, (Math.floor(i / K) + 0.15 + r() * 0.7) / K]);
    const d = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y += 1)
      for (let x = 0; x < n; x += 1) {
        const u = (x + 0.5) / n;
        const v = (y + 0.5) / n;
        const cx = Math.floor(u * K);
        const cy = Math.floor(v * K);
        let m1 = 9;
        let m2 = 9;
        for (let j = -1; j < 2; j += 1)
          for (let i = -1; i < 2; i += 1) {
            const q = pts[((((cy + j) % K) + K) % K) * K + ((((cx + i) % K) + K) % K)];
            let ex = Math.abs(q[0] - u);
            let ey = Math.abs(q[1] - v);
            if (ex > 0.5) ex = 1 - ex;
            if (ey > 0.5) ey = 1 - ey;
            const e = Math.hypot(ex, ey) * K;
            if (e < m1) {
              m2 = m1;
              m1 = e;
            } else if (e < m2) m2 = e;
          }
        const i = (y * n + x) * 4;
        d[i] = a(u, v) * 255;
        d[i + 1] = b(u, v) * 255;
        d[i + 2] = clamp((m2 - m1) * 1.6) * 255;
        d[i + 3] = (1 - Math.abs(c(u, v) * 2 - 1)) * 255;
      }
    return tex(d, n, false);
  }
  Object.assign(W, { noises, surface, tex });

  // ---------------- shapes ----------------
  const V = (x, y, z) => new T.Vector3(x, y, z);
  /** a block whose edges are cut: without that, a wall looks like cardboard */
  const boxes = new Map();
  function block(w, h, d, c = 0.05) {
    const key = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}|${c}`;
    if (boxes.has(key)) return boxes.get(key);
    const p = [];
    const nn = [];
    const idx = [];
    const X = w / 2;
    const Y = h / 2;
    const Z = d / 2;
    const a = V(0, 0, 0);
    const b = V(0, 0, 0);
    const q = V(0, 0, 0);
    const face = (pts, n) => {
      const at = p.length / 3;
      q.copy(a.copy(pts[1]).sub(pts[0])).cross(b.copy(pts[2]).sub(pts[0]));
      const l = q.dot(n) < 0 ? [...pts].reverse() : pts;
      for (const v of l) {
        p.push(v.x, v.y, v.z);
        nn.push(n.x, n.y, n.z);
      }
      for (let i = 1; i < l.length - 1; i += 1) idx.push(at, at + i, at + i + 1);
    };
    const fx = (sx, sy, sz) => V(sx * X, sy * (Y - c), sz * (Z - c));
    const fy = (sx, sy, sz) => V(sx * (X - c), sy * Y, sz * (Z - c));
    const fz = (sx, sy, sz) => V(sx * (X - c), sy * (Y - c), sz * Z);
    const R = Math.SQRT1_2;
    const S = [-1, 1];
    for (const s of S) {
      face([fx(s, -1, -1), fx(s, 1, -1), fx(s, 1, 1), fx(s, -1, 1)], V(s, 0, 0));
      face([fy(-1, s, -1), fy(1, s, -1), fy(1, s, 1), fy(-1, s, 1)], V(0, s, 0));
      face([fz(-1, -1, s), fz(1, -1, s), fz(1, 1, s), fz(-1, 1, s)], V(0, 0, s));
    }
    if (c > 0)
      for (const s of S)
        for (const t of S) {
          face([fx(s, t, -1), fx(s, t, 1), fy(s, t, 1), fy(s, t, -1)], V(s * R, t * R, 0));
          face([fx(s, -1, t), fx(s, 1, t), fz(s, 1, t), fz(s, -1, t)], V(s * R, 0, t * R));
          face([fy(-1, s, t), fy(1, s, t), fz(1, s, t), fz(-1, s, t)], V(0, s * R, t * R));
        }
    if (c > 0)
      for (const s of S) for (const t of S) for (const u of S) face([fx(s, t, u), fy(s, t, u), fz(s, t, u)], V(s, t, u).normalize());
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(nn, 3));
    g.setIndex(idx);
    if (boxes.size < 900) boxes.set(key, g);
    return g;
  }
  /** something turned on a lathe: [[radius, height], ...]. Two equal points in a row make a sharp edge */
  function turned(points, seg = 24, from = 0, to = TAU, round = false) {
    const p = [];
    const nn = [];
    const uv = [];
    const idx = [];
    let run = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
      const [r0, y0] = points[i];
      const [r1, y1] = points[i + 1];
      const len = Math.hypot(r1 - r0, y1 - y0);
      if (len < 1e-6) continue;
      const nr = (y1 - y0) / len;
      const ny = -(r1 - r0) / len;
      const at = p.length / 3;
      const mid = Math.max(r0, r1) * (to - from);
      for (let j = 0; j <= seg; j += 1) {
        const a = lerp(from, to, j / seg);
        const c = Math.cos(a);
        const s = Math.sin(a);
        p.push(c * r0, y0, s * r0, c * r1, y1, s * r1);
        nn.push(c * nr, ny, s * nr, c * nr, ny, s * nr);
        uv.push((j / seg) * mid, run, (j / seg) * mid, run + len);
      }
      run += len;
      for (let j = 0; j < seg; j += 1) {
        const k = at + j * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    if (round) {
      const q = (seg + 1) * 6;
      for (let at = q; at < nn.length; at += q)
        for (let j = 0; j <= seg; j += 1) {
          const a = at - q + j * 6 + 3;
          const b = at + j * 6;
          const x = nn[a] + nn[b];
          const y = nn[a + 1] + nn[b + 1];
          const z = nn[a + 2] + nn[b + 2];
          const l = 1 / (Math.hypot(x, y, z) || 1);
          nn[a] = nn[b] = x * l;
          nn[a + 1] = nn[b + 1] = y * l;
          nn[a + 2] = nn[b + 2] = z * l;
        }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(nn, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.userData.metres = true;
    return g;
  }
  /** a round body whose light turns softly from one piece to the next */
  function soft(points, seg = 24) {
    const g = new T.LatheGeometry(
      points.map(([r, y]) => new T.Vector2(r, y)),
      seg
    );
    return g;
  }
  const drum = (r, h, seg = 24, top = r, cap = true) =>
    turned([...(cap ? [[0.001, 0]] : []), [r, 0], [top, h], ...(cap ? [[0.001, h]] : [])], seg);
  function shape(points) {
    const s = new T.Shape();
    points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    return s;
  }
  const cut = (s, depth, bevel = 0, steps = 8) => {
    const g = new T.ExtrudeGeometry(s, {
      depth: depth - bevel * 2,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelOffset: -bevel,
      bevelSegments: 1,
      curveSegments: steps,
    });
    g.translate(0, 0, bevel - depth / 2);
    return g;
  };
  /** a roof with two slopes, its ridge along z */
  function gable(w, h, d) {
    return cut(
      shape([
        [-w / 2, 0],
        [w / 2, 0],
        [0, h],
      ]),
      d,
      0
    );
  }
  /** the keep of the logo, as a shape: the same drawing as img/keep.svg, one unit wide */
  function keep(size = 1) {
    const k = size / 42;
    const s = new T.Shape();
    const X = (x) => (x - 24) * k;
    const Y = (y) => (24 - y) * k;
    const M = (x, y) => s.moveTo(X(x), Y(y));
    const L = (x, y) => s.lineTo(X(x), Y(y));
    const Q = (a, b, x, y) => s.quadraticCurveTo(X(a), Y(b), X(x), Y(y));
    M(3, 6.5);
    Q(3, 3, 6.5, 3);
    L(11.5, 3);
    Q(15, 3, 15, 6.5);
    L(15, 7);
    Q(15, 8.8, 16.8, 8.8);
    L(17.5, 8.8);
    Q(19.3, 8.8, 19.3, 7);
    L(19.3, 6.5);
    Q(19.3, 3, 22.8, 3);
    L(25.2, 3);
    Q(28.7, 3, 28.7, 6.5);
    L(28.7, 7);
    Q(28.7, 8.8, 30.5, 8.8);
    L(31.2, 8.8);
    Q(33, 8.8, 33, 7);
    L(33, 6.5);
    Q(33, 3, 36.5, 3);
    L(41.5, 3);
    Q(45, 3, 45, 6.5);
    L(45, 32);
    Q(45, 45, 32, 45);
    L(16, 45);
    Q(3, 45, 3, 32);
    L(3, 6.5);
    return s;
  }
  /** an arch: a wall of w by h with a door cut in it */
  function arched(w, h, depth, dw, dh, bevel = 0) {
    const s = shape([
      [-w / 2, 0],
      [-dw / 2, 0],
      [-dw / 2, dh - dw / 2],
    ]);
    s.absarc(0, dh - dw / 2, dw / 2, Math.PI, 0, true);
    s.lineTo(dw / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(w / 2, h);
    s.lineTo(-w / 2, h);
    s.lineTo(-w / 2, 0);
    return cut(s, depth, bevel, 10);
  }
  const leaf = (dw, dh) => {
    const s = shape([
      [-dw / 2, 0],
      [dw / 2, 0],
      [dw / 2, dh - dw / 2],
    ]);
    s.absarc(0, dh - dw / 2, dw / 2, 0, Math.PI, false);
    s.lineTo(-dw / 2, 0);
    return s;
  };
  Object.assign(W, { V, block, turned, soft, drum, shape, cut, gable, keep, arched, leaf });

  // ---------------- the mason ----------------
  const WHITE = new T.Color(1, 1, 1);
  const own = new T.Color();
  const many = (A, n, size) => {
    if (n * size <= A.length) return A;
    const B = new A.constructor(Math.max(n * size, A.length * 2));
    B.set(A);
    return B;
  };
  /** points of walls, close together in memory: 28 bytes each. parts: [first index, how many, how large the part is] */
  class Heap {
    constructor() {
      this.p = new Float32Array(3072);
      this.n = new Int8Array(4096);
      this.u = new Uint16Array(2048);
      this.c = new Uint8Array(4096);
      this.k = new Uint8Array(4096);
      this.i = new Uint32Array(6144);
      this.v = 0;
      this.t = 0;
      this.parts = [];
    }
    room(v, t) {
      this.p = many(this.p, this.v + v, 3);
      this.n = many(this.n, this.v + v, 4);
      this.u = many(this.u, this.v + v, 2);
      this.c = many(this.c, this.v + v, 4);
      this.k = many(this.k, this.v + v, 4);
      this.i = many(this.i, this.t + t, 1);
    }
  }
  const u2 = new Float32Array(1 << 18);
  class Mason {
    constructor() {
      this.heap = new Heap();
      this.heaps = [];
      this.bins = new Map();
      this.m = new T.Matrix4();
      this.stack = [];
      this.t = new T.Matrix4();
      this.o = new T.Object3D();
      this.nm = new T.Matrix3();
      this.n = 0;
      this.base = 0;
      this.luck = random(4242);
    }
    /** from here on, another mesh: one for each building, so that what is not in the picture is not drawn */
    next(name = '') {
      if (this.heap.v) {
        this.heap.name = this.name || '';
        this.heaps.push(this.heap);
        this.heap = new Heap();
      }
      this.name = name;
      return this;
    }
    /** what f builds is moved there, and turned */
    at(x, y, z, ry, f) {
      this.stack.push(this.m.clone());
      this.o.position.set(x, y, z);
      this.o.rotation.set(0, ry || 0, 0);
      this.o.scale.setScalar(1);
      this.o.updateMatrix();
      this.m.multiply(this.o.matrix);
      f(this);
      this.m = this.stack.pop();
      return this;
    }
    ring(n, r, f, from = 0, to = TAU) {
      for (let i = 0; i < n; i += 1) {
        const a = lerp(from, to, i / n);
        this.at(Math.sin(a) * r, 0, Math.cos(a) * r, a, () => f(i, a));
      }
      return this;
    }
    /** mat: a name of W.stuff, or any other name for something that has its own material. tint: a colour over it. dim: [y0, y1, k] = darker near the ground */
    put(
      mat,
      g,
      { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, tint = null, dim = null, scale = 0, flat = false } = {}
    ) {
      const o = this.o;
      o.position.set(x, y, z);
      o.rotation.set(rx, ry, rz);
      o.scale.set(sx, sy, sz);
      o.updateMatrix();
      const L = o.matrix;
      this.t.multiplyMatrices(this.m, L);
      this.nm.getNormalMatrix(this.t);
      const S = W.stuff.get(mat);
      const P = g.attributes.position;
      const N = g.attributes.normal;
      const U = g.attributes.uv;
      const I = g.index;
      const nv = P.count;
      const ni = I ? I.count : nv;
      const turn = L.determinant() < 0;
      const e = L.elements;
      const w = this.t.elements;
      const q = this.nm.elements;
      const s = 1 / (scale || (S ? S.metres : 4));
      const c = tint ? (tint.isColor ? tint : new T.Color(tint)) : WHITE;
      const metres = g.userData.metres && U && !flat;
      const roof = mat === 'tile' || mat === 'slate';
      this.n += ni / 3;
      const uvAt = (i, x0, y0, z0, nx, ny, nz, lx, ly, lz) => {
        if (metres) {
          u2[i * 2] = U.getX(i) * s * sx;
          u2[i * 2 + 1] = U.getY(i) * s * sy;
          return;
        }
        const ax = Math.abs(e[0] * nx + e[4] * ny + e[8] * nz);
        const ay = Math.abs(e[1] * nx + e[5] * ny + e[9] * nz);
        const az = Math.abs(e[2] * nx + e[6] * ny + e[10] * nz);
        if (ay > ax && ay > az) {
          if (roof) {
            u2[i * 2] = lz * s;
            u2[i * 2 + 1] = -Math.abs(lx) * s;
          } /* the rows of a roof follow its slope */ else {
            u2[i * 2] = lx * s;
            u2[i * 2 + 1] = lz * s;
          }
        } else if (ax > az) {
          u2[i * 2] = lz * s;
          u2[i * 2 + 1] = ly * s;
        } else {
          u2[i * 2] = lx * s;
          u2[i * 2 + 1] = ly * s;
        }
      };
      if (!S) {
        const b = this.bins.get(mat) || this.bins.set(mat, { p: [], n: [], u: [], c: [], i: [], k: 0 }).get(mat);
        const at = b.k;
        for (let i = 0; i < nv; i += 1) {
          const x0 = P.getX(i);
          const y0 = P.getY(i);
          const z0 = P.getZ(i);
          const nx = N.getX(i);
          const ny = N.getY(i);
          const nz = N.getZ(i);
          const lx = e[0] * x0 + e[4] * y0 + e[8] * z0 + e[12];
          const ly = e[1] * x0 + e[5] * y0 + e[9] * z0 + e[13];
          const lz = e[2] * x0 + e[6] * y0 + e[10] * z0 + e[14];
          b.p.push(
            w[0] * x0 + w[4] * y0 + w[8] * z0 + w[12],
            w[1] * x0 + w[5] * y0 + w[9] * z0 + w[13],
            w[2] * x0 + w[6] * y0 + w[10] * z0 + w[14]
          );
          const ax = q[0] * nx + q[3] * ny + q[6] * nz;
          const ay = q[1] * nx + q[4] * ny + q[7] * nz;
          const az = q[2] * nx + q[5] * ny + q[8] * nz;
          const l = 1 / (Math.hypot(ax, ay, az) || 1);
          b.n.push(ax * l, ay * l, az * l);
          uvAt(0, x0, y0, z0, nx, ny, nz, lx, ly, lz);
          if (metres) {
            u2[0] = U.getX(i) * s * sx;
            u2[1] = U.getY(i) * s * sy;
          }
          b.u.push(u2[0], u2[1]);
          const d = dim ? lerp(dim[2], 1, smooth(dim[0], dim[1], ly)) : 1;
          b.c.push(c.r * d, c.g * d, c.b * d);
        }
        for (let i = 0; i < ni; i += 3) {
          const i0 = I ? I.getX(i) : i;
          const i1 = I ? I.getX(i + 1) : i + 1;
          const i2 = I ? I.getX(i + 2) : i + 2;
          if (turn) b.i.push(at + i0, at + i2, at + i1);
          else b.i.push(at + i0, at + i1, at + i2);
        }
        b.k += nv;
        return this;
      }
      const h = this.heap;
      h.room(nv, ni);
      const v0 = h.v;
      const { kind, id, color } = S;
      const glows = kind === 3;
      const top = glows ? Math.max(c.r, c.g, c.b, 0.001) : 1;
      if (color) own.copy(color).multiply(c);
      else own.copy(c);
      const r = Math.sqrt(Math.min(1, own.r / top)) * 255;
      const gg = Math.sqrt(Math.min(1, own.g / top)) * 255;
      const bb = Math.sqrt(Math.min(1, own.b / top)) * 255;
      const power = glows ? Math.min(255, (top / 8) * 255) : 255;
      let u0 = 1e9;
      let t0 = 1e9;
      let x1 = 1e9;
      let x2 = -1e9;
      let y1 = 1e9;
      let y2 = -1e9;
      let z1 = 1e9;
      let z2 = -1e9;
      for (let i = 0; i < nv; i += 1) {
        const x0 = P.getX(i);
        const y0 = P.getY(i);
        const z0 = P.getZ(i);
        const nx = N.getX(i);
        const ny = N.getY(i);
        const nz = N.getZ(i);
        const lx = e[0] * x0 + e[4] * y0 + e[8] * z0 + e[12];
        const ly = e[1] * x0 + e[5] * y0 + e[9] * z0 + e[13];
        const lz = e[2] * x0 + e[6] * y0 + e[10] * z0 + e[14];
        const j = v0 + i;
        const X = w[0] * x0 + w[4] * y0 + w[8] * z0 + w[12];
        const Y = w[1] * x0 + w[5] * y0 + w[9] * z0 + w[13];
        const Z = w[2] * x0 + w[6] * y0 + w[10] * z0 + w[14];
        h.p[j * 3] = X;
        h.p[j * 3 + 1] = Y;
        h.p[j * 3 + 2] = Z;
        if (X < x1) x1 = X;
        if (X > x2) x2 = X;
        if (Y < y1) y1 = Y;
        if (Y > y2) y2 = Y;
        if (Z < z1) z1 = Z;
        if (Z > z2) z2 = Z;
        const ax = q[0] * nx + q[3] * ny + q[6] * nz;
        const ay = q[1] * nx + q[4] * ny + q[7] * nz;
        const az = q[2] * nx + q[5] * ny + q[8] * nz;
        const l = 127 / (Math.hypot(ax, ay, az) || 1);
        h.n[j * 4] = ax * l;
        h.n[j * 4 + 1] = ay * l;
        h.n[j * 4 + 2] = az * l;
        uvAt(i, x0, y0, z0, nx, ny, nz, lx, ly, lz);
        if (u2[i * 2] < u0) u0 = u2[i * 2];
        if (u2[i * 2 + 1] < t0) t0 = u2[i * 2 + 1];
        const d = dim ? Math.sqrt(lerp(dim[2], 1, smooth(dim[0], dim[1], ly))) : 1;
        h.c[j * 4] = r * d;
        h.c[j * 4 + 1] = gg * d;
        h.c[j * 4 + 2] = bb * d;
        h.c[j * 4 + 3] = power;
        h.k[j * 4] = id;
        h.k[j * 4 + 1] = clamp((Y - this.base) * 8, 0, 255);
        h.k[j * 4 + 2] = 0;
        h.k[j * 4 + 3] = 0;
      }
      const du = Math.floor(u0 / S.step) * S.step - (kind < 3 || kind === 8 ? this.luck() : 0);
      const dt = Math.floor(t0 / S.step) * S.step;
      for (let i = 0; i < nv; i += 1) {
        h.u[(v0 + i) * 2] = Math.min(65535, (u2[i * 2] - du) * 2048);
        h.u[(v0 + i) * 2 + 1] = Math.min(65535, (u2[i * 2 + 1] - dt) * 2048);
      }
      const f = h.t;
      for (let i = 0; i < ni; i += 3) {
        const i0 = v0 + (I ? I.getX(i) : i);
        const i1 = v0 + (I ? I.getX(i + 1) : i + 1);
        const i2 = v0 + (I ? I.getX(i + 2) : i + 2);
        h.i[f + i] = i0;
        if (turn) {
          h.i[f + i + 1] = i2;
          h.i[f + i + 2] = i1;
        } else {
          h.i[f + i + 1] = i1;
          h.i[f + i + 2] = i2;
        }
      }
      h.v += nv;
      h.t += ni;
      const E = [x2 - x1, y2 - y1, z2 - z1].sort((a, b) => b - a);
      h.parts.push([f, ni, Math.sqrt(E[0] * Math.max(E[1], 0.02)) * (glows ? 3 : 1)]);
      return this;
    }
    /** the walls as one shape, the large parts first. cuts: [how large, where it ends] */
    static shape(h) {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(h.p.slice(0, h.v * 3), 3));
      g.setAttribute('normal', new T.BufferAttribute(h.n.slice(0, h.v * 4), 4, true));
      g.setAttribute('aU', new T.BufferAttribute(h.u.slice(0, h.v * 2), 2, true));
      g.setAttribute('aC', new T.BufferAttribute(h.c.slice(0, h.v * 4), 4, true));
      g.setAttribute('aK', new T.BufferAttribute(h.k.slice(0, h.v * 4), 4));
      const I = h.v > 65535 ? new Uint32Array(h.t) : new Uint16Array(h.t);
      let at = 0;
      const size = [];
      const end = [];
      for (const [f, n, s] of h.parts.sort((a, b) => b[2] - a[2])) {
        I.set(h.i.subarray(f, f + n), at);
        at += n;
        size.push(s);
        end.push(at);
      }
      g.setIndex(new T.BufferAttribute(I, 1));
      g.computeBoundingSphere();
      g.userData.upTo = (s) => {
        let a = 0;
        let b = size.length;
        while (a < b) {
          const m = (a + b) >> 1;
          if (size[m] > s) a = m + 1;
          else b = m;
        }
        return a ? end[a - 1] : 0;
      };
      g.userData.all = at;
      return g;
    }
    /** what was put, as one shape to use many times (W.wallMany) */
    geo() {
      const g = Mason.shape(this.heap);
      this.heap = new Heap();
      return g;
    }
    /** what was put under another name, as one shape */
    take(k) {
      const b = this.bins.get(k);
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(b.p, 3));
      g.setAttribute('normal', new T.Float32BufferAttribute(b.n, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(b.u, 2));
      g.setAttribute('color', new T.Float32BufferAttribute(b.c, 3));
      g.setIndex(b.i);
      g.computeBoundingSphere();
      this.bins.delete(k);
      return g;
    }
    /** the walls of this mason, in the scene; mats: the material of each other name. still: it never moves */
    done(parent, mats = {}, { shadow = true, still = false, wall = null } = {}) {
      const out = {};
      this.next();
      for (const h of this.heaps) {
        const m = new T.Mesh(Mason.shape(h), wall || W.wall);
        m.name = `wall ${h.name}`.trim();
        parent.add(m);
        if (shadow) W.casts(m, still, W.shadeOf.one);
        out[h.name || 'wall'] = m;
        if (still && parent === W.root) {
          m.matrixAutoUpdate = false;
          W.stills.push(m);
        }
      }
      this.heaps = [];
      for (const k of [...this.bins.keys()]) {
        const m = new T.Mesh(this.take(k), mats[k]);
        m.name = k;
        parent.add(m);
        if (shadow && mats[k]) W.casts(m, still, W.shadeOf.one);
        out[k] = m;
      }
      return out;
    }
  }
  W.stills = [];
  /** what is smaller than about one point of the screen is left out. eye: the camera; k: how large a point is, one metre away */
  W.trim = (eye, k) => {
    for (const m of W.stills) {
      const g = m.geometry;
      const b = g.boundingSphere;
      g.setDrawRange(0, g.userData.upTo(Math.max(0, eye.distanceTo(b.center) - b.radius) * k * 1.4));
    }
  };
  /** a shader of ours, that ends like those of three.js: the same tone, the same colours */
  W.shader = (o) =>
    new T.ShaderMaterial({
      ...o,
      fragmentShader: o.fragmentShader.replace(/\}\s*$/, '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'),
    });
  /** the light of a line, stronger than white: the glow around it comes from there */
  const neon = (hex, k = 1) => new T.Color(hex).multiplyScalar(k);
  Object.assign(W, { Mason, neon });
})();
