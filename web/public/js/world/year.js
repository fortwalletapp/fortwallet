'use strict';
// Fort City in the first days of a year (views/world.js says when: from the 31st of December to the end of January). Whoever comes in finds the night, a show above the castle, the number of the
// year written in the sky, then the day that rises to the hour it really is. A little snow falls: more at the beginning, hardly any after. Nobody waits for it: everything works meanwhile.
// Each rocket is computed by the graphics card, from the time since it burst: a flower of sparks with their trails costs nothing to the page.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, lerp, V } = W;
  const L = W.life;
  const NIGHT = 22.2;
  const GOLD = ['#FFF1C9', '#FFB23E'];
  const TONES = [
    GOLD,
    ['#EAF4FF', '#5C9DFF'],
    ['#E9FFF3', '#3FE39A'],
    ['#F8ECFF', '#B25CFF'],
    ['#FFF0E6', '#FF6E4A'],
    ['#EFFFFE', '#36D6E7'],
    ['#FFF', '#FF4F7D'],
  ];
  const rnd = Math.random;
  const pick = (l) => l[Math.floor(rnd() * l.length)];

  // ---------------- a rocket that has burst ----------------
  const HEAD =
    'attribute vec3 seed; attribute float lag; attribute float side; uniform float uT, uSize, uDrag, uFall, uLong, uTrail, uMode, uH; uniform vec3 uA, uB, uTilt; varying vec4 vC; vec3 turn(vec3 p, vec3 r){ float c = cos(r.x), s = sin(r.x); p.yz = mat2(c, s, -s, c) * p.yz; c = cos(r.y); s = sin(r.y); p.xz = mat2(c, s, -s, c) * p.xz; return p; } vec3 spark(float lag, out float life){ vec3 d = position; float v = uSize * (.84 + .3 * seed.x); if (uMode == 1.) { float a = seed.y * 6.2831; d = turn(vec3(cos(a), 0., sin(a)), uTilt); v = uSize * (.97 + .06 * seed.x); } else if (uMode == 3.) { float n = floor(seed.z * 15.); float a = n * 2.399 + uTilt.y; float y = .1 + .85 * fract(n * .618); d = normalize(vec3(cos(a) * sqrt(1. - y * y), y, sin(a) * sqrt(1. - y * y)) + (seed - .5) * .07); v = uSize * (.62 + .5 * seed.x); } float t = max(0., uT - lag * uTrail); float e = 1. - exp(-uDrag * t); vec3 p = d * v * e; p.y -= uFall / uDrag * (t - e / uDrag); float k = uT / (uLong * (.78 + .44 * seed.z)); life = (1. - smoothstep(.45, 1., k)) * step(.001, uT); if (uMode == 4.) life *= mix(1., step(.55, fract(seed.x * 9. + uT * (9. + 6. * seed.y))) * 1.7, smoothstep(.25, .45, k)); vec3 c = mix(vec3(1.) , uA, smoothstep(0., .12, k)); c = mix(c, uB, smoothstep(.12, .5, k + seed.y * .15)); vC = vec4(c * life * (1. - lag * .86) * mix(3.2, 1.5, smoothstep(0., .3, k)), 1.); return p; }';
  let flower = null;
  let heads = null;
  const seeds = () => {
    const N = W.fine ? 230 : 120;
    const STEP = 6;
    const p = [];
    const q3 = [];
    const l = [];
    const e = [];
    const ix = [];
    const hp = [];
    const hs = [];
    for (let i = 0; i < N; i += 1) {
      const y = 1 - (2 * (i + 0.5)) / N;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.39996;
      const d = [Math.cos(a) * r, y, Math.sin(a) * r];
      const q = [rnd(), rnd(), rnd()];
      hp.push(...d);
      hs.push(...q);
      for (let k = 0; k < STEP; k += 1) {
        const n = p.length / 3;
        for (const w of [-1, 1]) {
          p.push(...d);
          q3.push(...q);
          l.push(k / (STEP - 1));
          e.push(w);
        }
        if (k) ix.push(n - 2, n - 1, n, n - 1, n + 1, n);
      }
    }
    const geo = (a, c, m, w) => {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(a, 3));
      g.setAttribute('seed', new T.Float32BufferAttribute(c, 3));
      g.setAttribute('lag', new T.Float32BufferAttribute(m, 1));
      g.setAttribute('side', new T.Float32BufferAttribute(w, 1));
      return g;
    };
    flower = geo(p, q3, l, e);
    flower.setIndex(ix);
    heads = geo(hp, hs, new Array(N).fill(0), new Array(N).fill(0));
  };
  const HOW = {
    peony: { uMode: 0, uDrag: 1.9, uFall: 3.4, uLong: 2.5, uTrail: 0.16 },
    ring: { uMode: 1, uDrag: 1.7, uFall: 2.6, uLong: 2.3, uTrail: 0.12 },
    willow: { uMode: 2, uDrag: 1.35, uFall: 6.2, uLong: 4.6, uTrail: 0.62 },
    palm: { uMode: 3, uDrag: 1.5, uFall: 5.6, uLong: 3.4, uTrail: 0.42 },
    crackle: { uMode: 4, uDrag: 2.1, uFall: 2.8, uLong: 3.1, uTrail: 0.08 },
  };
  const pool = [];
  const shell = () => {
    const free = pool.find((x) => !x.o.visible);
    if (free) return free;
    if (pool.length >= (W.fine ? 16 : 9)) return null;
    if (!flower) seeds();
    const uniforms = {
      uT: { value: 0 },
      uSize: { value: 1 },
      uDrag: { value: 1 },
      uFall: { value: 1 },
      uLong: { value: 1 },
      uTrail: { value: 0.1 },
      uMode: { value: 0 },
      uH: { value: 800 },
      uA: { value: new T.Color() },
      uB: { value: new T.Color() },
      uTilt: { value: V(0, 0, 0) },
    };
    const same = { transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms };
    const o = new T.Group();
    const trails = new T.Mesh(
      flower,
      W.shader({
        ...same,
        side: T.DoubleSide,
        vertexShader: `${HEAD} varying float vS; void main(){ float life; float other; vec4 a = modelViewMatrix * vec4(spark(lag, life), 1.); vec4 c = vC; vec4 b = modelViewMatrix * vec4(spark(lag + .12, other), 1.); vC = c; vec2 d = a.xy / a.z - b.xy / b.z; d = length(d) > 1e-7 ? normalize(d) : vec2(0., 1.); /* never thinner than a point and a half of the screen */ float w = max(.13, 1.25 * -a.z / uH) * (1. - lag * .7); a.xy += vec2(-d.y, d.x) * side * w; vS = side; gl_Position = projectionMatrix * a; }`,
        fragmentShader: 'varying vec4 vC; varying float vS; void main(){ gl_FragColor = vec4(vC.rgb * (1. - vS * vS * .85), 1.); }',
      })
    );
    const m = W.shader({
      ...same,
      vertexShader: `${HEAD} void main(){ float life; vec3 p = spark(0., life); vec4 v = modelViewMatrix * vec4(p, 1.); gl_PointSize = clamp((.55 + .5 * seed.x) * uH / -v.z, 1.5, 22.); gl_Position = projectionMatrix * v; }`,
      fragmentShader:
        'varying vec4 vC; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vC.rgb * pow(smoothstep(.5, 0., d), 1.6) * 1.5, 1.); }',
    });
    const dots = new T.Points(heads, m);
    W.points = [...(W.points || []), m];
    trails.material.uniforms.uH = m.uniforms.uH;
    const flash = new T.Sprite(new T.SpriteMaterial({ map: W.halo, blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
    o.add(trails, dots, flash);
    for (const x of [trails, dots, flash]) {
      x.frustumCulled = false;
      x.renderOrder = 7;
    }
    o.visible = false;
    W.root.add(o);
    const s = { o, u: uniforms, flash, t: 0 };
    pool.push(s);
    return s;
  };
  const flying = [];
  let S = null; /** a rocket: from the ground to its place, then its flower */
  const fire = (kind, x, y, z, size = 26, tones = pick(TONES)) => {
    const s = shell();
    if (!s || !S) return;
    const h = HOW[kind];
    for (const [k, v] of Object.entries(h)) s.u[k].value = v;
    s.u.uSize.value = size * h.uDrag;
    s.u.uA.value.set(tones[0]);
    s.u.uB.value.set(tones[1]);
    s.u.uTilt.value.set(rnd() * 1.2 - 0.6, rnd() * TAU, 0);
    s.u.uT.value = 0;
    s.o.position.set(x, y, z);
    s.o.visible = true;
    s.flash.visible = false;
    s.t = -1.15;
    s.from = [x + (rnd() - 0.5) * 16, 4, z + (rnd() - 0.5) * 12];
    s.tone = tones;
    s.size = size;
    flying.push(s);
    S.stir(4);
  };

  // ---------------- words written with sparks ----------------
  const said = [];
  function write(text, { x = 0, y = 96, z = -16, half = 44, sec = 6.4, tones = GOLD } = {}) {
    const c = document.createElement('canvas');
    const f = '800 200px "Manrope","Inter",system-ui,sans-serif';
    const g0 = c.getContext('2d');
    g0.font = f;
    c.width = Math.ceil(g0.measureText(text).width + 40);
    c.height = 230;
    const g = c.getContext('2d');
    g.font = f;
    g.fillStyle = '#fff';
    g.textBaseline = 'middle';
    g.fillText(text, 20, 122);
    const l = W.dots(c, W.fine ? 3600 : 1500, 2);
    const p = new Float32Array(l.length * 3);
    const s = new Float32Array(l.length * 3);
    l.forEach((d, i) => {
      p.set([d[0], d[1], 0], i * 3);
      s.set([rnd(), rnd(), rnd()], i * 3);
    });
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(p, 3));
    geo.setAttribute('seed', new T.BufferAttribute(s, 3));
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: {
        uT: { value: 0 },
        uH: { value: 800 },
        uHalf: { value: half },
        uLong: { value: sec },
        uA: { value: new T.Color(tones[0]) },
        uB: { value: new T.Color(tones[1]) },
      },
      vertexShader:
        'attribute vec3 seed; uniform float uT, uH, uHalf, uLong; uniform vec3 uA, uB; varying vec3 vC; void main(){ float e = 1. - exp(-3.2 * max(0., uT - seed.x * .16)); vec3 p = vec3(position.xy * uHalf * e, 0.); float loose = smoothstep(uLong * .56, uLong, uT); p += (seed - .5) * (vec3(.5, .5, 1.4) + loose * vec3(9., 4., 9.)); p.y -= loose * loose * (6. + 16. * seed.y); float tw = .62 + .38 * sin(uT * (7. + 9. * seed.z) + seed.x * 40.); vC = mix(mix(vec3(1.), uA, smoothstep(0., .5, uT)), uB, clamp(.25 + position.y * 2.2 + loose * .5, 0., 1.)) * tw * (1. - smoothstep(uLong * .72, uLong, uT + seed.z * .8)) * smoothstep(0., .08, uT) * mix(3.4, 1.5, smoothstep(0., .7, uT)); vec4 v = modelViewMatrix * vec4(p, 1.); gl_PointSize = clamp((uHalf * .021) * (1. + .8 * seed.y) * uH / -v.z, 2., 30.); gl_Position = projectionMatrix * v; }',
      fragmentShader:
        'varying vec3 vC; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vC * pow(smoothstep(.5, 0., d), 1.4), 1.); }',
    });
    const o = new T.Points(geo, m);
    o.frustumCulled = false;
    o.renderOrder = 7;
    o.position.set(x, y, z);
    W.points = [...(W.points || []), m];
    W.root.add(o);
    said.push({ o, m, sec, t: 0 });
    if (W.sound) W.sound('boom');
    S.stir(sec);
  }

  // ---------------- the snow ----------------
  let snow = null;
  let falls = 0;
  let wanted = 0;
  const flakes = () => {
    const N = W.fine ? 9000 : 3000;
    const p = new Float32Array(N * 3);
    for (let i = 0; i < N * 3; i += 1) p[i] = rnd();
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(p, 3));
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: W.skyUniforms.uTime,
        uH: { value: 800 },
        uSnow: { value: 0 },
        uLit: { value: 1 },
        uEye: { value: V(0, 0, 0) },
        uBox: { value: V(42, 26, 42) },
      },
      vertexShader:
        'uniform float uTime, uH, uSnow; uniform vec3 uEye, uBox; varying float vA; void main(){ vec3 s = fract(position * vec3(91.7, 57.3, 33.1)); vec3 p = position * uBox; p.y -= uTime * (.95 + .9 * s.x); p.x += uTime * .42 + sin(uTime * .8 + s.y * 6.28) * .9; p.z += cos(uTime * .66 + s.z * 6.28) * .9; p = mod(p - uEye + uBox * .5, uBox) - uBox * .5 + uEye; vec4 v = viewMatrix * vec4(p, 1.); float d = -v.z; gl_PointSize = clamp((.046 + .07 * s.y * s.y) * uH / d, 1.8, 16.); vA = step(position.x * .999, uSnow) * smoothstep(.8, 3., d) * (1. - smoothstep(15., 21., d)) * step(.15, p.y); gl_Position = projectionMatrix * v; }',
      fragmentShader:
        'uniform float uLit; varying float vA; void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .12, d) * vA * .92; if (a < .01) discard; gl_FragColor = vec4(vec3(.93, .96, 1.) * uLit, a); }',
    });
    const o = new T.Points(g, m);
    o.frustumCulled = false;
    o.renderOrder = 9;
    W.points = [...(W.points || []), m];
    W.root.add(o);
    snow = { o, m };
  };

  // ---------------- each picture ----------------
  const plan = [];
  let clock = 0;
  let on = false;
  let after = null;
  let idle = 14;
  W.moving.push((t, dt) => {
    if (!S || !on) return;
    clock += dt;
    while (plan.length && plan[0][0] <= clock) plan.shift()[1]();
    if (after && !plan.length && !flying.length && !said.length) {
      const f = after;
      after = null;
      f();
    }
    for (let i = flying.length - 1; i >= 0; i -= 1) {
      const s = flying[i];
      s.t += dt;
      if (s.t < 0) {
        const k = 1 + s.t / 1.15;
        const e = 1 - (1 - k) ** 1.7;
        const p = s.o.position;
        L.spray(
          { x: lerp(s.from[0], p.x, e), y: lerp(s.from[1], p.y, e), z: lerp(s.from[2], p.z, e) },
          0.12,
          ['#FFE2A6', '#FFB55A'],
          2,
          0.9,
          2.5,
          0.55
        );
        continue;
      }
      if (!s.burst) {
        s.burst = true;
        if (W.sound && S.rig.r < 400) W.sound('boom');
      }
      s.u.uT.value = s.t;
      const f = 1 - clamp(s.t / 0.26);
      s.flash.visible = f > 0;
      s.flash.material.color.set(s.tone[0]).multiplyScalar(f * 2.4);
      s.flash.scale.setScalar(s.size * (0.7 + (1 - f) * 0.7));
      if (s.t > s.u.uLong.value * 1.25) {
        s.o.visible = false;
        s.burst = false;
        flying.splice(i, 1);
      }
    }
    for (let i = said.length - 1; i >= 0; i -= 1) {
      const x = said[i];
      x.t += dt;
      x.m.uniforms.uT.value = x.t;
      const e = S.eye();
      x.o.rotation.y = Math.atan2(e.x - x.o.position.x, e.z - x.o.position.z);
      if (x.t > x.sec + 0.2) {
        W.root.remove(x.o);
        x.o.geometry.dispose();
        x.m.dispose();
        W.points = W.points.filter((m) => m !== x.m);
        said.splice(i, 1);
      }
    }
    if (snow) {
      falls += (wanted - falls) * (1 - Math.exp(-dt * 0.35));
      snow.o.visible = falls > 0.004 && !W.mapped && !W.within;
      const u = snow.m.uniforms;
      u.uSnow.value = falls;
      u.uEye.value.copy(S.eye());
      u.uLit.value = lerp(1.15, 0.86, W.hourNow ? W.hourNow.night : 0);
    }
    if (!plan.length && !after && !S.quiet && !W.mapped && W.hourNow && W.hourNow.night > 0.55) {
      idle -= dt;
      if (idle < 0) {
        idle = 13 + rnd() * 16;
        const a = rnd() * TAU;
        const q = 95 + rnd() * 60;
        fire(pick(['peony', 'willow', 'ring', 'crackle', 'palm']), Math.cos(a) * q, 52 + rnd() * 34, Math.sin(a) * q, 20 + rnd() * 12);
      }
    }
  });

  /** ctx: { root, $, keep, wide }. null when it is an ordinary day */
  W.yearOf = ({ root, $, keep, wide }) => {
    const year = Number(root.dataset.year) || 0;
    if (!year) return null;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const today = new Date().toDateString();
    const full = keep.get('feast', '') !== today;
    let h = still ? null : NIGHT;
    let dawn = 0;
    const show = () => {
      const at = (sec, f) => plan.push([sec, f]);
      const around = (r, y0, y1) => {
        const a = rnd() * TAU;
        return [Math.cos(a) * r, lerp(y0, y1, rnd()), Math.sin(a) * r * 0.6 - 24];
      };
      const one = (sec, kind, r = 58, size = 27, tones) =>
        at(sec, () => {
          const [x, y, z] = around(r * (0.35 + rnd() * 0.65), 62, 104);
          fire(kind, x, y, z, size * (0.85 + rnd() * 0.35), tones);
        });
      at(0, () => {
        fire('peony', -46, 74, -20, 28, GOLD);
        fire('peony', 46, 74, -20, 28, GOLD);
      });
      at(1.1, () => fire('willow', 0, 96, -34, 34, GOLD));
      at(full ? 3.3 : 2.6, () => write(String(year), { half: wide() ? 50 : 37, y: wide() ? 104 : 112, sec: full ? 7.4 : 5.8 }));
      at(full ? 3.7 : 2.9, () => {
        fire('palm', -66, 60, -26, 24);
        fire('palm', 66, 60, -26, 24);
      });
      if (!full) {
        for (let i = 0; i < 9; i += 1) one(5.4 + i * 0.42, pick(['peony', 'ring', 'crackle', 'peony']));
        at(9.6, () => {
          fire('willow', -34, 88, -30, 36, GOLD);
          fire('willow', 34, 88, -30, 36, GOLD);
        });
        plan.sort((a, b) => a[0] - b[0]);
        return;
      }
      for (let i = 0; i < 3; i += 1) one(7.6 + i * 0.3, 'ring', 50, 26, TONES[1 + i]);
      for (let i = 0; i < 6; i += 1) one(9.4 + i * 0.36, 'crackle', 64, 25);
      for (let i = 0; i < 10; i += 1) one(12 + i * 0.38, i % 3 ? 'peony' : 'ring');
      at(16.4, () => {
        fire('palm', -40, 78, -26, 34, GOLD);
        fire('palm', 40, 78, -26, 34, GOLD);
        fire('palm', 0, 96, -34, 36);
      });
      for (let i = 0; i < 12; i += 1) one(18.4 + i * 0.17, pick(['peony', 'crackle', 'peony']), 74, 30);
      at(20.8, () => {
        for (const x of [-52, 0, 52]) fire('willow', x, x ? 82 : 100, -30, 42, GOLD);
      });
      plan.sort((a, b) => a[0] - b[0]);
    };
    return {
      year,
      /** the hour that the sky shows meanwhile */ hour: () => h,
      still,
      /** real: () => the hour of the sky once the show is over; sky: how cloudy; done: afterwards */
      begin: (stage, { real, sky, done }) => {
        S = stage;
        on = true;
        flakes();
        wanted = 1;
        setTimeout(() => {
          wanted = 0.45;
        }, 50_000);
        setTimeout(() => {
          wanted = 0.16;
        }, 160_000);
        if (W.folk && W.folk.ready) W.folk.cheer(9);
        const e = $('#wd-year');
        if (e) {
          e.hidden = false;
          setTimeout(() => e.classList.add('is-on'), 60);
        }
        const bye = () => {
          if (!e) return;
          e.classList.remove('is-on');
          setTimeout(() => {
            e.hidden = true;
          }, 1300);
        };
        if (still) setTimeout(bye, 6000);
        if (still) {
          h = null;
          done();
          return;
        }
        keep.set('feast', today);
        show();
        W.feasting = true;
        root.classList.add('is-feast');
        const clear = () => root.classList.remove('is-feast');
        root.addEventListener('pointerdown', clear, { once: true });
        plan.push(
          [full ? 2.7 : 2, bye] /* then the rockets write the year */,
          [full ? 11 : 8, clear],
          [
            full ? 22 : 10,
            () => {
              W.feasting = false;
              clear();
            },
          ]
        );
        plan.sort((a, b) => a[0] - b[0]);
        setTimeout(() => {
          if (W.folk && W.folk.ready) W.folk.cheer(9);
        }, 6000);
        after = () => {
          const to = real();
          if (to > 19.6 || to < 5.4) {
            h = null;
            done();
            return;
          }
          const go = to + 24 - NIGHT;
          const t0 = performance.now();
          const long = 7500;
          const tick = () => {
            const k = clamp((performance.now() - t0) / long);
            const q = k * k * (3 - 2 * k);
            h = (NIGHT + go * q) % 24;
            S.setHour(h, sky());
            if (k < 1) dawn = setTimeout(tick, 90);
            else {
              h = null;
              done();
            }
          };
          tick();
        };
      },
      stop: () => {
        clearTimeout(dawn);
      },
    };
  };
  Object.assign(L, { rocket: fire, write });
})();
