'use strict';
// The 3D world: its plants. The trees are real ones, scanned leaf by leaf (Poly Haven, CC0: /mat/LICENSE.txt), and made light by tools/world/plants: a few pictures of their own twigs, placed
// where the twigs of the real tree are, around its own trunk. One file for the shapes, one for the pictures.
//   - Each plant exists twice: whole for those that are near, with four times less for the others. Only those that are in the picture are sent to the graphics card.
//   - The grass grows around whoever walks, and only there: from the sky, the lawn is its photograph.
(function () {
  const W = window.FWWorld;
  const { T, TAU, clamp, random } = W;
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const VER = 'f37d2ee1';
  const G = (W.garden = { ready: false });

  // ---------------- the light on a leaf ----------------
  const SEE = (
    taps,
    blade = false
  ) => `varying vec3 vAt, vN, vC; varying float vRise; ${blade ? '' : 'varying vec2 vU; uniform sampler2D map; uniform float uGrid;'} ${W.lit(taps)}
  void main(){ ${blade ? 'float al = 1.; vec3 base = vC;' : `vec4 m = texture(map, vU, -.8); vec2 a = dFdx(vU) * uGrid; vec2 b = dFdy(vU) * uGrid; float al = m.a * (1. + max(0., .5 * log2(max(dot(a, a), dot(b, b))) - .8) * .22); ${W.smoothEdges ? 'al = clamp((al - .42) / max(fwidth(al), 1e-3) + .5, 0., 1.); if (al < .02) discard;' : 'if (al < .42) discard; al = 1.;'} vec3 base = m.rgb * vC;`}
     vec3 v = cameraPosition - vAt; float dist = length(v); v /= dist; vec3 n = normalize(vN); float l = dot(n, uSunD); float s = sunAt(vAt, n); float seen = mix(texture(tVis, vAt.xz / 680. + .5).w, 1., clamp(vRise * .14, 0., 1.));
    vec3 c = base * uSunC * .31831 * s * (max(l, 0.) * .86 + .14); c += base * vec3(1.3, 1.16, .4) * uSunC * .31831 * s * (.2 * smoothstep(-.8, .3, -l) + .95 * pow(max(dot(-v, uSunD), 0.), 4.)); /* the sun goes through a leaf, and comes out yellow */ c += base * airAt(n) * uEnv.x * seen; float h = pow(max(dot(n, normalize(uSunD + v)), 0.), 26.); c += uSunC * s * h * .03 + skyAt(reflect(-v, n), .7) * uEnv.x * .018 * seen;
    if (uEnv.z > .01) c += base * texture(tLamp, vAt.xz / 680. + .5).rgb * uEnv.z * exp(-max(vRise - 2.6, 0.) * .35) * .7; if (uTorchC.r > .001) { vec3 t = uTorchP - vAt; float d = length(t); float k = clamp(1. - d / 17., 0., 1.); c += base * uTorchC * k * k / (1. + d * d * .5) * .6; } gl_FragColor = vec4(hazeOn(c, dist), al); }`;
  /** how the wind moves them: the whole tree, then each leaf */
  const LEAF = `attribute vec4 aN; attribute vec2 aT; attribute vec3 aTint; uniform float uTime; varying vec3 vAt, vN, vC; varying vec2 vU; varying float vRise; void main(){ vec3 p = position; vec3 o = instanceMatrix[3].xyz; float w = max(0., p.y - .8); p.x += sin(uTime * 1.3 + o.x * .21 + p.y * .5) * w * .011 + sin(uTime * 3.1 + p.z * 3. + o.z) * .016; p.z += cos(uTime * 1.05 + o.z * .23) * w * .011 + cos(uTime * 2.7 + p.x * 3. + o.x) * .016; vU = aT; vC = aTint * (.12 + aN.w * .88); vec4 q = instanceMatrix * vec4(p, 1.); vRise = q.y - o.y; vAt = q.xyz; vN = mat3(instanceMatrix) * aN.xyz; gl_Position = projectionMatrix * viewMatrix * q; }`;

  // ---------------- the files ----------------
  const read = async () => {
    const f = await W.shapes(`/mat/plants.bin?${VER}`);
    return {
      box: f.box,
      has: (k) => f.has(`${k}.p`),
      get: (k) => ({
        p: f.get(`${k}.p`, Float32Array),
        n: f.get(`${k}.n`, Int8Array),
        u: f.get(`${k}.u`, Uint16Array),
        i: f.get(`${k}.i`, Uint16Array),
      }),
    };
  };
  /** -t: enough from the sky; -s: for a telephone; the whole one */ const picture = async (size) => {
    const i = await W.photo(`/mat/plants${size}.webp?${VER}`);
    const t = new T.Texture(i);
    t.flipY = false;
    t.premultiplyAlpha = false;
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    t.generateMipmaps = true;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.needsUpdate = true;
    return t;
  };
  /** v goes down in the file: the picture is not turned over */
  const leaves = (d) => {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(d.p, 3));
    g.setAttribute('aN', new T.BufferAttribute(d.n, 4, true));
    const u = new Uint16Array(d.u);
    for (let i = 1; i < u.length; i += 2) u[i] = 65535 - u[i];
    g.setAttribute('aT', new T.BufferAttribute(u, 2, true));
    g.setIndex(new T.BufferAttribute(d.i, 1));
    return g;
  };
  /** a trunk, a rock: walls like the others, for the light */
  const solid = (d, mat, tint) => {
    const n = d.p.length / 3;
    const g = new T.BufferGeometry();
    const c = new T.Color(tint);
    const C = new Uint8Array(n * 4);
    const K = new Uint8Array(n * 4);
    const { id } = W.stuff.get(mat);
    for (let i = 0; i < n; i += 1) {
      C[i * 4] = Math.sqrt(c.r) * 255;
      C[i * 4 + 1] = Math.sqrt(c.g) * 255;
      C[i * 4 + 2] = Math.sqrt(c.b) * 255;
      C[i * 4 + 3] = 255;
      K[i * 4] = id;
      K[i * 4 + 1] = clamp(d.p[i * 3 + 1] * 8, 0, 255);
    }
    g.setAttribute('position', new T.BufferAttribute(d.p, 3));
    g.setAttribute('normal', new T.BufferAttribute(d.n, 4, true));
    g.setAttribute('aU', new T.BufferAttribute(d.u, 2, true));
    g.setAttribute('aC', new T.BufferAttribute(C, 4, true));
    g.setAttribute('aK', new T.BufferAttribute(K, 4));
    g.setIndex(new T.BufferAttribute(d.i, 1));
    return g;
  };

  /** what stands where, by kind: [x, y, z, size, turn, tint]. Which tree each one is depends on its place, always the same */
  const KINDS = {
    small: ['round', '#c9b49a', 3.6, 7],
    island: ['round', '#b9b2a2', 3.6, 6],
    jaca: ['round', '#a98f70', 4.6, 7],
    fir: ['pine', '#a59078', 2.2, 9],
    cypress: ['cypress', '#9c8468', 1.2, 7.4],
    palm: ['palm', '#cdbfa6', 3.6, 8],
    bush1: ['bush', '', 1.1, 1.3],
    bush2: ['bush', '', 1.1, 1.3],
    rock1: ['rock', '#ffffff', 1.3, 0.2],
    rock2: ['rock', '#ffffff', 1.3, 0.2],
  };
  const pickOf = {
    round: (i, x, z) => {
      const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
      return h < 0.5 ? 'small' : h < 0.82 ? 'island' : 'jaca';
    },
    pine: () => 'fir',
    cypress: () => 'cypress',
    palm: () => 'palm',
    bush: (i) => (i % 2 ? 'bush2' : 'bush1'),
    rock: (i) => (i % 2 ? 'rock2' : 'rock1'),
  };

  /** all of them. far: beyond this distance, the light ones; blades: how many tufts of grass around whoever walks */
  W.grow = async (scene, put, { small = true, far = 34, most = 24, blades = 1400, reach = 15, taps = 4 } = {}) => {
    const [D, map] = await Promise.all([read(), picture('-t').catch(() => picture('-s'))]);
    const skin = W.shader({
      side: T.DoubleSide,
      uniforms: W.litWith({ map: { value: map }, uGrid: { value: map.image.width }, uTime: W.skyUniforms.uTime }),
      vertexShader: LEAF,
      fragmentShader: SEE(taps),
    });
    skin.alphaToCoverage = !!W.smoothEdges;
    /** the leaves as fine as this device can take, for whoever comes near */ let asked = null;
    G.sharpen = () => {
      asked =
        asked ||
        picture(small ? '-s' : '').then(
          (t) => {
            for (const m of [skin, dim]) m.uniforms.map.value = t;
            skin.uniforms.uGrid.value = t.image.width;
            map.dispose();
            if (map.image.close) map.image.close();
            W.stale = true;
          },
          () => {
            /* the light ones stay */
          }
        );
      return asked;
    };
    const dim = W.shadeOf.dark({
      uniforms: { map: { value: map } },
      vertexShader:
        'attribute vec2 aT; varying vec2 vU; void main(){ vU = aT; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.); }',
      fragmentShader:
        'varying vec2 vU; uniform sampler2D map; void main(){ if (texture2D(map, vU).a < .35) discard; gl_FragColor = vec4(1.); }',
    });
    const o = new T.Object3D();
    const lots = [];
    for (const [k, [kind, bark, wide, tall]] of Object.entries(KINDS)) {
      const l = put[kind].filter((p, i) => pickOf[kind](i, p[0], p[2]) === k);
      if (!l.length) continue;
      const n = l.length;
      const M = new Float32Array(n * 16);
      const C = new Float32Array(n * 3);
      const S = new Float32Array(n * 4);
      l.forEach(([x, y, z, s, a, tint], i) => {
        const q = kind === 'round' ? 0.62 + s * 0.42 : s;
        o.position.set(x, y, z);
        o.rotation.set(0, a, 0);
        o.scale.setScalar(q);
        if (kind === 'rock') {
          o.rotation.set(Math.sin(i * 7.1) * 0.35, a, Math.cos(i * 5.3) * 0.35);
          o.scale.y = q * (0.72 + 0.3 * Math.abs(Math.sin(i * 3.7)));
        }
        o.updateMatrix();
        M.set(o.matrix.elements, i * 16);
        tint.toArray(C, i * 3);
        S.set([x, y + tall * q * 0.52, z, Math.max(wide, tall * 0.5) * q], i * 4);
      });
      const lot = { k, n, M, C, S, near: null, far: null, most: Math.min(n, most) };
      for (const lod of ['near', 'far']) {
        const size = lod === 'near' ? lot.most : n;
        const at = new T.InstancedBufferAttribute(new Float32Array(size * 16), 16);
        at.setUsage(T.DynamicDrawUsage);
        const tone = new T.InstancedBufferAttribute(new Float32Array(size * 3), 3);
        tone.setUsage(T.DynamicDrawUsage);
        const mesh = (g, m) => {
          const x = new T.InstancedMesh(g, m, size);
          x.instanceMatrix = at;
          x.count = 0;
          x.frustumCulled = false;
          x.matrixAutoUpdate = false;
          x.name = `plant ${k} ${lod}`;
          x.renderOrder = 1;
          scene.add(x);
          return x;
        };
        const all = [];
        if (kind !== 'rock') {
          const g = leaves(D.get(`${k}.${lod}.leaf`));
          g.setAttribute('aTint', tone);
          all.push(mesh(g, skin));
        }
        if (bark) {
          const stone = kind === 'rock';
          const x = mesh(solid(D.get(`${k}.${lod}.wood`), stone ? 'rock' : 'bark', bark), stone ? W.wallHued : W.wallMany);
          if (stone) x.instanceColor = tone;
          all.push(x);
        }
        lot[lod] = { at, tone, all, count: 0 };
      }
      // what throws its shadow: the light ones, all of them, wherever one looks
      const still = (d, how, layer) => {
        const x = new T.InstancedMesh(d, how, n);
        x.instanceMatrix = new T.InstancedBufferAttribute(M, 16);
        x.frustumCulled = false;
        x.matrixAutoUpdate = false;
        x.name = `shade ${k}`;
        scene.add(x);
        W.casts(x, true, how);
        x.layers.set(layer);
        return x;
      };
      if (kind === 'rock') still(lot.far.all[0].geometry, W.shadeOf.many, 4);
      else if (kind !== 'bush') {
        still(D.has(`${k}.shade.leaf`) ? leaves(D.get(`${k}.shade.leaf`)) : lot.far.all[0].geometry, dim, 4);
        still(lot.far.all[1].geometry, W.shadeOf.many, 4);
      }
      lots.push(lot);
    }
    // ---- who is in the picture, and how near
    const F = new T.Frustum();
    const P = new T.Matrix4();
    let was = '';
    const e = V(0, 0, 0);
    G.look = (camera) => {
      P.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const key = P.elements.map((x) => x.toFixed(3)).join();
      if (key === was) return;
      was = key;
      F.setFromProjectionMatrix(P);
      e.setFromMatrixPosition(camera.matrixWorld);
      const pl = F.planes;
      const zoom = Math.tan((camera.fov * Math.PI) / 360) / 0.3839;
      const near = far / Math.max(0.8, zoom);
      for (const t of lots) {
        let a = 0;
        let b = 0;
        const { S, M, C, n } = t;
        const N = t.near;
        const L = t.far;
        for (let i = 0; i < n; i += 1) {
          const j = i * 4;
          const x = S[j];
          const y = S[j + 1];
          const z = S[j + 2];
          const r = S[j + 3];
          let seen = true;
          for (let q = 0; q < 6; q += 1) {
            const p = pl[q];
            if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -r) {
              seen = false;
              break;
            }
          }
          if (!seen) continue;
          const d = Math.hypot(x - e.x, y - e.y, z - e.z);
          const f = d < near && a < t.most ? N : L;
          const c = f === N ? a++ : b++;
          for (let q = 0; q < 16; q += 1) f.at.array[c * 16 + q] = M[i * 16 + q];
          f.tone.array[c * 3] = C[i * 3];
          f.tone.array[c * 3 + 1] = C[i * 3 + 1];
          f.tone.array[c * 3 + 2] = C[i * 3 + 2];
        }
        for (const [f, c] of [
          [N, a],
          [L, b],
        ]) {
          if (c) {
            f.at.clearUpdateRanges();
            f.at.addUpdateRange(0, c * 16);
            f.tone.clearUpdateRanges();
            f.tone.addUpdateRange(0, c * 3);
            f.at.needsUpdate = f.tone.needsUpdate = true;
          }
          for (const m of f.all) {
            m.count = c;
            m.visible = c > 0;
          }
        }
      }
    };
    // ---- the grass, around whoever walks: real blades, eleven to a tuft, of the colour of the lawn under them
    if (blades) {
      const r = random(909);
      const P = [];
      const H = [];
      const F2 = [];
      const idx = [];
      for (let q = 0; q < 11; q += 1) {
        const a = r() * TAU;
        const d = Math.sqrt(r()) * 0.19;
        const t = r() * TAU;
        const tall = (0.62 + r() * 0.6) * 0.125;
        const bend = (0.18 + r() * 0.75) * tall;
        const wide = 0.0034 + r() * 0.0022;
        const cx = Math.cos(t);
        const cz = Math.sin(t);
        const b = P.length / 3;
        for (const [h, w] of [
          [0, 1],
          [0, -1],
          [0.52, 0.86],
          [0.52, -0.86],
          [1, 0],
        ]) {
          P.push(Math.cos(a) * d + cx * bend * h * h, h * tall, Math.sin(a) * d + cz * bend * h * h);
          H.push(h, 0.8 + (q % 4) * 0.13);
          F2.push(-cz * w * wide, cx * w * wide);
        }
        idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4);
      }
      const g = new T.InstancedBufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
      g.setAttribute('aH', new T.Float32BufferAttribute(H, 2));
      g.setAttribute('aW', new T.Float32BufferAttribute(F2, 2));
      g.setIndex(idx);
      const cell = new Float32Array(blades * 4);
      for (let i = 0; i < blades; i += 1) for (let j = 0; j < 4; j += 1) cell[i * 4 + j] = r();
      g.setAttribute('cell', new T.InstancedBufferAttribute(cell, 4));
      g.instanceCount = blades;
      const u = W.litWith({
        ...W.matterU,
        uTime: W.skyUniforms.uTime,
        tNoise: W.light.tNoise,
        tMap: { value: W.tMap },
        ...W.landAt.u,
        uReach: { value: reach },
      });
      const m = W.shader({
        side: T.DoubleSide,
        uniforms: u,
        vertexShader: `attribute vec4 cell; attribute vec2 aH, aW; uniform float uTime, uReach; uniform sampler2D tMap, tNoise; uniform highp sampler2DArray tA; varying vec3 vAt, vN, vC; varying float vRise;
        ${W.landAt.glsl}
        void main(){ float R = uReach * 2.; vec2 c = cell.xy * R; vec2 w = c + floor((cameraPosition.xz - c) / R + .5) * R; float d = distance(w, cameraPosition.xz); vec3 k = textureLod(tMap, w / 680. + .5, 0.).rgb; float road = (k.r - .5) * 16.; float pad = (k.g - .5) * 16.; float y = landAt(w); vec4 a = textureLod(tNoise, w * .0061, 0.); vec4 b = textureLod(tNoise, w * .047 + .3, 0.); float tall = smoothstep(.42, .74, b.r * .75 + cell.z * .3);
          float size = mix(.62, 1.75, tall * tall) * (.75 + .5 * cell.z) * smoothstep(uReach, uReach * .55, d + cell.w * uReach * .3) * smoothstep(.05, .5, min(road, pad)) * (1. - smoothstep(2.6, 1.9, y + (b.r - .5) * 1.5)) * step(length(w), 172.); float s = sin(cell.w * 6.283); float o = cos(cell.w * 6.283); mat2 M = mat2(o, s, -s, o); vec3 p = position; p.xz = M * (p.xz + aW * max(1., d * .26) / max(size, .3)); p.xz *= 1.05; p *= size; float h = aH.x; float wind = sin(uTime * 1.7 + w.x * .5 + w.y * .35) * .6 + sin(uTime * 3.7 + w.x * 1.9 + cell.z * 6.) * .25; p.x += h * h * size * wind * .022; p.z += h * h * size * wind * .012; vAt = vec3(w.x + p.x, y - .012 + p.y, w.y + p.z); if (size < .02) vAt.y -= 3.;
          vec3 l = textureLod(tA, vec3(w * ${(1 / W.metresOf('grass')).toFixed(4)}, ${W.layerOf('grass').toFixed(1)}), 5.).rgb; l *= l; vec3 tone = mix(vec3(.8, .92, .74), vec3(1.2, 1.12, .86), smoothstep(.32, .68, a.r * .65 + b.g * .35)); tone = mix(tone, vec3(1.7, 1.24, .92), smoothstep(.6, .84, a.g * .5 + b.r * .5) * .6); vC = l * tone * aH.y * mix(.55, 1.32, h) * mix(vec3(1.), vec3(1.12, 1.03, .7), h * cell.z); vRise = 9.; vec2 f = M * vec2(-aW.y, aW.x); f /= max(length(f), 1e-5); vN = normalize(vec3(f.x * .42, 1., f.y * .42)); gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.); }`,
        fragmentShader: SEE(taps, true),
      });
      const mesh = new T.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.name = 'grass';
      scene.add(mesh);
      G.walk = (eye) => {
        mesh.visible = !W.mapped && eye.y - Math.max(0, W.height(eye.x, eye.z)) < reach * 0.8;
      };
    } else G.walk = () => {};
    G.ready = true;
    W.stale = true;
    W.unseen = true;
    void TAU;
  };
})();
