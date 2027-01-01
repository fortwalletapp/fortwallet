'use strict';
// The 3D world, part 5: what one rides. A horse that gallops, a sports car, a helicopter, or the coin of the first days (stage.js).
//   - The horse is a real skin on fifty bones, like the people (people.js): one picture of numbers says where every bone of every horse is. Its gestures come with it (web/public/ride/LICENSE.txt).
//   - The car and the helicopter are points that carry the number of their material and of the part that turns: one drawing for everything that is not glass, one for the glass.
//   - Nothing is fetched before somebody rides one. Those who are far are drawn with fewer triangles.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, lerp } = W;
  const PI = Math.PI;
  const M = (W.mounts = { list: ['horse', 'car', 'copter', 'coin'], kinds: new Map() });
  const VER = 'e0639cb9';
  const V3 = T.Vector3;
  const read = (name) => W.shapes(`/ride/${name}?${VER}`);
  const image = (name, srgb, fine) =>
    new Promise((ok, no) => {
      const i = new Image();
      i.decoding = 'async';
      i.onload = () => {
        const t = new T.Texture(i);
        t.flipY = false;
        t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
        t.anisotropy = fine ? 8 : 2;
        t.needsUpdate = true;
        ok(t);
      };
      i.onerror = () => no(new Error(name));
      i.src = `/ride/${name}?${VER}`;
    });

  // ---------------- what they are made of ----------------
  /** colour, metal, how dull, varnish, light of its own, glitter: the numbers are those of tools/world/mounts/car.py */
  const STUFF = [
    ['#ffffff', 0.55, 0.36, 1, 0, 1],
    ['#26282c', 0.35, 0.36, 0.6, 0, 0.3],
    ['#0c0d0f', 0, 0.62, 0, 0, 0],
    ['#191716', 0, 0.5, 0.05, 0, 0],
    ['#ffffff', 0, 0.46, 0.08, 0, 0],
    ['#b4b6bb', 1, 0.34, 0, 0, 0],
    ['#2c2d30', 0.5, 0.6, 0, 0, 0],
    ['#17181b', 0.6, 0.3, 0.7, 0, 0],
    ['#eceef2', 1, 0.09, 0, 0, 0],
    ['#e3ab4c', 1, 0.3, 0.3, 0, 0],
    ['#b9babd', 1, 0.45, 0, 0, 0],
    ['#121213', 0, 0.86, 0, 0, 0],
    ['#161617', 0, 0.62, 0, 0, 0],
    ['#f4f5f7', 1, 0.03, 0, 0, 0],
    ['#dfeaff', 0, 0.2, 1, 3.2, 0],
    ['#ff1a16', 0, 0.3, 0.8, 1.1, 0],
    ['#ff8a1f', 0, 0.3, 0.8, 0.5, 0],
    ['#143a56', 0, 0.4, 0, 0.3, 0],
    ['#121214', 0, 0.95, 0, 0, 0],
    ['#f3bd62', 1, 0.2, 0.4, 0, 0],
    ['#1b2638', 0, 0.8, 0, 0, 0],
    ['#0a0d11', 0, 0.02, 1, 0, 0],
    ['#1dff74', 0, 0.3, 0.8, 1.1, 0],
    ['#0d0e11', 0, 0.9, 0, 0, 0],
    ['#3b8be0', 0, 0.3, 0.6, 0.9, 0],
    ['#16181c', 0.2, 0.5, 0.1, 0, 0],
    ['#ffffff', 0, 0.86, 0, 0, 0],
    ['#e9b04e', 0.8, 0.35, 0.3, 0, 0],
    ['#c98f35', 0, 0.9, 0, 0, 0],
  ];
  const PAINT = 0;
  const BLUR = 23;
  const CLOTH = 26;
  const TIP = 27;
  const HALO = 28;
  const SKIN = 4;
  const TAIL = 15;
  const DIAL = 17;
  const GREEN = 22;
  const SCREEN = 24;
  const BLADE = 25;
  const linear = (hex) => {
    const c = new T.Color(hex);
    return [c.r, c.g, c.b];
  };
  const table = () => ({
    uA: { value: STUFF.map(([c, m]) => new T.Vector4(...linear(c), m)) },
    uB: { value: STUFF.map(([, , r, v, g, f]) => new T.Vector4(r, v, g, f)) },
  });
  /** what a varnish, a leather, a metal does with the light. hue: the colour of whoever owns it; hide: that of the seats */
  const ROUND = `/* what is around, in a varnish: the sky, and under it the streets with their roofs and their trees */
    vec3 townAt(vec3 r, float rough) { float a = atan(r.z, r.x); float h = .085 + .035 * sin(a * 5. + 1.) + .028 * sin(a * 11. + 2.) + .022 * step(0., sin(a * 23.)) + .012 * sin(a * 47.); vec3 g = vec3(.34, .31, .27) * (uSunC * max(uSunD.y, 0.) * .16 + airAt(vec3(0., 1., 0.)) * uEnv.x * .8); float e = .012 + rough * .3; g = mix(g, g * vec3(.42, .46, .40), smoothstep(-.10 - e, -.04 + e, r.y)); return mix(g, skyAt(r, rough) * uEnv.x, smoothstep(h - e, h + e, r.y)); }`;
  /** figures and lines on a screen, drawn by the graphics card */
  const FIGURES = `uniform vec4 uFly, uAir, uAsk;
    float bar(vec2 p, vec2 a, vec2 b) { vec2 d = abs(p - (a + b) * .5) - (b - a) * .5; float w = fwidth(p.y) * .7 + 1e-4; return 1. - smoothstep(-w, w, max(d.x, d.y)); }
    float digit(vec2 p, int k) { if (p.x < -.1 || p.x > 1.1 || p.y < -.1 || p.y > 1.9) return 0.; int m = k == 0 ? 119 : k == 1 ? 36 : k == 2 ? 93 : k == 3 ? 109 : k == 4 ? 46 : k == 5 ? 107 : k == 6 ? 123 : k == 7 ? 37 : k == 8 ? 127 : 111; float o = 0.; if ((m & 1) > 0) o = max(o, bar(p, vec2(.08, 1.62), vec2(.92, 1.8))); if ((m & 2) > 0) o = max(o, bar(p, vec2(0., .95), vec2(.2, 1.72))); if ((m & 4) > 0) o = max(o, bar(p, vec2(.8, .95), vec2(1., 1.72))); if ((m & 8) > 0) o = max(o, bar(p, vec2(.08, .81), vec2(.92, .99))); if ((m & 16) > 0) o = max(o, bar(p, vec2(0., .08), vec2(.2, .85))); if ((m & 32) > 0) o = max(o, bar(p, vec2(.8, .08), vec2(1., .85))); if ((m & 64) > 0) o = max(o, bar(p, vec2(.08, 0.), vec2(.92, .18))); return o; }
    /* a whole number, its right end there */ float count(vec2 p, float v, float size) { float o = 0.; float t = 1.; v = floor(max(v, 0.) + .5); for (int i = 0; i < 3; i++) { if (i == 0 || v >= t) o = max(o, digit(vec2(p.x / size + float(i + 1) * 1.34, p.y / size), int(mod(floor(v / t), 10.)))); t *= 10.; } return o; }`;
  /** what whoever sits in it reads. The three screens of the helicopter: how it leans, with its speed and its height; the town, that turns with it; its blades and what one asks of them. uFly: nose,
   *  side, which way, blades; uAir: where, how high, how fast; uAsk: what one asks. The one of the car: how fast, which gear, how high its engine sings. Only the few points of the screens pay for it */
  const PANEL = {
    copter: `uniform sampler2D tMap; ${FIGURES}
    vec3 dial(vec2 q, float v, vec3 hue) { float r = length(q); float a = atan(q.x, q.y); float w = fwidth(r) + .004; float on = (1. - smoothstep(.055, .055 + w, abs(r - .5))) * step(abs(a), 2.25); vec3 c = vec3(.10, .13, .17) * on; c = mix(c, hue, on * step(a, v * 4.5 - 2.25)); vec2 n = vec2(sin(v * 4.5 - 2.25), cos(v * 4.5 - 2.25)); float s = dot(q, n); return c + vec3(1.) * (1. - smoothstep(.012, .012 + w, abs(dot(q, vec2(n.y, -n.x))))) * step(0., s) * step(s, .42); }
    vec3 panel(vec3 at) { float cx = at.x < -.17 ? -.335 : at.x > .17 ? .335 : 0.; vec2 q = vec2((cx - at.x) / .082, (at.y - 1.245) / .080); vec3 c;
      if (cx < -.1) { float s = sin(uFly.y); float k = cos(uFly.y); float y = k * q.y - s * q.x - uFly.x * 1.9; float x = k * q.x + s * q.y; float w = fwidth(y) + .003; c = mix(mix(vec3(.23, .12, .035), vec3(.10, .05, .015), clamp(-y, 0., 1.)), mix(vec3(.16, .42, .86), vec3(.03, .14, .46), clamp(y * .8, 0., 1.)), smoothstep(-w, w, y)); float step1 = y / .332; float n = floor(step1 + .5); float line = (1. - smoothstep(.008, .008 + w, abs(step1 - n) * .332)) * step(abs(x), n == 0. ? 2. : mod(n, 2.) == 0. ? .34 : .18); c = mix(c, vec3(.95), line * (n == 0. ? 1. : .75)); c = mix(c, vec3(.012, .016, .022), .72 * max(bar(q, vec2(-1.5, -.24), vec2(-.72, .24)), bar(q, vec2(.72, -.24), vec2(1.5, .24)))); c = mix(c, vec3(1., .72, .16), max(max(bar(q, vec2(-.56, -.028), vec2(-.2, .028)), bar(q, vec2(.2, -.028), vec2(.56, .028))), bar(q, vec2(-.035, -.035), vec2(.035, .035)))); c = mix(c, vec3(.75, 1., .82), max(count(q - vec2(-.78, -.14), uAir.w * 3.6, .155), count(q - vec2(1.44, -.14), uAir.z, .155))); }
      else if (cx < .1) { vec2 f = vec2(sin(uFly.z), cos(uFly.z)); vec2 p = uAir.xy + (f * (q.y + .3) + vec2(-f.y, f.x) * q.x) * 96.; vec4 t = texture(tMap, p / ${W.SIZE.toFixed(1)} + .5); float w = fwidth(q.y) * 96.; float shore = (t.b - .5) * 80.; c = mix(vec3(.012, .055, .12), vec3(.03, .085, .06), smoothstep(-w, w, shore)); c = mix(c, vec3(.16, .34, .40), 1. - smoothstep(w, w * 2., abs(shore))); c = mix(c, vec3(.30, .36, .43), (1. - smoothstep(-w, w, (t.r - .5) * 16.)) * step(0., shore)); c = mix(c, vec3(.78, .52, .16), (1. - smoothstep(-w, w, (t.g - .5) * 16.)) * .62); vec2 h = q + vec2(0., .3); c = mix(c, vec3(.5, .75, .9), .5 * (1. - smoothstep(.006, .016, abs(length(h) - .52)))); float d = max(abs(h.x) * 1.9 + h.y * .75 - .075, -h.y - .09); c = mix(c, vec3(1.), 1. - smoothstep(-.004, .012, d)); }
      else { c = vec3(.010, .014, .020); c += dial(q - vec2(-.72, .06), clamp(uFly.w * .92, 0., 1.), vec3(.16, .85, .42)) + dial(q - vec2(.72, .06), clamp(.42 + uAsk.z * .34 + length(uAsk.xy) * .2, .04, 1.) * uFly.w, vec3(1., .66, .16)); c = mix(c, vec3(.80, .92, 1.), count(q - vec2(-.44, -.66), uFly.w * 100., .15)); vec2 m = q - vec2(.72, -.56); c = mix(c, vec3(.8, .92, 1.), .5 * bar(m, vec2(-.24, -.01), vec2(.24, .01)) + bar(m, vec2(uAsk.x * .2 - .03, -.05), vec2(uAsk.x * .2 + .03, .05))); }
      return c * 1.15 * smoothstep(1.56, 1.52, abs(q.x)); }`,
    car: `${FIGURES}
    vec3 panel(vec3 at) { vec2 q = vec2((-.006 - at.x) / .040, (at.y - .742) / .040); vec3 c = vec3(.004, .006, .010); float i = floor((q.x + 2.4) / .24); float on = step(0., i) * step(i, 19.) * bar(vec2(fract((q.x + 2.4) / .24), q.y), vec2(.14, .56), vec2(.86, .82)); vec3 hue = i > 15. ? vec3(1., .10, .06) : i > 12. ? vec3(1., .62, .12) : vec3(.55, .85, 1.); c = mix(c, i / 20. < uFly.w ? hue : vec3(.03, .045, .06), on); c = mix(c, vec3(.92, .97, 1.), count(q - vec2(1.16, -.80), abs(uAir.w) * 3.6, .60)); return mix(c, vec3(1., .66, .16), count(q - vec2(2.36, -.80), uAsk.x, .40)); }`,
  };
  /** screens: with those of the car or of the helicopter */
  const SHINE = (
    taps,
    screens = ''
  ) => `varying vec3 vAt, vN, vHue, vHide, vIn; varying float vRise; varying vec3 vWhat; uniform vec4 uA[29], uB[29]; ${W.lit(taps)} ${ROUND} ${PANEL[screens] || ''}
    float dust(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    void main(){ int i = int(vWhat.x + .5); if ((i == ${BLADE} || i == ${TIP}) && vWhat.z > .62) discard; /* it turns too fast to be seen: what is left of it is in the glass, below */ vec4 A = uA[i]; vec4 B = uB[i]; vec3 base = i == ${PAINT} || i == ${CLOTH} ? vHue : i == ${SKIN} ? vHide : A.rgb; vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; vec3 g = normalize(vN); if (!gl_FrontFacing) g = -g; vec3 n = g; /* an edge thinner than a point of the screen does not sparkle */ float even = 1. - smoothstep(.2, .8, length(fwidth(vN)));
      if (B.w > 0.) { vec3 q = floor(vIn * 600.); float near = clamp(1. - dist / 16., 0., 1.); n = normalize(g + (vec3(dust(q), dust(q + 7.), dust(q + 13.)) - .5) * .085 * B.w * near); }
      float seen = seenAt(vAt, vec3(0., g.y * .2, 0.), vRise) * vWhat.y; vec3 c = lookAt(base, n, g, v, mix(.9, B.x, even), A.a, 1., seen, vAt, vRise);
      if (B.y > 0.) { float nv = clamp(dot(g, v), 0., 1.); float f = (.065 + .935 * p5(1. - nv)) * B.y * even; vec3 h = normalize(uSunD + v); float s = pow(max(dot(g, h), 0.), 1400.) * 260. * smoothstep(0., .1, dot(g, uSunD)); c = c * (1. - f * .8) + townAt(reflect(-v, g), .02) * f * mix(.25, 1., seen) + uSunC * min(s, 24.) * f * .5; }
      if (B.z > 0.) c += A.rgb * B.z * (i == ${TAIL} || i == ${GREEN} ? vWhat.z : 1.) * (.7 + 1.5 * uEnv.z); ${screens === 'car' ? `if (i == ${DIAL}) { if (vIn.y > .692 && vIn.y < .787 && vIn.z > 1.236 && vIn.z < 1.29) c = panel(vIn) * (.8 + .5 * uEnv.z); else c *= .1; }` : screens ? `if (i == ${SCREEN} && vIn.z > 1.8) c = panel(vIn) * (.8 + .5 * uEnv.z);` : ''} gl_FragColor = vec4(hazeOn(c, dist), 1.); }`;
  const GLASS = `varying vec3 vAt, vN, vHue, vHide, vIn; varying float vRise; varying vec3 vWhat; uniform float uDark; ${W.lit(1)} ${ROUND}
    void main(){ vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; if (vWhat.x > 22.5) { float a = vWhat.y * smoothstep(.35, .75, vWhat.z); gl_FragColor = vec4(hazeOn((vWhat.x > ${HALO}. - .5 ? vec3(.62, .40, .11) : vec3(.035, .037, .042)) * (uSunC * .3 + airAt(vec3(0., 1., 0.)) * uEnv.x), dist) * a, a); }
      else { vec3 g = normalize(vN); if (dot(g, v) < 0.) g = -g; float nv = clamp(dot(g, v), 0., 1.); float f = (.05 + .95 * p5(1. - nv)) * (uDark < .1 ? .3 : 1.); /* from the seat, one looks through it */ vec3 h = normalize(uSunD + v); vec3 c = townAt(reflect(-v, g), .01) * f + uSunC * min(pow(max(dot(g, h), 0.), 1800.) * 300., 30.) * f; float a = uDark + (1. - uDark) * f; gl_FragColor = vec4(hazeOn((c + vec3(.006, .008, .011) * uDark) / a, dist) * a, a); } }`;
  const SIZE = 'uniform vec3 uLo, uSpan; vec3 at0(){ return uLo + (position + 32768.) / 65535. * uSpan; }';

  // ---------------- the car and the helicopter ----------------
  /** what the screens show: written by the one who flies (step) */ M.panel = {
    uFly: { value: new T.Vector4() },
    uAir: { value: new T.Vector4() },
    uAsk: { value: new T.Vector4() },
  };
  /** what turns: the wheels (and what holds their brakes), or the two rotors. aState: how far, the wheel in the hands, the brake, the weight that goes from one side to the other */
  const TURN = {
    car: `if (k > 0) { if (k < 5) { float c = cos(aState.x); float s = sin(aState.x); p.yz = vec2(c * p.y - s * p.z, s * p.y + c * p.z); n.yz = vec2(c * n.y - s * n.z, s * n.y + c * n.z); } if (k == 1 || k == 2 || k == 5 || k == 6) { float c = cos(aState.y); float s = sin(aState.y); p.xz = vec2(c * p.x + s * p.z, c * p.z - s * p.x); n.xz = vec2(c * n.x + s * n.z, c * n.z - s * n.x); } if (k == 9) { const vec3 u = vec3(0., .333, -.943); float c = cos(aState.y * 1.6); float s = sin(aState.y * 1.6); p = p * c + cross(u, p) * s + u * dot(u, p) * (1. - c); n = n * c + cross(u, n) * s + u * dot(u, n) * (1. - c); } p += uPivot[k]; } else { p.y += p.z * aLean.x + p.x * aLean.y; }`,
    copter:
      'if (k == 1) { float c = cos(aState.x); float s = sin(aState.x); p.y += dot(p.xz, p.xz) * .0022 * aLean.x; p.xz = vec2(c * p.x + s * p.z, c * p.z - s * p.x); n.xz = vec2(c * n.x + s * n.z, c * n.z - s * n.x); p += uPivot[1]; } else if (k == 2) { float c = cos(aState.y); float s = sin(aState.y); p.yz = vec2(c * p.y - s * p.z, s * p.y + c * p.z); n.yz = vec2(c * n.y - s * n.z, s * n.y + c * n.z); p += uPivot[2]; } else if (k > 4) { p.yz += vec2(p.z, -p.y) * aLean.w; p += uPivot[k]; } else if (k > 2) { p.xz += p.y * vec2(-aLean.y, aLean.z); p += uPivot[k]; }',
  };
  const LOOK = (
    kind
  ) => `attribute vec4 aM, aState; attribute vec3 aHue, aHide; attribute vec4 aLean; uniform vec3 uPivot[10]; ${SIZE} varying vec3 vAt, vN, vHue, vHide, vIn; varying float vRise; varying vec3 vWhat;
    void main(){ vec3 p = at0(); vec3 n = normal; vIn = p; int k = int(aM.y + .5); ${TURN[kind]} vHue = aHue; vHide = aHide; vWhat = vec3(aM.x, aM.z / 255., aState.z); ${kind === 'car' ? 'if (k > 0 && k < 5) vWhat.y *= 1. - .5 * smoothstep(-.12, .36, p.y - uPivot[k].y); /* under the wing it is darker, and that does not turn */' : ''} vRise = p.y + aState.w; vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.); vAt = w.xyz; vN = mat3(modelMatrix) * mat3(instanceMatrix) * n; gl_Position = projectionMatrix * viewMatrix * w; }`;
  const GONE = 'void main(){}';
  const DARK = (kind) =>
    `attribute vec4 aM, aState, aLean; uniform vec3 uPivot[10]; ${SIZE} void main(){ vec3 p = at0(); vec3 n = normal; int k = int(aM.y + .5); ${TURN[kind]} gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.); }`;
  /** one drawing for everybody who has the same. extra: [name, how many numbers] for each of them */
  const many = (scene, parts, index, mat, n, extra, dark) => {
    const g = new T.BufferGeometry();
    for (const [k, a] of Object.entries(parts)) g.setAttribute(k, a);
    g.setIndex(index.isBufferAttribute ? index : new T.BufferAttribute(index, 1));
    const m = new T.InstancedMesh(g, mat, n);
    m.with = {};
    for (const [k, s] of extra) {
      const a = new T.InstancedBufferAttribute(new Float32Array(n * s), s);
      a.setUsage(T.DynamicDrawUsage);
      g.setAttribute(k, a);
      m.with[k] = a;
    }
    m.instanceMatrix.setUsage(T.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    m.visible = false;
    scene.add(m);
    if (dark) W.casts(m, false, dark);
    return m;
  };
  const put = (m, o, values) => {
    if (m.count >= m.instanceMatrix.count) return;
    const i = m.count;
    m.count += 1;
    m.instanceMatrix.array.set(o.m.elements, i * 16);
    for (const [k, v] of Object.entries(values)) if (m.with[k]) m.with[k].array.set(v, i * m.with[k].itemSize);
  };
  /** on a telephone, the shadow of the one that is near is drawn with fewer triangles than itself. The last one of the list is mine: the same points, drawn once, with a shadow of its own */
  const lods = (d, scene, parts, mat, n, extra, dark, fine) => {
    const I = {};
    const tris = (l) => (I[l] = I[l] || new T.BufferAttribute(d.get(l, Uint16Array), 1));
    const l = ['near', 'mid', 'far'].map((k) => {
      const thin = k === 'near' && !fine;
      const body = many(scene, parts, tris(k), mat, n, extra, thin ? null : dark);
      if (!thin) return { body };
      const shade = many(scene, parts, tris('mid'), mat, n, extra, dark);
      shade.layers.set(2);
      return { body, shade };
    });
    l.push({ body: W.own(many(scene, parts, tris('near'), mat, 1, extra, dark)) });
    return l;
  };
  /** how dark a corner is was worked out once, with everything at rest. What turns would carry that shadow round with it: there, it is the same all around its axle. m: material, part, dark, 0 */
  const evenly = (d, kind) => {
    const m = d.get('m', Uint8Array).slice();
    const p = d.get('p', Int16Array);
    const turns = kind === 'car' ? [1, 2, 3, 4] : [1, 2];
    const at = (i, k) => d.lo[k] + ((p[i * 4 + k] + 32768) / 65535) * (d.hi[k] - d.lo[k]);
    const ring = new Map();
    const key = (i) => {
      const k = m[i * 4 + 1];
      const [a, b, c] = kind === 'car' || k === 2 ? [1, 2, 0] : [0, 2, 1];
      return `${k}|${m[i * 4]}|${Math.round(Math.hypot(at(i, a), at(i, b)) * 45)}|${Math.round(at(i, c) * 45)}`;
    };
    const n = m.length / 4;
    const mine = (i) => turns.includes(m[i * 4 + 1]) && m[i * 4] !== BLUR && m[i * 4] !== HALO;
    for (let i = 0; i < n; i += 1)
      if (mine(i)) {
        const k = key(i);
        const o = ring.get(k) || ring.set(k, [0, 0]).get(k);
        o[0] += m[i * 4 + 2];
        o[1] += 1;
      }
    for (let i = 0; i < n; i += 1)
      if (mine(i)) {
        const o = ring.get(key(i));
        m[i * 4 + 2] = o[0] / o[1];
      }
    return m;
  };
  const EACH = [
    ['aState', 4],
    ['aHue', 3],
    ['aHide', 3],
    ['aLean', 4],
  ];
  async function machine(kind, scene, fine, n) {
    const d = await read(fine ? `${kind}.bin` : `${kind}-s.bin`);
    const parts = {
      position: new T.BufferAttribute(d.get('p', Int16Array), 4),
      normal: new T.BufferAttribute(d.get('n', Int8Array), 4, true),
      aM: new T.BufferAttribute(evenly(d, kind), 4),
    };
    const size = {
      uLo: { value: new V3(...d.lo) },
      uSpan: { value: new V3(d.hi[0] - d.lo[0], d.hi[1] - d.lo[1], d.hi[2] - d.lo[2]) },
      uPivot: { value: Array.from({ length: 10 }, (_, i) => new V3(...(d.pivots[i] || [0, 0, 0]))) },
    };
    const mat = W.shader({
      side: T.DoubleSide,
      uniforms: W.litWith({ ...size, ...table(), ...M.panel, ...(kind === 'copter' ? { tMap: { value: W.tMap } } : {}) }),
      vertexShader: LOOK(kind),
      fragmentShader: SHINE(W.taps || 4, kind),
    });
    const pane = W.shader({
      side: T.DoubleSide,
      transparent: true,
      depthWrite: false,
      uniforms: W.litWith({ ...size, uDark: { value: kind === 'car' ? 0.42 : 0.34 } }),
      vertexShader: LOOK(kind),
      fragmentShader: GLASS,
    });
    Object.assign(pane, { blending: 5 /* CustomBlending */, blendSrc: 201, blendDst: 205 });
    /* one, and one less what covers */ const dark = W.shadeOf.dark({ uniforms: size, vertexShader: DARK(kind), fragmentShader: GONE });
    const lod = lods(d, scene, parts, mat, n, EACH, dark, fine);
    const panes = {};
    for (const [i, l] of ['near', 'mid', 'far', 'near'].entries())
      if (d.many(`${l}-g`)) {
        panes[l] = panes[l] || new T.BufferAttribute(d.get(`${l}-g`, Uint16Array), 1);
        lod[i].glass = many(scene, parts, panes[l], pane, i < 3 ? n : 1, EACH);
        lod[i].glass.renderOrder = 6;
      }
    return { kind, d, lod, size, pane, dark: pane.uniforms.uDark.value };
  }

  // ---------------- the horse ----------------
  let H = null;
  const G = new Float32Array(64 * 12);
  async function horse(scene, fine, n) {
    const [d, map, relief] = await Promise.all([
      read('horse.bin'),
      image('horse.webp', true, fine),
      image(fine ? 'horse-n.webp' : 'horse-ns.webp', false, fine),
    ]);
    const N = d.names.length;
    const rows = n + 1;
    const bones = new Float32Array(N * 3 * rows * 4);
    const t = new T.DataTexture(bones, N * 3, rows, T.RGBAFormat, 1015);
    t.needsUpdate = true;
    const at = d.get('T', Float32Array);
    const up = d.get('P', Int8Array);
    const rest = new Float32Array(N * 3);
    for (let b = 0; b < N; b += 1) for (let i = 0; i < 3; i += 1) rest[b * 3 + i] = at[b * 3 + i] + (up[b] < 0 ? 0 : rest[up[b] * 3 + i]);
    const B = {};
    d.names.forEach((k, i) => {
      B[k] = i;
    });
    const clips = {};
    d.clips.forEach((c, i) => {
      clips[c.name] = { ...c, len: c.n / c.fps, q: d.get(`q${i}`, Int16Array), r: d.get(`r${i}`, Float32Array) };
    });
    const BONE = `attribute vec4 aB, aW; attribute float aRow; uniform highp sampler2D tBones; ${SIZE} mat4 boneAt(float i) { ivec2 q = ivec2(int(i + .5) * 3, int(aRow + .5)); vec4 a = texelFetch(tBones, q, 0); vec4 b = texelFetch(tBones, q + ivec2(1, 0), 0); vec4 c = texelFetch(tBones, q + ivec2(2, 0), 0); return mat4(a.x, b.x, c.x, 0., a.y, b.y, c.y, 0., a.z, b.z, c.z, 0., a.w, b.w, c.w, 1.); }`;
    const SUM =
      'mat4 mB = boneAt(aB.x) * aW.x; if (aW.y > 0.) mB += boneAt(aB.y) * aW.y; if (aW.z > 0.) mB += boneAt(aB.z) * aW.z; if (aW.w > 0.) mB += boneAt(aB.w) * aW.w; vec3 p = (mB * vec4(at0(), 1.)).xyz;';
    const size = (x) => ({
      uLo: { value: new V3(...x.lo) },
      uSpan: { value: new V3(x.hi[0] - x.lo[0], x.hi[1] - x.lo[1], x.hi[2] - x.lo[2]) },
      tBones: { value: t },
    });
    const me = size(d);
    const coat = W.shader({
      side: T.DoubleSide,
      uniforms: W.litWith({ ...me, map: { value: map }, tRelief: { value: relief } }),
      vertexShader: `${BONE} attribute vec3 aHue; varying vec3 vAt, vN, vHue; varying vec2 vU; varying float vRise; void main(){ ${SUM} vRise = p.y; vHue = aHue; vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.); vAt = w.xyz; vN = mat3(modelMatrix) * mat3(instanceMatrix) * mat3(mB) * normal; vU = uv; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `varying vec3 vAt, vN, vHue; varying vec2 vU; varying float vRise; uniform sampler2D map, tRelief; ${W.lit(W.taps || 4)}
      void main(){ vec3 m = texture(map, vU).rgb; vec3 base = m * vHue; vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; vec3 g = normalize(vN); if (!gl_FrontFacing) g = -g; vec2 t = (texture(tRelief, vU).xy * 2. - 1.); vec2 gx = dFdx(vU); vec2 gy = dFdy(vU); vec3 a1 = cross(dFdy(vAt), g); vec3 a2 = cross(g, dFdx(vAt)); vec3 tx = a1 * gx.x + a2 * gy.x; vec3 ty = a1 * gx.y + a2 * gy.y; float k = inversesqrt(max(max(dot(tx, tx), dot(ty, ty)), 1e-20)); vec3 n = normalize((tx * t.x + ty * t.y) * k + g * sqrt(max(.05, 1. - dot(t, t))));
        float seen = seenAt(vAt, vec3(0., g.y * .2, 0.), vRise) * mix(.6, 1., smoothstep(0., .7, vRise)); vec3 c = lookAt(base, n, g, v, .52, 0., 1., seen, vAt, vRise); float nv = clamp(dot(n, v), 0., 1.); float s = sunAt(vAt, g); c += (base * .5 + .02) * pow(1. - nv, 3.) * (uSunC * s * .10 * max(0., .35 + dot(n, uSunD)) + airAt(n) * uEnv.x * .55 * seen); /* the ends of the hair hold the light */ gl_FragColor = vec4(hazeOn(c, dist), 1.); }`,
    });
    const dark = W.shadeOf.dark({
      uniforms: me,
      vertexShader: `${BONE} void main(){ ${SUM} gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.); }`,
      fragmentShader: GONE,
    });
    const parts = {
      position: new T.BufferAttribute(d.get('p', Int16Array), 4),
      normal: new T.BufferAttribute(d.get('n', Int8Array), 4, true),
      uv: new T.BufferAttribute(d.get('u', Uint16Array), 2, true),
      aB: new T.BufferAttribute(d.get('j', Uint8Array), 4),
      aW: new T.BufferAttribute(d.get('w', Uint8Array), 4, true),
    };
    const lod = lods(
      d,
      scene,
      parts,
      coat,
      n,
      [
        ['aRow', 1],
        ['aHue', 3],
      ],
      dark,
      fine
    );
    if (d.tack) {
      const k = d.tack;
      const its = size(k);
      const kit = W.shader({
        side: T.DoubleSide,
        uniforms: W.litWith({ ...its, ...table() }),
        vertexShader: `${BONE} attribute vec4 aM; attribute vec3 aHue, aHide; varying vec3 vAt, vN, vHue, vHide, vIn; varying float vRise; varying vec3 vWhat; void main(){ ${SUM} vIn = p; vRise = p.y; vHue = aHue; vHide = aHide; vWhat = vec3(aM.x, aM.z / 255., 0.); vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.); vAt = w.xyz; vN = mat3(modelMatrix) * mat3(instanceMatrix) * mat3(mB) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: SHINE(W.taps || 4),
      });
      const tack = {
        position: new T.BufferAttribute(d.get('tp', Int16Array), 4),
        normal: new T.BufferAttribute(d.get('tn', Int8Array), 4, true),
        aM: new T.BufferAttribute(d.get('tm', Uint8Array), 4),
        aB: new T.BufferAttribute(d.get('tj', Uint8Array), 4),
        aW: new T.BufferAttribute(d.get('tw', Uint8Array), 4, true),
      };
      const dk = W.shadeOf.dark({
        uniforms: its,
        vertexShader: `${BONE} void main(){ ${SUM} gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.); }`,
        fragmentShader: GONE,
      });
      lod[0].tack = many(
        scene,
        tack,
        d.get(fine ? 'ti' : 'tl', Uint16Array),
        kit,
        n,
        [
          ['aRow', 1],
          ['aHue', 3],
          ['aHide', 3],
        ],
        dk
      );
      lod[1].tack = many(scene, tack, d.get('tl', Uint16Array), kit, n, [
        ['aRow', 1],
        ['aHue', 3],
        ['aHide', 3],
      ]);
      lod[3].tack = W.own(
        many(
          scene,
          tack,
          d.get(fine ? 'ti' : 'tl', Uint16Array),
          kit,
          1,
          [
            ['aRow', 1],
            ['aHue', 3],
            ['aHide', 3],
          ],
          dk
        )
      );
    }
    H = { kind: 'horse', d, lod, N, B, rest, at, up, clips, bones, tex: t, line: 0, free: [] };
    return H;
  }
  const quat = (ax, a, o) => {
    const s = Math.sin(a / 2);
    o[0] = ax === 0 ? s : 0;
    o[1] = ax === 1 ? s : 0;
    o[2] = ax === 2 ? s : 0;
    o[3] = Math.cos(a / 2);
    return o;
  };
  const mulQ = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  /** where the bones of a horse are now: its gesture, the one before while it changes, and what the way asks for */
  function pose(o) {
    const { N, at, up, rest, bones } = H;
    const c = o.clip;
    const x = ((((o.time / c.len) % 1) + 1) % 1) * c.n;
    const w = o.fade;
    const old = w < 1 ? o.prev : null;
    const y = old ? ((((o.was / old.len) % 1) + 1) % 1) * old.n : 0;
    const q = [0, 0, 0, 1];
    const line = o.row * N * 12;
    const turn = (k, b, z, s) => {
      const i = Math.floor(z) % k.n;
      const j = (i + 1) % k.n;
      const u = z - Math.floor(z);
      const a = (i * N + b) * 4;
      const e = (j * N + b) * 4;
      const v = k.q;
      const d = v[a] * v[e] + v[a + 1] * v[e + 1] + v[a + 2] * v[e + 2] + v[a + 3] * v[e + 3] < 0 ? -u : u;
      for (let r = 0; r < 4; r += 1) s[r] = v[a + r] * (1 - u) + v[e + r] * d;
    };
    const p1 = [0, 0, 0, 0];
    const root = (k, z, r) => {
      const i = Math.floor(z) % k.n;
      const j = (i + 1) % k.n;
      return lerp(k.r[i * 3 + r], k.r[j * 3 + r], z - Math.floor(z));
    };
    for (let b = 0; b < N; b += 1) {
      turn(c, b, x, q);
      if (old) {
        turn(old, b, y, p1);
        const s = q[0] * p1[0] + q[1] * p1[1] + q[2] * p1[2] + q[3] * p1[3] < 0 ? w - 1 : 1 - w;
        for (let r = 0; r < 4; r += 1) q[r] = q[r] * w + p1[r] * s;
      }
      let l = 1 / Math.hypot(q[0], q[1], q[2], q[3]);
      let a = q[0] * l;
      let e = q[1] * l;
      let f = q[2] * l;
      let h = q[3] * l;
      const more = o.add.get(b);
      if (more) {
        [a, e, f, h] = mulQ(more, [a, e, f, h]);
        l = 1;
      }
      let tx = at[b * 3];
      let ty = at[b * 3 + 1];
      let tz = at[b * 3 + 2];
      if (!b) {
        const g = (k, z, r) => (k.name === 'jump' && r === 1 ? k.r[1] : root(k, z, r));
        tx = g(c, x, 0);
        ty = g(c, x, 1);
        tz = g(c, x, 2);
        if (old) {
          tx = lerp(g(old, y, 0), tx, w);
          ty = lerp(g(old, y, 1), ty, w);
          tz = lerp(g(old, y, 2), tz, w);
        }
      }
      const r0 = 1 - 2 * (e * e + f * f);
      const r1 = 2 * (a * e - h * f);
      const r2 = 2 * (a * f + h * e);
      const r3 = 2 * (a * e + h * f);
      const r4 = 1 - 2 * (a * a + f * f);
      const r5 = 2 * (e * f - h * a);
      const r6 = 2 * (a * f - h * e);
      const r7 = 2 * (e * f + h * a);
      const r8 = 1 - 2 * (a * a + e * e);
      const g = b * 12;
      const u = up[b] * 12;
      if (u < 0) {
        G[g] = r0;
        G[g + 1] = r1;
        G[g + 2] = r2;
        G[g + 3] = tx;
        G[g + 4] = r3;
        G[g + 5] = r4;
        G[g + 6] = r5;
        G[g + 7] = ty;
        G[g + 8] = r6;
        G[g + 9] = r7;
        G[g + 10] = r8;
        G[g + 11] = tz;
      } else
        for (let r = 0; r < 12; r += 4) {
          const m0 = G[u + r];
          const m1 = G[u + r + 1];
          const m2 = G[u + r + 2];
          G[g + r] = m0 * r0 + m1 * r3 + m2 * r6;
          G[g + r + 1] = m0 * r1 + m1 * r4 + m2 * r7;
          G[g + r + 2] = m0 * r2 + m1 * r5 + m2 * r8;
          G[g + r + 3] = m0 * tx + m1 * ty + m2 * tz + G[u + r + 3];
        }
      const s = line + g;
      for (let r = 0; r < 12; r += 4) {
        const m0 = G[g + r];
        const m1 = G[g + r + 1];
        const m2 = G[g + r + 2];
        bones[s + r] = m0;
        bones[s + r + 1] = m1;
        bones[s + r + 2] = m2;
        bones[s + r + 3] = G[g + r + 3] - m0 * rest[b * 3] - m1 * rest[b * 3 + 1] - m2 * rest[b * 3 + 2];
      }
    }
    // where the saddle is, and the bit in the mouth
    const take = (b, p, out) => {
      const g = b * 12;
      const px = p[0] - rest[b * 3];
      const py = p[1] - rest[b * 3 + 1];
      const pz = p[2] - rest[b * 3 + 2];
      out.set(
        G[g],
        G[g + 1],
        G[g + 2],
        G[g] * px + G[g + 1] * py + G[g + 2] * pz + G[g + 3],
        G[g + 4],
        G[g + 5],
        G[g + 6],
        G[g + 4] * px + G[g + 5] * py + G[g + 6] * pz + G[g + 7],
        G[g + 8],
        G[g + 9],
        G[g + 10],
        G[g + 8] * px + G[g + 9] * py + G[g + 10] * pz + G[g + 11],
        0,
        0,
        0,
        1
      );
      return out;
    };
    take(H.B.spine_04, H.d.seat || [0, 1.44, 0.06], o.seat);
    if (o.first && o.bit)
      for (const [i, s] of [1, -1].entries()) {
        const m = take(H.B.head, H.d.bit ? [H.d.bit[0] * s, H.d.bit[1], H.d.bit[2]] : [0.07 * s, 1.5, 1.2], o.tmp);
        o.bit[i].setFromMatrixPosition(m);
      }
  }
  const play = (o, name, fade = 0.28, phase = false) => {
    const c = H.clips[name];
    if (o.clip === c) return;
    o.prev = o.clip;
    o.was = o.time;
    o.clip = c;
    o.time = phase && o.prev ? (o.was / o.prev.len) * c.len : 0;
    o.fade = 0;
    o.quick = 1 / fade;
  };

  // ---------------- one of them, for somebody ----------------
  const RED = '#c60a0d';
  /** the colours one can have: those of the coins of the shop */ M.hues = {
    emerald: '#0c7a45',
    ruby: '#8f0a24',
    sapphire: '#0f3fc4',
    amethyst: '#5a22b8',
    obsidian: '#0b0c10',
  };
  const hueOf = (kind, k) => linear(M.hues[k] || (kind === 'horse' ? '#13233f' : kind === 'copter' ? '#0b1a33' : RED));
  const all = (M.all = []);
  /** what each one can do. most: metres a second, at ease and in a hurry; bend: the shortest way round, slow: how it turns when it hardly moves, grip: how fast in a bend; r: the room it takes, wide: half of its width; zoom, eye, tilt: from where one looks */
  /** where the engine of the car changes gear, in metres a second (sound.js sings the same) */ const GEARS = (M.gears = [
    0, 9, 16, 23, 30, 40,
  ]);
  M.can = {
    horse: {
      most: [8.6, 17],
      push: 1.6,
      stop: 2.4,
      bend: 2.4,
      slow: 3.4,
      agile: 2.5,
      grip: 19,
      wide: 0.75,
      r: 1.5,
      zoom: 7.4,
      eye: 1.85,
      tilt: 0.17,
      hop: 6.4,
      tail: 0.95,
      follow: 1.9,
    },
    car: {
      most: [17, 36],
      push: 0.95,
      stop: 2,
      bend: 5.2,
      slow: 0,
      agile: 2,
      grip: 24,
      wide: 1.25,
      r: 2.1,
      zoom: 8.4,
      eye: 1.15,
      tilt: 0.16,
      hop: 0,
      tail: 2.3,
      follow: 2.3,
    },
    copter: {
      most: [20, 42],
      push: 0.75,
      stop: 1,
      bend: 0,
      agile: 1.5,
      wide: 0,
      r: 5,
      zoom: 17.5,
      eye: 2.1,
      tilt: 0.2,
      hop: 0,
      tail: 3,
      follow: 1.5,
      flies: true,
    },
    coin: {
      most: [15, 30],
      push: 2.2,
      stop: 3.4,
      bend: 0,
      agile: 3.2,
      wide: 0,
      r: 1.1,
      zoom: 8.2,
      eye: 1.4,
      hop: 7.4,
      tail: 0.9,
      follow: 1.5,
    },
  };
  let place = null;
  const coming = new Map();
  M.start = (scene, { fine, seats }) => {
    place = { scene, fine, seats };
  };
  /** fetched the first time that somebody rides one */
  M.need = (kind) => {
    if (kind === 'coin' || !place) return Promise.resolve(null);
    if (!coming.has(kind))
      coming.set(
        kind,
        (kind === 'horse' ? horse(place.scene, place.fine, place.seats) : machine(kind, place.scene, place.fine, place.seats))
          .then((k) => {
            M.kinds.set(kind, k);
            W.stale = true;
            return k;
          })
          .catch((e) => {
            coming.delete(kind);
            throw e;
          })
      );
    return coming.get(kind);
  };
  M.make = (kind, { first = false, hue = null } = {}) => {
    const k = M.kinds.get(kind);
    if (!k) return null;
    const o = {
      kind,
      k,
      first,
      shown: true,
      m: new T.Matrix4(),
      seat: new T.Matrix4(),
      tmp: new T.Matrix4(),
      state: [0, 0, 0, 0],
      lean: [0, 0, 0, 0],
      hue: hueOf(kind, hue),
      hide: linear(kind === 'horse' ? '#3a1d10' : kind === 'copter' ? '#e9dcc4' : '#8a1016'),
      v: 0,
      turn: 0,
      was2: 0,
      add: new Map(),
      t: Math.random() * 9,
    };
    if (kind === 'horse') {
      const row = k.free.length ? k.free.pop() : k.line < place.seats + 1 ? k.line++ : -1;
      if (row < 0) return null;
      Object.assign(o, {
        row,
        clip: k.clips.idle,
        time: Math.random() * 2,
        fade: 1,
        prev: null,
        was: 0,
        coat: [1, 1, 1],
        bit: first ? [new V3(), new V3()] : null,
      });
      pose(o);
    }
    all.push(o);
    return o;
  };
  M.paint = (o, hue) => {
    if (o) o.hue = hueOf(o.kind, hue);
  };
  M.drop = (o) => {
    const i = all.indexOf(o);
    if (i < 0) return;
    all.splice(i, 1);
    if (o.kind === 'horse') o.k.free.push(o.row);
  };

  const E = new T.Object3D();
  E.rotation.order = 'YXZ';
  const u0 = new V3();
  const soft = (k, dt) => 1 - Math.exp(-dt * k);
  const bend = (ax, a) => quat(ax, a, [0, 0, 0, 1]);
  /** one step. at: x, y (the ground), z, a (which way), v (how fast), turn (how fast it turns), up (above the ground), pitch and roll of the ground */
  M.step = (o, at, dt) => {
    o.t += dt;
    const { v } = at;
    o.turn = lerp(o.turn, at.turn, soft(6, dt));
    const gain = (v - o.v) / Math.max(dt, 1e-3);
    o.v = v;
    o.gain = lerp(o.gain || 0, clamp(gain, -14, 14), soft(5, dt));
    let y = at.y;
    let pitch = at.pitch || 0;
    let roll = at.roll || 0;
    const k = 1.08;
    if (o.kind === 'horse') {
      const C = H.clips;
      const air = at.up > 0.03;
      if (air && !o.air) play(o, 'jump', 0.12);
      if (!air && o.air) play(o, v > 10.5 ? 'run' : v > 3.6 ? 'canter' : 'walk', 0.16);
      o.air = air;
      const now = o.clip.name;
      if (!air) {
        const to = v < 0.35 ? 'idle' : v < (now === 'walk' ? 4.3 : 3.6) ? 'walk' : v < (now === 'run' ? 10.4 : 11.6) ? 'canter' : 'run';
        if (to !== now) play(o, to, to === 'idle' || now === 'idle' ? 0.35 : 0.24, to !== 'idle' && now !== 'idle');
        const g = o.clip;
        o.time += dt * (g.speed ? clamp(v / (g.speed * k), g.name === 'walk' ? 0.55 : 0.82, g.name === 'run' ? 1.12 : 1.3) : 1);
      } else o.time = clamp(at.rise === undefined ? 0.5 : at.rise) * C.jump.len * 0.98;
      if (o.fade < 1) {
        o.fade = Math.min(1, o.fade + dt * o.quick);
        o.was += dt;
        if (o.fade === 1) o.prev = null;
      }
      const { B } = o.k;
      const u = clamp(o.turn / 2.4, -1, 1);
      const f = clamp(v / 14);
      const w = Math.sin(o.t * 1.7) * 0.03;
      for (const [b, a] of [
        ['neck_02', 0.11],
        ['neck1', 0.12],
        ['neck2', 0.1],
        ['head', 0.1],
        ['spine_04', 0.045],
        ['chest', 0.05],
      ])
        o.add.set(B[b], bend(1, u * a));
      for (const [i, b] of ['tail1', 'tail2', 'tail3', 'tail_06', 'tail4', 'tail_08'].entries())
        o.add.set(
          B[b],
          mulQ(
            bend(1, -u * 0.12 + Math.sin(o.t * (2.1 + f * 3) - i * 0.7) * (0.05 + f * 0.05)),
            bend(0, -f * 0.09 + Math.sin(o.t * 1.3 - i * 0.6) * 0.03)
          )
        );
      o.add.set(B.neck_01, bend(0, f * 0.16 + w));
      roll += -u * f * 0.2;
      if (at.near !== false || (W.frame + o.row) % 3 === 0) pose(o);
    } else if (o.kind === 'car') {
      o.state[0] = (o.state[0] + (v * dt) / (0.384 * k)) % (TAU * 40);
      const s = Math.abs(v) > 0.8 ? Math.atan((2.8 * o.turn) / v) : (at.want || 0) * 0.42;
      o.state[1] = lerp(o.state[1], clamp(s * 1.25, -0.56, 0.56), soft(9, dt));
      o.state[2] = lerp(o.state[2], o.gain < -2.2 || (Math.abs(v) < 0.4 && !at.push) ? 3.4 : 1, soft(14, dt));
      o.lean[0] = lerp(o.lean[0], clamp(o.gain * 0.0036, -0.034, 0.03), soft(7, dt));
      o.lean[1] = lerp(o.lean[1], clamp(o.turn * v * 0.0021, -0.05, 0.05), soft(7, dt));
      if (o.first) {
        const a = Math.abs(v);
        let g = 0;
        while (g < GEARS.length - 2 && a > GEARS[g + 1]) g += 1;
        M.panel.uFly.value.w = lerp(
          M.panel.uFly.value.w,
          a < 0.5 ? 0.12 + (at.push || 0) * 0.25 : 0.28 + 0.7 * clamp((a - GEARS[g]) / (GEARS[g + 1] - GEARS[g])),
          soft(12, dt)
        );
        M.panel.uAir.value.w = v;
        M.panel.uAsk.value.x = a < 0.5 ? 0 : g + 1;
      }
    } else {
      const h = at.up;
      const { real } = at;
      /* mine: what fly.js worked out. The others: guessed from the way they go */ const live = o.spin === undefined ? 0 : o.spin;
      const want = at.on === false ? 0 : 1;
      o.spin = real ? real.spin : lerp(live, want, soft(want ? 0.9 : 0.5, dt));
      o.state[2] = o.spin;
      o.state[0] = (o.state[0] + dt * 27 * o.spin) % TAU;
      o.state[1] = (o.state[1] + dt * 61 * o.spin) % TAU;
      o.lean[0] = lerp(o.lean[0], (real ? !real.on : h > 0.2) ? 1.6 : 0.1, soft(2, dt));
      if (real) {
        const k2 = soft(9, dt);
        o.lean[1] = lerp(o.lean[1], real.is * 0.2, k2);
        o.lean[2] = lerp(o.lean[2], real.il * 0.2, k2);
        o.lean[3] = lerp(o.lean[3], real.iu * 0.24, k2);
        M.panel.uFly.value.set(real.p, real.q, at.a, real.spin);
        M.panel.uAir.value.set(at.x, at.z, at.up, real.v || 0);
        M.panel.uAsk.value.set(o.lean[1] * 5, o.lean[2] * 5, o.lean[3] * 4.2, 0);
        pitch = real.p;
        roll = real.q;
        const s = (real.on ? 0 : 1) * o.spin;
        pitch += s * Math.sin(o.t * 1.3) * 0.006;
        roll += s * Math.sin(o.t * 1.7 + 1) * 0.007;
        o.hang = lerp(o.hang || 0, real.on ? 0 : 1.9, soft(3, dt));
      } else {
        const f = clamp(v / 44);
        const air = clamp(h / 2);
        pitch = pitch * (1 - air) + air * (0.03 + f * 0.15 + clamp(o.gain * 0.011, -0.13, 0.13));
        roll = roll * (1 - air) - air * clamp(o.turn * (0.1 + v * 0.013), -0.45, 0.45);
        y += air * Math.sin(o.t * 1.1) * 0.12;
      }
    }
    o.state[3] = at.up;
    E.rotation.set(pitch, at.a, roll);
    o.pitch = pitch;
    o.roll = roll;
    E.position.set(at.x, y + at.up, at.z);
    if (o.hang) {
      /* it turns around its middle, not around its skids */ u0.set(0, o.hang, 0).applyEuler(E.rotation);
      E.position.x -= u0.x;
      E.position.y += o.hang - u0.y;
      E.position.z -= u0.z;
    }
    E.scale.setScalar(k * (at.size === undefined ? 1 : at.size));
    E.updateMatrix();
    o.m.copy(E.matrix);
    return o;
  };
  // ---------------- who sits on it ----------------
  const F = W.folk;
  const limb = (top, low, end) => ({ top, low, end, at: [0, 0, 0], pole: [0, 0, 1], to: [0, 0, 0], palm: [0, 0, 0] });
  const u1 = new V3();
  const q1 = new T.Quaternion();
  const q2 = new T.Quaternion();
  const m1 = new T.Matrix4();
  const one = new V3(1, 1, 1);
  const X = new V3(1, 0, 0);
  /** the hips, the hands and the feet of each: where they are on it, and to which side the elbows and the knees look (the left ones; the right ones are the same in a mirror) */
  const SIT = {
    horse: { hips: [0, 0.098, -0.015], lean: 0.07 },
    car: {
      hips: [0, 0.185, 0.62],
      tilt: -0.44,
      lean: 0.12,
      hand: [0.165, 0.03, -0.07] /* from the middle of the wheel */,
      foot: [0.1, 0.24, 1.34],
    },
    copter: { hips: [-0.4, 1.17, 0.82], tilt: -0.14, lean: 0.02, foot: [0.13, 0.9, 1.6] },
  };
  /** p, somebody of the town (people.js), rides o */
  M.sit = (o, p, dt) => {
    const B = F.bones;
    const r = (ax, x) => F.turnTo(ax, x);
    if (!p.limbs || p.rides !== o.kind) {
      p.rides = o.kind;
      p.plant = false;
      const l = [
        limb(B.LUpperArm, B.LForearm, B.LHand),
        limb(B.RUpperArm, B.RForearm, B.RHand),
        limb(B.LThigh, B.LCalf, B.LFoot),
        limb(B.RThigh, B.RCalf, B.RFoot),
      ];
      p.l4 = l;
      p.limbs = new Map();
      for (const x of l) for (const b of [x.top, x.low, x.end]) p.limbs.set(b, x);
      p.add = new Map();
      for (const s of 'LR')
        for (const f of [1, 2, 3, 4]) for (const k of ['', 1, 2]) p.add.set(B[`${s}Finger${f}${k}`], r(2, k ? -0.95 : -0.75));
    }
    const a = p.add;
    const s = SIT[o.kind];
    const [LH, RH, LF, RF] = p.l4;
    const u = clamp(o.turn / 2.4, -1, 1);
    const fast = o.kind === 'horse' ? clamp((o.v - 6) / 8) : 0;
    p.up2 = lerp(p.up2 || 0, fast, 1 - Math.exp(-dt * 2.5));
    const h = p.up2;
    let lean = s.lean + h * 0.42;
    if (o.kind === 'horse') {
      u1.setFromMatrixPosition(o.seat);
      q1.setFromRotationMatrix(o.seat);
      q2.identity().slerp(q1, 0.45);
      u1.x += s.hips[0];
      u1.y += s.hips[1] + h * 0.055;
      u1.z += s.hips[2] + h * 0.04;
    } else {
      u1.set(...s.hips);
      q2.setFromAxisAngle(X, s.tilt);
      if (o.kind === 'copter') lean += clamp(o.v / 90, 0, 0.3);
    }
    m1.compose(u1, q2, one);
    p.m.multiplyMatrices(o.m, m1);
    p.shown = o.shown;
    m1.invert();
    const to = (L, x, y, z, i, j, k) => {
      u1.set(x, y, z).applyMatrix4(m1);
      L.at[0] = u1.x;
      L.at[1] = u1.y;
      L.at[2] = u1.z;
      L.pole[0] = i;
      L.pole[1] = j;
      L.pole[2] = k;
    };
    if (o.kind === 'horse') {
      const d = H.d;
      for (const [L, w] of [
        [LF, 1],
        [RF, -1],
      ]) {
        u1.set(d.foot[0] * w - d.seat[0], d.foot[1] - d.seat[1] + 0.085, d.foot[2] - d.seat[2] - 0.075).applyMatrix4(o.seat);
        to(L, u1.x, u1.y, u1.z, w * 0.55, 0.35, 1);
      }
      for (const [L, w] of [
        [LH, 1],
        [RH, -1],
      ]) {
        u1.set(w * 0.07 - u * 0.05, 0.235 + h * 0.03, 0.27 + h * 0.17 + Math.sin((o.time * 2 * PI) / o.clip.len) * 0.02).applyMatrix4(
          o.seat
        );
        to(L, u1.x, u1.y, u1.z, w * 0.6, -1, -0.5);
      }
    } else {
      for (const [L, w] of [
        [LF, 1],
        [RF, -1],
      ])
        to(L, s.hips[0] + s.foot[0] * w, s.foot[1], s.foot[2], w * 0.25, 1, 0.2);
      if (o.kind === 'car') {
        /* the hands go round with the wheel, which leans */ const c = Math.cos(o.state[1] * 1.6);
        const n = Math.sin(o.state[1] * 1.6);
        const [hx, hy, hz] = s.hand;
        for (const [L, w] of [
          [LH, 1],
          [RH, -1],
        ]) {
          const x = hx * w;
          const d = (0.333 * hy - 0.943 * hz) * (1 - c);
          to(
            L,
            x * c + (0.333 * hz + 0.943 * hy) * n,
            0.634 + hy * c - 0.943 * x * n + 0.333 * d,
            0.9585 + hz * c - 0.333 * x * n - 0.943 * d,
            w,
            -0.7,
            -0.2
          );
        }
      } else {
        to(LH, -0.12, 1.1 + o.lean[3] * 0.31, 1.03 - o.lean[3] * 0.2, 0.8, -1, -0.4);
        to(RH, -0.4 - o.lean[1] * 0.47, 1.27, 1.22 + o.lean[2] * 0.47, -0.8, -1, -0.2);
      }
    }
    a.set(B.Spine, r(2, lean * 0.4));
    a.set(B.Spine1, F.mulQ(r(2, lean * 0.35), r(1, -u * 0.07)));
    a.set(B.Spine2, F.mulQ(r(2, lean * 0.25), r(1, -u * 0.07)));
    p.look = clamp(u * 0.5, -0.5, 0.5);
    p.nod = -(lean + (s.tilt || 0)) * 0.6 - 0.03;
    p.turned = true;
    return p;
  };
  /** whoever gets down stands again */
  M.off = (p) => {
    if (p) {
      p.limbs = null;
      p.rides = null;
      p.add = new Map();
    }
  };
  // the reins: from the mouth of the horse to each hand
  let reins = null;
  const strap = () => {
    const n = 12;
    const P = [];
    const I = [];
    for (let i = 0; i <= n; i += 1) for (let j = 0; j < 5; j += 1) P.push(i / n, Math.cos((j / 5) * TAU), Math.sin((j / 5) * TAU));
    for (let i = 0; i < n; i += 1)
      for (let j = 0; j < 5; j += 1) {
        const a = i * 5 + j;
        const b = i * 5 + ((j + 1) % 5);
        I.push(a, b, b + 5, a, b + 5, a + 5);
      }
    const mat = W.shader({
      side: T.DoubleSide,
      uniforms: W.litWith(table()),
      vertexShader:
        'attribute vec3 aA, aC, aHide, aOut; attribute float aSag; varying vec3 vAt, vN, vHue, vHide, vIn; varying float vRise; varying vec3 vWhat; vec3 on(float t){ vec3 p = mix(aA, aC, t); float k = 4. * t * (1. - t); p.y -= aSag * k; return p + aOut * sqrt(k); } void main(){ vec3 d = normalize(on(position.x + .02) - on(position.x - .02)); vec3 s = normalize(cross(d, vec3(0., 1., 0.))); vec3 u = cross(s, d); vec3 p = on(position.x) + s * position.y * .0036 + u * position.z * .0095; vN = normalize(s * position.y * 2.6 + u * position.z); vHue = vHide = aHide; vIn = p; vRise = 1.4; vWhat = vec3(4., .85, 0.); vAt = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }',
      fragmentShader: SHINE(W.taps || 4),
    });
    return many(place.scene, { position: new T.BufferAttribute(new Float32Array(P), 3) }, new Uint16Array(I), mat, 8, [
      ['aA', 3],
      ['aC', 3],
      ['aHide', 3],
      ['aOut', 3],
      ['aSag', 1],
    ]);
  };
  const w1 = new V3();
  const w2 = new V3();
  const still = { m: new T.Matrix4() };
  const rein = (o, p) => {
    if (!reins) reins = strap();
    for (const i of [0, 1]) {
      w1.copy(o.bit[i]).applyMatrix4(o.m);
      w2.fromArray(p.l4[i].palm).applyMatrix4(p.m);
      const e = o.m.elements;
      const k = i ? -0.13 : 0.16;
      /* the hair is on the left */ put(reins, still, {
        aOut: [e[0] * k, e[1] * k, e[2] * k],
        aA: [w1.x, w1.y, w1.z],
        aC: [w2.x, w2.y, w2.z],
        aHide: o.hide,
        aSag: [0.05 + 0.03 * Math.sin(o.time * 6)],
      });
    }
  };

  // ---------------- each picture ----------------
  const eye = new V3();
  M.tick = (camera) => {
    for (const k of M.kinds.values()) {
      if (k.pane) k.pane.uniforms.uDark.value = W.within === k.kind ? 0.06 : k.dark;
      for (const l of k.lod) for (const m of Object.values(l)) if (m) m.count = 0;
    }
    if (!(W.mapped && !W.fine)) {
      camera.getWorldPosition(eye);
      const zoom = 1 / Math.tan((camera.fov * PI) / 360);
      let near = 0;
      if (reins) reins.count = 0;
      for (const o of all) {
        if (!o.shown) continue;
        if (o.bit && o.rider && o.rider.l4) rein(o, o.rider);
        const e = o.m.elements;
        const q = Math.hypot(e[12] - eye.x, e[13] - eye.y, e[14] - eye.z) / zoom;
        const i = o.first ? 3 : q < (W.fine ? 16 : 9) && near < 4 ? 0 : q < (W.fine ? 60 : 34) ? 1 : 2;
        if (!i) near += 1;
        const l = o.k.lod[i];
        if (o.kind === 'horse') {
          const h = { aRow: [o.row], aHue: o.coat };
          put(l.body, o, h);
          if (l.shade) put(l.shade, o, h);
          if (l.tack) put(l.tack, o, { aRow: [o.row], aHue: o.hue, aHide: o.hide });
        } else {
          const v = { aState: o.state, aHue: o.hue, aHide: o.hide, aLean: o.lean };
          put(l.body, o, v);
          if (l.shade) put(l.shade, o, v);
          if (l.glass) put(l.glass, o, v);
        }
      }
    }
    for (const k of M.kinds.values()) {
      for (const l of k.lod)
        for (const m of Object.values(l))
          if (m) {
            m.visible = m.count > 0;
            if (m.visible) {
              m.instanceMatrix.needsUpdate = true;
              for (const a of Object.values(m.with)) a.needsUpdate = true;
            }
          }
      if (k.tex) k.tex.needsUpdate = true;
    }
    if (reins) {
      reins.visible = reins.count > 0;
      for (const a of Object.values(reins.with)) a.needsUpdate = true;
      reins.instanceMatrix.needsUpdate = true;
    }
  };
})();
