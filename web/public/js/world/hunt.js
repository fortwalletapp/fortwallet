'use strict';
// Fort City, its hidden chests. While one rides, the server says how warm it is, and shows a chest once it is near (lib/hunt.js): this page never knows where the others are. From a few steps one
// opens it (open.js), and the page "Claim" takes what is inside to the wallet: nothing is signed here.
(function () {
  const W = window.FWWorld;
  W.hunt = (ctx) => {
    const { root, $, el, raw, api, ask, S, say, open, IN, ride, wide } = ctx;
    const box = $('#wd-hunt');
    if (!box) return null;
    const T = W.T;
    const V = T.Vector3;
    const n0 = (x) => Number(x).toLocaleString('en-US');
    const near = new Map();
    const b = $('#wd-chest-go');
    const sheet = $('#wd-chests');
    const WORDS = ['', 'Cold', 'Cool', 'Warm', 'Hot', 'A few steps away'];
    let state = { n: 0, of: 0, by: {}, all: {}, warm: 0, can: 'off' };
    const left = (r) => ({ n: r.n, of: r.of || r.n, by: r.by || {}, all: r.all || {}, need: r.need || 0 });
    let kit = null;
    let C = null;
    let busy = false;
    let heard = null;
    let told = '';
    const TITLE = { common: 'a walnut chest', rare: 'a sapphire chest', epic: 'an amethyst chest', legend: 'a chest of solid gold' };

    // ---------------- what one sees of it ----------------
    /** the shape and the pictures come with the first chest that is near, never before */
    const need = () =>
      (kit =
        kit ||
        (async () => {
          C = window.FWChest;
          return C.kit(S.renderer, false);
        })().catch((e) => {
          kit = null;
          throw e;
        }));
    const beamOf = (col) =>
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide,
        toneMapped: false,
        uniforms: { k: { value: 0 }, time: { value: 0 }, c: { value: new T.Color(col) } },
        vertexShader:
          'varying vec2 vUv; void main() { vUv = uv; vec4 p = modelMatrix * vec4(0., 0., 0., 1.); vec3 e = normalize(vec3(cameraPosition.x - p.x, 0., cameraPosition.z - p.z)); vec3 s = vec3(e.z, 0., -e.x); vec3 w = p.xyz + s * position.x * 1.7 + vec3(0., (position.y + .5) * 7.5, 0.); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }',
        fragmentShader:
          'varying vec2 vUv; uniform float k; uniform float time; uniform vec3 c; void main() { float x = abs(vUv.x - .5) * 2.; float y = vUv.y; float a = pow(1. - x, 2.2) * pow(1. - y, 1.6) * smoothstep(0., .04, y) * (.78 + .22 * sin(time * 1.7 + y * 9.)); gl_FragColor = vec4(c * a * k, 1.); }',
      });
    /** a sheet laid on the ground, which is seldom flat */ const laid = (at, w, d, turn, lift) => {
      const n = Math.max(6, Math.round(w * 2.2));
      const g = new T.PlaneGeometry(w, d, n, n).rotateX(-Math.PI / 2).rotateY(turn);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i += 1) p.setY(i, Math.max(W.groundAt(at.x + p.getX(i), at.z + p.getZ(i)), 0.05) - at.y + lift);
      return g;
    };
    /** gold dust that rises from it, with a glint now and then */ const dustOf = (col) => {
      const N = 30;
      const g = new T.BufferGeometry();
      const a = new Float32Array(N * 3);
      const b = new Float32Array(N * 2);
      for (let i = 0; i < N; i += 1) {
        a.set([(Math.random() - 0.5) * 1.45, 0, (Math.random() - 0.5) * 0.95], i * 3);
        b.set([Math.random(), 0.4 + Math.random()], i * 2);
      }
      g.setAttribute('position', new T.BufferAttribute(a, 3));
      g.setAttribute('aSeed', new T.BufferAttribute(b, 2));
      const m = new T.Points(
        g,
        new T.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          blending: T.AdditiveBlending,
          toneMapped: false,
          uniforms: { k: { value: 0 }, time: { value: 0 }, h: { value: 400 }, c: { value: new T.Color(col) } },
          vertexShader:
            'attribute vec2 aSeed; uniform float time; uniform float h; varying float vA; varying float vW; void main() { float u = fract(aSeed.x + time * .13 * aSeed.y); vec3 p = position; p.y = .25 + u * 1.35; p.x += sin(time * .9 + aSeed.x * 40.) * .06; p.z += cos(time * .8 + aSeed.x * 31.) * .06; vec4 q = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * q; vA = smoothstep(0., .1, u) * (1. - smoothstep(.5, 1., u)) * (.25 + .75 * pow(.5 + .5 * sin(time * (2. + 3. * aSeed.y) + aSeed.x * 60.), 5.)); vW = fract(aSeed.x * 7.); gl_PointSize = clamp((.10 + .10 * aSeed.y) * projectionMatrix[1][1] * h / max(-q.z, .2), 3., 90.); }',
          fragmentShader:
            'varying float vA; varying float vW; uniform float k; uniform vec3 c; void main() { vec2 p = gl_PointCoord * 2. - 1.; float r = dot(p, p); float ray = exp(-abs(p.x) * 24.) * exp(-abs(p.y) * 3.6) + exp(-abs(p.y) * 24.) * exp(-abs(p.x) * 3.6); gl_FragColor = vec4(mix(c, vec3(1.), .3 + .5 * vW) * (exp(-r * 30.) * 1.5 + ray * .6) * smoothstep(1., .5, r) * vA * k, 1.); }',
        })
      );
      const v = new T.Vector2();
      m.frustumCulled = false;
      m.onBeforeRender = (rd) => {
        m.material.uniforms.h.value = rd.getDrawingBufferSize(v).y / 2;
      };
      return m;
    };
    const UP = new V(0, 1, 0);
    const E = 0.6;
    async function put(x) {
      const o = { ...x, g: new T.Group(), s: new T.Group(), gone: false, k2: 0 };
      near.set(x.k, o);
      const h = (dx, dz) => W.groundAt(x.x + dx, x.z + dz);
      const y = Math.max(h(0, 0), 0.05);
      o.at = new V(x.x, y, x.z);
      o.g.position.copy(o.at);
      o.s.position.copy(o.at);
      o.g.quaternion
        .setFromUnitVectors(UP, new V(h(-E, 0) - h(E, 0), 2 * E, h(0, -E) - h(0, E)).normalize())
        .multiply(new T.Quaternion().setFromAxisAngle(UP, x.a));
      /* it leans as the ground does */ o.g.scale.setScalar(1.45);
      W.root.add(o.g, o.s);
      try {
        const k = await need();
        await C.dress(k, x.look);
        if (near.get(x.k) !== o) return;
        const c = (o.c = C.make(k, x.look));
        const D = C.DRESS[x.look];
        o.g.add(c.o);
        c.o.position.y = 0.018;
        c.mat.userData.u.uFireCol.value.set(D.glow);
        const shade = (o.shade = new T.Mesh(
          laid(o.at, 2.5, 1.7, x.a, 0.03),
          new T.MeshBasicMaterial({
            map: W.halo,
            color: 0x000000,
            transparent: true,
            opacity: 0,
            depthWrite: false,
            toneMapped: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -4,
          })
        ));
        shade.renderOrder = 2;
        o.s.add(shade);
        const light = (o.light = new T.Mesh(
          laid(o.at, 7, 7, 0, 0.06),
          new T.MeshBasicMaterial({
            map: W.halo,
            color: D.glow,
            transparent: true,
            blending: T.AdditiveBlending,
            opacity: 0,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -3,
            polygonOffsetUnits: -8,
          })
        ));
        light.renderOrder = 3;
        o.s.add(light);
        const dust = (o.dust = dustOf(D.glow));
        dust.renderOrder = 7;
        o.g.add(dust);
        const beam = (o.beam = new T.Mesh(new T.PlaneGeometry(1, 1), beamOf(D.glow)));
        beam.frustumCulled = false;
        beam.renderOrder = 6;
        beam.position.y = 0.3;
        o.g.add(beam);
        W.stale = true;
      } catch (e) {
        console.warn('the chest did not come', e);
      }
    }
    const drop = (o) => {
      near.delete(o.k);
      W.root.remove(o.g, o.s);
      if (o.c) {
        o.c.mat.dispose();
        for (const x of [o.c.body, o.c.lid, o.c.left, o.c.right, o.c.lock]) x.geometry.dispose();
      }
      for (const g of [o.g, o.s])
        g.traverse((x) => {
          if ((x.isMesh || x.isPoints) && x.material !== (o.c && o.c.mat)) {
            x.geometry.dispose();
            x.material.dispose();
          }
        });
      W.stale = true;
    };
    const list = (l) => {
      const seen = new Set(l.map((x) => x.k));
      for (const x of l) {
        const o = near.get(x.k);
        if (o) o.need = !!x.need;
      }
      for (const x of l)
        if (!near.has(x.k)) {
          put(x);
          if (W.sound) W.sound('gift');
          if (state.can === 'yes') say(el('span', '', 'Something shines near you…'));
        }
      for (const o of near.values())
        if (!seen.has(o.k)) o.gone = true;
        else o.gone = false;
    };
    /** each picture */ const tick = (t, dt) => {
      let best = null;
      const R = S.ridePlace;
      for (const o of near.values()) {
        o.k2 += ((o.gone ? 0 : 1) - o.k2) * (1 - Math.exp(-dt * 3.2));
        if (o.gone && o.k2 < 0.03) {
          drop(o);
          continue;
        }
        const d = Math.hypot(o.at.x - R.x, o.at.z - R.z);
        if (!o.gone && d < 7.5 && (!best || d < best.d)) best = { d, o };
        if (!o.c) continue;
        /* its shape is still on its way */ const night = W.hourNow ? W.hourNow.night : 0;
        const p = 0.5 + 0.5 * Math.sin(t * 2.1);
        o.c.mat.envMapIntensity = 1.05 - night * 0.55;
        o.c.lid.rotation.x = -(0.045 + 0.03 * p) * o.k2;
        o.c.mat.userData.u.uFire.value = (0.34 + 0.22 * p) * o.k2;
        o.light.material.opacity = (0.15 + 0.07 * p + night * 0.05) * o.k2;
        o.shade.material.opacity = 0.62 * o.k2;
        {
          const u = o.dust.material.uniforms;
          u.k.value = o.k2;
          u.time.value = t;
        }
        o.beam.material.uniforms.k.value = (0.2 + night * 0.24 + 0.05 * p) * o.k2;
        o.beam.material.uniforms.time.value = t;
        o.g.scale.setScalar(1.45 * (0.6 + 0.4 * o.k2));
      }
      offer(S.mode === 'ride' && best ? best.o : null);
    };
    W.moving.push(tick);
    let shown = null;
    function offer(o) {
      const k = o ? `${o.k}|${state.can}|${o.need ? 1 : 0}` : '';
      if (k === shown) return;
      shown = k;
      b.hidden = !o;
      root.classList.toggle('has-chest', !!o);
      if (!o) return;
      const can = state.can === 'yes' && !o.need;
      b.disabled = !can;
      b.replaceChildren(
        el(
          'span',
          '',
          can
            ? 'Open the chest'
            : state.can === 'yes'
              ? 'First, swap, send or receive $1'
              : state.can === 'place'
                ? 'Already one today from this connection'
                : 'One chest a day: come back tomorrow'
        )
      );
      b.onclick = () => take(o);
    }

    // ---------------- how warm it is ----------------
    const kinds = [
      ...$('#wd-hunt-by').children,
    ]; /** how many are left of how many, and of each look: it changes as soon as somebody finds one, wherever they ride */
    function draw() {
      const on = state.of > 0;
      box.hidden = !on;
      root.classList.toggle('has-hunt', on);
      if (!on) return;
      const riding = S.mode === 'ride' && IN;
      const heat = $('#wd-heat');
      const w = riding && state.can === 'yes' ? state.warm : 0;
      heat.hidden = !w;
      heat.dataset.n = String(w);
      const s = $('#wd-hunt-s');
      const text = w
        ? WORDS[w]
        : riding && state.can !== 'yes' && state.n
          ? 'You had yours today'
          : !state.n
            ? 'All found'
            : state.n === 1
              ? 'chest left'
              : 'chests left';
      $('#wd-hunt-n').textContent = n0(state.n);
      $('#wd-hunt-of').textContent = `/ ${n0(state.of)}`;
      if (told !== text) {
        told = text;
        s.textContent = text;
      }
      box.classList.toggle('is-hot', w >= 4);
      box.setAttribute('aria-label', `${n0(state.n)} of ${n0(state.of)} chests left`);
      for (const c of kinds) {
        const n = state.by[c.dataset.k] || 0;
        const was = c.dataset.n;
        if (was !== String(n)) {
          c.dataset.n = String(n);
          c.querySelector('b').textContent = n0(n);
          if (was !== undefined && n < Number(was)) {
            c.classList.remove('is-less');
            void c.offsetWidth;
            c.classList.add('is-less');
          }
        }
        c.hidden = !(state.all[c.dataset.k] || n);
        c.classList.toggle('is-out', !n);
      }
      if (sheet.open) told2();
    }
    /** the same numbers, with what each one holds */ const told2 = () => {
      for (const li of sheet.querySelectorAll('[data-k]')) {
        const n = state.by[li.dataset.k] || 0;
        const all = state.all[li.dataset.k] || n;
        li.classList.toggle('is-out', !n);
        li.querySelector('small').textContent = n ? `${n0(n)} of ${n0(all)} left` : 'All found';
      }
      $('#wd-chests-n').textContent = `${n0(state.n)} of ${n0(state.of)} chests left`;
      $('#wd-need-some').hidden = !(state.need && state.need < state.n);
      $('#wd-need-all').hidden = !(state.need && state.need >= state.n);
    };
    /** somebody found one: the whole town hears of it */
    function news(h) {
      if (!h) return;
      if (heard === null) {
        heard = h.n;
        return;
      }
      if (h.n <= heard) return;
      heard = h.n;
      if (!h.look) return;
      const parts = () => [
        h.by ? raw('strong', '', h.by) : el('span', '', 'Somebody'),
        ' ',
        el('span', '', `found ${TITLE[h.look]}:`),
        ' ',
        raw('strong', '', `${n0(h.amount)} $${h.symbol}`),
      ];
      say(...parts());
      if (S.mode !== 'ride' || !S.quiet) W.life.fireworks(h.look === 'legend' ? 12 : 5);
      if (ctx.map()) ctx.map().tell({ key: `chest:${h.n}`, k: 'fort', at: Date.now(), parts }, true);
    }
    /** what the others poll already brings, for those who only look (lib/city.js) */ const heardOf = (h) => {
      if (!h) return;
      news(h.shout);
      if (S.mode !== 'ride' || !IN) {
        state = { ...state, ...left(h), warm: 0 };
        draw();
      }
    };
    let timer = 0;
    async function where() {
      clearTimeout(timer);
      if (IN && S.mode === 'ride' && !document.hidden && !busy && !root.classList.contains('is-map')) {
        const p = S.ridePlace;
        const r = await api('POST', '/api/hunt/at', {
          x: Math.round(p.x * 10) / 10,
          z: Math.round(p.z * 10) / 10,
          h: Math.min(290, Math.round((p.high || 0) * 10) / 10),
        }).catch(() => null);
        if (r && S.mode === 'ride') {
          state = { ...left(r), warm: r.warm, can: r.can };
          list(r.near);
          draw();
          news(r.shout);
        }
      } else if (S.mode !== 'ride') {
        for (const o of near.values()) o.gone = true;
      }
      timer = setTimeout(where, near.size ? 850 : 1250);
    }

    // ---------------- it opens ----------------
    async function take(o) {
      if (busy) return;
      busy = true;
      b.disabled = true;
      window.FWOpen.warm();
      try {
        const p = S.ridePlace;
        await api('POST', '/api/hunt/at', { x: p.x, z: p.z, h: p.high || 0 }).catch(() => {});
        const v = await api('POST', '/api/hunt/open', { k: o.k });
        o.gone = true;
        state.can = 'today';
        if (W.motor) W.motor(null);
        S.push.x = S.push.y = 0;
        const whole = (r) => Number(BigInt(r) / 10n ** BigInt(v.decimals));
        heard = Math.max(heard || 0, 0);
        const act = (slot, one) => {
          const go = el('button', 'btn oc-claim btn-block');
          go.type = 'button';
          go.append(el('span', '', 'Claim'), ' ', raw('span', '', `${n0(whole(v.net))} $${v.symbol}`));
          const later = el('button', 'btn btn-ghost btn-sm', 'Later');
          later.type = 'button';
          go.addEventListener('click', () => {
            one.close();
            open(`/app/claim?take=${v.id}`, 'Claim');
          });
          later.addEventListener('click', () => {
            one.close();
            say(el('span', '', 'It waits for you two days, in Claim.'));
          });
          slot.append(go, later);
        };
        S.stop();
        window.FWOpen.show({
          ...(S.tier >= 2 ? {} : { fine: false }) /* the town already asks a lot of a small phone */,
          look: v.look,
          amount: whole(v.raw),
          symbol: v.symbol,
          note: [
            el('span', '', `${n0(whole(v.net))} $${v.symbol} reach your wallet: 0.5% goes to Fort Wallet, and you pay the network fee.`),
          ],
          act,
          onClose: () => {
            S.start();
            setTimeout(() => window.FWOpen.free && window.FWOpen.free(), 500);
          },
        });
      } catch (e) {
        say(el('span', '', e.message));
        shown = null;
      } finally {
        busy = false;
      }
    }
    /** what one reads before going: how many are left, and what they hold */
    async function tell() {
      told2();
      sheet.showModal();
      const r = await ask('/api/hunt/left');
      if (r && r.on) {
        state = { ...state, ...left(r) };
        draw();
        told2();
      }
    }
    box.addEventListener('click', tell);
    $('#wd-chests-go').addEventListener('click', () => {
      sheet.close();
      if (!IN) {
        location.href = '/signup?next=world';
        return;
      }
      if (S.mode !== 'ride') ride(true);
    });
    void wide;
    ask('/api/hunt/left').then((r) => {
      if (r && r.on) {
        state = { ...state, ...left(r) };
        draw();
      }
    });
    where();
    return { heardOf, near, list, state: () => state };
  };
})();
