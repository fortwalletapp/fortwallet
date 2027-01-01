'use strict';
// The 3D world, part 5: its people. The figures and their gestures come from the Microsoft Rocketbox library (MIT licence: /folk/LICENSE.txt), made to look and move like real humans. Each one
// is a small file of points, one picture, and one more for the relief of the cloth and of the skin (tools/world/people.mjs, people.py and moves.mjs make them).
//   - One picture of numbers (bones) says where every bone of everybody is: the processor writes a line for each person, the graphics card dresses them. Those who are far move less often and
//     are made of fewer triangles; those who are near look at whoever rides past, blink, and move their lips when they speak.
//   - They come once the town stands: nobody waits for them, and a town without them works the same.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, lerp, smooth, random } = W;
  const PI = Math.PI;
  const rnd = random(2026);
  const F = (W.folk = { ready: false, all: [] });
  const BONES = 68;
  const WIDE = BONES * 3;
  const VER = '64daa9c8';
  /** who lives here: a file, a man or a woman. The first ones come first: a telephone stops there */
  const WHO = (F.who = [
    ['m07', 'm'],
    ['f01', 'f'],
    ['m12', 'm'],
    ['f08', 'f'],
    ['m04', 'm'],
    ['f14', 'f'],
    ['m17', 'm'],
    ['f11', 'f'],
    ['m03', 'm'],
    ['f05', 'f'],
    ['m08', 'm'],
    ['f07', 'f'],
    ['m22', 'm'],
    ['f24', 'f'],
    ['m31', 'm'],
    ['m32', 'm'],
  ]);
  const read = (name) => W.shapes(`/folk/${name}?${VER}`);
  const image = (i, srgb, sharp = 8) => {
    const t = new T.Texture(i);
    t.flipY = false;
    t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
    t.anisotropy = sharp;
    t.needsUpdate = true;
    return t;
  };
  const photo = (name) => W.photo(`/folk/${name}?${VER}`);
  /** everybody's clothes in one picture, four in a line: enough from the sky */ let wardrobe = null;
  const clothes = async (id) => {
    const n = WHO.findIndex((x) => x[0] === id);
    try {
      wardrobe = wardrobe || photo('all.webp');
      return image(await W.piece(await wardrobe, (n % 4) * 256, Math.floor(n / 4) * 128, 256, 128), true, 2);
    } catch {
      wardrobe = null;
      return image(await photo(`${id}-s.webp`), true, 2);
    }
  };

  // ---------------- the gestures ----------------
  const moves = {};
  async function learn(g) {
    const d = await read(`moves-${g}.bin`);
    if (d.names.length !== BONES) throw new Error('bones');
    d.names.forEach((n, i) => {
      B[n.replace(/[^A-Za-z0-9]/g, '')] = i;
    });
    const M = {};
    d.clips.forEach((c, i) => {
      const mode = d.get(`m${i}`, Uint8Array);
      const slot = new Int16Array(BONES);
      let a = 0;
      let b = 0;
      for (let k = 0; k < BONES; k += 1) slot[k] = mode[k] === 1 ? a++ : mode[k] === 2 ? b++ : -1;
      M[c.name] = {
        ...c,
        len: c.n / c.fps,
        mode,
        slot,
        still: d.get(`s${i}`, Int16Array),
        turns: d.get(`q${i}`, Int16Array),
        root: d.get(`r${i}`, Float32Array),
      };
    });
    moves[g] = M;
  }

  // ---------------- the bones of everybody, in one picture ----------------
  let line = 0;
  let bones = null;
  let sheet = null;
  const G = new Float32Array(BONES * 12);
  const q0 = new Float32Array(4);
  const q1 = new Float32Array(4);
  const free = [];
  /** the number of each bone, by its name: Head, LThigh, RHand... (moves-m.bin says them) */
  const B = (F.bones = {});
  const FACE = [];
  /* what a face does: [which, how much of what, up, forwards, to the left], in metres */ const FACES = {
    REyeBlinkTop: [
      ['shut', -0.0105, 0.003, 0],
      ['smile', -0.001, 0, 0],
    ],
    LEyeBlinkTop: [
      ['shut', -0.0105, 0.003, 0],
      ['smile', -0.001, 0, 0],
    ],
    REyeBlinkBottom: [
      ['shut', 0.0015, 0, 0],
      ['smile', 0.0016, 0, 0],
    ],
    LEyeBlinkBottom: [
      ['shut', 0.0015, 0, 0],
      ['smile', 0.0016, 0, 0],
    ],
    RMouthCorner: [['smile', 0.0052, -0.0035, -0.0058]],
    LMouthCorner: [['smile', 0.0052, -0.0035, 0.0058]],
    RCheek: [['smile', 0.0034, 0.0016, 0]],
    LCheek: [['smile', 0.0034, 0.0016, 0]],
    RInnerEyebrow: [['brow', 0.0042, 0, 0]],
    LInnerEyebrow: [['brow', 0.0042, 0, 0]],
    ROuterEyebrow: [['brow', 0.0036, 0, 0]],
    LOuterEyebrow: [['brow', 0.0036, 0, 0]],
  };
  /** the turn of one bone in a gesture, at a moment (x: which picture, not whole) */
  const turn = (c, b, x, o, rest) => {
    const m = c.mode[b];
    if (m === 2) {
      const i = Math.floor(x) % c.n;
      const j = (i + 1) % c.n;
      const k = x - Math.floor(x);
      const u = (i * c.live + c.slot[b]) * 4;
      const v = (j * c.live + c.slot[b]) * 4;
      const t = c.turns;
      const s = t[u] * t[v] + t[u + 1] * t[v + 1] + t[u + 2] * t[v + 2] + t[u + 3] * t[v + 3] < 0 ? -k : k;
      const r = 1 - k;
      o[0] = t[u] * r + t[v] * s;
      o[1] = t[u + 1] * r + t[v + 1] * s;
      o[2] = t[u + 2] * r + t[v + 2] * s;
      o[3] = t[u + 3] * r + t[v + 3] * s;
      return;
    }
    if (m === 1) {
      const u = c.slot[b] * 4;
      o[0] = c.still[u];
      o[1] = c.still[u + 1];
      o[2] = c.still[u + 2];
      o[3] = c.still[u + 3];
      return;
    }
    const u = b * 4;
    o[0] = rest[u] * 32767;
    o[1] = rest[u + 1] * 32767;
    o[2] = rest[u + 2] * 32767;
    o[3] = rest[u + 3] * 32767;
  };
  /** turns a bone so that it points there */
  const point = (g, x, y, z) => {
    const a = G[g];
    const b = G[g + 4];
    const c = G[g + 8];
    const k = 1 + a * x + b * y + c * z;
    if (k < 1e-3) return;
    const u = b * z - c * y;
    const v = c * x - a * z;
    const w = a * y - b * x;
    for (let i = 0; i < 3; i += 1) {
      const l = G[g + i];
      const m = G[g + 4 + i];
      const n = G[g + 8 + i];
      const p = v * n - w * m;
      const q = w * l - u * n;
      const r = u * m - v * l;
      G[g + i] = l + p + (v * r - w * q) / k;
      G[g + 4 + i] = m + q + (w * p - u * r) / k;
      G[g + 8 + i] = n + r + (u * q - v * p) / k;
    }
  };
  /** a limb that goes where it must: the hand on the wheel, the foot in the stirrup. L: its three bones, at: where its end goes, pole: to which side the elbow or the knee looks */
  const aim = (L, b, g, rt) => {
    if (b === L.end) {
      for (let i = 0; i < 3; i += 1) L.palm[i] = G[g + i * 4] * 0.085 + G[g + i * 4 + 1] * 0.03 + G[g + i * 4 + 3];
      return;
    }
    const X = G[g + 3];
    const Y = G[g + 7];
    const Z = G[g + 11];
    if (b === L.low) {
      const x = L.to[0] - X;
      const y = L.to[1] - Y;
      const z = L.to[2] - Z;
      const l = Math.hypot(x, y, z) || 1;
      point(g, x / l, y / l, z / l);
      return;
    }
    let x = L.at[0] - X;
    let y = L.at[1] - Y;
    let z = L.at[2] - Z;
    const d = Math.hypot(x, y, z) || 1;
    x /= d;
    y /= d;
    z /= d;
    const l1 = rt[L.low * 3];
    const l2 = rt[L.end * 3];
    const r = clamp(d, Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.996);
    const c = clamp((l1 * l1 + r * r - l2 * l2) / (2 * l1 * r), -1, 1);
    const s = Math.sqrt(1 - c * c);
    const q = L.pole[0] * x + L.pole[1] * y + L.pole[2] * z;
    const u = L.pole[0] - x * q;
    const v = L.pole[1] - y * q;
    const w = L.pole[2] - z * q;
    const n = s / (Math.hypot(u, v, w) || 1);
    L.to[0] = X + x * r;
    L.to[1] = Y + y * r;
    L.to[2] = Z + z * r;
    point(g, x * c + u * n, y * c + v * n, z * c + w * n);
  };
  /** writes where the bones of somebody are, now */
  function pose(p) {
    const K = p.kind;
    const { rt, rr, up, inv } = K;
    const c = p.clip;
    const x = ((p.time / c.len) % 1) * c.n;
    const w = p.fade;
    const old = w < 1 ? p.prev : null;
    const y = old ? ((p.was / old.len) % 1) * old.n : 0;
    const add = p.add;
    const face = p.face;
    const o = p.row * WIDE * 4;
    const tall = rt[1] / K.hip;
    for (let b = 0; b < BONES; b += 1) {
      turn(c, b, x, q0, rr);
      if (old) {
        turn(old, b, y, q1, rr);
        const s = q0[0] * q1[0] + q0[1] * q1[1] + q0[2] * q1[2] + q0[3] * q1[3] < 0 ? -(1 - w) : 1 - w;
        for (let i = 0; i < 4; i += 1) q0[i] = q0[i] * w + q1[i] * s;
      }
      let l = 1 / Math.hypot(q0[0], q0[1], q0[2], q0[3]);
      let qx = q0[0] * l;
      let qy = q0[1] * l;
      let qz = q0[2] * l;
      let qw = q0[3] * l;
      const e = add && add.get(b);
      if (e) {
        const [ax, ay, az, aw] = e;
        const nx = qw * ax + qx * aw + qy * az - qz * ay;
        const ny = qw * ay - qx * az + qy * aw + qz * ax;
        const nz = qw * az + qx * ay - qy * ax + qz * aw;
        const nw = qw * aw - qx * ax - qy * ay - qz * az;
        qx = nx;
        qy = ny;
        qz = nz;
        qw = nw;
      }
      void l;
      let tx = rt[b * 3];
      let ty = rt[b * 3 + 1];
      let tz = rt[b * 3 + 2];
      if (face && FACE[b])
        for (const [w2, u2, f2, l2] of FACE[b]) {
          const v = face[w2];
          if (v) {
            tx += v * u2;
            ty += v * f2;
            tz += v * l2;
          }
        }
      if (!b) {
        const i = Math.floor(x) % c.n;
        const j = (i + 1) % c.n;
        const k = x - Math.floor(x);
        const r = c.root;
        tx = lerp(r[i * 3], r[j * 3], k);
        ty = lerp(r[i * 3 + 1], r[j * 3 + 1], k);
        tz = lerp(r[i * 3 + 2], r[j * 3 + 2], k);
        if (old) {
          const m = Math.floor(y) % old.n;
          tx = lerp(old.root[m * 3], tx, w);
          ty = lerp(old.root[m * 3 + 1], ty, w);
          tz = lerp(old.root[m * 3 + 2], tz, w);
        }
        tx *= tall;
        ty *= tall;
        tz *= tall;
        if (p.limbs) {
          tx = ty = tz = 0; /* somebody who sits is held by the hips */
        }
      }
      const xx = qx * qx;
      const yy = qy * qy;
      const zz = qz * qz;
      const xy = qx * qy;
      const xz = qx * qz;
      const yz = qy * qz;
      const wx = qw * qx;
      const wy = qw * qy;
      const wz = qw * qz;
      const a00 = 1 - 2 * (yy + zz);
      const a01 = 2 * (xy - wz);
      const a02 = 2 * (xz + wy);
      const a10 = 2 * (xy + wz);
      const a11 = 1 - 2 * (xx + zz);
      const a12 = 2 * (yz - wx);
      const a20 = 2 * (xz - wy);
      const a21 = 2 * (yz + wx);
      const a22 = 1 - 2 * (xx + yy);
      const g = b * 12;
      const h = up[b] * 12;
      if (h < 0) {
        G[g] = a00;
        G[g + 1] = a01;
        G[g + 2] = a02;
        G[g + 3] = tx;
        G[g + 4] = a10;
        G[g + 5] = a11;
        G[g + 6] = a12;
        G[g + 7] = ty;
        G[g + 8] = a20;
        G[g + 9] = a21;
        G[g + 10] = a22;
        G[g + 11] = tz;
      } else
        for (let r = 0; r < 12; r += 4) {
          const m0 = G[h + r];
          const m1 = G[h + r + 1];
          const m2 = G[h + r + 2];
          G[g + r] = m0 * a00 + m1 * a10 + m2 * a20;
          G[g + r + 1] = m0 * a01 + m1 * a11 + m2 * a21;
          G[g + r + 2] = m0 * a02 + m1 * a12 + m2 * a22;
          G[g + r + 3] = m0 * tx + m1 * ty + m2 * tz + G[h + r + 3];
        }
      if (p.blind && b === B.Head) for (let r = 0; r < 12; r += 1) if (r % 4 < 3) G[g + r] = 0;
      /* one looks through these eyes: this head is not drawn */ const L = p.limbs && p.limbs.get(b);
      if (L) aim(L, b, g, rt);
    }
    // whoever stands on something bends the knees, and the feet stay where they are
    let down = 0;
    if (p.plant) down = K.sole - Math.min(G[B.LFoot * 12 + 7], G[B.RFoot * 12 + 7]);
    for (let b = 0; b < BONES; b += 1) {
      const g = b * 12;
      const s = o + g;
      const m = b * 12;
      for (let r = 0; r < 12; r += 4) {
        const m0 = G[g + r];
        const m1 = G[g + r + 1];
        const m2 = G[g + r + 2];
        bones[s + r] = m0 * inv[m] + m1 * inv[m + 4] + m2 * inv[m + 8];
        bones[s + r + 1] = m0 * inv[m + 1] + m1 * inv[m + 5] + m2 * inv[m + 9];
        bones[s + r + 2] = m0 * inv[m + 2] + m1 * inv[m + 6] + m2 * inv[m + 10];
        bones[s + r + 3] = m0 * inv[m + 3] + m1 * inv[m + 7] + m2 * inv[m + 11] + G[g + r + 3] + (r === 4 ? down : 0);
      }
    }
    p.eyes = G[B.Head * 12 + 7] + down;
    if (p.holds) {
      const h = p.holds.at;
      const g = B[p.holds.hand] * 12;
      for (let i = 0; i < 12; i += 1) h[i] = G[g + i];
      h[7] += down;
    }
  }

  // ---------------- how they are dressed: cloth, skin, hair, in one drawing ----------------
  const HEAD =
    'attribute vec4 aB, aW; attribute float aRow; attribute vec3 aTint; varying vec3 vTint; uniform highp sampler2D tBones; uniform vec3 uLo, uSpan;\nmat4 boneAt(float i) { ivec2 q = ivec2(int(i + .5) * 3, int(aRow + .5)); vec4 a = texelFetch(tBones, q, 0); vec4 b = texelFetch(tBones, q + ivec2(1, 0), 0); vec4 c = texelFetch(tBones, q + ivec2(2, 0), 0); return mat4(a.x, b.x, c.x, 0., a.y, b.y, c.y, 0., a.z, b.z, c.z, 0., a.w, b.w, c.w, 1.); }';
  const BONE =
    'mat4 mB = boneAt(aB.x) * aW.x; if (aW.y > 0.) mB += boneAt(aB.y) * aW.y; if (aW.z > 0.) mB += boneAt(aB.z) * aW.z; if (aW.w > 0.) mB += boneAt(aB.w) * aW.w; vTint = aTint;';
  const AS = 'vec3 p = (mB * vec4(uLo + (position + 32768.) / 65535. * uSpan, 1.)).xyz;';
  const dressed = (k, o = {}) => ({ map: { value: k.map }, tBones: sheet, uLo: { value: k.lo }, uSpan: { value: k.span }, ...o });
  let flat = null;
  /* no relief yet: a cloth without a fold */ function cloth(k, relief) {
    if (relief && !flat) {
      flat = new T.DataTexture(new Uint8Array([128, 128, 190, 255]), 1, 1);
      flat.needsUpdate = true;
    }
    const m = W.shader({
      side: T.DoubleSide,
      uniforms: W.litWith(dressed(k, { tRelief: { value: relief ? flat : null } })),
      vertexShader: `${HEAD}\nvarying vec3 vAt, vN; varying vec2 vU; varying float vRise; void main(){ ${BONE} ${AS} vec3 n = mat3(mB) * normal; vRise = p.y; vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.); vAt = w.xyz; vN = mat3(modelMatrix) * mat3(instanceMatrix) * n; vU = uv; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `varying vec3 vTint, vAt, vN; varying vec2 vU; varying float vRise; uniform sampler2D map, tRelief; ${W.lit(W.taps || 4)}
      void main(){ vec4 m = texture(map, vU); ${W.smoothEdges ? 'float al = clamp((m.a - .42) / max(fwidth(m.a), 1e-3) + .5, 0., 1.); if (al < .02) discard;' : 'if (m.a < .42) discard; float al = 1.;'} float half1 = step(.5, vU.x); float skin = half1 * step(vU.y, .75); vec3 base = pow(m.rgb, vec3(.94)) * mix(vTint, vec3(1.), half1); vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; vec3 g = normalize(vN); if (dot(g, v) < 0. && !gl_FrontFacing) g = -g; vec3 n = g; float rough = mix(.84, .58, skin);
        ${relief ? 'vec4 r = texture(tRelief, vU); rough = r.b; vec2 t = (r.xy * 2. - 1.) * .95; vec2 gx = dFdx(vU); vec2 gy = dFdy(vU); vec3 a1 = cross(dFdy(vAt), g); vec3 a2 = cross(g, dFdx(vAt)); vec3 tx = a1 * gx.x + a2 * gy.x; vec3 ty = a1 * gx.y + a2 * gy.y; float k = inversesqrt(max(max(dot(tx, tx), dot(ty, ty)), 1e-20)); n = normalize((tx * t.x + ty * t.y) * k + g * sqrt(max(.05, 1. - dot(t, t))));' : ''}
        float seen = seenAt(vAt, vec3(0., g.y * .2, 0.), vRise) * mix(.62, 1., smoothstep(0., .5, vRise)); vec3 c = lookAt(base, n, g, v, rough, 0., 1., seen, vAt, vRise); float l = dot(n, uSunD); c += base * vec3(.62, .2, .1) * uSunC * (.1 * skin * seen * max(0., smoothstep(-.45, .4, l) - max(l, 0.))); /* the light goes a little way into the skin, and comes out red */ gl_FragColor = vec4(hazeOn(c, dist), al); }`,
    });
    m.alphaToCoverage = !!W.smoothEdges;
    return m;
  }
  const shade = (k) =>
    W.shadeOf.dark({
      uniforms: dressed(k),
      vertexShader: `${HEAD}\nvarying vec2 vU; void main(){ ${BONE} ${AS} vU = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.); }`,
      fragmentShader:
        'varying vec2 vU; uniform sampler2D map; void main(){ if (texture2D(map, vU).a < .5) discard; gl_FragColor = vec4(1.); }',
    });

  // ---------------- somebody ----------------
  let coming = 0; /* how many fine clothes are on their way */
  const kinds = new Map();
  const { all } = F;
  const LODS = ['near', 'mid', 'far'];
  async function meet(id, g, scene, { fine, seats }) {
    const [d, map] = await Promise.all([read(`${id}.bin`), clothes(id)]);
    const k = {
      id,
      g,
      lo: new T.Vector3(...d.lo),
      span: new T.Vector3(d.hi[0] - d.lo[0], d.hi[1] - d.lo[1], d.hi[2] - d.lo[2]),
      map,
      rt: d.get('T', Float32Array),
      rr: d.get('R', Float32Array),
      up: d.get('P', Int8Array),
      hip: g === 'm' ? 0.895 : 0.919,
      moves: moves[g],
    };
    const I = d.get('I', Float32Array);
    k.inv = new Float32Array(BONES * 12);
    for (let b = 0; b < BONES; b += 1)
      for (let r = 0; r < 3; r += 1) for (let c = 0; c < 4; c += 1) k.inv[b * 12 + r * 4 + c] = I[b * 16 + c * 4 + r];
    k.eye = [B.REye, B.LEye].map((b) => {
      const [x, y, z, w] = k.rr.slice(b * 4, b * 4 + 4);
      return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)];
    });
    const A = {
      position: new T.BufferAttribute(d.get('p', Int16Array), 4),
      normal: new T.BufferAttribute(d.get('n', Int8Array), 4, true),
      uv: new T.BufferAttribute(d.get('u', Uint16Array), 2, true),
      aB: new T.BufferAttribute(d.get('j', Uint8Array), 4),
      aW: new T.BufferAttribute(d.get('w', Uint8Array), 4, true),
    };
    const mat = cloth(k, fine);
    const dark = shade(k);
    /** somebody of this kind is near: the same clothes, as fine as this device can take, with their relief on a computer. They are made ready away from the page: nothing stops while they come */ k.sharpen =
      () => {
        k.sharpen = null;
        return Promise.all([photo(`${id}${fine ? '' : '-s'}.webp`), fine ? photo(`${id}-n.jpg`) : null]).then(
          ([a, b]) => {
            mat.uniforms.map.value = dark.uniforms.map.value = k.map = image(a, true, fine ? 8 : 2);
            if (b) mat.uniforms.tRelief.value = image(b, false);
            map.dispose();
          },
          () => {
            /* the light ones stay */
          }
        );
      };
    k.mesh = LODS.map((l, i) => {
      const geo = new T.BufferGeometry();
      for (const [n, a] of Object.entries(A)) geo.setAttribute(n, a);
      geo.setIndex(new T.BufferAttribute(d.get(l, Uint16Array), 1));
      const row = new T.InstancedBufferAttribute(new Float32Array(seats), 1);
      const tint = new T.InstancedBufferAttribute(new Float32Array(seats * 3).fill(1), 3);
      row.setUsage(T.DynamicDrawUsage);
      tint.setUsage(T.DynamicDrawUsage);
      geo.setAttribute('aRow', row);
      geo.setAttribute('aTint', tint);
      const m = new T.InstancedMesh(geo, mat, seats);
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      m.visible = false;
      m.row = row;
      m.tint = tint;
      scene.add(m);
      W.casts(m, false, dark);
      return m;
    });
    /** mine, when I ride: the same points, with a shadow of its own */ k.solo = () => {
      const geo = new T.BufferGeometry();
      const g0 = k.mesh[0].geometry;
      for (const n of Object.keys(A)) geo.setAttribute(n, A[n]);
      geo.setIndex(g0.index);
      const row = new T.InstancedBufferAttribute(new Float32Array(1), 1);
      const tint = new T.InstancedBufferAttribute(new Float32Array(3).fill(1), 3);
      geo.setAttribute('aRow', row);
      geo.setAttribute('aTint', tint);
      const m = new T.InstancedMesh(geo, mat, 1);
      m.frustumCulled = false;
      m.count = 0;
      m.visible = false;
      m.row = row;
      m.tint = tint;
      scene.add(m);
      W.own(W.casts(m, false, dark));
      k.mesh.push(m);
      k.solo = null;
      W.stale = true;
    };
    // the sole of the shoes at rest: from there one knows how much the knees bend
    const probe = { kind: k, clip: k.moves.breathe, time: 0, fade: 1, prev: null, was: 0, add: null, row: 0, face: null, holds: null };
    k.sole = 0;
    const keep = bones.slice(0, WIDE * 4);
    pose(probe);
    k.sole = Math.min(G[B.LFoot * 12 + 7], G[B.RFoot * 12 + 7]);
    bones.set(keep, 0);
    kinds.set(id, k);
    return k;
  }
  /** a telephone in the right hand of those who look at it, or speak in it */
  let glassy = null;
  const HOLD = Object.fromEntries(
    [
      ['text', 0.085, 0.047],
      ['call', 0.09, 0.04],
    ].map(([k, x, y]) => [
      k,
      new T.Matrix4()
        .makeRotationZ(PI / 2)
        .premultiply(new T.Matrix4().makeRotationX(PI / 2))
        .setPosition(x, y, 0),
    ])
  );
  const inHand = new T.Matrix4();
  const hands = new T.Matrix4();
  const phones = (scene, n) => {
    const body = new T.InstancedMesh(
      W.block(0.074, 0.152, 0.009, 0.004),
      W.paper({ color: 0x14161b, roughness: 0.32, metalness: 0.5, rise: 1.4 }),
      n
    );
    const glass = new T.InstancedMesh(
      new T.PlaneGeometry(0.066, 0.142).translate(0, 0, 0.0052),
      new T.MeshBasicMaterial({ color: 0x9fc4ff, toneMapped: false }),
      n
    );
    glass.instanceMatrix = body.instanceMatrix;
    for (const m of [body, glass]) {
      m.frustumCulled = false;
      m.count = 0;
      scene.add(m);
    }
    glassy = [body, glass];
  };
  /** a person of the town. m: where, as a matrix */
  F.person = (id, clip = 'idle', o = {}) => {
    const k = kinds.get(id) || [...kinds.values()][Math.floor(rnd() * kinds.size)];
    if (!k) return null;
    const row = free.length ? free.pop() : line < F.rows ? line++ : -1;
    if (row < 0) return null;
    const p = {
      kind: k,
      row,
      m: new T.Matrix4(),
      clip: k.moves[clip],
      time: rnd() * 20,
      fade: 1,
      prev: null,
      was: 0,
      rate: lerp(0.94, 1.06, rnd()),
      add: null,
      tint: [1, 1, 1],
      look: 0,
      nod: 0,
      blink: rnd() * 4,
      mood: rnd() * 0.35,
      face: null,
      holds: null,
      shown: true,
      dirty: true,
      ...o,
    };
    all.push(p);
    return p;
  };
  F.part = (p) => {
    const i = all.indexOf(p);
    if (i >= 0) {
      all.splice(i, 1);
      free.push(p.row);
    }
  };
  F.play = (p, name, fade = 0.45) => {
    const c = p.kind.moves[name];
    if (!c || p.clip === c) return;
    p.prev = p.clip;
    p.was = p.time;
    p.clip = c;
    p.time = c.speed ? 0 : rnd() * c.len;
    p.fade = 0;
    p.fast = 1 / fade;
  };

  // ---------------- each picture ----------------
  const eye = new T.Vector3();
  const ahead = new T.Vector3();
  let frame = 0;
  let spots = null;
  const spot = new T.Matrix4();
  const turnTo = (b, ax, a) => {
    const s = Math.sin(a / 2);
    return [ax === 0 ? s : 0, ax === 1 ? s : 0, ax === 2 ? s : 0, Math.cos(a / 2)];
  };
  F.tick = (camera, dt) => {
    if (!F.ready) return;
    if (W.mapped && !W.fine) {
      for (const k of kinds.values()) for (const m of k.mesh) m.visible = false;
      if (spots) spots.visible = false;
      if (glassy) for (const m of glassy) m.visible = false;
      return;
    }
    /* from the sky, a telephone would not see them */ frame += 1;
    camera.getWorldPosition(eye);
    camera.getWorldDirection(ahead);
    for (const k of kinds.values()) for (const m of k.mesh) m.count = 0;
    let near = 0;
    let n = 0;
    let held = 0;
    const zoom = 1 / Math.tan((camera.fov * PI) / 360);
    for (const p of all) {
      p.time += dt * p.rate;
      if (p.fade < 1) {
        p.was += dt * p.rate;
        p.fade = Math.min(1, p.fade + dt * p.fast);
        if (p.fade === 1) p.prev = null;
      }
      if (!p.shown) continue;
      const e = p.m.elements;
      const dx = e[12] - eye.x;
      const dy = e[13] + 1 - eye.y;
      const dz = e[14] - eye.z;
      const d = Math.hypot(dx, dy, dz);
      p.away = d;
      if (d / zoom > F.farthest && !p.first) continue;
      if (d > 3 && (dx * ahead.x + dy * ahead.y + dz * ahead.z) / d < 0.25 / zoom) continue;
      const q = d / zoom;
      const lod = p.first || (q < F.closest && near < F.nearMost) ? 0 : q < F.middle ? 1 : 2;
      if (!lod) near += 1;
      if (q < 16 && p.kind.sharpen && coming < 2) {
        coming += 1;
        p.kind.sharpen().finally(() => {
          coming -= 1;
        });
      }
      if (p.think) p.think(p, dt, d);
      if (p.dirty || !lod || (frame + p.row) % (lod === 1 ? 2 : 4) === 0) {
        if (!lod) alive(p, dt);
        pose(p);
        p.dirty = false;
      }
      if (p.first && p.kind.solo) p.kind.solo();
      const m = p.kind.mesh[p.first ? 3 : lod];
      if (m.count >= m.row.count) continue;
      const i = m.count;
      m.count += 1;
      m.instanceMatrix.array.set(e, i * 16);
      m.row.array[i] = p.row;
      m.tint.array[i * 3] = p.tint[0];
      m.tint.array[i * 3 + 1] = p.tint[1];
      m.tint.array[i * 3 + 2] = p.tint[2];
      if (p.holds && lod < 2 && glassy && held < glassy[0].instanceMatrix.count && (HOLD[p.clip.name] || p.fade < 1)) {
        const h = p.holds.at;
        hands.set(h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], h[8], h[9], h[10], h[11], 0, 0, 0, 1);
        inHand.multiplyMatrices(p.m, hands).multiply(HOLD[p.usual] || HOLD.text);
        glassy[0].setMatrixAt(held, inHand);
        held += 1;
      }
      if (spots && !p.limbs && q < 26 && n < spots.instanceMatrix.count) {
        const s = spot.elements;
        if (p.above) {
          spot.copy(p.m);
          for (let i2 = 0; i2 < 3; i2 += 1) s[12 + i2] += s[4 + i2] * 0.022;
        } else {
          spot.identity().copyPosition(p.m);
          s[13] += 0.05;
        }
        spots.setMatrixAt(n, spot);
        n += 1;
      }
    }
    for (const k of kinds.values())
      for (const m of k.mesh) {
        m.visible = m.count > 0;
        if (m.visible) {
          m.instanceMatrix.needsUpdate = true;
          m.row.needsUpdate = true;
          m.tint.needsUpdate = true;
        }
      }
    if (glassy)
      for (const m of glassy) {
        m.count = held;
        m.visible = held > 0;
        m.instanceMatrix.needsUpdate = held > 0;
      }
    if (spots) {
      spots.count = n;
      spots.visible = n > 0;
      spots.instanceMatrix.needsUpdate = true;
    }
    sheet.value.needsUpdate = true;
  };
  /** what only shows from near: eyes that close and look around, lips that speak, a smile, a head that turns */
  const round = ([x, y, z], a) => {
    const n = Math.sin(a / 2);
    return [x * n, y * n, z * n, Math.cos(a / 2)];
  };
  function alive(p, dt) {
    if (!p.add) p.add = new Map();
    const f = p.face || (p.face = { shut: 0, smile: 0, brow: 0, gaze: 0, tilt: 0 });
    const c = p.clip.name;
    const q = (k) => 1 - Math.exp(-dt * k);
    p.blink -= dt;
    if (p.blink < -0.17) p.blink = Math.random() < 0.15 ? 0.12 : 1.4 + Math.random() * 4.4;
    f.shut = p.blink < 0 ? Math.sin(clamp(-p.blink / 0.17) * PI) : 0;
    p.glance = (p.glance || 0) - dt;
    const sees = Math.abs(p.look) > 0.04;
    if (p.glance < 0) {
      p.glance = 0.4 + Math.random() * 2.4;
      p.gazeTo = sees ? (Math.random() - 0.5) * 0.12 : (Math.random() - 0.5) * 0.55;
      p.tiltTo = (Math.random() - 0.5) * (sees ? 0.05 : 0.16);
      if (Math.random() < 0.3) p.blink = Math.min(p.blink, 0.05);
    }
    f.gaze = lerp(f.gaze, p.gazeTo || 0, q(26));
    f.tilt = lerp(f.tilt, p.tiltTo || 0, q(26));
    const a = k2(p.kind);
    p.add.set(B.REye, mulQ(round(a[0], f.gaze), turnTo(0, 2, f.tilt)));
    p.add.set(B.LEye, mulQ(round(a[1], f.gaze), turnTo(0, 2, f.tilt)));
    const talks = /talk|call/.test(c) && !p.quiet;
    const say = talks ? Math.max(0, Math.sin(p.time * 11.3) * 0.5 + Math.sin(p.time * 17.9 + 1) * 0.35 + Math.sin(p.time * 3.1) * 0.3) : 0;
    const joy = /wave|cheer|clap/.test(c) ? 1 : sees ? 0.75 : talks ? 0.4 : /listen|nod/.test(c) ? 0.35 : p.mood;
    f.smile = lerp(f.smile, joy, q(2.6));
    f.brow = lerp(f.brow, talks ? Math.sin(p.time * 1.7) * 0.6 : sees ? 0.5 : 0, q(3));
    p.add.set(B.MJaw, turnTo(0, 2, say * 0.15 + (joy === 1 ? 0.05 : 0)));
    const h = p.look;
    const v = p.nod;
    if (Math.abs(h) > 0.004 || Math.abs(v) > 0.004 || p.turned) {
      p.turned = true;
      p.add.set(B.Neck, turnTo(0, 0, h * 0.4));
      p.add.set(B.Head, mulQ(turnTo(0, 0, h * 0.6), turnTo(0, 2, v)));
    }
  }
  const k2 = (k) => k.eye;
  const mulQ = (F.mulQ = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]);
  F.turnTo = (ax, a) => turnTo(0, ax, a);

  /** they arrive. fine: a computer with a graphics card; many: how many in the streets */
  F.start = async (scene, { fine = false, kindsMost = 8, rows = 64 } = {}) => {
    F.rows = rows;
    F.seats = rows;
    F.closest = fine ? 9 : 5.5;
    F.middle = fine ? 30 : 17;
    F.farthest = fine ? 190 : 95;
    F.nearMost = fine ? 14 : 6;
    bones = new Float32Array(WIDE * rows * 4);
    const t = new T.DataTexture(bones, WIDE, rows, T.RGBAFormat, 1015 /* FloatType */);
    t.needsUpdate = true;
    sheet = { value: t };
    F.sheet = bones;
    await Promise.all([learn('m'), learn('f')]);
    for (const [n, l] of Object.entries(FACES)) FACE[B[n]] = l;
    const l = WHO.slice(0, kindsMost);
    await meet(...l[0], scene, { fine, seats: F.seats });
    await meet(...l[1], scene, { fine, seats: F.seats });
    F.ready = true;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const r = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    r.addColorStop(0, 'rgba(0,0,0,.62)');
    r.addColorStop(0.45, 'rgba(0,0,0,.3)');
    r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    spots = new T.InstancedMesh(
      new T.PlaneGeometry(1.15, 1.15).rotateX(-PI / 2),
      new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false }),
      rows
    );
    spots.frustumCulled = false;
    spots.count = 0;
    spots.renderOrder = 2;
    scene.add(spots);
    phones(scene, 12);
    for (const x of l.slice(2))
      await meet(...x, scene, { fine, seats: F.seats }).catch(() => {
        /* one less */
      });
    const asked = new Map();
    F.need = (id) => {
      const w = WHO.find((x) => x[0] === id);
      if (!w || kinds.has(id)) return Promise.resolve();
      if (!asked.has(id))
        asked.set(
          id,
          meet(...w, scene, { fine, seats: F.seats }).catch(() => asked.delete(id))
        );
      return asked.get(id);
    };
    return kinds.size;
  };

  // ---------------- the streets: some walk, some talk together, some look at their telephone ----------------
  const place = (p, x, y, z, a, k = 1.08) => {
    const c = Math.cos(a) * k;
    const s = Math.sin(a) * k;
    const e = p.m.elements;
    e[0] = c;
    e[1] = 0;
    e[2] = -s;
    e[3] = 0;
    e[4] = 0;
    e[5] = k;
    e[6] = 0;
    e[7] = 0;
    e[8] = s;
    e[9] = 0;
    e[10] = c;
    e[11] = 0;
    e[12] = x;
    e[13] = y;
    e[14] = z;
    e[15] = 1;
  };
  F.place = place;
  const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const soft = (k, dt) => 1 - Math.exp(-dt * k);
  // ---------------- whoever rides a coin ----------------
  /** the left foot in front, the knees bent, the arms a little away, the eyes on the way. k: 0 at rest, 1 at full speed; to: to which side one turns */
  F.surf = (p, k, to, dt) => {
    const a = p.add || (p.add = new Map());
    const u = p.wave || (p.wave = { k: 0, to: 0, t: rnd() * 9 });
    const r = (ax, x) => turnTo(0, ax, x);
    u.k = lerp(u.k, k, soft(2.6, dt));
    u.to = lerp(u.to, to, soft(4, dt));
    u.t += dt;
    const q = u.k;
    const w = Math.sin(u.t * 2.3) * 0.022 + Math.sin(u.t * 1.27 + 2) * 0.018;
    const s = lerp(0.19, 0.3, q);
    const b = lerp(0.17, 0.6, q) + w;
    const e = b * 1.72;
    a.set(B.LThigh, mulQ(r(1, s), r(2, b)));
    a.set(B.RThigh, mulQ(r(1, -s), r(2, b * 0.94)));
    a.set(B.LCalf, r(2, -e));
    a.set(B.RCalf, r(2, -e * 0.96));
    a.set(B.LFoot, mulQ(r(2, e - b), r(0, -s)));
    a.set(B.RFoot, mulQ(r(2, (e - b) * 0.96), r(0, s)));
    a.set(B.Spine, mulQ(r(0, 0.24), r(2, 0.05 + q * 0.13)));
    a.set(B.Spine1, mulQ(r(0, 0.24), r(1, -u.to * 0.1)));
    a.set(B.Spine2, mulQ(r(0, 0.16), r(1, -u.to * 0.1)));
    const o = 0.24 + q * 0.42;
    a.set(B.LUpperArm, mulQ(r(1, -(o + u.to * 0.22 + w)), r(2, -0.16 - q * 0.2)));
    a.set(B.RUpperArm, mulQ(r(1, o + 0.1 - u.to * 0.22 - w), r(2, 0.1 + q * 0.1)));
    a.set(B.LForearm, r(2, -0.3 - q * 0.25 + w));
    a.set(B.RForearm, r(2, -0.42 - q * 0.2 - w));
    p.look = 0.46 + clamp(u.to * 0.35, -0.5, 0.5);
    p.nod = -0.02 - q * 0.1;
    p.turned = true;
  };
  /** they step aside for whoever rides at them, and come back */
  const aside = (p, x, z, dt, room) => {
    const R = F.rider;
    let px = 0;
    let pz = 0;
    if (R && R.on && !(R.high > 3)) {
      room += R.room || 0;
      const dx = x + p.dx - R.x;
      const dz = z + p.dz - R.z;
      const l = Math.hypot(dx, dz) || 1;
      if (l < room) {
        px = p.dx + (dx / l) * (room - l);
        pz = p.dz + (dz / l) * (room - l);
      }
    }
    const q = soft(px || pz ? 9 : 0.9, dt);
    p.dx = lerp(p.dx, px, q);
    p.dz = lerp(p.dz, pz, q);
  };
  /** those who are near turn their head towards whoever rides past, and some of them wave */
  const greet = (p, dt, d) => {
    const R = F.rider;
    let h = 0;
    let v = 0;
    if (R && R.on && d < 60) {
      const e = p.m.elements;
      const dx = R.x - e[12];
      const dz = R.z - e[14];
      const q = Math.hypot(dx, dz);
      if (q < 11) {
        const a = angle(Math.atan2(dx, dz) - p.a);
        if (Math.abs(a) < 1.9) {
          h = clamp(a, -1.15, 1.15);
          v = 0.05;
        }
        if (p.stands && !p.seated && q < 7 && !p.waved && Math.abs(a) < 1.3) {
          p.waved = 9;
          if (rnd() < 0.55) F.play(p, 'wave', 0.35);
        }
      }
    }
    p.look = lerp(p.look, h, soft(3.2, dt));
    p.nod = lerp(p.nod, v, soft(3, dt));
    if (p.waved) {
      p.waved = Math.max(0, p.waved - dt);
      if (p.clip.name === 'wave' && p.time >= p.clip.len * 0.96) F.play(p, p.usual, 0.5);
    }
    if (p.glad) {
      p.glad -= dt;
      if (p.glad <= 0) {
        p.glad = 0;
        F.play(p, p.usual, 0.6);
      }
    }
  };
  /** benches beside the roads: where one can sit -> [x, z, which way] */
  const benches = (scene, n) => {
    const M = new W.Mason();
    const l = [];
    const { circles } = W.roads;
    const trees = W.greenery ? Object.values(W.greenery).flat() : [];
    for (let i = 0; l.length < n && i < 160; i += 1) {
      const [cx, cz, r, w] = circles[i % 3 ? 1 : 0];
      const a = i * 2.39996 + 0.4;
      const out = i % 2 ? 1 : -1;
      const q = r + out * (w + 0.75);
      const x = cx + Math.cos(a) * q;
      const z = cz + Math.sin(a) * q;
      if (
        W.roadAt(x, z) < 0.55 ||
        W.padAt(x, z) < 2.4 ||
        W.height(x, z) < 0.6 ||
        W.shoreAt(x, z) < 6 ||
        (W.taken || []).some(([u, v]) => Math.hypot(u - x, v - z) < 7) ||
        l.some(([u, v]) => Math.hypot(u - x, v - z) < 15) ||
        W.posts.some(([u, , v]) => Math.hypot(u - x, v - z) < 1.9) ||
        trees.some(([u, , v]) => Math.hypot(u - x, v - z) < 1.7)
      )
        continue;
      const f = Math.atan2(-Math.cos(a) * out, -Math.sin(a) * out);
      l.push([x, z, f]);
      M.at(x, W.height(x, z), z, f, () => {
        for (const s of [-1, 1]) {
          M.put('dark', W.block(0.09, 0.46, 0.5, 0.02), { x: s * 0.82, y: 0.23, z: -0.02 });
          M.put('dark', W.block(0.08, 0.52, 0.07, 0.02), { x: s * 0.82, y: 0.72, z: -0.29, rx: -0.2 });
        }
        for (let k = 0; k < 4; k += 1)
          M.put('wood', W.block(2.05, 0.045, 0.108, 0.012), { y: 0.49, z: -0.19 + k * 0.125, tint: '#b98a5c' });
        for (let k = 0; k < 3; k += 1)
          M.put('wood', W.block(2.05, 0.108, 0.04, 0.012), { y: 0.64 + k * 0.135, z: -0.265 - k * 0.027, rx: -0.2, tint: '#b98a5c' });
      });
    }
    const g = new T.Group();
    M.done(g, W.mat);
    scene.add(g);
    return l;
  };
  F.streets = (many, scene) => {
    const { circles, lines } = W.roads;
    const ids = [...kinds.keys()];
    let at = 0;
    const next = () => ids[at++ % ids.length];
    const WALKS = ['walk', 'stroll', 'slow', 'cool', 'walk'];
    const tint = () => {
      const k = lerp(0.82, 1.12, rnd());
      const w = (rnd() - 0.5) * 0.1;
      return [k * (1 + w), k, k * (1 - w)];
    };
    const stand = (x, z, a, clip, o = {}) => {
      const tel = clip === 'text' || clip === 'call';
      const p = F.person(next(), clip, {
        stands: true,
        usual: clip,
        a,
        dx: 0,
        dz: 0,
        tint: tint(),
        ...(tel ? { holds: { hand: 'RHand', at: new Float32Array(12) } } : {}),
        ...o,
      });
      if (!p) return null;
      const y = W.groundAt(x, z) + (o.up || 0);
      place(p, x, y, z, a);
      p.think = (q, dt, d) => {
        if (!p.seated) {
          aside(q, x, z, dt, 1.75);
          if (q.off || Math.abs(q.dx) + Math.abs(q.dz) > 0.004) {
            q.off = Math.abs(q.dx) + Math.abs(q.dz) > 0.004;
            place(q, x + q.dx, y, z + q.dz, a);
          }
        }
        greet(q, dt, d);
      };
      return p;
    };
    const rest = scene ? benches(scene, Math.min(14, Math.ceil(many / 5))) : [];
    let sat = 0;
    for (const [i, [x, z, f]] of rest.entries()) {
      if (sat >= many * 0.14) break;
      for (const s of i % 3 === 1 ? [-0.5, 0.5] : [i % 2 ? 0.45 : -0.45]) {
        if (
          stand(x + Math.cos(f) * s + Math.sin(f) * 0.14, z - Math.sin(f) * s + Math.cos(f) * 0.14, f, 'sit', { seated: true, up: 0.005 })
        )
          sat += 1;
      }
    }
    const all2 = many;
    many -= sat;
    for (let i = 0; i < Math.round(many * 0.64); i += 1) {
      const line = i % 3 === 0;
      const w = line ? lines[Math.floor(rnd() * lines.length)] : circles[i % 5 === 0 ? 0 : i % 2 ? 1 : 0];
      const p = F.person(next(), WALKS[i % 5], { tint: tint() });
      if (!p) break;
      const k = 1.08;
      const v = p.clip.speed * (p.kind.rt[1] / p.kind.hip) * k * p.rate;
      const side = rnd() < 0.5 ? 1 : -1;
      let s = rnd() * 400;
      const off = (rnd() * 0.75 + 0.12) * w[line ? 4 : 3] * side;
      p.a = 0;
      p.h = null;
      p.dx = 0;
      p.dz = 0;
      let turned = rnd() < 0.5 ? 1 : -1;
      p.think = (q, dt, d) => {
        s += v * dt;
        let x;
        let z;
        let a;
        if (line) {
          const [x0, z0, x1, z1] = w;
          const len = Math.hypot(x1 - x0, z1 - z0);
          const u = s % (2 * len);
          const back = u > len;
          const f = (back ? 2 * len - u : u) / len;
          const ux = (x1 - x0) / len;
          const uz = (z1 - z0) / len;
          const o = off * (back ? -1 : 1);
          x = lerp(x0, x1, f) - uz * o;
          z = lerp(z0, z1, f) + ux * o;
          a = Math.atan2(ux, uz) + (back ? PI : 0);
        } else {
          const r = w[2] + off;
          const g = (s / r) * turned;
          x = w[0] + Math.cos(g) * r;
          z = w[1] + Math.sin(g) * r;
          a = Math.atan2(-Math.sin(g) * turned, Math.cos(g) * turned);
        }
        aside(q, x, z, dt, 2.1);
        x += q.dx;
        z += q.dz;
        q.a += angle(a - q.a) * soft(5, dt);
        if (q.h === null || (frame + q.row) % 5 === 0) q.h = W.groundAt(x, z);
        const y = q.m.elements[13];
        place(q, x, q.h === null ? y : lerp(y || q.h, q.h, y ? soft(12, dt) : 1), z, q.a);
        greet(q, dt, d);
      };
      p.a = 0;
      p.think(p, 0.001, 99);
      void turned;
      turned = turned > 0 ? 1 : -1;
    }
    // groups who talk, beside the road: one speaks, the others listen
    const TALK = [
      ['talk', 'listen'],
      ['talk2', 'listen', 'nod'],
      ['listen', 'talk', 'nod', 'listen'],
      ['talk2', 'listen'],
    ];
    let left = many - Math.round(many * 0.64);
    let g = 0;
    while (left > 1) {
      const c = circles[g % 2];
      const a = 0.7 + g * 2.399;
      const r = c[2] + c[3] * (g % 3 ? 0.7 : -0.62);
      const x = c[0] + Math.cos(a) * r;
      const z = c[1] + Math.sin(a) * r;
      g += 1;
      if (g > 60) break;
      if (W.height(x, z) < 0.6) continue;
      if (g % 3 === 2) {
        const b = rnd() * TAU;
        stand(x, z, b, g % 2 ? 'text' : 'call');
        left -= 1;
        continue;
      }
      const l = TALK[g % TALK.length].slice(0, left);
      const R = 0.52 + l.length * 0.12;
      const t0 = rnd() * TAU;
      l.forEach((clip, i) => {
        const b = t0 + (i / l.length) * TAU;
        stand(x + Math.sin(b) * R, z + Math.cos(b) * R, b + PI + (rnd() - 0.5) * 0.3, clip);
      });
      left -= l.length;
    }
    if (left === 1) {
      const c = circles[0];
      stand(c[0] + c[2], c[1], 1, 'look');
    }
    void all2;
    return all.length;
  };
  /** something good has just happened in the town */
  F.cheer = (sec = 5) => {
    for (const p of all)
      if (p.stands && !p.seated && !p.holds && (p.away || 99) < 90) {
        p.glad = sec * lerp(0.7, 1.2, rnd());
        F.play(p, rnd() < 0.5 ? 'cheer' : 'clap', 0.4);
      }
  };
  F.kinds = kinds;
})();
