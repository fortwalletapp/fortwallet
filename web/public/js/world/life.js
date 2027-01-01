'use strict';
// The 3D world, part 4: what lives in it. The balloons are the tokens bought here the most, the bubbles are the money received, the treasure is the wallet, the isles are the
// networks, the airship carries the news, the tower of the exchange shows a real chart. main.js brings the figures; nothing here speaks to the server, except for pictures.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, lerp, smooth, random, V, block, turned, drum, soft, cut, keep, neon, HUE } = W;
  const PI = Math.PI;
  const rnd = random(99);
  const L = (W.life = {});
  const u = W.skyUniforms;
  const each = [];
  const every = (f) => {
    each.push(f);
    return f;
  };
  const night = { value: 0 };
  W.nightly = night;
  if (!CanvasRenderingContext2D.prototype.roundRect)
    CanvasRenderingContext2D.prototype.roundRect = function roundRect(x, y, w, h) {
      this.rect(x, y, w, h);
    }; // the phones of before 2022: straight corners
  /** a sheet to draw on, that becomes the picture of something */
  function sheet(w, h, smoothly = true) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = W.fine ? 8 : 2;
    if (!smoothly) {
      t.generateMipmaps = false;
      t.minFilter = T.LinearFilter;
    }
    return {
      c,
      g,
      t,
      w,
      h,
      done: () => {
        t.needsUpdate = true;
      },
    };
  }
  const pics = new Map();
  const picture = (url) => {
    if (!url) return Promise.resolve(null);
    if (!pics.has(url))
      pics.set(
        url,
        new Promise((ok) => {
          const i = new Image();
          i.decoding = 'async';
          i.onload = () => ok(i);
          i.onerror = () => ok(null);
          i.src = url;
        })
      );
    return pics.get(url);
  };
  const FONT = '"Manrope","Inter",system-ui,sans-serif';
  const round = (g, x, y, r, img, letter, back = '#1D232A') => {
    g.save();
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.clip();
    g.fillStyle = back;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    if (img) {
      const k = Math.max((r * 2) / img.width, (r * 2) / img.height);
      g.drawImage(img, x - (img.width * k) / 2, y - (img.height * k) / 2, img.width * k, img.height * k);
    } else {
      g.fillStyle = '#E8EAED';
      g.font = `800 ${Math.round(r * (letter && letter.length > 3 ? 0.52 : 0.74))}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText((letter || '?').slice(0, 5), x, y + r * 0.05);
    }
    g.restore();
  };
  /** the colour that one remembers of a picture */
  function hueOf(img) {
    if (!img) return null;
    const s = sheet(24, 24);
    s.g.drawImage(img, 0, 0, 24, 24);
    let d;
    try {
      d = s.g.getImageData(0, 0, 24, 24).data;
    } catch {
      return null;
    }
    let R = 0;
    let G = 0;
    let B = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 120) continue;
      const m = Math.max(d[i], d[i + 1], d[i + 2]);
      const k = Math.min(d[i], d[i + 1], d[i + 2]);
      const q = ((m - k) / (m + 1)) ** 2 * (m / 255) + 0.0004;
      R += d[i] * q;
      G += d[i + 1] * q;
      B += d[i + 2] * q;
      n += q;
    }
    if (!n) return null;
    const c = new T.Color(R / n / 255, G / n / 255, B / n / 255).convertSRGBToLinear();
    const h = {};
    c.getHSL(h);
    return h.s < 0.12 ? null : c.setHSL(h.h, clamp(h.s * 1.25, 0.42, 0.92), clamp(h.l, 0.3, 0.55));
  }
  const TINTS = ['#4FD18B', '#7FA8E8', '#F5C869', '#FF9B71', '#C7A6FF', '#7CD3F0', '#F0A3B8', '#E8EAED'];
  Object.assign(W, { sheet, picture, round, hueOf });

  // ---------------- lines of an SVG, as shapes ----------------
  function shapeOf(d) {
    const s = new T.Shape();
    const paths = [s];
    let p = s;
    const tk = d.match(/[MLHVQCZ]|-?\d*\.?\d+(?:e-?\d+)?/gi);
    let i = 0;
    let c = '';
    let x = 0;
    let y = 0;
    const n = () => Number(tk[i++]);
    let first = true;
    while (i < tk.length) {
      if (/[a-z]/i.test(tk[i])) {
        c = tk[i].toUpperCase();
        i += 1;
        if (c === 'M' && !first) {
          p = new T.Path();
          paths.push(p);
        }
        if (c === 'M') first = false;
        if (c === 'Z') {
          p.closePath();
          continue;
        }
      }
      if (c === 'M') {
        x = n();
        y = n();
        p.moveTo(x, -y);
        c = 'L';
      } else if (c === 'L') {
        x = n();
        y = n();
        p.lineTo(x, -y);
      } else if (c === 'H') {
        x = n();
        p.lineTo(x, -y);
      } else if (c === 'V') {
        y = n();
        p.lineTo(x, -y);
      } else if (c === 'Q') {
        const a = n();
        const b = n();
        x = n();
        y = n();
        p.quadraticCurveTo(a, -b, x, -y);
      } else if (c === 'C') {
        const a = n();
        const b = n();
        const e = n();
        const f = n();
        x = n();
        y = n();
        p.bezierCurveTo(a, -b, e, -f, x, -y);
      }
    }
    s.holes = paths.slice(1);
    return s;
  }
  const SHIELD = 'M22 16H34V26H44V16H56V26H66V16H78V60C78 74 66 83 50 90C34 83 22 74 22 60Z';
  /** the logo itself, in metal */
  async function emblem(size) {
    const g = new T.Group();
    const k = size / 74;
    const M = new W.Mason();
    const out = shapeOf(SHIELD);
    const inside = shapeOf(SHIELD)
      .getPoints(10)
      .map((p) => new T.Vector2(50 + (p.x - 50) * 0.885, -52 + (p.y + 52) * 0.905));
    out.holes.push(new T.Path(inside));
    const o = { sx: k, sy: k, sz: 1, x: -50 * k, y: 53 * k };
    M.put('metal', cut(out, size * 0.13, 0.5), o);
    let f = null;
    try {
      f = (await (await fetch('/img/logo.svg')).text()).match(/<path d="([^"]+)"/g)[1].slice(9, -1);
    } catch {
      /* the shield alone */
    }
    if (f) M.put('metal', cut(shapeOf(f), size * 0.11, 0.3, 5), o);
    M.put('veil', cut(new T.Shape(inside), 0.05), { ...o, z: 0, tint: neon('#AFCBFF', 0.32) });
    const own = new T.Vector3();
    every(() => {
      own.set(0.66, 0.76, 1).multiplyScalar(lerp(0.08, 1.1, night.value));
    });
    const { veil } = M.done(
      g,
      { veil: new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, side: T.DoubleSide, depthWrite: false }) },
      { wall: W.wallOwn(own), shadow: false }
    );
    veil.renderOrder = 4;
    return g;
  }

  // ---------------- the marks of the sections on their buildings ----------------
  const glyphs = () => {
    const m = new Map();
    for (const s of document.querySelectorAll('#wd-glyphs svg')) m.set(s.dataset.k, s.outerHTML);
    return m;
  };
  const KEEP =
    'M3 6.5C3 4.6 4.6 3 6.5 3h5C13.400 3 15 4.600 15 6.500V7c0 1 .8 1.800 1.800 1.800h.7c1 0 1.800-.8 1.800-1.800v-.5C19.300 4.600 20.900 3 22.800 3h2.400c1.900 0 3.500 1.600 3.500 3.500V7c0 1 .8 1.800 1.800 1.800h.7c1 0 1.800-.8 1.800-1.800v-.5C33 4.600 34.600 3 36.500 3h5C43.400 3 45 4.600 45 6.500V32c0 7.200-5.800 13-13 13H16C8.800 45 3 39.200 3 32z';
  const MARK = { fort: 'logo', harbour: 'sendrecv', info: 'help', apps: 'apps', bank: 'coin' };
  async function drawMark(g, key, x, y, s, hex) {
    const k = s / 48;
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    const p = new Path2D(KEEP);
    const a = g.createLinearGradient(0, 0, 0, 48);
    a.addColorStop(0, hex);
    a.addColorStop(1, '#12171d');
    g.globalAlpha = 1;
    g.fillStyle = '#10151b';
    g.fill(p);
    g.globalAlpha = 0.46;
    g.fillStyle = a;
    g.fill(p);
    g.globalAlpha = 1;
    g.lineWidth = 1.7;
    g.strokeStyle = hex;
    g.stroke(p);
    g.restore();
    const name = MARK[key] || key;
    const src = name === 'logo' ? null : glyphs().get(name);
    const img =
      name === 'logo'
        ? await picture('/img/logo.svg')
        : src
          ? await picture(
              `data:image/svg+xml,${encodeURIComponent(src.replace('<svg', `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" color="${new T.Color(hex).lerp(new T.Color('#fff'), 0.35).getStyle()}"`).replace(/currentColor/g, `#${new T.Color(hex).lerp(new T.Color('#fff'), 0.35).getHexString()}`))}`
            )
          : null;
    if (img) {
      const q = s * (name === 'logo' ? 0.86 : 0.56);
      g.drawImage(img, x + (s - q) / 2, y + (s - q) / 2 + s * 0.035, q, q);
    }
  }
  function crests(scene) {
    const n = 5;
    const S = W.fine ? 1600 : 1000;
    const c = S / n;
    const s = sheet(S, S);
    const keys = [...new Set(W.crests.map((x) => x[2]))];
    const p = [];
    const uv = [];
    const idx = [];
    const v = V(0, 0, 0);
    for (const [m, size, key] of W.crests)
      for (const side of [1, -1]) {
        /* on its back too: the harbour looks at the sea, and one comes to it from the town */ const i = keys.indexOf(key);
        const at = p.length / 3;
        const h = size * 0.572;
        for (const [x, y] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          v.set(x * h * side, y * h, size * 0.09 * side).applyMatrix4(m);
          p.push(v.x, v.y, v.z);
          uv.push(((i % n) + 0.5 + x * 0.5) / n, 1 - (Math.floor(i / n) + 0.5 - y * 0.5) / n);
        }
        idx.push(at, at + 1, at + 2, at, at + 2, at + 3);
      }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new T.MeshBasicMaterial({ map: s.t, transparent: true });
    const mesh = new T.Mesh(g, m);
    mesh.renderOrder = 1;
    scene.add(mesh);
    every(() => m.color.setScalar(lerp(1.05, W.glows ? 2.3 : 1.2, night.value)));
    Promise.all(keys.map((k, i) => drawMark(s.g, k, (i % n) * c + 4, Math.floor(i / n) * c + 4, c - 8, HUE[k] || '#E8EAED'))).then(s.done);
  }

  // ---------------- screens ----------------
  const LED = (map, w, h) => {
    const m = W.shader({
      uniforms: { map: { value: map }, uOff: { value: map.offset }, uN: { value: new T.Vector2(w, h) }, uK: { value: 1 } },
      vertexShader:
        'varying vec2 vU; uniform vec2 uOff; void main(){ vU = uv + uOff; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader:
        'varying vec2 vU; uniform sampler2D map; uniform vec2 uN; uniform float uK; void main(){ vec3 c = texture2D(map, vU).rgb; vec2 q = vU * uN; vec2 f = fwidth(q); float k = 1. - smoothstep(.12, .5, max(f.x, f.y)); vec2 a = abs(fract(q) - .5); c *= mix(1., smoothstep(.5, .34, max(a.x, a.y)) * 1.22, k); gl_FragColor = vec4(c * uK, 1.); }',
    });
    every(() => {
      m.uniforms.uK.value = lerp(1.35, W.glows ? 2.1 : 1.3, night.value);
    });
    return m;
  };
  function boards(scene) {
    for (const b of W.boards) {
      const s = W.screens[b.key] || (W.screens[b.key] = { ...sheet(b.px, b.py), mat: null });
      if (!s.mat) {
        s.g.fillStyle = '#05080B';
        s.g.fillRect(0, 0, b.px, b.py);
        s.mat = LED(s.t, Math.round(b.w * 14), Math.round(b.h * 14));
      }
      const m = new T.Mesh(new T.PlaneGeometry(b.w, b.h), s.mat);
      m.applyMatrix4(b.m);
      scene.add(m);
    }
  }
  /** the live chart on the tower: candles, the price, and the name of the token */
  L.chart = async (d) => {
    // { symbol, name, usd, ch, img, bars: [{ o, h, l, c }] }
    const s = W.screens.chart;
    if (!s || !d) return;
    const { g, w, h } = s;
    const img = await picture(d.img);
    const a = g.createLinearGradient(0, 0, 0, h);
    a.addColorStop(0, '#08110D');
    a.addColorStop(1, '#04070A');
    g.fillStyle = a;
    g.fillRect(0, 0, w, h);
    const up = (d.ch || 0) >= 0;
    const col = up ? '#5BF0A0' : '#FF6B73';
    round(g, 96, 104, 56, img, d.symbol);
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = '#fff';
    g.font = `800 66px ${FONT}`;
    g.fillText(String(d.symbol || '').slice(0, 9), 176, 98, w - 200);
    g.fillStyle = '#9FB0BF';
    g.font = `600 32px ${FONT}`;
    g.fillText(String(d.name || '').slice(0, 22), 178, 142, w - 200);
    g.fillStyle = '#fff';
    g.font = `800 92px ${FONT}`;
    g.fillText(d.price || '', 44, 268, w - 88);
    g.fillStyle = col;
    g.font = `800 58px ${FONT}`;
    g.fillText(d.ch === null || d.ch === undefined ? '' : `${up ? '▲' : '▼'} ${Math.abs(d.ch).toFixed(2)} %`, 44, 342);
    const bars = (d.bars || []).slice(-34);
    if (bars.length > 2) {
      const lo = Math.min(...bars.map((b) => b.l));
      const hi = Math.max(...bars.map((b) => b.h));
      const y0 = 400;
      const H = h - y0 - 70;
      const y = (v) => y0 + H - ((v - lo) / (hi - lo || 1)) * H;
      g.strokeStyle = 'rgba(255,255,255,.07)';
      g.lineWidth = 2;
      for (let i = 0; i <= 5; i += 1) {
        g.beginPath();
        g.moveTo(24, y0 + (H * i) / 5);
        g.lineTo(w - 24, y0 + (H * i) / 5);
        g.stroke();
      }
      const cw = (w - 60) / bars.length;
      bars.forEach((b, i) => {
        const x = 30 + cw * (i + 0.5);
        const c = b.c >= b.o ? '#4FE596' : '#FF5F68';
        g.strokeStyle = c;
        g.lineWidth = 3.2;
        g.beginPath();
        g.moveTo(x, y(b.h));
        g.lineTo(x, y(b.l));
        g.stroke();
        g.fillStyle = c;
        const top = Math.min(y(b.o), y(b.c));
        g.fillRect(x - cw * 0.34, top, cw * 0.68, Math.max(4, Math.abs(y(b.o) - y(b.c))));
      });
      const last = bars[bars.length - 1].c;
      g.setLineDash([10, 9]);
      g.strokeStyle = col;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(24, y(last));
      g.lineTo(w - 24, y(last));
      g.stroke();
      g.setLineDash([]);
    }
    s.done();
  };
  /** the question of the moment, in the arena */
  L.bet = (d) => {
    const s = W.screens.bet;
    if (!s) return;
    const { g, w, h } = s;
    const a = g.createLinearGradient(0, 0, w, h);
    a.addColorStop(0, '#1B1030');
    a.addColorStop(1, '#07050E');
    g.fillStyle = a;
    g.fillRect(0, 0, w, h);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (!d) {
      g.fillStyle = '#E3D3FF';
      g.font = `800 120px ${FONT}`;
      g.fillText('?', w / 2, h / 2);
      s.done();
      return;
    }
    g.fillStyle = '#fff';
    const words = String(d.q).split(' ');
    let size = 62;
    let lines = [];
    for (; size > 30; size -= 4) {
      g.font = `800 ${size}px ${FONT}`;
      lines = [];
      let l = '';
      for (const x of words) {
        if (g.measureText(`${l} ${x}`).width > w - 70 && l) {
          lines.push(l);
          l = x;
        } else l = l ? `${l} ${x}` : x;
      }
      lines.push(l);
      if (lines.length * size * 1.15 < h * 0.46) break;
    }
    lines.forEach((l, i) => g.fillText(l, w / 2, h * 0.27 + (i - (lines.length - 1) / 2) * size * 1.15));
    const x0 = 46;
    const W1 = w - 92;
    const y = h * 0.58;
    const p = clamp(d.yes, 0.02, 0.98);
    g.fillStyle = '#4FD18B';
    g.fillRect(x0, y, W1 * p - 4, 26);
    g.fillStyle = '#F0646B';
    g.fillRect(x0 + W1 * p + 4, y, W1 * (1 - p) - 4, 26);
    g.font = `800 82px ${FONT}`;
    g.textAlign = 'left';
    g.fillStyle = '#6BF0A8';
    g.fillText(`${Math.round(p * 100)}%`, x0, h * 0.8);
    g.textAlign = 'right';
    g.fillStyle = '#FF8A90';
    g.fillText(`${100 - Math.round(p * 100)}%`, w - 46, h * 0.8);
    s.done();
  };
  /** the price of $FORT, on the bank */
  L.fort = (d) => {
    const s = W.screens.fort;
    if (!s) return;
    const { g, w, h } = s;
    g.fillStyle = '#0C0904';
    g.fillRect(0, 0, w, h);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillStyle = '#FFD98A';
    g.font = `800 82px ${FONT}`;
    g.fillText(`$${(d && d.symbol) || 'FORT'}`, 24, h / 2 + 4);
    if (d && d.price) {
      g.textAlign = 'right';
      g.fillStyle = '#fff';
      g.font = `800 60px ${FONT}`;
      g.fillText(d.price, w - 24, h / 2 - (d.ch === null || d.ch === undefined ? 0 : 24), w * 0.46);
      if (d.ch !== null && d.ch !== undefined) {
        g.fillStyle = d.ch >= 0 ? '#5BF0A0' : '#FF6B73';
        g.font = `800 38px ${FONT}`;
        g.fillText(`${d.ch >= 0 ? '▲' : '▼'} ${Math.abs(d.ch).toFixed(2)}%`, w - 24, h / 2 + 38);
      }
    }
    s.done();
  };
  /** the ribbon of prices around the foot of the tower */
  function ribbon(scene) {
    const r = W.ribbonAt;
    if (!r) return;
    const s = sheet(4096, 64);
    s.t.wrapS = T.RepeatWrapping;
    L.ribbonSheet = s;
    const len = 74;
    const p = [];
    const uv = [];
    const idx = [];
    let d = 0;
    const a = r.w / 2;
    const b = r.d / 2;
    const pts = [
      [-a, b],
      [a, b],
      [a, -b],
      [-a, -b],
      [-a, b],
    ];
    const v = V(0, 0, 0);
    for (let i = 0; i < 4; i += 1) {
      const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      const at = p.length / 3;
      for (const [q, y] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]) {
        v.set(lerp(pts[i][0], pts[i + 1][0], q), r.y + (y - 0.5) * r.h, lerp(pts[i][1], pts[i + 1][1], q)).applyMatrix4(r.m);
        p.push(v.x, v.y, v.z);
        uv.push((d + l * q) / len, y);
      }
      idx.push(at, at + 1, at + 2, at, at + 2, at + 3);
      d += l;
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    scene.add(new T.Mesh(g, LED(s.t, 1036, 15)));
    every((t) => {
      s.t.offset.x = (t * 0.021) % 1;
    });
    s.g.fillStyle = '#04070A';
    s.g.fillRect(0, 0, 4096, 64);
    s.done();
  }
  L.ribbon = (list) => {
    const s = L.ribbonSheet;
    if (!s) return;
    const { g } = s;
    g.fillStyle = '#04070A';
    g.fillRect(0, 0, 4096, 64);
    g.textBaseline = 'middle';
    let x = 20;
    let i = 0;
    const l = list.length ? list : [{ s: 'FORT WALLET' }];
    while (x < 3700 && i < 200) {
      const d = l[i % l.length];
      g.font = `800 42px ${FONT}`;
      g.fillStyle = '#EAF2F8';
      g.fillText(d.s, x, 34);
      x += g.measureText(d.s).width + 14;
      if (d.p) {
        g.font = `600 38px ${FONT}`;
        g.fillStyle = '#AFC0CE';
        g.fillText(d.p, x, 34);
        x += g.measureText(d.p).width + 14;
      }
      if (d.ch !== undefined && d.ch !== null) {
        const t = `${d.ch >= 0 ? '▲' : '▼'}${Math.abs(d.ch).toFixed(1)}%`;
        g.fillStyle = d.ch >= 0 ? '#5BF0A0' : '#FF6B73';
        g.fillText(t, x, 34);
        x += g.measureText(t).width + 14;
      }
      x += 40;
      i += 1;
      if (l.length === 1 && i > 9) break;
    }
    s.done();
  };

  // ---------------- the tower of the perps: the board that goes up, the bands that run around, and the official logo of Hyperliquid, never redrawn ----------------
  const ROWS = 40;
  const BANDS = 3;
  function bourse(scene) {
    const B = W.bourse;
    if (!B) return;
    const row = W.fine ? 72 : 56;
    const wide = Math.round(row * 7.9);
    const wall = sheet(wide, ROWS * row);
    const tape = sheet(4096, BANDS * 64);
    wall.t.wrapT = T.RepeatWrapping;
    tape.t.wrapS = T.RepeatWrapping;
    L.bourse = { wall, tape, row, list: [], seen: 0 };
    /** a strip that follows the plan of the tower */ const along = (path, y0, y1, uv) => {
      const at = [0];
      for (let i = 1; i < path.length; i += 1) at.push(at[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
      const p = [];
      const q = [];
      const x = [];
      const v = V(0, 0, 0);
      path.forEach(([a, c], i) => {
        for (const y of [y0, y1]) {
          v.set(a, y, c).applyMatrix4(B.m);
          p.push(v.x, v.y, v.z);
          q.push(...uv(at[i], y === y1, at[at.length - 1]));
        }
        if (i) {
          const n = i * 2;
          x.push(n - 2, n, n + 1, n - 2, n + 1, n - 1);
        }
      });
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(q, 2));
      g.setIndex(x);
      return g;
    };
    const { path, y, h } = B.wall;
    const rowM = 3.3;
    const tall = h / (ROWS * rowM);
    const big = LED(wall.t, Math.round(wide * 0.5), Math.round(ROWS * row * 0.5));
    const m = new T.Mesh(
      along(path, y, y + h, (d, up, all) => [d / all, up ? 1 : 1 - tall]),
      big
    );
    m.onBeforeRender = () => {
      L.bourse.seen = performance.now();
    };
    scene.add(m);
    every((t) => {
      wall.t.offset.y = -((t * 0.0115) % 1);
    });
    B.rings.forEach((r, i) => {
      const len = (4096 / 64) * r.h;
      const mat = LED(tape.t, Math.round(len * 7), BANDS * 15);
      const off = new T.Vector2();
      mat.uniforms.uOff.value = off;
      scene.add(
        new T.Mesh(
          along(r.path, r.y - r.h / 2, r.y + r.h / 2, (d, up) => [d / len, 1 - (i + (up ? 0 : 1)) / BANDS]),
          mat
        )
      );
      every((t) => {
        off.x = ((((r.v * t * 3.1) / len) % 1) + 1) % 1;
      });
    });
    /** the file itself, in its own colours: only its size in pixels is said, because a browser does not draw one that has none */ const art =
      async (k, w, h2) => {
        try {
          const s = await (await fetch(`/img/hl/${k}.svg`)).text();
          return await picture(`data:image/svg+xml,${encodeURIComponent(s.replace('<svg', `<svg width="${w}" height="${h2}"`))}`);
        } catch {
          return null;
        }
      };
    for (const k of ['logo', 'blob']) {
      const [w, h2] = k === 'logo' ? [1712, 400] : [512, 512];
      const s = sheet(W.fine ? w : w / 2, W.fine ? h2 : h2 / 2);
      const mat = new T.MeshBasicMaterial({ map: s.t, transparent: true });
      every(() => {
        mat.color.setScalar(lerp(1.15, W.glows ? 1.9 : 1.2, night.value));
      });
      for (const x of B.signs.filter((q) => q.k === k)) {
        const o = new T.Mesh(new T.PlaneGeometry(x.w, x.h), mat);
        o.applyMatrix4(new T.Matrix4().multiplyMatrices(B.m, x.m));
        o.renderOrder = 1;
        scene.add(o);
      }
      art(k, w, h2).then((i) => {
        if (i) {
          s.g.drawImage(i, 0, 0, s.w, s.h);
          s.done();
        }
      });
    }
    L.perps({ list: [] });
  }
  /** the markets, as the server gives them: [name, price, change of a day]. What has just moved lights up for a moment */
  L.perps = (d) => {
    const b = L.bourse;
    if (!b || !d) return;
    const { wall, tape, row } = b;
    const old = new Map(b.list.map((x) => [x[0], x[1]]));
    const list = d.list && d.list.length ? d.list : b.list;
    b.list = list;
    const n = list.length;
    const nr = (s) => Number(String(s).replace(/,/g, ''));
    const up = (c) => (c === null || c === undefined ? '#AFC0CE' : c >= 0 ? '#5BF0A0' : '#FF6B73');
    const ch = (c) => (c === null || c === undefined ? '' : `${c >= 0 ? '▲' : '▼'}${Math.abs(c).toFixed(1)}%`);
    const paint = (lit) => {
      const { g, w } = wall;
      g.textBaseline = 'middle';
      for (let i = 0; i < ROWS; i += 1) {
        const x = n ? list[i % n] : null;
        const y = i * row;
        const was = x ? old.get(x[0]) : undefined;
        const moved = lit && was !== undefined && was !== x[1] ? Math.sign(nr(x[1]) - nr(was)) : 0;
        g.fillStyle = i % 2 ? '#04080A' : '#091312';
        g.fillRect(0, y, w, row);
        if (!x) continue;
        const c = y + row * 0.53;
        if (moved) {
          g.fillStyle = moved > 0 ? '#14684A' : '#7C2630';
          g.fillRect(w * 0.355, y + row * 0.1, w * 0.36, row * 0.8);
        }
        g.textAlign = 'left';
        g.fillStyle = '#F2FBF8';
        g.font = `800 ${Math.round(row * 0.58)}px ${FONT}`;
        g.fillText(x[0], w * 0.03, c, w * 0.31);
        g.textAlign = 'right';
        g.fillStyle = moved ? '#FFFFFF' : '#FFE2A8';
        g.font = `700 ${Math.round(row * 0.56)}px ${FONT}`;
        g.fillText(x[1], w * 0.7, c, w * 0.34);
        g.fillStyle = up(x[2]);
        g.font = `800 ${Math.round(row * 0.5)}px ${FONT}`;
        g.fillText(ch(x[2]), w * 0.975, c, w * 0.26);
      }
      wall.done();
    };
    paint(true);
    clearTimeout(b.calm);
    if (old.size) b.calm = setTimeout(() => paint(false), 750);
    const { g } = tape;
    g.fillStyle = '#03070A';
    g.fillRect(0, 0, 4096, BANDS * 64);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    if (n)
      for (let k = 0; k < BANDS; k += 1) {
        /* as many markets as the band can hold, with the same space between them: its end meets its beginning */ const parts = [];
        let all = 0;
        for (let i = 0; i < 40; i += 1) {
          const x = list[(k * 11 + i) % n];
          const p = [
            [x[0], '#F2FBF8', `800 44px ${FONT}`],
            [` ${x[1]} `, '#FFD27D', `700 40px ${FONT}`],
            [ch(x[2]), up(x[2]), `800 38px ${FONT}`],
          ].map(([s, c, f]) => {
            g.font = f;
            return [s, c, f, g.measureText(s).width];
          });
          const w = p.reduce((a, q) => a + q[3], 0);
          if (all + w + 60 > 4096) break;
          all += w;
          parts.push(p);
        }
        const gap = (4096 - all) / Math.max(1, parts.length);
        let x = gap / 2;
        for (const p of parts) {
          for (const [s, c, f, w] of p) {
            g.font = f;
            g.fillStyle = c;
            g.fillText(s, x, k * 64 + 34);
            x += w;
          }
          x += gap;
        }
      }
    tape.done();
    const s = W.screens.perps;
    if (s) {
      const { g: q, w, h } = s;
      q.fillStyle = '#04100E';
      q.fillRect(0, 0, w, h);
      q.textBaseline = 'middle';
      q.textAlign = 'left';
      q.fillStyle = '#F2FBF8';
      q.font = `800 104px ${FONT}`;
      q.fillText('Fort Perps', 34, h / 2 + 6);
      if (n) {
        q.textAlign = 'right';
        q.fillStyle = '#9FB9B2';
        q.font = `600 38px ${FONT}`;
        q.fillText('traded in 24 h', w - 34, h / 2 - 42);
        q.fillStyle = '#FFE2A8';
        q.font = `800 74px ${FONT}`;
        q.fillText(d.volume || '', w - 34, h / 2 + 32);
      }
      s.done();
    }
  };

  // ---------------- the clock ----------------
  function clock(scene) {
    const s = sheet(512, 512);
    const { g } = s;
    g.fillStyle = '#FFF6E2';
    g.fillRect(0, 0, 512, 512);
    const a = g.createRadialGradient(256, 256, 40, 256, 256, 256);
    a.addColorStop(0, '#FFFBF0');
    a.addColorStop(1, '#F1DDB4');
    g.fillStyle = a;
    g.beginPath();
    g.arc(256, 256, 256, 0, TAU);
    g.fill();
    g.strokeStyle = '#2A2018';
    g.fillStyle = '#2A2018';
    for (let i = 0; i < 60; i += 1) {
      const q = (i / 60) * TAU;
      g.lineWidth = i % 5 ? 4 : 13;
      g.beginPath();
      g.moveTo(256 + Math.sin(q) * 236, 256 - Math.cos(q) * 236);
      g.lineTo(256 + Math.sin(q) * (i % 5 ? 220 : 196), 256 - Math.cos(q) * (i % 5 ? 220 : 196));
      g.stroke();
    }
    g.font = '700 58px "Newsreader",Georgia,serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => {
      const q = (i / 12) * TAU;
      g.save();
      g.translate(256 + Math.sin(q) * 160, 256 - Math.cos(q) * 160);
      g.fillText(n, 0, 4);
      g.restore();
    });
    s.done();
    const m = W.paper({ map: s.t, emissive: new T.Color(1, 0.86, 0.6), roughness: 0.4, rise: 15 });
    every(() => {
      m.emissiveIntensity = night.value * 1.25;
    });
    const dark = W.paper({ color: 0x1c140c, metalness: 0.6, roughness: 0.4, rise: 15 });
    const hand = (w, h) =>
      block(w, h, 0.06, 0.02)
        .clone()
        .translate(0, h * 0.42, 0);
    const hands = [];
    const f = W.placeOf('lock').face;
    for (const [p, a2] of W.dials) {
      const o = new T.Group();
      o.position.copy(p);
      o.rotation.y = a2 + f;
      const d = new T.Mesh(new T.CircleGeometry(3.6, 48), m);
      const h1 = new T.Mesh(hand(0.34, 2.1), dark);
      const h2 = new T.Mesh(hand(0.22, 3.2), dark);
      h1.position.z = 0.1;
      h2.position.z = 0.17;
      o.add(d, h1, h2);
      scene.add(o);
      hands.push([h1, h2]);
    }
    let last = -1;
    every(() => {
      const n = new Date();
      const k = n.getHours() * 60 + n.getMinutes();
      if (k === last) return;
      last = k;
      for (const [h1, h2] of hands) {
        h1.rotation.z = -((k / 720) * TAU);
        h2.rotation.z = -((k % 60) / 60) * TAU;
      }
    });
  }

  // ---------------- water that is not the sea, and its jets ----------------
  function waters(scene) {
    const f = W.cloudy(91, 6, 4, 0.6);
    const tex = W.surface(128, (a, b) => [0, 0, 0, f(a, b), 0], 5).normalMap;
    tex.repeat.set(1, 1);
    const m = W.paper({
      color: 0x0e4a52,
      metalness: 0,
      roughness: 0.05,
      normalMap: tex,
      relief: 0.24,
      head: 'uniform vec2 uFlow;',
      more: { uFlow: { value: tex.offset } },
      pick: 'q += uFlow;',
    });
    const M = new W.Mason();
    for (const [p, r] of W.pools) M.put('w', new T.CircleGeometry(r, 40).rotateX(-PI / 2), { x: p.x, y: p.y, z: p.z, scale: 5 });
    M.done(scene, { w: m }, { shadow: false });
    every((t) => {
      tex.offset.set(t * 0.035, t * 0.022);
    });
    const J = W.jets;
    if (!J) return;
    const N = J.n;
    const K = W.fine ? 230 : 120;
    const n = (N + 10) * K;
    const a = new Float32Array(n * 4);
    for (let i = 0; i < n; i += 1) {
      const j = i % (N + 10);
      a[i * 4] = j < N ? (j / N) * TAU : ((j - N) / 10) * TAU + 0.3;
      a[i * 4 + 1] = Math.floor(i / (N + 10)) / K + rnd() * 0.02;
      a[i * 4 + 2] = j < N ? 0 : 1;
      a[i * 4 + 3] = rnd();
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('q', new T.BufferAttribute(a, 4));
    const pm = W.shader({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: u.uTime, uAt: { value: J.at }, uL: { value: 1 }, uH: { value: 800 } },
      vertexShader:
        'attribute vec4 q; uniform float uTime, uH; uniform vec3 uAt; varying float vA; void main(){ float t = fract(q.y + uTime * (.62 + .1 * q.z)); vec3 p; if (q.z < .5) { float r = mix(8.2, 4.6, t); float y = 1.1 + 7.2 * t * (1. - t) * 1.35 + t * 2.4; p = vec3(cos(q.x) * r, y, sin(q.x) * r); } else { float r = 2.3 + t * 1.5; p = vec3(cos(q.x) * r, 5.5 + .5 * t - 2.6 * t * t, sin(q.x) * r); } p += (vec3(q.w, fract(q.w * 7.3), fract(q.w * 13.7)) - .5) * .34 * (.2 + t); vec4 m = viewMatrix * vec4(uAt + p, 1.); float big = (.026 + .034 * q.w * q.w + .03 * t) * uH / -m.z; vA = (.72 - .3 * t) * clamp(big, .35, 1.); /* a drop smaller than a point is a paler point */ gl_PointSize = max(1.2, big); gl_Position = projectionMatrix * m; }',
      fragmentShader:
        'varying float vA; uniform float uL; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vec3(.86, .95, 1.) * uL, smoothstep(.5, .1, d) * vA); }',
    });
    const pts = new T.Points(g, pm);
    pts.frustumCulled = false;
    scene.add(pts);
    every(() => {
      pm.uniforms.uL.value = lerp(1.05, 0.5, night.value);
    });
    W.points = [...(W.points || []), pm];
  }

  // ---------------- flags, lamps, banners ----------------
  /** how cloth moves in the wind, from the side where it is held */
  const wave = (k, axis = 'x') =>
    `{ float q = ${axis === 'x' ? 'p.x' : '-p.y'}; float a = sin(q * 2.6 - uTime * 4.6 + o) * q * ${k}; p.z += a; ${axis === 'x' ? 'p.y += sin(q * 1.7 - uTime * 3.1 + o) * q * .05; ' : ''}n.x -= cos(q * 2.6 - uTime * 4.6 + o) * .42; }`;
  function cloths(scene) {
    const l = W.flags;
    const g = new T.PlaneGeometry(2.1, 1.25, 10, 3);
    g.translate(1.05, 0.55, 0);
    const m = new T.InstancedMesh(g, W.paper({ side: T.DoubleSide, roughness: 0.75, move: wave('.1'), rise: 12 }), l.length);
    const o = new T.Object3D();
    l.forEach(([x, y, z, s, c], i) => {
      o.position.set(x, y, z);
      o.rotation.y = -0.5 + (i % 5) * 0.06;
      o.scale.setScalar(s);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, new T.Color(c));
    });
    m.frustumCulled = false;
    scene.add(m);
    W.casts(m, true, W.shadeOf.many);
    // the two long banners of the keep
    const s = sheet(256, 1024);
    const { g: c } = s;
    const a = c.createLinearGradient(0, 0, 0, 1024);
    a.addColorStop(0, '#E9EEF4');
    a.addColorStop(1, '#B7C3D2');
    c.fillStyle = a;
    c.fillRect(0, 0, 256, 1024);
    c.strokeStyle = '#1A222C';
    c.lineWidth = 10;
    c.strokeRect(18, 18, 220, 988);
    c.fillStyle = '#1A222C';
    c.font = `800 60px ${FONT}`;
    c.textAlign = 'center';
    c.save();
    c.translate(150, 720);
    c.rotate(-PI / 2);
    c.fillText('$FORT', 0, 0);
    c.restore();
    s.done();
    picture('/img/logo.svg').then((i) => {
      if (!i) return;
      const q = sheet(200, 200);
      q.g.drawImage(i, 0, 0, 200, 200);
      q.g.globalCompositeOperation = 'source-in';
      q.g.fillStyle = '#1A222C';
      q.g.fillRect(0, 0, 200, 200);
      c.drawImage(q.c, 28, 90, 200, 200);
      s.done();
    });
    const bm = W.paper({ map: s.t, side: T.DoubleSide, roughness: 0.8, move: wave('.012', 'y'), rise: 14 });
    const bg = new T.PlaneGeometry(2.3, 9.2, 2, 14);
    bg.translate(0, -4.6, 0);
    const p = W.placeOf('fort');
    for (const x of [-5.25, 5.25]) {
      const b = new T.Mesh(bg, bm);
      b.position.set(p.x + x, p.h + 19.6, p.z - 5.5 + 8.02);
      scene.add(b);
      W.casts(b, true, W.shadeOf.one);
    }
    // the lamps: a post, a lantern, and at night a pool of light on the ground. Those of the islands of one's agents (agents.js) say how high their ground is: the sea has none
    W.lamps.push(...(W.isleLamps || []));
    const P = new W.Mason();
    P.put(
      'steel',
      turned(
        [
          [0.24, 0],
          [0.24, 0.3],
          [0.1, 0.5],
          [0.07, 3.6],
          [0.07, 3.6],
          [0.16, 3.7],
          [0.16, 3.8],
        ],
        8
      )
    );
    P.put(
      'steel',
      turned(
        [
          [0.34, 4.42],
          [0.12, 4.72],
          [0.01, 4.85],
        ],
        8
      )
    );
    for (let i = 0; i < 4; i += 1)
      P.put('steel', block(0.03, 0.62, 0.03, 0), { x: Math.cos((i * PI) / 2) * 0.2, y: 4.1, z: Math.sin((i * PI) / 2) * 0.2 });
    const pm = new T.InstancedMesh(P.geo(), W.wallMany, W.posts.length);
    W.posts.forEach(([x, y, z], i) => {
      o.position.set(x, y, z);
      o.rotation.set(0, i, 0);
      o.scale.setScalar(1);
      o.updateMatrix();
      pm.setMatrixAt(i, o.matrix);
    });
    pm.frustumCulled = false;
    scene.add(pm);
    W.casts(pm, true, W.shadeOf.many);
    const bulb = new T.MeshBasicMaterial({ color: 0xffffff });
    const bi = new T.InstancedMesh(new T.SphereGeometry(0.2, 10, 8), bulb, W.lamps.length);
    const gs = sheet(128, 128);
    const r = gs.g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,.95)');
    r.addColorStop(0.35, 'rgba(255,255,255,.38)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    gs.g.fillStyle = r;
    gs.g.fillRect(0, 0, 128, 128);
    gs.done();
    W.halo = gs.t;
    const pool = new T.MeshBasicMaterial({
      map: gs.t,
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      color: 0xffffff,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const warm = new T.Color('#FFC98A');
    // their light on the ground is drawn once, from above, and the ground itself reads it (land.js): it follows the slopes and shows the stones. Only a lamp that stands on a deck keeps a disc of its own
    const LN = 512;
    const sum = new Float32Array(LN * LN * 3);
    const decks = [];
    for (const l of W.lamps) {
      const [x, y, z, s2, c2, low] = l;
      const h = y - (low ?? W.height(x, z));
      if (h > 5) {
        if (h < 40) decks.push(l);
        continue;
      }
      const R = 15 * (s2 || 1);
      const c0 = c2 ? new T.Color(c2) : warm;
      const m1 = LN / W.SIZE;
      const cx = (x / W.SIZE + 0.5) * LN;
      const cy = (z / W.SIZE + 0.5) * LN;
      const r = Math.ceil(R * m1);
      for (let j = Math.max(0, Math.floor(cy - r)); j < Math.min(LN, cy + r); j += 1)
        for (let i = Math.max(0, Math.floor(cx - r)); i < Math.min(LN, cx + r); i += 1) {
          const d = Math.hypot(i + 0.5 - cx, j + 0.5 - cy) / m1;
          if (d >= R) continue;
          const f = (1 + (d / 3.1) ** 2) ** -1.5 * (1 - d / R);
          const k = (j * LN + i) * 3;
          sum[k] += c0.r * f;
          sum[k + 1] += c0.g * f;
          sum[k + 2] += c0.b * f;
        }
    }
    const px = new Uint8Array(LN * LN * 4);
    const code = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
    for (let i = 0; i < LN * LN; i += 1) {
      const m = Math.max(sum[i * 3], sum[i * 3 + 1], sum[i * 3 + 2]);
      const s = m > 0.0005 ? (1 - Math.exp(-1.15 * m)) / m : 0;
      /* where lamps meet, more light but never a white patch */ for (let c = 0; c < 3; c += 1)
        px[i * 4 + c] = code(sum[i * 3 + c] * s) + 0.5;
      px[i * 4 + 3] = 255;
    }
    W.light.tLamp.value = W.tex(px, LN, true, false);
    const pi = new T.InstancedMesh(new T.PlaneGeometry(13, 13).rotateX(-PI / 2), pool, Math.max(1, decks.length));
    pi.count = decks.length;
    W.lamps.forEach(([x, y, z, s2, c2], i) => {
      o.position.set(x, y, z);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(s2 || 1);
      o.updateMatrix();
      bi.setMatrixAt(i, o.matrix);
      bi.setColorAt(i, c2 ? new T.Color(c2) : warm);
    });
    decks.forEach(([x, y, z, s2, c2], i) => {
      o.position.set(x, Math.max(W.height(x, z), y - 4.05) + 0.12, z);
      o.scale.setScalar(Math.min(1.1, (s2 || 1) * 1.05));
      o.updateMatrix();
      pi.setMatrixAt(i, o.matrix);
      pi.setColorAt(i, c2 ? new T.Color(c2) : warm);
    });
    bi.frustumCulled = pi.frustumCulled = false;
    pi.renderOrder = 1;
    scene.add(bi, pi);
    every(() => {
      const n = night.value;
      bulb.color.setScalar(lerp(0.9, 5.5, n));
      pool.opacity = n * (W.glows ? 0.5 : 0.92);
      pool.color.set(W.glows ? '#FFFFFF' : '#FFD2A0');
      pi.visible = n > 0.02;
      W.light.uEnv.value.z = n * 2.5;
    });
    // a device without the glow of the picture (stage.js) has a soft light around each lantern instead
    const hg = new T.BufferGeometry();
    hg.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        W.lamps.flatMap(([x, y, z]) => [x, y, z]),
        3
      )
    );
    hg.setAttribute(
      'tone',
      new T.Float32BufferAttribute(
        W.lamps.flatMap(([, , , , c2]) => (c2 ? new T.Color(c2) : warm).toArray()),
        3
      )
    );
    const hm = W.shader({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: { uH: { value: 800 }, uK: { value: 0 } },
      vertexShader:
        'attribute vec3 tone; varying vec3 vC; uniform float uH; void main(){ vC = tone; vec4 q = viewMatrix * vec4(position, 1.); q.z += .5; gl_PointSize = min(200., 5. * uH / -q.z); gl_Position = projectionMatrix * q; }',
      fragmentShader:
        'varying vec3 vC; uniform float uK; void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = max(0., 1. - d); gl_FragColor = vec4(vC * (a * a * a * .8 + a * a * .16) * uK, 1.); }',
    });
    const hp = new T.Points(hg, hm);
    hp.frustumCulled = false;
    hp.renderOrder = 3;
    scene.add(hp);
    W.points = [...(W.points || []), hm];
    every(() => {
      hp.visible = !W.glows && night.value > 0.02;
      hm.uniforms.uK.value = night.value;
    });
  }

  // ---------------- the $FORT coin ----------------
  /** a coin: its two faces are the same picture */
  const rims = new Map();
  const rimOf = (r, thick, mat) => {
    const k = `${r}|${thick}|${mat}`;
    if (!rims.has(k)) {
      const M = new W.Mason();
      M.put(
        mat,
        turned(
          [
            [r * 0.9, -thick / 2],
            [r * 0.93, -thick * 0.62],
            [r, -thick * 0.62],
            [r, -thick * 0.62],
            [r, thick * 0.62],
            [r, thick * 0.62],
            [r * 0.93, thick * 0.62],
            [r * 0.9, thick / 2],
          ],
          48
        ).rotateX(PI / 2)
      );
      rims.set(k, M.geo());
    }
    return rims.get(k);
  };
  function coin(face, r = 1, thick = 0.16, rim = 'rim') {
    const g = new T.Group();
    const b = new T.Mesh(rimOf(r, thick, rim), W.wall);
    W.casts(b, false, W.shadeOf.one);
    g.add(b);
    const f = new T.CircleGeometry(r * 0.905, 40);
    const full = W.casts(new T.Mesh(f, face), false, W.shadeOf.one);
    full.layers.disable(0);
    g.add(full);
    /* seen by the sun alone, between the two faces: without it the shadow of a coin is a ring */ for (const s of [1, -1]) {
      const m = new T.Mesh(f, face);
      m.position.z = (s * thick) / 2;
      if (s < 0) m.rotation.y = PI;
      g.add(m);
    }
    return g;
  }
  function fortFace() {
    if (W.fortFaceMat) return W.fortFaceMat;
    const s = sheet(512, 512);
    const { g } = s;
    const m = W.paper({
      map: s.t,
      metalness: 0.92,
      roughness: 0.27,
      emissive: new T.Color(1, 0.72, 0.32),
      emissiveIntensity: 0.05,
      rise: 9,
    });
    const draw = (img) => {
      const a = g.createRadialGradient(190, 160, 30, 256, 256, 330);
      a.addColorStop(0, '#FFE9B8');
      a.addColorStop(0.55, '#E9B95C');
      a.addColorStop(1, '#B47F2C');
      g.fillStyle = a;
      g.fillRect(0, 0, 512, 512);
      g.strokeStyle = '#8A5C18';
      g.lineWidth = 7;
      g.beginPath();
      g.arc(256, 256, 226, 0, TAU);
      g.stroke();
      g.fillStyle = '#8A5C18';
      for (let i = 0; i < 60; i += 1) {
        const q = (i / 60) * TAU;
        g.beginPath();
        g.arc(256 + Math.cos(q) * 241, 256 + Math.sin(q) * 241, 5, 0, TAU);
        g.fill();
      }
      if (img) {
        const q = sheet(360, 360);
        q.g.drawImage(img, 0, 0, 360, 360);
        q.g.globalCompositeOperation = 'source-in';
        q.g.fillStyle = '#6E4610';
        q.g.fillRect(0, 0, 360, 360);
        g.globalAlpha = 0.55;
        g.drawImage(q.c, 79, 43, 360, 360);
        g.globalAlpha = 1;
        q.g.fillStyle = '#FFF3D2';
        q.g.fillRect(0, 0, 360, 360);
        g.drawImage(q.c, 75, 38, 360, 360);
      }
      g.font = `800 52px ${FONT}`;
      g.textAlign = 'center';
      g.fillStyle = '#5E3B0C';
      g.fillText('$FORT', 258, 448);
      g.fillStyle = '#FFF3D2';
      g.fillText('$FORT', 256, 445);
      s.done();
    };
    draw(null);
    picture('/img/logo.svg').then(draw);
    every(() => {
      m.emissiveIntensity = lerp(0.04, 0.42, night.value);
    });
    W.fortFaceMat = m;
    return m;
  }
  function money(scene) {
    if (W.coinAt) {
      const c = coin(fortFace(), 3.3, 0.5);
      c.position.copy(W.coinAt);
      scene.add(c);
      every((t) => {
        c.rotation.y = t * 0.55;
        c.position.y = W.coinAt.y + Math.sin(t * 0.9) * 0.22;
      });
    }
    const p = W.placeOf('pocket');
    const c2 = coin(fortFace(), 1.7, 0.3);
    c2.position.set(p.x, p.h + 8.5, p.z);
    scene.add(c2);
    every((t) => {
      c2.rotation.y = -t * 0.7;
    });
    // the coin that leaps from one tower to the other: cheaper here, dearer there
    if (W.leap) {
      const c = coin(fortFace(), 1.05, 0.2);
      scene.add(c);
      const [a, b] = W.leap;
      every((t) => {
        const k = (t * 0.16) % 2;
        const q = k < 1 ? k : 2 - k;
        c.position.lerpVectors(a, b, q);
        c.position.y += Math.sin(q * PI) * 9;
        c.rotation.set(t * 3.1, t * 0.8, 0);
      });
    }
  }
  // the looks that one can buy for one's coin (lib/city.js): the same coin, in another metal
  const TONES = {
    emerald: ['#1FBF75', 'color'],
    ruby: ['#E0304C', 'color'],
    sapphire: ['#2F6BFF', 'color'],
    amethyst: ['#9A5BFF', 'color'],
    obsidian: ['#3A3F4C', 'multiply'],
  };
  const looks = new Map();
  const look = (k) => {
    const base = fortFace();
    if (!TONES[k]) return { face: base, rim: W.wall };
    if (looks.has(k)) return looks.get(k);
    const [hex, mode] = TONES[k];
    const s = sheet(512, 512);
    const paint = () => {
      const { g } = s;
      g.globalCompositeOperation = 'source-over';
      g.drawImage(base.map.image, 0, 0);
      g.globalCompositeOperation = mode;
      g.fillStyle = hex;
      g.fillRect(0, 0, 512, 512);
      g.globalCompositeOperation = 'source-over';
      s.done();
    };
    paint();
    picture('/img/logo.svg').then(() => setTimeout(paint, 80));
    const face = base.clone();
    face.map = s.t;
    face.emissive = new T.Color(hex).lerp(new T.Color('#fff'), 0.35);
    every(() => {
      face.emissiveIntensity = lerp(0.08, 0.26, night.value);
    });
    const c = new T.Color(hex);
    const gold = new T.Color('#F0B24A');
    const q = mode === 'multiply' ? 0.5 : 1;
    const rim = W.wallOwn(new T.Vector3(), new T.Vector3((c.r / gold.r) * q, (c.g / gold.g) * q, (c.b / gold.b) * q));
    const l = { face, rim };
    looks.set(k, l);
    return l;
  };
  /** a name above somebody */
  /** the badge of a rider (lib/season.js): four medals, drawn once each */
  const medals = [];
  const medal = (level, size = 1.15) => {
    const k = ['common', 'rare', 'epic', 'legend'][level] || 'common';
    if (!medals[level]) {
      const t = (medals[level] = new T.Texture());
      t.colorSpace = T.SRGBColorSpace;
      const i = new Image();
      i.onload = () => {
        t.image = i;
        t.needsUpdate = true;
      };
      i.src = `/img/badges/${k}.webp`;
    }
    const o = new T.Sprite(new T.SpriteMaterial({ map: medals[level], transparent: true, depthWrite: false }));
    o.scale.set(size, size, 1);
    o.renderOrder = 8;
    /* after the sea, which would draw over it */ return o;
  };
  W.medal = medal;
  // the people of Fort Wallet, among those who only live in the town: a tube of light in the colour of their badge (public/js/talklib.js), around their face and their name, and a ring on the ground
  const NEON = window.FWTalk ? window.FWTalk.NEON : ['#FF9A5C', '#3FA2FF', '#B667FF', '#FFD24A'];
  /** what is written above a rider: the badge, their face, and the name they chose */ W.above = (name, level, face) => {
    const g = new T.Group();
    const m = medal(level, 0.95);
    const n = tag(name || 'Fort Wallet', NEON[level] || NEON[0], face);
    if (!name) n.scale.multiplyScalar(0.84);
    /* who chose no name is a user all the same, not one of the people of the town */ g.add(m, n);
    m.position.y = name ? 0.98 : 0.86;
    return g;
  };
  W.unsign = (g) => {
    for (const o of g.children) {
      if (o.own) o.material.map.dispose();
      o.material.dispose();
    }
  };
  const tag = (text, tone, face) => {
    const s = sheet(640, 150);
    const draw = (img) => {
      const { g } = s;
      g.clearRect(0, 0, 640, 150);
      g.font = `800 50px ${FONT}`;
      const w = Math.min(596, g.measureText(text).width + 152);
      const x = 320 - w / 2;
      g.save();
      g.fillStyle = 'rgba(10,14,19,.82)';
      g.beginPath();
      g.roundRect(x, 27, w, 96, 48);
      g.fill();
      g.strokeStyle = tone;
      g.shadowColor = tone;
      g.lineWidth = 7;
      for (const k of [26, 13]) {
        g.shadowBlur = k;
        g.stroke();
      }
      g.shadowBlur = 0;
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(255,255,255,.85)';
      g.stroke();
      g.restore();
      round(g, x + 51, 75, 34, img, text, '#5A7090');
      g.lineWidth = 5;
      g.strokeStyle = tone;
      g.beginPath();
      g.arc(x + 51, 75, 35, 0, TAU);
      g.stroke();
      g.fillStyle = '#fff';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(text, x + 100, 78, w - 132);
      s.done();
    };
    draw(null);
    if (face)
      picture(`/folk/${face}-f.webp`).then((i) => {
        if (i) draw(i);
      });
    const o = new T.Sprite(new T.SpriteMaterial({ map: s.t, transparent: true, depthWrite: false }));
    o.scale.set(4.6, 1.078, 1);
    o.renderOrder = 8;
    o.own = true;
    return o;
  };
  /** the ring of light on the ground, under somebody of Fort Wallet. given one: only its colour changes */ let hoop = null;
  const rings = [];
  W.ringOf = (level, o = null) => {
    const tone = new T.Color(NEON[level] || NEON[0]);
    if (o) {
      o.material.uniforms.uTone.value.copy(tone);
      return o;
    }
    hoop = hoop || new T.RingGeometry(0.8, 1.16, 64, 1).rotateX(-PI / 2);
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      uniforms: { uTime: u.uTime, uTone: { value: tone }, uGain: { value: 1 } },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader:
        'uniform float uTime, uGain; uniform vec3 uTone; varying vec3 vP; void main(){ float r = length(vP.xz); float a = atan(vP.z, vP.x); float tube = smoothstep(.075, 0., abs(r - .97)); float glow = smoothstep(.19, 0., abs(r - .97)); float run = .55 + .45 * smoothstep(-.2, .9, sin(a * 3. - uTime * 1.6)); gl_FragColor = vec4((uTone * glow * .55 + mix(uTone, vec3(1.), .35) * tube * 1.5) * run * uGain, 1.); }',
    });
    const x = new T.Mesh(hoop, m);
    x.renderOrder = 4;
    rings.push(m);
    return x;
  };
  every(() => {
    for (const m of rings) m.uniforms.uGain.value = lerp(0.85, W.glows ? 1.9 : 1.2, night.value);
  });
  Object.assign(W, { coin, fortFace, look, tag });

  // ---------------- the treasure: what the wallet holds ----------------
  const faceMat = async (img, letter, back, light = 0.25) => {
    const s = sheet(256, 256);
    s.g.fillStyle = '#E9EDF2';
    s.g.fillRect(0, 0, 256, 256);
    round(s.g, 128, 128, 116, img, letter, back);
    s.done();
    const m = W.paper({ map: s.t, metalness: 0.25, roughness: 0.32, rise: 6 });
    every(() => {
      m.emissiveIntensity = lerp(0.12, 0.12 + light * 2, night.value);
    });
    return m;
  };
  L.treasure = async (list) => {
    // [{ s, usd, img, key }]
    if (L.hoard) {
      W.root.remove(L.hoard);
    }
    const g = (L.hoard = new T.Group());
    L.stacks = [];
    W.root.add(g);
    const p = W.placeOf('fort');
    const at = V(p.x, p.h + 0.7, p.z + 11.6);
    const l = list.slice(0, 11);
    const most = Math.max(1, ...l.map((x) => x.usd || 0));
    const flat = new W.Mason().put('gold', drum(1.12, 0.2, 28)).geo();
    const spots = [];
    let n = 0;
    for (let i = 0; i < l.length; i += 1) {
      const a = l.length === 1 ? 0 : ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * TAU) / Math.max(l.length, 7);
      const r = i === 0 && l.length > 4 ? 0 : 4.9;
      const h = clamp(Math.round(2 + 22 * (Math.log10(1 + (l[i].usd || 0)) / Math.log10(1 + Math.max(most, 1000)))), 2, 24);
      spots.push([at.x + Math.sin(PI - a) * r, at.z + Math.cos(PI - a) * -r * -1, h]);
      n += h;
    }
    const pile = new T.InstancedMesh(flat, W.wallMany, Math.max(1, n));
    const o = new T.Object3D();
    let k = 0;
    for (const [x, z, h] of spots)
      for (let j = 0; j < h; j += 1) {
        o.position.set(x + Math.sin(j * 2.3) * 0.06, at.y + j * 0.205, z + Math.cos(j * 1.7) * 0.06);
        o.rotation.y = j * 0.6;
        o.updateMatrix();
        pile.setMatrixAt(k, o.matrix);
        k += 1;
      }
    pile.count = n;
    pile.frustumCulled = false;
    g.add(pile);
    W.casts(pile, true, W.shadeOf.many);
    await Promise.all(
      l.map(async (x, i) => {
        const c = coin(await faceMat(await picture(x.img), x.s, '#1D232A'), 1.5, 0.28, 'metal');
        const [sx, sz, h] = spots[i];
        const y = at.y + h * 0.205 + 1.95;
        c.position.set(sx, y, sz);
        g.add(c);
        L.stacks.push({ ...x, at: V(sx, y, sz), c });
      })
    );
    W.stale = true;
  };
  every((t) => {
    for (const s of L.stacks || []) {
      s.c.rotation.y = t * 0.6 + s.at.x;
      s.c.position.y = s.at.y + Math.sin(t * 1.1 + s.at.z) * 0.12;
    }
  });

  // ---------------- the isles of the networks ----------------
  L.networks = async (list) => {
    // [{ id, name, img, color, usd }]
    const M = new W.Mason();
    L.isles = [];
    const o = new T.Object3D();
    const all = [];
    for (const [i, n] of list.slice(0, W.ISLES.length).entries()) {
      const s = W.ISLES[i];
      M.next(`isle ${i}`);
      const y = W.height(s.x, s.z);
      const face = Math.atan2(-s.x, -s.z);
      M.base = y;
      const c = new T.Color(n.color || TINTS[i % 8]);
      M.at(s.x, y, s.z, face, () => {
        M.put(
          'stone',
          turned(
            [
              [7.2, -1],
              [7.2, 0.5],
              [7, 0.6],
              [0.01, 0.6],
            ],
            40
          )
        );
        M.put(
          'marble',
          turned(
            [
              [4.6, 0.6],
              [4.6, 1.2],
              [4.3, 1.3],
              [0.01, 1.3],
            ],
            36
          )
        );
        M.put('steel', block(3.4, 1.1, 1.8, 0.12), { y: 1.8 });
        M.put('glow', new T.TorusGeometry(4.42, 0.06, 5, 48).rotateX(PI / 2), { y: 1.28, tint: c.clone().multiplyScalar(1.4) });
        M.put('glow', new T.TorusGeometry(7.05, 0.05, 5, 64).rotateX(PI / 2), { y: 0.58, tint: c.clone().multiplyScalar(1.1) });
        for (let k = 0; k < 9; k += 1) M.put('wood', block(2.6, 0.2, 1.7, 0.03), { y: 0.35 - y * 0.02 * k, z: 8 + k * 1.8 });
      });
      const h = clamp(Math.round(Math.log10(1 + (n.usd || 0)) * 4.4), 0, 22);
      for (let q = 0; q < h; q += 1) {
        const a = (q % 3) * 2.1 + face + 0.9;
        all.push([s.x + Math.sin(a) * 5.6, y + 0.68 + Math.floor(q / 3) * 0.33, s.z + Math.cos(a) * 5.6]);
      }
      const cn = coin(await faceMat(await picture(n.img), n.name, '#0E1216', 0.5), 4.2, 0.7, 'metal');
      cn.position.set(s.x, y + 6.7, s.z);
      cn.rotation.y = face;
      W.root.add(cn);
      L.isles.push({ ...n, at: V(s.x, y + 6.7, s.z), c: cn, face, color: c, i });
    }
    M.done(W.root, {}, { still: true });
    if (all.length) {
      const m = new T.InstancedMesh(new W.Mason().put('gold', drum(0.9, 0.3, 24)).geo(), W.wallMany, all.length);
      all.forEach((p, i) => {
        o.position.set(...p);
        o.rotation.y = i;
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
      });
      m.frustumCulled = false;
      W.root.add(m);
    }
    bridges();
    W.stale = true;
  };
  every((t) => {
    for (const s of L.isles || []) s.c.rotation.y = s.face + Math.sin(t * 0.4 + s.i) * 0.5;
  });
  /** the bridges of light between the island and the networks: what crosses them is money that moves */
  function bridges() {
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      uniforms: { uTime: u.uTime, uK: { value: 1 } },
      vertexShader:
        'attribute vec3 tone; varying vec2 vU; varying vec3 vC; void main(){ vU = uv; vC = tone; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
      fragmentShader:
        'varying vec2 vU; varying vec3 vC; uniform float uTime, uK; void main(){ float p = fract(vU.x * 5. - uTime * .22); float a = .16 + smoothstep(.72, 1., p) * smoothstep(1., .985, p) * 1.5; float q = fract(vU.x * 3. + uTime * .13); a += smoothstep(.86, 1., q) * smoothstep(1., .99, q) * 1.1; gl_FragColor = vec4(vC * a * uK, 1.); }',
    });
    every(() => {
      m.uniforms.uK.value = lerp(0.55, 1.5, night.value);
    });
    for (const s of L.isles) {
      const d = V(s.at.x, 0, s.at.z);
      const r = d.length();
      d.divideScalar(r);
      const a = d
        .clone()
        .multiplyScalar(143)
        .setY(W.height(d.x * 143, d.z * 143) + 1);
      const b = d
        .clone()
        .multiplyScalar(r - 9)
        .setY(s.at.y - 5.4);
      const c = new T.QuadraticBezierCurve3(a, a.clone().lerp(b, 0.5).setY(24), b);
      const g = new T.TubeGeometry(c, 40, 0.2, 5);
      const n = g.attributes.position.count;
      const q = new Float32Array(n * 3);
      for (let i = 0; i < n; i += 1) {
        q[i * 3] = s.color.r;
        q[i * 3 + 1] = s.color.g;
        q[i * 3 + 2] = s.color.b;
      }
      g.setAttribute('tone', new T.BufferAttribute(q, 3));
      const t = new T.Mesh(g, m);
      t.renderOrder = 3;
      W.root.add(t);
      s.way = c;
    }
  }

  // ---------------- the boards in front of the doors: what it asks, in the money of the town, then in dollars ----------------
  const signs = new Map();
  L.boards = async (list) => {
    const logo = await picture('/img/logo.svg');
    for (const x of list) {
      const p = W.placeOf(x.k);
      if (!p) continue;
      const key = [x.top, x.sub, x.shut].join('|');
      let b = signs.get(x.k);
      if (b && b.key === key) continue;
      if (!b) {
        const s = sheet(W.fine ? 768 : 512, W.fine ? 384 : 256);
        const g = new T.Group();
        const M = new W.Mason();
        for (const q of [-1, 1]) M.put('dark', drum(0.09, 2.5, 8), { x: q * 1.9, y: 1.25 });
        M.put('gold', block(4.7, 2.42, 0.2, 0.06), { y: 3.15 });
        M.put('gold', cut(keep(0.9), 0.16), { y: 4.75, z: 0 });
        M.done(g, {}, { still: true });
        const m = W.paper({ map: s.t, emissiveIntensity: 0.25, roughness: 0.5 });
        every(() => {
          m.emissiveIntensity = lerp(0.28, 0.62, night.value);
        });
        for (const q of [1, -1]) {
          const f = new T.Mesh(new T.PlaneGeometry(4.44, 2.18), m);
          f.position.set(0, 3.15, q * 0.112);
          if (q < 0) f.rotation.y = PI;
          g.add(f);
        }
        const a = p.face || 0;
        const px = p.x + Math.sin(a) * p.pad * 0.9 + Math.cos(a) * p.pad * 0.44;
        const pz = p.z + Math.cos(a) * p.pad * 0.9 - Math.sin(a) * p.pad * 0.44;
        g.position.set(px, W.height(px, pz) - 0.05, pz);
        g.rotation.y = a - 0.22;
        W.root.add(g);
        b = { s, g };
        signs.set(x.k, b);
      }
      b.key = key;
      const { g, w, h } = b.s;
      const k = w / 768;
      g.save();
      g.scale(k, k);
      const H = h / k;
      const bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#1A212A');
      bg.addColorStop(1, '#0B0E12');
      g.fillStyle = bg;
      g.fillRect(0, 0, 768, H);
      const gold = g.createLinearGradient(0, 60, 0, 230);
      gold.addColorStop(0, '#FFF0C6');
      gold.addColorStop(1, '#D9A046');
      g.beginPath();
      g.arc(112, 150, 74, 0, TAU);
      g.fillStyle = gold;
      g.fill();
      if (logo) g.drawImage(logo, 64, 98, 96, 96);
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillStyle = gold;
      g.font = `800 ${x.top.length > 13 ? 66 : 84}px ${FONT}`;
      g.fillText(x.top, 212, 152, 530);
      g.fillStyle = '#D3DBE5';
      g.font = `600 47px ${FONT}`;
      g.textAlign = 'center';
      g.fillText(x.sub, 384, 300, 700);
      if (x.shut) {
        g.strokeStyle = '#FFD98A';
        g.lineWidth = 9;
        g.beginPath();
        g.arc(716, 44, 15, PI, 0);
        g.stroke();
        g.fillStyle = '#FFD98A';
        g.fillRect(694, 44, 44, 34);
      }
      g.restore();
      b.s.done();
    }
  };

  // a coin that crosses its bridge: something has just left the wallet
  const going = [];
  L.cross = (isle) => {
    const c = coin(fortFace(), 1.5, 0.3);
    W.root.add(c);
    going.push({ c, isle, t: 0 });
  };
  every((t, dt) => {
    for (let i = going.length - 1; i >= 0; i -= 1) {
      const g = going[i];
      g.t += dt / 5.5;
      const k = clamp(g.t);
      const f = W.placeOf('fort');
      const a = g.isle.way.getPoint(0);
      if (k < 0.3) {
        const q = k / 0.3;
        g.c.position.set(lerp(f.x, a.x, q), lerp(f.h + 32, a.y + 2, q) + Math.sin(q * PI) * 26, lerp(f.z, a.z, q));
      } else g.c.position.copy(g.isle.way.getPoint((k - 0.3) / 0.7)).add(V(0, 1.6, 0));
      g.c.rotation.y = t * 6;
      if (k >= 1) {
        L.spray(g.c.position, 1.2, ['#FFD98A', '#FFF3D2'], 70, 7);
        W.root.remove(g.c);
        going.splice(i, 1);
      }
    }
  });

  // ---------------- the balloons: the tokens bought here the most, from the ground to the sky ----------------
  const envelope = () => {
    const pts = [];
    for (let i = 0; i <= 22; i += 1) {
      const a = i / 22;
      const y = -1.32 + a * 2.42;
      const r = y < 0 ? 0.24 + 0.76 * Math.sin(clamp((y + 1.32) / 1.32) * PI * 0.5) ** 0.86 : Math.sqrt(Math.max(0, 1 - (y / 1.1) ** 2));
      pts.push([Math.max(0.004, r), y]);
    }
    const g = soft(pts, W.fine ? 60 : 36);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i += 1) {
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const k = 1 + 0.028 * Math.abs(Math.sin(a * 10));
      p.setX(i, p.getX(i) * k);
      p.setZ(i, p.getZ(i) * k);
    }
    g.computeVertexNormals();
    return g;
  };
  L.envelope = envelope;
  let skin = null;
  let basket = null;
  L.balloons = [];
  L.fly = async (list) => {
    // [{ s, n, ch, img, size 0..1, key, data }]
    for (const b of L.balloons) W.root.remove(b.o);
    L.balloons = [];
    skin = skin || envelope();
    if (!basket) {
      const M = new W.Mason();
      M.put('wood', block(0.36, 0.26, 0.36, 0.04), { y: -1.86 });
      M.put('steel', block(0.4, 0.03, 0.4, 0), { y: -1.72 });
      for (const [x, z] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ])
        M.put('steel', new T.CylinderGeometry(0.008, 0.008, 0.52, 4).translate(0, 0, 0), { x: x * 0.17, y: -1.5, z: z * 0.17 });
      M.put('steel', drum(0.06, 0.1, 8), { y: -1.62 });
      const g = new T.Group();
      M.done(g, {}, { shadow: false });
      basket = g;
    }
    const r = random(7);
    await Promise.all(
      list.map(async (x, i) => {
        const img = await picture(x.img);
        const base = hueOf(img) || new T.Color(TINTS[i % 8]);
        const s = sheet(W.fine ? 1024 : 512, W.fine ? 512 : 256);
        const { g, w, h } = s;
        const st = (c) => `#${c.getHexString()}`;
        const light = base.clone().lerp(new T.Color('#fff'), 0.72);
        const deep = base.clone().multiplyScalar(0.62);
        for (let k = 0; k < 20; k += 1) {
          g.fillStyle = st(k % 4 === 1 ? light : k % 2 ? base : deep);
          g.fillRect((k / 20) * w, 0, w / 20 + 1, h);
        }
        g.fillStyle = st(light);
        g.fillRect(0, h * 0.8, w, h * 0.03);
        g.fillRect(0, h * 0.16, w, h * 0.02);
        for (const q of [0.25, 0.75]) {
          const R = h * 0.225;
          g.save();
          g.translate(w * q, h * 0.47);
          g.scale(0.74, 1);
          g.fillStyle = '#fff';
          g.beginPath();
          g.arc(0, 0, R * 1.1, 0, TAU);
          g.fill();
          round(g, 0, 0, R, img, x.s, '#14181D');
          g.restore();
          g.save();
          g.translate(w * q, h * 0.745);
          g.scale(0.74, 1);
          g.font = `800 ${Math.round(h * 0.075)}px ${FONT}`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          const t = `${x.s}${x.ch === null || x.ch === undefined ? '' : `  ${x.ch >= 0 ? '+' : '−'}${Math.abs(x.ch).toFixed(1)}%`}`;
          const tw = Math.min(w * 0.42, g.measureText(t).width + h * 0.08);
          g.fillStyle = 'rgba(12,15,19,.86)';
          g.beginPath();
          g.roundRect(-tw / 2, -h * 0.058, tw, h * 0.116, h * 0.058);
          g.fill();
          g.fillStyle = x.ch === null || x.ch === undefined ? '#fff' : x.ch >= 0 ? '#7DF5B4' : '#FF9AA0';
          g.fillText(t, 0, h * 0.004, w * 0.4);
          g.restore();
        }
        s.t.wrapS = T.RepeatWrapping;
        s.done();
        const m = W.paper({ map: s.t, roughness: 0.62, emissive: new T.Color(1, 0.62, 0.3), side: T.DoubleSide, rise: 20 });
        const o = new T.Group();
        const e = new T.Mesh(skin, m);
        W.casts(e, false, W.shadeOf.one);
        o.add(e, basket.clone());
        const flame = new T.Sprite(
          new T.SpriteMaterial({
            map: W.halo,
            color: new T.Color(6, 2.6, 0.7),
            blending: T.AdditiveBlending,
            depthWrite: false,
            transparent: true,
          })
        );
        flame.position.y = -1.42;
        flame.scale.setScalar(0.4);
        o.add(flame);
        const size = lerp(3.6, 6.6, x.size ?? 0.4);
        o.scale.setScalar(size);
        const a = r() * TAU;
        const q = lerp(60, 142, r());
        const b = {
          ...x,
          o,
          m,
          flame,
          size,
          x: Math.cos(a) * q,
          z: Math.sin(a) * q * 0.86 - 8,
          y: 0,
          speed: lerp(1.05, 1.9, r()),
          phase: r() * 100,
          spin: (r() - 0.5) * 0.16,
          at: o.position,
        };
        const free = () =>
          Math.hypot(b.x, b.z) > 40 && !W.PLAN.some((p) => Math.hypot(b.x - p.x, b.z - p.z) < p.pad + (p.key === 'perps' ? 20 : 4));
        for (let k = 0; k < 60 && !free(); k += 1) {
          const a2 = r() * TAU;
          const q2 = lerp(48, 146, r());
          b.x = Math.cos(a2) * q2;
          b.z = Math.sin(a2) * q2;
        }
        b.low = W.height(b.x, b.z) + size * 2.05;
        b.y = b.low + ((i + 0.5) / list.length) * 104;
        W.root.add(o);
        L.balloons.push(b);
      })
    );
  };
  every((t, dt) => {
    for (const b of L.balloons) {
      b.y += b.speed * dt * (W.focusBalloon === b ? 0.15 : 1);
      if (b.y > b.low + 112) b.y = b.low;
      const k = (b.y - b.low) / 112;
      const s = b.size * smooth(0, 0.035, k) * smooth(1, 0.93, k);
      b.o.position.set(b.x + Math.sin(t * 0.13 + b.phase) * (2 + k * 16), b.y, b.z + Math.cos(t * 0.11 + b.phase) * (2 + k * 12));
      b.o.rotation.set(Math.sin(t * 0.7 + b.phase) * 0.02, t * b.spin + b.phase, Math.cos(t * 0.6 + b.phase) * 0.02);
      b.o.scale.setScalar(Math.max(0.001, s));
      const f = Math.max(0, Math.sin(t * 0.9 + b.phase * 3)) ** 3;
      const flick = 0.85 + 0.15 * Math.sin(t * 31 + b.phase);
      b.flame.material.opacity = f * flick;
      b.flame.scale.set(0.3 + f * 0.24, 0.5 + f * 0.5, 1);
      b.m.emissiveIntensity = night.value * (0.22 + 1.05 * f * flick);
    }
  });

  // ---------------- the bubbles: money that arrives ----------------
  const film = (img) =>
    W.shader({
      transparent: true,
      depthWrite: false,
      uniforms: { ...u, tPic: { value: img }, uPop: { value: 0 }, uSeed: { value: rnd() * 10 }, uTone: { value: new T.Color('#9fdcff') } },
      vertexShader:
        'varying vec3 vN; varying vec3 vP; uniform float uTime, uSeed, uPop; void main(){ vec3 p = position; p *= 1. + .028 * sin(uTime * 2.1 + p.y * 3. + uSeed) + .022 * sin(uTime * 2.9 + p.x * 4. + uSeed * 2.) + uPop * .35; vec4 w = modelMatrix * vec4(p, 1.); vP = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vN; varying vec3 vP; uniform float uPop, uSeed; uniform vec3 uTone; ${W.SKY}
      void main(){ vec3 v = normalize(cameraPosition - vP); vec3 n = normalize(vN); float f = 1. - abs(dot(n, v)); vec3 r = reflect(-v, n); vec3 s = skyBase(normalize(vec3(r.x, abs(r.y) + .02, r.z))); float th = f * 5.2 + texture2D(tNoise, vP.xy * .05 + uTime * .02 + uSeed).r * 5. + n.y * 1.6; vec3 irid = .5 + .5 * cos(6.2831 * (th * vec3(.32, .37, .43) + vec3(0., .33, .67))); float rim = pow(f, 2.3); vec3 c = mix(s * .7, irid * 1.25 + .1, .62) * (rim * 1.15 + .05) + uTone * pow(f, 4.) * .5; float h = pow(max(dot(normalize(r), normalize(uSun + vec3(.2, .5, .3))), 0.), 90.) * 3.; c += h; gl_FragColor = vec4(c, clamp(rim * .92 + .1 + h, 0., 1.) * (1. - uPop)); }`,
    });
  const orb = new T.SphereGeometry(1, 40, 28);
  L.bubbles = [];
  /** { amount, symbol, chain, img, net, isle, usd, fresh, data } */
  L.bubble = async (x) => {
    const s = sheet(512, 512);
    const { g } = s;
    const [img, net] = await Promise.all([picture(x.img), picture(x.net)]);
    const dim = g.createRadialGradient(256, 366, 20, 256, 366, 205);
    dim.addColorStop(0, 'rgba(8,13,20,.66)');
    dim.addColorStop(0.62, 'rgba(8,13,20,.44)');
    dim.addColorStop(1, 'rgba(8,13,20,0)');
    g.fillStyle = dim;
    g.fillRect(0, 0, 512, 512);
    /* the words stay clear in front of a wall in the sun */ round(g, 256, 178, 96, img, x.symbol, '#14181D');
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(255,255,255,.92)';
    g.beginPath();
    g.arc(256, 178, 98, 0, TAU);
    g.stroke();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(334, 246, 42, 0, TAU);
    g.fill();
    round(g, 334, 246, 37, net, x.chain, '#0E1216');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,.65)';
    g.shadowBlur = 14;
    g.fillStyle = '#fff';
    g.font = `800 66px ${FONT}`;
    g.fillText(`+${x.amount}`, 256, 340, 430);
    g.font = `800 42px ${FONT}`;
    g.fillStyle = '#C9F7DC';
    g.fillText(x.symbol, 256, 396, 400);
    g.font = `600 30px ${FONT}`;
    g.fillStyle = '#DCE6F2';
    g.fillText(x.chain, 256, 438, 380);
    s.done();
    const o = new T.Group();
    const m = film(s.t);
    const b = new T.Mesh(orb, m);
    b.renderOrder = 6;
    const card = new T.Sprite(new T.SpriteMaterial({ map: s.t, depthWrite: false, transparent: true }));
    card.scale.setScalar(1.86);
    card.renderOrder = 5;
    o.add(b, card);
    const isle = x.isle !== undefined && L.isles && L.isles[x.isle];
    const from = isle ? isle.at.clone().add(V(0, 3, 0)) : V(rnd() * 60 - 30, 2, 176);
    const a = L.bubbles.length * 2.4 + rnd();
    const home = V(Math.sin(a) * lerp(24, 40, rnd()), lerp(24, 44, rnd()), Math.cos(a) * lerp(22, 36, rnd()) + 8);
    const size = clamp(1.7 + Math.log10(1 + (x.usd || 0)) * 0.42, 1.7, 4) * (x.fresh ? 1.35 : 1);
    const q = { ...x, o, m, card, from, home, size, t: 0, long: x.fresh ? 7 : 16, seed: rnd() * 50, pop: 0, at: o.position };
    o.position.copy(from);
    o.scale.setScalar(0.001);
    W.root.add(o);
    L.bubbles.push(q);
    if (L.bubbles.length > 14) pop(L.bubbles[0], true);
    return q;
  };
  const pop = (b, quiet) => {
    if (b.pop) return;
    b.pop = 0.001;
    if (!quiet) {
      L.spray(b.o.position, b.size, ['#ffffff', '#bfe9ff', '#d9c8ff', '#c9f7dc'], 60, 5);
      if (W.sound) W.sound('pop');
    }
  };
  L.pop = pop;
  every((t, dt) => {
    for (let i = L.bubbles.length - 1; i >= 0; i -= 1) {
      const b = L.bubbles[i];
      b.t += dt;
      const k = clamp(b.t / b.long);
      const e = k * k * (3 - 2 * k);
      const p = b.o.position;
      p.lerpVectors(b.from, b.home, e);
      p.y += Math.sin(e * PI) * 16;
      p.x += Math.sin(t * 0.31 + b.seed) * 2.4;
      p.y += Math.sin(t * 0.52 + b.seed) * 1.3;
      p.z += Math.cos(t * 0.27 + b.seed) * 2.2;
      if (b.pop) {
        b.pop += dt * 4;
        b.m.uniforms.uPop.value = clamp(b.pop);
        b.card.material.opacity = 1 - clamp(b.pop);
        if (b.pop >= 1) {
          W.root.remove(b.o);
          b.card.material.map.dispose();
          L.bubbles.splice(i, 1);
        }
      }
      b.o.scale.setScalar(b.size * smooth(0, 1.2, b.t));
    }
  });

  // ---------------- drops, sparks and fireworks ----------------
  function sparks(scene) {
    const N = 900;
    const g = new T.BufferGeometry();
    const p = new Float32Array(N * 3);
    const c = new Float32Array(N * 3);
    const a = new Float32Array(N * 2);
    g.setAttribute('position', new T.BufferAttribute(p, 3));
    g.setAttribute('tone', new T.BufferAttribute(c, 3));
    g.setAttribute('life', new T.BufferAttribute(a, 2));
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: { uH: { value: 800 } },
      vertexShader:
        'attribute vec3 tone; attribute vec2 life; varying vec3 vC; varying float vA; uniform float uH; void main(){ vC = tone; vA = life.x; vec4 q = viewMatrix * vec4(position, 1.); gl_PointSize = life.y * uH / -q.z * step(.001, life.x); gl_Position = projectionMatrix * q; }',
      fragmentShader:
        'varying vec3 vC; varying float vA; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vC * smoothstep(.5, 0., d) * vA * 1.8, 1.); }',
    });
    const pts = new T.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = 8;
    scene.add(pts);
    W.points = [...(W.points || []), m];
    const v = new Float32Array(N * 5);
    let at = 0;
    const C1 = new T.Color();
    L.spray = (pos, size, tones, n = 60, speed = 6, fall = 3, long = 1.1) => {
      for (let i = 0; i < n; i += 1) {
        const k = at;
        at = (at + 1) % N;
        const th = rnd() * TAU;
        const y = rnd() * 2 - 1;
        const r = Math.sqrt(1 - y * y);
        const s = speed * (0.55 + rnd() * 0.6);
        const d = [Math.cos(th) * r, y, Math.sin(th) * r];
        for (let q = 0; q < 3; q += 1) {
          p[k * 3 + q] = [pos.x, pos.y, pos.z][q] + d[q] * size * 0.9;
          v[k * 5 + q] = d[q] * s;
        }
        v[k * 5 + 3] = fall;
        v[k * 5 + 4] = long * (0.6 + rnd() * 0.7);
        C1.set(tones[Math.floor(rnd() * tones.length)]);
        c[k * 3] = C1.r;
        c[k * 3 + 1] = C1.g;
        c[k * 3 + 2] = C1.b;
        a[k * 2] = 1;
        a[k * 2 + 1] = 0.25 + rnd() * 0.35;
      }
      g.attributes.tone.needsUpdate = true;
    };
    every((t, dt) => {
      for (let k = 0; k < N; k += 1) {
        if (a[k * 2] <= 0) continue;
        a[k * 2] = Math.max(0, a[k * 2] - dt / v[k * 5 + 4]);
        v[k * 5 + 1] -= v[k * 5 + 3] * dt;
        const d = 1 - dt * 0.9;
        for (let q = 0; q < 3; q += 1) {
          v[k * 5 + q] *= d;
          p[k * 3 + q] += v[k * 5 + q] * dt;
        }
      }
      g.attributes.position.needsUpdate = true;
      g.attributes.life.needsUpdate = true;
    });
    L.fireworks = (n = 6, at2 = V(0, 62, -10)) => {
      if (W.folk && W.folk.ready) W.folk.cheer(n > 8 ? 9 : 5);
      for (let i = 0; i < n; i += 1)
        setTimeout(() => {
          const q = V(at2.x + (rnd() - 0.5) * 70, at2.y + (rnd() - 0.5) * 22, at2.z + (rnd() - 0.5) * 40);
          const h = [
            ['#FFD98A', '#FFF3D2'],
            ['#8FB8FF', '#E8EAED'],
            ['#5BE584', '#D9FFE8'],
            ['#C7A6FF', '#F0E6FF'],
            ['#FF9B71', '#FFE1CF'],
          ][i % 5];
          L.spray(q, 0.5, h, 130, 17, 5, 1.9);
          if (W.sound) W.sound('boom');
        }, i * 420);
    };
  }

  // ---------------- the airship and its news ----------------
  function airship(scene) {
    const g = new T.Group();
    const M = new W.Mason();
    const p = [];
    for (let i = 0; i <= 26; i += 1) {
      const a = i / 26;
      const x = -17 + a * 34;
      p.push([Math.max(0.02, 5 * Math.sqrt(Math.max(0, 1 - Math.abs(x / 17) ** 2.3)) * (x > 0 ? 1 : 1 - (-x / 17) * 0.12)), x]);
    }
    M.put('white', soft(p, 40).rotateZ(-PI / 2), { tint: '#EDF1F5' });
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * TAU + PI / 8;
      const pts = p.map(([r, x]) => V(x, Math.cos(a) * (r + 0.03), Math.sin(a) * (r + 0.03)));
      M.put('metal', new T.TubeGeometry(new T.CatmullRomCurve3(pts), 40, 0.05, 4));
    }
    for (const a of [PI / 4, (3 * PI) / 4, (5 * PI) / 4, (7 * PI) / 4])
      M.put(
        'paint',
        cut(
          W.shape([
            [-16.6, 1.2],
            [-12, 3.2],
            [-13.6, 7],
            [-17.2, 6.6],
          ]),
          0.3,
          0.06
        ).rotateX(a),
        { tint: '#FFD98A' }
      );
    M.put('white', block(7.4, 1.8, 2, 0.5), { y: -5.6, x: 1 });
    M.put('lit', block(6.6, 0.7, 2.1, 0.1), { y: -5.4, x: 1 });
    for (const s of [-1, 1]) {
      M.put(
        'steel',
        turned(
          [
            [0.5, -0.9],
            [0.62, 0],
            [0.4, 1.2],
          ],
          14
        ).rotateZ(-PI / 2),
        { x: -2, y: -5.2, z: s * 2.4 }
      );
      M.put('steel', block(0.2, 0.2, 1.6, 0), { x: -2, y: -5.2, z: s * 1.6 });
      M.put('glow', new T.SphereGeometry(0.2, 8, 6), { x: 15.6, y: s * 2, tint: neon(s > 0 ? '#FF5A4A' : '#5BE584', 2) });
    }
    M.put('steel', cut(keep(2.6), 0.2), { x: 0 });
    M.done(g);
    const s = sheet(4096, 128);
    s.t.wrapS = T.RepeatWrapping;
    L.newsSheet = s;
    s.g.fillStyle = '#0A0704';
    s.g.fillRect(0, 0, 4096, 128);
    s.done();
    const mat = LED(s.t, 480, 26);
    for (const side of [1, -1]) {
      const w = 19;
      const q = new T.CylinderGeometry(5.1, 5.1, w, 14, 26, true, PI / 2 - 0.36, 0.72);
      q.rotateZ(PI / 2);
      const uv = q.attributes.uv;
      for (let i = 0; i < uv.count; i += 1) {
        const a = uv.getX(i);
        const b = uv.getY(i);
        uv.setXY(i, (side > 0 ? 1 - b : b) * 0.2, a);
      }
      const m = new T.Mesh(q, mat);
      const pos = q.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        const k = Math.sqrt(1 - Math.abs(pos.getX(i) / 17) ** 2.3) * 1.012;
        pos.setY(i, pos.getY(i) * k);
        pos.setZ(i, pos.getZ(i) * k);
      }
      m.rotation.x = side > 0 ? PI / 2 : -PI / 2;
      m.material.side = T.DoubleSide;
      g.add(m);
    }
    every((t) => {
      s.t.offset.x = (t * 0.0125) % 1;
    });
    g.scale.setScalar(1.15);
    scene.add(g);
    L.ship = { o: g, at: g.position };
    const R = 112;
    every((t) => {
      const a = t * 0.021 + 0.9;
      g.position.set(Math.cos(a) * R, 74 + Math.sin(t * 0.2) * 2, Math.sin(a) * R * 0.8 - 10);
      g.rotation.set(0, -a - PI / 2 + PI, 0);
      g.rotation.z = Math.sin(t * 0.3) * 0.02;
    });
  }
  L.news = (list) => {
    const s = L.newsSheet;
    if (!s) return;
    const { g } = s;
    g.fillStyle = '#0A0704';
    g.fillRect(0, 0, 4096, 128);
    g.textBaseline = 'middle';
    let x = 30;
    for (let i = 0; x < 3900 && i < 40 && list.length; i += 1) {
      const n = list[i % list.length];
      g.font = `800 62px ${FONT}`;
      g.fillStyle = '#FFD98A';
      g.fillText(n.from, x, 66);
      x += g.measureText(n.from).width + 24;
      g.font = `600 62px ${FONT}`;
      g.fillStyle = '#fff';
      g.fillText(n.text, x, 66);
      x += g.measureText(n.text).width + 90;
      if (x > 3900) break;
    }
    s.done();
  };

  // ---------------- faces of the best wallets ----------------
  L.people = (list) => {
    W.faces.forEach(async ([p, k]) => {
      const x = list[k];
      if (!x) return;
      const m = new T.Mesh(
        new T.CircleGeometry(1.2, 36),
        await faceMat(await picture(x.img), (x.name || '?')[0].toUpperCase(), '#2A2028', 0.4)
      );
      m.position.copy(p);
      m.rotation.y = W.placeOf('people').face;
      W.root.add(m);
    });
  };

  // ---------------- boats, birds, people, the tram, paper planes ----------------
  const seaY = (x, z, t) => Math.sin(x * 0.11 + t * 0.9) * 0.16 + Math.sin(z * 0.17 - t * 1.1) * 0.12;
  function movers(scene) {
    const o = new T.Object3D();
    const B = new W.Mason();
    const hull = (len, w, h) => {
      const s = new T.Shape();
      s.moveTo(-len / 2, -w / 2);
      s.quadraticCurveTo(len * 0.2, -w / 2, len / 2, 0);
      s.quadraticCurveTo(len * 0.2, w / 2, -len / 2, w / 2);
      const g = cut(s, h, 0.12, 10);
      g.rotateX(-PI / 2);
      return g;
    };
    B.put('paint', hull(8.4, 2.7, 1.5), { y: 0.3, tint: '#F3F5F7' });
    B.put('paint', hull(8.5, 2.8, 0.3), { y: 0.75, tint: '#6E8FC4' });
    B.put('wood', hull(7.7, 2.2, 0.1), { y: 1.06 });
    B.put('wood', block(2.2, 0.8, 1.5, 0.12), { x: -0.8, y: 1.4 });
    B.put('wood', drum(0.09, 10.4, 6), { x: 0.6, y: 1 });
    B.put('wood', block(4, 0.1, 0.1, 0), { x: -1.4, y: 2.4 });
    B.put(
      'sail',
      cut(
        W.shape([
          [-3.2, 2.6],
          [0.45, 2.6],
          [0.45, 11],
        ]),
        0.05
      ),
      {}
    );
    B.put(
      'sail',
      cut(
        W.shape([
          [0.8, 2.2],
          [3.9, 1.5],
          [0.8, 10.2],
        ]),
        0.05
      ),
      {}
    );
    const parts = { sail: B.take('sail'), wall: B.geo() };
    const sail = W.paper({ roughness: 0.8, side: T.DoubleSide, rise: 6 });
    const ways = Array.from({ length: 8 }, (_, i) => ({
      r: lerp(168, W.planted && W.planted.length ? 190 : 214, rnd()),
      a: rnd() * TAU,
      v: (rnd() < 0.5 ? -1 : 1) * lerp(0.008, 0.016, rnd()),
      k: lerp(0.8, 1.25, rnd()),
      i,
    }));
    const boats = Object.entries(parts).map(([k, g]) => {
      const x = new T.InstancedMesh(g, k === 'sail' ? sail : W.wallMany, ways.length);
      x.frustumCulled = false;
      scene.add(x);
      if (k === 'sail') ways.forEach((w, i) => x.setColorAt(i, new T.Color(['#FFFFFF', '#FFF1D6', '#E6EEFF', '#FFE2D2'][i % 4])));
      return x;
    });
    if (W.dressing) boats.push(W.dressing.sails(scene, ways.length));
    every((t) => {
      ways.forEach((w, i) => {
        const a = w.a + t * w.v;
        const x = Math.cos(a) * w.r;
        const z = Math.sin(a) * w.r;
        o.position.set(x, seaY(x, z, t) - 0.25, z);
        o.rotation.set(Math.sin(t * 0.8 + i) * 0.05, -a - (w.v > 0 ? PI / 2 : -PI / 2), Math.sin(t + i) * 0.03, 'YXZ');
        o.scale.setScalar(w.k);
        o.updateMatrix();
        for (const b of boats) b.setMatrixAt(i, o.matrix);
      });
      for (const b of boats) b.instanceMatrix.needsUpdate = true;
    });
    // gulls
    const bg = new T.BufferGeometry();
    bg.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        [0, 0, 0.5, 0, 0, -0.5, -1.5, 0.1, -0.1, 0, 0, 0.5, 1.5, 0.1, -0.1, 0, 0, -0.5, 0, 0.02, 0.9, -0.1, 0, 0.2, 0.1, 0, 0.2],
        3
      )
    );
    bg.computeVertexNormals();
    const bm = W.paper({
      color: 0xf4f7fa,
      side: T.DoubleSide,
      roughness: 0.8,
      rise: 20,
      move: 'p.y += abs(position.x) * sin(uTime * 7. + float(gl_InstanceID) * 1.7) * .42;',
    });
    const N = 22;
    const birds = new T.InstancedMesh(bg, bm, N);
    birds.frustumCulled = false;
    scene.add(birds);
    every((t) => {
      for (let i = 0; i < N; i += 1) {
        const c = i < 12 ? [6, 158] : i < 17 ? [-96, -60] : [70, 30];
        const a = t * (0.22 + (i % 5) * 0.03) + i * 1.9;
        const r = 16 + (i % 6) * 6;
        o.position.set(c[0] + Math.cos(a) * r, 17 + (i % 7) * 3 + Math.sin(t * 0.5 + i) * 2, c[1] + Math.sin(a) * r);
        o.rotation.set(0, -a, 0.3, 'YXZ');
        o.scale.setScalar(0.8);
        o.updateMatrix();
        birds.setMatrixAt(i, o.matrix);
      }
      birds.instanceMatrix.needsUpdate = true;
    });
    // the tram around the town
    const M = new W.Mason();
    M.put('gloss', block(2.3, 2, 6.8, 0.35), { y: 1.75, tint: '#E9EEF4' });
    M.put('gloss', block(2.34, 0.5, 6.84, 0.2), { y: 1, tint: '#35506F' });
    M.put('lit', block(2.36, 0.85, 5.9, 0.12), { y: 2.05 });
    M.put('steel', block(1.9, 0.5, 5.6, 0.1), { y: 0.55 });
    M.put('gold', block(2.38, 0.08, 6.86, 0), { y: 1.32 });
    const car = new T.InstancedMesh(M.geo(), W.wallMany, 3);
    car.frustumCulled = false;
    scene.add(car);
    W.casts(car, false, W.shadeOf.many);
    const cars = [car];
    car.name = 'tram';
    if (W.dressing) cars.push(W.dressing.tram(scene, 3));
    L.tram = [];
    every((t) => {
      for (let i = 0; i < 3; i += 1) {
        const a = t * 0.075 - i * 0.0745;
        const x = Math.cos(a) * 100;
        const z = Math.sin(a) * 100;
        o.position.set(x, W.groundAt(x, z) + 0.05, z);
        o.rotation.set(0, -a, 0);
        o.scale.setScalar(1);
        o.updateMatrix();
        for (const c of cars) c.setMatrixAt(i, o.matrix);
        L.tram[i] = [x, z, -Math.sin(a), Math.cos(a)]; /* where it is, and which way: whoever rides does not go through it (stage.js) */
      }
      for (const c of cars) c.instanceMatrix.needsUpdate = true;
    });
    // the tweets: paper planes that leave the tower
    const pg = new T.BufferGeometry();
    pg.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        [0, 0, 1.1, -0.75, 0.12, -0.8, 0, 0, -0.62, 0, 0, 1.1, 0, 0, -0.62, 0.75, 0.12, -0.8, 0, 0, 1.1, 0, -0.34, -0.7, 0, 0, -0.62],
        3
      )
    );
    pg.computeVertexNormals();
    const pn = W.paper({ side: T.DoubleSide, roughness: 0.7, emissive: new T.Color('#7CD3F0'), emissiveIntensity: 0.1, rise: 20 });
    every(() => {
      pn.emissiveIntensity = 0.1 + night.value * 0.7;
    });
    const planes = new T.InstancedMesh(pg, pn, 9);
    planes.frustumCulled = false;
    scene.add(planes);
    const c = W.placeOf('post');
    every((t) => {
      for (let i = 0; i < 9; i += 1) {
        const k = (t * 0.045 + i / 9) % 1;
        const a = k * TAU * 1.6 + i * 2.1;
        const r = 3 + k * 64;
        o.position.set(c.x + Math.cos(a) * r, c.h + 27 + Math.sin(k * PI) * 15, c.z + Math.sin(a) * r);
        o.rotation.set(-0.1, -a, 0.35, 'YXZ');
        o.scale.setScalar(1.5 * smooth(0, 0.06, k) * smooth(1, 0.9, k));
        o.updateMatrix();
        planes.setMatrixAt(i, o.matrix);
      }
      planes.instanceMatrix.needsUpdate = true;
    });
  }

  // ---------------- the gate of the apps, the light of the harbour, the rocket ----------------
  function wonders(scene) {
    const m = W.shader({
      transparent: true,
      side: T.DoubleSide,
      depthWrite: false,
      uniforms: { uTime: u.uTime, tNoise: { value: W.tNoise } },
      vertexShader:
        'varying vec2 vU; void main(){ vU = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader:
        'varying vec2 vU; uniform float uTime; uniform sampler2D tNoise; void main(){ float r = length(vU); float a = atan(vU.y, vU.x); float s = a / 6.2831 + r * .9 - uTime * .05; float n = texture2D(tNoise, vec2(s, r * .5 - uTime * .07)).r * .6 + texture2D(tNoise, vec2(s * 2., r - uTime * .13)).g * .5; vec3 c = mix(vec3(.05, .13, .38), vec3(.45, .78, 1.4), smoothstep(.38, .72, n)); c += vec3(.9, .7, 1.5) * pow(1. - r, 5.) * 1.6; c *= .8 + .5 * smoothstep(.55, 1., r); gl_FragColor = vec4(c, smoothstep(1., .96, r) * .93); }',
    });
    const p = new T.Mesh(new T.CircleGeometry(6.5, 56), m);
    p.position.copy(W.portal);
    p.rotation.y = W.portalTurn;
    p.renderOrder = 4;
    scene.add(p);
    const beam = W.shader({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      uniforms: { uK: { value: 0 }, uC: { value: new T.Color('#FFE9C0') } },
      vertexShader:
        'varying float vL; varying vec3 vN; varying vec3 vV; void main(){ vL = uv.y; vec4 w = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-w.xyz); gl_Position = projectionMatrix * w; }',
      fragmentShader:
        'varying float vL; varying vec3 vN; varying vec3 vV; uniform float uK; uniform vec3 uC; void main(){ float e = pow(abs(dot(vN, vV)), 1.6); gl_FragColor = vec4(uC * uK * e * pow(vL, 1.7), 1.); }',
    });
    const cone = new T.CylinderGeometry(0.5, 11, 120, 28, 1, true);
    cone.translate(0, -60, 0);
    cone.rotateX(-PI / 2);
    const b1 = new T.Mesh(cone, beam);
    const b2 = new T.Mesh(cone, beam);
    b2.rotation.y = PI;
    const L1 = new T.Group();
    L1.add(b1, b2);
    L1.position.copy(W.beamAt);
    L1.renderOrder = 7;
    scene.add(L1);
    every((t) => {
      L1.rotation.y = t * 0.5;
      beam.uniforms.uK.value = night.value * (W.glows ? 0.34 : 0.13);
      L1.visible = night.value > 0.02;
    });
    // a column of light above the fort, at night
    const sky = beam.clone();
    sky.uniforms.uC.value = new T.Color('#AFCBFF');
    const col = new T.CylinderGeometry(7, 2.4, 190, 30, 1, true);
    col.translate(0, 95, 0);
    const uv = col.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) uv.setY(i, 1 - uv.getY(i));
    const c2 = new T.Mesh(col, sky);
    const f = W.placeOf('fort');
    c2.position.set(f.x, f.h + 31, f.z - 5.5);
    c2.renderOrder = 7;
    scene.add(c2);
    every(() => {
      sky.uniforms.uK.value = night.value * (W.glows ? 0.2 : 0.055);
      c2.visible = night.value > 0.02;
    });
    emblem(12.5).then((e) => {
      e.position.set(f.x, f.h + 39.5, f.z - 5.5);
      scene.add(e);
      every((t) => {
        e.rotation.y = t * 0.32;
        e.position.y = f.h + 39.5 + Math.sin(t * 0.7) * 0.35;
      });
      L.emblem = e;
      W.stale = true;
    });
    // steam under the rocket, and its flight
    const N = W.fine ? 150 : 70;
    const g = new T.BufferGeometry();
    const s = new Float32Array(N * 4);
    for (let i = 0; i < N * 4; i += 1) s[i] = rnd();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute('seed', new T.BufferAttribute(s, 4));
    const sm = W.shader({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: u.uTime,
        uAt: { value: V(0, 0, 0) },
        uK: { value: 0 },
        uH: { value: 800 },
        uL: { value: new T.Color() },
        tNoise: { value: W.tNoise },
      },
      vertexShader:
        'attribute vec4 seed; uniform float uTime, uK, uH; uniform vec3 uAt; varying float vA; varying vec2 vS; varying float vH; void main(){ float t = fract(seed.x + uTime * (.1 + .12 * seed.y) * (1. + uK)); float a = seed.z * 6.2831; float r = 1.2 + t * mix(4.5, 15., uK) * (.5 + seed.w); vec3 p = uAt + vec3(cos(a) * r, .3 + t * mix(3.4, 6., uK) * seed.y, sin(a) * r); vec4 m = viewMatrix * vec4(p, 1.); vA = (1. - t) * smoothstep(0., .15, t) * mix(.26, .72, uK); vS = seed.zw; vH = (1. - t) * uK; gl_PointSize = mix(2.6, 7.6, t) * mix(1., 1.7, uK) * uH / -m.z; gl_Position = projectionMatrix * m; }',
      fragmentShader:
        'varying float vA; varying vec2 vS; varying float vH; uniform vec3 uL; uniform sampler2D tNoise; void main(){ vec2 q = gl_PointCoord - .5; float n = texture2D(tNoise, gl_PointCoord * .35 + vS).r; float d = smoothstep(.5, .12, length(q) + (n - .5) * .35); gl_FragColor = vec4(uL * (.75 + .5 * n) + vec3(1.4, .5, .12) * vH * vH * 1.4, d * vA); }',
    });
    const steam = new T.Points(g, sm);
    steam.frustumCulled = false;
    steam.renderOrder = 5;
    scene.add(steam);
    W.points = [...(W.points || []), sm];
    const at = W.rocketAt;
    sm.uniforms.uAt.value.copy(at).setY(at.y - 1.4);
    const fire = new T.Sprite(
      new T.SpriteMaterial({
        map: W.halo,
        color: new T.Color(9, 3.6, 1),
        blending: T.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0,
      })
    );
    fire.position.y = -4.4;
    fire.scale.set(5, 11, 1);
    W.rocket.add(fire);
    let off = 0;
    L.launch = () => {
      if (!off) {
        off = 0.001;
        if (W.sound) W.sound('launch');
      }
    };
    every((t, dt) => {
      sm.uniforms.uL.value
        .copy(W.hourNow.light)
        .multiplyScalar(lerp(0.85, 0.16, night.value))
        .addScalar(0.04);
      const r = W.rocket;
      if (!off) {
        r.position.copy(at);
        return;
      }
      off += dt;
      const k = off;
      const y = k < 2.4 ? 0 : (k - 2.4) ** 2 * 5.2;
      r.position.set(at.x + (k < 2.4 ? Math.sin(k * 60) * 0.03 : 0), at.y + y, at.z);
      r.rotation.z = Math.min(0.24, Math.max(0, k - 5) * 0.05);
      fire.material.opacity = clamp(k * 1.4) * (0.8 + 0.2 * Math.sin(k * 40));
      sm.uniforms.uK.value = smooth(0, 1.6, k) * smooth(9, 5, k);
      if (k > 11) {
        r.visible = false;
      }
      if (k > 14) {
        off = 0;
        r.visible = true;
        r.rotation.z = 0;
        fire.material.opacity = 0;
        sm.uniforms.uK.value = 0;
      }
    });
  }
  /* the last token that was launched, or the shield of Fort Wallet */ L.rocketFace = async (url) => {
    const b = W.badges.rocket;
    const own = await picture(url);
    const img = own || (await picture('/img/logo.svg'));
    if (!img || !b) return;
    if (b.mesh) b.parent.remove(b.mesh);
    b.mesh = new T.Mesh(new T.CircleGeometry(b.r, 32), await faceMat(img, '', own ? '#fff' : '#152234'));
    b.mesh.position.set(0, b.o.y, b.o.z);
    b.parent.add(b.mesh);
  };

  /** everything that moves */
  async function start(scene, rest = () => null) {
    for (const f of [cloths, crests, boards, ribbon, bourse, clock, waters, money, sparks, airship, movers, wonders]) {
      f(scene);
      await rest();
    }
    L.bet(null);
    L.fort(null);
    L.ribbon([]);
    if (W.dressing) await W.dressing.start(scene, W.camera, rest);
  }
  W.alive = start;
  W.live = (t, dt) => {
    night.value = W.hourNow.night;
    for (const f of W.moving) f(t, dt);
    for (const f of each) f(t, dt);
  };
})();
