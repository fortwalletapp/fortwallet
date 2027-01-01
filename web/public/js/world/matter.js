'use strict';
// The 3D world: what things are made of. Photographs of real stone, clay tiles, wood, plaster, grass and sand (Poly Haven, CC0: /mat/LICENSE.txt), kept in two stacks that every wall and
// every metre of ground read: one for the colours and the heights, one for the relief, the roughness and the cracks. All the walls of the town share one single drawing program: the material is a
// number in each point (kit.js, Mason), so that a telephone changes nothing between a tile and a window.
(function () {
  const W = window.FWWorld;
  const { T } = W;
  const VER = 'f37d2ee1';
  /** each photograph: how many metres it covers here, its mean colour, how rough it is (tools/world/matter.py says the last two) */
  const LAYERS = {
    stone: [2.7, [0.5647, 0.4564, 0.314], 0.83],
    cobble: [2.3, [0.3231, 0.2874, 0.2384], 0.58],
    grass: [2.6, [0.1384, 0.1651, 0.0369], 0.9],
    lime: [3.4, [0.6867, 0.624, 0.5149], 0.9],
    tile: [2.5, [0.4125, 0.1221, 0.0545], 0.91],
    white: [3, [0.7454, 0.7231, 0.6724], 0.92],
    slabs: [2.6, [0.3419, 0.3095, 0.2542], 0.81],
    fans: [2.8, [0.2874, 0.2582, 0.2159], 0.84],
    dark: [2.5, [0.2307, 0.2016, 0.162], 0.94],
    wood: [1.7, [0.2016, 0.1119, 0.0545], 0.52],
    marble: [3.4, [0.7454, 0.6724, 0.552], 0.51],
    rock: [4, [0.2874, 0.2307, 0.1651], 0.82],
    sand: [3.6, [0.6308, 0.5029, 0.314], 0.61],
    slate: [2.3, [0.1384, 0.1529, 0.1683], 0.57],
    concrete: [4.6, [0.3419, 0.3325, 0.305], 0.74],
    fine: [1.5, [0.6038, 0.6038, 0.6038], 0.54],
    bark: [1.1, [0.2705, 0.2016, 0.1329], 0.9],
    dirt: [2.4, [0.162, 0.1119, 0.0612], 0.9],
  };
  const NAMES = Object.keys(LAYERS);
  const layer = (k) => NAMES.indexOf(k);
  W.layerOf = layer;
  W.metresOf = (k) => LAYERS[k][0];
  const U = (W.matterU = { tA: { value: null }, tB: { value: null } });

  // ---------------- the two stacks ----------------
  /** size: how many points on each side of a photograph, 512 or 1024. first: when all of them are there; until then a wall has the mean colour of its material. The town begins with all of them in one
   *  picture (all.webp, 256 points each): from the sky nobody could tell. Their own files are asked for (sharpen) by whoever comes near, and only then do they take their place in the memory of the
   *  graphics card, up to sixteen times as much */
  W.matter = (renderer, { size = 512 } = {}) => {
    const gl = renderer.getContext();
    const n = NAMES.length;
    let now = 256;
    let steps = Math.log2(now) + 1;
    const fine = gl.getExtension('EXT_texture_filter_anisotropic');
    const stack = (u) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, steps, gl.RGBA8, now, now, n);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (fine) gl.texParameterf(gl.TEXTURE_2D_ARRAY, fine.TEXTURE_MAX_ANISOTROPY_EXT, W.fine ? 8 : 4);
      const o = u.value && u.value.mine === renderer ? u.value : new T.DataArrayTexture(null, 1, 1, 1);
      o.mine = renderer;
      o.minFilter = T.LinearMipmapLinearFilter;
      o.magFilter = T.LinearFilter;
      renderer.properties.get(o).__webglTexture = t;
      u.value = o;
      return t;
    };
    let A = stack(U.tA);
    let B = stack(U.tB);
    const fb = gl.createFramebuffer();
    const two = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1];
    const on = (i, k) => {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, two[0], A, k, i);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, two[1], B, k, i);
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    for (const [i, k] of NAMES.entries()) {
      const [, m, r] = LAYERS[k];
      for (let s = 0; s < steps; s += 1) {
        on(i, s);
        if (!s) gl.drawBuffers(two);
        gl.clearBufferfv(gl.COLOR, 0, [Math.sqrt(m[0]), Math.sqrt(m[1]), Math.sqrt(m[2]), 0.5]);
        gl.clearBufferfv(gl.COLOR, 1, [0.5, 0.5, r, 0.85]);
      }
    }
    // the program that puts a file back together: colour | relief across | relief up | roughness, cracks | height
    const piece = (type, text) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, `#version 300 es\nprecision highp float; precision highp int; precision highp sampler2D;\n${text}`);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(
      prog,
      piece(
        gl.VERTEX_SHADER,
        'void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }'
      )
    );
    gl.attachShader(
      prog,
      piece(
        gl.FRAGMENT_SHADER,
        `uniform sampler2D t; uniform float uLod, uN; layout(location = 0) out vec4 a; layout(location = 1) out vec4 b;
      float grey(vec2 p, vec2 at, vec2 size){ vec2 h = .5 / (vec2(uN, uN * 4.)); return textureLod(t, at + clamp(p * size, h, size - h), uLod).r; }
      void main(){ vec2 p = gl_FragCoord.xy / uN; p.y = 1. - p.y; vec2 h = vec2(.5, .5) / uN; vec3 c = textureLod(t, vec2(p.x, clamp(p.y, h.y, 1. - h.y) * .25), uLod).rgb; c = mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); vec2 q = vec2(1., .25); vec2 s = vec2(.5, .125); a = vec4(sqrt(c), grey(p, vec2(0., .875), s)); b = vec4(grey(p, vec2(0., .25), q), grey(p, vec2(0., .5), q), grey(p, vec2(0., .75), s), grey(p, vec2(.5, .75), s)); }`
      )
    );
    gl.linkProgram(prog);
    const uT = gl.getUniformLocation(prog, 't');
    const uLod = gl.getUniformLocation(prog, 'uLod');
    const uN = gl.getUniformLocation(prog, 'uN');
    const none = gl.createVertexArray();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    renderer.resetState();
    let gone = false;
    /** one file, laid in its place in both stacks, at every size */
    const lay = (i, pic, side) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, pic);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
      gl.useProgram(prog);
      gl.bindVertexArray(none);
      gl.uniform1i(uT, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      for (let s = 0; s < steps; s += 1) {
        const w = now >> s;
        on(i, s);
        if (!s) gl.drawBuffers(two);
        gl.viewport(0, 0, w, w);
        gl.uniform1f(uN, w);
        gl.uniform1f(uLod, Math.max(0, s - Math.log2(now / side)));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteTexture(t);
      renderer.resetState();
    };
    /** two larger stacks, where each photograph begins as the small one that was there */
    const larger = () => {
      const was = [A, B];
      const from = now;
      now = size;
      steps = Math.log2(now) + 1;
      A = stack(U.tA);
      B = stack(U.tB);
      const rf = gl.createFramebuffer();
      const less = Math.log2(now / from);
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rf);
      /* one stack at a time, alone in its place: with both there, some drivers wrote the relief over the colours, and a rock was purple until its own photograph came */ gl.framebufferTextureLayer(
        gl.DRAW_FRAMEBUFFER,
        two[1],
        null,
        0,
        0
      );
      gl.drawBuffers([two[0]]);
      for (const [q, old] of was.entries()) {
        for (let i = 0; i < n; i += 1)
          for (let s = 0; s < steps; s += 1) {
            const k = Math.max(0, s - less);
            gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, two[0], old, k, i);
            gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, two[0], q ? B : A, s, i);
            gl.blitFramebuffer(0, 0, from >> k, from >> k, 0, 0, now >> s, now >> s, gl.COLOR_BUFFER_BIT, gl.LINEAR);
          }
      }
      gl.drawBuffers(two);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(rf);
      for (const t of was) gl.deleteTexture(t);
      renderer.resetState();
    };
    const sky = async () => {
      try {
        const p = await W.photo(`/mat/all.webp?${VER}`);
        for (const [i, k] of NAMES.entries()) {
          const q = await W.piece(p, (i % 9) * 256, Math.floor(i / 9) * 1024, 256, 1024);
          await rest();
          if (gone) return;
          lay(i, q, 256);
          if (q.close) q.close();
          if (W.onmatter) W.onmatter(k);
        }
        if (p.close) p.close();
      } catch (e) {
        console.warn('the light materials did not come', e.message);
        if (!gone) await all(true).catch(() => {});
      }
    };
    const picture = (k, small) => W.photo(`/mat/${k}${small ? '-s' : ''}.webp?${VER}`);
    const rest = () =>
      new Promise((ok) => {
        setTimeout(ok, 0);
      });
    /** all of them, three at a time. Whoever asked for them is on the way: they are laid one after the other, with six pictures of the town between two */
    let turn = Promise.resolve();
    const all = async (small) => {
      const l = [...NAMES.entries()];
      const one = async () => {
        while (l.length && !gone) {
          const [i, k] = l.shift();
          try {
            const p = await picture(k, small);
            turn = turn
              .catch(() => {})
              .then(() => {
                if (!gone) lay(i, p, small ? 512 : 1024);
                if (p.close) p.close();
                if (W.onmatter) W.onmatter(k);
                return new Promise((ok) => {
                  setTimeout(ok, 100);
                });
              });
            await turn;
          } catch (e) {
            console.warn('a material did not come', k, e.message);
          }
        }
      };
      await Promise.all([one(), one(), one()]);
    };
    renderer.domElement.addEventListener('webglcontextlost', () => {
      gone = true;
    });
    const first = sky();
    let full = null;
    const sharpen = () => {
      full =
        full ||
        first.then(() => {
          if (size <= now || gone) return null;
          larger();
          return all(size <= 512);
        });
      return full;
    };
    return {
      first,
      sharpen,
      get full() {
        return sharpen();
      },
      layers: n,
      size,
    };
  };

  // ---------------- the materials of the walls ----------------
  /** name: [photograph, what kind of thing, metal, how strong its relief is, roughness (times, plus), its colour when the photograph has none, metres]. The kinds: 0 a wall that ages, 1 clean, 2 roof and wood, 3 light, 4 window, 5 front of glass, 6 plain, 7 the edge of a coin, 7.5 a pile of them */
  const M = {
    stone: ['stone', 0, 0, 1, 1, 0],
    dark: ['dark', 0, 0, 1, 1, -0.05],
    marble: ['marble', 1, 0, 0.8, 0.62, 0.02],
    white: ['white', 8, 0, 1, 0.8, 0],
    lime: ['lime', 0, 0, 1, 1, 0],
    concrete: ['concrete', 0, 0, 1, 1, 0.08],
    slate: ['slate', 2, 0, 1, 0.9, 0.05],
    tile: ['tile', 2, 0, 1.1, 0.95, 0],
    wood: ['wood', 2, 0, 1, 1, 0.16],
    bark: ['bark', 2, 0, 1.1, 1, 0],
    rock: ['rock', 2, 0, 1.1, 1, 0],
    dirt: ['dirt', 2, 0, 1, 1, 0],
    glow: ['fine', 3, 0, 0, 1, 0],
    lit: ['fine', 4, 0, 0, 0, 0.07, '#ffffff', 1],
    glass: ['fine', 5, 0, 0, 0, 0.05, '#ffffff', 3.25],
    metal: ['fine', 6, 1, 0.5, 0.42, 0.06, '#C9D2DC'],
    steel: ['fine', 6, 1, 0.6, 0.56, 0.12, '#4A5460'],
    gold: ['fine', 6, 1, 0.45, 0.36, 0.05, '#E9B85A'],
    rim: ['fine', 7, 1, 0.4, 0.36, 0.08, '#F0B24A'],
    stack: ['fine', 7.5, 1, 0.4, 0.36, 0.08, '#F0B24A'],
    paint: ['fine', 6, 0, 0.7, 0.62, 0.24, '#ffffff'],
    gloss: ['fine', 6, 0, 0.35, 0.18, 0.06, '#ffffff'],
    grass: ['grass', 2, 0, 1, 1, 0],
    sand: ['sand', 2, 0, 1, 1, 0],
  };
  const KIND = Object.keys(M);
  const table = (W.stuff = new Map(
    KIND.map((k, i) => {
      const [l, kind, , , , , hex, metres] = M[k];
      return [k, { id: i, kind, color: hex ? new T.Color(hex) : null, metres: metres || LAYERS[l][0], step: kind === 4 ? 8 : 1 }];
    })
  ));
  void table;
  const uM = { value: KIND.map((k) => new T.Vector4(layer(M[k][0]), M[k][1], M[k][2], M[k][3])) };
  const uQ = { value: KIND.map((k) => new T.Vector4(M[k][4], M[k][5], 0, 0)) };
  const G = (W.wallU = { uM, uQ, uGlow: { value: 1 }, uTint: { value: 0 }, uDay: { value: 1 }, uNight: { value: 0 } });
  const NAME = KIND.length;
  /** a box behind the glass: what the eye meets in the room. p: where on the glass; d: which way one looks; s: half its width, its height, how deep it is; h: which room */
  const ROOM = `vec3 room(vec2 p, vec3 d, vec3 s, float h, float lamp) { vec3 k = vec3((sign(d.x) * s.x - p.x) / d.x, ((d.y > 0. ? s.y : 0.) - p.y) / d.y, s.z / d.z); float t = min(k.x, min(k.y, k.z)); vec3 q = vec3(p, 0.) + d * t; vec3 wall = mix(vec3(.6, .5, .38), vec3(.36, .44, .5), fract(h * 7.3)); vec3 c = wall * .82; if (t == k.y) c = d.y > 0. ? vec3(.66) : vec3(.2, .13, .08) * (.8 + .4 * step(.5, fract(q.x * 3.))); if (t == k.z) { vec2 f = q.xy / s.xy; float e = step(abs(f.x - fract(h * 3.7) + .5), .32) * step(abs(f.y - .4), .24); vec3 j = fract(vec3(floor(f.x * 14.), floor(f.y * 9.), 3.) * vec3(.37, .71, .13) * (1. + h)); c = mix(wall, vec3(.1, .08, .07) + .22 * j, e); }
    vec3 l = q - vec3(0., s.y * .84, s.z * .5); return c * (vec3(uDay) * exp(-q.z * .6) * .8 + lamp * vec3(1., .66, .34) * (2.4 / (.5 + dot(l, l)))); }`;
  const VERT = `attribute vec2 aU; attribute vec4 aC, aK; uniform vec4 uM[${NAME}], uQ[${NAME}]; varying vec3 vAt, vN, vC; varying vec2 vU; varying float vRise; flat varying vec4 vM, vQ;
  void main(){ vec4 p = vec4(position, 1.); vec3 n = normal; int i = int(aK.x + .5); vM = uM[i]; vQ = vec4(uQ[i].xy, aC.a, aK.z); vC = aC.rgb * aC.rgb; vU = aU * 32.; vRise = aK.y * .125;
    #ifdef USE_INSTANCING
    p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
    #endif
    #ifdef USE_INSTANCING_COLOR
    vC *= instanceColor;
    #endif
    vec4 w = modelMatrix * p; vAt = w.xyz; vN = mat3(modelMatrix) * n; gl_Position = projectionMatrix * viewMatrix * w; }`;
  const FRAG = (
    taps,
    rich,
    sharp
  ) => `${sharp ? '#define AT(s, p, k) textureGrad(s, p, gx * (k), gy * (k))' : '#define AT(s, p, k) texture(s, p)'}
  varying vec3 vAt, vN, vC; varying vec2 vU; varying float vRise; flat varying vec4 vM, vQ; uniform sampler2DArray tA, tB; uniform sampler2D tNoise; uniform float uGlow, uTint, uDay, uNight; uniform vec3 uSelf, uHue; ${W.lit(taps)}
  ${ROOM}
  float hash(vec3 p){ p = fract(p * vec3(.1031, .103, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  void main(){
    float kind = vM.y; vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; vec3 c; vec2 gx = dFdx(vU); vec2 gy = dFdy(vU); vec3 px = dFdx(vAt); vec3 py = dFdy(vAt);
    if (kind == 3.) { c = vC * vQ.z * 8. * uGlow; float m = max(max(c.r, c.g), max(c.b, .001)); float l = min(c.r, min(c.g, c.b)) / m; c = mix(c, pow(c / m, vec3(1.35)) * mix(1.05, 1.5, l), uTint); }
    else {
      vec3 g = normalize(vN); vec3 a1 = cross(py, g); vec3 a2 = cross(g, px); vec3 tx = a1 * gx.x + a2 * gy.x; vec3 ty = a1 * gx.y + a2 * gy.y; float k = inversesqrt(max(max(dot(tx, tx), dot(ty, ty)), 1e-20)); tx *= k; ty *= k; float seen = seenAt(vAt, g, vRise);
      if (kind == 4. || kind == 5.) {
        vec2 p; vec3 size; float id; float bar = 1.; float lamp; vec3 d = vec3(dot(-v, normalize(tx)), dot(-v, normalize(ty)), max(dot(v, g), .03)); vec3 n = g; float f0; float clear = 1.;
        if (kind == 4.) { p = vec2(mod(vU.x + 4., 8.) - 4., mod(vU.y, 8.)); vec3 o = vAt - normalize(tx) * p.x - normalize(ty) * p.y; id = hash(floor(o * 2.7 + .5)); size = vec3(1.7, 2.7, 3.4); p.y = min(p.y + .55, 2.6); lamp = uNight * step(.5, vC.g) * (.5 + 1.1 * fract(id * 5.3)); f0 = .05; float w = fract(id * 9.1) < .6 ? .34 + .2 * fract(id * 3.3) : 9.; float fold = sin(vU.x * 46. + sin(vU.y * 5.) * .6); clear = smoothstep(w + .03, w - .03, abs(p.x) + .012 * fold); n = normalize(g + (texture(tNoise, vU * .23 + id).rgb - .5) * .05); c = vec3(.62, .57, .5) * (.75 + .22 * fold); }
        else { vec2 q = floor(vU); vec2 f = fract(vU); id = hash(vec3(q, floor(dot(g, vec3(3., 5., 9.)) + 20.))); p = vec2(f.x - .5, f.y) * 3.25; size = vec3(1.62, 3.05, 4.6); vec2 w = max(fwidth(vU), 1e-4); vec2 e = smoothstep(vec2(.014, .03) - w, vec2(.014, .03) + w, min(f, 1. - f)); bar = e.x * e.y; float slab = smoothstep(.94, .955, f.y); float blind = step(1. - .75 * fract(id * 7.7) * step(.6, fract(id * 13.1)), f.y); lamp = uNight * step(.46, id) * (.35 + 1.3 * fract(id * 5.3)); f0 = .13; clear = 1. - max(blind * .85, slab); c = mix(vec3(.5, .49, .46) * (.8 + .2 * step(.5, fract(f.y * 26.))), vec3(.05, .06, .07), slab); n = normalize(g + vec3(hash(vec3(q, 1.)) - .5, hash(vec3(q, 2.)) - .5, hash(vec3(q, 3.)) - .5) * .016); }
        vec3 in0 = room(p, d, size, id, lamp); c = mix(c * (uDay * .55 + lamp * vec3(1., .66, .34) * .8), in0, clear) * mix(.45, 1., seen); float nv = max(dot(n, v), 0.); float fr = f0 + (1. - f0) * p5(1. - nv); vec3 r = reflect(-v, n); vec3 s = skyAt(r, .06) * uEnv.x * mix(.25, 1., seen); float sun = max(dot(r, uSunD), 0.); s += uSunC * (pow(sun, 900.) * 9. + pow(sun, 60.) * .12) * sunAt(vAt, g); c = mix(c * vec3(.86, .93, .95), s, fr);
        if (bar < 1.) c = mix(lookAt(vec3(.3, .32, .35), g, g, v, .42, .7, 1., seen, vAt, vRise), c, bar);
      } else {
        vec4 a = AT(tA, vec3(vU, vM.x), 1.); vec4 b = AT(tB, vec3(vU, vM.x), 1.); vec2 t = (b.xy * 2. - 1.) * vM.w; vec3 base = a.rgb * a.rgb; float rough = b.z * vQ.x + vQ.y; float cav = b.w; float metal = vM.z; float s1 = texture(tNoise, vAt.xz * .021 + vAt.y * .017).r; float s2 = texture(tNoise, vec2(vAt.x + vAt.z, vAt.y * .22) * .055).g;
        ${rich ? 'float near = smoothstep(8., 2.5, dist); if (near > 0.) { vec4 e = AT(tB, vec3(vU * 4.73 + .37, vM.x), 4.73); t += (e.xy * 2. - 1.) * near * .55 * min(1., vM.w); base *= 1. + (e.w - .78) * near * .9; }' : ''}
        if (kind >= 6. && kind < 8.) { base *= 1.656; base = mix(vec3(1.), base, .4); rough += (s2 - .5) * .1; if (kind >= 7. && abs(g.y) < .5) { t.x += sin(vU.x * 6.2832 * 13.) * .62; if (kind > 7.2) { float q = fract(vRise / .105) - .5; t.y += q * smoothstep(.3, .5, abs(q)) * 1.7; cav *= 1. - .8 * smoothstep(.42, .5, abs(q)); } } }
        base *= vC * uHue;
        if (kind == 0. || kind == 8.) { float w = kind == 0. ? 1. : .4; base *= 1. + (s1 * .6 + s2 * .4 - .5) * .62 * w; float foot = smoothstep(2.4, 0., vRise + (s2 - .5) * 2.2) * w; base *= mix(vec3(1.), vec3(.6, .61, .52), foot * .75); base = mix(base, vec3(.045, .06, .018), foot * smoothstep(.8, .35, cav) * .55); } else if (kind == 2.) base *= 1. + (s1 * .7 + s2 * .3 - .5) * .5;
        vec3 n = normalize(tx * t.x + ty * t.y + g * sqrt(max(.06, 1. - dot(t, t)))); c = lookAt(base, n, g, v, clamp(rough, .05, 1.), metal, cav, seen, vAt, vRise) + base * uSelf;
      }
      c = hazeOn(c, dist);
    }
    gl_FragColor = vec4(c, 1.); }`;
  /** the walls: one mesh, many times the same mesh, and the same with a colour for each. self: a light of its own; hue: a colour over it */
  W.wallsOf = ({ taps = 4, rich = true, sharp = true } = {}) => {
    const make = (self = new T.Vector3(), hue = new T.Vector3(1, 1, 1)) =>
      W.shader({
        uniforms: W.litWith({ ...U, ...G, tNoise: W.light.tNoise, uSelf: { value: self }, uHue: { value: hue } }),
        vertexShader: VERT,
        fragmentShader: FRAG(taps, rich, sharp),
      });
    W.wall = make();
    W.wallMany = make();
    W.wallHued = make();
    W.wallOwn = make;
  };

  // ---------------- what carries a drawing: signs, banners, coins, balloons ----------------
  const blank = () => {
    if (!blank.t) {
      blank.t = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, T.RGBAFormat);
      blank.t.colorSpace = T.SRGBColorSpace;
      blank.t.needsUpdate = true;
    }
    return blank.t;
  };
  /** the same words as a material of three.js, for a program that is ours. move: what moves the points (p: where, n: the way it looks). pick: where to read the drawing (q) */
  class Paper extends T.ShaderMaterial {
    constructor(o = {}) {
      const {
        map = null,
        color = 0xffffff,
        emissive = 0xffffff,
        emissiveIntensity = 0,
        roughness = 0.7,
        metalness = 0,
        normalMap = null,
        relief = 0.5,
        move = '',
        pick = '',
        head = '',
        more = {},
        vhead = '',
        rise = 2,
        ...rest
      } = o;
      const uniforms = W.litWith({
        map: { value: map || blank() },
        tRelief: { value: normalMap || blank() },
        uColor: { value: new T.Color(color) },
        uSelf: { value: new T.Color(emissive) },
        uP: { value: new T.Vector4(roughness, metalness, normalMap ? relief : 0, emissiveIntensity) },
        uCut: { value: o.alphaTest || 0 },
        uRise: { value: rise },
        uTime: W.skyUniforms.uTime,
        ...more,
      });
      delete rest.alphaTest;
      super({
        uniforms,
        ...rest,
        vertexShader: `uniform float uTime; varying vec3 vAt, vN, vC; varying vec2 vU; ${vhead}\nvoid main(){ vec3 p = position; vec3 n = normal; vU = uv; vC = vec3(1.); float o = 0.;\n#ifdef USE_INSTANCING\no = instanceMatrix[3].x * .7 + instanceMatrix[3].z * .4;\n#endif\n${move}\nvec4 w = vec4(p, 1.);\n#ifdef USE_INSTANCING\nw = instanceMatrix * w; n = mat3(instanceMatrix) * n;\n#endif\n#ifdef USE_INSTANCING_COLOR\nvC = instanceColor;\n#endif\nw = modelMatrix * w; vAt = w.xyz; vN = mat3(modelMatrix) * n; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: `varying vec3 vAt, vN, vC; varying vec2 vU; uniform sampler2D map, tRelief; uniform vec3 uColor, uSelf; uniform vec4 uP; uniform float uCut, uTime, uRise; ${W.lit(W.taps || 4)} ${head}\nvoid main(){ vec2 q = vU; ${pick} vec4 m = texture(map, q); if (m.a < uCut) discard; vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; vec3 g = normalize(vN); if (dot(g, v) < 0.) g = -g; vec3 n = g; if (uP.z > 0.) { vec2 t = (texture(tRelief, q).xy * 2. - 1.) * uP.z; vec2 gx = dFdx(vU); vec2 gy = dFdy(vU); vec3 a1 = cross(dFdy(vAt), g); vec3 a2 = cross(g, dFdx(vAt)); vec3 tx = a1 * gx.x + a2 * gy.x; vec3 ty = a1 * gx.y + a2 * gy.y; float k = inversesqrt(max(max(dot(tx, tx), dot(ty, ty)), 1e-20)); n = normalize(g + (tx * t.x + ty * t.y) * k); } vec3 base = m.rgb * uColor * vC; vec3 c = lookAt(base, n, g, v, uP.x, uP.y, 1., seenAt(vAt, g, uRise), vAt, uRise) + m.rgb * uSelf * uP.w; gl_FragColor = vec4(hazeOn(c, dist), m.a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
      });
      this.words = o;
      if (this.transparent && this.depthWrite === undefined) this.depthWrite = false;
    }

    get map() {
      return this.uniforms.map.value;
    }
    set map(t) {
      this.uniforms.map.value = t || blank();
    }

    get emissiveIntensity() {
      return this.uniforms.uP.value.w;
    }
    set emissiveIntensity(x) {
      this.uniforms.uP.value.w = x;
    }

    get emissive() {
      return this.uniforms.uSelf.value;
    }
    set emissive(c) {
      this.uniforms.uSelf.value = c;
    }

    get color() {
      return this.uniforms.uColor.value;
    }

    clone() {
      return new Paper({ ...this.words, map: this.map });
    }
  }
  W.paper = (o) => new Paper(o);
})();
