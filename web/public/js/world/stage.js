'use strict';
// The 3D world, part 5: the camera, the light, the quality of the picture, and the ride. One looks from above and turns around the town, or one crosses it on a horse, in a car, in a
// helicopter (mounts.js) or on a $FORT coin.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, lerp, smooth, V, block, turned, drum, soft, cut, keep, neon } = W;
  const PI = Math.PI;
  const ACES = `vec3 fit(vec3 v){ vec3 a = v * (v + .0245786) - .000090537; vec3 b = v * (.983729 * v + .432951) + .238081; return a / b; }
  vec3 film(vec3 c, float e){ c *= e / .6; c = mat3(vec3(.59719, .076, .0284), vec3(.35458, .90834, .13383), vec3(.04823, .01566, .83777)) * c; c = fit(c); return clamp(mat3(vec3(1.60475, -.10208, -.00327), vec3(-.53108, 1.10813, -.07276), vec3(-.07367, -.00605, 1.07602)) * c, 0., 1.); }`;
  /** how much this device can do: 0 light, 1 good, 2 high, 3 ultra. 1.5 is a telephone or a tablet that is strong enough for the glow of the lamps, without the large textures */
  function able(gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const touch = matchMedia('(pointer: coarse)').matches;
    if (/swiftshader|llvmpipe|softpipe|basic render|software/i.test(name)) return 0;
    const cores = navigator.hardwareConcurrency || 4;
    if (touch) {
      const apple = /apple/i.test(name); /* it always says that it has four cores */
      const side = Math.min(screen.width, screen.height);
      const strong =
        (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')) &&
        (apple
          ? (side >= 390 && side < 500 && devicePixelRatio >= 3) || side >= 820
          : /adreno\D{0,8}(7[2-9]|8\d)\d|immortalis|mali-g(61|71|72|9\d)\d|xclipse 9/i.test(name));
      return strong ? 1.5 : apple || cores >= 6 ? 1 : 0;
    }
    if (/rtx|radeon rx|apple m\d|geforce gtx 1[06-9]|arc a/i.test(name)) return 3;
    return /intel|uhd|iris/i.test(name) ? 1 : 2;
  }

  /** the glow of the lamps and the tone of a film. The picture is made three times smaller and smaller, then brought back: a few looks each time, on small pictures only. In daylight nothing
   *  glows: only the tone is left */
  function film(renderer, samples) {
    const half = (s) =>
      new T.WebGLRenderTarget(2, 2, {
        type: T.HalfFloatType,
        samples: s,
        depthBuffer: s > 0,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
        generateMipmaps: false,
      });
    const main = half(samples);
    const down = [0, 1, 2, 3].map(() => half(0));
    const up = [0, 1, 2].map(() => half(0));
    const sheet = (uniforms, fragmentShader) =>
      new T.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms, vertexShader: W.FLAT, fragmentShader });
    const D = sheet(
      { t: { value: null }, uP: { value: new T.Vector2() }, uCut: { value: -1 } },
      'varying vec2 vU; uniform sampler2D t; uniform vec2 uP; uniform float uCut; void main(){ vec3 c = texture2D(t, vU).rgb * .5; for (int i = 0; i < 4; i++) c += texture2D(t, vU + uP * (vec2(float(i & 1), float(i >> 1)) * 2. - 1.)).rgb * .125; if (uCut >= 0.) { float m = max(c.r, max(c.g, c.b)); c *= smoothstep(0., .6, m - uCut); c = min(c, 9.); } gl_FragColor = vec4(c, 1.); }'
    );
    const B = sheet(
      { t: { value: null }, u: { value: null }, uP: { value: new T.Vector2() }, uK: { value: 0.8 } },
      'varying vec2 vU; uniform sampler2D t, u; uniform vec2 uP; uniform float uK; void main(){ vec3 c = vec3(0.); for (int i = 0; i < 4; i++) { vec2 q = vec2(float(i & 1), float(i >> 1)) * 2. - 1.; c += texture2D(t, vU + uP * q).rgb * .166 + texture2D(t, vU + uP * 2. * vec2(q.x * float(i % 3 == 0), q.y * float(i % 3 != 0))).rgb * .084; } gl_FragColor = vec4(texture2D(u, vU).rgb + c * uK, 1.); }'
    );
    const G = sheet(
      { t: { value: main.texture }, g: { value: null }, uE: { value: 1 }, uK: { value: 0 }, uT: { value: 0 } },
      `varying vec2 vU; uniform sampler2D t, g; uniform float uE, uK, uT; ${ACES} void main(){ vec3 c = texture2D(t, vU).rgb; if (uK > 0.) c += texture2D(g, vU).rgb * uK; c = film(c, uE); float l = dot(c, vec3(.299, .587, .114)); c = mix(vec3(l), c, 1.06); c = mix(c, c * c * (3. - 2. * c), .08); vec2 q = vU - .5; c *= 1. - dot(q, q) * .3; c = mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); float n = fract(sin(dot(vU * 1000. + uT, vec2(12.9898, 78.233))) * 43758.5453); gl_FragColor = vec4(c + (n - .5) / 190., 1.); }`
    );
    const size = (w, h) => {
      main.setSize(w, h);
      down.forEach((r, i) => r.setSize(Math.max(2, w >> (i + 2)), Math.max(2, h >> (i + 2))));
      up.forEach((r, i) => r.setSize(Math.max(2, w >> (i + 2)), Math.max(2, h >> (i + 2))));
    };
    const draw = (night, exposure, time) => {
      G.uniforms.uE.value = exposure;
      G.uniforms.uT.value = time % 10;
      const k = smooth(0.03, 0.4, night);
      G.uniforms.uK.value = k * 0.34;
      if (k > 0) {
        let from = main;
        down.forEach((r, i) => {
          D.uniforms.t.value = from.texture;
          D.uniforms.uP.value.set(i ? 1 / from.width : 1.2 / from.width, i ? 1 / from.height : 1.2 / from.height);
          D.uniforms.uCut.value = i ? -1 : 0.72;
          W.paintOn(renderer, D, r);
          from = r;
        });
        for (let i = 2; i >= 0; i -= 1) {
          B.uniforms.t.value = from.texture;
          B.uniforms.u.value = down[i].texture;
          B.uniforms.uP.value.set(1 / from.width, 1 / from.height);
          W.paintOn(renderer, B, up[i]);
          from = up[i];
        }
        G.uniforms.g.value = from.texture;
      }
      W.paintOn(renderer, G, null);
    };
    return {
      main,
      size,
      draw,
      dispose: () => {
        for (const r of [main, ...down, ...up]) r.dispose();
        for (const m of [D, B, G]) m.dispose();
      },
    };
  }

  /** rest: called between two pieces of work, so that the page never freezes; told: how far one is, from 0 to 1 */
  async function stage(
    canvas,
    {
      level = null,
      hour = 12,
      cloud = 0.42,
      pace = '' /* what the last visit found: the level, then how many steps lighter */,
      rest = () =>
        new Promise((ok) => {
          setTimeout(ok, 0);
        }),
      told = () => {},
    } = {}
  ) {
    const probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) return null;
    const best = able(probe);
    const lost = probe.getExtension('WEBGL_lose_context');
    if (lost) lost.loseContext();
    const want = level ?? best;
    const tier = Math.floor(want);
    W.fine = tier >= 2;
    W.leaves = tier >= 1;
    const S = { tier, best, canvas, mode: 'look' };
    // what gives way when the device cannot follow, in this order: [how fine, the shade in the corners and the town in the water, the glow]
    const RUNGS =
      tier >= 3
        ? [
            [1, 1, 1],
            [1, 0, 1],
            [0.84, 0, 1],
            [0.7, 0, 1],
            [0.59, 0, 1],
            [0.5, 0, 1],
          ]
        : tier === 2
          ? [1, 0.84, 0.7, 0.59, 0.5].map((x) => [x, 0, 1])
          : want > tier
            ? [
                [1, 0, 1],
                [0.84, 0, 1],
                [0.84, 0, 0],
                [0.7, 0, 0],
                [0.59, 0, 0],
                [0.5, 0, 0],
              ]
            : [1, 0.84, 0.7, 0.59, 0.5].map((x) => [x, 0, 0]);
    const bare = RUNGS.findIndex((x) => !x[2]);
    const [was, steps] = String(pace).split(':');
    const same = was === String(want);
    const plain = same && steps === 'p'; /* the glow did not work here last time */
    const from = plain ? Math.max(0, bare) : same && /^\d$/.test(steps || '') ? Math.min(Number(steps), RUNGS.length - 1) : 0;
    const glows = !plain && !!RUNGS[from][2];
    W.glows = glows;
    /** what to remember when the picture has failed on this device */ S.careful = () => `${want}:${want > 1 ? 'p' : 2}`;
    const touch = matchMedia('(pointer: coarse)').matches;
    const renderer = new T.WebGLRenderer({ canvas, antialias: !glows, powerPreference: 'high-performance', stencil: false });
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.info.autoReset = false;
    renderer.sortObjects = true;
    S.renderer = renderer;
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(42, 1, 0.6, 6000);
    S.scene = scene;
    S.camera = camera;
    W.root = scene;
    // how fine each thing is, for this device: the photographs, the two pictures of the shadows and their edges, the sky in the windows
    const Q =
      tier >= 2
        ? { size: 1024, far: 4096, near: 2048, own: 1024, taps: 9, rich: true, env: 128, vis: 512 }
        : tier === 1
          ? { size: touch ? 512 : 1024, far: 2048, near: 1024, taps: 4, rich: !touch || want > 1, env: 64, vis: 512 }
          : { size: 512, far: 1024, near: 0, own: 256, taps: 1, rich: false, env: 32, vis: 256 };
    const sharp = !touch;
    W.taps = Q.taps;
    W.smoothEdges = tier >= 1;
    W.tNoise = W.grain(renderer, 512);
    W.wallsOf({ ...Q, sharp });
    S.matter = W.matter(renderer, Q);
    const light = W.lights(renderer, scene, Q);
    S.light = light;
    W.sky(scene);
    W.setHour(hour, cloud);
    told(0.08);
    await rest();
    W.ground(scene, renderer, { ...Q, sharp, fine: W.fine });
    told(0.2);
    await rest();
    const sea = W.sea(scene, W.fine);
    await rest();
    await W.town(scene, W.fine, rest, (k) => told(0.22 + k * 0.4));
    W.camera = camera;
    W.greenery = W.plants(W.fine);
    await rest();
    await W.alive(scene, rest);
    told(0.76);
    S.garden = W.grow(scene, W.greenery, {
      small: Q.size < 1024,
      taps: Q.taps,
      ...(tier >= 2
        ? { far: 42, most: 20, blades: 6500, reach: 12 }
        : tier
          ? { far: touch ? 26 : 40, most: touch ? 12 : 24, blades: touch ? 1300 : 3200, reach: touch ? 6.5 : 9 }
          : { far: 0, most: 1, blades: 0 }),
    }).catch((e) => console.warn('the plants did not come', e));
    /** the hour has changed: the light, the sky in the windows, the haze, the shadows */
    S.setHour = (h, k = S.cloud ?? cloud) => {
      S.cloud = k;
      S.hour = h;
      const n = W.setHour(h, k);
      light.hour(n);
      sea.u.uFog.value.copy(n.fog);
      sea.u.uLight.value = lerp(1, 0.09, n.night) * lerp(1, 0.6, smooth(0.6, 1, k));
      const G = W.wallU;
      G.uGlow.value = lerp(0.6 /* by day, a tube of light is hardly brighter than the wall */, W.glows ? 3.1 : 1.15, n.night);
      G.uTint.value = W.glows ? 0 : n.night;
      /* without the glow, a stronger lamp is only a whiter one */ G.uNight.value = smooth(0.05, 0.7, n.night);
      G.uDay.value = clamp(n.air * (1 - n.night) * lerp(1, 0.6, smooth(0.6, 1, k)), 0.02, 1);
      S.exposure = lerp(1.04, 1.2, n.night);
      W.stale = true;
    };
    // ---- the picture: glow around the lights, then the tone of a film
    let lens = glows ? film(renderer, tier >= 2 ? 4 : 2) : null;
    // ---- the town in the water
    let mirror = null;
    if (tier >= 3) {
      const rt = new T.WebGLRenderTarget(2, 2, { type: T.HalfFloatType });
      const cam = new T.PerspectiveCamera();
      sea.u.tMirror.value = rt.texture;
      const plane = new T.Plane();
      const pv = new T.Vector4();
      const qv = new T.Vector4();
      const look = V(0, 0, 0);
      const up = V(0, 0, 0);
      mirror = () => {
        if (camera.position.y < 0.5) return;
        cam.position.set(camera.position.x, -camera.position.y, camera.position.z);
        look.set(0, 0, -1).applyQuaternion(camera.quaternion).add(camera.position);
        look.y = -look.y;
        up.set(0, 1, 0).applyQuaternion(camera.quaternion);
        up.y = -up.y;
        cam.up.copy(up);
        cam.lookAt(look);
        cam.projectionMatrix.copy(camera.projectionMatrix);
        cam.updateMatrixWorld();
        sea.u.uMatrix.value
          .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
          .multiply(cam.projectionMatrix)
          .multiply(cam.matrixWorldInverse);
        plane.setComponents(0, 1, 0, -0.05).applyMatrix4(cam.matrixWorldInverse);
        pv.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
        const e = cam.projectionMatrix.elements;
        qv.set((Math.sign(pv.x) + e[8]) / e[0], (Math.sign(pv.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
        pv.multiplyScalar(2 / pv.dot(qv));
        e[2] = pv.x;
        e[6] = pv.y;
        e[10] = pv.z + 1;
        e[14] = pv.w;
        const was = renderer.getRenderTarget();
        sea.visible = false;
        renderer.setRenderTarget(rt);
        renderer.clear();
        renderer.render(scene, cam);
        renderer.setRenderTarget(was);
        sea.visible = true;
      };
      mirror.rt = rt;
      sea.u.uMirror.value = 1;
    }
    /** how wide one looks: wider from the seat, and a little wider when one goes fast */ let inside = false;
    const lensOf = () => (camera.aspect < 1 ? (inside ? 78 : 58) : inside ? 62 : 42) + (S.kick || 0);
    let ratio = 1;
    const most = [touch ? 1.5 : 1, 2, 2, 2.5][tier];
    const crowd0 = [1.2e6, touch ? 2.2e6 : 2.4e6, 4.2e6, 7e6][tier];
    /* never more points than that, however large the screen is */ S.size = (k = ratio) => {
      ratio = k;
      const w = canvas.clientWidth || innerWidth;
      const h = canvas.clientHeight || innerHeight;
      const d = Math.min(devicePixelRatio || 1, most, Math.sqrt(crowd0 / (w * h))) * k;
      renderer.setPixelRatio(d);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = lensOf();
      camera.updateProjectionMatrix();
      if (lens) lens.size(renderer.domElement.width, renderer.domElement.height);
      if (mirror) mirror.rt.setSize(Math.round(w * d * 0.5), Math.round(h * d * 0.5));
      for (const m of W.points || []) m.uniforms.uH.value = (h * d) / (2 * Math.tan((camera.fov * PI) / 360));
    };
    const shine = (k) => {
      const [r, x, g] = RUNGS[k];
      if (mirror) sea.u.uMirror.value = x && lens ? 1 : 0;
      if (!g && lens) dim();
      S.size(r);
      S.step = k;
    };
    const dim = () => {
      lens.dispose();
      lens = null;
      W.glows = false;
      if (mirror) sea.u.uMirror.value = 0;
      S.setHour(S.hour);
    };
    shine(from);
    // some telephones accept the picture with the glow and show nothing: a few points are looked at once, at the start
    let proof = 0;
    const blank = () => {
      const gl = renderer.getContext();
      const p = new Uint8Array(4);
      let most = 0;
      for (let i = 1; i < 6; i += 1)
        for (let j = 1; j < 6; j += 1) {
          gl.readPixels(
            Math.floor((gl.drawingBufferWidth * i) / 6),
            Math.floor((gl.drawingBufferHeight * j) / 6),
            1,
            1,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            p
          );
          most = Math.max(most, p[0], p[1], p[2]);
        }
      return most < 5;
    };
    S.pixels = () => [renderer.domElement.width, renderer.domElement.height];

    // ---------------- looking around ----------------
    const rig = { at: V(0, 12, 4), az: 0.16, el: 0.36, r: 250, vaz: 0, vel: 0, goal: null, zoom: 250 };
    S.rig = rig;
    const eye = V(0, 0, 0);
    const near = 14;
    const far = 470;
    /** from where one looks when one sits in it: the place of the eyes on each (to the left, up, to the front), and how much the head nods and leans with it: the eyes of a pilot stay on the horizon */
    const EYES = { copter: [-0.4, 1.76, 0.95, 0.5, 0.42], car: [0, 0.97, 0.44, 0.9, 0.9], horse: [0, 0.8, 0.1, 0.35, 0.2] };
    const gaze = { a: 0, e: 0 };
    S.gaze = gaze;
    /** the head turns, as far as a neck allows */ const peek = (a, e) => {
      gaze.a = clamp(gaze.a + a, -2.4, 2.4);
      gaze.e = clamp(gaze.e + e, mount && mount.kind === 'car' ? -0.34 : -1.05, 0.95);
    };
    let bob = null;
    const p1 = V(0, 0, 0);
    const m1 = new T.Matrix4();
    const head = new T.Object3D();
    head.rotation.order = 'YXZ';
    const wants = () => S.seat && S.mode === 'ride' && !S.mapped && !trip && !!riding();
    const focus = (near) => {
      const f = lensOf();
      if (near !== camera.near || Math.abs(f - camera.fov) > 0.03) {
        camera.near = near;
        camera.fov = f;
        camera.updateProjectionMatrix();
        for (const m of W.points || []) m.uniforms.uH.value = renderer.domElement.height / (2 * Math.tan((f * PI) / 360));
      }
    };
    const place = () => {
      const sits = wants();
      if (sits !== inside) {
        inside = sits;
        bob = null;
        gaze.a = gaze.e = 0;
        canvas.classList.toggle('is-inside', sits);
      }
      if (hero.person) hero.person.blind = sits;
      W.within = sits ? mount.kind : null;
      focus(sits ? 0.09 : 0.6);
      const shake = S.shake > 0.004 ? S.shake * 0.35 : 0;
      if (sits) {
        const o = mount;
        const e = EYES[o.kind];
        const m = o.kind === 'horse' ? m1.multiplyMatrices(o.m, o.seat) : o.m;
        p1.set(e[0], e[1], e[2]).applyMatrix4(m);
        if (o.kind === 'horse') {
          /* the saddle goes up and down: the head, half as much */ const y = p1.y - hero.position.y;
          bob = bob === null ? y : lerp(bob, y, 0.12);
          p1.y = hero.position.y + lerp(bob, y, 0.45);
        }
        head.rotation.set(
          gaze.e - 0.03 - (o.pitch || 0) * e[3],
          R.a +
            PI +
            gaze.a +
            (camera.aspect < 1 && o.kind === 'copter' ? 0.13 : 0) /* a narrow screen: a little towards the middle of the cabin */,
          -(o.roll || 0) * e[4]
        );
        camera.position.copy(p1);
        camera.quaternion.copy(head.quaternion);
        if (shake) {
          camera.position.x += (Math.random() - 0.5) * shake * 0.2;
          camera.position.y += (Math.random() - 0.5) * shake * 0.25;
        }
        return;
      }
      const ce = Math.cos(rig.el);
      eye.set(rig.at.x + Math.sin(rig.az) * ce * rig.r, rig.at.y + Math.sin(rig.el) * rig.r, rig.at.z + Math.cos(rig.az) * ce * rig.r);
      const g = Math.max(W.height(eye.x, eye.z), 0) + 2.2;
      if (eye.y < g) eye.y = g;
      if (shake) {
        eye.x += (Math.random() - 0.5) * shake * 1.6;
        eye.y += (Math.random() - 0.5) * shake * 1.6;
      }
      camera.position.copy(eye);
      camera.lookAt(rig.at);
    };
    const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
    /** goes there, in one movement. Resolves when it has arrived */
    S.fly = ({ at, az, el, r }, sec = 2.2) =>
      new Promise((ok) => {
        if (rig.goal) rig.goal.ok();
        const d = az === undefined ? 0 : Math.atan2(Math.sin(az - rig.az), Math.cos(az - rig.az));
        const a = { at: rig.at.clone(), az: rig.az, el: rig.el, r: rig.r };
        const b = { at: at ? at.clone() : a.at, az: a.az + d, el: el ?? a.el, r: r ?? a.r };
        const quick = matchMedia('(prefers-reduced-motion: reduce)').matches;
        rig.vaz = rig.vel = 0;
        rig.goal = { a, b, t: 0, sec: quick ? 0.01 : sec, ok, up: a.at.distanceTo(b.at) * 0.16 };
      });
    S.see = (key, sec) => {
      const s = W.sites.get(key);
      if (!s) return null;
      const wide = canvas.clientWidth > 820;
      const face = s.face || 0;
      const at = V(s.x, s.y + s.top * 0.42, s.z);
      const az = face + s.side;
      const r = s.dist * (wide ? 1 : 1.12);
      if (S.shift) at.add(V(Math.cos(az), 0, -Math.sin(az)).multiplyScalar(wide ? r * S.shift : 0));
      if (!wide && S.sheet) at.y -= r * S.sheet;
      return S.fly({ at, az, el: s.up, r }, sec);
    };
    const step = (dt) => {
      const g = rig.goal;
      if (g) {
        g.t += dt / g.sec;
        const k = ease(clamp(g.t));
        rig.at.lerpVectors(g.a.at, g.b.at, k);
        rig.az = lerp(g.a.az, g.b.az, k);
        rig.el = lerp(g.a.el, g.b.el, k);
        rig.r = lerp(g.a.r, g.b.r, k) + Math.sin(k * PI) * g.up;
        if (g.t >= 1) {
          rig.goal = null;
          rig.zoom = rig.r;
          g.ok();
        }
      } else if (S.mapped) rig.r = lerp(rig.r, rig.zoom, 1 - Math.exp(-dt * 9));
      else if (S.mode === 'look') {
        rig.az += rig.vaz * dt;
        rig.el = clamp(rig.el + rig.vel * dt, 0.045, 1.45);
        const f = Math.exp(-dt * 5.5);
        rig.vaz *= f;
        rig.vel *= f;
        rig.r = lerp(rig.r, rig.zoom, 1 - Math.exp(-dt * 9));
      }
    };
    /** the map: the whole town from the sky, the sea at the bottom. One pans, comes closer, and presses a building to go there (map.js) */
    /** how high the map is seen from, at most: a short telephone with the chat open leaves 130 points for the whole island */ const TOP = 1400;
    /** the whole island, in the middle of what the page leaves free. pad: what it puts on the picture, on each side, in points of the screen */ const whole =
      ({ left = 0, right = 0, top = 0, bottom = 0 } = {}) => {
        const w = canvas.clientWidth;
        const h = Math.max(1, canvas.clientHeight);
        const t = Math.tan((camera.fov * PI) / 360);
        const room = Math.min(w - left - right, h - top - bottom);
        const r = clamp(((w < h ? 152 : 186) * h) / (t * Math.max(90, room)), 200, TOP);
        const m = (2 * r * t) / h;
        return { at: V(((right - left) / 2) * m, 0, ((bottom - top) / 2) * m), az: 0, el: 1.34, r };
      };
    /** the page has changed what it covers, and the map is open */ S.fit = (pad) =>
      S.mapped ? S.fly(whole(pad), 0.7) : Promise.resolve();
    S.mapped = false;
    let before = null;
    S.map = (on, back = true, pad = {}) => {
      if (on === S.mapped) return Promise.resolve();
      S.mapped = on;
      rig.vaz = rig.vel = 0;
      W.light.uEnv.value.w = on ? 0.00016 : 0.00072;
      W.mapped = on;
      if (on) {
        before = { at: rig.at.clone(), az: rig.az, el: rig.el, r: rig.r, zoom: rig.zoom };
        return S.fly(whole(pad), 1.7);
      }
      if (!before || !back) return Promise.resolve();
      const b = before;
      if (S.mode === 'ride') {
        rig.zoom = b.zoom;
        return Promise.resolve();
      }
      return S.fly(b, 1.5);
    };
    const down = new Map();
    let moved = 0;
    let pinch = 0;
    let mid = null;
    const K = { x: 0, y: 0 };
    const pan = (dx, dy) => {
      const k = (rig.r * 1.05) / canvas.clientHeight;
      const s = Math.sin(rig.az);
      const o = Math.cos(rig.az);
      rig.at.x = clamp(rig.at.x - (dx * o + dy * s) * k, -250, 250);
      rig.at.z = clamp(rig.at.z - (-dx * s + dy * o) * k, -250, 250);
      rig.at.y = lerp(rig.at.y, Math.max(W.height(rig.at.x, rig.at.z), 0) + 6, 0.12);
    };
    const stop = () => {
      if (rig.goal) {
        const g = rig.goal;
        rig.goal = null;
        rig.zoom = rig.r;
        g.ok();
      }
    };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      down.set(e.pointerId, [e.clientX, e.clientY]);
      if (down.size === 1) {
        moved = 0;
        K.x = e.clientX;
        K.y = e.clientY;
      } else moved = 99;
      pinch = 0;
      mid = null;
      if (S.ontouch) S.ontouch();
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = down.get(e.pointerId);
      if (!p) {
        if (S.onhover && e.pointerType === 'mouse') S.onhover(e.clientX, e.clientY);
        return;
      }
      const dx = e.clientX - p[0];
      const dy = e.clientY - p[1];
      p[0] = e.clientX;
      p[1] = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved < 7) return;
      stop();
      if (down.size === 1) {
        if (S.mapped || (S.mode === 'look' && (e.buttons === 2 || e.shiftKey))) pan(dx, dy);
        else if (inside) {
          peek(dx * 0.0042, dy * 0.0036);
          S.turned = 1.8;
        } else {
          rig.az -= dx * 0.0052;
          rig.el = clamp(rig.el + dy * 0.0042, S.mode === 'ride' ? 0.02 : 0.045, 1.45);
          rig.vaz = -dx * 0.12;
          rig.vel = dy * 0.09;
          if (S.mode === 'ride') S.turned = 1.6;
        }
      } else if (down.size === 2) {
        const [a, b] = [...down.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (pinch) rig.zoom = clamp((rig.zoom * pinch) / d, S.mapped ? 90 : near, S.mapped ? TOP : far);
        if (mid && (S.mapped || S.mode === 'look')) pan(m[0] - mid[0], m[1] - mid[1]);
        pinch = d;
        mid = m;
      }
    });
    const up = (e) => {
      if (!down.has(e.pointerId)) return;
      down.delete(e.pointerId);
      pinch = 0;
      mid = null;
      if (!down.size && moved < 7 && e.type === 'pointerup' && S.ontap) S.ontap(e.clientX, e.clientY);
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        stop();
        rig.zoom = clamp(
          rig.zoom * Math.exp(clamp(e.deltaY, -160, 160) * 0.0013),
          S.mapped ? 90 : S.mode === 'ride' ? 3.4 : near,
          S.mapped ? TOP : S.mode === 'ride' ? 60 : far
        );
      },
      { passive: false }
    );
    // ---- the mouse that is caught (only to fly): it leans the helicopter as a stick would; with its right button held, it looks around
    /** asks the browser for the mouse. It says no without a press, or after Escape: then one flies with the keys */ S.grab = () => {
      if (touch || !canvas.requestPointerLock || S.held()) return Promise.resolve(false);
      try {
        const r = canvas.requestPointerLock();
        return Promise.resolve(r).then(
          () => true,
          () => false
        );
      } catch {
        return Promise.resolve(false);
      }
    };
    S.held = () => document.pointerLockElement === canvas;
    S.loose = () => {
      if (S.held()) document.exitPointerLock();
    };
    document.addEventListener('pointerlockchange', () => {
      if (!S.held()) S.stick.x = S.stick.y = 0;
      if (S.onheld) S.onheld(S.held());
    });
    document.addEventListener('mousemove', (e) => {
      if (!S.held() || S.mode !== 'ride') return;
      S.stir();
      const dx = clamp(e.movementX, -90, 90);
      const dy = clamp(e.movementY, -90, 90);
      /* some browsers throw one huge step now and then */ if (e.buttons & 2 || !S.flies()) {
        if (inside) peek(-dx * 0.0026, -dy * 0.0024);
        else {
          rig.az -= dx * 0.0034;
          rig.el = clamp(rig.el + dy * 0.0028, 0.02, 1.45);
        }
        S.turned = 1.6;
        return;
      }
      const m = S.stick;
      m.x += dx * 0.0042;
      m.y -= dy * 0.0042;
      const l = Math.hypot(m.x, m.y);
      if (l > 1) {
        m.x /= l;
        m.y /= l;
      }
    });
    // ---- what is under the finger
    const ray = new T.Raycaster();
    const xy = new T.Vector2();
    const w1 = V(0, 0, 0);
    const w2 = V(0, 0, 0);
    S.pick = (x, y) => {
      const b = canvas.getBoundingClientRect();
      xy.set(((x - b.left) / b.width) * 2 - 1, -((y - b.top) / b.height) * 2 + 1);
      ray.setFromCamera(xy, camera);
      const R = ray.ray;
      let best2 = null;
      const near2 = (d, v) => {
        if (d > 0 && (!best2 || d < best2.d)) best2 = { d, ...v };
      };
      const ball = (c2, r2, v) => {
        const t = w1.copy(c2).sub(R.origin).dot(R.direction);
        if (t < 0) return;
        const d2 = R.distanceSqToPoint(c2);
        if (d2 < r2 * r2) near2(t - r2 * 0.6, v);
      };
      for (const s of W.life.bubbles) ball(s.at, s.size * 1.1, { bubble: s });
      for (const s of W.life.balloons) ball(s.at, s.o.scale.x * 1.15, { balloon: s });
      for (const s of W.life.stacks || []) ball(s.at, 1.25, { stack: s });
      for (const s of W.life.isles || []) ball(s.at, 6, { isle: s });
      for (const s of W.life.agents || []) ball(s.mid, 6.5, { agent: s });
      for (const [id, o] of S.crowd || []) if (!o.gone) ball(w2.copy(o.g.position).setY(o.g.position.y + 1.1), 1.9, { person: id });
      if (W.life.ship) ball(W.life.ship.at, 9, { site: 'news' });
      for (const s of W.sites.values()) {
        const ox = R.origin.x - s.x;
        const oz = R.origin.z - s.z;
        const a = R.direction.x ** 2 + R.direction.z ** 2;
        const b2 = ox * R.direction.x + oz * R.direction.z;
        const r3 = s.r * 0.92;
        const c3 = ox * ox + oz * oz - r3 * r3;
        const disc = b2 * b2 - a * c3;
        if (disc < 0) continue;
        const t0 = (-b2 - Math.sqrt(disc)) / a;
        const t1 = (-b2 + Math.sqrt(disc)) / a;
        const y0 = R.origin.y + R.direction.y * Math.max(t0, 0);
        const y1 = R.origin.y + R.direction.y * t1;
        const top = s.y + s.top * 0.94;
        if (t1 > 0 && Math.min(y0, y1) < top && Math.max(y0, y1) > s.y - 1) {
          const t = y0 <= top ? t0 : (top - R.origin.y) / R.direction.y;
          near2(Math.max(t, 0.1), { site: s.key });
        }
      }
      return best2;
    };
    /** where a point of the world is on the screen: [x, y, distance], or null when it is behind */
    const sv = V(0, 0, 0);
    S.eye = () => camera.position;
    S.fov = () => camera.fov;
    S.where = (p) => {
      sv.copy(p);
      const d = sv.distanceTo(camera.position);
      sv.project(camera);
      return sv.z > 1 || sv.z < -1 ? null : [(sv.x * 0.5 + 0.5) * canvas.clientWidth, (-sv.y * 0.5 + 0.5) * canvas.clientHeight, d];
    };

    // ---------------- the ride: somebody on a $FORT coin. The knight stands there until the people have come (people.js), and stays if they cannot ----------------
    const hero = new T.Group();
    hero.visible = false;
    scene.add(hero);
    {
      const c0 = W.coin(W.fortFace(), 1.15, 0.2);
      c0.rotation.x = PI / 2;
      const spin = new T.Group();
      spin.add(c0);
      hero.add(spin);
      hero.spin = spin;
      const M = new W.Mason();
      M.put('steel', block(0.34, 0.9, 0.3, 0.08), { x: -0.2, y: 0.55 });
      M.put('steel', block(0.34, 0.9, 0.3, 0.08), { x: 0.2, y: 0.55 });
      M.put(
        'metal',
        soft(
          [
            [0.01, 0.9],
            [0.36, 0.95],
            [0.42, 1.2],
            [0.5, 1.62],
            [0.4, 1.86],
            [0.16, 1.94],
            [0.01, 1.95],
          ],
          20
        )
      );
      M.put('gold', new T.TorusGeometry(0.39, 0.045, 6, 24).rotateX(PI / 2), { y: 1.06 });
      for (const s of [-1, 1]) {
        M.put('metal', new T.SphereGeometry(0.22, 14, 10), { x: s * 0.52, y: 1.72 });
        M.put('steel', drum(0.1, 0.62, 10), { x: s * 0.6, y: 1.12, rz: s * 0.14 });
      }
      M.put(
        'metal',
        turned(
          [
            [0.01, 1.96],
            [0.27, 1.98],
            [0.29, 2.42],
            [0.29, 2.42],
            [0.34, 2.44],
            [0.34, 2.54],
            [0.01, 2.54],
          ],
          22
        )
      );
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * TAU;
        M.put('metal', block(0.17, 0.16, 0.09, 0.02), { x: Math.sin(a) * 0.29, y: 2.6, z: Math.cos(a) * 0.29, ry: a });
      }
      M.put('paint', block(0.4, 0.09, 0.12, 0), { y: 2.27, z: 0.23, tint: '#05070A' });
      M.put('glow', block(0.3, 0.035, 0.05, 0), { y: 2.27, z: 0.285, tint: neon('#9CC7FF', 1.6) });
      M.put('steel', cut(keep(0.92), 0.1, 0.02), { x: 0.82, y: 1.24, z: 0.16, ry: 0.5 });
      M.put('gold', cut(keep(0.5), 0.05), { x: 0.86, y: 1.24, z: 0.24, ry: 0.5 });
      const body = new T.Group();
      M.done(body);
      hero.add(body);
      const cg = new T.PlaneGeometry(0.95, 1.5, 6, 10);
      cg.translate(0, -0.75, 0);
      const cu = { uV: { value: 0 } };
      const cm = W.paper({
        color: 0x8c2f3a,
        roughness: 0.8,
        side: T.DoubleSide,
        vhead: 'uniform float uV;',
        more: cu,
        move: '{ float q = -p.y; p.x *= 1. + q * .28; p.z -= q * q * (.12 + uV * .62) + sin(q * 5. - uTime * (5. + uV * 9.) + position.x * 2.) * q * (.05 + uV * .1); p.y += q * uV * .52; }',
      });
      const cape = new T.Mesh(cg, cm);
      cape.position.set(0, 1.82, -0.32);
      body.add(cape);
      hero.body = body;
      hero.wind = cu.uV;
      const glow = new T.Mesh(
        new T.PlaneGeometry(5, 5).rotateX(-PI / 2),
        new T.MeshBasicMaterial({
          map: W.halo,
          color: 0xffd98a,
          transparent: true,
          blending: T.AdditiveBlending,
          depthWrite: false,
          opacity: 0.5,
        })
      );
      glow.position.y = -0.7;
      hero.add(glow);
      hero.traverse((x) => {
        if (x.layers.mask & 4) W.own(x);
      });
    }
    // what one bought for one's coin, and the other members who ride at this moment (lib/city.js)
    const WAKES = {
      stardust: ['#FFE3A0', '#FFF7DF', '#F2C66B'],
      comet: ['#8FE3FF', '#FFFFFF', '#5A8CFF'],
      ember: ['#FF7A3C', '#FFC24A', '#FF3B2E'],
    };
    const dress = (g, k) => {
      const l = W.look(k);
      const c = g.children[0].children[0];
      c.children[0].material = l.rim;
      c.children[1].material = c.children[2].material = l.face;
    };
    const wake = (at, a, k, dt, v, l = 0.9) => {
      if (WAKES[k] && v > 3 && Math.random() < dt * 40)
        W.life.spray(V(at.x - Math.sin(a) * l, at.y + (l > 0.9 ? 0.4 : -0.55), at.z - Math.cos(a) * l), 0.4, WAKES[k], 2, 1.1, 0.5, 1.5);
    };
    S.dress = (coin, k) => {
      dress(hero, coin);
      S.hue = coin;
      for (const o of mine.values()) steeds.paint(o, coin);
      S.wake = k;
    };
    /* what one rides (mounts.js). Mine are kept, so that one goes from one to the other at once */ const steeds = W.mounts;
    const mine = new Map();
    let mount = null;
    S.steed = 'coin';
    steeds.start(scene, { fine: W.fine, seats: want > 1 ? 42 : 16 });
    const SEAT = new T.Matrix4()
      .makeRotationY(-1.15)
      .scale(V(1.08, 1.08, 1.08))
      .setPosition(0, 0.115, 0);
    const FOLK = W.folk;
    const drop = (g) => {
      if (g.person) {
        FOLK.part(g.person);
        g.person = null;
      }
      g.children[1].visible = true;
    };
    /** somebody gets on this coin */
    const aboard = (g, who) => {
      drop(g);
      const p = FOLK.ready ? FOLK.person(who, 'breathe', { above: true, plant: true, quiet: true, first: g === hero, mood: 0.5 }) : null;
      g.person = p;
      g.children[1].visible = !p;
      if (g === hero) saddle();
      return p;
    };
    /** whoever sits on something else than the coin */ const riding = () => (mount && hero.person ? mount : null);
    const saddle = () => {
      const o = riding();
      for (const x of mine.values()) {
        x.rider = null;
        x.shown = false;
      }
      if (o) {
        o.rider = hero.person;
        o.shown = S.mode === 'ride';
      } else if (hero.person && hero.person.limbs) {
        steeds.off(hero.person);
        hero.person.plant = true;
      }
      hero.visible = S.mode === 'ride' && !o;
      if (hero.person) hero.person.shown = S.mode === 'ride';
    };
    /** what I ride from now on. It is fetched the first time: until it is there, one keeps what one has */
    /** the roofs of the town, for whoever flies: read once, before the first flight. Without them, what one knows of the buildings is enough */ let roofed =
      null;
    const heights = () => {
      roofed =
        roofed ||
        Promise.race([
          Promise.resolve(S.garden)
            .then(() => light.above())
            .then((f) => {
              roofs = f;
            }),
          new Promise((ok) => {
            setTimeout(ok, 6000);
          }),
        ]).catch(() => {});
      return roofed;
    };
    S.mount = async (kind) => {
      S.steed = kind;
      if (kind !== 'coin') {
        await Promise.all([steeds.need(kind), kind === 'copter' ? heights() : null]);
        if (!mine.has(kind)) {
          const o = steeds.make(kind, { first: true, hue: S.hue });
          if (o) {
            o.shown = false;
            mine.set(kind, o);
          }
        }
      }
      if (S.steed !== kind) return;
      const was = mount;
      mount = kind === 'coin' ? null : mine.get(kind) || null;
      if (was !== mount) land();
      saddle();
      if (!mount && W.motor) W.motor(null);
      W.stale = true;
    };
    const sail = (g, v, to, dt) => {
      const p = g.person;
      if (!p) return;
      p.shown = g.visible;
      if (!g.visible) return;
      g.updateMatrix();
      p.m.multiplyMatrices(g.matrix, SEAT);
      FOLK.surf(p, v, to, dt);
    };
    /** who I am here. Another one can be chosen at any time */
    S.who = 'm07';
    S.me = async (who) => {
      S.who = who;
      if (!FOLK.ready) return;
      if (!FOLK.kinds.has(who) && FOLK.need) await FOLK.need(who);
      if (S.who === who) aboard(hero, who);
    };
    const crowd = (S.crowd = new Map());
    const seats = want > 1 ? 40 : 14;
    /** what somebody else rides: the coin until the rest has been fetched */ const equip = (o) => {
      if (o.steed === (o.o ? o.o.kind : 'coin') || !o.g.person) return;
      if (o.o) {
        steeds.drop(o.o);
        o.o = null;
        steeds.off(o.g.person);
        o.g.person.plant = true;
      }
      if (o.steed !== 'coin' && steeds.can[o.steed]) {
        if (steeds.kinds.has(o.steed)) {
          o.o = steeds.make(o.steed, { hue: o.coin });
          if (o.o) o.o.rider = o.g.person;
        } else
          steeds.need(o.steed).catch(() => {
            o.steed = 'coin';
          });
      }
      o.g.children[0].visible = o.g.children[2].visible = !o.o;
      o.wide = o.o ? { horse: 1.5, car: 2.7, copter: 4.4 }[o.steed] : 1.4;
      if (o.tag) o.tag.position.y = o.o ? { horse: 2.55, car: 1.75, copter: 3.9 }[o.steed] : 2.8;
    };
    const g0 = (o) => o.g;
    const num = (id) => parseInt(String(id).slice(0, 6), 16) || 0;
    const faceOf = (who, id) => (FOLK.who.some((x) => x[0] === who) ? who : FOLK.who[num(id) % FOLK.who.length][0]);
    /* who did not choose looks the same for everybody, for as long as the ride lasts */ const whose = (who, id) => {
      const f = faceOf(who, id);
      if (FOLK.kinds.has(f)) return f;
      const g = FOLK.who.find((x) => x[0] === f)[1];
      const l = [...FOLK.kinds.values()].filter((k) => k.g === g);
      return (l[num(id) % Math.max(1, l.length)] || [...FOLK.kinds.values()][0]).id;
    };
    S.others = (list) => {
      const seen = new Set();
      for (const [id, x, z, a, coin, k, name, who, steed = 'coin', high = 0, badge = 0] of list) {
        seen.add(id);
        let o = crowd.get(id);
        if (!o) {
          if (crowd.size >= seats) continue;
          const g = hero.clone(true);
          g.visible = true;
          g.traverse((x) => {
            if (x.layers.mask & 32) {
              x.layers.disable(5);
              x.layers.enable(2);
            }
          });
          g.children[1].visible = true;
          g.position.set(x, Math.max(0.1, W.height(x, z)) + 0.95, z);
          g.rotation.y = a;
          g.scale.setScalar(0.01);
          scene.add(g);
          o = { g, coin: '', tag: null, ring: W.ringOf(badge), high: 0 };
          g.add(o.ring);
          crowd.set(id, o);
        }
        if (!o.tag || o.name !== name || o.badge !== badge || o.face !== faceOf(who, id)) {
          if (o.tag) {
            g0(o).remove(o.tag);
            W.unsign(o.tag);
          }
          o.tag = W.above(name, badge, faceOf(who, id));
          o.tag.position.y = FOLK.ready ? 2.8 : 3.7;
          o.g.add(o.tag);
          W.ringOf(badge, o.ring);
        }
        if (o.coin !== coin) {
          o.coin = coin;
          dress(o.g, coin);
          steeds.paint(o.o, coin);
        }
        if (FOLK.ready && (o.who !== who || !o.met)) {
          o.who = who;
          o.met = true;
          aboard(o.g, whose(who, id));
          if (o.o) o.o.rider = o.g.person;
        }
        Object.assign(o, {
          x,
          z,
          a,
          wake: k,
          gone: false,
          name,
          badge,
          face: faceOf(who, id),
          steed: steeds.can[steed] ? steed : 'coin',
          far: high,
        });
        equip(o);
      }
      for (const [id, o] of crowd) if (!seen.has(id)) o.gone = true;
    };
    W.moving.push((t, dt) => {
      for (const [id, o] of crowd) {
        const g = o.g;
        const q = 1 - Math.exp(-dt * 1.9);
        const dx = o.x - g.position.x;
        const dz = o.z - g.position.z;
        g.position.x += dx * q;
        g.position.z += dz * q;
        const e = o.o;
        const earth = Math.max(e ? 0.02 : 0.1, W.groundAt(g.position.x, g.position.z));
        o.high = lerp(o.high, e && e.kind === 'copter' ? o.far : 0, q);
        const y = earth + (e ? o.high : 0.95 + Math.sin(t * 2.1 + g.id) * 0.07);
        g.position.y = lerp(g.position.y, y, 1 - Math.exp(-dt * 7));
        const d = Math.atan2(Math.sin(o.a - g.rotation.y), Math.cos(o.a - g.rotation.y));
        const spun = d * (1 - Math.exp(-dt * 5));
        g.rotation.y += spun;
        g.children[0].rotation.y = t * 1.5;
        const s = lerp(g.scale.x, o.gone ? 0 : 1, 1 - Math.exp(-dt * 6));
        g.scale.setScalar(Math.max(0.01, s));
        o.ring.position.y = (earth + 0.09 - g.position.y) / Math.max(0.01, g.scale.x);
        o.ring.scale.setScalar(o.wide || 1.4);
        const v = Math.hypot(dx, dz) * 2;
        wake(g.position, g.rotation.y, o.wake, dt, v);
        if (e) {
          const w = (Math.hypot(dx, dz) * q) / Math.max(dt, 1e-3);
          lie(e, g.position.x, g.position.z, g.rotation.y, dt, o);
          steeds.step(
            e,
            {
              x: g.position.x,
              y: g.position.y - o.high,
              z: g.position.z,
              a: g.rotation.y,
              v: w,
              turn: spun / Math.max(dt, 1e-3),
              up: o.high,
              pitch: o.pitch,
              roll: o.roll,
              size: s,
              near: g.position.distanceTo(camera.position) < 45,
              push: v > 1,
            },
            dt
          );
          steeds.sit(e, g.person, dt);
        } else sail(g, clamp(v / 22), clamp(d * 1.5, -1, 1), dt);
        if (o.gone && s < 0.03) {
          if (e) steeds.drop(e);
          if (o.tag) W.unsign(o.tag);
          drop(g);
          scene.remove(g);
          crowd.delete(id);
        }
      }
    });
    const torch = {
      at: W.light.uTorchP.value,
      tone: W.light.uTorchC.value,
      set(k) {
        this.tone.set(1, 0.746, 0.456).multiplyScalar(k);
      },
    };
    const R = { x: (Math.random() - 0.5) * 7, z: 98 + Math.random() * 7, y: 3, a: PI, v: 0, turn: 0, hop: 0, vy: 0 };
    S.ridePlace = R;
    S.push = { x: 0, y: 0, fast: false };
    const FOOT = {
      pocket: 10.2,
      bet: 19.6,
      pact: 12.4,
      lock: 6.8,
      opps: 11.4,
      trade: 14.6,
      people: 12,
      post: 7.4,
      vault: 11.4,
      earn: 11,
      apps: 8.4,
      launch: 9.2,
      sale: 8.6,
      clean: 11.5,
      track: 11.6,
      swap: 8.2,
      info: 5,
      bank: 9.4,
      perps: 15.4,
    };
    const walls = [];
    for (const p of W.PLAN) if (FOOT[p.key]) walls.push([p.x, p.z, FOOT[p.key]]);
    for (const [x, z] of W.taken) walls.push([x, z, 4.7]);
    /* what is thin, and stops a horse or a car: the lamps, the trunks of the trees */ let thin = null;
    const slim = () => {
      if (!thin) {
        thin = W.posts.map(([x, , z]) => [x, z, 0.22]);
        for (const [k, r] of [
          ['round', 0.4],
          ['pine', 0.34],
          ['cypress', 0.7],
          ['palm', 0.3],
        ])
          for (const [x, , z, q] of (W.greenery && W.greenery[k]) || []) thin.push([x, z, r * q]);
      }
      return thin;
    };
    const away = (o, list, m) => {
      for (const [x, z, r] of list) {
        const dx = o.x - x;
        const dz = o.z - z;
        const n = r + m;
        if (Math.abs(dx) > n || Math.abs(dz) > n) continue;
        const d = Math.hypot(dx, dz);
        if (d < n && d > 0.001) {
          o.x = x + (dx / d) * n;
          o.z = z + (dz / d) * n;
        }
      }
    };
    const reach = (o) => {
      const d = Math.hypot(o.x, o.z);
      if (d > 320) {
        o.x *= 320 / d;
        o.z *= 320 / d;
      }
    };
    /** nobody goes through a wall. m: how much room it takes, wide: half of its width */
    const solid = (o, m = 1.1, wide = 0) => {
      away(o, walls, m);
      if (wide) away(o, slim(), wide);
      for (const [x, z, s, c] of W.life.tram || []) {
        const u = clamp((o.x - x) * s + (o.z - z) * c, -3.3, 3.3);
        const px = x + s * u;
        const pz = z + c * u;
        const d = Math.hypot(o.x - px, o.z - pz);
        const n = 1.25 + (wide || 0.8);
        if (d < n && d > 0.001) {
          o.x = px + ((o.x - px) / d) * n;
          o.z = pz + ((o.z - pz) / d) * n;
        }
      }
      /* the tram pushes aside whoever stands in its way */ const d = Math.hypot(o.x, o.z);
      const gate = Math.abs(o.x) < 1.35 && o.z > 0;
      if (!gate && d > 21.5 - m && d < 28.5 + m) {
        const k = d > 25 ? 28.5 + m : 21.5 - m;
        o.x *= k / d;
        o.z *= k / d;
      } else if (gate && d > 20.4 && d < 29.6) {
        const free = Math.max(0.12, 1.75 - (wide || 0.6));
        o.x = clamp(o.x, -free, free);
      }
      const kx = o.x;
      const kz = o.z + 5.5;
      const h = 9.5 + m;
      if (Math.abs(kx) < h && Math.abs(kz) < h) {
        if (Math.abs(kx) > Math.abs(kz)) o.x = Math.sign(kx) * h;
        else o.z = Math.sign(kz) * h - 5.5;
      }
      const tx = o.x;
      const tz = o.z - 11.6;
      const td = Math.hypot(tx, tz);
      const u = 6.1 + m;
      if (td < u && td > 0.001) {
        o.x = (tx / td) * u;
        o.z = 11.6 + (tz / td) * u;
      }
      reach(o);
    };
    /** is there room there for something that stands on the ground, and what is around: for the places where chests can hide (tools/world/spots.py) */ S.land =
      {
        free: (x, z, m = 1.1, wide = 0.9) => {
          const o = { x, z };
          solid(o, m, wide);
          return Math.hypot(o.x - x, o.z - z) < 1e-6;
        },
        walls,
        thin: () => slim(),
        top: (x, z) => topAt(x, z),
      };
    /** how the ground leans under what stands on it, from one end to the other */
    const lie = (e, x, z, a, dt, o) => {
      const l = e.kind === 'car' ? 1.5 : 0.75;
      const w = e.kind === 'car' ? 1 : 0.4;
      const s = Math.sin(a);
      const c = Math.cos(a);
      const h = (u, v) => Math.max(0.02, W.groundAt(x + s * u + c * v, z + c * u - s * v));
      const q = 1 - Math.exp(-dt * 9);
      o.pitch = lerp(o.pitch || 0, -Math.atan((h(l, 0) - h(-l, 0)) / (2 * l)), q);
      o.roll = lerp(o.roll || 0, Math.atan((h(0, w) - h(0, -w)) / (2 * w)) * (e.kind === 'horse' ? 0.25 : 1), q);
    };
    /** the lowest a helicopter goes: over the roofs and the trees, down to the ground where there is room for it */
    const under = (x, z) => {
      let y = 0;
      for (const s of W.sites.values()) {
        const d = Math.hypot(x - s.x, z - s.z) - s.r;
        if (d < 9) y = Math.max(y, (s.y + s.top + 5) * smooth(9, 3, d));
      }
      for (const [u, v] of W.taken) {
        const d = Math.hypot(x - u, z - v);
        if (d < 13) y = Math.max(y, (W.height(u, v) + 13) * smooth(13, 8, d));
      }
      for (const [u, v, r] of slim()) {
        const d = Math.hypot(x - u, z - v);
        if (d < 7) y = Math.max(y, (W.height(u, v) + (r === 0.22 ? 7 : 11)) * smooth(7, 4.5, d));
      }
      return y;
    };
    S.ride = (on) => {
      stop();
      if (on === (S.mode === 'ride')) return;
      S.mode = on ? 'ride' : 'look';
      S.kick = S.shake = 0;
      if (!on) S.loose();
      R.on = on;
      land();
      saddle();
      if (!on) {
        torch.set(0);
        if (W.motor) W.motor(null);
      }
      if (on) {
        rig.zoom = hero.person ? steeds.can[mount ? mount.kind : 'coin'].zoom * (camera.aspect < 1 ? 0.84 : 1) : 13;
        rig.el = mount && mount.kind === 'copter' ? 0.2 : 0.17;
        rig.az = R.a + PI;
      } else {
        rig.zoom = 150;
        rig.el = 0.42;
      }
      S.turned = 0;
    };
    S.hop = () => {
      const h = steeds.can[riding() ? mount.kind : 'coin'].hop;
      if (h && R.hop <= 0.02) R.vy = h;
    };
    /** back on the ground, at rest */ const land = () => {
      R.hop = R.vy = R.v = R.turn = 0;
      R.lift = 0;
      S.stick.x = S.stick.y = 0;
      if (air) air.s.spin = 0;
      for (const o of mine.values()) if (o.kind === 'copter') o.spin = 0;
      if (S.flies()) {
        const w = wings();
        const spot = w.near(R.x, R.z, R.a);
        if (spot) [R.x, R.z] = spot;
        w.put(R.x, R.z, R.a);
      }
      rig.zoom =
        S.mode === 'ride' && hero.person ? steeds.can[mount ? mount.kind : 'coin'].zoom * (camera.aspect < 1 ? 0.84 : 1) : rig.zoom;
    };
    S.flies = () => !!riding() && !!steeds.can[mount.kind].flies;
    /** carried over the roofs, to the door of a building */
    let trip = null;
    /** to a building, or to somebody: { x, z, a } */ S.travel = (key) =>
      new Promise((ok) => {
        const s = typeof key === 'object' ? { x: key.x, z: key.z, r: 1.5, face: key.a + PI / 2 } : W.sites.get(key);
        if (!s) {
          ok();
          return;
        }
        if (trip) trip.ok();
        const a = s.face || 0;
        const to = { x: s.x + Math.sin(a) * (s.r + 4), z: s.z + Math.cos(a) * (s.r + 4) };
        solid(to);
        const d = Math.hypot(to.x - R.x, to.z - R.z);
        trip = { x: R.x, z: R.z, to, a: a + PI, t: 0, sec: clamp(1.3 + d / 75, 1.4, 4.2), up: clamp(d * 0.3, 5, 46), ok };
      });
    const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const carry = (dt) => {
      const g = trip;
      const o = riding();
      const flies = S.flies();
      g.t += dt / g.sec;
      const k = ease(clamp(g.t));
      const h = Math.atan2(g.to.x - g.x, g.to.z - g.z);
      const far3 = Math.hypot(g.to.x - g.x, g.to.z - g.z) > 3;
      R.x = lerp(g.x, g.to.x, k);
      R.z = lerp(g.z, g.to.z, k);
      const want = k > 0.86 || !far3 ? g.a : h;
      R.a += angle(want - R.a) * (1 - Math.exp(-dt * 6));
      const arc = Math.sin(PI * clamp(g.t)) * g.up;
      if (flies) {
        R.lift = Math.max(arc, R.lift * Math.exp(-dt * (g.t > 0.6 ? 2.4 : 0.6)), Math.min(topAt(R.x, R.z) + 2 - R.y, R.lift + dt * 30));
        R.hop = 0;
      } else R.hop = arc;
      R.vy = 0;
      R.v = far3 ? Math.sin(PI * clamp(g.t)) * 26 : 0;
      /* a horse and a car do not fly: they go out of sight at one end, and they are there at the other */ R.size =
        o && !flies ? Math.max(0.001, 1 - smooth(0.04, 0.16, g.t) + smooth(0.86, 0.98, g.t)) : 1;
      rig.el = lerp(rig.el, 0.2, 1 - Math.exp(-dt * 2.2));
      if (g.t > 0.7) R.face = 1.6;
      /* one arrives behind the rider, in front of the door */ if (g.t >= 1) {
        R.hop = R.v = 0;
        R.size = 1;
        trip = null;
        if (flies) {
          const w = wings();
          w.put(R.x, R.z, R.a, R.y + R.lift);
          w.s.settle = true;
        }
        g.ok();
      }
    };
    /** the helicopter (fly.js). Its roofs: heights(), above */
    let roofs = null;
    let air = null;
    const topAt = (x, z) => {
      const g = Math.max(W.groundAt(x, z), 0);
      if (!roofs) return Math.max(g, under(x, z));
      const h = roofs(x, z);
      return h > g ? h : g;
    };
    S.wing = () => wings().s;
    S.wing.step = (dt) => soar(dt);
    const wings = () => (air = air || W.flight({ top: topAt, land: W.groundAt }));
    S.stick = { x: 0, y: 0 };
    /** the ground below, or the sea */ const earth = () => Math.max(W.groundAt(R.x, R.z), 0);
    /** what one asks: each thing on its own with keys and a mouse, or the way to go with a thumb */ const asked = (dt) => {
      const p = S.push;
      const m = S.stick;
      if (p.hand) {
        const q = Math.exp(-dt * 1.25);
        /* the mouse lets go little by little */ m.x *= q;
        m.y *= q;
        return {
          up: p.up || 0,
          turn: p.turn || 0,
          lean: clamp((p.lean || 0) + m.y, -1, 1),
          side: clamp((p.side || 0) + m.x, -1, 1),
          fast: p.fast,
        };
      }
      const c = (x) => Math.sign(x) * clamp((Math.abs(x) - 0.14) / 0.8);
      return { up: p.up || 0, turn: c(p.x) * 0.92, lean: c(p.y), side: 0, fast: p.fast, auto: true };
    };
    const soar = (dt) => {
      const w = wings();
      const q = w.s;
      if (q.x !== R.x || q.z !== R.z || q.a !== R.a) w.put(R.x, R.z, R.a, R.lift > 0.05 ? R.y + R.lift : null);
      /* it was moved by something else */ w.step(asked(dt), dt);
      R.x = q.x;
      R.z = q.z;
      R.a = q.a;
      R.v = q.fore;
      R.speed = q.v;
      R.turn = q.w;
      R.vy = q.vy;
      R.y = earth();
      R.lift = Math.max(0, q.y - R.y);
      if (q.bump > 2.2) {
        S.shake = Math.max(S.shake || 0, clamp(q.bump / 16));
        if (W.sound) W.sound('thud');
        W.life.spray(w1.set(R.x, q.y + 2.6, R.z), 1.4, ['#ffe2a8', '#ffffff', '#c9b28a'], 14, 7, 1, 0.8);
      }
      if (q.set > 0.25) {
        S.shake = Math.max(S.shake || 0, 0.12);
        if (W.sound) W.sound('set');
      }
      if (S.onair && (q.off || q.set)) S.onair(q.off);
      return q;
    };
    const drive = (t, dt) => {
      const p = S.push;
      if (trip && (p.x || p.y) && trip.t > 0.6) {
        const g = trip;
        trip = null;
        R.size = 1;
        g.ok();
      }
      const o = riding();
      const kind = o ? o.kind : 'coin';
      const C = steeds.can[kind];
      const l = Math.min(1, Math.hypot(p.x, p.y));
      let want = l * C.most[p.fast ? 1 : 0];
      let turn = 0;
      let wish = 0;
      if (l > 0.08 && !C.flies) {
        const a = rig.az + PI - Math.atan2(p.x, p.y);
        /* to the right of the picture is a smaller angle */ const d = angle(a - R.a);
        wish = clamp(d);
        if (C.bend) {
          const v = Math.abs(R.v);
          const behind = kind === 'car' && Math.abs(d) > 2.2;
          if (behind && R.v < 2) {
            want = -6.5 * l;
            const e = angle(a + PI - R.a);
            wish = -clamp(e, -1, 1);
            turn = clamp(e * 2.4, -1, 1) * Math.min(1, v / C.bend);
          } else {
            if (behind) want = 0;
            const most = Math.min(C.agile, (v + C.slow) / C.bend, C.grip / Math.max(v, 1));
            turn = clamp(d * 3, -most, most);
            want *= 1 - 0.5 * clamp(Math.abs(d) / 1.5);
          }
        } else turn = clamp(d * 3.4, -C.agile, C.agile);
        R.a += turn * dt;
      }
      let q = null;
      if (C.flies && !trip) q = soar(dt);
      else {
        R.speed = null;
        R.v = lerp(R.v, want, 1 - Math.exp(-dt * (Math.abs(want) > Math.abs(R.v) && want * R.v >= 0 ? C.push : C.stop)));
        if (Math.abs(R.v) < 0.02 && !want) R.v = 0;
        R.turn = lerp(R.turn, turn, 1 - Math.exp(-dt * 7));
      }
      if (trip) carry(dt);
      else if (!q) {
        R.x += Math.sin(R.a) * R.v * dt;
        R.z += Math.cos(R.a) * R.v * dt;
        const x = R.x;
        const z = R.z;
        solid(R, C.r, o ? C.wide : 0);
        /* stopped by a wall */ if (o && Math.hypot(R.x - x, R.z - z) > Math.abs(R.v) * dt * 0.6) R.v *= Math.exp(-dt * 5);
        R.vy -= 17 * dt;
        R.hop = Math.max(0, R.hop + R.vy * dt);
        if (!R.hop) R.vy = 0;
      }
      const land0 = W.groundAt(R.x, R.z);
      const sea2 = land0 < 0.15;
      const wave = Math.sin(t * 1.3 + R.x * 0.1);
      const g = o
        ? Math.max(land0, sea2 ? 0.02 + wave * 0.05 : 0)
        : Math.max(land0, sea2 ? 0.1 + wave * 0.12 : 0) + 0.95 + Math.sin(t * 2.1) * 0.07;
      if (!q) R.y = lerp(R.y, g, 1 - Math.exp(-dt * (o ? 14 : 9)));
      const high = C.flies ? R.lift : R.hop;
      hero.position.set(R.x, R.y + high, R.z);
      R.high = high;
      R.room = o ? C.r - 1 : 0;
      /* those who walk step aside, more or less */ const v = Math.abs(R.v);
      const s = Math.sin(R.a);
      const c = Math.cos(R.a);
      if (o) {
        lie(o, R.x, R.z, R.a, dt, R);
        steeds.step(
          o,
          {
            x: R.x,
            y: R.y,
            z: R.z,
            a: R.a,
            v: R.v,
            turn: R.turn,
            up: high,
            pitch: R.pitch,
            roll: R.roll,
            push: l,
            want: wish,
            size: R.size,
            on: S.mode === 'ride',
            real: q,
            rise: clamp(0.5 - R.vy / (2 * (C.hop || 1))),
          },
          dt
        );
        steeds.sit(o, hero.person, dt);
        o.shown = R.size === undefined || R.size > 0.01;
        hero.person.shown = o.shown;
        if (W.motor) W.motor(o, R.v, l);
      } else {
        hero.rotation.set(R.v * 0.007, R.a, clamp(-R.turn * 0.1 * (R.v / 15), -0.42, 0.42), 'YXZ');
        hero.spin.rotation.y = t * 1.5;
        sail(hero, clamp(R.v / 24 + R.hop * 0.25), clamp(R.turn * 0.45 * clamp(R.v / 8), -1, 1), dt);
        hero.wind.value = lerp(hero.wind.value, clamp(R.v / 24), 0.1);
      }
      wake(hero.position, R.a, S.wake, dt, v, C.tail);
      const night = W.hourNow.night;
      if (kind === 'car') {
        torch.at.set(R.x + s * 8.5, R.y + 2.2, R.z + c * 8.5);
        torch.set(11 * night);
      } else {
        torch.at.set(R.x + Math.sin(rig.az) * 2.4, R.y + high + 3.1, R.z + Math.cos(rig.az) * 2.4);
        torch.set(5 * night);
      }
      if (sea2 && v > 5 && high < 1 && Math.random() < dt * (o ? 60 : 34))
        W.life.spray(
          w1.set(R.x - s * (C.tail || 0), R.y + (o ? 0.1 : -0.85), R.z - c * (C.tail || 0)),
          o ? 1.1 : 0.7,
          ['#ffffff', '#cfeef5'],
          o ? 5 : 3,
          o ? 3.4 : 2.6,
          6,
          0.7
        );
      /* dust: under the hooves and behind the wheels on the earth, never on the paved streets, and all around when the blades are near the ground */ if (
        !sea2 &&
        o
      ) {
        const DUST = ['#1f1a11', '#19150d', '#262015'];
        if (C.flies) {
          if (high < 7 && (o.spin || 0) > 0.6 && Math.random() < dt * 40) {
            const a = Math.random() * TAU;
            W.life.spray(w1.set(R.x + Math.cos(a) * 4.2, R.y + 0.25, R.z + Math.sin(a) * 4.2), 0.8, DUST, 2, 3.2, 0.6, 1.2);
          }
        } else if (
          high < 0.1 &&
          v > 6 &&
          W.roadAt(R.x, R.z) > 0.6 &&
          Math.random() < dt * (kind === 'horse' ? 16 : 10 + Math.abs(R.turn) * v * 1.4)
        )
          W.life.spray(w1.set(R.x - s * C.tail, R.y + 0.12, R.z - c * C.tail), 0.4, DUST, 2, 1.3, -0.5, 0.9);
      }
      S.turned = Math.max(0, (S.turned || 0) - dt);
      if (R.face > 0) {
        R.face -= dt;
        if (!S.turned && !l) rig.az += angle(R.a + PI - rig.az) * (1 - Math.exp(-dt * 3.4));
      } else if (!S.turned && (v > 1 || (q && !q.on))) {
        const d = angle((R.v < 0 ? R.a + PI : R.a) + PI - (R.v < 0 ? PI : 0) - rig.az);
        rig.az += d * (1 - Math.exp(-dt * (o ? C.follow : 1.5)));
        rig.el = lerp(
          rig.el,
          (C.tilt || 0.2) + (q && q.vy < -0.5 && R.lift < 30 ? 0.16 : 0) /* going down, one looks at the ground */,
          1 - Math.exp(-dt * 0.8)
        );
      }
      if (!S.turned && (v > 1 || (q && !q.on))) {
        const e = Math.exp(-dt * 2.6);
        gaze.a *= e;
        gaze.e *= e;
      }
      S.shake = (S.shake || 0) * Math.exp(-dt * 6);
      S.kick = lerp(S.kick || 0, o && kind !== 'horse' ? clamp((v - 9) / 28) * (camera.aspect < 1 ? 5 : 7) : 0, 1 - Math.exp(-dt * 2));
      rig.r = lerp(rig.r, clamp(rig.zoom, 3.4, 60) * (1 + v * 0.006), 1 - Math.exp(-dt * 5));
      rig.at.lerp(w1.set(R.x, R.y + (C.flies ? high : high * 0.6) + (hero.person ? C.eye : 1.9), R.z), 1 - Math.exp(-dt * (o ? 14 : 11)));
      S.near = null;
      let b = 1e9;
      for (const s2 of W.sites.values()) {
        const d = Math.hypot(R.x - s2.x, R.z - s2.z) - s2.r;
        if (d < 9 && d < b) {
          b = d;
          S.near = { site: s2.key };
        }
      }
      for (const s2 of W.life.isles || []) if (Math.hypot(R.x - s2.at.x, R.z - s2.at.z) < 20) S.near = { isle: s2 };
    };

    /** one's own badge, above one's own head */ let own = null;
    S.medal = (level) => {
      if (own) scene.remove(own);
      own = W.medal(level, 0.5);
      own.visible = false;
      scene.add(own);
      W.stale = true;
    };
    W.moving.push((t) => {
      if (!own) return;
      const on = S.mode === 'ride' && !!hero.person && !(R.size < 0.5);
      own.visible = on;
      if (on)
        own.position.set(
          R.x,
          R.y + (R.high || 0) + { horse: 2.95, car: 2.1, copter: 4.3, coin: 2.5 }[mount ? mount.kind : 'coin'] + Math.sin(t * 1.6) * 0.04,
          R.z
        );
    });
    /** the people of the town (people.js): they come once it stands. A small telephone meets fewer of them */
    S.people = async () => {
      const many = tier >= 2 ? 88 : want > 1 ? 46 : tier ? 34 : 18;
      FOLK.rider = R;
      R.on = S.mode === 'ride';
      await FOLK.start(scene, { fine: tier >= 2, kindsMost: tier >= 2 ? 16 : want > 1 ? 10 : tier ? 8 : 6, rows: many + seats + 2 });
      await S.me(S.who);
      saddle();
      FOLK.streets(many, scene);
      W.stale = true;
    };

    /** the shadow of what I ride, at each picture: how far its middle is in front, how high, how large it is */ const WHOLE = {
      horse: [0.25, 1.25, 1.95],
      car: [0, 0.55, 2.7],
      copter: [-0.95, 1.8, 6.3],
      coin: [0, 0.35, 1.7],
    };
    const cling = () => {
      if (S.mode !== 'ride' || !hero.person || S.mapped) {
        light.follow(null);
        return;
      }
      const [d, h, r] = WHOLE[mount ? mount.kind : 'coin'];
      w1.set(R.x + Math.sin(R.a) * d, hero.position.y + h, R.z + Math.cos(R.a) * d);
      light.follow(w1, r);
    };
    // ---------------- one picture after the other ----------------
    let last = 0;
    let time = 0;
    let shade = 0;
    const run = W.pacer({
      steps: RUNGS.length - 1,
      from,
      hard: bare > 0 ? bare : Infinity,
      set: shine,
      keep: (k) => {
        if (S.onpace) S.onpace(`${want}:${k}`);
      },
    });
    W.frame = 0;
    S.running = false;
    let busy = 0;
    /** somebody does something: sixty pictures a second for a while, then thirty are enough for a town that lives by itself */ S.stir = (
      sec = 5
    ) => {
      busy = Math.max(busy, performance.now() + sec * 1000);
    };
    const tick = (ms) => {
      if (!S.running) return;
      requestAnimationFrame(tick);
      const calm = S.quiet || (ms > busy && S.mode === 'look' && !rig.goal);
      const raw = (ms - last) / 1000;
      if (
        raw <
        (S.quiet || (calm && ms > busy + 90_000) /* and twenty when nobody has touched it for a minute and a half */
          ? 0.047
          : calm
            ? 0.0305
            : 0.0145)
      )
        return;
      last = ms;
      S.draw(Math.min(0.1, Math.max(0.001, raw)));
      if (!calm && raw < 0.5 && !document.hidden) run.frame(raw);
    };
    for (const k of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchmove']) addEventListener(k, () => S.stir(), { passive: true });
    /** the photographs of the walls, of the ground and of the leaves come twice: light ones for a town seen from the sky, and as fine as this device can take as soon as somebody comes near or rides. Nobody waits for them, and whoever stays in the sky never carries them */ let nearby = false;
    S.sharpen = () => {
      nearby = true;
      return Promise.all([S.matter.sharpen(), S.garden.then(() => W.garden.sharpen && W.garden.sharpen())]);
    };
    S.draw = (dt) => {
      W.frame += 1;
      time += dt;
      W.skyUniforms.uTime.value = time;
      step(dt);
      if (!nearby && !S.mapped && (S.mode === 'ride' || rig.r < 90)) S.sharpen();
      if (S.mode === 'ride' && !S.mapped) drive(time, dt);
      place();
      W.live(time, dt);
      W.folk.tick(camera, dt);
      steeds.tick(camera);
      if (S.onframe) S.onframe(time, dt);
      shade += dt;
      renderer.info.reset();
      scene.updateMatrixWorld();
      if (W.stale) light.shade.stale();
      const beat = shade > (tier >= 2 ? 0.03 : 0.08);
      light.frame(camera.position, rig.at, rig.r, beat);
      if (beat) shade = 0;
      cling();
      if (!S.seen || W.unseen) {
        S.seen = true;
        W.unseen = false;
        light.see();
      }
      W.stale = false;
      if (W.garden.ready) {
        W.garden.look(camera);
        W.garden.walk(camera.position);
      }
      W.trim(camera.position, (2 * Math.tan((camera.fov * PI) / 360)) / renderer.domElement.height);
      renderer.toneMappingExposure = S.exposure;
      if (lens) {
        if (mirror && sea.u.uMirror.value) mirror();
        renderer.setRenderTarget(lens.main);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        lens.draw(W.hourNow.night, S.exposure, time);
        proof += 1;
        if (proof === 3 && blank()) {
          dim();
          renderer.render(scene, camera);
          if (S.onpace) S.onpace(S.careful());
        }
      } else renderer.render(scene, camera);
    };
    S.start = () => {
      if (S.running) return;
      S.stir(12);
      S.running = true;
      last = performance.now();
      requestAnimationFrame(tick);
    };
    S.stop = () => {
      S.running = false;
    };
    addEventListener('resize', () => S.size());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) S.stop();
      else if (S.wanted) S.start();
    });
    S.setHour(hour, cloud);
    place();
    told(0.8);
    await rest();
    /* the drawing programs are made ready before the first picture, without holding the page */ scene.updateMatrixWorld();
    renderer.setRenderTarget(lens ? lens.main : null);
    const ready = [renderer.compileAsync(scene, camera), light.shade.ready()];
    renderer.setRenderTarget(null);
    await Promise.race([
      Promise.all(ready),
      new Promise((ok) => {
        setTimeout(ok, 9000);
      }),
    ]).catch(() => {});
    told(0.97);
    await rest();
    return S;
  }
  W.stage = stage;
})();
