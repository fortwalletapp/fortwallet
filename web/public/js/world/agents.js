'use strict';
// Fort City, the islands of one's agents (lib/agents). One small island for each, between the town and the networks: a house in the middle, a sign with its first letter, and somebody at the door who says
// what it did. Only their owner sees them: this page asks for them with the account of whoever is logged in, and nothing about them goes to the others of the town. Their pocket, their limits and their
// orders are on the page of the agents, which opens in the panel as for any building: nothing is signed here.
// The token bots (lib/tradebots) live on the same ring of islands: ours, that everybody sees, then those of whoever looks. An observatory for each: they watch.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, V, block, turned, soft, drum, shape, cut, arched } = W;
  const PI = Math.PI;
  const B = window.FWBrands;
  if (!B) return;
  const LOOKS = ['#86A6E6', '#E3B04B', '#4FD18B', '#F2786A', '#C79BFF', '#5CC8D7', '#F29AC0', '#B7C36B'];
  const neon = (c, k) => new T.Color(c).multiplyScalar(k);
  /** where its lamps hang: across, up, in front, how strong */ const LAMPS = [
    [-3.1, 4.6, 3.5, 1],
    [1.9, 3.1, 13.2, 0.8],
  ];
  /** where they stand: angle and distance, as in the plan of the town (land.js). Away from the bridges of light, and out of the way of the boats (life.js) */
  const SPOTS = [
    [5, 206],
    [349, 207],
    [179, 206],
    [214, 206],
    [33, 207],
    [147, 207],
    [62, 207],
    [118, 206],
    [247, 207],
    [311, 214],
    [76, 206],
    [104, 206],
  ];
  const TOP = 2.08;
  const placeOf = (i) => {
    const [d, r] = SPOTS[i % SPOTS.length];
    const [x, z] = W.polar(d, r);
    return { x, z, face: Math.atan2(-x, -z) };
  };
  /* its door looks at the town */ const at = (p, x, y, z) => {
    const s = Math.sin(p.face);
    const c = Math.cos(p.face);
    return V(p.x + x * c + z * s, y, p.z - x * s + z * c);
  };
  /** what the server knows: the agents of whoever looks, and the token bots */ W.islesAsk = (ask) => {
    const d = (document.querySelector('#wd').dataset.isles || '').split(' ');
    return Promise.all([
      d.includes('agents') ? ask('/api/agents/island/all') : null,
      d.includes('bots') ? ask('/api/bots/island') : null,
    ]).then(([a, b]) => (a || b ? { a, b } : null));
  };
  const list = (r) => {
    const bots = r && r.b && r.b.on ? r.b.list : [];
    const mine = r && r.a && r.a.on ? (r.a.list.length ? r.a.list : [{ id: '', look: 0, empty: true, moves: [] }]) : [];
    return [...mine.slice(0, SPOTS.length - Math.min(bots.length, 4)), ...bots].slice(0, SPOTS.length);
  };
  /** before the town is built: the trees of these islands grow with the others (land.js, green.js) */
  W.isletsFor = (r) => {
    const out = [];
    const lit = (W.isleLamps = []);
    for (const [i, a] of list(r).entries()) {
      const p = placeOf(i);
      const q = (k, x, y, z, s, tint) => {
        const v = at(p, x, y, z);
        out.push([k, v.x, v.y, v.z, s, i * 1.7 + x, tint]);
      };
      q('palm', -5.3, TOP - 0.2, -2.4, 0.6, [1, 1.02, 0.9]);
      if (!a.empty) {
        q('palm', 5.6, TOP - 0.25, -1.7, 0.5, [1.05, 1, 0.86]);
        q('bush', -3.9, TOP - 0.08, 2.2, 0.72, [1, 1, 0.9]);
        q('bush', 4.5, TOP - 0.08, 1.2, 0.6, [0.94, 1.05, 0.9]);
      }
      q('bush', -1.4, TOP - 0.1, -4.9, 0.8, [1, 0.98, 0.85]);
      q('rock', -8.3, 0.4, 3.9, 1.1, [0.8, 0.78, 0.74]);
      q('rock', 8.1, 0.3, -4.2, 1.5, [0.74, 0.74, 0.72]);
      q('rock', -7, 0.5, -6, 1.2, [0.8, 0.79, 0.77]);
      /* its lamps: one by the path, one at the end of the pontoon */ for (const [x, y, z, k] of LAMPS) {
        const v = at(p, x, y, z);
        lit.push([v.x, v.y, v.z, k, null, TOP]);
      }
    }
    W.planted = out;
  };

  // ---------------- what they are made of ----------------
  /** the coast of an island is never a circle */
  const wild = (g, seed, k = 0.075) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i += 1) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const r = Math.hypot(x, z);
      if (r < 0.5) continue;
      const a = Math.atan2(z, x);
      const q =
        1 +
        k *
          (Math.sin(3 * a + seed) * 0.6 + Math.sin(5 * a + seed * 2.3) * 0.45 + Math.sin(11 * a + seed * 1.3) * 0.18) *
          clamp((r - 2) / 6);
      p.setX(i, x * q);
      p.setZ(i, z * q);
    }
    return g;
  };
  function land(M, seed) {
    M.put(
      'rock',
      wild(
        turned(
          [
            [7.6, -5],
            [9.9, -1.5],
            [9.55, 0],
            [8.8, 0.95],
            [8.1, 1.5],
          ],
          52,
          0,
          TAU,
          true
        ),
        seed
      )
    );
    M.put(
      'sand',
      wild(
        turned(
          [
            [11.4, -1.6],
            [10.7, -0.35],
            [9.7, 0.36],
            [8.6, 0.78],
          ],
          52,
          0,
          TAU,
          true
        ),
        seed
      )
    );
    M.put(
      'grass',
      wild(
        turned(
          [
            [8.35, 1.3],
            [7.9, 1.62],
            [7, 1.9],
            [5, 2.05],
            [0.01, TOP],
          ],
          52,
          0,
          TAU,
          true
        ),
        seed
      ),
      { tint: '#e8f2d0' }
    );
    for (let k = 0; k < 5; k += 1)
      M.put('lime', block(1.25 - (k % 2) * 0.16, 0.14, 0.78, 0.05), {
        x: (k % 2) * 0.14 - 0.07,
        y: TOP - 0.02 - k * 0.055 - (k > 3 ? 0.12 : 0),
        z: 3.3 + k * 0.98,
        ry: (k % 3) * 0.05 - 0.05,
      });
    for (let k = 0; k < 6; k += 1) M.put('wood', block(2.3, 0.13, 0.84, 0.03), { y: 0.95 - k * 0.03, z: 8.3 + k * 0.92 });
    for (const x of [-1.02, 1.02]) for (const z of [8.6, 10.6, 12.8]) M.put('wood', drum(0.1, 3.6, 8), { x, y: -2.2, z });
  }
  /** the house of an agent that thinks: round, with two lit windows and a roof of its colour */
  function house(M, c) {
    M.at(0, TOP - 0.06, -0.9, 0, () => {
      M.put('stone', drum(3.55, 0.34, 44));
      M.put(
        'white',
        turned(
          [
            [2.95, 0.34],
            [2.78, 3.9],
          ],
          40
        ),
        { dim: [0.34, 1.9, 0.7] }
      );
      M.put(
        'stone',
        turned(
          [
            [2.98, 0.34],
            [3.06, 1.05],
            [2.94, 1.12],
          ],
          40
        )
      );
      M.put(
        'stone',
        turned(
          [
            [2.8, 3.8],
            [3.2, 3.92],
            [3.2, 4.18],
            [2.9, 4.24],
          ],
          40
        ),
        { tint: '#fff2dc' }
      );
      M.put(
        'tile',
        turned(
          [
            [3.72, 4.12],
            [3.74, 4.24],
            [2.55, 5.22],
            [1.25, 6.42],
            [0.02, 7.5],
          ],
          40,
          0,
          TAU,
          true
        ),
        { tint: new T.Color(c).lerp(new T.Color('#ffffff'), 0.28) }
      );
      M.put(
        'gold',
        soft(
          [
            [0.01, 0],
            [0.24, 0.1],
            [0.1, 0.36],
            [0.2, 0.62],
            [0.01, 1.05],
          ],
          16
        ),
        { y: 7.38 }
      );
      M.put('glow', new T.TorusGeometry(3.24, 0.045, 5, 56).rotateX(PI / 2), { y: 4.05, tint: neon(c, 1.5) });
      M.put('stone', arched(1.86, 2.72, 0.62, 1.2, 2.3, 0.04), { y: 0.3, z: 2.98 });
      M.put('wood', cut(W.leaf(1.2, 2.3), 0.12), { y: 0.3, z: 3.06 });
      M.put('gold', new T.SphereGeometry(0.06, 10, 8), { x: 0.36, y: 1.36, z: 3.16 });
      for (const a of [-0.98, 0.98, PI])
        M.at(Math.sin(a) * 2.84, 2.5, Math.cos(a) * 2.84, a, () => {
          M.put('lit', new T.CircleGeometry(0.62, 28), { z: 0.05 });
          M.put('wood', new T.TorusGeometry(0.64, 0.09, 8, 32), { z: 0.06 });
          M.put('wood', block(0.06, 1.24, 0.06, 0), { z: 0.08 });
          M.put('wood', block(1.24, 0.06, 0.06, 0), { z: 0.08 });
        });
      M.at(1.9, 4.6, -1.3, 0, () => {
        M.put('stone', block(0.62, 2.1, 0.62, 0.05), { y: 0.5 });
        M.put('stone', block(0.78, 0.16, 0.78, 0.03), { y: 1.6 });
      });
    });
  }
  /** the house of our own: a small keep, for the one that carries out orders */
  function keep(M, c) {
    M.at(0, TOP - 0.06, -0.9, 0, () => {
      M.put('stone', block(6, 0.36, 5.3, 0.06), { y: 0.18 });
      M.put('stone', block(5.1, 4.5, 4.5, 0.08), { y: 2.55, dim: [0.3, 2.2, 0.72] });
      M.put('stone', block(5.7, 0.5, 5.1, 0.08), { y: 5 });
      for (const [x, z] of [
        [-2.35, 0],
        [2.35, 0],
      ])
        for (const k of [-1.75, 0, 1.75]) M.put('stone', block(0.9, 0.95, 0.95, 0.06), { x, y: 5.68, z: z + k });
      for (const z of [-2.06, 2.06]) M.put('stone', block(1, 0.95, 0.9, 0.06), { y: 5.68, z });
      M.put('gold', block(5.16, 0.12, 4.56, 0.02), { y: 4.68 });
      M.put('glow', block(5.12, 0.06, 4.52, 0), { y: 4.5, tint: neon(c, 1.5) });
      M.put('stone', arched(2.3, 3, 0.44, 1.5, 2.6, 0.04), { y: 0.3, z: 2.3 });
      M.put('wood', cut(W.leaf(1.48, 2.58), 0.12), { y: 0.32, z: 2.34 });
      M.put('gold', new T.TorusGeometry(0.16, 0.03, 6, 20), { x: 0.4, y: 1.5, z: 2.44 });
      for (const x of [-1.72, 1.72]) {
        M.put('lit', cut(W.leaf(0.66, 1.16), 0.06), { x, y: 2.55, z: 2.26 });
        M.put('stone', block(0.86, 0.14, 0.16, 0.02), { x, y: 2.48, z: 2.3 });
      }
      M.put('steel', drum(0.05, 3, 8), { x: -1.9, y: 5.4, z: -1.6 });
      M.put(
        'paint',
        cut(
          shape([
            [0, 0],
            [1.55, 0.42],
            [0, 0.95],
          ]),
          0.04
        ),
        { x: -1.86, y: 7.3, z: -1.6, tint: c }
      );
      M.put('gold', new T.SphereGeometry(0.1, 12, 8), { x: -1.9, y: 8.44, z: -1.6 });
    });
  }
  /** the house of a token bot: an observatory, its dome open on the market, and a board of candles on the grass */
  function watch(M, c) {
    M.at(0, TOP - 0.06, -0.9, 0, () => {
      M.put('stone', drum(3.3, 0.34, 44));
      M.put(
        'white',
        turned(
          [
            [2.66, 0.34],
            [2.3, 4.5],
          ],
          40
        ),
        { dim: [0.34, 2.1, 0.7] }
      );
      M.put(
        'stone',
        turned(
          [
            [2.7, 0.34],
            [2.78, 1],
            [2.64, 1.08],
          ],
          40
        )
      );
      M.put(
        'stone',
        turned(
          [
            [2.3, 4.4],
            [2.92, 4.6],
            [2.92, 4.9],
            [2.5, 4.98],
          ],
          40
        ),
        { tint: '#fff2dc' }
      );
      M.put('glow', new T.TorusGeometry(2.96, 0.045, 5, 56).rotateX(PI / 2), { y: 4.75, tint: neon(c, 1.5) });
      M.put(
        'tile',
        turned(
          [
            [2.52, 4.94],
            [2.5, 5.5],
            [2.2, 6.35],
            [1.5, 7.08],
            [0.7, 7.42],
            [0.02, 7.5],
          ],
          40,
          0.34,
          TAU - 0.68,
          true
        ),
        { tint: new T.Color(c).lerp(new T.Color('#ffffff'), 0.34) }
      );
      M.put('wood', drum(2.3, 0.1, 32), { y: 4.94 });
      M.at(0, 5.95, 0.2, 0, () => {
        M.put('steel', new T.CylinderGeometry(0.34, 0.42, 3.9, 20).rotateX(PI / 2 - 0.62), { z: 1.1, y: 0.62 });
        M.put('gold', new T.TorusGeometry(0.4, 0.07, 8, 28).rotateX(-0.62), { z: 2.72, y: 1.78 });
        M.put('lit', new T.CircleGeometry(0.33, 24).rotateX(-0.62), { z: 2.72, y: 1.79 });
        M.put('steel', block(0.3, 1.4, 0.3, 0.04), { y: -0.3, z: 0.3 });
      });
      M.put('stone', arched(1.7, 2.6, 0.62, 1.1, 2.2, 0.04), { y: 0.3, z: 2.66 });
      M.put('wood', cut(W.leaf(1.1, 2.2), 0.12), { y: 0.3, z: 2.74 });
      M.put('gold', new T.SphereGeometry(0.06, 10, 8), { x: 0.34, y: 1.3, z: 2.84 });
      for (const a of [-1.05, 1.05, PI])
        M.at(Math.sin(a) * 2.5, 2.9, Math.cos(a) * 2.5, a, () => {
          M.put('lit', new T.CircleGeometry(0.5, 28), { z: 0.05 });
          M.put('wood', new T.TorusGeometry(0.52, 0.08, 8, 32), { z: 0.06 });
          M.put('wood', block(0.05, 1, 0.05, 0), { z: 0.08 });
        });
    });
    // no number on it: five candles that rise and fall, as on any chart
    M.at(-5.35, TOP - 0.16, 0.5, 0.62, () => {
      for (const x of [-1.05, 1.05]) M.put('wood', drum(0.07, 2.3, 8), { x });
      M.put('steel', block(2.5, 1.5, 0.12, 0.04), { y: 1.85 });
      for (const [k, [y, h, up]] of [
        [1.45, 0.34, 1],
        [1.72, 0.44, 1],
        [1.62, 0.3, 0],
        [1.9, 0.52, 1],
        [2.24, 0.36, 1],
      ].entries()) {
        const t = neon(up ? '#4FD18B' : '#F0646B', 1.15);
        M.put('glow', block(0.24, h, 0.05, 0), { x: -0.86 + k * 0.43, y, z: 0.08, tint: t });
        M.put('glow', block(0.045, h + 0.34, 0.04, 0), { x: -0.86 + k * 0.43, y, z: 0.075, tint: t });
      }
    });
  }
  /** a lamp, a small boat of its colour, the post of its sign */
  function rest(M, c, empty) {
    M.at(-3.1, TOP - 0.12, 3.5, 0, () => {
      M.put(
        'steel',
        turned(
          [
            [0.16, 0],
            [0.07, 0.3],
            [0.055, 2.5],
          ],
          10
        )
      );
      M.put(
        'steel',
        soft(
          [
            [0.24, 0],
            [0.1, 0.14],
            [0.01, 0.2],
          ],
          12
        ),
        { y: 2.78 }
      );
    });
    M.at(3.1, TOP - 0.12, 3.5, 0, () => {
      M.put('wood', drum(0.09, empty ? 2.6 : 2.05, 10));
    });
    M.at(1.9, 0, 13.2, 0, () => {
      M.put(
        'steel',
        turned(
          [
            [0.1, 0.5],
            [0.05, 0.8],
            [0.045, 2.9],
          ],
          8
        )
      );
      M.put(
        'steel',
        soft(
          [
            [0.2, 0],
            [0.08, 0.12],
            [0.01, 0.17],
          ],
          12
        ),
        { y: 3.24 }
      );
    });
    const hull = (l, w, h) => {
      const s = new T.Shape();
      s.moveTo(-l / 2, -w / 2);
      s.quadraticCurveTo(l * 0.2, -w / 2, l / 2, 0);
      s.quadraticCurveTo(l * 0.2, w / 2, -l / 2, w / 2);
      return cut(s, h, 0.06, 8).rotateX(-PI / 2);
    };
    M.at(2.35, 0.16, 11.4, 1.42, () => {
      M.put('paint', hull(3.5, 1.35, 0.55), { tint: c });
      M.put('wood', hull(3.1, 1.02, 0.08), { y: 0.27 });
      for (const x of [-0.8, 0.3]) M.put('wood', block(0.24, 0.07, 1.05, 0.02), { x, y: 0.4 });
    });
  }
  /** the marks of the three sorts of token bots, as on their page */ const SIGNS = {
    careful: ['M4 20V9l8-5 8 5v11', 'M4 20h16M9 20v-6h6v6'],
    balanced: ['M12 4v16M6 20h12M5 8h14M5 8l-2.500 6a3 3 0 0 0 5 0zM19 8l-2.500 6a3 3 0 0 0 5 0z'],
    bold: ['M13 3L5 13.500h6L10 21l9-11.500h-6.500z'],
  };
  /** the face of its sign: its own mark, as on the pages (img/ai): it belongs to its maker, and says who lives there. A token bot has the drawing of its sort, an island without anybody a plus */
  function sign(a) {
    const n = 256;
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    const bot = a.kind === 'bot';
    const b = bot || a.empty ? null : B.byKey(a.brand) || B.byKey('other');
    const gold = b && b.key === 'fort';
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    const face = (mark) => {
      g.fillStyle = a.empty ? '#1C2530' : bot ? LOOKS[a.look % 8] : gold ? '#E3B04B' : '#10151C';
      g.fillRect(0, 0, n, n);
      g.fillStyle = `rgba(255,255,255,${bot || gold ? 0.16 : 0.055})`;
      g.fillRect(0, 0, n, n * 0.46);
      mark();
      g.lineWidth = 12;
      g.strokeStyle = bot || gold || a.empty ? 'rgba(0,0,0,.28)' : LOOKS[a.look % 8];
      g.beginPath();
      g.arc(n / 2, n / 2, n / 2 - 8, 0, TAU);
      g.stroke();
      t.needsUpdate = true;
    };
    if (a.empty)
      face(() => {
        g.fillStyle = '#E8EAED';
        g.font = '800 170px Manrope, Inter, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('+', n / 2, n / 2 + 8);
      });
    else if (bot)
      face(() => {
        g.save();
        g.translate(n * 0.2, n * 0.2);
        g.scale((n * 0.6) / 24, (n * 0.6) / 24);
        g.lineWidth = 2;
        g.lineCap = g.lineJoin = 'round';
        g.strokeStyle = '#0B0D10';
        for (const d of SIGNS[a.sort] || SIGNS.bold) g.stroke(new Path2D(d));
        g.restore();
      });
    else {
      face(() => {});
      const i = new Image();
      i.onload = () => {
        const k = n * (gold ? 0.66 : 0.54);
        face(() => g.drawImage(i, (n - k) / 2, (n - k) / 2, k, k));
      };
      i.src = `/img/ai/${b.key}.svg`;
    }
    return t;
  }

  // ---------------- in the town ----------------
  W.agentsOf = (ctx) => {
    const { root, $, el, raw, ask, S, open, card, wide, map, shut, usd, close } = ctx;
    const F = W.folk;
    const box = $('#wd-pins');
    const isles = new Map();
    let all = [];
    let first = true;
    let asked = 0;
    W.life.agents = [];
    const go = (o, then = true) => {
      if (map() && map().on) map().close();
      S.stir();
      if (S.mode === 'ride') ctx.ride(false);
      S.fly({ at: V(o.p.x, TOP + 2.4, o.p.z), az: o.p.face + 0.3, el: 0.16, r: wide() ? 25 : 31 }, 1.9);
      if (then) tell(o);
    };
    const state = (a) =>
      a.empty
        ? ''
        : a.kind === 'bot'
          ? a.off
            ? 'Stopped'
            : a.real
              ? 'Real money'
              : 'Pretend money'
          : a.stopped
            ? 'Stopped'
            : !a.linked
              ? 'Not connected yet'
              : a.waiting
                ? 'It asks you'
                : 'Ready to pay';
    /** its card, as for a building: what it has, what it waits for, its page */
    function tell(o) {
      const a = o.a;
      if (a.empty) {
        open('/app/agents?new', 'Agents');
        return;
      }
      o.loud = S.now ? S.now() : 0;
      talkTo = o;
      if (a.kind === 'bot') {
        const p = a.pct;
        card({
          title: a.name,
          said: !!a.ours,
          tone: LOOKS[a.look % 8],
          sub: [el('span', '', a.own ? 'Your token bot' : 'Our token bot'), ' · ', el('span', '', state(a))],
          lines: [
            ...(Number.isFinite(p) ? [['Since it began', `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}%`]] : []),
            ...(a.own && !shut() && a.real ? [['In its pocket', usd(a.usd)]] : []),
            ['Tokens held now', String(a.open)],
          ],
          acts: [['Its page', a.own ? `/app/bots?b=${a.id}` : '/bots', true]],
          shut: () => {
            if (talkTo === o) talkTo = null;
          },
        });
        greet(o);
        return;
      }
      const br = B.byKey(a.brand) || B.byKey('other');
      const voice = 'speechSynthesis' in window && o.words.length;
      card({
        title: a.name,
        tone: LOOKS[a.look % 8],
        sub: [raw('span', '', br.name), ' · ', el('span', '', state(a))],
        lines: shut() || a.usd === null ? [] : [['In its pocket', usd(a.usd)]],
        acts: [[a.waiting ? 'Answer it' : 'Its page', `/app/agents?a=${a.id}`, true], ...(voice ? [['Listen', () => speak(o)]] : [])],
        shut: () => {
          if (talkTo === o) talkTo = null;
        },
      });
      greet(o);
    }
    let talkTo = null;
    /** reads aloud what is written above it, in the language of the page, with the voice of this device */ const speak = (o) => {
      try {
        const u = new SpeechSynthesisUtterance(o.say.textContent.replace(/\s+/g, ' ').trim());
        u.lang = document.documentElement.lang || 'en';
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
      } catch {
        /* no voice here */
      }
    };
    const greet = (o) => {
      if (!o.who) return;
      F.play(o.who, 'wave', 0.3);
      o.then = 2.4;
    };
    function build(a, i) {
      const p = placeOf(i);
      const c = LOOKS[a.look % 8];
      const g = new T.Group();
      const M = new W.Mason();
      M.base = 0;
      M.at(p.x, 0, p.z, p.face, () => {
        land(M, i * 2.1 + 1);
        if (!a.empty) (a.kind === 'house' ? keep : a.kind === 'bot' ? watch : house)(M, c);
        rest(M, c, a.empty);
      });
      M.done(g, {}, { still: true });
      const map_ = sign(a);
      const paper = W.paper({ map: map_, roughness: 0.5, emissiveIntensity: 0.1, rise: 5 });
      const q = at(p, 3.1, TOP + (a.empty ? 3.2 : 2.65), 3.5);
      for (const k of [0, 1]) {
        const m = new T.Mesh(new T.CircleGeometry(0.86, 44), paper);
        m.position.copy(q);
        m.rotation.y = p.face + k * PI;
        m.translateZ(0.05);
        g.add(m);
      }
      const ring = new W.Mason();
      ring.at(q.x, q.y, q.z, p.face, () => {
        ring.put('gold', new T.TorusGeometry(0.87, 0.07, 10, 48));
        ring.put('steel', new T.CylinderGeometry(0.85, 0.85, 0.08, 40).rotateX(PI / 2));
      });
      ring.done(g);
      W.root.add(g);
      W.stale = true;
      const b = el('button', 'wd-ag');
      b.type = 'button';
      b.hidden = true;
      b.style.setProperty('--n', c);
      const s = el('span', 'wd-ag-say');
      s.hidden = true;
      const n = a.empty ? el('b', '', 'Your first agent') : (a.ours ? el : raw)('b', '', a.name);
      const dot = el('i');
      b.append(s, n, dot);
      b.addEventListener('click', () => go(o));
      box.append(b);
      const o = {
        a,
        i,
        p,
        g,
        paper,
        map: map_,
        b,
        say: s,
        dot,
        name: n,
        words: [],
        at: V(p.x, TOP + (a.empty ? 4.6 : a.kind === 'house' ? 9.2 : a.kind === 'bot' ? 9.6 : 9.1), p.z),
        mid: V(p.x, TOP + 2.5, p.z),
        loud: -99,
        k: -1,
        then: 0,
        key: '',
      };
      return o;
    }
    const drop = (o) => {
      W.root.remove(o.g);
      o.g.traverse((x) => {
        if (x.isMesh) x.geometry.dispose();
      });
      o.map.dispose();
      o.b.remove();
      if (o.who) F.part(o.who);
      W.stale = true;
    };
    /** the list of the places, in words: one's agents come after the buildings */
    function words() {
      const d = $('#wd-list');
      let u = d.querySelector('.wd-mine');
      if (!u) {
        u = el('section', 'wd-mine');
        d.append(u);
      }
      const every = [...isles.values()];
      u.hidden = !every.length;
      const part = (l) => {
        const ul = el('ul', 'wd-places');
        ul.append(
          ...l.map((o) => {
            const li = el('li');
            const b = el('button');
            b.type = 'button';
            const bot = o.a.kind === 'bot';
            const m = raw('span', 'ag-tile', o.a.empty ? '+' : '');
            const NS = 'http://www.w3.org/2000/svg';
            if (bot) {
              const d = document.createElementNS(NS, 'svg');
              for (const [k, v] of Object.entries({
                viewBox: '0 0 24 24',
                width: 20,
                height: 20,
                fill: 'none',
                stroke: '#0B0D10',
                'stroke-width': 2,
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
              }))
                d.setAttribute(k, v);
              for (const k of SIGNS[o.a.sort] || SIGNS.bold) {
                const q = document.createElementNS(NS, 'path');
                q.setAttribute('d', k);
                d.append(q);
              }
              m.append(d);
              m.style.setProperty('--t', LOOKS[o.a.look % 8]);
            } else if (!o.a.empty) {
              const d = el('img');
              d.src = `/img/ai/${(B.byKey(o.a.brand) || B.byKey('other')).key}.svg`;
              d.alt = '';
              d.width = d.height = 26;
              m.dataset.k = o.a.brand;
              m.append(d);
            }
            const t = el('span');
            t.append(
              o.a.empty ? el('strong', '', 'Your first agent') : (o.a.ours ? el : raw)('strong', '', o.a.name),
              el('small', '', o.a.empty ? 'A program that pays for you, from a pocket of its own' : state(o.a))
            );
            b.append(m, t);
            b.addEventListener('click', () => {
              d.close();
              close();
              go(o);
            });
            li.append(b);
            return li;
          })
        );
        return ul;
      };
      const bots = every.filter((o) => o.a.kind === 'bot');
      const mine = every.filter((o) => o.a.kind !== 'bot');
      u.replaceChildren(
        ...(mine.length ? [el('h3', '', 'Your agents'), part(mine)] : []),
        ...(bots.length ? [el('h3', '', 'Token bots'), part(bots)] : [])
      );
    }
    /** what the server says now. Something new since the last time: it waves, and says it */
    function see(r) {
      const l = list(r);
      const key = l.map((a) => `${a.id}|${a.look}|${a.name}|${a.kind}|${a.sort || ''}`).join();
      if (key !== all.key) {
        for (const o of isles.values()) drop(o);
        isles.clear();
        l.forEach((a, i) => isles.set(a.id, build(a, i)));
        all = [...isles.values()];
        all.key = key;
        W.life.agents = all;
      }
      for (const a of l) {
        const o = isles.get(a.id);
        const was = o.key;
        o.a = a;
        o.key = a.moves.length ? `${a.moves[0].id}|${a.moves[0].state}|${a.waiting}` : '';
        o.words = a.empty ? [] : a.moves.slice(0, 5);
        o.b.classList.toggle('is-waiting', !!a.waiting);
        o.b.classList.toggle('is-off', !!a.stopped);
        if (o.k >= o.words.length) o.k = -1;
        if (!first && was !== o.key && o.words.length) {
          o.k = -1;
          o.news = true;
          greet(o);
          if (W.sound) W.sound('coin');
        }
      }
      first = false;
      words();
    }
    const again = async (ms = 0) => {
      asked = Date.now();
      if (ms)
        await new Promise((ok) => {
          setTimeout(ok, ms);
        });
      const r = await W.islesAsk(ask);
      if (r) see(r);
    };
    /** somebody comes out as soon as the people of the town are there */
    function person(o) {
      const ids = ['m12', 'f01', 'm07', 'f08', 'm04', 'f14', 'm17', 'f11'];
      const who = F.person(ids[(o.i * 3 + o.a.look) % 8], 'idle', { quiet: false });
      if (!who) {
        o.who = null;
        o.none = true;
        return;
      }
      const v = at(o.p, 1.35, TOP - 0.06, 3.05);
      F.place(who, v.x, v.y, v.z, o.p.face + 0.12);
      who.dirty = true;
      o.who = who;
    }
    /** each picture: the names and what is said, where they are on the screen */
    function frame(t, dt) {
      S.now = () => t;
      const M = map();
      const on = M && M.on;
      const night = W.hourNow ? W.hourNow.night : 0;
      const far = S.mode === 'ride' ? 190 : wide() ? 620 : 420;
      let near = null;
      for (const o of all) {
        const w = S.where(o.at);
        o.w = w;
        if (w && w[2] < (near ? near.w[2] : 120)) near = o;
      }
      for (const o of all) {
        if (!o.who && !o.none && !o.a.empty && F && F.ready) person(o);
        o.paper.emissiveIntensity = 0.1 + night * 0.6;
        if (o.who) {
          o.who.shown = !on;
          if (o.then > 0) {
            o.then -= dt;
            if (o.then <= 0) F.play(o.who, talkTo === o || o.news ? 'talk' : 'idle');
          } else if (talkTo !== o && !o.news && o.who.clip && o.who.clip.name === 'talk') F.play(o.who, 'idle');
        }
        if (W.frame % 2) continue;
        const w = o.w;
        const off = !w || w[0] < -60 || w[0] > innerWidth + 60 || w[1] < 50 || w[1] > innerHeight - 76 || w[2] > far;
        if (o.b.hidden !== off) o.b.hidden = off;
        if (off) continue;
        const to = `translate(${w[0].toFixed(1)}px,${w[1].toFixed(1)}px) translate(-50%,-100%)`;
        if (o.to !== to) {
          o.to = to;
          o.b.style.transform = to;
        }
        if (o.news === true) {
          o.news = t;
        }
        if (o.news && t - o.news > 14) o.news = 0;
        const loud = !on && o.words.length > 0 && !(shut() && talkTo !== o) && (talkTo === o || !!o.news || (o === near && !talkTo));
        if (loud) {
          const k = o.news ? 0 : Math.floor(t / 6.5) % o.words.length;
          if (k !== o.k) {
            o.k = k;
            o.say.replaceChildren(window.FWAgentSay(o.words[k]));
          }
        }
        if (o.say.hidden === loud) o.say.hidden = !loud;
        if (!loud) o.k = -1;
      }
    }
    setInterval(() => {
      if (!document.hidden && Date.now() - asked > 24_000) again();
    }, 8000);
    return { see, again, frame, press: (o) => go(o), all: () => all };
  };
})();
