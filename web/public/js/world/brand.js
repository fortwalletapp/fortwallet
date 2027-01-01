'use strict';
// The 3D world: the colours of the town. The shield of Fort Wallet and $FORT are everywhere one looks: on the lamps, in the pavement, on the tram, the sails, two balloons, a plane that pulls
// its banner, large boards at the side of the road, and at night two hundred small lights in the sky that draw them. From the sky (the map), their names turn around the island.
// Everything is drawn here, once: no file to load but the logo.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, lerp, random, V, block, soft, drum } = W;
  const PI = Math.PI;
  const D = (W.dressing = {});
  const FONT = '"Manrope","Inter",system-ui,sans-serif';
  const NAVY = '#152234';
  const CREAM = '#F3EBD8';
  const GOLD = '#E9B95C';
  const COIN = '$FORT';
  const { sheet, picture } = W;
  const every = (f) => W.moving.push(f);
  const night = () => (W.hourNow ? W.hourNow.night : 0);
  /** the logo, in one colour */
  const stamp = async (hex, size = 512) => {
    const i = await picture('/img/logo.svg');
    const s = sheet(size, size);
    if (!i) return s.c;
    s.g.drawImage(i, 0, 0, size, size);
    s.g.globalCompositeOperation = 'source-in';
    s.g.fillStyle = hex;
    s.g.fillRect(0, 0, size, size);
    return s.c;
  };
  const gold = (g, y0, y1) => {
    const a = g.createLinearGradient(0, y0, 0, y1);
    a.addColorStop(0, '#FFEFC4');
    a.addColorStop(0.5, '#EDBE62');
    a.addColorStop(1, '#C48C33');
    return a;
  };
  const follow = (geo, mat, n, scene, shadow = false) => {
    const m = new T.InstancedMesh(geo, mat, n);
    m.frustumCulled = false;
    scene.add(m);
    if (shadow) W.casts(m, true, W.shadeOf.many);
    return m;
  };

  // ---------------- the banners of the lamps ----------------
  function banners(scene) {
    const s = sheet(1024, 512);
    const { g } = s;
    const cell = (i, back, draw) => {
      g.save();
      g.translate(i * 256, 0);
      g.beginPath();
      g.moveTo(6, 0);
      g.lineTo(250, 0);
      g.lineTo(250, 508);
      g.lineTo(128, 446);
      g.lineTo(6, 508);
      g.closePath();
      g.clip();
      g.fillStyle = back;
      g.fillRect(0, 0, 256, 512);
      g.strokeStyle = 'rgba(233,185,92,.9)';
      g.lineWidth = 7;
      g.strokeRect(17, 12, 222, 560);
      draw();
      g.restore();
    };
    const up = (text, size, hex, x = 128, y = 300) => {
      g.save();
      g.translate(x, y);
      g.rotate(-PI / 2);
      g.font = `800 ${size}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = hex;
      g.fillText(text, 0, 4);
      g.restore();
    };
    const paint = (light, dark) => {
      g.clearRect(0, 0, 1024, 512);
      const navy = g.createLinearGradient(0, 0, 0, 512);
      navy.addColorStop(0, '#22364F');
      navy.addColorStop(1, '#101A28');
      cell(0, navy, () => {
        if (light) g.drawImage(light, 44, 40, 168, 168);
        up('FORT WALLET', 44, CREAM, 128, 326);
      });
      cell(1, gold(g, 0, 512), () => {
        up(COIN, 132, '#33220A', 128, 232);
      });
      cell(2, CREAM, () => {
        if (dark) g.drawImage(dark, 34, 96, 188, 188);
        g.font = `800 46px ${FONT}`;
        g.textAlign = 'center';
        g.fillStyle = NAVY;
        g.fillText('FORT', 128, 356);
      });
      cell(3, navy, () => {
        up(COIN, 112, '#F4CB78', 128, 232);
      });
      s.done();
    };
    paint();
    Promise.all([stamp(CREAM), stamp(NAVY)]).then((l) => paint(...l));
    const l = [];
    W.posts.forEach(([x, h, z], i) => {
      if (i % 5 === 1 || i % 5 === 3) return;
      let best = null;
      for (const [cx, cz, r] of W.roads.circles) {
        const dx = x - cx;
        const dz = z - cz;
        const q = Math.hypot(dx, dz) || 1;
        const d = Math.abs(q - r);
        if (!best || d < best[0]) best = [d, Math.sign(q - r) * (dx / q), Math.sign(q - r) * (dz / q)];
      }
      for (const [a, b, c, e] of W.roads.lines) {
        const ux = c - a;
        const uz = e - b;
        const t = clamp(((x - a) * ux + (z - b) * uz) / (ux * ux + uz * uz));
        const dx = x - a - ux * t;
        const dz = z - b - uz * t;
        const d = Math.hypot(dx, dz) || 1;
        if (d < best[0]) best = [d, dx / d, dz / d];
      }
      l.push([x, h, z, Math.atan2(-best[2], best[1]), l.length % 4]);
    });
    const geo = new T.PlaneGeometry(0.86, 1.86, 3, 8);
    geo.translate(0.56, 2.36, 0);
    const kind = new T.InstancedBufferAttribute(new Float32Array(l.map((x) => x[4])), 1);
    geo.setAttribute('kind', kind);
    const m = W.paper({
      map: s.t,
      emissive: new T.Color(1, 0.86, 0.66),
      side: T.DoubleSide,
      roughness: 0.82,
      alphaTest: 0.5,
      rise: 3.6,
      vhead: 'attribute float kind;',
      move: 'vU = vec2((uv.x + kind) / 4., uv.y); { float k = (3.29 - p.y) / 1.86; p.z += sin(k * 3.4 - uTime * 2.7 + o + p.x) * k * .11; }',
      pick: 'if (!gl_FrontFacing) q.x = (floor(q.x * 4.) * 2. + 1.) / 4. - q.x;' /* the words are right on both sides */,
    });
    every(() => {
      m.emissiveIntensity = night() * 0.42;
    });
    const mesh = follow(geo, m, l.length, scene, true);
    const arm = follow(new W.Mason().put('gold', block(0.98, 0.045, 0.045, 0)).geo(), W.wallMany, l.length, scene);
    const o = new T.Object3D();
    l.forEach(([x, h, z, a], i) => {
      o.position.set(x, h, z);
      o.rotation.set(0, a, 0);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      o.translateX(0.5);
      o.position.y += 3.31;
      o.updateMatrix();
      arm.setMatrixAt(i, o.matrix);
    });
  }

  // ---------------- in the pavement ----------------
  const around = (g, text, r, size, hex, from = 0) => {
    g.font = `800 ${size}px ${FONT}`;
    g.fillStyle = hex;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const all = [...text];
    const wide = all.map((c) => g.measureText(c).width + size * 0.09);
    const sum = wide.reduce((a, b) => a + b, 0);
    const k = TAU / Math.max(sum / r, 0.001);
    let a = from;
    all.forEach((c, i) => {
      const w = (wide[i] / r) * k;
      a += w / 2;
      g.save();
      g.translate(512 + Math.sin(a) * r, 512 - Math.cos(a) * r);
      g.rotate(a);
      g.fillText(c, 0, 0);
      g.restore();
      a += w / 2;
    });
  };
  function pavement(scene) {
    const kinds = [sheet(1024, 1024), sheet(1024, 1024)];
    const disc = (g, a, b) => {
      g.clearRect(0, 0, 1024, 1024);
      g.fillStyle = a;
      g.beginPath();
      g.arc(512, 512, 506, 0, TAU);
      g.fill();
      g.lineWidth = 16;
      g.strokeStyle = b;
      for (const r of [494, 352]) {
        g.beginPath();
        g.arc(512, 512, r, 0, TAU);
        g.stroke();
      }
      const n = W.fine ? 2600 : 900;
      const r = random(5);
      for (let i = 0; i < n; i += 1) {
        const t = r() * TAU;
        const q = Math.sqrt(r()) * 500;
        g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${0.05 * r()})`;
        g.fillRect(512 + Math.cos(t) * q, 512 + Math.sin(t) * q, 3 + r() * 22, 3 + r() * 10);
      }
    };
    const paint = (light, dark) => {
      {
        const { g } = kinds[0];
        disc(g, '#24354B', '#D9AE5E');
        around(g, 'FORT WALLET  •  YOUR KEYS, YOUR RULES  •  ', 423, 80, '#EFDDB4');
        if (light) g.drawImage(light, 250, 246, 524, 524);
      }
      {
        const { g } = kinds[1];
        disc(g, '#C8993F', '#5B3E12');
        around(g, 'FORT CITY  •  FORT WALLET  •  FORT CITY  •  FORT WALLET  •  ', 423, 62, '#3C280A');
        g.font = `800 178px ${FONT}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = '#3C280A';
        g.fillText(COIN, 512, 526);
        if (dark) {
          /* the shield is on the other ones */
        }
      }
      for (const k of kinds) k.done();
    };
    paint();
    Promise.all([stamp('#EFDDB4'), null]).then((l) => paint(...l));
    const at = [[0, 100.5, 5.6, 0]];
    for (let i = 1; i < 8; i += 1) {
      const a = PI / 2 + (i / 8) * TAU;
      at.push([Math.cos(a) * 100, Math.sin(a) * 100, 3, i % 2]);
    }
    for (let i = 0; i < 6; i += 1) {
      const a = PI / 2 + ((i + 0.5) / 6) * TAU;
      at.push([Math.cos(a) * 46, Math.sin(a) * 46, 2.8, (i + 1) % 2]);
    }
    for (const k of [0, 1]) {
      const p = [];
      const uv = [];
      const idx = [];
      for (const [cx, cz, r, kind] of at) {
        if (kind !== k) continue;
        const R = r > 4 ? 10 : 6;
        const N = r > 4 ? 56 : 36;
        const b = p.length / 3;
        const turn = Math.atan2(cx, cz);
        for (let i = 0; i <= R; i += 1)
          for (let j = 0; j <= N; j += 1) {
            const a = (j / N) * TAU;
            const q = (i / R) * r;
            const x = cx + Math.cos(a) * q;
            const z = cz + Math.sin(a) * q;
            p.push(x, W.groundAt(x, z) + 0.05, z);
            const u = (Math.cos(a) * i) / R;
            const v = (Math.sin(a) * i) / R;
            const c = Math.cos(turn);
            const s = Math.sin(turn);
            uv.push(0.5 + (u * c - v * s) * 0.5, 0.5 - (u * s + v * c) * 0.5);
          }
        for (let i = 0; i < R; i += 1)
          for (let j = 0; j < N; j += 1) {
            const q = b + i * (N + 1) + j;
            idx.push(q, q + 1, q + N + 1, q + 1, q + N + 2, q + N + 1);
          }
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = W.paper({
        map: kinds[k].t,
        transparent: true,
        depthWrite: false,
        roughness: k ? 0.42 : 0.6,
        metalness: k ? 0.55 : 0.12,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -6,
        side: T.DoubleSide,
        rise: 0,
      });
      const mesh = new T.Mesh(g, m);
      mesh.renderOrder = 1;
      scene.add(mesh);
    }
  }

  // ---------------- on what moves ----------------
  /** the sides and the roof of the tram: one more part for each car (life.js moves them) */
  D.tram = (scene, n) => {
    const s = sheet(1024, 256);
    const { g } = s;
    const paint = (light, dark) => {
      g.fillStyle = '#1E3350';
      g.fillRect(0, 0, 1024, 80);
      g.textBaseline = 'middle';
      g.font = `800 60px ${FONT}`;
      g.textAlign = 'left';
      g.fillStyle = CREAM;
      if (light) g.drawImage(light, 20, 4, 72, 72);
      g.fillText('FORT WALLET', 104, 43);
      g.fillStyle = '#F4CB78';
      g.textAlign = 'right';
      g.fillText(COIN, 1000, 43);
      g.fillStyle = '#E9EEF4';
      g.fillRect(0, 88, 1024, 168);
      g.fillStyle = NAVY;
      g.font = `800 132px ${FONT}`;
      g.textAlign = 'center';
      g.fillText(COIN, 560, 178);
      if (dark) g.drawImage(dark, 176, 104, 140, 140);
      s.done();
    };
    paint();
    Promise.all([stamp(CREAM, 128), stamp(NAVY, 256)]).then((l) => paint(...l));
    const p = [];
    const nn = [];
    const uv = [];
    const idx = [];
    const quad = (pts, no, u0, v0, u1, v1) => {
      const b = p.length / 3;
      pts.forEach((q, i) => {
        p.push(...q);
        nn.push(...no);
        uv.push(i === 0 || i === 3 ? u0 : u1, i < 2 ? v0 : v1);
      });
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    const v = 1 - 80 / 256;
    for (const q of [1, -1])
      quad(
        [
          [q * 1.181, 0.78, q * 3.2],
          [q * 1.181, 0.78, -q * 3.2],
          [q * 1.181, 1.24, -q * 3.2],
          [q * 1.181, 1.24, q * 3.2],
        ],
        [q, 0, 0],
        0,
        v,
        1,
        1
      );
    quad(
      [
        [0.85, 2.765, 3.1],
        [0.85, 2.765, -3.1],
        [-0.85, 2.765, -3.1],
        [-0.85, 2.765, 3.1],
      ],
      [0, 1, 0],
      0,
      0,
      1,
      1 - 88 / 256
    );
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(nn, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const m = W.paper({ map: s.t, roughness: 0.35 });
    every(() => {
      m.emissiveIntensity = night() * 0.5;
    });
    return follow(geo, m, n, scene);
  };
  /** the shield on the sails */
  D.sails = (scene, n) => {
    const s = sheet(256, 256);
    stamp('#22384F', 256).then((c) => {
      s.g.drawImage(c, 0, 0);
      s.done();
    });
    const a = new T.PlaneGeometry(2.3, 2.3);
    const p = [];
    const u = [];
    const nn = [];
    const idx = [];
    for (const q of [1, -1]) {
      const b = p.length / 3;
      const at = a.attributes;
      for (let i = 0; i < 4; i += 1) {
        p.push(at.position.getX(i) * q - 0.72, at.position.getY(i) + 4.6, q * 0.09);
        u.push(at.uv.getX(i), at.uv.getY(i));
        nn.push(0, 0, q);
      }
      for (const i of a.index.array) idx.push(b + i);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(nn, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(u, 2));
    geo.setIndex(idx);
    return follow(
      geo,
      W.paper({ map: s.t, transparent: true, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1, rise: 6 }),
      n,
      scene
    );
  };

  // ---------------- in the air ----------------
  function balloons(scene) {
    const skin = W.life.envelope();
    const make = (back, stripe, draw) => {
      const K = W.fine ? 1 : 0.5;
      const s = sheet(2048 * K, 1024 * K);
      const { g } = s;
      g.scale(K, K);
      const paint = (l) => {
        for (let k = 0; k < 24; k += 1) {
          g.fillStyle = k % 2 ? back : stripe;
          g.fillRect((k / 24) * 2048, 0, 87, 1024);
        }
        g.fillStyle = GOLD;
        g.fillRect(0, 800, 2048, 26);
        g.fillRect(0, 214, 2048, 16);
        for (let i = 0; i < 4; i += 1) {
          g.save();
          g.translate(256 + i * 512, 0);
          g.scale(0.74, 1);
          draw(g, l, i);
          g.restore();
        }
        s.done();
      };
      paint(null);
      stamp(back === NAVY ? '#F4CB78' : '#2B1C06').then(paint);
      s.t.wrapS = T.RepeatWrapping;
      const o = new T.Group();
      const m = W.paper({ map: s.t, roughness: 0.55, side: T.DoubleSide, emissive: new T.Color(1, 0.66, 0.36), rise: 20 });
      const b = new T.Mesh(skin, m);
      W.casts(b, false, W.shadeOf.one);
      o.add(b);
      const M = new W.Mason();
      M.put('wood', block(0.36, 0.26, 0.36, 0.04), { y: -1.86 });
      for (const [x, z] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ])
        M.put('steel', new T.CylinderGeometry(0.008, 0.008, 0.52, 4), { x: x * 0.17, y: -1.5, z: z * 0.17 });
      M.done(o, {}, { shadow: false });
      const f = new T.Sprite(
        new T.SpriteMaterial({
          map: W.halo,
          color: new T.Color(6, 2.6, 0.7),
          blending: T.AdditiveBlending,
          depthWrite: false,
          transparent: true,
        })
      );
      f.position.y = -1.42;
      o.add(f);
      scene.add(o);
      return { o, m, f };
    };
    const l = [
      make(NAVY, '#1D3049', (g, logo, i) => {
        if (logo) g.drawImage(logo, -190, 270, 380, 380);
        g.font = `800 78px ${FONT}`;
        g.textAlign = 'center';
        g.fillStyle = CREAM;
        g.fillText(i % 2 ? 'FORT CITY' : 'FORT WALLET', 0, 748, 600);
      }),
      make('#E3AE4E', '#F4D28C', (g, logo) => {
        g.font = `800 218px ${FONT}`;
        g.textAlign = 'center';
        g.fillStyle = '#2B1C06';
        g.fillText(COIN, 0, 560, 640);
        if (logo) g.drawImage(logo, -62, 626, 124, 124);
      }),
    ];
    every((t) =>
      l.forEach(({ o, m, f }, i) => {
        const a = t * (i ? -0.011 : 0.014) + (i ? 3.5 : 0.95);
        const R = i ? 78 : 96;
        o.position.set(Math.cos(a) * R, (i ? 43 : 54) + Math.sin(t * 0.23 + i * 2) * 4, Math.sin(a) * R * 0.74 - (i ? 20 : 34));
        o.rotation.set(0, t * (i ? 0.07 : -0.055) + i, Math.sin(t * 0.5 + i) * 0.02);
        o.scale.setScalar(i ? 7 : 8.2);
        const k = Math.max(0, Math.sin(t * 0.8 + i * 2)) ** 3;
        f.material.opacity = k;
        f.scale.set(0.3 + k * 0.2, 0.5 + k * 0.4, 1);
        m.emissiveIntensity = night() * (0.2 + k * 0.9);
      })
    );
  }
  /** a small plane, and the words that it pulls */
  function plane(scene) {
    const o = new T.Group();
    const M = new W.Mason();
    M.put(
      'gloss',
      soft(
        [
          [0.02, -3],
          [0.34, -2.2],
          [0.62, 0.2],
          [0.6, 1.7],
          [0.36, 2.3],
          [0.02, 2.4],
        ],
        18
      ).rotateX(PI / 2),
      { tint: '#F4F6F8' }
    );
    M.put('gloss', block(9.4, 0.12, 1.35, 0.05), { y: 0.42, z: 0.75, tint: '#1E3350' });
    M.put('gloss', block(3.2, 0.1, 0.8, 0.04), { y: 0.12, z: -2.6, tint: '#1E3350' });
    M.put('gloss', block(0.1, 1.3, 0.9, 0.04), { y: 0.7, z: -2.6, tint: '#E9B95C' });
    M.put('lit', block(0.62, 0.5, 1, 0.14), { y: 0.62, z: 0.9 });
    M.put('steel', drum(0.02, 7, 5).rotateX(-PI / 2), { z: -3 });
    M.done(o);
    const prop = new T.Mesh(
      new T.CircleGeometry(1.05, 20),
      new T.MeshBasicMaterial({ color: 0xcfd8e2, transparent: true, opacity: 0.3, side: T.DoubleSide, depthWrite: false })
    );
    prop.position.z = 2.45;
    o.add(prop);
    const s = sheet(2048, 160);
    const { g } = s;
    const paint = (dark) => {
      g.fillStyle = gold(g, 0, 160);
      g.fillRect(0, 0, 2048, 160);
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.fillStyle = '#2B1C06';
      g.font = `800 112px ${FONT}`;
      let x = 40;
      const put = (t) => {
        g.fillText(t, x, 86);
        x += g.measureText(t).width + 40;
      };
      const mark = () => {
        if (dark) g.drawImage(dark, x, 18, 124, 124);
        x += 160;
      };
      put(COIN);
      mark();
      put('FORT WALLET');
      mark();
      put('FORT CITY');
      s.done();
    };
    paint(null);
    stamp('#2B1C06', 256).then(paint);
    const L = 34;
    const H = 2.9;
    const m = W.paper({
      map: s.t,
      roughness: 0.75,
      rise: 20,
      move: `{ float k = (-10. - p.z) / ${L.toFixed(1)}; p.x += sin(k * 9. - uTime * 3.2) * k * .9; p.y += sin(k * 6. - uTime * 2.1) * k * .3; }`,
    });
    for (const q of [1, -1]) {
      const b = new T.PlaneGeometry(L, H, 40, 1);
      b.rotateY((q * PI) / 2);
      b.translate(q * 0.012, 0, -10 - L / 2);
      o.add(new T.Mesh(b, m));
    }
    every(() => {
      m.emissiveIntensity = 0.06 + night() * 0.5;
    });
    scene.add(o);
    o.scale.setScalar(1.15);
    every((t) => {
      const a = -t * 0.052 + 2;
      const R = 128;
      o.position.set(Math.cos(a) * R, 50 + Math.sin(t * 0.17) * 4, Math.sin(a) * R * 0.92);
      o.rotation.set(0, -a + PI, 0.1);
      prop.rotation.z = t * 40;
    });
  }
  /** at night, small lights that fly together and draw the shield, then the name of the coin */
  function lights(scene) {
    const N = W.fine ? 460 : 240;
    const g = new T.BufferGeometry();
    const p = new Float32Array(N * 3);
    const c = new Float32Array(N * 3);
    g.setAttribute('position', new T.BufferAttribute(p, 3));
    g.setAttribute('tone', new T.BufferAttribute(c, 3));
    const m = W.shader({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: { uH: { value: 800 }, uK: { value: 0 } },
      vertexShader:
        'attribute vec3 tone; varying vec3 vC; uniform float uH, uK; void main(){ vC = tone * uK; vec4 q = viewMatrix * vec4(position, 1.); gl_PointSize = 1.9 * uH / -q.z; gl_Position = projectionMatrix * q; }',
      fragmentShader:
        'varying vec3 vC; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vC * (smoothstep(.5, 0., d) * .55 + smoothstep(.2, .05, d) * 1.6), 1.); }',
    });
    const pts = new T.Points(g, m);
    pts.frustumCulled = false;
    pts.visible = false;
    pts.renderOrder = 7;
    scene.add(pts);
    W.points = [...(W.points || []), m];
    const shapes = [];
    const read = (draw, w, h, tone, wide) => {
      const s = sheet(w, h);
      draw(s.g);
      const d = s.g.getImageData(0, 0, w, h).data;
      const l = [];
      for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) if (d[(y * w + x) * 4 + 3] > 120) l.push([x, y]);
      if (l.length < 40) return;
      const r = random(l.length);
      const out = [];
      for (let i = 0; i < N; i += 1) {
        const [x, y] = l[Math.floor(((i + r() * 0.9) / N) * l.length) % l.length];
        out.push([((x + r() - w / 2) / w) * wide, (-(y + r() - h / 2) / w) * wide, (r() - 0.5) * 1.6]);
      }
      shapes.push({ at: out, tone: new T.Color(tone) });
    };
    const words = (t, w) => (q) => {
      q.font = `800 64px ${FONT}`;
      q.textAlign = 'center';
      q.textBaseline = 'middle';
      q.fillStyle = '#fff';
      q.fillText(t, w / 2, 44);
    };
    stamp('#fff', 110).then((i) => {
      read((q) => q.drawImage(i, 0, 0), 110, 110, '#BFD6FF', 46);
      read(words(COIN, 230), 230, 84, '#FFC765', 92);
      read(words('FORT WALLET', 440), 440, 84, '#EAF1FF', 132);
      const year = Number((document.querySelector('#wd') || { dataset: {} }).dataset.year);
      if (year) {
        /* the first days of a year (year.js) */ read(words(String(year), 160), 160, 84, '#FFC765', 74);
        shapes.unshift(shapes.pop());
      }
    });
    const from = new Float32Array(N * 3);
    let k = 0;
    let t0 = 0;
    let yaw = 0;
    let on = 0;
    const q = V(0, 0, 0);
    every((t, dt) => {
      const want = night() > 0.35 && shapes.length && !W.mapped && !W.feasting /* the rockets write in the sky */ ? 1 : 0;
      on = lerp(on, want, 1 - Math.exp(-dt * 1.4));
      pts.visible = on > 0.02;
      if (!pts.visible || !shapes.length) return;
      m.uniforms.uK.value = on * 1.5;
      if (!t0) t0 = t;
      const e = t - t0;
      if (e > 10.5) {
        from.set(p);
        k = (k + 1) % shapes.length;
        t0 = t;
      }
      const s = shapes[k];
      const cam = D.eye;
      if (cam) {
        const a = Math.atan2(cam.position.x, cam.position.z + 74);
        yaw += Math.atan2(Math.sin(a - yaw), Math.cos(a - yaw)) * (1 - Math.exp(-dt * 0.8));
      }
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      for (let i = 0; i < N; i += 1) {
        const [x, y, z] = s.at[i];
        const j = clamp((e - (i % 37) * 0.035) / 3.1);
        const w = j * j * (3 - 2 * j);
        q.set(
          x * cy + z * sy + (innerWidth > innerHeight ? -62 : -36) /* beside the tallest tower, not in front of it */,
          y + 100,
          -x * sy + z * cy - 74
        );
        const b = i * 3;
        const lift = Math.sin(w * PI) * ((i % 11) - 5) * 0.9;
        p[b] = lerp(from[b], q.x, w) + Math.sin(t * 0.8 + i) * 0.18;
        p[b + 1] = lerp(from[b + 1] || 6, q.y, w) + lift + Math.cos(t * 0.7 + i * 1.3) * 0.18;
        p[b + 2] = lerp(from[b + 2], q.z, w);
        const f = 0.72 + 0.28 * Math.sin(t * 2.3 + i * 2.1);
        c[b] = lerp(c[b], s.tone.r * f, 0.08);
        c[b + 1] = lerp(c[b + 1], s.tone.g * f, 0.08);
        c[b + 2] = lerp(c[b + 2], s.tone.b * f, 0.08);
      }
      g.attributes.position.needsUpdate = true;
      g.attributes.tone.needsUpdate = true;
    });
  }

  // ---------------- the large boards at the side of the road ----------------
  function posters(scene) {
    const S = W.fine ? 1024 : 512;
    const s = sheet(S * 2, S);
    const { g } = s;
    const k = S / 1024;
    let hold = 0;
    let imgs = [];
    const slide = (i, back, draw) => {
      g.save();
      g.translate((i % 2) * S, Math.floor(i / 2) * (S / 2));
      g.scale(k, k);
      g.beginPath();
      g.rect(0, 0, 1024, 512);
      g.clip();
      g.fillStyle = back;
      g.fillRect(0, 0, 1024, 512);
      draw();
      g.restore();
    };
    const words = (big, low, hex, x = 400) => {
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillStyle = hex;
      g.font = `800 118px ${FONT}`;
      g.fillText(big, x, 214, 1000 - x);
      g.font = `600 52px ${FONT}`;
      g.globalAlpha = 0.86;
      g.fillText(low, x, 316, 1000 - x);
      g.globalAlpha = 1;
    };
    const paint = () => {
      const navy = g.createLinearGradient(0, 0, 1024, 512);
      navy.addColorStop(0, '#24405F');
      navy.addColorStop(1, '#0C1420');
      const gd = g.createLinearGradient(0, 0, 1024, 512);
      gd.addColorStop(0, '#FFE9B4');
      gd.addColorStop(1, '#D99F3F');
      const [light, dark] = imgs;
      slide(0, navy, () => {
        if (light) g.drawImage(light, 60, 110, 292, 292);
        words('Fort Wallet', 'Your keys. Your rules.', '#fff');
      });
      slide(1, gd, () => {
        if (dark) g.drawImage(dark, 70, 116, 280, 280);
        words(COIN, hold ? `${hold.toLocaleString('en-US')} open every door` : 'The money of the town', '#2B1C06');
      });
      slide(2, '#0D1B2C', () => {
        if (light) g.drawImage(light, 60, 110, 292, 292);
        words('Fort Vault', 'Time to stop a thief.', '#BFD6FF');
      });
      slide(3, '#1C1230', () => {
        if (light) g.drawImage(light, 60, 110, 292, 292);
        words('Fort Bet', 'What will the blockchain say?', '#E3D3FF');
      });
      s.done();
    };
    paint();
    Promise.all([stamp('#F4CB78'), stamp('#2B1C06')]).then((l) => {
      imgs = l;
      paint();
    });
    D.hold = (n) => {
      if (n !== hold) {
        hold = n;
        paint();
      }
    };
    const trees = W.greenery ? ['round', 'pine', 'palm', 'cypress'].flatMap((q) => W.greenery[q]) : [];
    const l = [];
    for (let i = 0; l.length < 6 && i < 420; i += 1) {
      const a = i * 2.39996 + 0.7;
      const r = i % 4 === 3 ? 53.5 : i % 2 ? 108.5 : 91.5;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (
        W.roadAt(x, z) < 3 ||
        W.padAt(x, z) < 5 ||
        W.height(x, z) < 0.8 ||
        W.shoreAt(x, z) < 8 ||
        (W.taken || []).some(([u, v]) => Math.hypot(u - x, v - z) < 9.5) ||
        l.some(([u, v]) => Math.hypot(u - x, v - z) < 46) ||
        trees.some(([u, , v]) => Math.hypot(u - x, v - z) < 6)
      )
        continue;
      const inward = r > 100 || r < 60 ? -1 : 1;
      l.push([x, z, Math.atan2(Math.cos(a) * inward, Math.sin(a) * inward) + (i % 2 ? 0.5 : -0.5)]);
    }
    const M = new W.Mason();
    const face = new T.PlaneGeometry(6.6, 3.3);
    const u = { value: 0 };
    const pick = (v) => `vec2((fract(${v} * .5) * 2. + vU.x) * .5, 1. - (floor(${v} * .5) + 1. - vU.y) * .5)`;
    const m = W.paper({
      map: s.t,
      emissiveIntensity: 0.18,
      roughness: 0.5,
      rise: 5,
      head: 'uniform float uSlide;',
      more: { uSlide: u },
      pick: `{ float n = mod(floor(uSlide), 4.); float n2 = mod(n + 1., 4.); float f = smoothstep(.9, 1., fract(uSlide)); q = mix(${pick('n')}, ${pick('n2')}, step(fract(vU.x * 22.), f)); }`,
    });
    every((t) => {
      u.value = t / 7;
      m.emissiveIntensity = lerp(0.2, 0.95, night());
    });
    for (const [i, [x, z, f]] of l.entries()) {
      M.at(x, W.height(x, z) - 0.1, z, f, () => {
        for (const q of [-1, 1]) M.put('steel', drum(0.13, 3, 8), { x: q * 2.3, tint: '#33404F' });
        M.put('steel', block(7, 3.7, 0.24, 0.05), { y: 4.6, tint: '#33404F' });
        M.put('gold', block(7.14, 0.12, 0.34, 0.02), { y: 6.5 });
        M.put('gold', block(7.14, 0.12, 0.34, 0.02), { y: 2.72 });
      });
      for (const q of [1, -1]) {
        const b = new T.Mesh(face, m);
        b.position.set(x + Math.sin(f) * 0.13 * q, W.height(x, z) + 4.5, z + Math.cos(f) * 0.13 * q);
        b.rotation.y = f + (q < 0 ? PI : 0);
        scene.add(b);
      }
      W.taken.push([x, z, 3.4]);
      void i;
    }
    M.done(scene, {}, { still: true });
  }

  // ---------------- seen from the sky ----------------
  /** the two names turn around the island, on the water, while the map is open */
  function ring(scene) {
    const s = sheet(4096, 160);
    const { g } = s;
    const paint = (l) => {
      g.clearRect(0, 0, 4096, 160);
      g.textBaseline = 'middle';
      g.font = `800 118px ${FONT}`;
      const parts = ['FORT WALLET', null, COIN, null, 'FORT CITY', null];
      const wide = parts.map((t) => (t ? g.measureText(t).width : 130));
      const gap = (4096 - wide.reduce((a, b) => a + b, 0)) / parts.length;
      let x = gap / 2;
      parts.forEach((t, i) => {
        g.fillStyle = t === COIN ? '#FFD98A' : '#F4FAFF';
        if (t) g.fillText(t, x, 86);
        else if (l) g.drawImage(l, x, 16, 130, 130);
        x += wide[i] + gap;
      });
      s.done();
    };
    paint(null);
    stamp('#F4FAFF', 256).then(paint);
    s.t.wrapS = T.RepeatWrapping;
    const N = 160;
    const p = [];
    const uv = [];
    const idx = [];
    for (let i = 0; i <= N; i += 1) {
      const a = (i / N) * TAU;
      for (const [r, v] of [
        [178, 0],
        [203, 1],
      ]) {
        p.push(Math.sin(a) * r, 0, -Math.cos(a) * r);
        uv.push((i / N) * 2, v);
      }
      if (i < N) {
        const b = i * 2;
        idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const m = new T.MeshBasicMaterial({
      map: s.t,
      transparent: true,
      depthWrite: false,
      opacity: 0,
      side: T.DoubleSide,
      toneMapped: false,
    });
    const o = new T.Mesh(geo, m);
    o.position.y = 1.1;
    o.renderOrder = 4;
    o.visible = false;
    scene.add(o);
    let k = 0;
    every((t, dt) => {
      k = lerp(k, W.mapped ? 1 : 0, 1 - Math.exp(-dt * (W.mapped ? 1.6 : 7)));
      o.visible = k > 0.02;
      m.opacity = k * 0.82;
      o.rotation.y = -t * 0.022;
    });
  }

  /** all of it. camera: to turn the lights of the night towards whoever looks */
  D.start = async (scene, camera, rest = () => null) => {
    D.eye = camera;
    for (const f of [banners, pavement, balloons, plane, lights, posters, ring]) {
      try {
        f(scene);
      } catch (e) {
        console.warn('the colours of the town', f.name, e);
      }
      await rest();
    }
  };
})();
