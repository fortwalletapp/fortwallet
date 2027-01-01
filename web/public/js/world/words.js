'use strict';
// Fort City: what people say to each other, in the sky. Each message of the public chat (talk.js brings them) is a balloon of glass with the words inside: it leaves from above the one who wrote
// it, when they ride nearby, else it passes in front of the one who looks, and rises. Whoever rides through it scatters the words: the letters fly around them as light, then come back together.
// A token that is named has its price in the balloon, the one of now. Nothing here speaks to the server.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, lerp, smooth, V } = W;
  const L = W.life;
  const K = window.FWTalk;
  const { sheet, picture, round } = W;
  const FONT = '"Manrope","Inter",system-ui,sans-serif';
  const wide = () => innerWidth > 820;
  /** a point of the drawing, in metres, at 15 metres of the eye */ const px = () => (wide() ? 0.0066 : 0.0082);
  /** points of a drawing where there is light: [x, y (-1 to 1, the width is the unit), r, g, b] */
  W.dots = (canvas, most, step = 3) => {
    const w = 256;
    const h = Math.max(8, Math.round((w * canvas.height) / canvas.width));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(canvas, 0, 0, w, h);
    let d;
    try {
      d = g.getImageData(0, 0, w, h).data;
    } catch {
      return [];
    }
    const l = [];
    for (let y = 0; y < h; y += 1)
      for (let x = y % 2; x < w; x += Math.max(1, step - 1)) {
        const i = (y * w + x) * 4;
        const a = d[i + 3];
        const m = Math.max(d[i], d[i + 1], d[i + 2]);
        if (a > 150 && m > 120) l.push([(x / w) * 2 - 1, ((h / 2 - y) / w) * 2, d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]);
      }
    if (l.length <= most) return l;
    const out = [];
    for (let i = 0; i < most; i += 1) out.push(l[Math.floor((i * l.length) / most)]);
    return out;
  };

  // ---------------- the shapes, made once ----------------
  /** a cushion full of air: round in depth, almost square in front */
  let shell = null;
  const pillow = () => {
    if (shell) return shell;
    const g = new T.SphereGeometry(1, W.fine ? 56 : 32, W.fine ? 40 : 22);
    const p = g.attributes.position;
    const q = (v, e) => Math.sign(v) * Math.abs(v) ** e;
    for (let i = 0; i < p.count; i += 1) {
      const y = p.getY(i);
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const k = r ** 0.46;
      p.setXYZ(i, k * q(Math.cos(a), 0.5), q(y, 0.46), r ** 0.9 * Math.sin(a));
    }
    g.computeVertexNormals();
    {
      /* the seam of the sphere: one skin */ const n = g.attributes.normal;
      const rows = (W.fine ? 40 : 22) + 1;
      const cols = (W.fine ? 56 : 32) + 1;
      for (let y = 0; y < rows; y += 1) {
        const a = y * cols;
        const b = a + cols - 1;
        for (const k of ['X', 'Y', 'Z']) {
          const v = (n[`get${k}`](a) + n[`get${k}`](b)) / 2;
          n[`set${k}`](a, v);
          n[`set${k}`](b, v);
        }
      }
    }
    shell = g;
    return g;
  };
  /** a balloon that shines: dark inside, so that the words are read in front of a wall in the sun as in front of the night, a tube of light on its edge, the sky and the sun on its skin */
  const glass = (tone) =>
    W.shader({
      transparent: true,
      depthWrite: false,
      uniforms: {
        ...W.skyUniforms,
        uPop: { value: 0 },
        uSeed: { value: Math.random() * 10 },
        uTone: { value: new T.Color(tone) },
        uSize: { value: V(1, 1, 1) },
      },
      vertexShader:
        'varying vec3 vN; varying vec3 vP; varying vec3 vO; uniform float uTime, uSeed, uPop; uniform vec3 uSize; void main(){ vec3 p = position; vO = position; p *= 1. + .012 * sin(uTime * 1.9 + p.x * 3. + uSeed) + .01 * sin(uTime * 2.7 + p.y * 4. + uSeed * 2.) + uPop * .3; vec4 w = modelMatrix * vec4(p, 1.); vP = w.xyz; vN = normalize(mat3(modelMatrix) * (normal / (uSize * uSize))); gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vN; varying vec3 vP; varying vec3 vO; uniform float uPop, uSeed; uniform vec3 uTone; ${W.SKY}
      void main(){ vec3 v = normalize(cameraPosition - vP); vec3 n = normalize(vN); float f = 1. - clamp(dot(n, v), 0., 1.); vec3 r = reflect(-v, n); vec3 s = skyBase(normalize(vec3(r.x, abs(r.y) + .02, r.z))); vec3 body = mix(vec3(.012, .018, .03), uTone * .1 + .01, smoothstep(.9, -1., vO.y) * .85); float th = f * 3.6 + texture2D(tNoise, vP.xy * .05 + uTime * .02 + uSeed).r * 2.8; vec3 irid = .5 + .5 * cos(6.2831 * (th * vec3(.32, .37, .43) + vec3(0., .33, .67))); float edge = smoothstep(.34, .93, f); vec3 c = body + s * (.05 + .5 * pow(f, 3.)) * (1. - uNight * .4) + mix(irid, uTone, .7) * edge * (.75 + 1.5 * uNight); c += uTone * pow(f, 5.) * (1.2 + 2. * uNight); /* the light of a window, high on the left, as on every balloon */ float w1 = smoothstep(.13, .05, length((vO.xy - vec2(-.83, .8)) * vec2(1., 1.7))); c += w1 * .3 * (1. - uNight * .5); float h = pow(max(dot(normalize(r), normalize(uSun + vec3(.2, .5, .3))), 0.), 60.) * 1.8 * (1. - uNight); c += h; gl_FragColor = vec4(c, clamp(mix(.84, .97, edge) + h, 0., 1.) * (1. - uPop)); }`,
    });
  /** the string under it */ let band = null;
  const string = (tone) => {
    band = band || new T.PlaneGeometry(0.035, 1, 1, 18).translate(0, -0.5, 0);
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      uniforms: {
        uTime: W.skyUniforms.uTime,
        uSeed: { value: Math.random() * 9 },
        uTone: { value: new T.Color(tone) },
        uShow: { value: 1 },
      },
      vertexShader:
        'uniform float uTime, uSeed; varying float vY; void main(){ vec3 p = position; float k = -p.y; vY = k; p.x += sin(k * 5. - uTime * 2.2 + uSeed) * .11 * k; p.z += cos(k * 4. - uTime * 1.7 + uSeed) * .09 * k; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }',
      fragmentShader:
        'uniform vec3 uTone; uniform float uShow; varying float vY; void main(){ gl_FragColor = vec4(uTone * 1.4, (1. - vY * .75) * uShow); }',
    });
    const o = new T.Mesh(band, m);
    o.scale.y = 2;
    o.renderOrder = 4;
    return o;
  };
  /** the words as light: each point knows its place, flies away from where one went through, turns, and comes back */
  const DUST =
    'attribute vec3 tone; attribute vec3 seed; uniform float uT, uH, uTime, uPx; uniform vec3 uHit, uDir; varying vec3 vC; varying float vA; void main(){ vec3 q = position; float d = distance(q, uHit); float go = smoothstep(0., .42, uT - d * .045); float back = smoothstep(1.25, 2.5, uT - seed.z * .25); float k = go * (1. - back); vec3 away = normalize(q - uHit + (seed - .5) * vec3(.9, .9, 1.8)); q += away * k * (.7 + 1.9 * seed.x) + uDir * k * (.5 + 1.9 * seed.y); q.y += k * (.5 + 1.5 * seed.z); float a = k * (3. + 4. * seed.x) + uT * k; q.xz += vec2(cos(a), sin(a)) * k * .5; vC = tone; vA = smoothstep(0., .06, uT) * (1. - smoothstep(2.35, 2.7, uT)); vec4 v = modelViewMatrix * vec4(q, 1.); gl_PointSize = uPx * (1. + k * 1.3 * seed.y) * uH / -v.z; gl_Position = projectionMatrix * v; }';
  const dust = (l, hw, tone) => {
    const n = l.length;
    const p = new Float32Array(n * 3);
    const c = new Float32Array(n * 3);
    const s = new Float32Array(n * 3);
    const t = new T.Color(tone);
    l.forEach(([x, y, r, g, b], i) => {
      p.set([x * hw, y * hw, 0.02], i * 3);
      const w = Math.random() < 0.3;
      c.set(w ? [t.r * 1.6, t.g * 1.6, t.b * 1.6] : [r, g, b], i * 3);
      s.set([Math.random(), Math.random(), Math.random()], i * 3);
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(p, 3));
    g.setAttribute('tone', new T.BufferAttribute(c, 3));
    g.setAttribute('seed', new T.BufferAttribute(s, 3));
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: {
        uT: { value: 0 },
        uH: { value: 800 },
        uTime: W.skyUniforms.uTime,
        uPx: { value: (hw * 2) / 105 },
        uHit: { value: V(0, 0, 0) },
        uDir: { value: V(0, 0, 0) },
      },
      vertexShader: DUST,
      fragmentShader:
        'varying vec3 vC; varying float vA; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vC * smoothstep(.5, .08, d) * vA * 1.5, 1.); }',
    });
    const o = new T.Points(g, m);
    o.frustumCulled = false;
    o.renderOrder = 7;
    o.visible = false;
    return o;
  };

  // ---------------- what is written inside ----------------
  const lines = (g, text, most, room) => {
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const word of para.split(/(\s+)/)) {
        let w = word;
        if (g.measureText(line + w).width <= room) {
          line += w;
          continue;
        }
        if (line.trim()) out.push(line.trim());
        line = '';
        while (g.measureText(w).width > room) {
          let n = w.length - 1;
          while (n > 1 && g.measureText(w.slice(0, n)).width > room) n -= 1;
          out.push(w.slice(0, n));
          w = w.slice(n);
        }
        line = w.trimStart();
      }
      if (line.trim()) out.push(line.trim());
    }
    if (out.length > most) {
      const l = out.slice(0, most);
      let last = l[most - 1];
      while (last.length > 1 && g.measureText(`${last}…`).width > room) last = last.slice(0, -1);
      l[most - 1] = `${last}…`;
      return l;
    }
    return out;
  };
  /** the message as it is read from far: the names of tokens, never a long address */ const plain = (m) => {
    const by = new Map((m.tags || []).map(([k, c]) => [k, c]));
    return K.split(m.body)
      .map((x) => {
        if (x.t !== undefined) return x.t;
        const c = by.get(K.key(x.r));
        return K.kind(x.r) === 'sym' ? x.r : c ? `$${String(c.s).replace(/^\$/, '')}` : K.brief(x.r);
      })
      .join('');
  };
  const HEAD = 104;
  const PAD = 58;
  const LINE = 74;
  const ROW = 128;
  /** draws it, and says how large it is. s: a sheet that is there already (only the numbers have changed) */
  async function paint(m, s = null) {
    const Cards = window.FWCards;
    const cards = [];
    for (const [, c] of m.tags || []) if (cards.length < 2 && !cards.some((x) => x.k === c.k)) cards.push(c);
    const [face, badge, ...logos] = await Promise.all([
      picture(m.bot || !m.face ? '/img/logo.svg' : `/folk/${m.face}-f.webp`),
      m.bot ? null : picture(`/img/badges/${['common', 'rare', 'epic', 'legend'][m.badge || 0]}.webp`),
      ...cards.map((c) => picture(Cards.face(c))),
    ]);
    const tone = m.bot ? '#8FB8FF' : K.neon(m.badge || 0);
    const probe = s ? s.g : document.createElement('canvas').getContext('2d');
    if (s) probe.setTransform(1, 0, 0, 1, 0, 0);
    probe.font = `700 58px ${FONT}`;
    const text = plain(m);
    const l = lines(probe, text.length > 180 ? `${text.slice(0, 178)}…` : text, 4, wide() ? 820 : 600);
    const wide2 = Math.max(0, ...l.map((x) => probe.measureText(x).width));
    probe.font = `800 42px ${FONT}`;
    const nameW = probe.measureText(m.nick || '').width + 96 + (badge ? 60 : 0) + 20;
    const w = Math.ceil(Math.max(cards.length ? 600 : 0, nameW, wide2, 300) + PAD * 2);
    const h = Math.ceil(PAD * 0.8 + HEAD + l.length * LINE + cards.length * (ROW + 16) + PAD * 0.7);
    const fine = W.fine ? 1 : 0.75;
    const own = !s;
    if (!s) s = sheet(Math.round(w * fine), Math.round(h * fine));
    const { g } = s;
    const k = s.w / w;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, s.w, s.h);
    g.setTransform(k, 0, 0, k, 0, 0);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    const y0 = PAD * 0.8 + 44;
    /* who */ g.save();
    g.shadowColor = tone;
    g.shadowBlur = 26;
    g.strokeStyle = tone;
    g.lineWidth = 6;
    g.beginPath();
    g.arc(PAD + 40, y0, 41, 0, TAU);
    g.stroke();
    g.stroke();
    g.restore();
    round(g, PAD + 40, y0, 38, face, m.nick, m.bot || !m.face ? '#10151B' : '#5A7090');
    g.font = `800 42px ${FONT}`;
    g.fillStyle = tone;
    g.fillText(m.nick || '', PAD + 98, y0 + 2, w - PAD * 2 - 98 - (badge ? 60 : 0));
    if (badge) {
      const nw = Math.min(w - PAD * 2 - 158, g.measureText(m.nick || '').width);
      g.drawImage(badge, PAD + 108 + nw, y0 - 24, 40, 48);
    }
    g.shadowColor = 'rgba(0,0,0,.6)';
    g.shadowBlur = 10;
    g.font = `700 58px ${FONT}`;
    g.fillStyle = '#fff';
    let y = PAD * 0.8 + HEAD + LINE * 0.5;
    for (const x of l) {
      let at = PAD;
      for (const part of x.split(/(\$[A-Za-z][A-Za-z0-9_]*)/)) {
        if (!part) continue;
        g.fillStyle = /^\$[A-Za-z]/.test(part) ? '#A9E6FF' : '#fff';
        g.fillText(part, at, y);
        at += g.measureText(part).width;
      }
      y += LINE;
    }
    g.shadowBlur = 0;
    y += 14 - LINE * 0.5;
    /* smaller when there is no room: a price with many zeros never touches the name of its token */ const fit = (t, size, room) => {
      g.font = `800 ${size}px ${FONT}`;
      const long = g.measureText(t).width;
      if (long <= room) return long;
      g.font = `800 ${Math.max(24, Math.floor((size * room) / long))}px ${FONT}`;
      return Math.min(room, g.measureText(t).width);
    };
    cards.forEach((c, i) => {
      const [usd, ch] = Cards.num(c);
      const yy = y + i * (ROW + 16);
      const cw = w - PAD * 2;
      g.fillStyle = 'rgba(255,255,255,.1)';
      g.beginPath();
      g.roundRect(PAD, yy, cw, ROW, 36);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,.2)';
      g.lineWidth = 2;
      g.stroke();
      round(g, PAD + 66, yy + ROW / 2, 44, logos[i], c.s, '#1D232A');
      g.textAlign = 'left';
      g.fillStyle = '#fff';
      const sym = `$${String(c.s).replace(/^\$/, '')}`;
      const most2 = cw * 0.4;
      const sw = fit(sym, 48, most2);
      g.fillText(sym, PAD + 128, yy + ROW / 2 + 2, most2);
      g.textAlign = 'right';
      const room = cw - 178 - sw;
      const up = ch === null || ch === undefined ? null : ch >= 0;
      if (up !== null) {
        g.fillStyle = up ? '#7DF5B4' : '#FF9AA0';
        fit(Cards.pct(ch), 46, room);
        g.fillText(Cards.pct(ch), PAD + cw - 26, yy + ROW * 0.7, room);
      }
      g.fillStyle = '#fff';
      const said = usd ? window.FW.price(usd) : '—';
      fit(said, 48, room);
      g.fillText(said, PAD + cw - 26, yy + (up === null ? ROW / 2 : ROW * 0.31), room);
      g.textAlign = 'left';
    });
    s.done();
    return { s, w, h, tone, own };
  }

  // ---------------- the balloons that are in the sky ----------------
  const up = [];
  const queue = [];
  const recent = [];
  const LANES = [-0.85, 0.8, -0.1, 0.95, -0.6, 0.35];
  let lane = 0;
  let S = null;
  let on = true;
  let lastUp = 1;
  let turn = 0;
  const seen = new Set();
  const most = () => (wide() ? 5 : 3);
  const flat = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const w0 = V(0, 0, 0);
  /** what a balloon takes of the screen: left, top, right, bottom */ const box = (x, y, z, hw, hh) => {
    const c = S.where(w0.set(x, y, z));
    if (!c) return null;
    const k = innerHeight / (2 * Math.tan((S.fov() * Math.PI) / 360) * Math.max(1, c[2]));
    return [c[0] - hw * k, c[1] - hh * k, c[0] + hw * k, c[1] + hh * k];
  };
  /** the part of it that is over another one, or out of the screen: two texts are never read one through the other */
  const hidden = (at, hw, hh) => {
    const a = box(at.x, at.y, at.z, hw * at.k, hh * at.k);
    if (!a) return 1;
    const area = Math.max(1, (a[2] - a[0]) * (a[3] - a[1]));
    let lost = 0;
    for (const b of up) {
      const p = b.o.position;
      const k = b.at.k;
      const c = box(p.x, p.y, p.z, b.hw * k, b.hh * k);
      if (c)
        lost +=
          Math.max(0, Math.min(a[2], c[2]) - Math.max(a[0], c[0])) * Math.max(0, Math.min(a[3], c[3] + 10) - Math.max(a[1], c[1] - 10));
    }
    const out = Math.max(0, 8 - a[0]) + Math.max(0, a[2] - innerWidth + 8);
    return lost / area + (out / (a[2] - a[0])) * 2.6;
  };
  /** where a balloon starts: above who wrote it, or in front of who looks. null: no room yet */
  function start(m, w, hw, hh, late) {
    const R = S.ridePlace;
    const ride = S.mode === 'ride';
    const o = m.rider && S.crowd && S.crowd.get(m.rider);
    if (o && !o.gone && (!ride || Math.hypot(o.g.position.x - R.x, o.g.position.z - R.z) < 130)) {
      const far = S.eye().distanceTo(o.g.position);
      const at = { x: o.g.position.x, y: o.g.position.y + 3.2 + hh, z: o.g.position.z, k: clamp(far / 17, 0.8, 9), grow: 2.2 };
      if (late || hidden(at, hw, hh) < 0.3) return at;
    }
    let best = null;
    let least = 9;
    const eye = S.eye();
    const go = Math.max(0, R.v || 0) * 1.4;
    for (let i = 0; i < 6; i += 1) {
      const l = LANES[(lane + i) % 6];
      let at;
      if (ride) {
        const mine = m.mine;
        const d = (mine ? 10 : 14 + ((i * 3.7) % 7)) + go;
        const side = mine ? l * 2 : l * (wide() ? 7 : 1.7);
        const x = R.x + Math.sin(R.a) * d + Math.cos(R.a) * side;
        const z = R.z + Math.cos(R.a) * d - Math.sin(R.a) * side;
        const k = mine ? 0.76 : 1;
        at = { x, z, y: Math.max(0, W.height(x, z)) + 0.7 + (R.lift || 0) * 0.92 + hh * k, k, grow: 1.4 };
      } else {
        const rig = S.rig;
        const d = clamp(rig.r * 0.4, 15, 80);
        const f = rig.at.clone().sub(eye).normalize();
        const right = V(f.z, 0, -f.x).normalize();
        const p = eye
          .clone()
          .addScaledVector(f, d)
          .addScaledVector(right, -l * d * (wide() ? 0.42 : 0.08));
        p.y -= d * 0.3;
        at = { x: p.x, y: Math.max(p.y, 3), z: p.z, k: d / 15, grow: 1.6 };
      }
      const h = hidden(at, hw, hh);
      if (h < least - 0.02) {
        least = h;
        best = at;
      }
    }
    lane += 1;
    return least < 0.12 || late ? best : null;
  }
  async function rise(m) {
    const w = await paint(m);
    if (!S || !on) {
      w.s.t.dispose();
      return true;
    }
    const PX = px();
    const hw = (w.w * PX) / 2;
    const hh = (w.h * PX) / 2;
    const at = start(m, w, hw, hh, (m.wait = (m.wait || 0) + 1) > (m.fresh ? 7 : 14));
    if (!at) {
      w.s.t.dispose();
      return false;
    }
    const o = new T.Group();
    const face = new T.Mesh(
      new T.PlaneGeometry(hw * 2, hh * 2),
      new T.MeshBasicMaterial({ map: w.s.t, transparent: true, depthWrite: false, toneMapped: false })
    );
    face.renderOrder = 6;
    const g = glass(w.tone);
    const skin = new T.Mesh(pillow(), g);
    const deep = Math.min(hh, hw) * 0.62;
    skin.scale.set(hw * 1.07, hh * 1.17, deep);
    g.uniforms.uSize.value.copy(skin.scale);
    skin.renderOrder = 5;
    const str = string(w.tone);
    str.position.y = -hh * 1.15;
    o.add(face, skin, str);
    const pts = dust(W.dots(w.s.c, W.fine ? 1700 : 800), hw, w.tone);
    o.add(pts);
    W.points = [...(W.points || []), pts.material];
    o.position.set(at.x, at.y, at.z);
    o.scale.setScalar(0.001);
    W.root.add(o);
    up.push({
      m,
      o,
      w,
      face,
      skin,
      str,
      pts,
      hw,
      hh,
      deep,
      at,
      t: 0,
      hit: -1,
      rest: 0,
      seed: Math.random() * 40,
      long: 20 + Math.random() * 5,
      speed: 0.6,
    });
    S.stir(6);
    return true;
  }
  const drop = (b) => {
    W.root.remove(b.o);
    b.w.s.t.dispose();
    b.face.geometry.dispose();
    b.face.material.dispose();
    b.skin.material.dispose();
    b.str.material.dispose();
    b.pts.geometry.dispose();
    b.pts.material.dispose();
    W.points = W.points.filter((x) => x !== b.pts.material);
  };
  /** the letters that fly are those that are read: the price may have changed since the balloon left */ const again = (b) => {
    b.old = false;
    const p = dust(W.dots(b.w.s.c, W.fine ? 1700 : 800), b.hw, b.w.tone);
    p.material.uniforms.uH.value = b.pts.material.uniforms.uH.value;
    b.o.remove(b.pts);
    b.pts.geometry.dispose();
    b.pts.material.dispose();
    W.points = W.points.filter((x) => x !== b.pts.material).concat(p.material);
    b.pts = p;
    b.o.add(p);
  };
  const w1 = V(0, 0, 0); /** somebody goes through it: from where, and which way */
  function through(b, x, y, z, vx, vz, mine) {
    if (b.old) again(b);
    b.hit = 0;
    b.rest = 4;
    b.o.updateMatrixWorld();
    const h = w1.set(x, y, z);
    b.o.worldToLocal(h);
    b.pts.material.uniforms.uHit.value.set(clamp(h.x, -b.hw, b.hw), clamp(h.y, -b.hh, b.hh), 0);
    const a = -b.o.rotation.y;
    b.pts.material.uniforms.uDir.value.set(vx * Math.cos(a) + vz * Math.sin(a), 0.25, -vx * Math.sin(a) + vz * Math.cos(a)).normalize();
    b.pts.visible = true;
    if (L.spray) L.spray({ x, y: y + 0.4, z }, 1.1, [b.w.tone, '#ffffff'], 46, 5, 2.4, 1.3);
    if (mine && W.sound) W.sound('pop');
  }
  W.moving.push((t, dt) => {
    if (!S) return;
    const map = !!W.mapped;
    const R = S.ridePlace;
    const eye = S.eye();
    if (W.feasting && !(queue[0] && queue[0].fresh)) turn = 0;
    else {
      lastUp += dt;
      turn += dt;
    } /* the rockets first */
    if (on && !map && !document.hidden && queue.length && up.length < most() && lastUp > (queue[0].fresh ? 1.2 : 5.2)) {
      lastUp = 0;
      turn = 0;
      const m = queue.shift();
      rise(m)
        .then((ok) => {
          if (!ok) {
            queue.unshift(m);
            lastUp = m.fresh ? 0.3 : 3.6;
          }
        })
        .catch(() => {});
    } else if (on && !map && !queue.length && recent.length && up.length < Math.min(most(), 3) && turn > 8) {
      turn = 0;
      const m = recent.shift();
      recent.push(m);
      if (Date.now() - m.at < 36 * 3600_000 && !up.some((b) => b.m.id === m.id)) queue.push(m);
    }
    for (let i = up.length - 1; i >= 0; i -= 1) {
      const b = up[i];
      b.t += dt;
      b.rest = Math.max(0, b.rest - dt);
      const p = b.o.position;
      b.o.visible = !map;
      const k = b.at.k;
      p.y += b.speed * k * dt;
      p.x = b.at.x + Math.sin(t * 0.33 + b.seed) * 0.5 * k;
      p.z = b.at.z + Math.cos(t * 0.29 + b.seed) * 0.4 * k;
      const face = Math.atan2(eye.x - p.x, eye.z - p.z);
      b.o.rotation.y = b.t < 0.05 ? face : b.o.rotation.y + flat(face - b.o.rotation.y) * (1 - Math.exp(-dt * 2.2));
      b.o.rotation.z = Math.sin(t * 0.7 + b.seed) * 0.03;
      b.o.rotation.x = clamp((eye.y - p.y) * -0.012, -0.35, 0.35);
      const born = clamp(b.t / b.at.grow);
      const full = 1 + 0.12 * Math.sin(born * 9.4) * (1 - born);
      const end = smooth(b.long, b.long - 1.6, b.t);
      b.o.scale.setScalar(Math.max(0.001, k * smooth(0, 1, born) * full * lerp(0.4, 1, end)));
      const u = b.skin.material.uniforms;
      b.face.material.opacity = end;
      b.str.material.uniforms.uShow.value = end;
      let pop = 1 - end;
      if (b.hit >= 0) {
        b.hit += dt;
        b.pts.material.uniforms.uT.value = b.hit;
        const back = smooth(2.15, 2.6, b.hit);
        b.face.material.opacity = end * Math.max(1 - clamp(b.hit / 0.12), back);
        pop = Math.max(pop, clamp(b.hit / 0.22) * (1 - smooth(2.0, 2.6, b.hit)));
        if (b.hit > 2.75) {
          b.hit = -1;
          b.pts.visible = false;
        }
      }
      u.uPop.value = clamp(pop);
      if (!map && b.rest <= 0 && b.t > 0.8 && end > 0.9) {
        const go = (x, y, z, a, v, mine) => {
          const dx = x - p.x;
          const dy = y - p.y;
          const dz = z - p.z;
          if (Math.abs(dy) > (b.hh + 0.9) * k || Math.hypot(dx, dz) > (b.hw + 1) * k) return false;
          const c = Math.cos(b.o.rotation.y);
          const s = Math.sin(b.o.rotation.y);
          if (Math.abs(dx * c - dz * s) > (b.hw + 0.5) * k || Math.abs(dx * s + dz * c) > 1.1 * Math.max(1, k * 0.6)) return false;
          through(b, x, y, z, Math.sin(a), Math.cos(a), mine);
          return true;
        };
        if (!(S.mode === 'ride' && go(R.x, (R.y || 1) + 0.9, R.z, R.a, R.v, true)))
          for (const o of S.crowd.values())
            if (!o.gone && go(o.g.position.x, o.g.position.y + 0.9, o.g.position.z, o.g.rotation.y, 1, false)) break;
      }
      if (b.t > b.long) {
        drop(b);
        up.splice(i, 1);
      }
    }
  });
  /** the numbers have changed: the balloons that show them are drawn again */ const told = () => {
    for (const b of up)
      if ((b.m.tags || []).length)
        paint(b.m, b.w.s)
          .then(() => {
            b.old = true;
          })
          .catch(() => {});
  };
  L.words = {
    up,
    queue,
    recent,
    /** the town is there */ begin: (stage) => {
      S = stage;
      if (window.FWCards) window.FWCards.on({ keys: () => up.flatMap((b) => (b.m.tags || []).map((x) => x[1].k)), told });
    },
    /** a message of the chat. fresh: it has just been written */ say: (m, fresh = false) => {
      if (!m || m.removed || seen.has(m.id)) return;
      seen.add(m.id);
      recent.push(m);
      if (recent.length > 14) recent.shift();
      if (fresh) {
        queue.unshift({ ...m, fresh: true });
        if (queue.length > 8) queue.pop();
      } else if (queue.length < 6) queue.push(m);
    },
    /** one that was removed bursts */ hush: (id) => {
      for (const l of [queue, recent]) {
        const i = l.findIndex((m) => m.id === id);
        if (i >= 0) l.splice(i, 1);
      }
      const b = up.find((x) => x.m.id === id);
      if (b) b.t = Math.max(b.t, b.long - 0.6);
    },
    show: (yes) => {
      on = yes;
      if (!yes) {
        while (up.length) drop(up.pop());
        queue.length = 0;
      }
    },
    paint,
  };
})();
