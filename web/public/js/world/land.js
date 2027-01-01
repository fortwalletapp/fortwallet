'use strict';
// The 3D world, part 2: the island, the sea, the sky and the plants. One plan for all (W.plan): where each building stands, where the roads go, where the isles of the networks are.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, lerp, smooth, noise, random, V } = W;
  const RAD = Math.PI / 180;
  const SIZE = 680;
  const polar = (deg, r) => [Math.cos(deg * RAD) * r, Math.sin(deg * RAD) * r];

  // ---------------- the plan ----------------
  // angle (90 = south, where one arrives), distance from the fort, radius of its ground, height, where it looks
  const place = (key, deg, r, pad, h, face = 0) => {
    const [x, z] = polar(deg, r);
    return { key, x, z, pad, h, face };
  };
  const PLAN = [
    place('fort', 90, 0, 31, 9),
    place('pocket', 90, 73, 13, 4.4),
    place('bet', 45, 74, 20, 4.4, -0.5),
    place('pact', 3, 74, 14, 4.8, -0.62),
    place('lock', -31, 75, 11, 4.8, -0.35),
    place('opps', -65, 76, 13, 4.8, -0.2),
    place('trade', -112, 77, 17, 4.8, 0.2),
    place('people', -151, 75, 13, 4.8, 0.5),
    place('post', 176, 74, 10, 4.8, 0.62),
    place('vault', 135, 76, 17, 4.4, 0.42),
    place('harbour', 90, 128, 14, 2.4),
    place('earn', 63, 124, 12, 3.4, -0.4),
    place('apps', 27, 125, 12, 3.4, -0.7),
    place('launch', -36, 158, 21, 3.4, -0.4),
    place('sale', -6, 126, 12.5, 3.6, -0.8),
    place('clean', 188, 126, 15, 3.6, 0.7),
    place('track', 219, 130, 13, 17, 0.6),
    place('swap', 149, 124, 11, 5, 0.5),
    place('info', 112, 122, 7, 3.2, 0.3),
    place('bank', 113, 75, 10.5, 4.5, 0.2),
    place('perps', -90, 128, 17, 5.2),
  ];
  const at = new Map(PLAN.map((p) => [p.key, p]));
  // the isles of the networks, around the island. The order is the one of the wallet
  const ISLES = [
    [18, 246],
    [47, 252],
    [133, 252],
    [162, 246],
    [196, 250],
    [232, 246],
    [262, 258],
    [297, 250],
    [336, 262],
  ].map(([d, r], i) => {
    const [x, z] = polar(d, r);
    return { i, x, z, r: 19, deg: d };
  });
  const circles = [
    [0, 0, 46, 3.2],
    [0, 0, 100, 3.4],
    [at.get('pocket').x, at.get('pocket').z, 17.5, 3],
  ];
  const lines = [];
  const line = (x0, z0, x1, z1, w) => lines.push([x0, z0, x1, z1, w]);
  const spoke = (deg, r0, r1, w = 2.6) => line(...polar(deg, r0), ...polar(deg, r1), w);
  spoke(90, 27, 56, 4.2);
  spoke(90, 90, 142, 5);
  for (const d of [24, -14, -48, -90, -131, -168, 156, 113, 67]) spoke(d, 46, 100);
  for (const k of ['earn', 'apps', 'sale', 'launch', 'clean', 'track', 'swap', 'info', 'perps']) {
    const p = at.get(k);
    const r = Math.hypot(p.x, p.z);
    line((p.x / r) * 100, (p.z / r) * 100, p.x, p.z, 2.6);
  }
  const roadAt = (x, z) => {
    let d = 1e9;
    for (const [cx, cz, r, w] of circles) d = Math.min(d, Math.abs(Math.hypot(x - cx, z - cz) - r) - w);
    for (const [a, b, c, e, w] of lines) {
      const ux = c - a;
      const uz = e - b;
      const t = clamp(((x - a) * ux + (z - b) * uz) / (ux * ux + uz * uz));
      d = Math.min(d, Math.hypot(x - a - ux * t, z - b - uz * t) - w);
    }
    return d;
  };
  const padAt = (x, z) => {
    let d = 1e9;
    for (const p of PLAN) d = Math.min(d, Math.hypot(x - p.x, z - p.z) - p.pad);
    return d;
  };
  const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  /** the line of the coast in a direction */
  function coast(a) {
    return (
      152 +
      7 * Math.sin(3 * a + 0.6) +
      4.5 * Math.sin(5 * a + 2) +
      2.4 * Math.sin(11 * a + 1) +
      36 * Math.exp(-((turn(a + 36 * RAD) / 0.17) ** 2)) -
      15 * Math.exp(-((turn(a - 90 * RAD) / 0.15) ** 2))
    );
  }
  /** metres of land before the sea, on the island or on an isle. Negative: in the sea */
  function shoreAt(x, z) {
    const r = Math.hypot(x, z);
    let d = coast(Math.atan2(z, x)) - r;
    for (const s of ISLES) d = Math.max(d, s.r + 2.4 * Math.sin(Math.atan2(z - s.z, x - s.x) * 3 + s.i) - Math.hypot(x - s.x, z - s.z));
    return d;
  }
  function height(x, z) {
    const r = Math.hypot(x, z);
    const s = shoreAt(x, z);
    if (s < -46) return -11;
    const main = r < 215;
    let h = main ? 9 - 4.2 * smooth(29, 47, r) - 1.4 * smooth(47, 108, r) : 2.9;
    const n = noise(x * 1.7, z * 1.7);
    const rough = noise(x * 6 + 40, z * 6);
    if (main) h += (n - 0.5) * 3.4 * smooth(30, 60, r);
    if (main) {
      const o = at.get('track');
      const d = Math.hypot(x - o.x, z - o.z);
      h += (o.h - 3.2 + (rough - 0.5) * 5) * Math.exp(-((Math.max(0, d - 11) / 17) ** 2));
      const v = at.get('vault');
      const [vx, vz] = [x - v.x + Math.sin(v.face) * 13, z - v.z + Math.cos(v.face) * 13];
      h += (15 + (rough - 0.5) * 9) * Math.exp(-((vx * vx + vz * vz) / 150));
    }
    const cliff = main ? smooth(0.35, 0.8, Math.sin(Math.atan2(z, x) * 2 + 0.5) * 0.5 + 0.5 - 0.15 * (n - 0.5)) * (z < 0 ? 1 : 0.15) : 0.2;
    const wide = lerp(22, 5, cliff);
    h =
      s > wide ? h : s > 0 ? lerp(-0.35, h, smooth(0, wide, s) ** lerp(1, 0.55, cliff)) : -0.35 - 10.6 * smooth(0, lerp(46, 15, cliff), -s);
    if (s > 0) {
      h += (rough - 0.5) * cliff * 3.4 * smooth(0, 4, s) * smooth(16, 4, s);
      for (const p of PLAN) {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < p.pad + 9 && p.key !== 'vault') h = lerp(p.h, h, smooth(p.pad - 0.5, p.pad + 9, d));
        else if (p.key === 'vault' && d < p.pad + 7) {
          const front = (x - p.x) * Math.sin(p.face) + (z - p.z) * Math.cos(p.face);
          if (front > -9.4) h = lerp(p.h, h, Math.max(smooth(p.pad - 0.5, p.pad + 7, d), 1 - smooth(-9.4, -7.6, front)));
        }
      }
    }
    return h;
  }
  Object.assign(W, {
    PLAN,
    ISLES,
    SIZE,
    placeOf: (k) => at.get(k),
    roadAt,
    padAt,
    shoreAt,
    height,
    groundAt: height,
    polar,
    roads: { circles, lines },
  });

  // ---------------- the sky, in one function that the sea uses too ----------------
  const SKY = `uniform vec3 uZen, uHor, uSun, uSunCol, uGlow, uCloudLit, uCloudDark, uMoon; uniform float uNight, uCloud, uTime; uniform sampler2D tNoise;
  float hash3(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  vec3 skyBase(vec3 d){ float h = max(d.y, 0.); vec3 c = mix(uHor, uZen, 1. - pow(1. - h, 3.4)); float s = max(dot(d, uSun), 0.); c += uGlow * (pow(s, 5.) * .16 + pow(s, 42.) * .3); return c; }
  vec4 skyClouds(vec3 d){ if (d.y < .012) return vec4(0.); vec2 p = d.xz / (d.y + .17); float t = uTime * .0011; float a = texture2D(tNoise, p * .031 + t).r; float b = texture2D(tNoise, p * .117 - t * 1.6).g; float e = texture2D(tNoise, p * .39 + t * 2.).g; float n = a * .66 + b * .24 + e * .1; vec2 q = p + normalize(uSun.xz + .0001) * .34; float m = texture2D(tNoise, q * .031 + t).r * .66 + texture2D(tNoise, q * .117 - t * 1.6).g * .24 + e * .1; float k = 1. - uCloud; float c = smoothstep(k, k + .2, n); float lit = clamp(.62 + (n - m) * 4.2 - (n - k) * .9, 0., 1.); vec3 col = mix(uCloudDark, uCloudLit, lit); col += uGlow * pow(max(dot(d, uSun), 0.), 10.) * .35 * (1. - c * .6); return vec4(col, c * smoothstep(.012, .16, d.y) * .94); }`;
  const uniforms = {
    uZen: { value: new T.Color() },
    uHor: { value: new T.Color() },
    uSun: { value: V(0, 1, 0) },
    uSunCol: { value: new T.Color() },
    uGlow: { value: new T.Color() },
    uCloudLit: { value: new T.Color() },
    uCloudDark: { value: new T.Color() },
    uMoon: { value: V(-0.42, 0.5, -0.76).normalize() },
    uNight: { value: 0 },
    uCloud: { value: 0.45 },
    uTime: { value: 0 },
    uDisc: { value: 1 },
    uHaze: W.light.uFogC,
    tNoise: { value: null },
  };
  function sky(scene) {
    uniforms.tNoise.value = W.tNoise;
    const m = W.shader({
      side: T.BackSide,
      depthWrite: false,
      fog: false,
      uniforms,
      vertexShader:
        'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * mat3(modelMatrix) * position, 1.); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vD; uniform float uDisc; uniform vec3 uHaze; ${SKY}
      void main(){ vec3 d = normalize(vD); vec3 c = skyBase(d); float s = dot(d, uSun);
        c += uSunCol * smoothstep(.99945, .9998, s) * 26. * (1. - uNight) * uDisc;
        if (uNight > .01 && d.y > -.02) { vec3 p = d * 210.; vec3 i = floor(p); vec3 f = fract(p) - .5; float h = hash3(i); c += vec3(.8, .88, 1.) * step(.9968, h) * smoothstep(.42, 0., length(f)) * (1.4 + sin(uTime * 2.4 + h * 900.)) * uNight * smoothstep(0., .2, d.y); float w = texture2D(tNoise, d.xz * .9 + d.y).r * texture2D(tNoise, d.zy * 1.7).g; c += vec3(.05, .06, .1) * pow(w * 1.9, 3.) * smoothstep(.5, .0, abs(dot(d, normalize(vec3(.6, .35, -.7))))) * uNight;
          float o = dot(d, uMoon); float disc = smoothstep(.99955, .99972, o); vec3 mm = vec3(.93, .95, 1.) * (.75 + .5 * texture2D(tNoise, (d.xy - uMoon.xy) * 14.).r); c = mix(c, mm * 2.6, disc * uNight); c += vec3(.35, .45, .7) * (pow(max(o, 0.), 300.) * .5 + pow(max(o, 0.), 24.) * .12) * uNight; }
        vec4 k = skyClouds(d); c = mix(c, k.rgb, k.a); c = mix(uHaze, c, smoothstep(-.004, .075, d.y)); gl_FragColor = vec4(c, 1.); }` /* the sea ends in the same haze */,
    });
    const dome = new T.Mesh(new T.SphereGeometry(1, 48, 32), m);
    dome.frustumCulled = false;
    dome.renderOrder = 9;
    /* last: only where nothing else is */ scene.add(dome);
    return dome;
  }

  // ---------------- the hour and the weather ----------------
  const C = (x) => new T.Color(x);
  const HOURS = [
    // by the height of the sun: zenith, horizon, light, its strength, the light of the air, the glow around the sun, lit clouds, dark clouds
    [-1, C('#050A1A'), C('#142241'), C('#A9C2F2'), 1.05, 0.5, C('#0A1020'), C('#26324E'), C('#0B1122')],
    [-0.16, C('#0B1734'), C('#33406A'), C('#A9C2F2'), 0.85, 0.5, C('#3A2A3A'), C('#4A4668'), C('#141B33')],
    [-0.03, C('#1F3768'), C('#E58A5A'), C('#FF8A50'), 0.8, 0.62, C('#FF7A3A'), C('#FFA98A'), C('#4A4668')],
    [0.1, C('#3565AC'), C('#FAC48C'), C('#FFB777'), 2.9, 0.78, C('#FFAE62'), C('#FFE1C0'), C('#8E86A0')],
    [0.32, C('#1E66CC'), C('#C3DFF2'), C('#FFE3BE'), 4.3, 1, C('#FFE0B0'), C('#FFFBF2'), C('#9DB1CB')],
    [1, C('#0F56C2'), C('#A8D5F6'), C('#FFF3E0'), 4.7, 1.05, C('#FFF0D8'), C('#FFFFFF'), C('#A6BAD3')],
  ];
  const now = { hour: 12, night: 0, sun: V(0, 1, 0), light: C('#fff'), strength: 4, air: 1, fog: C('#fff') };
  /** hour from 0 to 24, cloud from 0 (none) to 1 (rain) */
  function setHour(hour, cloud = 0.42) {
    const p = ((hour - 12) / 12) * Math.PI;
    const s = V(-Math.sin(p) * 0.92, Math.cos(p) * 0.84 + 0.03, Math.cos(p) * 0.42 + 0.34).normalize();
    const e = s.y;
    let i = 0;
    while (i < HOURS.length - 2 && e > HOURS[i + 1][0]) i += 1;
    const a = HOURS[i];
    const b = HOURS[i + 1];
    const t = clamp((e - a[0]) / (b[0] - a[0]));
    const mix = (k) => a[k].clone().lerp(b[k], t);
    const grey = smooth(0.62, 0.95, cloud);
    const u = uniforms;
    const dull = (c, k = 0.75) => {
      const l = c.r * 0.3 + c.g * 0.5 + c.b * 0.2;
      return c.lerp(C('#fff').setRGB(l * 0.9, l * 0.96, l * 1.04), grey * k);
    };
    u.uZen.value.copy(dull(mix(1)));
    u.uHor.value.copy(dull(mix(2)));
    u.uGlow.value.copy(mix(6)).multiplyScalar(1 - grey * 0.8);
    u.uCloudLit.value.copy(dull(mix(7))).multiplyScalar(1 - grey * 0.35);
    u.uCloudDark.value.copy(dull(mix(8))).multiplyScalar(1 - grey * 0.3);
    u.uSun.value.copy(s);
    u.uSunCol.value.copy(mix(3));
    u.uCloud.value = lerp(0.41, 0.72, cloud);
    const night = 1 - smooth(-0.14, 0.05, e);
    u.uNight.value = night;
    now.hour = hour;
    now.night = night;
    const day = e > -0.06;
    now.sun.copy(day ? s : u.uMoon.value);
    now.light.copy(day ? mix(3) : C('#9DB9F0'));
    now.strength = (day ? lerp(a[4], b[4], t) * smooth(-0.06, 0.02, e) : 1.15 * smooth(-0.06, -0.14, e)) * (1 - grey * 0.72);
    now.air = lerp(a[5], b[5], t) * (1 - grey * 0.12);
    now.fog.copy(u.uHor.value).lerp(u.uZen.value, 0.16);
    return now;
  }
  Object.assign(W, { sky, setHour, hourNow: now, skyUniforms: uniforms, SKY });

  // ---------------- the ground ----------------
  /** what the ground needs to know at each point: road, court, sea. In one picture, as distances: edges stay sharp however near one looks. The graphics card draws it, with the same rules as
   *  roadAt, padAt and shoreAt above: a telephone would need a second for it */
  function chart(renderer, n) {
    const C = circles;
    const N = lines;
    const f = (x) => {
      const t = String(Number(x.toFixed(4)));
      return /[.e]/.test(t) ? t : `${t}.`;
    };
    const list = (l) => l.map((x) => `vec4(${x.slice(0, 4).map(f).join(', ')})`).join(', ');
    const m = new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      vertexShader: W.FLAT,
      fragmentShader: `varying vec2 vU; const vec4 C[${C.length}] = vec4[](${list(C)}); const vec4 A[${N.length}] = vec4[](${list(N)}); const float D[${N.length}] = float[](${N.map((x) => f(x[4])).join(', ')}); const vec4 P[${PLAN.length}] = vec4[](${list(PLAN.map((p) => [p.x, p.z, p.pad, 0]))}); const vec4 I[${ISLES.length}] = vec4[](${list(ISLES.map((s) => [s.x, s.z, s.r, s.i]))});
      float turn(float a){ return atan(sin(a), cos(a)); } float g2(float a, float w){ a /= w; return exp(-a * a); }
      void main(){ vec2 p = (vU - .5) * ${f(SIZE)}; float r = length(p); float a = atan(p.y, p.x); float s = 152. + 7. * sin(3. * a + .6) + 4.5 * sin(5. * a + 2.) + 2.4 * sin(11. * a + 1.) + 36. * g2(turn(a + ${f(36 * RAD)}), .17) - 15. * g2(turn(a - ${f(90 * RAD)}), .15) - r; for (int i = 0; i < ${ISLES.length}; i++) { vec2 q = p - I[i].xy; s = max(s, I[i].z + 2.4 * sin(atan(q.y, q.x) * 3. + I[i].w) - length(q)); }
        float road = 1e3; for (int i = 0; i < ${C.length}; i++) road = min(road, abs(length(p - C[i].xy) - C[i].z) - C[i].w); for (int i = 0; i < ${N.length}; i++) { vec2 u = A[i].zw - A[i].xy; vec2 q = p - A[i].xy; road = min(road, length(q - u * clamp(dot(q, u) / dot(u, u), 0., 1.)) - D[i]); } float pad = 1e3; for (int i = 0; i < ${PLAN.length}; i++) pad = min(pad, length(p - P[i].xy) - P[i].z);
        float inland = step(-4., s) * step(r, 200.); gl_FragColor = vec4(mix(1., clamp(road / 16. + .5, 0., 1.), inland), mix(1., clamp((pad + .4) / 16. + .5, 0., 1.), inland), clamp(s / 80. + .5, 0., 1.), 1.); }`,
    });
    const rt = new T.WebGLRenderTarget(n, n, {
      depthBuffer: false,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      generateMipmaps: false,
    });
    W.paintOn(renderer, m, rt);
    m.dispose();
    return rt.texture;
  }
  /** grass, sand, rock, earth, and the paving of the roads and of the courts: photographs, that grow into each other by their height, stone after stone */
  const SOIL = (o) => `varying vec3 vAt, vUp; uniform sampler2D tMap, tNoise; uniform sampler2DArray tA, tB; ${W.lit(o.taps)}
    vec3 C; vec2 N; float R, V;
    void lay(float l, vec2 q, vec2 x, vec2 y, float w, float soft){ if (w < .004) return; vec4 a = ${o.sharp ? 'textureGrad(tA, vec3(q, l), x, y)' : 'texture(tA, vec3(q, l))'}; vec4 b = ${o.sharp ? 'textureGrad(tB, vec3(q, l), x, y)' : 'texture(tB, vec3(q, l))'}; float k = clamp(w + (a.a - .5) * soft * (1. - abs(2. * w - 1.)), 0., 1.); C = mix(C, a.rgb * a.rgb, k); N = mix(N, b.xy * 2. - 1., k); R = mix(R, b.z, k); V = mix(V, b.w, k); }
    void main(){ vec2 p = vAt.xz; vec3 k = texture(tMap, p / ${SIZE.toFixed(1)} + .5).rgb; float road = (k.r - .5) * 16.; float pad = (k.g - .5) * 16.; vec3 g = normalize(vUp); vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; vec2 gx = dFdx(p); vec2 gy = dFdy(p);
      vec4 a = texture(tNoise, p * .0061); vec4 b = texture(tNoise, p * .047 + .3); vec4 c = texture(tNoise, p * .31); float steep = smoothstep(.88, .72, g.y + (c.r - .5) * .16); float shore = smoothstep(2.7, 1.5, vAt.y + (b.r - .5) * 1.5 + (c.g - .5) * .5); float w = max(fwidth(road), .03); float worn = (b.g - .5) * .5; float onRoad = smoothstep(.16 + w, -.16 - w, road + worn * .5); float onPad = smoothstep(.1 + w, -.1 - w, pad); float paved = max(onRoad, onPad); C = vec3(0.); N = vec2(0.); R = .9; V = 1.;
      if (paved < .99 && shore < .99) { const mat2 M = mat2(.829, -.559, .559, .829); lay(${W.layerOf('grass').toFixed(1)}, p * ${(1 / W.metresOf('grass')).toFixed(4)}, gx * ${(1 / W.metresOf('grass')).toFixed(4)}, gy * ${(1 / W.metresOf('grass')).toFixed(4)}, 1., 0.); vec2 q = M * p * ${(0.61 / W.metresOf('grass')).toFixed(4)} + .37; lay(${W.layerOf('grass').toFixed(1)}, q, M * gx * ${(0.61 / W.metresOf('grass')).toFixed(4)}, M * gy * ${(0.61 / W.metresOf('grass')).toFixed(4)}, smoothstep(.35, .65, b.r), .6);
        vec3 tone = mix(vec3(.8, .92, .74), vec3(1.2, 1.12, .86), smoothstep(.32, .68, a.r * .65 + b.g * .35)); tone = mix(tone, vec3(1.7, 1.24, .92), smoothstep(.6, .84, a.g * .5 + b.r * .5) * .6); C *= tone * (.82 + .36 * c.g);
        float dirt = smoothstep(1.3, -.1, min(road, pad) + (c.r - .5) * 1.5) * .85 + smoothstep(.71, .8, b.b * .4 + a.b * .6) * .5; lay(${W.layerOf('dirt').toFixed(1)}, p * ${(1 / W.metresOf('dirt')).toFixed(4)}, gx * ${(1 / W.metresOf('dirt')).toFixed(4)}, gy * ${(1 / W.metresOf('dirt')).toFixed(4)}, clamp(dirt, 0., 1.), .9); }
      if (shore > .004 && paved < .99) { lay(${W.layerOf('sand').toFixed(1)}, p * ${(1 / W.metresOf('sand')).toFixed(4)}, gx * ${(1 / W.metresOf('sand')).toFixed(4)}, gy * ${(1 / W.metresOf('sand')).toFixed(4)}, shore, .5); float wet = smoothstep(.95, -.05, vAt.y + (b.g - .5) * .4) * shore; C *= mix(1., .46, wet); R = mix(R, .22, wet); N *= mix(1., .5, wet); C *= .86 + .28 * b.r; }
      if (steep > .004) { vec3 dx = dFdx(vAt); vec3 dy = dFdy(vAt); bool e = abs(g.x) > abs(g.z); float s = ${(1 / W.metresOf('rock')).toFixed(4)}; lay(${W.layerOf('rock').toFixed(1)}, (e ? vAt.zy : vAt.xy) * s, (e ? dx.zy : dx.xy) * s, (e ? dy.zy : dy.xy) * s, steep, .7); }
      if (paved > .004) { if (onRoad > .004) { lay(${W.layerOf('cobble').toFixed(1)}, p * ${(1 / W.metresOf('cobble')).toFixed(4)}, gx * ${(1 / W.metresOf('cobble')).toFixed(4)}, gy * ${(1 / W.metresOf('cobble')).toFixed(4)}, onRoad, 1.2); } if (onPad > .004) { lay(${W.layerOf('fans').toFixed(1)}, p * ${(1 / W.metresOf('fans')).toFixed(4)}, gx * ${(1 / W.metresOf('fans')).toFixed(4)}, gy * ${(1 / W.metresOf('fans')).toFixed(4)}, onPad, 1.); }
        float kerb = max(onRoad * (1. - onPad) * smoothstep(-.52 - w, -.52 + w, road), onPad * smoothstep(-.72 - w, -.72 + w, pad)); if (kerb > .004) { lay(${W.layerOf('slabs').toFixed(1)}, p * .52, gx * .52, gy * .52, kerb, .3); C = mix(C, C * 1.18, kerb); float line = onPad > .5 ? pad + .72 : road + .52; V *= mix(1., .35, kerb * smoothstep(.05 + w, 0., abs(line)) * step(dist, 60.)); }
        C *= .8 + .4 * b.r; }
      ${o.rich ? `float near = smoothstep(9., 2.5, dist); if (near > 0.) { float l = paved > .5 ? ${W.layerOf('cobble').toFixed(1)} : ${W.layerOf('dirt').toFixed(1)}; vec4 e = textureGrad(tB, vec3(p * 2.17 + .3, l), gx * 2.17, gy * 2.17); N += (e.xy * 2. - 1.) * near * .4; C *= 1. + (e.w - .78) * near * .7; }` : ''}
      vec3 n = normalize(g * sqrt(max(.06, 1. - dot(N, N))) + vec3(N.x, 0., N.y)); float seen = texture(tVis, p / ${SIZE.toFixed(1)} + .5).x; vec3 o = lookAt(C, n, g, v, clamp(R, .12, 1.), 0., V, seen, vAt, 0.); gl_FragColor = vec4(hazeOn(o, dist), 1.); }`;
  function ground(scene, renderer, o) {
    W.tMap = chart(renderer, o.fine ? 1024 : 768);
    const N = o.fine ? 288 : 200;
    const S = SIZE;
    const K = N + 1;
    const p = new Float32Array(K * K * 3);
    const nn = new Int8Array(K * K * 4);
    const idx = new Uint32Array(N * N * 6);
    let at = 0;
    const d = S / N;
    const y = (i, j) => p[(j * K + i) * 3 + 1];
    for (let j = 0; j < K; j += 1)
      for (let i = 0; i < K; i += 1) {
        const k = (j * K + i) * 3;
        const x = (i / N - 0.5) * S;
        const z = (j / N - 0.5) * S;
        p[k] = x;
        p[k + 1] = height(x, z);
        p[k + 2] = z;
      }
    for (let j = 0; j < K; j += 1)
      for (let i = 0; i < K; i += 1) {
        const a = j * K + i;
        const dx = y(Math.min(N, i + 1), j) - y(Math.max(0, i - 1), j);
        const dz = y(i, Math.min(N, j + 1)) - y(i, Math.max(0, j - 1));
        const l = 127 / Math.hypot(dx, 2 * d, dz);
        nn[a * 4] = -dx * l;
        nn[a * 4 + 1] = 2 * d * l;
        nn[a * 4 + 2] = -dz * l;
        if (i < N && j < N && Math.max(y(i, j), y(i + 1, j), y(i, j + 1), y(i + 1, j + 1)) > -10.8) {
          const c = a + K;
          idx[at] = a;
          idx[at + 1] = c;
          idx[at + 2] = a + 1;
          idx[at + 3] = a + 1;
          idx[at + 4] = c;
          idx[at + 5] = c + 1;
          at += 6;
        }
      }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(p, 3));
    g.setAttribute('normal', new T.BufferAttribute(nn, 4, true));
    g.setIndex(new T.BufferAttribute(idx.slice(0, at), 1));
    g.computeBoundingSphere();
    const m = W.shader({
      uniforms: W.litWith({ ...W.matterU, tMap: { value: W.tMap }, tNoise: W.light.tNoise }),
      vertexShader:
        'varying vec3 vAt, vUp; void main(){ vAt = position; vUp = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
      fragmentShader: SOIL(o),
    });
    {
      const h = new Float32Array(K * K);
      for (let i = 0; i < h.length; i += 1) h[i] = p[i * 3 + 1];
      /** the height of the ground that is really drawn, on its triangles: for all that stands on it. A wheel or a foot placed on `height` would float or sink by a few centimetres */ W.groundAt =
        (x, z) => {
          const u = (x / S + 0.5) * N;
          const v = (z / S + 0.5) * N;
          if (!(u >= 0 && v >= 0 && u < N && v < N)) return height(x, z);
          const i = Math.floor(u);
          const j = Math.floor(v);
          const s = u - i;
          const r = v - j;
          const c = j * K + i;
          const b = h[c + 1];
          const e = h[c + K];
          if (s + r < 1) {
            const a = h[c];
            return a + (b - a) * s + (e - a) * r;
          }
          const o2 = h[c + K + 1];
          return o2 + (e - o2) * (1 - s) + (b - o2) * (1 - r);
        };
      const t = new T.DataTexture(h, K, K, T.RedFormat, T.FloatType);
      t.minFilter = t.magFilter = T.NearestFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      /** the height of the ground for the graphics card, to the millimetre: the same triangles as the ground that is drawn */ W.landAt = {
        u: { tHigh: { value: t } },
        glsl: `uniform highp sampler2D tHigh; float landAt(vec2 p){ vec2 q = (p / ${S.toFixed(1)} + .5) * ${N.toFixed(1)}; vec2 i = clamp(floor(q), vec2(0.), vec2(${(N - 1).toFixed(1)})); vec2 f = q - i; ivec2 c = ivec2(i); float b = texelFetch(tHigh, c + ivec2(1, 0), 0).r; float d = texelFetch(tHigh, c + ivec2(0, 1), 0).r; if (f.x + f.y < 1.) { float a = texelFetch(tHigh, c, 0).r; return a + (b - a) * f.x + (d - a) * f.y; } float e = texelFetch(tHigh, c + ivec2(1, 1), 0).r; return e + (d - e) * (1. - f.x) + (b - e) * (1. - f.y); }`,
      };
    }
    const mesh = new T.Mesh(g, m);
    mesh.name = 'ground';
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 3;
    scene.add(mesh);
    W.casts(mesh, true, W.shadeOf.one);
    mesh.layers.enable(3);
    return mesh;
  }

  // ---------------- the sea ----------------
  function sea(scene, fine) {
    const f = W.cloudy(55, 6, 5, 0.6);
    const g2 = W.cloudy(66, 9, 4, 0.55);
    const waves = W.surface(
      fine ? 512 : 256,
      (u, v) => [0, 0, 0, Math.abs(f(u, v) - 0.5) * 1.3 + g2(u, v) * 0.6, 0],
      fine ? 9 : 5
    ).normalMap;
    const u = {
      ...uniforms,
      tMap: { value: W.tMap },
      tWave: { value: waves },
      tMirror: { value: null },
      uMirror: { value: 0 },
      uMatrix: { value: new T.Matrix4() },
      uFog: { value: C('#fff') },
      uFar: { value: 0.0009 },
      uDeep: { value: C('#04263A') },
      uClear: { value: C('#1C8A8E') },
      uLight: { value: 1 },
    };
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      uniforms: u,
      vertexShader:
        'varying vec3 vAt; varying vec4 vM; uniform mat4 uMatrix; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vAt = w.xyz; vM = uMatrix * w; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vAt; varying vec4 vM; ${SKY}
      uniform sampler2D tMap, tWave, tMirror; uniform float uMirror, uFar, uLight; uniform vec3 uFog, uDeep, uClear;
      void main(){ vec2 p = vAt.xz; vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; vec2 q = p / ${SIZE.toFixed(1)} + .5; float land = (all(greaterThan(q, vec2(.002))) && all(lessThan(q, vec2(.998)))) ? (texture2D(tMap, q).b - .5) * 80. : -40.; float t = uTime;
        vec2 a = texture2D(tWave, p * .0125 + t * vec2(.0052, .0031)).xy - .5; vec2 b = texture2D(tWave, p * .041 - t * vec2(.0083, .012)).xy - .5; vec2 c = texture2D(tWave, p * .137 + t * vec2(.021, -.017)).xy - .5; vec2 e = texture2D(tWave, p * .43 - t * vec2(.03, .041)).xy - .5; float near = smoothstep(420., 20., dist);
        vec2 s = a * .55 + b * .6 + c * .5 * (.35 + .65 * near) + e * .34 * near; vec3 n = normalize(vec3(-s.x * .52, 1., -s.y * .52)); float fr = .02 + .98 * pow(1. - max(dot(n, v), 0.), 5.); fr = min(fr, .92);
        vec3 r = reflect(-v, n); r.y = abs(r.y) + .02; r = normalize(r); vec3 sk = skyBase(r); vec4 cl = skyClouds(r); sk = mix(sk, cl.rgb, cl.a * .8);
        if (uMirror > .5) { vec2 m = vM.xy / vM.w + s * vec2(.05, .1) * near; vec4 k = texture2D(tMirror, clamp(m, .002, .998)); sk = mix(sk, k.rgb, k.a); }
        float depth = smoothstep(0., 30., -land); vec3 body = mix(uClear, uDeep, pow(depth, .55)) * uLight; body += uClear * uLight * .35 * max(0., s.y + s.x) * (1. - depth); vec3 col = mix(body, sk, fr);
        float g = max(dot(r, uSun), 0.); col += uSunCol * (pow(g, 420.) * 9. + pow(g, 60.) * .28) * (1. - uNight); float o = max(dot(r, uMoon), 0.); col += vec3(.6, .72, 1.) * (pow(o, 340.) * 1.25 + pow(o, 40.) * .045) * uNight;
        float w = texture2D(tNoise, p * .045 + t * .008).g; vec2 sway = s * .35; float w2 = texture2D(tNoise, p * .17 - t * .013).r; float lace = 1. - smoothstep(.04, .4, texture2D(tNoise, p * .21 + sway + t * .006).b) * smoothstep(.02, .5, texture2D(tNoise, p * .57 - sway - t * .009).b); /* the foam is a net of thin lines, not a cloth */ float line = land + (w - .5) * 5.; float roll = sin(line * 1.15 + t * .85); float foam = smoothstep(-7., -.4, line) * smoothstep(.3, 1., roll * .55 + w2 * .6) * (.12 + lace * .8) + smoothstep(-1.5, -.1, line) * (.3 + .7 * lace); foam = clamp(foam, 0., 1.) * smoothstep(1.5, -.5, land);
        float crest = smoothstep(.17, .3, abs(a.x + b.y)) * smoothstep(.5, .85, w2) * .22 * near; col = mix(col, vec3(.86, .92, .95) * (uLight * .95 + .05), clamp(foam * .82 + crest, 0., 1.)); float al = clamp(mix(.34, .985, smoothstep(0., 7., -land)) + fr * .6 + foam * .6, 0., 1.);
        col = mix(col, uFog, 1. - exp(-pow(dist * uFar, 1.7))); gl_FragColor = vec4(col, al); }`,
    });
    const mesh = new T.Mesh(new T.CircleGeometry(3200, 72).rotateX(-Math.PI / 2), m);
    mesh.renderOrder = 2;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    mesh.u = u;
    return mesh;
  }
  Object.assign(W, { ground, sea });

  // ---------------- the plants ----------------
  /** where the trees, the bushes and the rocks stand: [x, y, z, size, turn, tint]. green.js draws them when their files are there */
  function plants(fine) {
    const r = random(2026);
    const put = { round: [], pine: [], cypress: [], bush: [], rock: [], palm: [] };
    const free = (x, z, m) => roadAt(x, z) > m && padAt(x, z) > m && !(W.taken || []).some(([a, b, q]) => Math.hypot(x - a, z - b) < q + m);
    const add = (k, x, z, s, tint) => put[k].push([x, height(x, z) - 0.08, z, s, r() * TAU, tint]);
    const hue = (k = 1) => {
      const a = 0.86 + r() * 0.3;
      const b = r();
      r();
      return new T.Color(a * (0.9 + b * 0.24) * k, a, a * (0.82 + b * 0.2));
    };
    const N = fine ? 1500 : 700;
    for (let i = 0; i < N; i += 1) {
      const a = r() * TAU;
      const q = Math.sqrt(lerp(0.09, 1, r())) * 172;
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      const s = shoreAt(x, z);
      if (s < 9 || !free(x, z, 2.1)) continue;
      const c = noise(x * 2.1 + 9, z * 2.1);
      if (c < 0.46 && r() > 0.16) continue;
      const north = z < 20 && c > 0.5;
      const h = height(x, z);
      if (h > 15 && r() > 0.3) continue;
      if (s < 17 && z > 30 && r() < 0.7) add('palm', x, z, 0.85 + r() * 0.5, hue());
      else if (north && r() < 0.62) add('pine', x, z, 0.75 + r() * 0.75, hue(0.92));
      else add('round', x, z, 0.72 + r() * 0.72, r() < 0.07 ? new T.Color(2.1, 1.05, 0.5) /* one that is already in autumn */ : hue());
    }
    for (let i = 0; i < (fine ? 700 : 260); i += 1) {
      const a = r() * TAU;
      const q = Math.sqrt(r()) * 168;
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      if (shoreAt(x, z) > 6 && free(x, z, 0.7) && Math.hypot(x, z) > 32) add('bush', x, z, 0.6 + r() * 0.9, hue());
    }
    for (let i = 0; i < 900; i += 1) {
      const a = r() * TAU;
      const c = coast(a);
      const q = c + (r() - 0.45) * 16;
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      const wild = z < 0 ? 0.75 : 0.12;
      if (r() > wild || (Math.abs(x) < 40 && z > 0)) continue;
      add('rock', x, z, 0.5 + r() ** 3 * 3.6, new T.Color().setScalar(0.62 + r() * 0.5));
    }
    for (let z = 34; z < 56; z += 5.4) for (const s of [-1, 1]) add('cypress', s * 7.6, z, 0.95, new T.Color(0.6, 0.78, 0.6));
    for (let z = 95; z < 124; z += 6) for (const s of [-1, 1]) add('cypress', s * 8.6, z, 1.05, new T.Color(0.6, 0.78, 0.6));
    for (let i = 0; i < 40; i += 1) {
      const a = (i / 40) * TAU;
      const x = Math.cos(a) * 52;
      const z = Math.sin(a) * 52;
      if (free(x, z, 1.2)) add('cypress', x, z, 0.8 + r() * 0.3, new T.Color(0.62, 0.8, 0.62));
    }
    for (const s of ISLES)
      for (let i = 0; i < 9; i += 1) {
        const a = r() * TAU;
        const q = 7 + r() * 7;
        const x = s.x + Math.cos(a) * q;
        const z = s.z + Math.sin(a) * q;
        if (z - s.z > 3 && Math.abs(x - s.x) < 8) continue;
        add(s.z > 40 || r() < 0.3 ? 'palm' : 'pine', x, z, 0.7 + r() * 0.5, hue());
      }
    for (const [q, x, y, z, s, a, tint] of W.planted || [])
      put[q].push([x, y, z, s, a, new T.Color(...tint)]); /* on the islands of one's agents (agents.js) */
    return put;
  }
  W.plants = plants;
})();
