'use strict';
// Fort City: its map. The whole town from the sky, alive: the name of every building, who rides at this moment, and what has just happened, said at its place. One press and one is there:
// on foot the camera comes down to the building and its page opens; on a coin one is carried over the roofs to its door.
// main.js gives what it needs (ctx) and tells the news (tell). What the others did comes from /api/world/live: only what is public already (lib/live.js).
(function () {
  const W = window.FWWorld;
  W.mapOf = (ctx) => {
    const { root, $, el, raw, ask, pins, S, wide, visit, open, say, logo } = ctx;
    const V = W.T.Vector3;
    const box = $('#wd-map');
    const list = $('#wd-feed-l');
    const dots = $('#wd-dots');
    const button = $('#wd-map-open');
    const M = { on: false };
    const events = [];
    const at = new Map();
    const lang = document.documentElement.lang || 'en';
    const rel =
      typeof Intl.RelativeTimeFormat === 'function' ? new Intl.RelativeTimeFormat(lang, { style: 'narrow', numeric: 'always' }) : null;
    const ago = (t) => {
      const m = Math.max(0, Math.round((Date.now() - t) / 60_000));
      if (!rel) return '';
      return m < 1
        ? ''
        : m < 60
          ? rel.format(-m, 'minute')
          : m < 1440
            ? rel.format(-Math.round(m / 60), 'hour')
            : rel.format(-Math.round(m / 1440), 'day');
    };
    const spot = (k) => {
      if (!at.has(k)) {
        const s = W.sites.get(k);
        if (s) at.set(k, new V(s.x, s.y + Math.min(5, s.top * 0.3), s.z));
      }
      return k === 'news' ? W.life.ship && W.life.ship.at : at.get(k);
    };

    // ---------------- what happens ----------------
    /** { key, k: which building, at, parts: () => what is written, img, to: a page } */
    M.tell = (x, now = false) => {
      if (!pins.has(x.k)) return;
      const i = events.findIndex((e) => e.key === x.key);
      if (i >= 0) {
        Object.assign(events[i], x);
        return;
      }
      events.push(x);
      events.sort((a, b) => b.at - a.at);
      if (events.length > 40) events.length = 40;
      stale = true;
      if (now) {
        next = events.indexOf(x);
        pop(x);
        W.beat = 0;
      }
    };
    let stale = true;
    const line = (x) => {
      const b = el('button', 'wd-ev');
      b.type = 'button';
      const i = el('span', 'wd-ev-i');
      i.append(pins.get(x.k).b.querySelector('.mark').cloneNode(true));
      if (x.img) {
        const p = el('img');
        p.src = x.img;
        p.alt = '';
        p.width = p.height = 20;
        p.loading = 'lazy';
        p.addEventListener('error', () => p.remove());
        i.append(p);
      }
      const t = el('span', 'wd-ev-t');
      t.append(...x.parts());
      const w = ago(x.at);
      b.append(i, t);
      if (w && !x.always) b.append(raw('time', '', w));
      b.addEventListener('click', () => M.go(x.k, x.to));
      const li = el('li');
      li.dataset.key = x.key;
      li.append(b);
      return li;
    };
    const render = () => {
      stale = false;
      if (!events.length) {
        const li = el('li', 'wd-ev-none', 'Nothing has happened for a while. Be the first.');
        list.replaceChildren(li);
        return;
      }
      list.replaceChildren(...events.slice(0, 24).map(line));
    };
    const bubble = $('#wd-pop');
    let shown = null;
    let next = 0;
    function pop(x) {
      /* a short telephone with the chat open: the bubble would hide the island, and the list says the same */ if (
        M.floor &&
        M.floor < 300
      ) {
        shown = null;
        bubble.hidden = true;
        return;
      }
      shown = x;
      bubble.hidden = false;
      bubble.classList.remove('is-on');
      void bubble.offsetWidth;
      bubble.replaceChildren(...x.parts());
      bubble.classList.add('is-on');
      M.roof = box.querySelector('.wd-map-top').getBoundingClientRect().bottom + 10 + bubble.offsetHeight;
      for (const li of list.children) li.classList.toggle('is-on', li.dataset.key === x.key);
      for (const p of pins.values()) p.b.classList.toggle('is-live', p.k === x.k);
      const s = W.sites.get(x.k);
      if (s && W.life.spray && S.mapped)
        W.life.spray(new V(s.x, s.y + s.top * 0.6, s.z), 2.4, ['#FFE3A0', '#FFFFFF', '#F2C66B'], 26, 13, 1, 1.5);
    }

    // ---------------- where things are on the screen ----------------
    const riders = new Map();
    const dot = (id, face, name, badge = 0) => {
      let d = riders.get(id);
      if (!d) {
        d = { e: el(id === 'me' ? 'span' : 'button', `wd-dot${id === 'me' ? ' is-me' : ''}`), i: el('img'), n: raw('b', '', '') };
        if (id !== 'me') {
          d.e.type = 'button';
          d.e.setAttribute('aria-label', 'Somebody of Fort Wallet');
          d.e.addEventListener('click', () => {
            if (ctx.person) ctx.person(id);
          });
        }
        d.i.alt = '';
        d.i.width = d.i.height = 34;
        d.e.append(d.i, d.n);
        dots.append(d.e);
        riders.set(id, d);
      }
      if (d.badge !== badge) {
        d.badge = badge;
        d.e.style.setProperty('--n', window.FWTalk.neon(badge));
      }
      const src = face ? `/folk/${face}-f.webp` : '/img/logo.svg';
      if (d.src !== src) {
        d.src = src;
        d.i.src = src;
      }
      if (id !== 'me' && d.name !== name) {
        d.name = name;
        d.n.textContent = name || '';
      }
      return d;
    };
    const put = (e, w, up = 0) => {
      const off = !w || w[0] < -30 || w[0] > innerWidth + 30 || w[1] < -30 || w[1] > innerHeight + 30;
      if (e.hidden !== off) e.hidden = off;
      if (!off) e.style.transform = `translate(${w[0].toFixed(1)}px,${(w[1] - up).toFixed(1)}px)`;
      return !off;
    };
    const here = new V(0, 0, 0);
    const boxes = [];
    /** each picture, while the map is open */
    M.frame = (t, dt) => {
      if (!M.on) return;
      if (stale) render();
      M.clock = (M.clock || 0) + dt;
      if (M.clock > 3.6 && events.length) {
        M.clock = 0;
        pop(events[next % Math.min(events.length, 12)]);
        next += 1;
      }
      const seen = new Set(['me']);
      {
        const R = S.ridePlace;
        here.set(R.x, R.y || 2, R.z);
        const big = wide();
        const l = [];
        const add = (d, w, r) => {
          if (w) l.push({ d, w, r, x: 0, y: 0 });
          else put(d.e, null);
        };
        add(dot('me', S.who, '', ctx.badge ? ctx.badge() : 0), S.where(here), big ? 25 : 20);
        for (const [id, o] of S.crowd) {
          if (o.gone) continue;
          seen.add(id);
          add(dot(id, o.face, o.name, o.badge), S.where(o.g.position), big ? 21 : 17);
        }
        /* people who stand together do not hide each other: the heads step aside, mine stays */ for (let k = 0; k < 5; k += 1)
          for (let i = 0; i < l.length; i += 1)
            for (let j = i + 1; j < l.length; j += 1) {
              const a = l[i];
              const b = l[j];
              let dx = b.w[0] + b.x - a.w[0] - a.x;
              let dy = (b.w[1] + b.y - a.w[1] - a.y) * 0.74;
              let far = Math.hypot(dx, dy);
              const need = a.r + b.r;
              if (far >= need) continue;
              if (far < 0.6) {
                dx = Math.cos(j * 2.4);
                dy = Math.sin(j * 2.4);
                far = 1;
              }
              const go = (need - far) / far;
              const m = i === 0 ? 0 : 0.5;
              a.x -= dx * go * m;
              a.y -= dy * go * m;
              b.x += dx * go * (1 - m);
              b.y += dy * go * (1 - m);
            }
        for (const { d, w, x, y } of l) {
          d.x = d.x === undefined ? x : d.x + (x - d.x) * 0.16;
          d.y = d.y === undefined ? y : d.y + (y - d.y) * 0.16;
          put(d.e, [w[0] + d.x, w[1] + d.y, w[2]]);
        }
      }
      for (const [id, d] of riders)
        if (!seen.has(id)) {
          d.e.remove();
          riders.delete(id);
        }
      if (W.frame % 2) return;
      boxes.length = 0;
      const l = [];
      const FIRST = ['bank', 'fort', 'trade', 'perps'];
      /* their names find a place before the others */ for (const p of [
        ...FIRST.map((k) => pins.get(k)).filter(Boolean),
        ...[...pins.values()].filter((p) => !FIRST.includes(p.k)),
      ]) {
        const s = spot(p.k);
        l.push([p, s && S.where(s)]);
      }
      const small = !wide();
      const half = small ? 15 : 19;
      if (M.floor) boxes.push([innerWidth / 2, M.floor + 400, innerWidth, 404]);
      /* no name goes under the tabs */ for (const x of l) if (x[1]) boxes.push([x[1][0], x[1][1], half, half]);
      for (const [p, w] of l) {
        const off = !w || w[0] < -30 || w[0] > innerWidth + 30 || w[1] < 0 || w[1] > innerHeight + 20;
        if (off !== p.b.hidden) p.b.hidden = off;
        if (off) continue;
        if (!p.mw) {
          p.b.dataset.m = '2';
          const r = p.b.querySelector('b').getBoundingClientRect();
          p.mw = r.width / 2 + 2;
          p.mh = r.height;
        }
        /* its name below, else above, else the mark alone */ const free = (y) =>
          !boxes.some(
            (o) => Math.abs(o[0] - w[0]) < o[2] + p.mw && Math.abs(o[1] - y) < o[3] + p.mh / 2 && !(o[0] === w[0] && o[1] === w[1])
          );
        const low = w[1] + half + p.mh / 2 + 3;
        const high = w[1] - half - p.mh / 2 - 3;
        const mode = free(low) ? 2 : free(high) ? 3 : 1;
        if (p.mode !== mode) {
          p.mode = mode;
          p.b.dataset.m = String(mode);
        }
        if (mode !== 1) boxes.push([w[0], mode === 2 ? low : high, p.mw, p.mh / 2]);
        p.b.style.transform = `translate(${w[0].toFixed(1)}px,${w[1].toFixed(1)}px) translate(-50%,${mode === 3 ? `calc(-100% + ${half}px)` : `-${half}px`})`;
        p.b.style.zIndex = p.b.classList.contains('is-live') ? '950' : '10';
      }
      if (shown) {
        const s = spot(shown.k);
        const w = s && S.where(s);
        if (w) {
          const b = bubble.offsetWidth / 2 + 10;
          w[0] = Math.min(innerWidth - b, Math.max(b, w[0]));
        }
        const low = !!w && w[1] - half - 12 < M.roof;
        /* no room under the title of the map: it goes below the building */ bubble.classList.toggle('is-low', low);
        put(bubble, w, low ? -(half + 12) : half + 12);
      }
      void t;
    };

    // ---------------- open, closed, gone somewhere ----------------
    /** on a telephone: where the two tabs begin. The card below them is the town or the chat, and the one that waits has no place of its own */ const floor =
      () => (wide() ? 0 : document.querySelector('.wd-tabs').getBoundingClientRect().top);
    const pad = () => {
      const f = $('#wd-feed').getBoundingClientRect();
      const k = $('#wd-talk');
      return wide()
        ? { left: k && !k.hidden ? k.getBoundingClientRect().right : 0, right: innerWidth - f.left, top: 0, bottom: 92 }
        : { right: 0, top: 64, bottom: innerHeight - (floor() || f.top) + 12 };
    };
    M.open = () => {
      if (M.on || !S) return;
      M.on = true;
      ctx.closing();
      root.classList.add('is-map');
      box.hidden = false;
      if (ctx.mapped) ctx.mapped(true);
      button.setAttribute('aria-pressed', 'true');
      for (const p of pins.values()) {
        p.mode = null;
        p.mw = 0;
      }
      stale = true;
      next = 0;
      M.clock = 2.2;
      M.floor = floor();
      S.map(true, true, pad());
      live();
      if (W.sound) W.sound('door');
      $('#wd-map-close').focus({ preventScroll: true });
    };
    /** the town or the chat, a telephone that turns: the island goes back in the middle of what is free */ M.fit = () => {
      if (!M.on) return;
      M.floor = floor();
      if (M.floor && M.floor < 300) {
        shown = null;
        bubble.hidden = true;
      }
      for (const p of pins.values()) {
        p.mode = null;
        p.mw = 0;
      }
      S.fit(pad());
    };
    let breadth = innerWidth;
    addEventListener('resize', () => {
      if (innerWidth === breadth && !wide()) return;
      /* the keyboard of a telephone changes the height alone: nothing moves then */ breadth = innerWidth;
      M.fit();
    });
    const shutIt = (back) => {
      M.on = false;
      root.classList.remove('is-map');
      box.hidden = true;
      if (ctx.mapped) ctx.mapped(false);
      bubble.hidden = true;
      shown = null;
      button.setAttribute('aria-pressed', 'false');
      for (const p of pins.values()) {
        p.mode = null;
        p.w = 0;
        p.b.classList.remove('is-live');
      }
      dots.replaceChildren();
      riders.clear();
      return S.map(false, back);
    };
    M.close = () => {
      if (M.on) shutIt(true);
    };
    M.toggle = () => (M.on ? M.close() : M.open());
    /** to this building; to: a page to open there, else its own */
    M.go = (k, to = null) => {
      if (!pins.has(k)) return;
      const ride = S.mode === 'ride' && k !== 'news';
      if (M.on) shutIt(false);
      if (!ride) {
        visit(k, to);
        return;
      }
      if (W.sound) W.sound('coin');
      S.travel(k).then(() => {
        if (to) open(to, pins.get(k).name, k);
      });
    };
    button.addEventListener('click', M.toggle);
    $('#wd-map-close').addEventListener('click', M.close);

    // ---------------- the others ----------------
    const pic = (x) => (x.photo ? `/api/people/photo/${x.photo}` : null);
    const day = (t) => new Date(t).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' });
    async function live() {
      const r = await ask('/api/world/live');
      if (!r) return;
      for (const x of r.events || [])
        M.tell({
          ...x,
          key: `${x.k}:${x.at}:${x.s || ''}`,
          img: pic(x),
          parts: () =>
            x.k === 'trade'
              ? [
                  x.who ? raw('strong', '', x.who) : el('span', '', 'A member'),
                  ' ',
                  el('span', '', x.buy ? 'bought' : 'sold'),
                  ' ',
                  raw('strong', '', x.s),
                ]
              : x.k === 'launch'
                ? [el('span', '', 'New token:'), ' ', raw('strong', '', `$${x.s}`)]
                : x.k === 'sale'
                  ? [el('span', '', x.sold ? 'Bought from a sale:' : 'New sale:'), ' ', raw('strong', '', x.s || 'token')]
                  : [
                      el('span', '', 'Tokens locked:'),
                      ' ',
                      raw('strong', '', x.s || 'token'),
                      ' ',
                      el('span', '', 'until'),
                      ' ',
                      raw('span', '', day(x.until)),
                    ],
        });
      const c = r.counts || {};
      const say2 = {
        trade: [c.trade, 'swaps today'],
        bet: [c.open, 'questions open'],
        lock: [c.lock, 'locks'],
        launch: [c.launch, 'new this week'],
        sale: [c.sale, 'sales open'],
        post: [c.post, 'payments this week'],
      };
      for (const [k, [n, words]] of Object.entries(say2)) {
        const p = pins.get(k);
        if (!p) continue;
        let e = p.b.querySelector('.wd-now');
        if (!(n > 0)) {
          if (e) e.remove();
          continue;
        }
        if (!e) {
          e = el('small', 'wd-now');
          p.b.querySelector('b').append(e);
        }
        if (e.dataset.n !== String(n)) {
          e.dataset.n = String(n);
          e.replaceChildren(raw('span', '', n.toLocaleString('en-US')), ' ', el('span', '', words));
          p.mw = 0;
        }
      }
    }
    M.live = live;
    M.logo = logo;
    void say;
    return M;
  };
})();
