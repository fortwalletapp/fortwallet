'use strict';
// The 3D world, part 3: the buildings. Each section of the wallet has its own, and one recognises it from far away: the exchange is a tower with a live chart, the vault a round door
// in the rock, Fort Bet an arena, the token locker a clock tower closed like a padlock. In front of a building = +z in its own space.
(function () {
  const W = window.FWWorld;
  const { T, TAU, lerp, random, V, block, turned, soft, drum, shape, cut, gable, keep, arched, leaf, neon } = W;
  const PI = Math.PI;
  const HUE = {
    trade: '#5BE584',
    launch: '#FF9B71',
    sale: '#F29BE0',
    bet: '#C7A6FF',
    opps: '#F5C869',
    vault: '#8FB8FF',
    pocket: '#62DDB0',
    pact: '#E7C889',
    post: '#7CD3F0',
    lock: '#FFA765',
    track: '#57E3C0',
    clean: '#BFE86B',
    people: '#F0A3B8',
    earn: '#B9A2FF',
    apps: '#C9D6E6',
    harbour: '#9CC7FF',
    swap: '#9BE7D8',
    fort: '#E8EAED',
    info: '#CBD8E8',
    news: '#FFD98A',
    bank: '#FFD98A',
    perps: '#97FCE4',
  };
  W.HUE = HUE;
  W.moving = [];
  W.sites = new Map();
  W.screens = {};
  const site = (key, top, dist, up = 0.36, side = 0) => {
    const p = W.placeOf(key);
    W.sites.set(key, { key, x: p.x, y: p.h, z: p.z, r: p.pad, top, dist, up, side, face: p.face });
  };
  const turnWith = (f) => W.moving.push(f);

  // ---------------- pieces ----------------
  const merlons = (M, mat, len, y, z, o = {}) => {
    const { w = 1.15, gap = 0.85, h = 1.25, d = 0.75, tint } = o;
    const n = Math.max(1, Math.floor((len + gap) / (w + gap)));
    const all = n * w + (n - 1) * gap;
    for (let i = 0; i < n; i += 1) {
      const x = -all / 2 + w / 2 + i * (w + gap);
      M.put(mat, block(w, h, d, 0.07), { x, y: y + h / 2, z, tint });
      M.put(mat, block(w + 0.14, 0.14, d + 0.14, 0.04), { x, y: y + h + 0.05, z, tint: tint || '#fff4e0' });
    }
  };
  const pane = (M, x, y, z, w, h, ry = 0, lit = true, frame = 'stone') =>
    M.at(x, y, z, ry, () => {
      M.put(frame, cut(leaf(w + 0.34, h + 0.2), 0.22, 0.03), { z: 0.02 });
      M.put('lit', cut(leaf(w, h), 0.1), { z: 0.11, tint: lit ? '#ffffff' : '#39424d' });
      M.put('steel', block(0.07, h, 0.06, 0), { y: h / 2, z: 0.17 });
      M.put('steel', block(w, 0.07, 0.06, 0), { y: h * 0.52, z: 0.17 });
      M.put(frame, block(w + 0.6, 0.16, 0.42, 0.04), { y: -0.05, z: 0.1 });
    });
  const slit = (M, x, y, z, ry = 0) =>
    M.at(x, y, z, ry, () => {
      M.put('stone', block(0.72, 2, 0.12, 0.04), { z: 0 });
      M.put('paint', block(0.2, 1.6, 0.14, 0), { z: 0.02, tint: '#0b0d10' });
    });
  const steps = (M, w, n, h, d, mat = 'stone', z = 0) => {
    for (let i = 0; i < n; i += 1)
      M.put(mat, block(w + (n - i) * 0.24, h, d * (n - i), 0.03), { y: h * (i + 0.5), z: z + (d * (n - i)) / 2 });
  };
  const pole = (M, x, y, z, h, color, big = 1) => {
    M.put('metal', drum(0.07 * big, h, 6, 0.045 * big), { x, y, z });
    M.put(
      'gold',
      soft(
        [
          [0, 0],
          [0.15 * big, 0.12 * big],
          [0.13 * big, 0.26 * big],
          [0, 0.36 * big],
        ],
        8
      ),
      { x, y: y + h, z }
    );
    const v = V(x, y + h - 0.95 * big, z).applyMatrix4(M.m);
    W.flags.push([v.x, v.y, v.z, big, color]);
  };
  const strip = (M, w, h, d, hex, o, k = 1) => M.put('glow', block(w, h, d, 0), { ...o, tint: neon(hex, k) });
  const hoop = (M, r, y, t, hex, k = 1, seg = 48) =>
    M.put('glow', new T.TorusGeometry(r, t, 5, seg).rotateX(PI / 2), { y, tint: neon(hex, k) });
  const prism = (pts, h, bevel = 0) => {
    const g = cut(shape(pts), h, bevel);
    g.rotateX(-PI / 2);
    g.translate(0, h / 2, 0);
    return g;
  };
  const oct = (w, d, c) => [
    [-w / 2 + c, -d / 2],
    [w / 2 - c, -d / 2],
    [w / 2, -d / 2 + c],
    [w / 2, d / 2 - c],
    [w / 2 - c, d / 2],
    [-w / 2 + c, d / 2],
    [-w / 2, d / 2 - c],
    [-w / 2, -d / 2 + c],
  ];
  const roof = (M, w, d, h, mat, wall, y, over = 0.55) => {
    const a = Math.atan2(h, w / 2);
    const L = Math.hypot(w / 2 + over, h * (1 + over / (w / 2)));
    for (const s of [-1, 1])
      M.put(mat, block(L, 0.2, d + over * 2, 0.04), { x: (s * (w / 2 + over)) / 2, y: y + h / 2 - (h * over) / w + 0.12, rz: -s * a });
    M.put(wall, gable(w - 0.1, h, d), { y });
    M.put('dark', block(0.36, 0.24, d + over * 2 + 0.1, 0.06), { y: y + h + 0.18 });
  };
  const column = (M, h, r, mat = 'marble', o = {}) => {
    M.put(mat, block(r * 2.9, r * 0.6, r * 2.9, 0.05), { ...o, y: (o.y || 0) + r * 0.3 });
    M.put(
      mat,
      turned(
        [
          [r * 1.25, r * 0.6],
          [r * 1.25, r * 0.85],
          [r, r * 1.05],
          [r, r * 1.05],
          [r * 0.86, h - r * 1.5],
          [r * 0.86, h - r * 1.5],
          [r * 1.25, h - r * 0.7],
          [r * 1.25, h - r * 0.5],
        ],
        14
      ),
      o
    );
    M.put(mat, block(r * 2.7, r * 0.55, r * 2.7, 0.05), { ...o, y: (o.y || 0) + h - r * 0.27 });
  };
  /** the mark of a section, cut in stone and light: the keep of the logo */
  const crest = (M, x, y, z, s, hex, ry = 0) =>
    M.at(x, y, z, ry, () => {
      M.put('steel', cut(keep(s * 1.04), s * 0.14, s * 0.025));
      W.crests.push([M.m.clone(), s, W.building]);
    });
  W.pieces = { merlons, pane, roof, crest };

  // ---------------- the fort: the wallet ----------------
  function fort(M) {
    const A = 24;
    const L = 2 * A * Math.tan(PI / 8);
    const low = { dim: [0, 3.4, 0.55] };
    M.ring(8, A, (i) => {
      if (i === 0) return;
      M.put('stone', block(L, 7, 2.5, 0.05), { y: 3.5, ...low });
      M.put('dark', block(L, 1.2, 3.1, 0.1), { y: 0.6, dim: [0, 1.2, 0.6] });
      M.put('stone', block(L, 0.32, 2.95, 0.06), { y: 5.95, tint: '#f6e7cb' });
      for (let x = -L / 2 + 0.7; x < L / 2; x += 1.12) {
        M.put('stone', block(0.42, 0.62, 0.62, 0.06), { x, y: 6.62, z: 1.42 });
      }
      M.put('stone', block(L, 0.44, 3.4, 0.05), { y: 7.14, z: 0.22 });
      merlons(M, 'stone', L - 5.6, 7.36, 1.55);
      M.put('stone', block(L, 0.6, 0.34, 0.05), { y: 7.66, z: -1.2 });
      for (const x of [-4.6, 0, 4.6]) slit(M, x, 3.7, 1.28);
      for (const x of [-2.4, 2.4]) {
        M.put('stone', block(0.95, 5, 0.9, 0.1), { x, y: 2.5, z: 1.5, ...low });
        M.put('stone', block(0.95, 0.9, 0.9, 0.1), { x, y: 5.1, z: 1.36, rx: 0.42 });
      }
    });
    const wallTower = (r, h, cone, i) => {
      M.put(
        'stone',
        turned(
          [
            [r + 0.85, 0],
            [r + 0.2, 1.8],
            [r, 2],
            [r, h - 1.5],
            [r, h - 1.5],
            [r + 0.75, h - 0.5],
            [r + 0.75, h - 0.5],
            [r + 0.75, h + 0.75],
            [r + 0.75, h + 0.75],
            [r + 0.2, h + 0.75],
            [r + 0.2, h + 0.75],
            [r + 0.2, h],
            [r + 0.2, h],
            [0.01, h],
          ],
          28
        ),
        { dim: [0, 3.4, 0.55] }
      );
      M.put(
        'stone',
        turned(
          [
            [r + 0.14, h * 0.55],
            [r + 0.2, h * 0.55 + 0.06],
            [r + 0.2, h * 0.55 + 0.26],
            [r + 0.02, h * 0.55 + 0.34],
          ],
          28
        ),
        { tint: '#f6e7cb' }
      );
      M.ring(18, r + 0.42, () => M.put('stone', block(0.4, 0.75, 0.6, 0.06), { y: h - 1.05 }));
      M.ring(11, r + 0.5, () => {
        M.put('stone', block(1.35, 1.2, 0.62, 0.07), { y: h + 1.3 });
        M.put('stone', block(1.48, 0.13, 0.76, 0.03), { y: h + 1.94, tint: '#fff4e0' });
      });
      for (const a of [-0.62, 0, 0.62])
        M.at(Math.sin(a) * (r + 0.02), h * 0.38 + a * 1.2, Math.cos(a) * (r + 0.02), a, () => slit(M, 0, 0, 0));
      if (cone) {
        M.put('stone', drum(r - 0.55, 2, 20), { y: h });
        M.ring(6, r - 0.5, () => pane(M, 0, h + 0.3, 0, 0.62, 1.25, 0, true));
        M.put('wood', drum(r + 0.12, 0.22, 24), { y: h + 1.95 });
        M.put(
          'slate',
          turned(
            [
              [r + 0.3, h + 2.1],
              [r * 0.52, h + 4.9],
              [0.16, h + 8.6],
            ],
            28
          )
        );
        pole(M, 0, h + 8.3, 0, 3.2, i % 2 ? '#2C4A7C' : '#D9A441');
      } else pole(M, 0, h, 0, 5, '#2C4A7C', 1.5);
    };
    M.at(0, 0, 0, PI / 8, () => M.ring(8, A / Math.cos(PI / 8), (i) => wallTower(3.7, 10.2, i % 2 === 0, i)));
    // the gate, to the south
    M.at(0, 0, A, 0, () => {
      for (const s of [-1, 1]) {
        M.put('stone', block(L / 2 - 5.2, 7, 2.5, 0.05), { x: s * (L / 4 + 2.6), y: 3.5, ...low });
        M.put('dark', block(L / 2 - 5.2, 1.2, 3.1, 0.1), { x: s * (L / 4 + 2.6), y: 0.6 });
        M.at(s * 5, 0, 1.1, 0, () => wallTower(2.35, 12, true, s > 0 ? 1 : 0));
      }
      M.put('stone', arched(7.6, 10.4, 5, 4.2, 6, 0.06), { ...low });
      M.put('stone', arched(5.5, 7.1, 5.5, 4.2, 6, 0.08), { tint: '#fff0d8' });
      M.put('stone', block(8, 0.5, 5.6, 0.06), { y: 10.5 });
      merlons(M, 'stone', 8, 10.75, 2.4);
      merlons(M, 'stone', 8, 10.75, -2.2);
      for (let x = -1.8; x <= 1.81; x += 0.6) M.put('steel', block(0.12, 2.1, 0.12, 0.02), { x, y: 5.1, z: 1.2 });
      for (let y = 4.4; y < 6; y += 0.6) M.put('steel', block(4.1, 0.1, 0.1, 0.02), { y, z: 1.2 });
      for (const s of [-1, 1]) M.at(s * 2.06, 0, -1.4, s * 1.25, () => M.put('wood', cut(leaf(2.1, 5.2), 0.24, 0.02), { x: -s * 1.02 }));
      crest(M, 0, 8.6, 2.75, 2.5, '#DDE8F6', 0, 2.2);
      for (const s of [-1, 1]) {
        M.put('stone', block(1, 1.1, 15, 0.06), { x: s * 3.4, y: 0.1, z: 9.6 });
        for (const z of [3.6, 9.4, 15.6]) {
          M.put('stone', block(1.35, 2, 1.35, 0.08), { x: s * 3.4, y: 0.6, z });
          M.put('steel', drum(0.09, 1.1, 6), { x: s * 3.4, y: 1.6, z });
          W.lamps.push([
            ...V(s * 3.4, 2.9, z)
              .applyMatrix4(M.m)
              .toArray(),
            0.9,
          ]);
        }
      }
    });
    // the keep
    M.at(0, 0, -5.5, 0, () => {
      M.put('dark', block(17.6, 1.6, 17.6, 0.12), { y: 0.8, dim: [0, 1.6, 0.6] });
      M.put('stone', block(14.8, 19.4, 14.8, 0.09), { y: 11.2, dim: [0, 6, 0.62] });
      for (const y of [7.6, 14.2]) M.put('stone', block(15.3, 0.4, 15.3, 0.08), { y, tint: '#fbecd0' });
      for (const [x, z] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ])
        M.at(x * 7.4, 0, z * 7.4, 0, () => {
          M.put(
            'stone',
            turned(
              [
                [2.9, 0],
                [2.35, 2],
                [2.2, 2.2],
                [2.2, 21.6],
                [2.2, 21.6],
                [2.8, 22.6],
                [2.8, 22.6],
                [2.8, 23.8],
                [2.8, 23.8],
                [0.01, 23.8],
              ],
              22
            ),
            { dim: [0, 6, 0.6] }
          );
          M.ring(8, 2.55, () => M.put('stone', block(1.1, 1.05, 0.5, 0.06), { y: 24.3 }));
          M.put(
            'slate',
            turned(
              [
                [2.3, 24],
                [1.1, 26.6],
                [0.1, 30],
              ],
              20
            )
          );
          pole(M, 0, 29.8, 0, 1.9, '#B8C7D9', 0.85);
          slit(M, Math.SQRT1_2 * 2.2 * x, 10, Math.SQRT1_2 * 2.2 * z, Math.atan2(x, z));
          slit(M, Math.SQRT1_2 * 2.2 * x, 17, Math.SQRT1_2 * 2.2 * z, Math.atan2(x, z));
        });
      M.ring(4, 7.42, (i) => {
        for (const x of [-3.4, 0, 3.4]) {
          if (!(i === 0 && x === 0)) pane(M, x, 3.6, 0, 1.15, 2.6);
          pane(M, x, 9.3, 0, 1.25, 3.1, 0, (i + x) % 2 !== 1);
          pane(M, x, 15.9, 0, 1.05, 2.3);
        }
        for (let x = -5; x <= 5; x += 1.25) M.put('stone', block(0.45, 0.7, 0.7, 0.06), { x, y: 20.3, z: 0.25 });
        M.put('stone', block(11, 0.5, 1.4, 0.06), { y: 20.9, z: 0.15 });
        merlons(M, 'stone', 10.4, 21.1, 0.55);
      });
      M.put('stone', block(9.6, 8.6, 9.6, 0.09), { y: 25.2 });
      M.put('stone', block(10.4, 0.45, 10.4, 0.08), { y: 29.6, tint: '#fbecd0' });
      M.ring(4, 4.82, () => {
        for (const x of [-2.5, 0, 2.5]) pane(M, x, 23.6, 0, 1, 3.4);
        merlons(M, 'stone', 9.6, 29.8, 0.1, { w: 1.5, gap: 1.2, h: 1.6 });
      });
      for (const y of [29.95])
        M.put(
          'metal',
          turned(
            [
              [3.6, y],
              [3.6, y + 0.5],
              [3.2, y + 0.8],
              [3.2, y + 0.8],
              [2.2, y + 0.8],
              [2.2, y + 0.3],
            ],
            32
          )
        );
      hoop(M, 2.7, 30.85, 0.09, '#CFE4FF', 1.6);
      steps(M, 5.4, 7, 0.24, 0.42, 'stone', 7.4);
      M.put('stone', arched(4.2, 5.6, 1, 2.3, 4, 0.05), { y: 1.6, z: 7.6 });
      M.put('wood', cut(leaf(2.3, 4), 0.2), { y: 1.6, z: 7.5 });
      crest(M, 0, 8.05, 7.62, 1.7, '#DDE8F6', 0, 2);
    });
    // the court: the dais of the treasure, a well, sheds against the wall
    M.put(
      'marble',
      turned(
        [
          [7.4, 0],
          [7.4, 0.32],
          [7.1, 0.36],
          [7.1, 0.36],
          [6.5, 0.36],
          [6.5, 0.36],
          [6.5, 0.66],
          [6.3, 0.7],
          [0.01, 0.7],
        ],
        56
      ),
      { z: 11.6 }
    );
    M.put('gold', new T.TorusGeometry(6.52, 0.06, 6, 72).rotateX(PI / 2), { y: 0.62, z: 11.6 });
    M.at(0, 0.1, 11.6, 0, () => hoop(M, 7.12, 0.28, 0.035, '#FFD98A', 1.1, 72));
    for (const [a, w] of [
      [1.1, 6],
      [-1.1, 6],
      [2.3, 7],
      [-2.3, 7],
    ])
      M.at(Math.sin(a) * 19.4, 0, Math.cos(a) * 19.4, a + PI, () => {
        M.put('white', block(w, 2.9, 3.6, 0.05), { y: 1.45 });
        M.at(0, 2.9, 0, PI / 2, () => roof(M, 3.6, w, 1.5, 'tile', 'white', 0, 0.4));
        M.put('wood', block(1.1, 2, 0.12, 0.02), { x: -w / 4, y: 1, z: 1.84 });
        pane(M, w / 5, 1, 1.8, 0.8, 1.1, 0, true, 'wood');
      });
    site('fort', 44, 92, 0.5);
  }
  // ---------------- Fort Trade: the exchange ----------------
  function trade(M) {
    const G = HUE.trade;
    steps(M, 24, 4, 0.22, 0.6, 'concrete', 11.4);
    M.put('concrete', block(28, 0.9, 23, 0.08), { y: 0.45 });
    M.put('glass', block(23, 5.2, 18, 0.05), { y: 3.4 });
    M.put('white', block(27, 1.3, 22, 0.1), { y: 6.6 });
    M.put('steel', block(26.6, 0.3, 21.6, 0.05), { y: 7.35 });
    for (let x = -11.6; x < 12; x += 3.86) {
      column(M, 5.1, 0.46, 'marble', { x, y: 0.9, z: 10 });
      column(M, 5.1, 0.46, 'marble', { x, y: 0.9, z: -10 });
    }
    const tier = (w, y, h, c) => {
      M.put('glass', prism(oct(w, w, c), h), { y });
      M.put('steel', prism(oct(w + 0.5, w + 0.5, c), 0.5), { y: y + h });
      M.put('steel', prism(oct(w + 0.5, w + 0.5, c), 0.4), { y });
      const n = Math.round((w - c * 2) / 1.62);
      M.ring(4, w / 2 + 0.16, () => {
        for (let i = 0; i <= n; i += 1) M.put('metal', block(0.13, h, 0.42, 0.02), { x: lerp(-w / 2 + c, w / 2 - c, i / n), y: y + h / 2 });
      });
      M.ring(
        4,
        (w / 2 - c / 2) * Math.SQRT2 + 0.03,
        () => {
          M.put('metal', block(0.4, h, 0.4, 0.04), { y: y + h / 2 });
          strip(M, 0.12, h, 0.12, G, { y: y + h / 2, z: 0.26 }, 0.85);
        },
        PI / 4,
        PI / 4 + TAU
      );
    };
    tier(17.5, 7.4, 29, 2.4);
    tier(13.4, 36.9, 15, 2);
    tier(9.4, 52.4, 7.4, 1.6);
    hoop(M, 7.6, 37.6, 0.09, G, 1);
    M.at(0, 60.2, 0, 0, () => {
      for (const x of [-3.4, 0, 3.4]) {
        M.put('metal', block(1.9, 4.2, 1.1, 0.12), { x, y: 2 });
        strip(M, 1.3, 0.14, 1.16, G, { x, y: 4 }, 1.3);
      }
      M.put('metal', block(9.4, 0.7, 1.4, 0.1), { y: 0.2 });
      M.put('metal', drum(0.24, 14, 8, 0.05), { y: 2 });
    });
    // its screens: the chart, and the ribbon of prices
    W.board(M, 'chart', 11.6, 21, 640, 1160, { y: 22.6, z: 9.16 });
    M.put('steel', block(12.4, 21.8, 0.35, 0.06), { y: 22.6, z: 8.9 });
    for (const s of [-1, 1]) strip(M, 0.09, 21.8, 0.09, G, { x: s * 6.24, y: 22.6, z: 9.1 }, 1.2);
    W.ribbon(M, 27.2, 22.2, 1.02, 6.6);
    crest(M, 0, 45.4, 6.95, 5.2, G, 0, 3.2);
    site('trade', 78, 96, 0.3);
  }
  // ---------------- Fort Perps: the tallest tower, where the perpetuals run on the walls as at the stock exchange (life.js: bourse) ----------------
  /** a rectangle with round corners, seen from above. It begins in the middle of the back and goes round by the left, so that what is written on it reads from left to right */
  const slab = (w, d, r, n = 7) => {
    const p = [[0, -d / 2]];
    for (const [sx, sz, a0] of [
      [-1, -1, 1.5],
      [-1, 1, 1],
      [1, 1, 0.5],
      [1, -1, 0],
    ])
      for (let i = 0; i <= n; i += 1) {
        const a = (a0 - (i / n) * 0.5) * PI;
        p.push([sx * (w / 2 - r) + Math.cos(a) * r, sz * (d / 2 - r) + Math.sin(a) * r]);
      }
    p.push([0, -d / 2]);
    return p;
  };
  function perps(M) {
    const G = HUE.perps;
    const plate = (w, d, r, h) => prism(slab(w, d, r).slice(1, -1), h);
    const D = '#0C1716';
    W.bourse = { m: M.m.clone(), rings: [], wall: null, signs: [] };
    for (let i = 0; i < 4; i += 1) M.put('concrete', plate(33 - i * 1.3, 24 - i * 1.3, 6, 0.3), { y: i * 0.3 });
    M.put('glass', plate(21, 12.4, 3, 8), { y: 1.2 });
    for (const [x, z] of [
      [-11.4, 7.1],
      [-6.9, 7.1],
      [6.9, 7.1],
      [11.4, 7.1],
      [-11.4, -7.1],
      [-4, -7.1],
      [4, -7.1],
      [11.4, -7.1],
      [-11.7, 0],
      [11.7, 0],
    ])
      column(M, 8, 0.44, 'marble', { x, y: 1.2, z });
    M.put('steel', plate(28, 19, 4.6, 0.9), { y: 9.2 });
    strip(M, 17, 0.12, 0.1, G, { y: 9.65, z: 9.52 }, 1.4);
    M.put('steel', arched(5.4, 6.2, 0.7, 3.4, 4.8, 0.06), { y: 1.2, z: 6.5 });
    M.put('lit', cut(leaf(3.4, 4.8), 0.1), { y: 1.2, z: 6.45 });
    // the shaft: glass, a thin floor every three metres, and four edges of light
    M.put('glass', plate(26, 17, 4, 66), { y: 10 });
    for (let y = 10; y < 77; y += 3.3) M.put('steel', plate(26.34, 17.34, 4.17, 0.24), { y });
    for (const s of [-1, 1]) {
      for (let i = -2; i <= 2; i += 1) M.put('metal', block(0.3, 66, 0.12, 0.02), { x: s * 13.1, y: 43, z: i * 2.1 });
    }
    for (let x = -8; x <= 8; x += 2) M.put('metal', block(0.12, 66, 0.3, 0.02), { x, y: 43, z: -8.62 });
    for (const [x, z] of [
      [-1, -1],
      [1, -1],
    ])
      strip(M, 0.16, 66, 0.16, G, { x: x * 11.95, y: 43, z: z * 7.45 }, 1.2);
    // its board: forty markets that go up, with their name above
    const front = slab(26.7, 17.7, 4.35, 12);
    const cutAt = (f) => front.filter(([x, z]) => z > 0 && f(x, z));
    W.bourse.wall = { path: cutAt((x, z) => z > 7), y: 17.2, h: 39.6 };
    for (const y of [16.9, 60.3]) M.put('steel', plate(26.9, 17.9, 4.45, 0.34), { y });
    for (const s of [-1, 1]) strip(M, 0.16, 39.6, 0.16, G, { x: s * 12.72, y: 37, z: 6.92 }, 1.2);
    W.board(M, 'perps', 18.2, 3.2, 1092, 192, { y: 58.6, z: 8.86 });
    M.put('dark', block(18.6, 3.5, 0.3, 0.05), { y: 58.6, z: 8.66 });
    for (const [w, d, r, y, h, v] of [
      [26.9, 17.9, 4.45, 13.4, 2.2, 1],
      [26.9, 17.9, 4.45, 63.4, 2.2, -1],
      [26.9, 17.9, 4.45, 70, 2.2, 1],
    ]) {
      W.bourse.rings.push({ path: slab(w, d, r), y, h, v });
      for (const e of [-1, 1]) M.put('steel', plate(w + 0.1, d + 0.1, r + 0.05, 0.2), { y: y + (e * h) / 2 - 0.1 });
    }
    // the lantern at the top carries the official logo, as it was given: front and back in full, the sides with the drop alone
    M.put('paint', plate(25, 15.4, 2.2, 15), { y: 76.2, tint: D });
    for (const [y, w] of [
      [76.2, 25.4],
      [91.2, 25.4],
    ]) {
      M.put('glow', plate(w, w - 9.6, 2.4, 0.16), { y: y - 0.02, tint: neon(G, 1.25) });
      M.put('steel', plate(w + 0.12, w - 9.48, 2.46, 0.34), { y: y + (y > 80 ? 0.14 : -0.36) });
    }
    for (const [z, ry] of [
      [7.82, 0],
      [-7.82, PI],
    ])
      W.bourse.signs.push({ k: 'logo', w: 21, h: 21 * (200 / 856), m: new T.Matrix4().makeRotationY(ry).setPosition(0, 83.8, z) });
    for (const s of [-1, 1])
      W.bourse.signs.push({ k: 'blob', w: 7.4, h: 7.4, m: new T.Matrix4().makeRotationY((s * PI) / 2).setPosition(s * 12.62, 83.8, 0) });
    M.put('steel', plate(12, 7.4, 2.4, 3.2), { y: 91.6 });
    M.put('metal', drum(0.3, 15, 8, 0.05), { y: 94.6 });
    for (const y of [97.4, 100.4]) hoop(M, 0.9 - (y - 97) * 0.12, y, 0.05, G, 1.4, 20);
    M.put('glow', new T.SphereGeometry(0.3, 10, 8), { y: 109.8, tint: neon('#FF5A4A', 2.4) });
    for (const x of [-4.4, 4.4])
      M.put(
        'white',
        turned(
          [
            [1.1, 0],
            [1.1, 1.5],
            [0.9, 1.7],
            [0.01, 1.7],
          ],
          18
        ),
        { x, y: 91.6, z: -1.6 }
      );
    for (const s of [-1, 1]) {
      M.put('dark', block(4.2, 0.7, 2.1, 0.1), { x: s * 12.6, y: 0.35, z: 15.2 });
      M.put('paint', block(3.7, 0.7, 1.6, 0.3), { x: s * 12.6, y: 0.9, z: 15.2, tint: '#4d7a4a' });
      pole(M, s * 9.4, 0, 14.6, 9.4, s > 0 ? G : '#EDF3F1', 1.15);
      W.lamps.push([
        ...V(s * 5.2, 3.2, 14.2)
          .applyMatrix4(M.m)
          .toArray(),
        0.8,
      ]);
      M.put('steel', drum(0.08, 3.1, 6), { x: s * 5.2, y: 0, z: 14.2 });
    }
    crest(M, 0, 8.3, 9.62, 2.5, G, 0, 2.2);
    site('perps', 98, 126, 0.17, 0.25);
  }
  // ---------------- Fort Launch: the pad and its rocket ----------------
  function launch(M) {
    const G = HUE.launch;
    M.put('concrete', prism(oct(33, 33, 9), 1.5, 0.12), { dim: [0, 1.5, 0.6] });
    M.put('dark', block(5, 0.3, 17, 0.05), { y: 1.5, z: 8.4 });
    M.ring(8, 15.2, () => {
      M.put('steel', drum(0.12, 1, 6), { y: 1.5 });
      M.put('glow', new T.SphereGeometry(0.16, 8, 6), { y: 2.6, tint: neon(G, 1.6) });
    });
    for (let i = 0; i < 14; i += 1)
      M.put('paint', block(1.1, 0.04, 0.5, 0), {
        x: Math.sin((i / 14) * TAU) * 7.6,
        y: 1.53,
        z: Math.cos((i / 14) * TAU) * 7.6,
        ry: (i / 14) * TAU,
        tint: i % 2 ? '#F2A07C' : '#EDEFF2',
      });
    M.put(
      'steel',
      turned(
        [
          [4.4, 1.5],
          [4.4, 2.7],
          [3.6, 3.1],
          [3.6, 3.1],
          [2.3, 3.1],
          [2.3, 1.8],
        ],
        32
      )
    );
    M.at(-6.4, 1.5, -1.5, 0, () => {
      const w = 3.4;
      const H = 31;
      const lat = (mat, tint) => {
        for (const x of [-1, 1])
          for (const z of [-1, 1]) M.put(mat, block(0.3, H, 0.3, 0.03), { x: (x * w) / 2, y: H / 2, z: (z * w) / 2, tint });
        for (let y = 0; y < H; y += 3.1) {
          for (const s of [-1, 1]) {
            const d = Math.hypot(w, 3.1);
            const a = Math.atan2(3.1, w);
            M.put(mat, block(d, 0.13, 0.13, 0), { y: y + 1.55, z: (s * w) / 2, rz: s * a, tint });
            M.put(mat, block(0.13, 0.13, d, 0), { x: (s * w) / 2, y: y + 1.55, rx: s * a, tint });
            M.put(mat, block(w, 0.2, 0.2, 0), { y, z: (s * w) / 2, tint });
            M.put(mat, block(0.2, 0.2, w, 0), { x: (s * w) / 2, y, tint });
          }
          if (y % 6.2 < 1) M.put('steel', block(w + 1, 0.12, w + 1, 0), { y });
        }
      };
      lat('paint', '#E8805A');
      for (const y of [12, 20.5, 27]) {
        M.put('steel', block(4.4, 0.5, 0.9, 0.05), { x: 3.6, y, z: 0.7 });
        M.put('steel', block(0.5, 1.4, 1.6, 0.05), { x: 5.6, y, z: 0.7 });
      }
      M.put('steel', block(5, 0.4, 1, 0.05), { x: 1.6, y: H + 0.3 });
      for (let y = 2; y < H; y += 6.2)
        M.put('glow', new T.SphereGeometry(0.15, 6, 5), { x: w / 2 + 0.1, y, z: w / 2 + 0.1, tint: neon('#FFE2C4', 1.5) });
    });
    for (const [x, z] of [
      [13, -9],
      [-13.4, 8.6],
      [11.4, 10.4],
    ]) {
      M.put('metal', drum(0.24, 31, 6, 0.06), { x, y: 1.5, z });
      M.put('glow', new T.SphereGeometry(0.22, 8, 6), { x, y: 32.6, z, tint: neon('#FF5A4A', 2) });
    }
    for (const [x, z] of [
      [-13.6, -8.6],
      [-9.4, -13],
    ]) {
      M.put('white', new T.SphereGeometry(2.5, 26, 18), { x, y: 5, z });
      M.put(
        'steel',
        turned(
          [
            [2.54, 4.85],
            [2.6, 5],
            [2.54, 5.15],
          ],
          26
        ),
        { x, z }
      );
      for (let i = 0; i < 6; i += 1)
        M.put('steel', drum(0.14, 3.6, 6), { x: x + Math.sin((i / 6) * TAU) * 1.9, y: 1.5, z: z + Math.cos((i / 6) * TAU) * 1.9 });
    }
    M.at(10.6, 0, -15.6, -0.6, () => {
      M.put(
        'steel',
        turned(
          [
            [4.6, -6],
            [4.6, 6],
          ],
          20,
          0,
          PI
        ).rotateX(-PI / 2),
        { y: 0, scale: 6 }
      );
      M.put(
        'steel',
        cut(
          (() => {
            const s = new T.Shape();
            s.absarc(0, 0, 4.55, 0, PI);
            return s;
          })(),
          0.3
        ),
        { z: -5.9 }
      );
      for (const z of [-5.6, -2, 1.6, 5.4]) M.put('metal', new T.TorusGeometry(4.64, 0.14, 5, 22, PI), { z });
      strip(M, 7.4, 0.12, 0.1, G, { y: 0.4, z: 6 });
    });
    // the rocket stands apart: it takes off
    const R = new W.Mason();
    R.put(
      'paint',
      turned(
        [
          [0.01, 0],
          [1.75, 0.02],
          [1.8, 0.4],
          [1.8, 15.5],
          [1.74, 17],
          [1.5, 19.2],
          [1.05, 21.2],
          [0.42, 22.8],
          [0.01, 23.4],
        ],
        32
      ),
      { tint: '#F1F3F5' }
    );
    for (const [y, h] of [
      [2.2, 1],
      [14.6, 0.5],
      [15.6, 0.24],
    ])
      R.put(
        'paint',
        turned(
          [
            [1.82, y],
            [1.82, y + h],
          ],
          32
        ),
        { tint: '#F0875F' }
      );
    R.put(
      'steel',
      turned(
        [
          [1.3, -1.3],
          [0.8, 0],
        ],
        22
      )
    );
    for (let i = 0; i < 4; i += 1)
      R.at(0, 0, 0, (i / 4) * TAU + PI / 4, () =>
        R.put(
          'paint',
          cut(
            shape([
              [1.6, 0.2],
              [3.7, -1.1],
              [3.7, 0.9],
              [1.6, 4.6],
            ]),
            0.24,
            0.05
          ),
          { tint: '#F0875F' }
        )
      );
    R.ring(3, 1.78, () => {
      R.put('steel', new T.TorusGeometry(0.62, 0.1, 6, 22), { y: 18.4, z: -0.42, rx: -0.22 });
    });
    const g = new T.Group();
    R.done(g);
    const p = W.placeOf('launch');
    g.position.copy(V(0, 4.4, -1.4).applyAxisAngle(V(0, 1, 0), p.face)).add(V(p.x, p.h, p.z));
    g.rotation.y = p.face;
    W.root.add(g);
    W.rocket = g;
    W.rocketAt = g.position.clone();
    W.badge(g, 'rocket', 1.5, { y: 10.4, z: 1.83 });
    site('launch', 40, 84, 0.28, -0.2);
  }
  // ---------------- Fort Bet: the arena ----------------
  function bet(M) {
    const N = 30;
    const R = 17.4;
    const G = HUE.bet;
    const step = (TAU * R) / N;
    M.put(
      'dark',
      turned(
        [
          [R + 1.7, 0],
          [R + 1.7, 0.4],
          [R + 1.1, 0.4],
          [R + 1.1, 0.8],
          [R - 2, 0.8],
        ],
        60
      ),
      { scale: 5 }
    );
    const big = arched(step, 4.7, 1.5, step * 0.62, 3.8);
    const small = arched(step, 4.3, 1.3, step * 0.55, 3.4);
    M.ring(N, R, (i) => {
      M.put('stone', big, { y: 0.8, dim: [0.8, 3, 0.62] });
      M.put('stone', small, { y: 5.8 });
      for (const [y, h] of [
        [0.8, 4.7],
        [5.8, 4.3],
      ]) {
        M.put(
          'stone',
          turned(
            [
              [0.3, 0],
              [0.3, 0.3],
              [0.22, 0.4],
              [0.2, h - 0.6],
              [0.3, h - 0.4],
              [0.3, h],
            ],
            10
          ),
          { x: step / 2, y, z: 0.86, tint: '#fff2dc' }
        );
      }
      M.put('stone', block(1.35, 1.15, 0.7, 0.07), { y: 11.4, z: 0.2 });
      if (i % 3 === 0) pole(M, 0, 10.9, 0, 3.6, i % 2 ? '#C7A6FF' : '#EDE4FF', 0.95);
      M.put('glow', new T.SphereGeometry(0.2, 8, 6), { y: 4.1, z: 0.35, tint: neon(i % 2 ? '#FFD9A0' : G, 1.5) });
    });
    for (const [y, a] of [
      [5.5, 0.95],
      [10.1, 0.85],
    ])
      M.put(
        'stone',
        turned(
          [
            [R - 0.9, y],
            [R + a, y],
            [R + a, y],
            [R + a + 0.2, y + 0.3],
            [R + a + 0.2, y + 0.3],
            [R + a, y + 0.62],
            [R + a, y + 0.62],
            [R - 0.9, y + 0.62],
          ],
          60
        ),
        { tint: '#fff2dc' }
      );
    hoop(M, R + 1.14, 10.55, 0.07, G, 1.2, 90);
    const seats = [];
    for (let i = 0; i < 9; i += 1) {
      const r = 8.6 + i * 0.86;
      const y = 1.6 + i * 0.84;
      seats.push([r, y], [r, y + 0.84], [r, y + 0.84], [r + 0.86, y + 0.84]);
    }
    M.put('stone', turned(seats, 60), { tint: '#f0e6d4', scale: 3 });
    M.put(
      'stone',
      turned(
        [
          [8.6, 0.8],
          [8.6, 1.6],
        ],
        60
      )
    );
    M.put('concrete', drum(8.6, 0.2, 48), { y: 0.62, tint: '#cbb8ec' });
    hoop(M, 8.35, 0.9, 0.07, G, 1.4, 64);
    hoop(M, 5.2, 0.86, 0.05, G, 1, 48);
    M.put(
      'steel',
      turned(
        [
          [1.5, 0.8],
          [1.2, 1.4],
          [0.42, 1.9],
          [0.42, 7.4],
        ],
        18
      )
    );
    M.put('steel', block(8.2, 0.35, 8.2, 0.1), { y: 12.9 });
    M.put('steel', block(8.2, 0.35, 8.2, 0.1), { y: 7.6 });
    for (let i = 0; i < 4; i += 1) M.at(0, 10.25, 0, (i / 4) * TAU, () => W.board(M, 'bet', 7.6, 4.9, 760, 490, { z: 4 }));
    for (const [x, z] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ])
      strip(M, 0.12, 5.2, 0.12, G, { x: x * 4.02, y: 10.25, z: z * 4.02 }, 1.3);
    M.at(0, 13.1, 0, 0, () => {
      crest(M, 0, 2.2, 0.3, 3.4, G, 0, 2.6);
      crest(M, 0, 2.2, -0.3, 3.4, G, PI, 2.6);
    });
    site('bet', 20, 66, 0.42);
  }
  // ---------------- Opportunities: two towers, and what leaps from one to the other ----------------
  function opps(M) {
    const G = HUE.opps;
    M.put('concrete', block(25, 0.6, 13, 0.08), { y: 0.3 });
    const tower = (x, h) =>
      M.at(x, 0.6, 0, 0, () => {
        M.put('white', prism(oct(8.4, 8.4, 1.6), h, 0), {});
        for (let y = 3; y < h - 1.5; y += 3.1) M.put('glass', prism(oct(8.56, 8.56, 1.62), 1.75), { y });
        M.ring(4, 4.28, () => {
          for (const a of [-2.1, 2.1]) M.put('white', block(0.5, h, 0.34, 0.06), { x: a, y: h / 2 });
          M.put('gold', block(0.16, h, 0.2, 0.02), { y: h / 2, z: 0.1 });
        });
        M.put('gold', prism(oct(8.9, 8.9, 1.7), 0.35), { y: h });
        M.put('white', prism(oct(7.4, 7.4, 1.5), 1.2), { y: h + 0.35 });
        M.ring(4, 3.4, () => merlons(M, 'white', 5.4, h + 1.5, 0, { w: 1.1, gap: 0.9, h: 1, d: 0.5 }));
        hoop(M, 2.4, h + 1.75, 0.08, G, 1.3, 32);
      });
    tower(-7.4, 19);
    tower(7.4, 31);
    M.put('glass', block(7.4, 2.4, 2.6, 0.05), { y: 14.4 });
    M.put('gold', block(7.4, 0.2, 2.8, 0.02), { y: 13.1 });
    M.put('gold', block(7.4, 0.2, 2.8, 0.02), { y: 15.7 });
    crest(M, 7.4, 27.4, 4.7, 3.2, G, 0, 2.8);
    crest(M, -7.4, 15.4, 4.7, 3.2, G, 0, 2.8);
    W.leap = [V(-7.4, 22.4, 0), V(7.4, 34.4, 0)].map((v) => v.applyMatrix4(M.m));
    site('opps', 39, 72, 0.3);
  }
  // ---------------- the vault: a round door in the rock ----------------
  function vault(M) {
    const G = HUE.vault;
    M.at(0, 0, -3.4, 0, () => {
      const Y = 7.6;
      M.put(
        'concrete',
        cut(
          (() => {
            const s = new T.Shape();
            s.moveTo(-10.4, -0.2);
            s.lineTo(-10.4, Y);
            s.absarc(0, Y, 10.4, PI, 0, true);
            s.lineTo(10.4, -0.2);
            s.lineTo(-10.4, -0.2);
            const h = new T.Path();
            h.absarc(0, Y, 7.35, 0, TAU, false);
            s.holes.push(h);
            return s;
          })(),
          6,
          0.2,
          20
        ),
        { dim: [0, 5, 0.62] }
      );
      M.put(
        'steel',
        turned(
          [
            [7.36, -2.4],
            [7.36, 3.1],
            [7.36, 3.1],
            [8.5, 3.1],
            [8.5, 3.1],
            [8.7, 2.8],
          ],
          64
        ).rotateX(PI / 2),
        { y: Y }
      );
      M.ring(1, 0, () => {});
      for (let i = 0; i < 20; i += 1) {
        const a = (i / 20) * TAU;
        M.put('metal', new T.CylinderGeometry(0.26, 0.26, 0.34, 6).rotateX(PI / 2), {
          x: Math.cos(a) * 7.95,
          y: Y + Math.sin(a) * 7.95,
          z: 3.2,
        });
      }
      M.put('glow', new T.TorusGeometry(7.12, 0.1, 6, 80), { y: Y, z: 2.75, tint: neon(G, 1.5) });
      M.put('steel', drum(7.3, 0.3, 48).rotateX(PI / 2), { y: Y, z: -2.7 });
      M.put('gold', block(9, 3, 1.2, 0.05), { y: 2.6, z: -1.8 });
      for (let i = 0; i < 26; i += 1)
        M.put('gold', block(1.15, 0.38, 0.55, 0.06), { x: -4.2 + (i % 8) * 1.2, y: 4.3 + Math.floor(i / 8) * 0.42, z: -1.7 });
    });
    steps(M, 13, 4, 0.2, 0.6, 'concrete', -1.2);
    for (const s of [-1, 1]) {
      M.put('concrete', block(1.4, 3.2, 1.4, 0.1), { x: s * 9.4, y: 1.6, z: 3.4 });
      strip(M, 1.46, 0.12, 1.46, G, { x: s * 9.4, y: 2.8, z: 3.4 }, 1.3);
      M.put('steel', drum(0.3, 1.1, 12), { x: s * 5, z: 6.4 });
      M.put('steel', drum(0.3, 1.1, 12), { x: s * 2, z: 7 });
    }
    crest(M, 0, 19.6, -0.6, 3.6, G, 0, 2.6);
    // the door turns on its hinge
    const D = new W.Mason();
    const r = 6.95;
    D.put(
      'metal',
      turned(
        [
          [0.01, 0.9],
          [2.4, 0.9],
          [2.4, 0.9],
          [2.4, 0.7],
          [2.4, 0.7],
          [4.6, 0.7],
          [4.6, 0.7],
          [4.75, 0.95],
          [5.05, 0.95],
          [5.2, 0.7],
          [5.2, 0.7],
          [r, 0.7],
          [r, 0.7],
          [r, -0.9],
          [r - 0.5, -1.2],
          [0.01, -1.2],
        ].reverse(),
        64
      ).rotateX(PI / 2)
    );
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU + 0.13;
      D.put('steel', block(1.5, 0.62, 0.3, 0.05), { x: Math.cos(a) * 6.05, y: Math.sin(a) * 6.05, z: 0.82, rz: a });
      D.put('metal', new T.CylinderGeometry(0.34, 0.34, 1.6, 14).rotateZ(PI / 2), {
        x: Math.cos(a) * 6.7,
        y: Math.sin(a) * 6.7,
        z: 0,
        rz: a,
      });
    }
    D.put('glow', new T.TorusGeometry(3.5, 0.06, 5, 60), { z: 0.76, tint: neon(G, 1.4) });
    const door = new T.Group();
    const inner = new T.Group();
    D.done(inner);
    inner.position.x = r;
    const H = new W.Mason();
    H.put('metal', new T.TorusGeometry(2.05, 0.17, 8, 44), { z: 1.75 });
    H.put('metal', new T.CylinderGeometry(0.62, 0.75, 1.1, 24).rotateX(PI / 2), { z: 1.4 });
    for (let i = 0; i < 5; i += 1)
      H.put('metal', new T.CylinderGeometry(0.12, 0.12, 2, 8).translate(0, 1.05, 0), { z: 1.75, rz: (i / 5) * TAU });
    const wheel = new T.Group();
    H.done(wheel);
    inner.add(wheel);
    door.add(inner);
    const p = W.placeOf('vault');
    door.position.copy(V(-r, 7.6, -1.35).applyAxisAngle(V(0, 1, 0), p.face)).add(V(p.x, p.h, p.z));
    door.rotation.y = p.face;
    W.root.add(door);
    let open = 0;
    turnWith((t, dt) => {
      const want = W.focus === 'vault' ? 1 : 0;
      open = lerp(open, want, 1 - Math.exp(-dt * 1.6));
      door.rotation.y = p.face - open * 1.15;
      wheel.rotation.z = -open * 7 + Math.sin(t * 0.25) * 0.5 * (1 - open);
    });
    site('vault', 25, 58, 0.24);
  }
  // ---------------- the token locker: a clock tower closed like a padlock ----------------
  function lock(M) {
    const G = HUE.lock;
    steps(M, 9, 3, 0.22, 0.5, 'dark', 5.2);
    M.put('dark', block(11, 2.6, 11, 0.12), { y: 1.3, dim: [0, 2.6, 0.6] });
    M.put('stone', block(8, 18, 8, 0.08), { y: 11.4, dim: [2, 8, 0.7] });
    for (const [x, z] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ])
      M.put('stone', block(1.5, 18.6, 1.5, 0.1), { x: x * 3.75, y: 11.6, z: z * 3.75, tint: '#fbecd0' });
    for (const y of [8.4, 14.4]) M.put('stone', block(8.9, 0.36, 8.9, 0.06), { y, tint: '#fbecd0' });
    M.ring(4, 4.02, (i) => {
      pane(M, -1.35, 4.2, 0, 1, 2.9);
      pane(M, 1.35, 4.2, 0, 1, 2.9);
      if (i) {
        pane(M, 0, 9.6, 0, 1.3, 3.6);
      }
      pane(M, 0, 15.6, 0, 1.1, 2.6, 0, i !== 2);
    });
    M.at(0, 11.1, 4.06, 0, () => {
      M.put('steel', new T.CylinderGeometry(1.5, 1.5, 0.3, 40).rotateX(PI / 2), { y: 0.5 });
      M.put(
        'steel',
        cut(
          shape([
            [-0.6, 0],
            [0.6, 0],
            [1.1, -2.6],
            [-1.1, -2.6],
          ]),
          0.3
        ),
        {}
      );
      M.put('glow', new T.CylinderGeometry(0.95, 0.95, 0.1, 30).rotateX(PI / 2), { y: 0.5, z: 0.16, tint: neon(G, 1.2) });
      M.put(
        'glow',
        cut(
          shape([
            [-0.32, 0.2],
            [0.32, 0.2],
            [0.66, -2.2],
            [-0.66, -2.2],
          ]),
          0.08
        ),
        { z: 0.16, tint: neon(G, 1.2) }
      );
    });
    M.put('metal', block(11, 9.4, 11, 0.7), { y: 25.6, tint: '#dfe6ee' });
    M.put('gold', block(11.3, 0.4, 11.3, 0.1), { y: 21.2 });
    M.put('gold', block(11.3, 0.4, 11.3, 0.1), { y: 30 });
    M.at(0, 30.2, 0, 0, () => {
      for (const s of [-1, 1]) M.put('metal', drum(0.95, 3.2, 26), { x: s * 3.3, tint: '#c4ccd6' });
      M.put('metal', new T.TorusGeometry(3.3, 0.95, 16, 40, PI), { y: 3.2, tint: '#c4ccd6' });
      hoop(M, 1.2, 0.1, 0.06, G, 1.2, 24);
    });
    M.ring(4, 5.5, (i, a) => {
      M.put('gold', new T.TorusGeometry(3.7, 0.24, 8, 56), { y: 25.6, z: 0.08 });
      W.dials.push([V(0, 25.6, 0.14).applyMatrix4(M.m), a]);
    });
    site('lock', 40, 66, 0.26);
  }
  // ---------------- pacts: the house of the law ----------------
  function pact(M) {
    const G = HUE.pact;
    for (let i = 0; i < 4; i += 1)
      M.put('marble', block(23 - i * 1.1, 0.42, 16.6 - i * 1.1, 0.04), {
        y: 0.21 + i * 0.42,
        tint: i % 2 ? '#fff' : '#efe9dd',
        dim: [0, 1.2, 0.72],
      });
    M.put('stone', block(14, 8.6, 9.4, 0.06), { y: 6 });
    for (let i = 0; i < 7; i += 1) for (const z of [6.1, -6.1]) column(M, 8.6, 0.6, 'marble', { x: -9 + i * 3, y: 1.68, z });
    for (const x of [-9, 9]) for (const z of [-2.05, 2.05]) column(M, 8.6, 0.6, 'marble', { x, y: 1.68, z });
    M.put('marble', block(20.4, 1.1, 14.4, 0.06), { y: 10.8 });
    M.put('marble', block(20.9, 0.42, 14.9, 0.05), { y: 11.6 });
    for (let x = -9.4; x < 9.6; x += 1.17)
      for (const z of [7.24, -7.24]) M.put('marble', block(0.52, 0.72, 0.14, 0.02), { x, y: 10.8, z, tint: '#efe4cc' });
    M.at(0, 11.8, 0, PI / 2, () => {});
    M.put('marble', gable(20.2, 3.9, 13.4), { y: 11.8, tint: '#f3eee4' });
    const a = Math.atan2(3.9, 10.1);
    for (const s of [-1, 1]) {
      M.put('slate', block(11.5, 0.3, 15.4, 0.05), { x: s * 5.25, y: 14, rz: -s * a, tint: '#cfd8e2' });
      for (const z of [7.3, -7.3]) M.put('marble', block(11.4, 0.5, 0.7, 0.05), { x: s * 5.2, y: 13.94, z, rz: -s * a });
    }
    for (const z of [6.86, -6.86])
      M.at(0, 13.25, z, z > 0 ? 0 : PI, () => {
        M.put(
          'gold',
          turned(
            [
              [0.01, 0.24],
              [1.02, 0.24],
              [1.02, 0.24],
              [1.12, 0.36],
              [1.3, 0.36],
              [1.42, 0.16],
              [1.42, 0],
            ].reverse(),
            40
          ).rotateX(PI / 2)
        );
        M.put('gold', cut(keep(1.1), 0.12), { z: 0.3 });
      });
    M.put('steel', cut(leaf(3.2, 6), 0.3, 0.04), { y: 1.7, z: 4.75, tint: '#c9995a' });
    for (const s of [-1, 1]) {
      M.put('gold', new T.TorusGeometry(0.22, 0.05, 6, 16), { x: s * 0.4, y: 4, z: 4.96 });
      M.put('stone', block(1.7, 2, 1.7, 0.08), { x: s * 6.4, y: 1, z: 9.6 });
      M.put(
        'gold',
        soft(
          [
            [0.01, 0],
            [0.55, 0.1],
            [0.2, 0.5],
            [0.75, 1.1],
            [0.86, 1.3],
            [0.7, 1.32],
            [0.01, 1.1],
          ],
          20
        ),
        { x: s * 6.4, y: 2, z: 9.6 }
      );
      W.lamps.push([
        ...V(s * 6.4, 3.6, 9.6)
          .applyMatrix4(M.m)
          .toArray(),
        1.5,
        G,
      ]);
    }
    M.at(0, 0, 0, 0, () => {
      for (let i = -1; i <= 1; i += 2) for (const x of [-3.9, 3.9]) pane(M, x, 3, i * 4.72, 1.1, 4, i > 0 ? 0 : PI, true, 'marble');
    });
    steps(M, 9, 4, 0.42, 0.7, 'marble', 8.3);
    site('pact', 21, 58, 0.26);
  }
  // ---------------- shared pockets: a fountain with a bowl for each ----------------
  function pocket(M) {
    const G = HUE.pocket;
    M.put(
      'stone',
      turned(
        [
          [9.9, 0],
          [9.9, 0.25],
          [9.4, 0.3],
          [9.4, 0.3],
          [9.4, 0.95],
          [9.4, 0.95],
          [9.75, 1],
          [9.75, 1.2],
          [9.4, 1.26],
          [8.7, 1.26],
          [8.6, 1.1],
          [8.6, 0.2],
        ],
        72
      ),
      { tint: '#fff2dc' }
    );
    M.put(
      'stone',
      turned(
        [
          [1.7, 0],
          [1.5, 0.6],
          [0.95, 0.9],
          [0.8, 2],
          [0.95, 2.4],
          [2.6, 2.75],
          [4.1, 3.3],
          [4.3, 3.5],
          [4.15, 3.56],
          [2.4, 3.2],
          [0.6, 3.1],
          [0.5, 4.4],
          [0.6, 4.7],
          [1.5, 4.95],
          [2.3, 5.35],
          [2.4, 5.5],
          [2.25, 5.52],
          [1, 5.3],
          [0.3, 5.25],
          [0.24, 6.3],
          [0.01, 6.4],
        ],
        48
      ),
      { tint: '#fff2dc' }
    );
    W.pool(8.62, 0.86, M);
    W.pool(4.02, 3.42, M);
    W.pool(2.2, 5.44, M);
    hoop(M, 9.05, 1.3, 0.05, G, 1.1, 80);
    M.ring(8, 12.2, (i) => {
      if (i === 0 || i === 4) return;
      M.put(
        'stone',
        turned(
          [
            [0.72, 0],
            [0.72, 0.16],
            [0.42, 0.24],
            [0.3, 0.9],
            [0.5, 1.05],
            [1.15, 1.3],
            [1.32, 1.52],
            [1.24, 1.56],
            [0.7, 1.4],
            [0.01, 1.36],
          ],
          26
        ),
        { tint: '#fff2dc' }
      );
      W.pool(1.18, 1.5, M);
      hoop(M, 1.34, 1.54, 0.03, G, 1.2, 26);
    });
    W.jets = { at: V(0, 0, 0).applyMatrix4(M.m), n: 14 };
    site('pocket', 11, 42, 0.34);
  }
  // ---------------- payments by tweet: a tower that sends ----------------
  function post(M) {
    const G = HUE.post;
    M.put(
      'concrete',
      turned(
        [
          [7.6, 0],
          [7.6, 0.5],
          [7, 0.6],
          [0.01, 0.6],
        ],
        40
      )
    );
    M.put('glass', drum(5.6, 3.4, 36), { y: 0.6, scale: 20 });
    M.put(
      'white',
      turned(
        [
          [6.6, 4],
          [6.6, 4.5],
          [6.2, 4.7],
          [0.01, 4.8],
        ],
        40
      )
    );
    M.ring(12, 5.8, () => M.put('metal', block(0.18, 3.5, 0.3, 0.02), { y: 2.3 }));
    M.put(
      'white',
      turned(
        [
          [2.9, 4.6],
          [1.9, 9],
          [1.35, 16],
          [1.2, 24],
          [1.2, 24],
          [3.2, 25.4],
          [3.2, 25.4],
        ],
        32
      )
    );
    M.put(
      'glass',
      turned(
        [
          [3.2, 25.4],
          [3.9, 27.6],
        ],
        36
      ),
      { scale: 18 }
    );
    M.put(
      'white',
      turned(
        [
          [4.2, 27.6],
          [4.2, 28],
          [3.6, 28.5],
          [1, 29],
          [0.01, 29],
        ],
        36
      )
    );
    for (let i = 0; i < 5; i += 1) hoop(M, 2.7 - i * 0.24, 8.6 + i * 3.2, 0.07, G, 1.3, 40);
    M.put('metal', drum(0.16, 8, 8, 0.05), { y: 29 });
    for (const [y, r, a] of [
      [31, 1.5, 0.6],
      [32.6, 1.2, 2.6],
      [34, 0.9, 4.6],
    ])
      M.at(0, y, 0, a, () =>
        M.put(
          'white',
          soft(
            [
              [0.01, 0],
              [r * 0.6, 0.14],
              [r, 0.42],
            ],
            20
          ).rotateX(PI / 2),
          { z: 0.3 }
        )
      );
    M.at(0, 20, 0, 0, () => {
      crest(M, 0, 0, 1.6, 3.8, G, 0, 3);
    });
    site('post', 40, 58, 0.24);
  }
  // ---------------- Fort Sale: a machine as high as a house. A coin goes in at the top, tokens come out below ----------------
  function sale(M) {
    const G = HUE.sale;
    M.put('concrete', drum(10.8, 0.4, 56));
    M.put('concrete', drum(10, 0.4, 56), { y: 0.4 });
    hoop(M, 10.4, 0.44, 0.06, G, 1.2, 72);
    for (const x of [-5, 5]) for (const z of [-2.4, 2.4]) M.put('steel', block(1.6, 0.9, 1.6, 0.1), { x, y: 1.1, z });
    M.put('gloss', block(13.4, 17, 7.4, 1), { y: 10, tint: '#A9509A', dim: [1.5, 5, 0.72] });
    M.put('white', block(12.2, 15.8, 0.7, 0.34), { y: 10, z: 3.7 });
    // the window: four shelves of tokens under the light
    M.at(-1.75, 12.2, 4, 0, () => {
      M.put('glow', block(7.4, 9.6, 0.2, 0), { z: 0.02, tint: neon('#F7A85A', 0.42) });
      /* the light behind them: at night one sees the tokens from far away */ for (let i = 0; i < 4; i += 1)
        strip(M, 7.2, 0.09, 0.09, '#FFE3B8', { y: -2.62 + i * 2.42, z: 1.72 }, 1.6);
      for (const s of [-1, 1]) {
        M.put('steel', block(0.34, 10.2, 2, 0.08), { x: s * 3.85, z: 0.9 });
        M.put('steel', block(8.04, 0.34, 2, 0.08), { y: s * 4.95, z: 0.9 });
      }
      for (let i = 0; i < 4; i += 1) {
        M.put('metal', block(7.4, 0.12, 1.7, 0.02), { y: -4.7 + i * 2.42, z: 0.95 });
        for (let k = 0; k < 4; k += 1)
          for (const z of [0.55, 1.05, 1.45]) {
            if ((i * 5 + k * 3) % 7 === 0 && z > 1) continue;
            M.put('gold', new T.CylinderGeometry(0.8, 0.8, 0.17, 26).rotateX(PI / 2), { x: -2.7 + k * 1.8, y: -3.82 + i * 2.42, z });
          }
      }
    });
    // where one pays: a screen, the keys, and the slot in its ring of light
    M.at(4.3, 12.2, 4.05, 0, () => {
      M.put('paint', block(2.7, 9.9, 0.5, 0.14), { tint: '#1d2130' });
      M.put('glow', block(2, 1.3, 0.1, 0), { y: 3.6, z: 0.28, tint: neon('#9BE7D8', 0.9) });
      for (let i = 0; i < 12; i += 1)
        M.put('white', block(0.46, 0.46, 0.2, 0.06), { x: ((i % 3) - 1) * 0.68, y: 1.9 - Math.floor(i / 3) * 0.68, z: 0.3 });
      M.put('steel', drum(1.02, 0.3, 28).rotateX(PI / 2), { y: -2.6, z: 0.2 });
      M.put('glow', new T.TorusGeometry(1.02, 0.08, 6, 40), { y: -2.6, z: 0.5, tint: neon(G, 2) });
      M.put('paint', block(0.22, 1.3, 0.1, 0), { y: -2.6, z: 0.52, tint: '#07080a' });
    });
    // where the tokens come out, and those that nobody has picked up yet
    M.put('paint', block(8.4, 2.9, 0.5, 0.2), { x: -1.75, y: 4.5, z: 3.95, tint: '#12141d' });
    M.put('steel', block(8.9, 0.36, 2.6, 0.1), { x: -1.75, y: 3, z: 5.1 });
    for (const s of [-1, 1]) M.put('steel', block(0.36, 1.4, 2.6, 0.1), { x: -1.75 + s * 4.3, y: 3.6, z: 5.1 });
    const r = random(31);
    for (let i = 0; i < 16; i += 1)
      M.put('gold', drum(0.5, 0.13, 18), { x: -5.2 + r() * 6.9, y: 3.2 + (i % 3) * 0.13, z: 4.4 + r() * 1.5, rx: (r() - 0.5) * 0.3 });
    for (let i = 0; i < 22; i += 1) {
      const a = r() * TAU;
      const q = r() * 1.9;
      M.put('gold', drum(0.5, 0.12, 18), {
        x: -1.8 + Math.sin(a) * q,
        y: 0.82 + Math.max(0, 5 - q * 4) * 0.11 * (i % 4),
        z: 8.1 + Math.cos(a) * q * 0.6,
        rx: (r() - 0.5) * 0.24,
      });
    }
    for (const x of [-4.6, 1.6]) W.lamps.push([...V(x, 6.6, 6.4).applyMatrix4(M.m).toArray(), 0.7]);
    for (const s of [-1, 1]) strip(M, 0.13, 14.6, 0.13, G, { x: s * 6, y: 10, z: 4.1 }, 1.7);
    strip(M, 12, 0.13, 0.13, G, { y: 17.5, z: 4.1 }, 1.7);
    M.put('gloss', block(10.4, 2.9, 2.6, 0.7), { y: 19.7, z: 1.4, tint: '#7C3572' });
    W.board(M, 'fort', 8.4, 1.9, 620, 150, { y: 19.7, z: 2.78 });
    crest(M, 0, 23, 1.4, 3.4, G);
    pole(M, -5.4, 18.4, -2, 4.6, '#7C3572', 1.2);
    pole(M, 5.4, 18.4, -2, 4.6, '#D9A441', 1.2);
    const p = W.placeOf('sale');
    const coin = (size) => {
      const g = new T.Group();
      const K = new W.Mason();
      K.put('gold', new T.CylinderGeometry(size, size, size * 0.2, 30).rotateX(PI / 2));
      K.put('gold', new T.TorusGeometry(size, size * 0.1, 6, 30));
      K.done(g);
      g.rotation.order = 'YXZ';
      W.root.add(g);
      return g;
    };
    const at = (x, y, z) => V(x, y, z).applyMatrix4(M.m);
    const pay = coin(1.15);
    const [high, slot] = [at(4.3, 17.6, 7.4), at(4.3, 9.6, 5)];
    const out = [-3.6, -1.6, 0.4].map((x, i) => ({ g: coin(0.7), a: at(x, 4.2, 4.6), b: at(x * 1.25, 1.5, 9 + i * 0.5), i }));
    turnWith((t) => {
      const k = (t % 8) / 8;
      const d = Math.min(1, k / 0.42);
      const e = d * d * (3 - 2 * d);
      pay.visible = k < 0.46;
      pay.position.lerpVectors(high, slot, e);
      pay.rotation.y = p.face + (1 - e) * 7;
      pay.scale.setScalar(k > 0.42 ? Math.max(0.01, 1 - (k - 0.42) / 0.04) : Math.min(1, k * 14 + 0.01));
      for (const o of out) {
        const q = Math.min(1, Math.max(0, (k - 0.54 - o.i * 0.05) / 0.16));
        o.g.visible = q > 0 && k < 0.98;
        o.g.position.lerpVectors(o.a, o.b, q);
        o.g.position.y += Math.sin(q * PI) * 1.8;
        o.g.rotation.y = p.face + q * 9;
        o.g.rotation.x = q >= 1 ? 0 : q * 5;
        o.g.scale.setScalar(k > 0.9 ? Math.max(0.01, 1 - (k - 0.9) / 0.08) : 1);
      }
    });
    site('sale', 25, 54, 0.22);
  }
  // ---------------- top wallets: the hall of fame ----------------
  function people(M) {
    const G = HUE.people;
    for (let i = 0; i < 3; i += 1) M.put('marble', drum(12.4 - i * 0.55, 0.32, 56), { y: i * 0.32, tint: i % 2 ? '#fff' : '#f0e7e2' });
    M.ring(12, 10.1, (i) => {
      if (i === 0) return;
      column(M, 8.2, 0.55, 'marble', { y: 0.96 });
    });
    M.put(
      'marble',
      turned(
        [
          [9.3, 9.1],
          [10.9, 9.1],
          [10.9, 9.1],
          [10.9, 10],
          [11.2, 10.2],
          [11.2, 10.5],
          [9.3, 10.5],
          [9.3, 9.1],
        ],
        64,
        PI / 2 + 0.5,
        PI / 2 - 0.5 + TAU
      )
    );
    M.put(
      'gold',
      turned(
        [
          [10.95, 9.5],
          [10.98, 9.62],
          [10.95, 9.74],
        ],
        64,
        PI / 2 + 0.5,
        PI / 2 - 0.5 + TAU
      )
    );
    hoop(M, 9.1, 9.3, 0.05, G, 1.1, 64);
    [
      [0, 3.5, 0],
      [-3.3, 2.5, 1],
      [3.3, 1.8, 2],
    ].forEach(([x, h, k]) => {
      M.put('marble', block(3.1, h, 3.1, 0.08), { x, y: 0.96 + h / 2, z: -0.6 });
      M.put('gold', block(3.24, 0.16, 3.24, 0.03), { x, y: 0.96 + h, z: -0.6 });
      M.put('gold', drum(0.14, 0.9, 10), { x, y: 1 + h, z: -0.6 });
      M.at(x, 3 + h, -0.6, 0, () => {
        M.put('gold', new T.TorusGeometry(1.3, 0.16, 10, 40));
        W.faces.push([V(0, 0, 0.02).applyMatrix4(M.m), k]);
      });
    });
    site('people', 15, 48, 0.28);
  }
  // ---------------- our fees shared: a market under a round roof, with one part lifted ----------------
  function earn(M) {
    const G = HUE.earn;
    M.put('stone', drum(10.4, 0.4, 48));
    M.ring(12, 8.2, () => {
      M.put('stone', arched(4.24, 4.8, 0.9, 2.7, 4), { y: 0.4 });
    });
    M.put(
      'stone',
      turned(
        [
          [7.6, 5.2],
          [9, 5.2],
          [9.1, 5.5],
          [9.1, 5.7],
          [8.5, 5.9],
        ],
        56
      ),
      { tint: '#fff2dc' }
    );
    const dome = (from, to) => {
      const p = [];
      for (let i = 0; i <= 10; i += 1) {
        const a = (i / 10) * (PI / 2);
        p.push([8.5 * Math.cos(a), 5.8 + 5.4 * Math.sin(a)]);
      }
      return turned(
        p.map(([r, y]) => [Math.max(r, 0.02), y]),
        30,
        from,
        to,
        true
      );
    };
    M.put('slate', dome(PI / 2, TAU), { tint: '#c9bcec' });
    M.at(1.5, 1.7, 1.5, 0, () => {
      M.put('slate', dome(0, PI / 2), { tint: '#b9a2ff' });
      M.put('glow', new T.TorusGeometry(8.5, 0.08, 5, 24, PI / 2).rotateX(PI / 2), { y: 5.8, tint: neon(G, 1.6) });
    });
    M.put(
      'gold',
      soft(
        [
          [0.01, 0],
          [0.5, 0.2],
          [0.2, 0.6],
          [0.36, 1],
          [0.01, 1.7],
        ],
        16
      ),
      { y: 11.1 }
    );
    hoop(M, 8.9, 5.1, 0.05, G, 1, 64);
    M.ring(
      7,
      13.4,
      (i, a) => {
        if (Math.abs(a - PI) < 0.3) return;
        const c = ['#B9A2FF', '#E9E2FF', '#8FB8FF', '#F0A3B8', '#F5C869', '#62DDB0', '#E9E2FF'][i];
        for (const x of [-1.4, 1.4]) for (const z of [-0.9, 0.9]) M.put('wood', drum(0.06, 2.4, 6), { x, z });
        for (let k = 0; k < 7; k += 1)
          M.put('paint', block(0.42, 0.06, 2.6, 0.02), { x: -1.26 + k * 0.42, y: 2.55, rx: 0.22, tint: k % 2 ? c : '#F5F3EC' });
        M.put('wood', block(2.7, 0.9, 1, 0.04), { y: 0.45, z: 0.4 });
        for (let k = 0; k < 5; k += 1) M.put('gold', drum(0.17, 0.12 + (k % 3) * 0.1, 12), { x: -1 + k * 0.5, y: 0.9, z: 0.4 });
      },
      0.4,
      0.4 + TAU
    );
    site('earn', 16, 48, 0.32);
  }
  // ---------------- external apps: a gate to elsewhere ----------------
  function apps(M) {
    const G = '#9CC7FF';
    for (let i = 0; i < 3; i += 1) M.put('concrete', drum(9.4 - i * 0.7, 0.36, 48), { y: i * 0.36 });
    M.at(0, 10.2, 0, 0, () => {
      M.put('metal', new T.TorusGeometry(7.4, 0.85, 14, 72));
      M.put('steel', new T.TorusGeometry(7.4, 1.02, 8, 12), {});
      M.put('glow', new T.TorusGeometry(6.5, 0.09, 6, 80), { tint: neon(G, 1.9) });
      for (const z of [0.86, -0.86]) M.put('glow', new T.TorusGeometry(7.4, 0.05, 5, 80), { z, tint: neon(G, 1.3) });
    });
    for (const s of [-1, 1]) {
      M.put(
        'concrete',
        cut(
          shape([
            [0, 0],
            [3.4, 0],
            [1.1, 7],
            [-0.4, 7],
          ]),
          2.4,
          0.1
        ),
        { x: s * 5.4, y: 0.9, sx: s }
      );
    }
    W.portal = V(0, 10.2, 0).applyMatrix4(M.m);
    W.portalTurn = W.placeOf('apps').face;
    [
      ['#FF9B71', -9.6, 2],
      ['#62DDB0', 9.8, 3],
      ['#B9A2FF', -8.4, 11],
      ['#F5C869', 8.8, 13],
    ].forEach(([c, x, y], i) => {
      const g = new T.Group();
      const K = new W.Mason();
      K.put('gloss', block(1.6, 1.6, 1.6, 0.28), { tint: c });
      K.done(g);
      const at = V(x, y + 1, 2).applyMatrix4(M.m);
      g.position.copy(at);
      W.root.add(g);
      turnWith((t) => {
        g.position.y = at.y + Math.sin(t * 0.8 + i * 2) * 0.6;
        g.rotation.set(t * 0.3 + i, t * 0.4, 0);
      });
    });
    site('apps', 21, 52, 0.22);
  }
  // ---------------- clean up: a glasshouse, silos, and the wind ----------------
  function clean(M) {
    const G = HUE.clean;
    M.at(-5.4, 0, 2, 0, () => {
      M.put('concrete', block(9.6, 1, 17, 0.06), { y: 0.5 });
      M.put(
        'glass',
        turned(
          [
            [4.4, -8],
            [4.4, 8],
          ],
          26,
          0,
          PI
        ).rotateX(-PI / 2),
        { y: 1, scale: 14 }
      );
      for (let z = -8; z <= 8.1; z += 2) M.put('white', new T.TorusGeometry(4.46, 0.1, 5, 24, PI), { y: 1, z });
      for (let i = 1; i < 6; i += 1) {
        const a = (i / 6) * PI;
        M.put('white', block(0.1, 0.1, 16, 0), { x: Math.cos(a) * 4.46, y: 1 + Math.sin(a) * 4.46 });
      }
      M.put(
        'glass',
        cut(
          (() => {
            const s = new T.Shape();
            s.absarc(0, 0, 4.36, 0, PI);
            return s;
          })(),
          0.1
        ),
        { y: 1, z: 7.95, scale: 14 }
      );
      strip(M, 0.1, 0.1, 16, G, { x: 4.6, y: 1.1 }, 1.3);
    });
    M.at(5.6, 0, 1.4, 0, () => {
      M.put('white', block(9.6, 6, 11, 0.12), { y: 3, dim: [0, 2, 0.7] });
      M.put('paint', block(9.9, 0.5, 11.3, 0.1), { y: 6.2, tint: '#6C8F2C' });
      for (const x of [-3, 0, 3]) pane(M, x, 1.4, 5.52, 1.7, 3.2, 0, true, 'white');
      crest(M, 0, 7.9, 5.2, 2.8, G, 0, 2.4);
      for (const x of [-2.6, 2.6]) {
        M.put(
          'metal',
          turned(
            [
              [2, 0],
              [2, 9],
              [1.6, 9.8],
              [0.3, 10.6],
              [0.01, 10.6],
            ],
            28
          ),
          { x, z: -8.4 }
        );
        hoop(M, 2.03, 0, 0, G);
        M.at(x, 7.8, -8.4, 0, () => hoop(M, 2.05, 0, 0.05, G, 1.1, 28));
      }
    });
    for (const [x, z, h, k] of [
      [-13, -10, 26, 0],
      [-2, -14.5, 30, 1.4],
      [12.4, -11, 24, 2.6],
    ]) {
      M.put(
        'white',
        turned(
          [
            [0.72, 0],
            [0.32, h],
          ],
          16
        ),
        { x, z }
      );
      const g = new T.Group();
      const B = new W.Mason();
      for (let i = 0; i < 3; i += 1)
        B.put(
          'white',
          cut(
            shape([
              [-0.12, 0.3],
              [0.5, 1.6],
              [0.3, 9.4],
              [0.06, 9.8],
              [-0.1, 9.4],
            ]),
            0.12,
            0.03
          ),
          { rz: (i / 3) * TAU }
        );
      B.put(
        'white',
        soft(
          [
            [0.01, 0.8],
            [0.42, 0.5],
            [0.5, 0],
            [0.01, -0.1],
          ].reverse(),
          14
        ).rotateX(PI / 2)
      );
      B.done(g);
      g.position.copy(V(x, h, z + 0.9).applyMatrix4(M.m));
      g.rotation.order = 'YXZ';
      g.rotation.y = W.placeOf('clean').face;
      W.root.add(g);
      turnWith((t) => {
        g.rotation.z = t * (0.7 + k * 0.08) + k;
      });
      M.put('white', block(0.7, 0.7, 2, 0.1), { x, y: h, z: z - 0.1 });
    }
    site('clean', 27, 62, 0.28);
  }
  // ---------------- the wallet tracker: an observatory on its hill ----------------
  function track(M) {
    const G = HUE.track;
    M.put(
      'stone',
      turned(
        [
          [11.4, -3],
          [11.4, 0.5],
          [11.4, 0.5],
          [11.7, 0.5],
          [11.7, 0.8],
          [0.01, 0.8],
        ],
        56
      )
    );
    M.ring(30, 11.2, () =>
      M.put(
        'stone',
        turned(
          [
            [0.12, 0.8],
            [0.2, 1.1],
            [0.1, 1.5],
          ],
          8
        )
      )
    );
    M.put(
      'stone',
      turned(
        [
          [11, 1.5],
          [11.4, 1.5],
          [11.4, 1.7],
          [11, 1.7],
        ],
        56
      ),
      { tint: '#fff2dc' }
    );
    M.put('white', drum(7, 5.4, 44), { y: 0.8, dim: [0.8, 3, 0.75] });
    M.put(
      'stone',
      turned(
        [
          [7, 5.9],
          [7.5, 6],
          [7.5, 6.4],
          [7, 6.6],
        ],
        44
      ),
      { tint: '#fff2dc' }
    );
    M.ring(10, 7.02, (i) => pane(M, 0, 2.2, 0, 1, 2.5, 0, i % 3 !== 1, 'white'));
    hoop(M, 7.4, 5.7, 0.06, G, 1.2, 60);
    const g = new T.Group();
    const D = new W.Mason();
    const p = [];
    for (let i = 0; i <= 12; i += 1) {
      const a = (i / 12) * (PI / 2);
      p.push([6.9 * Math.cos(a) + 0.02, 6.9 * Math.sin(a)]);
    }
    D.put('metal', turned(p, 44, 0.16, TAU - 0.16, true), { tint: '#eef3f8' });
    for (const s of [-1, 1]) D.put('steel', new T.TorusGeometry(6.98, 0.13, 6, 24, PI / 2), { ry: s * 0.16 });
    D.put('white', new T.CylinderGeometry(1.05, 1.25, 7.4, 26).rotateZ(-PI / 2 + 0.72), { x: 4, y: 4.1 });
    D.put('steel', new T.CylinderGeometry(1.14, 1.14, 0.4, 26).rotateZ(-PI / 2 + 0.72), { x: 6.8, y: 6.5 });
    D.put('glow', new T.CircleGeometry(0.95, 26).rotateY(PI / 2).rotateZ(0.72), { x: 6.98, y: 6.68, tint: neon(G, 0.7) });
    D.done(g);
    g.position.copy(V(0, 6.5, 0).applyMatrix4(M.m));
    W.root.add(g);
    turnWith((t) => {
      g.rotation.y = -PI / 2 + Math.sin(t * 0.05) * 1.6;
    });
    M.at(9.4, 0.8, -1, 0, () => {
      M.put(
        'steel',
        turned(
          [
            [0.8, 0],
            [0.4, 0.6],
            [0.3, 4.4],
          ],
          12
        )
      );
    });
    const r = new T.Group();
    const K = new W.Mason();
    K.put(
      'white',
      soft(
        [
          [0.01, 0],
          [1.2, 0.16],
          [2.2, 0.62],
          [2.8, 1.2],
        ],
        30
      ).rotateX(PI / 2 - 0.5)
    );
    K.put('steel', block(0.08, 0.08, 1.8, 0).rotateX(0.5), { y: 0.45, z: 0.9 });
    K.put('glow', new T.SphereGeometry(0.16, 8, 6), { y: 0.9, z: 1.7, tint: neon(G, 2) });
    K.done(r);
    r.position.copy(V(9.4, 5.6, -1).applyMatrix4(M.m));
    W.root.add(r);
    turnWith((t) => {
      r.rotation.y = t * 0.7;
    });
    site('track', 17, 56, 0.2);
  }
  // ---------------- swap: a mill that turns one coin into another ----------------
  function swap(M) {
    const G = HUE.swap;
    M.put('stone', drum(8.4, 0.5, 40));
    M.put(
      'white',
      turned(
        [
          [4.7, 0.5],
          [3.3, 14.4],
        ],
        32
      ),
      { dim: [0.5, 5, 0.7] }
    );
    M.put(
      'stone',
      turned(
        [
          [5, 0.5],
          [4.9, 2.2],
          [4.55, 2.4],
        ],
        32
      )
    );
    M.put(
      'wood',
      turned(
        [
          [3.9, 6.2],
          [6, 6.6],
          [6, 6.8],
          [3.9, 6.8],
        ],
        32
      )
    );
    M.ring(18, 5.85, () => M.put('wood', block(0.12, 1.1, 0.12, 0), { y: 7.3 }));
    M.put('wood', new T.TorusGeometry(5.85, 0.07, 5, 40).rotateX(PI / 2), { y: 7.85 });
    for (const [a, y] of [
      [0, 3],
      [0.9, 9.4],
      [-0.9, 9.4],
      [2.4, 4],
      [-2.4, 9.6],
      [PI, 10.6],
    ]) {
      const r = lerp(4.7, 3.3, y / 14);
      pane(M, Math.sin(a) * r, y, Math.cos(a) * r, 0.9, 1.6, a, true, 'wood');
    }
    M.put('wood', block(1.7, 3.1, 0.3, 0.04), { y: 2, z: 4.72 });
    M.put(
      'slate',
      turned(
        [
          [3.9, 14.3],
          [3.3, 16.3],
          [1.7, 18.2],
          [0.01, 19],
        ],
        32
      )
    );
    hoop(M, 3.75, 14.2, 0.06, G, 1.3, 40);
    const g = new T.Group();
    const S = new W.Mason();
    S.put('wood', new T.CylinderGeometry(0.3, 0.3, 2.6, 12).rotateX(PI / 2), { z: -0.6 });
    for (let i = 0; i < 4; i += 1) {
      const q = (i / 4) * TAU;
      const c = [Math.cos(q), Math.sin(q)];
      void c;
      S.at(0, 0, 0, 0, () => {
        const put = (mat, geo, o) => S.put(mat, geo.clone().translate(o.x || 0, o.y || 0, o.z || 0), { rz: q, tint: o.tint });
        put('wood', block(0.24, 10.4, 0.2, 0.03), { y: 5.2 });
        for (let k = 0; k < 10; k += 1) put('wood', block(1.8, 0.07, 0.07, 0), { x: 0.95, y: 1.8 + k * 0.92 });
        put('wood', block(0.07, 8.6, 0.07, 0), { x: 1.86, y: 6 });
        put('paint', block(1.68, 8.4, 0.05, 0), { x: 0.98, y: 6, z: -0.06, tint: i % 2 ? '#E9F7F3' : '#9BE7D8' });
      });
      S.put('gold', new T.CylinderGeometry(0.95, 0.95, 0.2, 28).rotateX(PI / 2), { x: -Math.sin(q) * 10.8, y: Math.cos(q) * 10.8 });
    }
    S.put(
      'gold',
      soft(
        [
          [0.01, 0.6],
          [0.5, 0.3],
          [0.6, 0],
          [0.01, -0.1],
        ].reverse(),
        18
      ).rotateX(PI / 2),
      { z: 0.3 }
    );
    S.done(g);
    const p = W.placeOf('swap');
    g.position.copy(V(0, 15.2, 5).applyMatrix4(M.m));
    g.rotation.order = 'YXZ';
    g.rotation.y = p.face;
    g.rotation.x = -0.08;
    W.root.add(g);
    turnWith((t) => {
      g.rotation.z = -t * 0.42;
    });
    site('swap', 27, 54, 0.22);
  }
  // ---------------- the harbour: send and receive ----------------
  function harbour(M) {
    const G = HUE.harbour;
    const quay = (x, z, w, d) => {
      M.put('dark', block(w, 6, d, 0.12), { x, y: -2.72, z, dim: [-3, 0, 0.5] });
      M.put('stone', block(w + 0.4, 0.4, d + 0.4, 0.08), { x, y: 0.2, z, tint: '#f6e7cb' });
    };
    quay(0, 13, 44, 9);
    quay(-19.4, 24, 6, 26);
    quay(19.4, 22, 6, 22);
    M.at(0, 0, 31, 0, () => {
      M.put('wood', block(6, 0.34, 28, 0.03), { y: 0.1 });
      M.put('wood', block(19, 0.34, 6, 0.03), { y: 0.1, z: 15 });
      for (let z = -12; z <= 17; z += 4.1) for (const x of [-2.7, 2.7]) M.put('bark', drum(0.24, 6.4, 8), { x, y: -5.2, z });
      for (const x of [-9, -5, 5, 9]) for (const z of [12.6, 17.4]) M.put('bark', drum(0.24, 6.4, 8), { x, y: -5.2, z });
      for (let z = -10; z <= 16; z += 5.2)
        for (const x of [-2.75, 2.75]) {
          M.put('steel', drum(0.07, 2.5, 6), { x, y: 0.2, z });
          W.lamps.push([...V(x, 2.95, z).applyMatrix4(M.m).toArray(), 0.6]);
        }
    });
    M.at(-13.4, 0.4, 10.4, 0.0, () => {
      M.put('stone', block(13, 5.2, 5.4, 0.06), { y: 2.6, dim: [0, 2, 0.7] });
      for (const x of [-4.4, -1.5, 1.5, 4.4]) {
        M.put('lit', cut(leaf(1.9, 3.5), 0.16), { x, y: 0.2, z: 2.72 });
        M.put('stone', arched(2.9, 4.4, 0.3, 1.9, 3.7, 0.03), { x, z: 2.8, tint: '#fff2dc' });
      }
      M.at(0, 5.2, 0, PI / 2, () => roof(M, 5.4, 13, 2.2, 'tile', 'stone', 0));
    });
    M.at(12.8, 0.4, 11, 0, () => {
      [
        ['#7FA8E8', 0, 0, 0],
        ['#62DDB0', 0, 1.3, 0],
        ['#F5C869', 3.4, 0, 0.1],
        ['#FF9B71', -3.4, 0, 0],
        ['#B9A2FF', -3.3, 1.3, 0.05],
        ['#E8EAED', 3.4, 1.3, 0],
        ['#8FB8FF', 0.1, 2.6, 0],
      ].forEach(([c, x, y, a]) => {
        M.put('paint', block(3.1, 1.24, 1.4, 0.04), { x, y: y + 0.64, ry: a, tint: c });
        for (let k = -1.3; k < 1.4; k += 0.32)
          M.put('paint', block(0.1, 1.1, 1.46, 0), { x: x + k, y: y + 0.64, ry: a, tint: new T.Color(c).multiplyScalar(0.72) });
      });
    });
    // the crane
    M.at(20, 0.4, 25, 0.5, () => {
      for (const [x, z] of [
        [-2, -2],
        [2, -2],
        [2, 2],
        [-2, 2],
      ])
        M.put('paint', block(0.44, 9, 0.44, 0.03), { x, y: 4.5, z, tint: '#F5C869' });
      M.put('paint', block(5, 0.6, 5, 0.05), { y: 9, tint: '#F5C869' });
      M.put('white', block(2.4, 2.2, 2.6, 0.1), { y: 10.4 });
      M.put('lit', block(2.5, 0.9, 1.6, 0.02), { y: 10.8, z: 0.2 });
      M.put('paint', block(0.7, 0.9, 18, 0.04), { y: 12, z: 5, tint: '#F5C869' });
      M.put('steel', block(1.6, 1.6, 2, 0.08), { y: 11.8, z: -4.4 });
      M.put('steel', block(0.05, 7, 0.05, 0), { y: 8.2, z: 12 });
      M.put('paint', block(3, 1.24, 1.4, 0.04), { y: 4.4, z: 12, tint: '#7CD3F0' });
    });
    // the lighthouse, at the end of its quay
    M.at(-19.4, 0.4, 33.6, 0, () => {
      M.put(
        'stone',
        turned(
          [
            [3.3, 0],
            [3.1, 1.6],
            [2.9, 1.8],
          ],
          28
        )
      );
      for (let i = 0; i < 6; i += 1) {
        const r0 = lerp(2.5, 1.65, i / 6);
        const r1 = lerp(2.5, 1.65, (i + 1) / 6);
        M.put(
          'white',
          turned(
            [
              [r0, 1.6 + i * 2.6],
              [r1, 1.6 + (i + 1) * 2.6],
            ],
            28
          ),
          { tint: i % 2 ? '#7FA8E8' : '#ffffff' }
        );
      }
      M.put(
        'steel',
        turned(
          [
            [1.6, 17.2],
            [2.6, 17.4],
            [2.6, 17.7],
            [1.2, 17.7],
          ],
          28
        )
      );
      M.ring(12, 2.45, () => M.put('steel', drum(0.04, 0.9, 5), { y: 17.7 }));
      M.put('steel', new T.TorusGeometry(2.45, 0.05, 5, 32).rotateX(PI / 2), { y: 18.6 });
      M.put('lit', drum(1.15, 2.4, 20), { y: 17.7 });
      M.ring(8, 1.2, () => M.put('steel', block(0.08, 2.4, 0.08, 0), { y: 18.9 }));
      M.put(
        'paint',
        turned(
          [
            [1.7, 20.1],
            [1.2, 21],
            [0.3, 21.8],
            [0.01, 22.6],
          ],
          24
        ),
        { tint: '#4B6FA8' }
      );
      W.beamAt = V(0, 18.9, 0).applyMatrix4(M.m);
    });
    M.at(0, 0.4, 15.4, 0, () => {
      for (const s of [-1, 1]) M.put('stone', block(1, 5.6, 1, 0.08), { x: s * 4, y: 2.8 });
      M.put('wood', block(10, 0.7, 0.8, 0.06), { y: 5.9 });
      crest(M, 0, 7.7, 0, 2.9, G, 0, 2.6);
    });
    site('harbour', 26, 74, 0.26);
  }
  // ---------------- the bank of $FORT, the money of the town ----------------
  function bank(M) {
    const G = HUE.bank;
    for (let i = 0; i < 3; i += 1) M.put('marble', drum(9.8 - i * 0.6, 0.34, 56), { y: i * 0.34, tint: i % 2 ? '#fff' : '#f3ead6' });
    M.put('marble', drum(6.3, 7.6, 48), { y: 1, tint: '#fbf6ea' });
    M.ring(14, 7.5, (i) => {
      if (i) column(M, 6.9, 0.46, 'marble', { y: 1 });
    });
    M.put(
      'marble',
      turned(
        [
          [6.2, 7.9],
          [8.2, 7.9],
          [8.2, 7.9],
          [8.2, 8.8],
          [8.55, 9],
          [8.55, 9.3],
          [6.2, 9.4],
        ],
        64
      )
    );
    M.put(
      'gold',
      turned(
        [
          [8.25, 8.2],
          [8.3, 8.35],
          [8.25, 8.5],
        ],
        64
      )
    );
    M.ring(26, 8.1, () => M.put('marble', block(0.7, 0.8, 0.5, 0.05), { y: 9.75 }));
    hoop(M, 7.9, 7.85, 0.06, G, 1.3, 72);
    const p = [];
    for (let i = 0; i <= 12; i += 1) {
      const a = (i / 12) * 1.36;
      p.push([6.1 * Math.cos(a), 9.4 + 5.2 * Math.sin(a)]);
    }
    M.put('gold', turned(p, 48, 0, TAU, true));
    M.ring(12, 0, () => M.put('gold', new T.TorusGeometry(6.16, 0.09, 5, 18, 1.36), { y: 9.4, sy: 0.853 }));
    M.put(
      'marble',
      turned(
        [
          [1.7, 14.2],
          [1.7, 14.9],
          [1.3, 15.2],
          [0.01, 15.3],
        ],
        28
      )
    );
    M.put('steel', arched(4.6, 6.4, 0.7, 2.6, 4.7, 0.05), { y: 1, z: 6.3, tint: '#d8b36a' });
    M.put('lit', cut(leaf(2.6, 4.7), 0.2), { y: 1, z: 6.2 });
    W.board(M, 'fort', 6.2, 1.5, 620, 150, { y: 8.55 + 1.9, z: 8.35 });
    M.put('steel', block(6.6, 1.9, 0.3, 0.06), { y: 10.45, z: 8.15 });
    steps(M, 6, 3, 0.34, 0.6, 'marble', 8.4);
    const r = random(12);
    for (const s of [-1, 1])
      for (let i = 0; i < 26; i += 1) {
        const a = r() * TAU;
        const q = r() * 1.5;
        const h = 0.1 + r() * (1.7 - q);
        M.put('stack', drum(0.36, Math.max(0.1, h), 18), { x: s * 5.6 + Math.sin(a) * q, y: 0.34, z: 8.6 + Math.cos(a) * q });
      }
    W.coinAt = V(0, 18.9, 0).applyMatrix4(M.m);
    site('bank', 24, 50, 0.24);
  }
  // ---------------- questions: a small house where one is answered ----------------
  function info(M) {
    const G = HUE.info;
    M.put('stone', drum(5, 0.35, 32));
    M.ring(
      8,
      3.1,
      () => {
        M.put('wood', block(0.2, 3, 0.2, 0.03), { y: 1.85 });
      },
      PI / 8,
      PI / 8 + TAU
    );
    M.put('white', prism(oct(5.6, 5.6, 1.64), 1.1), { y: 0.35 });
    M.put('lit', prism(oct(4.8, 4.8, 1.4), 1.9), { y: 1.45 });
    M.put(
      'slate',
      turned(
        [
          [4.3, 3.2],
          [2, 4.7],
          [0.3, 5.7],
          [0.01, 5.8],
        ],
        8
      ),
      { tint: '#cfe0f4' }
    );
    M.put('gold', new T.SphereGeometry(0.22, 12, 8), { y: 6 });
    hoop(M, 3.9, 3.2, 0.04, G, 1.1, 40);
    site('info', 9, 34, 0.28);
  }

  // ---------------- the houses of the people ----------------
  function houses(M, fine) {
    const r = random(414);
    let n = 0;
    W.taken = [];
    const all = [];
    /* what is decided first, then built side by side: the houses of one quarter are one mesh */ for (
      let k = 0;
      k < 2600 && n < (fine ? 92 : 58);
      k += 1
    ) {
      const a = r() * TAU;
      const q = 52 + r() * 92;
      const x = Math.cos(a) * q;
      const z = Math.sin(a) * q;
      const road = W.roadAt(x, z);
      if (
        road < 5 ||
        road > 11 ||
        W.shoreAt(x, z) < 20 ||
        W.padAt(x, z) < 7 ||
        W.taken.some(([u, v, w]) => Math.hypot(x - u, z - v) < w + 7.4)
      )
        continue;
      const h = W.height(x, z);
      if (Math.abs(W.height(x + 3, z) - h) > 1 || Math.abs(W.height(x, z + 3) - h) > 1) continue;
      n += 1;
      W.taken.push([x, z, 5.4]);
      const e = 1.2;
      const gx = W.roadAt(x + e, z) - W.roadAt(x - e, z);
      const gz = W.roadAt(x, z + e) - W.roadAt(x, z - e);
      const w = 5.4 + r() * 2.6;
      const d = 5 + r() * 1.6;
      const two = r() < 0.5;
      const H = two ? 5.6 : 3.3;
      const wall = r() < 0.62 ? 'lime' : 'stone';
      const tint = ['#ffffff', '#fbeedd', '#f4e3cf', '#e9eef2', '#f6dccb'][Math.floor(r() * 5)];
      const top = r() < 0.72 ? 'tile' : 'slate';
      const lit = [];
      for (let i = 0; i < 2; i += 1) {
        lit[i * 3] = r() < 0.8;
        if (two) lit[i * 3 + 1] = r() < 0.6;
        lit[i * 3 + 2] = r() < 0.7;
      }
      if (two) lit[6] = r() < 0.6;
      all.push([
        Math.floor((Math.atan2(z, x) / TAU + 0.5) * 7.999),
        () => {
          M.base = h;
          M.at(x, h - 0.25, z, Math.atan2(-gx, -gz), () => {
            M.put('dark', block(w + 0.4, 0.9, d + 0.4, 0.08), { y: 0.35 });
            M.put(wall, block(w, H, d, 0.05), { y: 0.5 + H / 2, tint, dim: [0.4, 2.6, 0.72] });
            M.at(0, 0.5 + H, 0, PI / 2, () => {
              roof(M, d, w, d * 0.42, top, wall, 0, 0.5);
            });
            M.put('stone', block(0.8, 2.2, 0.8, 0.05), { x: w * 0.3, y: H + d * 0.32 + 0.6, z: -d * 0.16 });
            M.put('wood', cut(leaf(1.05, 2.15), 0.14), { y: 0.55, z: d / 2 + 0.04 });
            M.put('stone', block(1.7, 0.24, 0.9, 0.03), { y: 0.46, z: d / 2 + 0.4 });
            for (const [i, s] of [-1, 1].entries()) {
              pane(M, s * w * 0.31, 1.45, d / 2, 0.85, 1.15, 0, lit[i * 3], 'wood');
              if (two) pane(M, s * w * 0.31, 4, d / 2, 0.85, 1.15, 0, lit[i * 3 + 1], 'wood');
              pane(M, (s * w) / 2, 1.5, 0, 0.85, 1.15, (s * PI) / 2, lit[i * 3 + 2], 'wood');
            }
            if (two) pane(M, 0, 4, d / 2, 0.85, 1.15, 0, lit[6], 'wood');
          });
        },
      ]);
    }
    for (let q = 0; q < 8; q += 1) {
      M.next(`houses ${q}`);
      for (const [k, f] of all) if (k === q) f();
    }
  }
  /** lamps along the roads */
  function lamps() {
    const put = (x, z) => {
      if (W.padAt(x, z) < 1.5 || W.shoreAt(x, z) < 5) return;
      const h = W.height(x, z);
      W.posts.push([x, h, z]);
      W.lamps.push([x, h + 4.05, z, 1]);
    };
    for (const [cx, cz, r, w] of W.roads.circles) {
      const n = Math.floor((TAU * r) / 13);
      for (let i = 0; i < n; i += 1) {
        const a = (i / n) * TAU;
        const q = r + (i % 2 ? 1 : -1) * (w + 0.8);
        put(cx + Math.cos(a) * q, cz + Math.sin(a) * q);
      }
    }
    for (const [a, b, c, e, w] of W.roads.lines) {
      const L = Math.hypot(c - a, e - b);
      const ux = (c - a) / L;
      const uz = (e - b) / L;
      for (let s = 6, i = 0; s < L - 5; s += 11, i += 1) {
        const k = (i % 2 ? 1 : -1) * (w + 0.8);
        put(a + ux * s - uz * k, b + uz * s + ux * k);
      }
    }
  }

  // ---------------- all of it ----------------
  /** things of light that the walls carry, and that live: they are made here, filled by life.js */
  async function town(scene, fine, rest = () => null, told = () => {}) {
    W.root = scene;
    W.flags = [];
    W.crests = [];
    W.lamps = [];
    W.posts = [];
    W.dials = [];
    W.faces = [];
    W.pools = [];
    W.boards = [];
    W.badges = {};
    W.bourse = null;
    W.board = (M, key, w, h, px, py, o) => {
      const m = new T.Matrix4().multiplyMatrices(M.m, new T.Matrix4().makeTranslation(o.x || 0, o.y || 0, o.z || 0));
      W.boards.push({ key, w, h, px, py, m });
    };
    W.pool = (r, y, M) => W.pools.push([V(0, y, 0).applyMatrix4(M.m), r]);
    W.ribbon = (M, w, d, h, y) => {
      W.ribbonAt = { m: M.m.clone(), w, d, h, y };
    };
    W.badge = (parent, key, r, o) => {
      W.badges[key] = { parent, r, o };
    };
    const M = new W.Mason();
    const all = {
      fort,
      trade,
      ...(document.querySelector('.wd-pin[data-k="perps"]') ? { perps } : {}),
      launch,
      sale,
      bet,
      opps,
      vault,
      lock,
      pact,
      pocket,
      post,
      people,
      earn,
      apps,
      clean,
      track,
      swap,
      harbour,
      info,
      bank,
    };
    let i = 0;
    for (const [k, f] of Object.entries(all)) {
      const p = W.placeOf(k);
      W.building = k;
      M.next(k);
      M.base = p.h;
      M.at(p.x, p.h, p.z, p.face, () => f(M));
      i += 1;
      told(i / 24);
      await rest();
    }
    houses(M, fine);
    await rest();
    lamps();
    await rest();
    W.walls = M.done(scene, {}, { still: true });
    W.triangles = M.n;
    return W.walls;
  }
  W.town = town;
})();
