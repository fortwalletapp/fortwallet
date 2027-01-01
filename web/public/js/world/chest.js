// The chests of Fort City. One shape (/chest, made by tools/world/chest), dressed in four ways: polished walnut, sapphire enamel, amethyst enamel, solid gold. Inside, coins and diamonds: each ray that enters a
// stone is followed from face to face until it leaves, as light does. Used by the town (hunt.js: a chest among the trees) and by its opening, close to the eye (open.js). Needs only lib.js.
(() => {
  'use strict';
  const T = window.FW3;
  const C = (window.FWChest = {});
  const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
  const VER = '1';
  const read = async (name) => {
    const r = await fetch(`/chest/${name}?${VER}`);
    if (!r.ok) throw new Error(name);
    const b = await r.arrayBuffer();
    const n = new DataView(b).getUint32(0, true);
    const h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n)));
    return { ...h, get: (k, K) => new K(b, 4 + n + h.at[k][0], h.at[k][1]) };
  };
  const image = (u) =>
    new Promise((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => no(new Error(u));
      i.src = u;
    });
  const picture = async (u) => {
    const t = new T.Texture(await image(`${u}?${VER}`));
    t.colorSpace = T.NoColorSpace;
    t.flipY = false;
    t.generateMipmaps = true;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  /** what shines around: one picture of the lamps of a studio, each value written as a power of two (tools/world/chest/light.py) */
  const lamps = async () => {
    const i = await image(`/chest/light.webp?${VER}`);
    const c = document.createElement('canvas');
    c.width = i.width;
    c.height = i.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(i, 0, 0);
    const s = g.getImageData(0, 0, c.width, c.height).data;
    const w = c.width;
    const h = c.height;
    const pow = new Float32Array(256);
    for (let k = 0; k < 256; k += 1) pow[k] = k < 2 ? 0 : 2 ** ((k / 255) * 16 - 8);
    const d = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < w; x += 1) {
        const a = (y * w + x) * 4;
        const b = ((h - 1 - y) * w + x) * 4;
        d[b] = pow[s[a]];
        d[b + 1] = pow[s[a + 1]];
        d[b + 2] = pow[s[a + 2]];
        d[b + 3] = 1;
      }
    const half = new Uint16Array(d.length);
    for (let k = 0; k < d.length; k += 1) half[k] = C.half(d[k]);
    const t = new T.DataTexture(half, w, h, T.RGBAFormat, T.HalfFloatType);
    t.mapping = 303;
    /* equirectangular */ t.wrapS = T.RepeatWrapping;
    t.minFilter = T.LinearFilter;
    t.magFilter = T.LinearFilter;
    t.colorSpace = T.LinearSRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const F32 = new Float32Array(1);
  const I32 = new Int32Array(F32.buffer);
  C.half = (v) => {
    F32[0] = Math.min(65504, v);
    const x = I32[0];
    const e = ((x >> 23) & 255) - 112;
    if (e <= 0) return e < -9 ? 0 : ((x & 0x7fffff) | 0x800000) >> (14 - e);
    return (e << 10) | ((x & 0x7fffff) >> 13);
  };

  // ---------------- how each one is dressed ----------------
  // gold: the ornaments. panel: what is between them (metal: 1 when the light comes back from under the enamel). cut: the pattern that is engraved there. stone: the colour of the stones that are set on it
  C.DRESS = {
    common: {
      gold: [1.0, 0.7, 0.36],
      panel: [0.115, 0.042, 0.016],
      metal: 0,
      rough: 0.34,
      cut: 0,
      coat: 1,
      lining: [0.2, 0.016, 0.022],
      stone: [1.0, 0.72, 0.22],
      glow: '#FFC46B',
    },
    rare: {
      gold: [1.0, 0.72, 0.36],
      panel: [0.012, 0.075, 0.36],
      metal: 1,
      rough: 0.3,
      cut: 1,
      coat: 1,
      lining: [0.012, 0.03, 0.13],
      stone: [0.12, 0.34, 1.0],
      glow: '#7DB4FF',
    },
    epic: {
      gold: [1.0, 0.72, 0.36],
      panel: [0.2, 0.018, 0.34],
      metal: 1,
      rough: 0.3,
      cut: 2,
      coat: 1,
      lining: [0.085, 0.01, 0.12],
      stone: [0.62, 0.16, 1.0],
      glow: '#D08BFF',
    },
    legend: {
      gold: [1.0, 0.74, 0.34],
      panel: [1.0, 0.62, 0.21],
      metal: 1,
      rough: 0.27,
      cut: 3,
      coat: 0,
      lining: [0.24, 0.012, 0.02],
      stone: null,
      glow: '#FFE29A',
    },
  };
  const HEAD =
    'attribute vec4 aN; attribute vec2 aU; varying vec2 vPic; varying float vKind; varying vec3 vAt; varying vec3 vUp; varying float vNode;\n';
  /** gold, enamel or wood, on one material: what a point is made of comes with the shape (0 ornament, 1 panel, 2 inside) */
  C.shell = (kit, dress) => {
    const d = C.DRESS[dress];
    const m = new T.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 1,
      roughness: 1,
      normalMap: kit.relief,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      envMap: kit.around,
    });
    const u = (m.userData.u = {
      uLook: { value: kit.look },
      uCut: { value: kit.cut[d.cut] || kit.look },
      uGold: { value: V(...d.gold) },
      uPanel: { value: V(...d.panel) },
      uLining: { value: V(...d.lining) },
      uWhat: { value: new T.Vector4(d.metal, d.rough, d.cut, d.coat) },
      uFire: { value: 0 },
      uFireAt: { value: V(0, 0.42, 0) },
      uFireCol: { value: new T.Color(d.glow).convertSRGBToLinear ? new T.Color(d.glow) : new T.Color(d.glow) },
    });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader =
        HEAD +
        s.vertexShader
          .replace(
            '#include <uv_vertex>',
            '#include <uv_vertex>\n vPic = aU; vNode = floor(aN.w / 4.); vKind = aN.w - vNode * 4.; vAt = position; vUp = aN.xyz;\n#ifdef USE_NORMALMAP\n vNormalMapUv = aU;\n#endif'
          )
          .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(aN.xyz);');
      s.fragmentShader =
        `uniform sampler2D uLook; uniform vec3 uGold, uPanel, uLining, uFireAt, uFireCol; uniform vec4 uWhat; uniform float uFire; varying vec2 vPic; varying float vKind; varying vec3 vAt; varying vec3 vUp;
        uniform sampler2D uCut; uniform mat3 normalMatrix; varying float vNode;
        /* the padded velvet: how it leans, how high it is, and whether a gold stud is there */ vec4 quilt(vec2 p) { vec2 q = vec2(p.x + p.y, p.x - p.y) * 9.4; vec2 c = cos(q * 3.14159265); vec2 s = sin(q * 3.14159265); float h = pow(abs(s.x * s.y) + .0025, .42); float k = .42 * pow(abs(s.x * s.y) + .0025, -.58) * sign(s.x * s.y); vec2 g = k * vec2(c.x * s.y, s.x * c.y); g = clamp(vec2(g.x + g.y, g.x - g.y), -1.6, 1.6); vec2 i = q - floor(q + .5); float r = length(i); float stud = smoothstep(.105, .085, r); return vec4(mix(g * .62, vec2(i.x + i.y, i.x - i.y) * 5.5, stud), h, stud); }
        vec2 lay(vec3 at, vec3 up) { vec3 k = abs(up); return k.y > k.x && k.y > k.z ? at.xz : k.z > k.x ? at.xy : at.zy; }\n` +
        s.fragmentShader
          .replace(
            '#include <map_fragment>',
            `vec3 look = texture2D(uLook, vPic).rgb; vec4 rel = texture2D(normalMap, vPic); float ornament = step(vKind, .5); float inside = step(1.5, vKind); float panel = 1. - ornament - inside; float deep = smoothstep(.15, .95, rel.b);
          vec3 gold = uGold * (.90 + .22 * (look.g - .5)); gold = mix(gold * vec3(.40, .22, .10), gold, deep); float grain = look.g - .5; vec3 pan = uPanel * (uWhat.x > .5 ? 1. + .10 * grain : 1. + 2.3 * grain); pan *= mix(.45, 1., deep); vec4 pad = inside > .5 ? quilt(lay(vAt, vUp)) : vec4(0.); vec3 lin = mix(uLining * (.16 + .95 * pad.z), uGold * .9, pad.w);
          diffuseColor.rgb = gold * ornament + pan * panel + lin * inside;`
          )
          .replace(
            '#include <roughnessmap_fragment>',
            'float roughnessFactor = ornament * (mix(.13, .30, look.r) + (1. - deep) * .30) + panel * (uWhat.y + .12 * (look.r - .5)) + inside * mix(.78, .22, pad.w);'
          )
          .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = ornament + panel * uWhat.x + inside * pad.w;')
          .replace(
            '#include <normal_fragment_maps>',
            `vec3 mapN = vec3(rel.xy * 2. - 1., 0.); mapN.xy *= ornament * 1.0 + panel * .8; mapN.z = sqrt(max(.04, 1. - dot(mapN.xy, mapN.xy))); normal = normalize(tbn * mapN);
          if (inside > .5) { vec3 k = abs(vUp); vec3 a1 = k.y > k.x && k.y > k.z ? vec3(1., 0., 0.) : k.z > k.x ? vec3(1., 0., 0.) : vec3(0., 0., 1.); vec3 a2 = k.y > k.x && k.y > k.z ? vec3(0., 0., 1.) : vec3(0., 1., 0.); normal = normalize(normal - normalize(normalMatrix * a1) * pad.x - normalize(normalMatrix * a2) * pad.y); }
          float high = .5; if (panel > .5 && uWhat.z > .5) { /* what is engraved there, seen from the front, from the side or from above */ vec3 k = abs(vUp); vec2 q; vec3 e1; vec3 e2; if (k.z > k.x && k.z > k.y) { q = vAt.xy - vec2(0., vNode > .5 ? 0. : .2); e1 = vec3(sign(vUp.z), 0., 0.); q.x *= e1.x; e2 = vec3(0., 1., 0.); } else if (k.x > k.y) { q = vAt.zy - vec2(vNode > .5 ? .257 : 0., vNode > .5 ? 0. : .2); e1 = vec3(0., 0., -sign(vUp.x)); q.x *= e1.z; e2 = vec3(0., 1., 0.); } else { q = vec2(vAt.x, .257 - vAt.z) * .9; e1 = vec3(1., 0., 0.); e2 = vec3(0., 0., -1.); } vec3 cut = texture2D(uCut, vec2(.5 + q.x / .96, .5 - q.y / .48)).rgb; vec2 g = (cut.xy * 2. - 1.); high = cut.z; normal = normalize(normal - normalize(normalMatrix * e1) * g.x - normalize(normalMatrix * e2) * g.y); }`
          )
          .replace('#include <clearcoat_normal_fragment_begin>', 'vec3 clearcoatNormal = nonPerturbedNormal;')
          .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n material.clearcoat = uWhat.w * panel;')
          .replace(
            '#include <aomap_fragment>',
            'float ambientOcclusion = mix(.35, 1., rel.b); reflectedLight.indirectDiffuse *= ambientOcclusion; reflectedLight.indirectSpecular *= mix(ambientOcclusion, 1., .35); clearcoatSpecularIndirect *= ambientOcclusion;'
          )
          .replace(
            '#include <emissivemap_fragment>',
            'if (inside > .5 && pad.w < .5) totalEmissiveRadiance += uLining * .55 * pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 2.4); /* the light that comes out of the open chest falls on what is near */ { vec3 to = uFireAt - vAt; float r = length(to); float face = inside > .5 ? 1. : max(0., dot(normalize(vUp), to / r)); totalEmissiveRadiance += uFireCol * diffuseColor.rgb * uFire * face * (.10 / (.02 + r * r)); }'
          );
    };
    m.customProgramCacheKey = () => 'chest';
    return m;
  };

  // ---------------- a diamond ----------------
  /** a round stone with its 57 faces: where each plane is, and the surface to draw. Its girdle has a radius of 1 */
  C.stone = () => {
    const N = 8;
    const TAU = Math.PI * 2;
    const crown = 0.325;
    const table = 0.56;
    const depth = 0.86;
    const girdle = 0.035;
    const P = [];
    const face = (nx, ny, nz, d) => {
      const l = Math.hypot(nx, ny, nz);
      P.push([nx / l, ny / l, nz / l, d / l]);
    };
    const plane = (a, b, c) => {
      const u = b.clone().sub(a);
      const v = c.clone().sub(a);
      const n = u.cross(v).normalize();
      if (n.dot(a) < 0) n.negate();
      P.push([n.x, n.y, n.z, n.dot(a)]);
    };
    const at = (r, y, k) => V(Math.cos((k / N) * TAU) * r, y, Math.sin((k / N) * TAU) * r);
    face(0, 1, 0, crown + girdle);
    for (let i = 0; i < N; i += 1) {
      const t0 = at(table, crown + girdle, i);
      const g = at(1, girdle, i + 0);
      const mid = at(0.8, girdle + crown * 0.47, i + 0.5);
      plane(at(table, crown + girdle, i), at(table, crown + girdle, i + 1), mid);
      /* star */ const k1 = at(0.8, girdle + crown * 0.47, i - 0.5);
      plane(t0, k1, g);
      /* kite */ plane(mid, g, at(1, girdle, i + 0.5));
      plane(mid, at(1, girdle, i + 0.5), at(1, girdle, i + 1));
    }
    for (let i = 0; i < N; i += 1) {
      const cu = V(0, -depth, 0);
      const low = at(0.24, -depth * 0.775, i + 0.5);
      plane(cu, at(0.24, -depth * 0.775, i - 0.5), at(1, -girdle, i));
      /* main */ plane(low, at(1, -girdle, i), at(1, -girdle, i + 0.5));
      plane(low, at(1, -girdle, i + 0.5), at(1, -girdle, i + 1));
    }
    return P;
  };
  /** the surface between the planes: for each plane, the corners where three of them meet */
  C.hull = (P) => {
    const E = 1e-5;
    const pts = [];
    const pos = [];
    const nor = [];
    const inside = (p) => P.every((q) => p.x * q[0] + p.y * q[1] + p.z * q[2] <= q[3] + E);
    const n = P.map((q) => V(q[0], q[1], q[2]));
    for (let i = 0; i < P.length; i += 1) {
      const c = [];
      for (let j = 0; j < P.length; j += 1)
        if (j !== i)
          for (let k = j + 1; k < P.length; k += 1)
            if (k !== i) {
              const x = n[j].clone().cross(n[k]);
              const det = n[i].dot(x);
              if (Math.abs(det) < 1e-7) continue;
              const p = x
                .multiplyScalar(P[i][3])
                .add(n[k].clone().cross(n[i]).multiplyScalar(P[j][3]))
                .add(n[i].clone().cross(n[j]).multiplyScalar(P[k][3]))
                .divideScalar(det);
              if (inside(p) && !c.some((q) => q.distanceTo(p) < 1e-4)) c.push(p);
            }
      if (c.length < 3) continue;
      const m = c.reduce((a, b) => a.add(b), V()).divideScalar(c.length);
      const u = c[0].clone().sub(m).normalize();
      const v = n[i].clone().cross(u);
      c.sort(
        (a, b) =>
          Math.atan2(a.clone().sub(m).dot(v), a.clone().sub(m).dot(u)) - Math.atan2(b.clone().sub(m).dot(v), b.clone().sub(m).dot(u))
      );
      for (let k = 1; k + 1 < c.length; k += 1)
        for (const q of [c[0], c[k], c[k + 1]]) {
          pos.push(q.x, q.y, q.z);
          nor.push(n[i].x, n[i].y, n[i].z);
        }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
    void pts;
    return g;
  };
  /** the light goes in, turns from face to face, and comes out in three colours that do not take quite the same way */
  C.gem = (kit, { bounces = 4 } = {}) => {
    const P = kit.planes;
    return new T.ShaderMaterial({
      defines: { FACES: P.length, TURNS: bounces },
      uniforms: {
        uPlane: { value: P.map((p) => new T.Vector4(...p)) },
        uAround: { value: kit.lamps },
        uShine: { value: 1 },
        uFire: { value: 0 },
        uFireCol: { value: new T.Color('#FFE2A0') },
        uTurn: { value: 0 },
      },
      vertexShader: `attribute vec4 aTint; varying vec3 vP; varying vec3 vE; varying vec3 vN; varying vec4 vTint; varying mat3 vM;
      void main() { mat4 m = modelMatrix;
      #ifdef USE_INSTANCING
        m = m * instanceMatrix;
      #endif
        vec4 w = m * vec4(position, 1.); mat3 r = mat3(m); float s = length(r[0]); mat3 back = transpose(r) / (s * s); vP = position; vE = back * (cameraPosition - m[3].xyz); vN = normal; vM = r / s; vTint = aTint; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `precision highp float; uniform vec4 uPlane[FACES]; uniform sampler2D uAround; uniform float uShine, uFire, uTurn; uniform vec3 uFireCol; varying vec3 vP; varying vec3 vE; varying vec3 vN; varying vec4 vTint; varying mat3 vM;
      float most = 60.; vec3 around(vec3 d) { d = vM * d; vec2 u = vec2(atan(d.x, d.z) * .15915494 + uTurn, asin(clamp(d.y, -1., 1.)) * .31830989 + .5); vec3 c = textureLod(uAround, u, 0.).rgb; return min(c, vec3(most)) + uFireCol * uFire * max(0., -d.y) * .8; }
      float meet(vec3 o, vec3 d, out vec3 n) { float t = 1e3; n = vec3(0., 1., 0.); for (int i = 0; i < FACES; i++) { vec4 p = uPlane[i]; float k = dot(p.xyz, d); if (k > 1e-4) { float x = (p.w - dot(p.xyz, o)) / k; if (x < t) { t = x; n = p.xyz; } } } return max(t, 0.); }
      void main() { most = mix(60., 3.2, smoothstep(.02, .16, length(fwidth(vP)))); /* a stone that is small on the screen does not flicker */ vec3 n = normalize(vN); vec3 d = normalize(vP - vE); float c = clamp(-dot(d, n), 0., 1.); float f0 = .172; float fr = f0 + (1. - f0) * pow(1. - c, 5.); vec3 col = around(reflect(d, n)) * fr; vec3 q = refract(d, n, 1. / 2.417); vec3 o = vP; float way = 0.; vec3 keep = vec3(1.); vec3 sum = vec3(0.);
        for (int i = 0; i < TURNS; i++) { vec3 m; float t = meet(o, q, m); o += q * t; way += t; float ci = dot(q, m); float k = 1. - 2.417 * 2.417 * (1. - ci * ci); if (k > 0.) { float a = sqrt(k); float rs = (2.417 * ci - a) / (2.417 * ci + a); float rp = (2.417 * a - ci) / (2.417 * a + ci); float r = clamp(.5 * (rs * rs + rp * rp), 0., 1.); vec3 e; vec3 er = refract(q, -m, 2.402); vec3 eg = refract(q, -m, 2.417); vec3 eb = refract(q, -m, 2.448); e.r = around(dot(er, er) > 0. ? er : eg).r; e.g = around(eg).g; e.b = around(dot(eb, eb) > 0. ? eb : eg).b; sum += e * (1. - r) * keep; keep *= r; if (max(keep.r, keep.g) < .01) break; } q = reflect(q, m); }
        sum += around(q) * keep * .35; vec3 body = exp(-(1. - vTint.rgb) * way * 1.35 * vTint.a); col += sum * body * (1. - fr); col *= uShine; gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    });
  };

  // ---------------- a coin of the town ----------------
  C.coin = (n = 40) => {
    const p = [];
    const prof = [
      [0, 0.075],
      [0.8, 0.075],
      [0.83, 0.1],
      [0.95, 0.1],
      [1, 0.06],
      [1, -0.06],
      [0.95, -0.1],
      [0.83, -0.1],
      [0.8, -0.075],
      [0, -0.075],
    ];
    for (const [r, y] of prof) p.push(new T.Vector2(r, y));
    const g = new T.LatheGeometry(p, n);
    return g;
  };
  /** its two faces carry the crest of Fort Wallet, pressed into the metal (tools/world/chest/coin.py) */
  C.money = (kit) => {
    const m = new T.MeshStandardMaterial({ color: new T.Color(1.0, 0.7, 0.31), metalness: 1, roughness: 0.2, envMap: kit.around });
    const u = (m.userData.u = { uFace: { value: kit.face }, uFire: { value: 0 } });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = `varying vec3 vAt; varying vec3 vUp;\n${s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vAt = position; vUp = normal;')}`;
      s.fragmentShader = `uniform sampler2D uFace; uniform float uFire; uniform mat3 normalMatrix; varying vec3 vAt; varying vec3 vUp;\n${s.fragmentShader.replace('#include <map_fragment>', 'float side = vUp.y < 0. ? -1. : 1.; float flat0 = step(.7, abs(vUp.y)); vec3 face = texture2D(uFace, vec2(.5 + vAt.x * side * .5, .5 + vAt.z * .5)).rgb; vec2 lean = (face.xy * 2. - 1.) * flat0; float worn = mix(1., face.b, flat0); diffuseColor.rgb *= mix(vec3(.62, .50, .40), vec3(1.), smoothstep(.0, .35, worn));').replace('#include <normal_fragment_maps>', 'normal = normalize(normal - normalize(normalMatrix * vec3(side, 0., 0.)) * lean.x * 1.25 + normalize(normalMatrix * vec3(0., 0., 1.)) * lean.y * 1.25);').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.30, .15, smoothstep(.05, .6, worn));').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .72, .36) * uFire;')}`;
    };
    m.customProgramCacheKey = () => 'coin';
    return m;
  };

  // ---------------- all of it ----------------
  const kits =
    new WeakMap(); /** everything that has to be fetched, once for each size and for each picture: the light around belongs to the one who draws */
  C.kit = (renderer, fine) => {
    const all = kits.get(renderer) || {};
    kits.set(renderer, all);
    const n = fine ? 1 : 0;
    all[n] =
      all[n] ||
      (async () => {
        const s = fine ? '' : '-s';
        const [shape, relief, look, lit, face] = await Promise.all([
          read(`chest${s}.bin`),
          picture(`/chest/relief${s}.webp`),
          picture(`/chest/look${s}.webp`),
          lamps(),
          picture('/chest/coin.webp'),
        ]);
        const pm = new T.PMREMGenerator(renderer);
        const around = pm.fromEquirectangular(lit).texture;
        pm.dispose();
        const planes = C.stone();
        return { shape, relief, look, cut: {}, lamps: lit, around, face, planes, gem: C.hull(planes), fine };
      })().catch((e) => {
        delete all[n];
        throw e;
      });
    return all[n];
  };
  /** a chest: its body, its lid that turns, its lock and its handles */
  /** the engraving of one of them, when it is needed */ C.dress = async (kit, dress) => {
    const k = C.DRESS[dress].cut;
    if (k && !kit.cut[k]) kit.cut[k] = await picture(`/chest/cut-${k}.webp`);
    return kit;
  };
  C.make = (kit, dress) => {
    const { shape: d } = kit;
    const P = d.get('p', Int16Array);
    const n = P.length / 4;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1)
      for (let k = 0; k < 3; k += 1) pos[i * 3 + k] = d.lo[k] + ((P[i * 4 + k] + 32768) / 65535) * (d.hi[k] - d.lo[k]);
    const at = {
      position: new T.BufferAttribute(pos, 3),
      aN: new T.BufferAttribute(kindly(d.get('n', Int8Array), P), 4),
      aU: new T.BufferAttribute(d.get('u', Uint16Array), 2, true),
    };
    const I = d.get('i', Uint16Array);
    const by = [[], [], [], [], []];
    for (let i = 0; i < I.length; i += 3) by[P[I[i] * 4 + 3]].push(I[i], I[i + 1], I[i + 2]);
    const mat = C.shell(kit, dress);
    const o = new T.Group();
    const part = by.map((l, k) => {
      const g = new T.BufferGeometry();
      for (const [a, b] of Object.entries(at)) g.setAttribute(a, b);
      g.setIndex(new T.BufferAttribute(new Uint16Array(l), 1));
      const m = new T.Mesh(g, mat);
      m.position.set(...d.pivots[k]);
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      o.add(m);
      return m;
    });
    return { o, mat, dress, body: part[0], lid: part[1], left: part[2], right: part[3], lock: part[4] };
  };
  /** the direction comes in 127ths, the kind as it is */ function kindly(a, p) {
    const f = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 4) {
      f[i] = a[i] / 127;
      f[i + 1] = a[i + 1] / 127;
      f[i + 2] = a[i + 2] / 127;
      f[i + 3] = a[i + 3] + 4 * p[i + 3];
    }
    return f;
  }
})();
