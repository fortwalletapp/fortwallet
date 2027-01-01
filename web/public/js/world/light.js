'use strict';
// The 3D world: its light. One sun (at night, the moon), the light of the whole sky and of the ground that sends it back, the shadows, the lamps, and how much of the sky each place sees.
// Everything reads the same ones (W.LIT): a wall, a leaf, somebody in the street. That is what makes a picture true, and it costs far less than a light for each material:
//   - the shadows of what never moves are drawn once, for the whole town, and drawn again only when the sun has moved; a second picture, sharp, follows what one looks at; a third one, small and
//     sharper still, belongs to what one rides: it is drawn again at each picture of the screen, or a fast car would run away from its own shadow;
//   - what each place sees of the sky is worked out once, from above, when the town stands.
(function () {
  const W = window.FWWorld;
  const { T, lerp, clamp, smooth, V } = W;
  const PI = Math.PI;
  const SIZE = 680;
  const RANGE = 6; /* the brightest sky that the picture of the sky can hold */
  const v3 = () => ({ value: new T.Vector3() });
  const L = (W.light = {
    uSunD: v3(),
    uSunC: v3(),
    uSH: { value: Array.from({ length: 9 }, () => new T.Vector3()) },
    tEnv: { value: null },
    uEnv: { value: new T.Vector4(1, 5, 0, 0.0007) } /* how strong, how many steps to the dullest reflection, the lamps, the haze */,
    uFogC: v3(),
    uTorchP: v3(),
    uTorchC: v3(),
    tFar: { value: null },
    tNear: { value: null },
    mFar: { value: new T.Matrix4() },
    mNear: { value: new T.Matrix4() },
    tOwn: { value: null },
    mOwn: { value: new T.Matrix4().makeScale(0, 0, 0).setPosition(9, 9, 9) },
    uOwn: { value: new T.Vector4(1 / 512, 0.02, 0, 0) } /* the picture of what one rides: one point of it, how far one steps out */,
    uShade: { value: new T.Vector4(1 / 2048, 1 / 1024, 0, 0) } /* one point of each, how far one steps out of the wall */,
    tLamp: { value: null },
    tVis: { value: null },
    tLand: { value: null },
    tNoise: { value: null },
    uTime: { value: 0 },
  });

  // ---------------- what every shader reads ----------------
  /** taps: how soft the edge of a shadow is, 1, 4 or 9 looks at the picture */
  W.lit = (taps = 4) => `
  uniform vec3 uSunD, uSunC, uFogC, uTorchP, uTorchC; uniform vec3 uSH[9]; uniform samplerCube tEnv; uniform vec4 uEnv, uShade; uniform highp sampler2DShadow tFar, tNear, tOwn; uniform mat4 mFar, mNear, mOwn; uniform vec4 uOwn; uniform sampler2D tLamp, tVis;
  float pcf(highp sampler2DShadow t, vec3 p, float px) {
    ${
      taps === 1
        ? 'return texture(t, p);'
        : `vec2 u = p.xy / px; vec2 b = floor(u + .5); vec2 s = u + .5 - b; b = (b - .5) * px;
    ${
      taps < 9
        ? `vec2 w0 = 3. - 2. * s; vec2 w1 = 1. + 2. * s; vec2 a = ((2. - s) / w0 - 1.) * px; vec2 c = (s / w1 + 1.) * px;
    return (w0.x * w0.y * texture(t, vec3(b + a, p.z)) + w1.x * w0.y * texture(t, vec3(b + vec2(c.x, a.y), p.z)) + w0.x * w1.y * texture(t, vec3(b + vec2(a.x, c.y), p.z)) + w1.x * w1.y * texture(t, vec3(b + c, p.z))) / 16.;`
        : `vec2 w0 = 4. - 3. * s; vec2 w2 = 1. + 3. * s; vec2 a = ((3. - 2. * s) / w0 - 2.) * px; vec2 c = (3. + s) / 7. * px; vec2 e = (s / w2 + 2.) * px;
    return (w0.x * w0.y * texture(t, vec3(b + a, p.z)) + 7. * w0.y * texture(t, vec3(b + vec2(c.x, a.y), p.z)) + w2.x * w0.y * texture(t, vec3(b + vec2(e.x, a.y), p.z)) + w0.x * 7. * texture(t, vec3(b + vec2(a.x, c.y), p.z)) + 49. * texture(t, vec3(b + c, p.z)) + w2.x * 7. * texture(t, vec3(b + vec2(e.x, c.y), p.z)) + w0.x * w2.y * texture(t, vec3(b + vec2(a.x, e.y), p.z)) + 7. * w2.y * texture(t, vec3(b + vec2(c.x, e.y), p.z)) + w2.x * w2.y * texture(t, vec3(b + e, p.z))) / 144.;`
    }`
    }
  }
  /* how much of the sun comes here: the sharp picture where there is one, the one of the whole town elsewhere */
  float townSun(vec3 at, vec3 g) { vec3 q = (mNear * vec4(at + g * uShade.w, 1.)).xyz; vec3 e = abs(q - .5); float m = max(e.x, max(e.y, e.z)); if (m < .44) return pcf(tNear, q, uShade.y); vec3 f = (mFar * vec4(at + g * uShade.z, 1.)).xyz; vec3 h = abs(f - .5); float a = max(h.x, max(h.y, h.z)) < .5 ? pcf(tFar, f, uShade.x) : 1.; return m < .49 ? mix(pcf(tNear, q, uShade.y), a, (m - .44) * 20.) : a; }
  /* then what one rides, in its own picture */
  float sunAt(vec3 at, vec3 g) { float s = townSun(at, g); vec3 o = (mOwn * vec4(at + g * uOwn.y, 1.)).xyz; vec3 i = abs(o - .5); if (s > 0. && max(i.x, max(i.y, i.z)) < .495) s = min(s, pcf(tOwn, o, uOwn.x)); return s; }
  vec3 airAt(vec3 n) { return max(uSH[0] + uSH[1] * n.y + uSH[2] * n.z + uSH[3] * n.x + uSH[4] * (n.x * n.y) + uSH[5] * (n.y * n.z) + uSH[6] * (3. * n.z * n.z - 1.) + uSH[7] * (n.x * n.z) + uSH[8] * (n.x * n.x - n.y * n.y), 0.); }
  vec3 skyAt(vec3 r, float rough) { vec3 e = textureLod(tEnv, r, rough * uEnv.y).rgb; return e * e * ${RANGE.toFixed(1)}; }
  /* how much of the sky one sees from there: at the foot of a wall, in a narrow street, under a tree, less */
  float seenAt(vec3 at, vec3 g, float rise) { vec4 v = texture(tVis, (at.xz + g.xz * 1.5) / ${SIZE.toFixed(1)} + .5); float s = rise < 4. ? mix(v.x, v.y, clamp((rise - .3) / 3.7, 0., 1.)) : mix(v.y, v.z, clamp((rise - 4.) / 8., 0., 1.)); s = rise > 14. ? mix(s, 1., clamp((rise - 14.) / 12., 0., 1.)) : s; return mix(s, max(s, v.w), smoothstep(.3, .75, g.y)); }
  float p5(float x) { float a = x * x; return a * a * x; }
  /* base: its colour; n: where it looks, with its relief; g: where the wall itself looks; v: towards the eye; cav: how deep in a crack; seen: of the sky */
  vec3 lookAt(vec3 base, vec3 n, vec3 g, vec3 v, float rough, float metal, float cav, float seen, vec3 at, float rise) {
    vec3 f0 = mix(vec3(.04), base, metal); vec3 dif = base * (1. - metal); float nv = clamp(dot(n, v), .02, 1.); float a = max(rough * rough, .003); float nl = dot(n, uSunD); vec3 c = vec3(0.);
    if (nl > 0.) { float s = sunAt(at, g) * smoothstep(-.06, .12, dot(g, uSunD)); if (s > 0.) { vec3 h = normalize(uSunD + v); float nh = clamp(dot(n, h), 0., 1.); float a2 = a * a; float d = nh * nh * (a2 - 1.) + 1.; float k = a2 / (d * d) * .5 / (mix(2. * nl * nv, nl + nv, a) + 1e-3); c += uSunC * (nl * s * .31831) * (dif + min(k, 60.) * (f0 + (1. - f0) * p5(1. - clamp(dot(v, h), 0., 1.)))); } }
    float open = seen * cav; c += dif * airAt(n) * uEnv.x * open;
    vec4 r = rough * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04); float q = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y; vec2 ab = vec2(-1.04, 1.04) * q + r.zw;
    c += (f0 * ab.x + ab.y * (1. - .5 * rough)) * skyAt(reflect(-v, n), rough) * uEnv.x * clamp(open * open + .35 * (1. - rough) * open, 0., 1.);
    if (uEnv.z > .01) { vec3 l = texture(tLamp, (at.xz + g.xz * 1.8) / ${SIZE.toFixed(1)} + .5).rgb; c += dif * l * uEnv.z * exp(-max(rise - 2.6, 0.) * .3) * (.45 + .55 * cav); }
    if (uTorchC.r > .001) { vec3 t = uTorchP - at; float d = length(t); float k = clamp(1. - d / 17., 0., 1.); c += dif * uTorchC * (k * k * max(dot(n, t / d), 0.) / (1. + d * d * .5)); }
    return c;
  }
  vec3 hazeOn(vec3 c, float d) { float k = d * uEnv.w; return mix(uFogC, c, exp(-k * k)); }`;
  /** what W.lit needs, for the uniforms of a material */
  W.litWith = (o = {}) => ({
    uSunD: L.uSunD,
    uSunC: L.uSunC,
    uSH: L.uSH,
    tEnv: L.tEnv,
    uEnv: L.uEnv,
    uFogC: L.uFogC,
    uTorchP: L.uTorchP,
    uTorchC: L.uTorchC,
    tFar: L.tFar,
    tNear: L.tNear,
    mFar: L.mFar,
    mNear: L.mNear,
    tOwn: L.tOwn,
    mOwn: L.mOwn,
    uOwn: L.uOwn,
    uShade: L.uShade,
    tLamp: L.tLamp,
    tVis: L.tVis,
    ...o,
  });
  // ---------------- one sheet on the whole picture ----------------
  const sheet = new T.BufferGeometry();
  sheet.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const flat = new T.Camera();
  const alone = new T.Scene();
  const page = new T.Mesh(sheet, null);
  page.frustumCulled = false;
  alone.add(page);
  const paint = (renderer, material, target, face = 0, level = 0) => {
    page.material = material;
    const was = renderer.getRenderTarget();
    const c = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target, face, level);
    renderer.render(alone, flat);
    renderer.setRenderTarget(was);
    renderer.autoClear = c;
  };
  W.paintOn = paint;
  const FLAT = 'varying vec2 vU; void main(){ vU = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';
  W.FLAT = FLAT;

  /** four noises in one picture, that repeat themselves: for the ground, the water, the sky and the stains of the walls */
  W.grain = (renderer, n) => {
    const m = new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      vertexShader: FLAT,
      fragmentShader: `varying vec2 vU; float h2(vec2 p, float n, float s){ p = mod(p, n) + s * 17.; vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float vn(vec2 p, float n, float s){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i, n, s), h2(i + vec2(1., 0.), n, s), f.x), mix(h2(i + vec2(0., 1.), n, s), h2(i + 1., n, s), f.x), f.y); }
      float fbm(vec2 u, float n, int o, float g, float s){ float a = 1.; float t = 0.; float w = 0.; for (int i = 0; i < o; i++) { t += a * vn(u * n, n, s + float(i)); w += a; a *= g; n *= 2.; } return t / w; }
      void main(){ vec2 u = vU; vec2 q = u * 12.; vec2 c = floor(q); float m1 = 9.; float m2 = 9.; for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) { vec2 b = c + vec2(float(i), float(j)); vec2 o = vec2(h2(b, 12., 5.), h2(b, 12., 6.)) * .7 + .15; float e = length(b + o - q); if (e < m1) { m2 = m1; m1 = e; } else if (e < m2) m2 = e; } gl_FragColor = vec4(fbm(u, 4., 6, .55, 1.), fbm(u, 16., 4, .6, 2.), clamp((m2 - m1) * 1.6, 0., 1.), 1. - abs(fbm(u, 8., 5, .6, 3.) * 2. - 1.)); }`,
    });
    const rt = new T.WebGLRenderTarget(n, n, {
      depthBuffer: false,
      wrapS: T.RepeatWrapping,
      wrapT: T.RepeatWrapping,
      minFilter: T.LinearMipmapLinearFilter,
      magFilter: T.LinearFilter,
      generateMipmaps: true,
      anisotropy: W.fine ? 8 : 4,
    });
    paint(renderer, m, rt);
    m.dispose();
    return rt.texture;
  };

  // ---------------- the light of the sky, and what it looks like in a window ----------------
  const mix3 = (a, b, k, o) => {
    o[0] = lerp(a.r, b.r, k);
    o[1] = lerp(a.g, b.g, k);
    o[2] = lerp(a.b, b.b, k);
    return o;
  };
  /** the same sky as the one that is drawn (land.js), without its details: for the light that it gives */
  function air(u, ground) {
    const N = 480;
    const c = [0, 0, 0];
    const s = u.uSun.value;
    const over = smooth(0.62, 0.3, 1 - u.uCloud.value);
    const cl = [0, 0, 0];
    mix3(u.uCloudDark.value, u.uCloudLit.value, 0.6, cl);
    const g = u.uGlow.value;
    const list = [];
    const up = [0, 0, 0];
    for (let i = 0; i < N; i += 1) {
      const y = 1 - (2 * (i + 0.5)) / N;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.399963;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (y <= 0) {
        list.push([x, y, z, 0, 0, 0]);
        continue;
      }
      mix3(u.uHor.value, u.uZen.value, 1 - (1 - y) ** 3.4, c);
      const d = Math.max(0, x * s.x + y * s.y + z * s.z);
      const k = d ** 5 * 0.16 + d ** 42 * 0.3;
      const q = over * smooth(0.012, 0.16, y) * 0.94;
      const o = [0, 0, 0];
      for (let j = 0; j < 3; j += 1) {
        o[j] = lerp(c[j] + [g.r, g.g, g.b][j] * k, cl[j], q);
        up[j] += (o[j] * y * 4) / N;
      }
      list.push([x, y, z, ...o]);
    }
    const sun = L.uSunC.value;
    const e = Math.max(0, L.uSunD.value.y) / PI;
    const land = [ground.r * (up[0] + sun.x * e), ground.g * (up[1] + sun.y * e), ground.b * (up[2] + sun.z * e)];
    L.land = land;
    const h = Array.from({ length: 9 }, () => [0, 0, 0]);
    for (const [x, y, z, r, gg, b] of list) {
      const q = y <= 0 ? land : [r, gg, b];
      const w = [
        0.282095,
        0.488603 * y,
        0.488603 * z,
        0.488603 * x,
        1.092548 * x * y,
        1.092548 * y * z,
        0.315392 * (3 * z * z - 1),
        1.092548 * x * z,
        0.546274 * (x * x - y * y),
      ];
      for (let i = 0; i < 9; i += 1) for (let j = 0; j < 3; j += 1) h[i][j] += (q[j] * w[i] * 4 * PI) / N;
    }
    const K = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274];
    const A = [1, 2 / 3, 2 / 3, 2 / 3, 1 / 4, 1 / 4, 1 / 4, 1 / 4, 1 / 4];
    for (let i = 0; i < 9; i += 1) L.uSH.value[i].set(h[i][0], h[i][1], h[i][2]).multiplyScalar(K[i] * A[i]);
  }
  /** the sky as one sees it in what shines: from a mirror (level 0) to something dull (the last one) */
  function mirrorOf(renderer, n) {
    const steps = Math.log2(n) + 1;
    const rt = new T.WebGLCubeRenderTarget(n, {
      depthBuffer: false,
      type: T.UnsignedByteType,
      minFilter: T.LinearMipmapLinearFilter,
      magFilter: T.LinearFilter,
      generateMipmaps: false,
    });
    rt.texture.mipmaps = Array.from({ length: steps }, () => ({}));
    L.tEnv.value = rt.texture;
    const last = Math.min(steps - 1, 5);
    L.uEnv.value.y = last;
    const u = { ...W.skyUniforms, uF: { value: new T.Matrix3() }, uR: { value: 0 }, uLand: v3() };
    const m = new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: u,
      vertexShader: FLAT,
      fragmentShader: `varying vec2 vU; uniform mat3 uF; uniform float uR; uniform vec3 uLand; ${W.SKY}
      vec3 whole(vec3 d){ vec3 c = skyBase(d); vec4 k = skyClouds(d); c = mix(c, k.rgb, k.a); return mix(c, uLand, smoothstep(.02, -.12, d.y)); }
      void main(){ vec3 n = normalize(uF * vec3(vU * 2. - 1., 1.)); vec3 c = vec3(0.); if (uR < .02) c = whole(n); else { vec3 a = abs(n.y) < .9 ? vec3(0., 1., 0.) : vec3(1., 0., 0.); vec3 x = normalize(cross(a, n)); vec3 y = cross(n, x); float s = uR * uR; float w = 0.; for (int i = 0; i < 40; i++) { float e = (float(i) + .5) / 40.; float p = float(i) * 2.399963; float ct = sqrt((1. - e) / (1. + (s * s - 1.) * e)); float st = sqrt(max(0., 1. - ct * ct)); vec3 h = x * (cos(p) * st) + y * (sin(p) * st) + n * ct; vec3 l = reflect(-n, h); float nl = dot(n, l); if (nl > 0.) { c += whole(l) * nl; w += nl; } } c /= max(w, .001); } gl_FragColor = vec4(sqrt(clamp(c / ${RANGE.toFixed(1)}, 0., 1.)), 1.); }`,
    });
    const side = (x, y, z) => new T.Matrix3().set(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]);
    const F = [
      side([0, 0, -1], [0, -1, 0], [1, 0, 0]),
      side([0, 0, 1], [0, -1, 0], [-1, 0, 0]),
      side([1, 0, 0], [0, 0, 1], [0, 1, 0]),
      side([1, 0, 0], [0, 0, -1], [0, -1, 0]),
      side([1, 0, 0], [0, -1, 0], [0, 0, 1]),
      side([-1, 0, 0], [0, -1, 0], [0, 0, -1]),
    ]; // the six sides of the box
    return () => {
      const p = L.land;
      u.uLand.value.set(p[0], p[1], p[2]);
      for (let k = 0; k < steps; k += 1) {
        const s = Math.max(1, n >> k);
        rt.viewport.set(0, 0, s, s);
        u.uR.value = Math.min(1, k / last);
        for (let f = 0; f < 6; f += 1) {
          u.uF.value = F[f];
          paint(renderer, m, rt, f, k);
        }
      }
    };
  }

  // ---------------- the shadows ----------------
  const casters = new Set();
  /** this throws a shadow. still: it never moves. how: the material that draws it in the picture of the shadows */
  W.casts = (m, still, how) => {
    m.layers.enable(still ? 1 : 2);
    casters.add({ m, how, was: null });
    return m;
  };
  const EMPTY = 'void main(){}';
  const dark = (o) =>
    new T.ShaderMaterial({
      colorWrite: false,
      side: T.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1.6,
      polygonOffsetUnits: 3,
      fragmentShader: EMPTY,
      ...o,
    });
  const PLACE =
    'void main(){ vec4 p = vec4(position, 1.);\n#ifdef USE_INSTANCING\np = instanceMatrix * p;\n#endif\ngl_Position = projectionMatrix * modelViewMatrix * p; }';
  /** this belongs to what one rides: its shadow goes in the picture that is drawn again each time, and in no other */ W.own = (m) => {
    m.layers.disable(2);
    m.layers.enable(5);
    return m;
  };
  /** the plainest one: for a mesh, and for many times the same mesh */
  W.shadeOf = { one: dark({ vertexShader: PLACE }), many: dark({ vertexShader: PLACE }), dark };
  const box = (n) => {
    const d = new T.DepthTexture(n, n, T.UnsignedIntType);
    d.compareFunction = T.LessEqualCompare;
    d.magFilter = d.minFilter = T.LinearFilter;
    return new T.WebGLRenderTarget(n, n, {
      depthTexture: d,
      format: T.RedFormat,
      type: T.UnsignedByteType,
      minFilter: T.NearestFilter,
      magFilter: T.NearestFilter,
      generateMipmaps: false,
    });
  };
  const HALF = new T.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  function shades(renderer, scene, { far, near, own }) {
    const gl = renderer.getContext();
    const F = box(far);
    const K = near ? box(near) : null;
    const N = near ? box(near) : null;
    L.tFar.value = F.depthTexture;
    L.tNear.value = N ? N.depthTexture : F.depthTexture;
    const O = box(own);
    const mine = new T.OrthographicCamera(-4, 4, 4, -4, 1, 460);
    L.tOwn.value = O.depthTexture;
    {
      const was = renderer.getRenderTarget();
      for (const t of [F, N, O])
        if (t) {
          renderer.setRenderTarget(t);
          renderer.clear();
        }
      renderer.setRenderTarget(was);
    }
    /* a picture that was never drawn cannot be read as a shadow */ L.uShade.value.set(1 / far, 1 / (near || far), (356 / far) * 1.5, 0.1);
    const cam = new T.OrthographicCamera(-178, 178, 178, -178, 20, 760);
    const one = new T.OrthographicCamera(-20, 20, 20, -20, 1, 900);
    const to = V(0, 0, 0);
    const at = V(0, 0, 0);
    let r0 = 0;
    const sun = V(0, 0, 0);
    let old = false;
    const x = V(0, 0, 0);
    const y = V(0, 0, 0);
    const draw = (rt, c, layer, clear = true, least = 0) => {
      for (const e of casters) {
        if (!e.m.parent) {
          casters.delete(e);
          continue;
        }
        e.was = e.m.material;
        e.m.material = e.how;
        const g = e.m.geometry;
        if (g.userData.upTo) {
          e.n = g.drawRange.count;
          g.setDrawRange(0, g.userData.upTo(least));
        }
      }
      const was = renderer.getRenderTarget();
      const a = renderer.autoClear;
      const s = scene.matrixWorldAutoUpdate;
      scene.matrixWorldAutoUpdate = false;
      renderer.autoClear = clear;
      c.layers.set(layer);
      if (layer === 1) c.layers.enable(4);
      /* the plants */ renderer.setRenderTarget(rt);
      renderer.render(scene, c);
      renderer.setRenderTarget(was);
      renderer.autoClear = a;
      scene.matrixWorldAutoUpdate = s;
      for (const e of casters) {
        e.m.material = e.was;
        if (e.m.geometry.userData.upTo) e.m.geometry.setDrawRange(0, e.n);
      }
    };
    const aim = (c, p, d, m) => {
      c.position.copy(p).addScaledVector(L.uSunD.value, d);
      c.up.set(0, 1, 0);
      c.lookAt(p);
      c.updateMatrixWorld();
      c.updateProjectionMatrix();
      m.multiplyMatrices(HALF, c.projectionMatrix).multiply(c.matrixWorldInverse);
    };
    /** p: what one looks at; r: how far around it the sharp picture goes; moving: draw again what moves */
    const update = (p, r, moving, all = false) => {
      let still = false;
      if (all || old || sun.distanceToSquared(L.uSunD.value) > 1e-6) {
        sun.copy(L.uSunD.value);
        old = false;
        still = true;
        aim(cam, to.set(0, 0, 0), 380, L.mFar.value);
        draw(F, cam, 1, true, 356 / far);
      }
      if (!N) {
        L.mNear.value.makeScale(0, 0, 0).setPosition(9, 9, 9);
        return;
      }
      if (still || Math.abs(r - r0) > r0 * 0.16 || p.distanceToSquared(at) > (r0 * 0.2) ** 2) {
        still = true;
        r0 = r;
        const h = r * 1.28;
        one.left = one.bottom = -h;
        one.right = one.top = h;
        one.near = 1;
        one.far = 640;
        /* it moves by whole points: the edges do not tremble */ at.copy(p);
        const step = (2 * h) / near;
        x.set(0, 1, 0).cross(L.uSunD.value).normalize();
        y.copy(L.uSunD.value).cross(x).normalize();
        const px = Math.round(p.dot(x) / step) * step;
        const py = Math.round(p.dot(y) / step) * step;
        const pz = p.dot(L.uSunD.value);
        to.copy(x).multiplyScalar(px).addScaledVector(y, py).addScaledVector(L.uSunD.value, pz);
        aim(one, to, 320, L.mNear.value);
        L.uShade.value.w = clamp(step * 1.7, 0.02, 0.4);
        draw(K, one, 1, true, step);
      }
      if (still || moving) {
        const a = renderer.properties.get(K).__webglFramebuffer;
        if (!renderer.properties.get(N).__webglFramebuffer) {
          renderer.setRenderTarget(N);
          renderer.setRenderTarget(null);
        }
        const b = renderer.properties.get(N).__webglFramebuffer;
        renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, a);
        renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b);
        gl.blitFramebuffer(0, 0, near, near, 0, 0, near, near, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        draw(N, one, 2, false, 0.05);
      }
    };
    /** what one rides: at is its middle, r how large it is. Nothing: nobody rides. It moves with it, so its edges never tremble, and it is long enough to reach the ground under a helicopter */ let rides = false;
    const follow = (p, r) => {
      if (!p) {
        if (rides) {
          rides = false;
          L.mOwn.value.makeScale(0, 0, 0).setPosition(9, 9, 9);
        }
        return;
      }
      rides = true;
      mine.left = mine.bottom = -r;
      mine.right = mine.top = r;
      aim(mine, p, 60, L.mOwn.value);
      L.uOwn.value.set(1 / own, clamp((r / own) * 4.4, 0.012, 0.07), 1, 0);
      draw(O, mine, 5);
    };
    return {
      update,
      follow,
      stale: () => {
        old = true;
      },
      draw,
      one,
      ready: () => {
        const l = [...casters];
        for (const e of l) {
          e.was = e.m.material;
          e.m.material = e.how;
        }
        const was = renderer.getRenderTarget();
        renderer.setRenderTarget(F);
        const only = new T.Scene();
        only.children = l.map((e) => e.m);
        /* what throws a shadow, and nothing else: the rest of the town would be prepared twice */ const p = renderer.compileAsync(
          only,
          one,
          scene
        );
        renderer.setRenderTarget(was);
        for (const e of l) e.m.material = e.was;
        return p;
      },
    };
  }

  // ---------------- how much of the sky each place sees ----------------
  /** worked out once, from a picture of the town taken from above: at the ground, four metres up, twelve metres up, and on the roofs */
  function open(renderer, shade, n) {
    const top = (s) => {
      const d = new T.DepthTexture(s, s, T.UnsignedIntType);
      d.magFilter = d.minFilter = T.NearestFilter;
      return new T.WebGLRenderTarget(s, s, { depthTexture: d, format: T.RedFormat, type: T.UnsignedByteType, generateMipmaps: false });
    };
    const A = top(n * 2);
    const B = top(n);
    const H = 110;
    const D = 130;
    const c = new T.OrthographicCamera(-SIZE / 2, SIZE / 2, SIZE / 2, -SIZE / 2, 0, D);
    c.position.set(0, H, 0);
    c.up.set(0, 0, -1);
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld();
    c.updateProjectionMatrix();
    const rt = new T.WebGLRenderTarget(n, n, {
      depthBuffer: false,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      generateMipmaps: false,
    });
    L.tVis.value = rt.texture;
    L.tLand.value = B.depthTexture;
    const m = new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: { tAll: { value: A.depthTexture }, tLand: { value: B.depthTexture } },
      vertexShader: FLAT,
      fragmentShader: `varying vec2 vU; uniform highp sampler2D tAll, tLand; const vec4 AT = vec4(.3, 4., 12., .25);
      float hAll(vec2 u){ return ${H.toFixed(1)} - texture2D(tAll, u).r * ${D.toFixed(1)}; }
      void main(){ vec2 u = vec2(vU.x, 1. - vU.y); float g = ${H.toFixed(1)} - texture2D(tLand, u).r * ${D.toFixed(1)}; float own = hAll(u); vec4 from = vec4(vec3(g), own) + AT; vec4 o = vec4(0.); for (int i = 0; i < 12; i++) { float a = (float(i) + .5) * .5235988; vec2 d = vec2(cos(a), sin(a)) / ${SIZE.toFixed(1)}; vec4 t = vec4(0.); float r = .9; for (int j = 0; j < 8; j++) { float h = hAll(u + d * r); t = max(t, (vec4(h) - from) / (r + .35)); r = r * 1.55 + .15; } o += 1. / (1. + t * t); } o /= 12.; gl_FragColor = mix(vec4(1.), o, vec4(.94, .92, .9, .9)); }`,
    });
    return () => {
      shade.draw(B, c, 3);
      shade.draw(A, c, 1, true, 0.5);
      paint(renderer, m, rt);
    };
  }
  /** how high everything stands, seen from above: the ground, the roofs, the trees. It is read back from the graphics card once, the first time that somebody flies, and what it was drawn on is given
   *  back at once: two megabytes are kept. -> (x, z) => metres. Between two points of a same surface it follows the slope; at the edge of a wall it takes the higher one */
  async function above(renderer, shade) {
    const n = 1024;
    const half = 176;
    const H = 118;
    const D = 132;
    const d = new T.DepthTexture(n, n, T.UnsignedIntType);
    d.magFilter = d.minFilter = T.NearestFilter;
    const A = new T.WebGLRenderTarget(n, n, { depthTexture: d, format: T.RedFormat, type: T.UnsignedByteType, generateMipmaps: false });
    const c = new T.OrthographicCamera(-half, half, half, -half, 0, D);
    c.position.set(0, H, 0);
    c.up.set(0, 0, -1);
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld();
    c.updateProjectionMatrix();
    const o = new T.WebGLRenderTarget(n, n, {
      depthBuffer: false,
      minFilter: T.NearestFilter,
      magFilter: T.NearestFilter,
      generateMipmaps: false,
    });
    const m = new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: { t: { value: d } },
      vertexShader: FLAT,
      fragmentShader:
        'varying vec2 vU; uniform highp sampler2D t; void main(){ float v = floor(texture2D(t, vU).r * 65535. + .5); float a = floor(v / 256.); gl_FragColor = vec4(a / 255., (v - a * 256.) / 255., 0., 1.); }',
    });
    shade.draw(A, c, 1, true, 0.25);
    paint(renderer, m, o);
    const raw = new Uint8Array(n * n * 4);
    await renderer.readRenderTargetPixelsAsync(o, 0, 0, n, n, raw);
    m.dispose();
    A.dispose();
    d.dispose();
    o.dispose();
    const g = new Uint16Array(n * n);
    for (let i = 0; i < g.length; i += 1) g[i] = 65535 - (raw[i * 4] * 256 + raw[i * 4 + 1]);
    const k = D / 65535;
    const low = H - D;
    const f = n / (half * 2);
    return (x, z) => {
      const u = (x + half) * f - 0.5;
      const v = (half - z) * f - 0.5;
      const i = Math.floor(u);
      const j = Math.floor(v);
      if (i < 0 || j < 0 || i > n - 2 || j > n - 2) return null;
      const q = j * n + i;
      const a = g[q] * k;
      const b = g[q + 1] * k;
      const c2 = g[q + n] * k;
      const e = g[q + n + 1] * k;
      const top = Math.max(a, b, c2, e);
      if (top - Math.min(a, b, c2, e) > 0.45) return low + top;
      const s = u - i;
      const t = v - j;
      return low + (a * (1 - s) + b * s) * (1 - t) + (c2 * (1 - s) + e * s) * t;
    };
  }

  /** all of it. far, near: how large the two pictures of the shadows are; env: the picture of the sky; vis: the one of what each place sees */
  W.lights = (renderer, scene, { far = 2048, near = 1024, own = 512, env = 64, vis = 512 } = {}) => {
    L.tNoise.value = W.tNoise;
    const sky = mirrorOf(renderer, env);
    const shade = shades(renderer, scene, { far, near, own });
    const see = open(renderer, shade, vis);
    const GREEN = new T.Color(0.15, 0.15, 0.09);
    const at = V(0, 0, 0);
    /** the hour has changed (land.js, setHour): n */
    const hour = (n) => {
      L.uSunD.value.copy(n.sun);
      L.uSunC.value.set(n.light.r, n.light.g, n.light.b).multiplyScalar(n.strength);
      L.uEnv.value.x = n.air * lerp(1, 1.5, n.night);
      L.uFogC.value.set(n.fog.r, n.fog.g, n.fog.b);
      air(W.skyUniforms, GREEN);
      sky();
    };
    /** each picture. eye: the camera; goal: what one looks at; away: how far it is */
    const frame = (eye, goal, away, moving) => {
      const r = clamp(away * 0.62 + 6, 13, 120);
      at.copy(goal).lerp(eye, clamp(0.34 - away * 0.0006, 0.1, 0.34));
      shade.update(at, r, moving, W.stale);
    };
    return { hour, frame, see, shade, follow: shade.follow, above: () => above(renderer, shade) };
  };
})();
