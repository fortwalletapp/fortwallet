'use strict';
// A chest opens, close to the eye: the lock turns, the lid lifts, the light comes out, coins and stones jump and fall back, and the number of tokens rises. Used by Fort City (hunt.js) and by the
// page /app/claim (gifts.js). The coins that jump follow a fall that was really computed (tools/world/chest/pile.py), and every stone is lit from the inside (chest.js). Everything one hears is
// made here, note by note. Without 3D, the same words come over a picture. What is claimed, and the signature, belong to the page that calls: here nothing is signed and nothing is sent.
(function () {
  const O = (window.FWOpen = {});
  const PI = Math.PI;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const mix = (a, b, k) => a + (b - a) * k;
  const ease = (x) => 1 - (1 - clamp(x)) ** 3;
  const soft = (x) => {
    const k = clamp(x);
    return k * k * (3 - 2 * k);
  };
  const NAMES = { common: 'A chest of walnut', rare: 'A sapphire chest', epic: 'An amethyst chest', legend: 'A chest of solid gold' };
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const raw = (t, c, x) => {
    const e = el(t, c, x);
    e.translate = false;
    return e;
  };
  const n0 = (x) => Math.round(x).toLocaleString('en-US');
  const wait = (ms) =>
    new Promise((ok) => {
      setTimeout(ok, ms);
    });
  const got = new Map();
  const script = (u) => {
    if (!got.has(u))
      got.set(
        u,
        new Promise((ok, no) => {
          const s = document.createElement('script');
          s.src = u;
          s.onload = ok;
          s.onerror = () => {
            got.delete(u);
            no(new Error(u));
          };
          document.head.append(s);
        })
      );
    return got.get(u);
  };
  const file = async (u) => {
    const r = await fetch(u);
    if (!r.ok) throw new Error(u);
    const b = await r.arrayBuffer();
    const n = new DataView(b).getUint32(0, true);
    return { ...JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))), b, at0: 4 + n };
  };

  // ---------------- what one hears ----------------
  let A = null;
  let bus = null;
  const loud = (v) => {
    try {
      if (v === undefined) return localStorage.getItem('fw-chest-sound') !== '0';
      localStorage.setItem('fw-chest-sound', v ? '1' : '0');
    } catch {
      /* private mode */
    }
    return true;
  };
  const sound = () => {
    if (!loud()) return null;
    const K = window.AudioContext || window.webkitAudioContext;
    if (!K) return null;
    if (!A) {
      A = new K();
      const lim = A.createDynamicsCompressor();
      lim.connect(A.destination);
      bus = A.createGain();
      bus.gain.value = 1.3;
      bus.connect(lim);
      /* the room: what was heard comes back from its walls */ const room = A.createConvolver();
      const b = A.createBuffer(2, A.sampleRate * 2.2, A.sampleRate);
      for (let c = 0; c < 2; c += 1) {
        const d = b.getChannelData(c);
        for (let i = 0; i < d.length; i += 1) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3.2;
      }
      room.buffer = b;
      const wet = A.createGain();
      wet.gain.value = 0.32;
      bus.connect(room);
      room.connect(wet);
      wet.connect(lim);
    }
    A.resume();
    return A;
  };
  const tone = (f, at, long, v, type = 'sine', to = 0) => {
    const o = A.createOscillator();
    const g = A.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, at);
    if (to) o.frequency.exponentialRampToValueAtTime(to, at + long);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(v, at + Math.min(0.02, long / 5));
    g.gain.exponentialRampToValueAtTime(0.0001, at + long);
    o.connect(g);
    g.connect(bus);
    o.start(at);
    o.stop(at + long + 0.05);
  };
  const hiss = (at, long, v, f, q, type = 'bandpass', to = 0) => {
    const n = A.sampleRate * Math.min(3, long + 0.1);
    const b = A.createBuffer(1, n, A.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i += 1) d[i] = Math.random() * 2 - 1;
    const s = A.createBufferSource();
    s.buffer = b;
    const x = A.createBiquadFilter();
    x.type = type;
    x.frequency.setValueAtTime(f, at);
    if (to) x.frequency.exponentialRampToValueAtTime(to, at + long);
    x.Q.value = q;
    const g = A.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(v, at + Math.min(0.05, long / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, at + long);
    s.connect(x);
    x.connect(g);
    g.connect(bus);
    s.start(at);
    s.stop(at + long + 0.05);
  };
  /** a gold coin that falls on others: a few notes that do not agree, very short */ const clink = (
    at,
    v = 0.05,
    f = 3200 + Math.random() * 2400
  ) => {
    for (const [k, a] of [
      [1, 1],
      [1.52, 0.6],
      [2.27, 0.42],
      [2.94, 0.25],
    ])
      tone(f * k, at, 0.1 + (Math.random() * 0.22) / k, v * a, 'sine');
  };
  const HEAR = {
    lock: (t) => {
      hiss(t, 0.05, 0.5, 2400, 2.5);
      tone(420, t, 0.07, 0.16, 'square', 180);
      hiss(t + 0.17, 0.06, 0.6, 1500, 3);
      tone(196, t + 0.17, 0.16, 0.28, 'triangle', 92);
      clink(t + 0.19, 0.05, 2100);
    },
    lid: (t) => {
      for (let i = 0; i < 9; i += 1)
        hiss(t + i * 0.085 + Math.random() * 0.03, 0.09, 0.05 + 0.02 * Math.random(), 380 + i * 46 + Math.random() * 60, 9);
      tone(58, t, 1.5, 0.22, 'sine', 82);
      hiss(t + 0.15, 1.5, 0.09, 700, 0.8, 'bandpass', 5200);
    },
    light: (t) => {
      [261.63, 329.63, 392, 523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98].forEach((f, i) => {
        tone(f, t + i * 0.075, 2.6 - i * 0.12, 0.075, 'triangle');
        tone(f * 2.003, t + i * 0.075, 1.6, 0.018);
      });
      for (let i = 0; i < 26; i += 1) tone(2093 * 2 ** (Math.floor(Math.random() * 12) / 12), t + 0.2 + Math.random() * 1.9, 0.4, 0.01);
    },
    coins: (t) => {
      for (let i = 0; i < 46; i += 1) clink(t + 0.45 + Math.random() ** 0.7 * 1.7, 0.018 + Math.random() * 0.03);
    },
    tick: (t, k) => tone(880 * 2 ** (k * 1.5), t, 0.05, 0.03, 'triangle'),
    end: (t) => {
      [523.25, 783.99, 1046.5, 1567.98].forEach((f, i) => tone(f, t + i * 0.05, 1.8, 0.085, 'triangle'));
      clink(t + 0.1, 0.05);
    },
    taken: (t) => {
      for (let i = 0; i < 18; i += 1) clink(t + i * 0.045, 0.04, 2600 + i * 120);
      [659.25, 987.77, 1318.5].forEach((f, i) => tone(f, t + 0.3 + i * 0.09, 1.4, 0.08, 'triangle'));
    },
  };
  const hear = (k, ...a) => {
    if (A && A.state === 'running') HEAR[k](A.currentTime + 0.02, ...a);
  };

  // ---------------- the picture ----------------
  const FLAT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
  /** the light that spreads around what shines, the shafts that leave the chest, then the colours of the screen */
  function film(T, r, samples) {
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
    const down = Array.from({ length: 5 }, () => half(0));
    const up = Array.from({ length: 4 }, () => half(0));
    const ray = half(0);
    const cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const q = new T.Mesh(new T.PlaneGeometry(2, 2));
    q.frustumCulled = false;
    const sc = new T.Scene();
    sc.add(q);
    const px = new T.Vector2();
    const S = (uniforms, fragmentShader) =>
      new T.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms, vertexShader: FLAT, fragmentShader });
    const first = S(
      { t: { value: null }, p: { value: px } },
      'uniform sampler2D t; uniform vec2 p; varying vec2 vUv; vec3 s(vec2 o) { vec3 c = min(texture2D(t, vUv + o * p).rgb, vec3(40.)); return c / (1. + max(c.r, max(c.g, c.b))); } void main() { vec3 c = (s(vec2(-1., -1.)) + s(vec2(1., -1.)) + s(vec2(-1., 1.)) + s(vec2(1., 1.))) * .25; float l = max(c.r, max(c.g, c.b)); c = c / max(.05, 1. - l); l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(1.5, 5., l), 1.); }'
    );
    const less = S(
      { t: { value: null }, p: { value: px } },
      'uniform sampler2D t; uniform vec2 p; varying vec2 vUv; void main() { vec3 c = texture2D(t, vUv).rgb * 4.; for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? -1. : 1., (i == 0 || i == 2) ? -1. : 1.); c += texture2D(t, vUv + o * p).rgb; } gl_FragColor = vec4(c / 8., 1.); }'
    );
    const more = S(
      { t: { value: null }, u: { value: null }, p: { value: px }, k: { value: 1 } },
      'uniform sampler2D t; uniform sampler2D u; uniform vec2 p; uniform float k; varying vec2 vUv; void main() { vec3 c = vec3(0.); for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) { float w = (i == 0 ? 2. : 1.) * (j == 0 ? 2. : 1.); c += texture2D(u, vUv + vec2(float(i), float(j)) * p).rgb * w; } gl_FragColor = vec4(texture2D(t, vUv).rgb + c / 16. * k, 1.); }'
    );
    const shafts = S(
      { t: { value: null }, at: { value: new T.Vector2(0.5, 0.5) }, k: { value: 0 }, tint: { value: new T.Color(1, 0.8, 0.5) } },
      'uniform sampler2D t; uniform vec2 at; uniform float k; uniform vec3 tint; varying vec2 vUv; float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); } void main() { vec2 d = (at - vUv) / 34. * .86; vec2 u = vUv + d * h(gl_FragCoord.xy); vec3 c = vec3(0.); float w = 1.; for (int i = 0; i < 34; i++) { c += min(texture2D(t, u).rgb, vec3(6.)) * w; w *= .955; u += d; } c /= 14.; float l = dot(c, vec3(.3, .55, .15)); gl_FragColor = vec4(mix(c, tint * l * 1.5, .72) * k, 1.); }'
    );
    const last = S(
      {
        t: { value: main.texture },
        b: { value: null },
        y: { value: null },
        glow: { value: 0.75 },
        time: { value: 0 },
        dim: { value: 1 },
        exposure: { value: 1 },
      },
      `uniform sampler2D t; uniform sampler2D b; uniform sampler2D y; uniform float glow; uniform float time; uniform float dim; uniform float exposure; varying vec2 vUv; float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      vec3 aces(vec3 v) { v = mat3(.59719, .076, .0284, .35458, .90834, .13383, .04823, .01566, .83777) * v; vec3 a = v * (v + .0245786) - .000090537; vec3 c = v * (.983729 * v + .4329510) + .238081; return clamp(mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602) * (a / c), 0., 1.); }
      void main() { vec3 c = texture2D(t, vUv).rgb + texture2D(b, vUv).rgb * glow * .34 + texture2D(y, vUv).rgb; vec2 q = vUv - .5; c *= (1. - dot(q, q) * .72) * dim * exposure; c = aces(c / .6); c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1. / 2.4)) - .055, step(.0031308, c)); c += (h(vUv * 917. + fract(time)) - .5) / 190.; gl_FragColor = vec4(c, 1.); }`
    );
    const draw = (m, to) => {
      q.material = m;
      r.setRenderTarget(to);
      r.render(sc, cam);
    };
    let W = 0;
    let H = 0;
    return {
      main,
      last,
      shafts,
      size(w, h) {
        W = w;
        H = h;
        main.setSize(w, h);
        down.forEach((d, i) => d.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
        up.forEach((d, i) => d.setSize(down[i].width, down[i].height));
        ray.setSize(Math.max(2, w >> 2), Math.max(2, h >> 2));
      },
      run(rays) {
        px.set(0.5 / W, 0.5 / H);
        first.uniforms.t.value = main.texture;
        draw(first, down[0]);
        for (let i = 1; i < 5; i += 1) {
          px.set(0.5 / down[i - 1].width, 0.5 / down[i - 1].height);
          less.uniforms.t.value = down[i - 1].texture;
          draw(less, down[i]);
        }
        let u = down[4];
        for (let i = 3; i >= 0; i -= 1) {
          px.set(1 / u.width, 1 / u.height);
          more.uniforms.t.value = down[i].texture;
          more.uniforms.u.value = u.texture;
          draw(more, up[i]);
          u = up[i];
        }
        last.uniforms.b.value = up[0].texture;
        shafts.uniforms.t.value = down[2].texture;
        shafts.uniforms.k.value = rays;
        draw(shafts, ray);
        last.uniforms.y.value = ray.texture;
        draw(last, null);
      },
      drop() {
        for (const x of [main, ...down, ...up, ray]) x.dispose();
        for (const x of [first, less, more, shafts, last]) x.dispose();
        q.geometry.dispose();
      },
    };
  }
  const BACK = `varying vec2 vUv; uniform float uFire; uniform vec3 uCol; uniform vec2 uAt; uniform float uAspect; void main() { vec2 q = (vUv - uAt) * vec2(uAspect, 1.); float r = length(q); vec3 c = mix(vec3(.0042, .0052, .0070), vec3(.0009, .0011, .0016), smoothstep(.0, 1.1, r)); c += uCol * uFire * (.055 * exp(-r * r * 9.) + .020 * exp(-r * 2.6)); gl_FragColor = vec4(c, 1.); }`;
  /** four rays around a point: how a small stone answers a lamp */
  const star = (T) => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const i = g.createImageData(128, 128);
    for (let y = 0; y < 128; y += 1)
      for (let x = 0; x < 128; x += 1) {
        const a = Math.abs(x - 63.5) / 64;
        const b = Math.abs(y - 63.5) / 64;
        const r = Math.hypot(a, b);
        const v = clamp(
          (0.01 / (a * a * 26 + b * 0.55 + 0.012) + 0.01 / (b * b * 26 + a * 0.55 + 0.012)) * (1 - r) ** 1.6 + Math.exp(-r * r * 90) * 0.9
        );
        const k = (y * 128 + x) * 4;
        i.data[k] = i.data[k + 1] = i.data[k + 2] = 255;
        i.data[k + 3] = v * 255;
      }
    g.putImageData(i, 0, 0);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.NoColorSpace;
    return t;
  };

  /** everything that has been fetched and made once stays for the next time */
  let kept = null;
  async function stage(o) {
    const src = o.src || {};
    if (!window.FW3) await script(src.lib || '/js/world/lib.js');
    if (!window.FWChest) await script(src.chest || '/js/world/chest.js');
    const T = window.FW3;
    const C = window.FWChest;
    const phone = matchMedia('(pointer: coarse)').matches;
    const cores = navigator.hardwareConcurrency || 4;
    const fine = o.fine !== undefined ? o.fine : !(phone && cores < 4) && (navigator.deviceMemory || 8) >= 4;
    if (kept && kept.fine === fine && !kept.lost) return kept;
    const canvas = document.createElement('canvas');
    const r = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    if (!r.capabilities.isWebGL2) throw new Error('no 3D');
    /* can this phone draw into the pictures that the light needs? If not, the photographs take the place of the scene */ const gl =
      r.getContext();
    const holds = (samples) => {
      const x = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples });
      r.setRenderTarget(x);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      r.setRenderTarget(null);
      x.dispose();
      return ok;
    };
    const most = r.capabilities.maxSamples >= 4 && holds(4) ? 4 : 0;
    if (!most && !holds(0)) {
      r.dispose();
      throw new Error('no wide colours');
    }
    r.toneMapping = T.NoToneMapping;
    r.outputColorSpace = T.LinearSRGBColorSpace;
    r.autoClear = false;
    r.info.autoReset = false;
    const kit = await C.kit(r, fine);
    const [pile, jump] = await Promise.all([file('/chest/pile.bin?2'), file('/chest/jump.bin?2').catch(() => null)]);
    const s = (kept = { T, C, r, canvas, kit, fine, pile, jump, film: film(T, r, most), star: star(T), lost: false });
    canvas.addEventListener('webglcontextlost', () => {
      s.lost = true;
    });
    return s;
  }
  /** fetched before it is needed, so that the first touch answers at once */
  O.ready = async (o = {}) => {
    try {
      const s = await stage(o);
      if (o.look) await s.C.dress(s.kit, o.look);
      return true;
    } catch {
      return false;
    }
  };

  /** the heap that is in it, and what jumps out of it. -> { group, coins, gems } */
  function heap(s, look) {
    const { T, C, kit } = s;
    const P = s.pile;
    const F = new Float32Array(P.b, P.at0, P.at.t[1]);
    const m = new T.Matrix4();
    const at = new T.Vector3();
    const q = new T.Quaternion();
    const k = new T.Vector3();
    const g = new T.Group();
    const gold = C.money(kit);
    const glass = C.gem(kit, { bounces: s.fine ? 5 : 4 });
    const make = (geo, mat, from, n, tint) => {
      if (!n) return null;
      const x = new T.InstancedMesh(geo, mat, n);
      x.frustumCulled = false;
      for (let i = 0; i < n; i += 1) {
        const a = (from + i) * 8;
        at.set(F[a], F[a + 1], F[a + 2]);
        q.set(F[a + 3], F[a + 4], F[a + 5], F[a + 6]);
        k.setScalar(F[a + 7]);
        x.setMatrixAt(i, m.compose(at, q, k));
      }
      if (tint) x.geometry.setAttribute('aTint', new T.InstancedBufferAttribute(tint(n), 4));
      g.add(x);
      return x;
    };
    // one stone in nine has a colour: that of the chest more often than the others
    const HUES = {
      common: [
        [1, 0.55, 0.12],
        [0.95, 0.08, 0.12],
      ],
      rare: [
        [0.1, 0.3, 1],
        [0.1, 0.3, 1],
        [0.3, 0.85, 1],
      ],
      epic: [
        [0.62, 0.16, 1],
        [0.62, 0.16, 1],
        [1, 0.12, 0.5],
      ],
      legend: [
        [0.95, 0.06, 0.1],
        [0.08, 0.26, 1],
        [0.04, 0.72, 0.3],
        [0.62, 0.16, 1],
      ],
    }[look];
    const tint = (n) => {
      const a = new Float32Array(n * 4);
      for (let i = 0; i < n; i += 1) {
        const h = (i * 7919) % 9 === 0 ? HUES[(i * 31) % HUES.length] : null;
        a.set(h ? [...h, 1] : [1, 1, 1, 0], i * 4);
      }
      return a;
    };
    const coins = make(C.coin(s.fine ? 36 : 24), gold, 0, P.coins);
    const gems = make(kit.gem.clone(), glass, P.coins, P.stones, tint);
    const tops = [];
    for (let i = P.coins; i < P.coins + P.stones; i += 1)
      if (F[i * 8 + 1] > 0.33) tops.push([F[i * 8], F[i * 8 + 1] + F[i * 8 + 7] * 0.4, F[i * 8 + 2], F[i * 8 + 7]]);
    let fly = null;
    if (s.jump) {
      const J = s.jump;
      const D = new Int16Array(J.b, J.at0, J.at.t[1]);
      const mk = (geo, mat, n, tnt) => {
        const x = new T.InstancedMesh(geo, mat, n);
        x.frustumCulled = false;
        if (tnt) geo.setAttribute('aTint', new T.InstancedBufferAttribute(tnt(n), 4));
        x.visible = false;
        g.add(x);
        return x;
      };
      const low = (x) => {
        const y = new T.InstancedMesh(x.geometry, x.material, 1);
        y.count = x.count;
        y.instanceMatrix = x.instanceMatrix;
        y.frustumCulled = false;
        y.visible = false;
        return y;
      };
      const c = mk(C.coin(s.fine ? 36 : 24), gold, J.coins);
      const d = mk(kit.gem.clone(), glass, J.stones, tint);
      const N = J.coins + J.stones;
      const under = [low(c), low(d)];
      const q1 = new T.Quaternion();
      const a1 = new T.Vector3();
      const read = (f, i, p, r) => {
        const a = (f * N + i) * 7;
        p.set(D[a] / J.per, D[a + 1] / J.per, D[a + 2] / J.per);
        r.set(D[a + 3] / 32767, D[a + 4] / 32767, D[a + 5] / 32767, D[a + 6] / 32767);
      };
      fly = {
        under,
        end: (J.frames - 1) / J.fps,
        at(t) {
          const f = clamp(t * J.fps, 0, J.frames - 1.001);
          const i0 = Math.floor(f);
          const w = f - i0;
          c.visible = d.visible = under[0].visible = under[1].visible = t >= 0;
          for (let i = 0; i < N; i += 1) {
            read(i0, i, at, q);
            read(Math.min(J.frames - 1, i0 + 1), i, a1, q1);
            at.lerp(a1, w);
            q.slerp(q1, w).normalize();
            k.setScalar(J.sizes[i]);
            const x = i < J.coins ? c : d;
            x.setMatrixAt(i < J.coins ? i : i - J.coins, m.compose(at, q, k));
          }
          c.instanceMatrix.needsUpdate = d.instanceMatrix.needsUpdate = true;
        },
      };
    }
    return { g, gold, glass, coins, gems, tops, fly };
  }

  /** o: { look, amount, symbol, note, act(slot, api): what comes under the number, onClose, instant } -> { close, done } */
  O.show = (o) => {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || o.instant;
    const root = el('div', 'oc');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', NAMES[o.look]);
    root.dataset.look = o.look;
    const view = el('div', 'oc-view');
    const hint = el('p', 'oc-hint');
    hint.append(el('span', '', 'Touch the chest to open it'));
    const top = el('div', 'oc-top');
    const kind = el('p', 'oc-kind', NAMES[o.look]);
    const num = raw('p', 'oc-num');
    const big = raw('strong', '', '0');
    num.append(big, ' ', raw('span', '', `$${o.symbol}`));
    const note = el('p', 'oc-note');
    note.append(...(o.note || []));
    const slot = el('div', 'oc-act');
    const foot = el('div', 'oc-foot');
    foot.append(note, slot);
    top.append(kind, num);
    const mute = el('button', 'oc-x oc-mute');
    mute.type = 'button';
    const ear = () => {
      const on = loud();
      mute.setAttribute('aria-pressed', String(!on));
      mute.setAttribute('aria-label', on ? 'Turn the sound off' : 'Turn the sound on');
      mute.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z"/>${on ? '<path d="M15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>' : '<path d="M16 9.500l5 5M21 9.500l-5 5"/>'}</svg>`;
    };
    ear();
    mute.addEventListener('click', () => {
      loud(!loud());
      ear();
      if (loud()) sound();
      else if (A) A.suspend();
    });
    const x = el('button', 'oc-x');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.append(raw('span', '', '×'));
    const load = el('p', 'oc-load');
    load.append(el('span', '', 'The chest is coming…'));
    root.append(view, top, hint, foot, mute, x, load);
    document.body.append(root);
    document.documentElement.classList.add('has-oc');
    const back = document.activeElement;
    let alive = true;
    let S = null;
    let raf = 0;
    let opened = 0;
    let shown = false;
    let taken = 0;
    const gone = [];
    const on = (t, e, f, a) => {
      t.addEventListener(e, f, a);
      gone.push(() => t.removeEventListener(e, f, a));
    };
    const close = () => {
      if (!alive) return;
      alive = false;
      cancelAnimationFrame(raf);
      gone.forEach((f) => f());
      root.classList.add('is-out');
      document.documentElement.classList.remove('has-oc');
      setTimeout(() => {
        root.remove();
      }, 260);
      if (S) {
        S.free();
      }
      if (back && back.isConnected) back.focus({ preventScroll: true });
      if (o.onClose) o.onClose();
    };
    on(x, 'click', close);
    on(
      document,
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        } else if ((e.key === 'Enter' || e.key === ' ') && !opened && !e.target.closest('button, input, a')) {
          e.preventDefault();
          touch();
        }
      },
      true
    );
    requestAnimationFrame(() => root.classList.add('is-on'));
    setTimeout(() => x.focus({ preventScroll: true }), 50);
    /** the number, once the light is there */ async function count() {
      if (shown) return;
      shown = true;
      root.classList.add('is-open');
      const long = calm ? 1 : 1500;
      const t0 = performance.now();
      let beat = 0;
      await new Promise((ok) => {
        const f = () => {
          if (!alive) {
            ok();
            return;
          }
          const k = clamp((performance.now() - t0) / long);
          const v = o.amount * ease(k);
          big.textContent = n0(v);
          if (Math.floor(k * 22) > beat) {
            beat = Math.floor(k * 22);
            hear('tick', k);
          }
          if (k < 1) requestAnimationFrame(f);
          else ok();
        };
        f();
      });
      big.textContent = n0(o.amount);
      if (!alive) return;
      hear('end');
      root.classList.add('is-full');
      if (o.act) o.act(slot, api);
      const b = slot.querySelector('button, input, a');
      if (b) b.focus({ preventScroll: true });
    }
    let flat = null;
    /* its photograph, where nothing can be drawn in 3D */ function touch() {
      if (opened || !S) return;
      opened = performance.now();
      sound();
      root.classList.add('is-turning');
      if (flat)
        setTimeout(
          () => {
            flat.src = `/img/chest/${o.look}-open.webp`;
          },
          calm ? 0 : 700
        );
      if (navigator.vibrate)
        try {
          navigator.vibrate([12, 160, 22]);
        } catch {
          /* not allowed */
        }
      hear('lock');
      setTimeout(() => {
        if (alive) hear('lid');
      }, 420);
      setTimeout(() => {
        if (alive) {
          hear('light');
          hear('coins');
        }
      }, 900);
      setTimeout(
        () => {
          if (alive) count();
        },
        calm ? 60 : 1750
      );
    }
    const api = {
      close,
      root,
      slot,
      note,
      /** the tokens are in the wallet: what is in the chest leaves with them */ done() {
        taken = performance.now();
        root.classList.add('is-taken');
        hear('taken');
      },
      open: touch,
      sound: hear,
    };
    (async () => {
      try {
        const s = await stage(o);
        await s.C.dress(s.kit, o.look);
        if (!alive) return;
        S = scene(s, o, view, calm, () => ({
          opened,
          taken,
          foot: root.classList.contains('is-full') ? foot.offsetHeight / Math.max(1, root.offsetHeight) : 0,
        }));
        load.remove();
        root.classList.add('is-ready');
        on(view, 'click', touch);
        on(hint, 'click', touch);
        const tick = (t) => {
          if (!alive) return;
          raf = requestAnimationFrame(tick);
          S.draw(t);
        };
        raf = requestAnimationFrame(tick);
        if (o.instant) touch();
      } catch (e) {
        if (!alive) return;
        console.warn('the chest cannot be drawn', e);
        load.remove();
        root.classList.add('is-flat', 'is-ready');
        flat = el('img', 'oc-flat');
        flat.src = `/img/chest/${o.look}.webp`;
        flat.alt = '';
        view.append(flat);
        new Image().src = `/img/chest/${o.look}-open.webp`;
        S = { free() {}, draw() {} };
        on(view, 'click', touch);
        on(hint, 'click', touch);
        if (o.instant) touch();
      }
    })();
    return api;
  };

  function scene(s, o, view, calm, when) {
    const { T, C, r, kit, canvas } = s;
    const V = (x, y, z) => new T.Vector3(x, y, z);
    const sc = new T.Scene();
    const cam = new T.PerspectiveCamera(30, 1, 0.05, 30);
    const chest = C.make(kit, o.look);
    const D = C.DRESS[o.look];
    const world = new T.Group();
    world.add(chest.o);
    const H = heap(s, o.look);
    chest.o.add(H.g);
    sc.add(world);
    const col = new T.Color(D.glow);
    s.film.shafts.uniforms.tint.value.copy(col);
    // what the floor gives back: the same chest, upside down, under a black stone that is nearly a mirror
    const under = new T.Group();
    under.scale.y = -1;
    under.position.y = -0.036;
    const twin = C.make(kit, o.look);
    under.add(twin.o);
    if (H.fly) under.add(...H.fly.under);
    world.add(under);
    chest.mat.envMapIntensity = twin.mat.envMapIntensity = 0.72;
    const ground = new T.Mesh(
      new T.PlaneGeometry(14, 14),
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uFire: { value: 0 }, uCol: { value: col } },
        vertexShader:
          'varying vec3 vP; void main() { vP = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }',
        fragmentShader: `varying vec3 vP; uniform float uFire; uniform vec3 uCol; float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); } float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1., 0.)), f.x), mix(h(i + vec2(0., 1.)), h(i + vec2(1.)), f.x), f.y); }
      void main() { vec3 e = normalize(cameraPosition - vP); float fr = .05 + .95 * pow(1. - max(0., e.y), 5.); float r = length(vP.xz * vec2(1., 1.25)); float vein = pow(1. - abs(n(vP.xz * 3.1 + n(vP.xz * 7.) * 1.4) * 2. - 1.), 26.); vec3 c = vec3(.0030, .0036, .0046) + vec3(.022, .024, .028) * vein * smoothstep(2.4, .4, r); c += uCol * uFire * (.050 / (.16 + r * r)) * (.28 + .9 * vein); vec2 b = abs(vP.xz - vec2(0., 0.)) - vec2(.47, .25); float d = length(max(b, 0.)) + min(max(b.x, b.y), 0.); float shade = 1. - .86 * exp(-max(d, 0.) * 11.); c *= shade; float a = clamp(1. - (.05 + fr) * smoothstep(1.9, .3, r), 0., 1.) * smoothstep(4.2, 1.5, length(vP.xz)); gl_FragColor = vec4(c, a); }`,
      })
    );
    ground.rotation.x = -PI / 2;
    ground.position.y = -0.018;
    world.add(ground);
    const back = new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: { uFire: { value: 0 }, uCol: { value: col }, uAt: { value: new T.Vector2(0.5, 0.45) }, uAspect: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, .9999, 1.); }',
        fragmentShader: BACK,
      })
    );
    back.frustumCulled = false;
    back.renderOrder = -10;
    sc.add(back);
    // lamps: a warm one in front, a cool one behind, and what burns inside
    const key = new T.PointLight(0xffe2b8, 1.5, 0, 2);
    key.position.set(-1.3, 1.7, 1.7);
    const rim = new T.PointLight(0x9fc2ff, 2.4, 0, 2);
    rim.position.set(1.6, 1.25, -1.5);
    const fire = new T.PointLight(col, 0, 2.6, 2);
    fire.position.set(0, 0.62, 0.02);
    sc.add(key, rim, fire);
    // the glow above the heap, and gold dust that rises
    const veil = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide,
        uniforms: { k: { value: 0 }, time: { value: 0 }, uCol: { value: col } },
        vertexShader:
          'varying vec2 vUv; void main() { vUv = uv; vec4 p = modelMatrix * vec4(0., 0., 0., 1.); vec3 up = vec3(0., 1., 0.); vec3 e = normalize(vec3(cameraPosition.x - p.x, 0., cameraPosition.z - p.z)); vec3 s = normalize(cross(up, e)); vec3 w = p.xyz + s * position.x * 1.75 + up * (position.y + .5) * 1.25; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }',
        fragmentShader: `varying vec2 vUv; uniform float k; uniform float time; uniform vec3 uCol; float h(float p) { return fract(sin(p * 127.1) * 43758.5453); } float n(float p) { float i = floor(p); float f = fract(p); f = f * f * (3. - 2. * f); return mix(h(i), h(i + 1.), f); } void main() { float x = vUv.x - .5; float y = vUv.y; float wide = .24 + y * .27; float e = smoothstep(wide, wide * .15, abs(x)); float a = x / (.24 + y * .27); float beam = .35 + .65 * pow(n(a * 9. + time * .22) * .6 + n(a * 21. - time * .31) * .4, 2.2) * 2.; float f = e * beam * pow(1. - y, 2.1) * smoothstep(0., .05, y); gl_FragColor = vec4(uCol * f * k, 1.); }`,
      })
    );
    veil.position.set(0, 0.395, -0.02);
    veil.renderOrder = 5;
    veil.frustumCulled = false;
    world.add(veil);
    const N = calm ? 0 : s.fine ? 150 : 90;
    const dust = new T.InstancedMesh(
      new T.PlaneGeometry(1, 1),
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        uniforms: { t: { value: s.star }, k: { value: 0 }, time: { value: 0 }, uCol: { value: col } },
        vertexShader:
          'attribute vec4 aS; varying vec2 vUv; varying float vA; uniform float time; uniform float k; void main() { vUv = uv; float life = fract(aS.x + time * aS.y); float a = aS.z * 6.283 + life * 2.6; float r = .10 + .34 * aS.w + life * .30; vec3 p = vec3(cos(a) * r * 1.25, .36 + life * (.55 + .55 * aS.w), sin(a) * r * .8); vA = smoothstep(0., .12, life) * pow(1. - life, 1.4) * (.45 + .55 * sin(time * (3. + aS.w * 9.) + aS.z * 40.)) * k; vec4 m = modelViewMatrix * vec4(p, 1.); m.xy += position.xy * (.010 + .024 * aS.w * aS.w); gl_Position = projectionMatrix * m; }',
        fragmentShader:
          'uniform sampler2D t; uniform vec3 uCol; varying vec2 vUv; varying float vA; void main() { gl_FragColor = vec4(mix(uCol, vec3(1.), .35) * texture2D(t, vUv).a * vA * 2.4, 1.); }',
      }),
      Math.max(1, N)
    );
    {
      const a = new Float32Array(Math.max(1, N) * 4);
      const I = new T.Matrix4();
      for (let i = 0; i < Math.max(1, N); i += 1) {
        a.set([Math.random(), 0.1 + Math.random() * 0.16, Math.random(), Math.random()], i * 4);
        dust.setMatrixAt(i, I);
      }
      dust.geometry.setAttribute('aS', new T.InstancedBufferAttribute(a, 4));
    }
    dust.frustumCulled = false;
    dust.renderOrder = 6;
    dust.visible = N > 0;
    world.add(dust);
    // the stones answer the lamps one after the other
    const G = Math.min(H.tops.length, s.fine ? 46 : 30);
    const pick = H.tops
      .slice()
      .sort((a, b) => b[3] * (0.5 + ((a[0] * 997) % 1)) - a[3] * (0.5 + ((b[0] * 997) % 1)))
      .slice(0, G);
    const glint = new T.InstancedMesh(
      new T.PlaneGeometry(1, 1),
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: T.AdditiveBlending,
        uniforms: { t: { value: s.star }, k: { value: 0 }, time: { value: 0 } },
        vertexShader:
          'attribute vec4 aS; varying vec2 vUv; varying float vA; uniform float time; uniform float k; void main() { vUv = uv; vec4 w = modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.); vec3 e = normalize(cameraPosition - w.xyz); float s = sin(dot(e, normalize(aS.xyz)) * 130. + aS.w * 6.283 + time * (.9 + aS.w)); vA = pow(max(0., s), 18.) * k; vec4 m = viewMatrix * w; m.xyz += normalize(-m.xyz) * .03; m.xy += position.xy * (.05 + .10 * aS.w) * (.35 + .65 * vA); gl_Position = projectionMatrix * m; }',
        fragmentShader:
          'uniform sampler2D t; varying vec2 vUv; varying float vA; void main() { float a = texture2D(t, vUv).a; gl_FragColor = vec4(vec3(1., .97, .90) * a * vA * 5., 1.); }',
      }),
      Math.max(1, G)
    );
    {
      const a = new Float32Array(Math.max(1, G) * 4);
      const m = new T.Matrix4();
      pick.forEach((p, i) => {
        const l = Math.hypot(...[1, 2, 3].map((k) => Math.sin(i * 12.9 * k + k)));
        a.set([Math.sin(i * 12.9 + 1) / l, Math.sin(i * 25.8 + 2) / l, Math.sin(i * 38.7 + 3) / l, (i * 0.618) % 1], i * 4);
        m.makeTranslation(p[0], p[1], p[2]);
        glint.setMatrixAt(i, m);
      });
      glint.geometry.setAttribute('aS', new T.InstancedBufferAttribute(a, 4));
    }
    glint.frustumCulled = false;
    glint.renderOrder = 7;
    world.add(glint);

    // the eye
    view.append(canvas);
    let w = 0;
    let h = 0;
    let ratio = 1;
    let scale = Math.min(window.devicePixelRatio || 1, s.fine ? 2 : 1.6);
    const fit = () => {
      const b = view.getBoundingClientRect();
      w = Math.max(2, b.width);
      h = Math.max(2, b.height);
      ratio = w / h;
      r.setPixelRatio(1);
      const W = Math.round(w * scale);
      const Hh = Math.round(h * scale);
      r.setSize(W, Hh, false);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      s.film.size(W, Hh);
      cam.aspect = ratio;
      cam.updateProjectionMatrix();
      back.material.uniforms.uAspect.value = ratio;
    };
    fit();
    addEventListener('resize', fit);
    let px = 0;
    let py = 0;
    let sx = 0;
    let sy = 0;
    const move = (e) => {
      px = (e.clientX / innerWidth - 0.5) * 2;
      py = (e.clientY / innerHeight - 0.5) * 2;
    };
    addEventListener('pointermove', move, { passive: true });
    const eye = V(0, 0, 0);
    const look = V(0, 0, 0);
    const at = V(0, 0, 0);
    let t00 = 0;
    let lift = 0;
    let slow = 0;
    let frames = 0;
    let was = 0;
    const spring = (t) => (t <= 0 ? 0 : 1 - Math.exp(-3.4 * t) * (Math.cos(5.1 * t) + 0.55 * Math.sin(5.1 * t)));
    return {
      draw(now) {
        if (!t00) t00 = now;
        const t = (now - t00) / 1000;
        const st = when();
        const u = st.opened ? (performance.now() - st.opened) / 1000 + (calm ? 9 : 0) : -1;
        const gone = st.taken ? clamp((performance.now() - st.taken) / 900) : 0;
        if (was && u < 0) {
          const dt = now - was;
          frames += 1;
          if (dt > 34) slow += 1;
          if (frames === 45 && slow > 24 && scale > 1) {
            scale = Math.max(1, scale * 0.7);
            fit();
          }
        }
        was = now;
        // the lock turns, then the lid
        const lock = ease(u / 0.34);
        const open = u < 0.4 ? 0 : spring((u - 0.4) * 0.86) * 1.86;
        for (const c of [chest, twin]) {
          c.lock.rotation.x = lock * 0.55 - Math.min(0.25, open * 0.2);
          c.lid.rotation.x = -open;
          c.left.rotation.z = Math.sin(t * 1.3) * 0.004;
        }
        const burn =
          u < 0.42
            ? 0
            : soft((u - 0.42) / 0.7) *
              (1 + 1.25 * Math.exp(-Math.max(0, u - 1.0) * 1.7)) *
              (1 + 0.035 * Math.sin(t * 7.1) + 0.03 * Math.sin(t * 12.7)) *
              (1 - gone * 0.75);
        const F = burn * (open > 0.02 ? 1 : 0);
        for (const c of [chest, twin]) c.mat.userData.u.uFire.value = F * 0.4;
        H.gold.userData.u.uFire.value = F * 0.05;
        H.glass.uniforms.uFire.value = F * 0.3;
        H.glass.uniforms.uFireCol.value.copy(col);
        fire.intensity = F * 0.55;
        ground.material.uniforms.uFire.value = F;
        back.material.uniforms.uFire.value = F * 1.1;
        veil.material.uniforms.k.value = F * 0.34;
        veil.material.uniforms.time.value = t;
        dust.material.uniforms.k.value = clamp(F);
        dust.material.uniforms.time.value = t;
        glint.material.uniforms.k.value = u < 0.8 ? 0 : soft((u - 0.8) / 0.8) * (1 - gone);
        glint.material.uniforms.time.value = t;
        H.g.position.y = -gone * gone * 0.32;
        if (H.fly) {
          const a = u - 0.92;
          if (calm) H.fly.at(a > 0 ? 99 : -1);
          else H.fly.at(a > H.fly.end + 1 ? H.fly.end : a);
        }
        // the chest is seen whole at first, then one leans over it. A tall screen keeps it lower, with room for the number above
        sx += (px - sx) * 0.05;
        sy += (py - sy) * 0.05;
        const k = u < 0 ? 0 : soft((u - 0.25) / 1.9);
        const tall = clamp((1.15 - ratio) / 0.6);
        const f = mix(29, 33, tall);
        if (cam.fov !== f) {
          cam.fov = f;
          cam.updateProjectionMatrix();
        }
        const half = Math.tan((f * PI) / 360);
        const need = Math.max((0.6 / (half * ratio)) * mix(1, 1.02, k), mix(0.62, 0.8, k) / half);
        const far = need * (1 + 0.16 * Math.exp(-t * 1.6));
        const az = 0.42 * Math.cos(t * 0.16 + 0.4) * (1 - k * 0.55) + sx * 0.12;
        const elv = mix(0.27, 0.58, k) - sy * 0.05;
        look.set(0, mix(mix(0.24, 0.66, k), mix(0.36, 0.6, k), tall), mix(0.02, -0.04, k));
        eye.set(Math.sin(az) * Math.cos(elv) * far, Math.sin(elv) * far + look.y * 0.85, Math.cos(az) * Math.cos(elv) * far);
        if (u > 0.4 && u < 1.3 && !calm) {
          const q = Math.exp(-(u - 0.4) * 6) * 0.006;
          eye.x += Math.sin(u * 91) * q;
          eye.y += Math.sin(u * 77) * q;
        }
        /* what is written at the bottom does not hide it */ lift +=
          ((st.foot ? clamp(st.foot - 0.12, 0, 0.32) : 0) - lift) * (calm ? 1 : 0.07);
        {
          const y = lift * half * far * mix(0.55, 1.05, tall);
          eye.y -= y;
          look.y -= y;
        }
        cam.position.copy(eye);
        cam.lookAt(look);
        cam.updateMatrixWorld();
        at.set(0, 0.42, 0).project(cam);
        s.film.shafts.uniforms.at.value.set(at.x * 0.5 + 0.5, at.y * 0.5 + 0.5);
        back.material.uniforms.uAt.value.set(at.x * 0.5 + 0.5, at.y * 0.5 + 0.5);
        s.film.last.uniforms.time.value = t;
        s.film.last.uniforms.dim.value = soft(t / 0.9);
        s.film.last.uniforms.exposure.value = 0.96;
        r.setRenderTarget(s.film.main);
        r.clear();
        r.render(sc, cam);
        s.film.run(F * 0.46);
      },
      free() {
        removeEventListener('resize', fit);
        removeEventListener('pointermove', move);
        canvas.remove();
        for (const c of [chest, twin]) {
          c.mat.dispose();
          for (const x of [c.body, c.lid, c.left, c.right, c.lock]) x.geometry.dispose();
        }
        H.g.traverse((x) => {
          if (x.isInstancedMesh) {
            x.geometry.dispose();
            x.dispose();
          }
        });
        H.gold.dispose();
        H.glass.dispose();
        for (const x of [ground, back, veil, dust, glint]) {
          x.geometry.dispose();
          x.material.dispose();
        }
      },
    };
  }
  O.parts = { heap, files: async () => ({ pile: await file('/chest/pile.bin?2') }) };
  /* for tools/world/chest/shoot.py, which makes the pictures of the pages */ O.warm = () => sound();
  /** gives back the memory: the next chest is another day */ O.free = () => {
    if (!kept || document.querySelector('.oc')) return;
    const s = kept;
    kept = null;
    try {
      s.film.drop();
      s.star.dispose();
      for (const t of [s.kit.relief, s.kit.look, s.kit.lamps, s.kit.around, s.kit.face, ...Object.values(s.kit.cut)])
        if (t && t.dispose) t.dispose();
      s.r.dispose();
      s.r.forceContextLoss();
    } catch {
      /* it was lost already */
    }
  };
})();
