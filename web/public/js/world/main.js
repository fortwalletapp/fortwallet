'use strict';
// Fort City, part 6: the figures and the buttons. Everything shown comes from the pages that already exist (the wallet, its history, the charts, the news...); a building opens its page
// in a panel, in the same site, so that keys and passwords stay exactly where they are: in that page, on this device. Nothing here signs or sends anything.
(function () {
  const W = window.FWWorld;
  const FW = window.FW;
  const { $, api, fmtUnits, usd, getChains } = FW;
  const root = $('#wd');
  if (!root) return;
  const IN = root.dataset.in === '1';
  const L = W.life;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const raw = (tag, cls, text) => {
    const e = el(tag, cls, text);
    e.translate = false;
    return e;
  };
  const keep = {
    get: (k, d) => {
      try {
        return localStorage.getItem(`fw-world-${k}`) ?? d;
      } catch {
        return d;
      }
    },
    set: (k, v) => {
      try {
        localStorage.setItem(`fw-world-${k}`, v);
      } catch {
        /* private mode */
      }
    },
  };
  const ask = (u) => api('GET', u).catch(() => null);
  /* what is asked while the town is being built, so that it is there when it stands */ const early = new Map();
  const soon = (u) => {
    const p = early.get(u);
    early.delete(u);
    return p || ask(u);
  };
  const wait = (ms) =>
    new Promise((ok) => {
      setTimeout(ok, ms);
    });
  const wide = () => innerWidth > 820;
  const [coinNet, coinAt, coinName] = (root.dataset.coin || '').split(':');
  const pins = new Map(
    [...document.querySelectorAll('.wd-pin')].map((b) => [
      b.dataset.k,
      { b, k: b.dataset.k, name: b.querySelector('b').textContent, href: b.dataset.href, w: 0 },
    ])
  );
  const bar = (p, words) => {
    $('#wd-bar').style.width = `${p}%`;
    if (words) $('#wd-load-s').textContent = words;
  };
  const fail = (lost) => {
    root.classList.add('is-off');
    $('#wd-none').hidden = false;
    $('#wd-no3d').hidden = !!lost;
    $('#wd-lost').hidden = !lost;
    $('#wd-again').hidden = !lost;
    $('#wd-load-s').hidden = true;
    $('.wd-bar').hidden = true;
    root.dataset.ready = 'none';
  };
  let S = null;
  let chains = [];
  const chainOf = (id) => chains.find((c) => c.id === Number(id));
  const shut = () => keep.get('hide', '') === '1';
  const logo = (c, a, s) => FW.tokenUrl(c, a && a !== 'native' ? a : 'native', s || '');
  const netPic = (id) => {
    const c = chainOf(id);
    return c ? FW.netUrl(c) : null;
  };

  // ---------------- the hour and the weather ----------------
  let feast = null;
  /* the first days of the year (year.js) */ let mood = null;
  const hourOf = () => {
    const f = feast ? feast.hour() : null;
    if (f !== null) return f;
    const m = keep.get('hour', 'auto');
    if (m === 'day') return 14.4;
    if (m === 'dusk') return 17.95;
    if (m === 'night') return 22.6;
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  };
  const sky = () => (mood === null ? 0.42 : W.clamp(0.42 - mood * 0.055, 0.08, 0.97));
  let shown = '';
  const setSky = () => {
    if (!S) return;
    const h = hourOf();
    const k = `${h.toFixed(1)}|${sky().toFixed(2)}`;
    if (k === shown) return;
    shown = k;
    S.setHour(h, sky());
    const w = $('#wd-weather');
    w.replaceChildren(
      el('span', '', 'Weather:'),
      ' ',
      el('span', '', sky() > 0.7 ? 'dark clouds' : sky() > 0.5 ? 'clouds' : sky() > 0.3 ? 'a few clouds' : 'clear sky'),
      '. '
    );
    if (mood !== null)
      w.append(raw('span', '', `ETH ${mood >= 0 ? '+' : '−'}${Math.abs(mood).toFixed(1)}%`), ' ', el('span', '', 'in 24 hours.'));
  };

  // ---------------- what is said ----------------
  let hunt = null;
  /* the hidden chests (hunt.js) */ let mates = null;
  /* the islands of one's agents (agents.js) */ let M = null;
  /* the map (map.js) */ let talk = null;
  /* what people say to each other (talk.js) */ let hush = 0;
  const say = (...parts) => {
    const s = $('#wd-say');
    clearTimeout(hush);
    s.replaceChildren(...parts);
    s.classList.add('is-on');
    hush = setTimeout(() => s.classList.remove('is-on'), 5200);
  };
  const card = (x) => {
    // { img, title, said: the title is ours, to be translated, sub, lines: [[label, value]], acts: [[text, f | href, main]] }
    const c = $('#wd-card');
    if (card.shut) {
      const f = card.shut;
      card.shut = null;
      f();
    }
    if (!x) {
      c.hidden = true;
      W.focusBalloon = null;
      return;
    }
    c.className = `wd-card${x.cls ? ` ${x.cls}` : ''}`;
    if (x.tone) c.style.setProperty('--n', x.tone);
    card.shut = x.shut || null;
    const top = el('div', 'wd-card-top');
    if (x.img) {
      const i = el('img');
      i.src = x.img;
      i.alt = '';
      i.width = i.height = 46;
      top.append(i);
    }
    const t = el('div');
    t.append((x.said ? el : raw)('strong', '', x.title));
    if (x.sub) {
      const p = el('p', 'small');
      p.append(...[x.sub].flat());
      t.append(p);
    }
    const shutIt = el('button', 'wd-round');
    shutIt.type = 'button';
    shutIt.setAttribute('aria-label', 'Close');
    shutIt.append(raw('span', '', '×'));
    shutIt.addEventListener('click', () => card(null));
    top.append(t, shutIt);
    const dl = el('dl');
    for (const [k, v, cls] of x.lines || []) {
      const d = el('div');
      d.append(typeof k === 'string' ? el('dt', '', k) : k, raw('dd', cls || '', v));
      dl.append(d);
    }
    const row = el('div', 'wd-card-acts');
    for (const [text, go, main] of x.acts || []) {
      const b = el('button', `btn btn-sm ${main ? 'btn-safe' : 'btn-neutral'}`, text);
      b.type = 'button';
      b.addEventListener('click', () => {
        if (typeof go === 'string') {
          card(null);
          if (/^\/signup/.test(go)) location.href = go;
          else open(go, x.title, null, x.said);
        } else go();
      });
      row.append(b);
    }
    c.replaceChildren(top, ...(dl.children.length ? [dl] : []), row);
    c.hidden = false;
  };

  // ---------------- the panel: the real page, in the town ----------------
  const panel = $('#wd-panel');
  const frame = $('#wd-frame');
  let inside = null;
  let back = null;
  const path = (href) => {
    const u = new URL(href, location.origin);
    return u.origin === location.origin ? u.pathname + u.search + u.hash : null;
  };
  let shutting = 0;
  /* a place that is closing must not hide the one that opens behind it, on a slow telephone */ function open(
    href,
    name,
    k = null,
    said = !!k
  ) {
    const to = path(href);
    if (!to) return;
    clearTimeout(shutting);
    if (!IN && /^\/(signup|login|app)/.test(to)) {
      location.href = to;
      return;
    }
    back = back || document.activeElement;
    inside = k;
    $('#wd-panel-name').textContent = name;
    $('#wd-panel-name').translate = !!said;
    $('#wd-panel-full').href = to;
    const p = k && pins.get(k);
    $('#wd-panel-mark').replaceChildren(...(p ? [p.b.querySelector('.mark').cloneNode(true)] : []));
    if (frame.dataset.to !== to) {
      frame.classList.add('is-late');
      frame.dataset.to = to;
      frame.src = to;
    }
    panel.hidden = false;
    requestAnimationFrame(() => root.classList.add('has-panel'));
    card(null);
    if (S) {
      S.shift = wide() ? 0.2 : 0;
      S.sheet = wide() ? 0 : 0.26;
      S.quiet = !wide(); /* on a telephone the page covers most of the town */
    }
    setTimeout(() => $('#wd-panel-close').focus({ preventScroll: true }), 60);
  }
  function close() {
    if (panel.hidden) return;
    root.classList.remove('has-panel');
    W.focus = null;
    if (S) {
      S.shift = S.sheet = 0;
      S.quiet = false;
      S.stir(6);
      if (S.mode === 'look') S.fly({ r: Math.min(S.rig.r * 1.5, 210), el: Math.max(S.rig.el, 0.34) }, 1.5);
    }
    shutting = setTimeout(() => {
      if (!root.classList.contains('has-panel')) {
        panel.hidden = true;
      }
    }, 320);
    if (inside === 'bank' || (doors && doors.on && !doors.open)) setTimeout(() => gates(true), 400);
    inside = null;
    if (back && back.isConnected) back.focus({ preventScroll: true });
    back = null;
    purse(true);
  }
  frame.addEventListener('load', () => {
    frame.classList.remove('is-late');
    try {
      const l = frame.contentWindow.location;
      if (l.origin === location.origin && /^\/login/.test(l.pathname)) {
        location.href = `/login?next=world`;
      }
    } catch {
      /* never another site: the policy of the page forbids it */
    }
  });
  $('#wd-panel-close').addEventListener('click', close);
  // the page in the panel says that something left: a coin crosses the bridge of light to its network, and the amounts are read again
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data) return;
    if (e.data.fw === 'tx' && Number.isInteger(e.data.chainId)) {
      depart(e.data.chainId);
      setTimeout(() => purse(true), 9000);
      setTimeout(news, 12000);
    }
    if (e.data.fw === 'chest') {
      L.fireworks(14);
      if (W.sound) W.sound('gift');
      setTimeout(() => purse(true), 5000);
    }
    if (e.data.fw === 'path' && typeof e.data.path === 'string' && e.data.path.startsWith('/'))
      $('#wd-panel-full').href = path(e.data.path) || '#';
  });
  const depart = (id) => {
    const i = (L.isles || []).find((x) => x.id === id);
    if (i && i.way && S) {
      L.cross(i);
      if (W.sound) W.sound('coin');
    }
  };

  // ---------------- the places ----------------
  const been = new Set((keep.get('been', '') || '').split(',').filter(Boolean));
  const count = () => {
    const n = [...pins.keys()].filter((k) => been.has(k)).length;
    $('#wd-seen').replaceChildren(raw('strong', '', `${n} / ${pins.size}`), ' ', el('span', '', 'places visited'));
    root.classList.toggle('has-been', n > 2 && n < pins.size);
    for (const [k, p] of pins) p.b.classList.toggle('is-new', !been.has(k));
    for (const b of document.querySelectorAll('.wd-places [data-k]')) b.classList.toggle('is-new', !been.has(b.dataset.k));
    return n;
  };
  function visit(k, to = null) {
    const p = pins.get(k);
    if (!p) return;
    const first = !been.has(k);
    been.add(k);
    keep.set('been', [...been].join(','));
    const n = count();
    if (W.sound) W.sound('door');
    W.focus = k;
    if (S && k !== 'news') {
      S.shift = wide() ? 0.2 : 0;
      S.sheet = wide() ? 0 : 0.26;
      if (S.mode === 'ride') ride(false);
      S.see(k, 1.7);
    }
    open(to || p.href, p.name, k);
    if (first && n === pins.size) {
      keep.set('all', '1');
      say(el('span', '', 'You have been everywhere. The town lights its fireworks for you.'));
      setTimeout(() => L.fireworks(14), 900);
    }
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (b && b.dataset.k && b.tagName === 'BUTTON') {
      for (const d of document.querySelectorAll('.wd-sheet[open]')) d.close();
      (M && M.on ? M.go : visit)(b.dataset.k);
      return;
    }
    const c = e.target.closest('[data-close]');
    if (c) c.closest('dialog').close();
  });
  $('#wd-list-open').addEventListener('click', () => $('#wd-list').showModal());
  $('#wd-set-open').addEventListener('click', () => {
    if (S) $('#wd-pixels').textContent = S.pixels().join(' × ');
    $('#wd-set').showModal();
  });
  for (const d of document.querySelectorAll('.wd-sheet'))
    d.addEventListener('click', (e) => {
      if (e.target === d) d.close();
    });
  if ($('#wd-bell'))
    $('#wd-bell').addEventListener('click', (e) => {
      open(e.currentTarget.dataset.href, 'Alerts');
      $('#wd-bell-n').hidden = true;
    });

  // ---------------- the names above the buildings ----------------
  const V = W.T.Vector3;
  const spots = new Map();
  let names = true;
  const taken = [];
  function label(t) {
    if (!spots.size) {
      for (const [k, p] of pins) {
        const s = W.sites.get(k);
        if (s) spots.set(k, new V(s.x, s.y + s.top + 3.2, s.z));
        p.spot = spots.get(k);
      }
    }
    if (W.frame % 2) return;
    taken.length = 0;
    const list = [];
    for (const p of pins.values()) {
      const at = p.k === 'news' ? L.ship && L.ship.at : p.spot;
      const w = at && S.where(at);
      list.push([p, w]);
    }
    list.sort((a, b) => (a[1] ? a[1][2] : 1e9) - (b[1] ? b[1][2] : 1e9));
    const W0 = innerWidth;
    const H0 = innerHeight;
    const big = wide();
    const ride2 = S.mode === 'ride';
    for (const [p, w] of list) {
      const off = !w || w[0] < -40 || w[0] > W0 + 40 || w[1] < 46 || w[1] > H0 - 70 || !names || (ride2 && w[2] > 130);
      if (off) {
        if (!p.b.hidden) p.b.hidden = true;
        continue;
      }
      const [x, y, d] = w;
      if (p.b.hidden) {
        p.b.hidden = false;
      }
      const far = d > (big ? 330 : 250);
      const hit = (q, r, s) => taken.some((o) => Math.abs(o[0] - q) < o[2] + r && Math.abs(o[1] - y) < o[3] + s);
      const half = p.w || (p.w = p.b.scrollWidth / 2) || 60;
      let mode = far ? 1 : 2;
      if (mode === 2 && hit(x, half + 2, 16)) mode = 1;
      if (mode === 1 && hit(x, 17, 17)) mode = 0;
      if (p.mode !== mode) {
        p.mode = mode;
        p.b.dataset.m = String(mode);
      }
      if (mode) taken.push([x, y, mode === 2 ? half : 17, 17]);
      const to = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
      if (p.to !== to) {
        p.to = to;
        p.b.style.transform = to;
      }
      const z = Math.max(1, 900 - Math.round(d / 3));
      if (p.z !== z) {
        p.z = z;
        p.b.style.zIndex = String(z);
      }
    }
    void t;
  }

  // ---------------- what is pressed in the town ----------------
  const pct = (x) => (x === null || x === undefined ? '' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}%`);
  const tone = (x) => (x > 0 ? 'chg-up' : x < 0 ? 'chg-down' : '');
  let freed = 0;
  function tapped(x, y) {
    if (S.mode === 'ride' && S.flies() && !coarse()) {
      if (!S.held()) S.grab();
      return;
    } /* to fly, a press takes the mouse */
    if ($('#wd-card').hidden === false) card(null);
    const h = S.pick(x, y);
    if (!h) return;
    if (h.site) {
      if (pins.has(h.site)) (M && M.on ? M.go : visit)(h.site);
      return;
    }
    if (h.agent) {
      mates.press(h.agent);
      return;
    }
    if (h.person) {
      if (talk) talk.person(h.person);
      return;
    }
    if (h.bubble) {
      const b = h.bubble;
      L.pop(b);
      const d = b.data || {};
      card({
        img: b.img,
        title: `+${b.amount} ${b.symbol}`,
        sub: [el('span', '', 'Received on'), ' ', raw('span', '', b.chain)],
        lines: [
          ...(b.usd ? [['Value', usd(b.usd)]] : []),
          ...(d.from ? [['From', d.from]] : []),
          ...(d.at ? [['When', new Date(d.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })]] : []),
        ],
        acts: [['See it in the history', '/app/history', true]],
      });
      return;
    }
    if (h.balloon) {
      const b = h.balloon;
      const d = b.data;
      W.focusBalloon = b;
      card({
        img: b.img,
        title: d.s,
        sub: [
          raw('span', '', d.n || ''),
          ...(d.n ? [' · '] : []),
          el('span', '', d.here ? 'Bought here this week' : 'Traded a lot right now'),
        ],
        lines: [
          ...(d.usd ? [['Price', FW.price(d.usd)]] : []),
          ...(d.ch !== null && d.ch !== undefined ? [['24 hours', pct(d.ch), tone(d.ch)]] : []),
        ],
        acts: pins.has('trade') ? [['See its chart', `${IN ? '/app' : ''}/market/${d.net}/${d.a}`, true]] : [],
      });
      return;
    }
    if (h.stack) {
      const s = h.stack;
      card({
        img: s.img,
        title: shut() ? s.s : `${s.amount} ${s.s}`,
        sub: [el('span', '', 'In your wallet')],
        lines: shut() ? [] : [['Value', usd(s.usd || 0)]],
        acts: [['Send', '/app/send', true], ...(pins.has('swap') ? [['Swap', '/app/trade']] : [])],
      });
      return;
    }
    if (h.isle) {
      const i = h.isle;
      const l = (i.assets || []).slice(0, 4);
      card({
        img: i.img,
        title: i.name,
        sub: [el('span', '', IN ? (l.length ? 'What you hold here' : 'You hold nothing here yet') : 'One of the networks of the wallet')],
        lines: shut()
          ? []
          : l.map((a) => [
              raw('dt', '', a.symbol),
              `${fmtUnits(a.balance, a.decimals, 5)}${a.usd ? ` · ${usd((Number(a.balance) / 10 ** a.decimals) * a.usd)}` : ''}`,
            ]),
        acts: IN
          ? [
              [
                'Receive here',
                i.id === 501
                  ? '/app/receive?tab=sol'
                  : chainOf(i.id) && chainOf(i.id).symbol === 'BTC'
                    ? '/app/receive?tab=btc'
                    : '/app/receive',
                true,
              ],
              ...(pins.has('swap') && chainOf(i.id) && chainOf(i.id).symbol !== 'BTC'
                ? [['Bring money here', `/app/trade?from=${i.id === 1 ? 8453 : 1}&to=${i.id}`]]
                : []),
            ]
          : [],
      });
    }
  }
  function hovered(x, y) {
    if (hovered.t && performance.now() - hovered.t < 60) return;
    hovered.t = performance.now();
    const h = S.pick(x, y);
    $('#wd-view').style.cursor = h && (h.site ? pins.has(h.site) : true) ? 'pointer' : 'grab';
    for (const p of pins.values()) p.b.classList.toggle('is-near', !!h && h.site === p.k);
  }

  // ---------------- the ride ----------------
  /** the keys as they are printed on this keyboard: W A S D, or Z Q S D. What counts is where they are, the same place everywhere */
  const CAPS = { KeyW: 'W', KeyA: 'A', KeyS: 'S', KeyD: 'D' };
  const learn = (code, key) => {
    if (CAPS[code] && /^\p{L}$/u.test(key || '')) CAPS[code] = key.toUpperCase();
  };
  if (/^fr\b(?!-(ca|ch))/i.test(navigator.language || '')) {
    learn('KeyW', 'z');
    learn('KeyA', 'q');
  }
  if (navigator.keyboard && navigator.keyboard.getLayoutMap)
    navigator.keyboard.getLayoutMap().then(
      (m) => {
        for (const k of Object.keys(CAPS)) learn(k, m.get(k));
      },
      () => {
        /* the browser keeps it for itself */
      }
    );
  const four = () => `${CAPS.KeyW} ${CAPS.KeyA} ${CAPS.KeyS} ${CAPS.KeyD}`;
  const coarse = () => matchMedia('(pointer: coarse)').matches;
  /** to fly, each key does one thing: up and down, turn, lean */ const HAND = {
    up: [
      ['KeyW', 'Space', 'PageUp'],
      ['KeyS', 'KeyC', 'KeyX', 'PageDown'],
    ],
    turn: [
      ['KeyD', 'Numpad9'],
      ['KeyA', 'Numpad7'],
    ],
    lean: [
      ['ArrowUp', 'Numpad8'],
      ['ArrowDown', 'Numpad5', 'Numpad2'],
    ],
    side: [
      ['ArrowRight', 'Numpad6'],
      ['ArrowLeft', 'Numpad4'],
    ],
  };
  const FLY = new Set([...Object.values(HAND).flat(2), 'ShiftLeft', 'ShiftRight']);
  const keys = new Set();
  const push = () => {
    if (S.flies()) {
      for (const [k, [more, less]] of Object.entries(HAND))
        S.push[k] = (more.some((c) => keys.has(c)) ? 1 : 0) - (less.some((c) => keys.has(c)) ? 1 : 0);
      Object.assign(S.push, { hand: true, x: 0, y: 0, fast: keys.has('shift') });
      return;
    }
    S.push.hand = false;
    const x = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('q') || keys.has('arrowleft') ? 1 : 0);
    const y = (keys.has('w') || keys.has('z') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0);
    S.push.x = x;
    S.push.y = y;
    S.push.fast = keys.has('shift');
    S.push.up = (keys.has(' ') ? 1 : 0) - (keys.has('c') || keys.has('x') ? 1 : 0);
  };
  /** what one's thumb can press, for what one rides */ const thumbs = () => {
    const touch = coarse();
    const on = !!S && S.mode === 'ride' && touch;
    $('#wd-stick').hidden = $('#wd-fast').hidden = !on;
    const f = on && S.flies();
    $('#wd-down').hidden = !f;
    $('#wd-up').hidden = !(f || (on && S.steed !== 'car'));
    $('#wd-up').setAttribute('aria-label', f ? 'Go up' : 'Jump');
    root.classList.toggle('is-flying', !!f);
    if (S) S.push.hand = !touch && S.flies();
    panelOf();
    legend();
  };
  // ---- how high, how fast, how it leans; from outside or from the seat; the keys, on a computer
  const dash = $('#wd-dash');
  const eye = $('#wd-eye');
  const seated = () => !!S && S.mode === 'ride' && S.steed !== 'coin';
  function panelOf() {
    const on = seated();
    dash.hidden = !on;
    if (!on) return;
    const f = S.flies();
    $('#wd-hz').hidden = $('#wd-dh').hidden = !f;
    eye.setAttribute('aria-pressed', String(!!S.seat));
    eye.setAttribute('aria-label', S.seat ? 'Look from outside' : 'Look from the seat');
  }
  const sit = (on) => {
    if (!seated()) return;
    S.seat = on;
    keep.set('seat', on ? '1' : '');
    panelOf();
    S.stir();
  };
  eye.addEventListener('click', () => {
    sit(!S.seat);
    $('#wd-view').focus({ preventScroll: true });
  });
  const gauge = () => {
    if (dash.hidden || W.frame % 3) return;
    const R = S.ridePlace;
    const v = String(Math.round(Math.abs(R.speed ?? R.v) * 3.6));
    const a = $('#wd-dv').firstElementChild;
    if (a.textContent !== v) a.textContent = v;
    if (!S.flies()) return;
    const h = String(Math.round(R.lift));
    const b = $('#wd-dh').firstElementChild;
    if (b.textContent !== h) b.textContent = h;
    const q = S.wing();
    const i = $('#wd-hz').firstElementChild;
    i.style.transform = `rotate(${(-q.q * 57.3).toFixed(1)}deg) translateY(${(-q.p * 34).toFixed(1)}px)`;
    i.nextElementSibling.style.transform = `translate(${(S.stick.x * 14).toFixed(1)}px,${(-S.stick.y * 14).toFixed(1)}px)`;
    i.nextElementSibling.hidden = !S.held();
  };
  let calm = 0;
  function legend(show = false) {
    const box = $('#wd-keys');
    clearTimeout(calm);
    box.classList.remove('is-calm');
    const on = !!S && S.mode === 'ride' && !coarse() && (show || keep.get('keys', '1') === '1');
    box.hidden = !on;
    if (!on) return;
    const C = CAPS;
    const arrows = ['↑', '↓', '←', '→'];
    const view = S.steed === 'coin' ? [] : [[['V'], 'From the seat, from outside']];
    const rows = S.flies()
      ? [
          [[C.KeyW, C.KeyS], 'Up, down'],
          [[C.KeyA, C.KeyD], 'Turn'],
          [arrows, 'Lean, or with the mouse'],
          [['Shift'], 'Faster'],
          [['Esc'], 'Free the mouse'],
          ...view,
          [['T'], 'Talk to the town'],
          [['H'], 'Hide or show the keys'],
        ]
      : [
          [[C.KeyW, C.KeyA, C.KeyS, C.KeyD], S.steed === 'car' ? 'Drive' : 'Ride'],
          ...(S.steed === 'car' ? [] : [[['Space'], 'Jump']]),
          [['Shift'], 'Faster'],
          ...view,
          [['T'], 'Talk to the town'],
          [['H'], 'Hide or show the keys'],
        ];
    box.replaceChildren(
      ...rows.map(([l, text]) => {
        const li = el('li');
        const s = raw('span', 'wd-caps');
        s.append(...l.map((k) => (k.length > 1 ? el : raw)('kbd', '', k)));
        li.append(s, el('span', '', text));
        return li;
      })
    );
    calm = setTimeout(() => box.classList.add('is-calm'), 26_000);
  }
  function ride(on) {
    if (!S) return;
    if (on && (!mine || !steed) && folk) {
      faces();
      return;
    }
    S.ride(on);
    root.classList.toggle('is-ride', on);
    $('#wd-ride').setAttribute('aria-pressed', String(on));
    const touch = coarse();
    S.push = { x: 0, y: 0, fast: false, up: 0 };
    S.seat = keep.get('seat', '') === '1';
    thumbs();
    if (!on) {
      keys.clear();
      $('#wd-near').hidden = true;
    } else {
      card(null);
      if (!panel.hidden) close();
      if (S.flies() && !touch) S.grab();
      say(
        S.flies()
          ? touch
            ? el(
                'span',
                '',
                'The blades start. Push the circle and it flies that way, forwards or backwards. The two arrows go up, and down to land.'
              )
            : el(
                'span',
                '',
                `Hold ${CAPS.KeyW} to take off, ${CAPS.KeyS} to come down. The mouse or the arrows lean it, ${CAPS.KeyA} and ${CAPS.KeyD} turn it.`
              )
          : touch
            ? el('span', '', 'Slide your thumb on the circle to ride. The other thumb turns the view.')
            : S.steed === 'car'
              ? el('span', '', `${four()} or the arrows to drive, Shift to go faster.`)
              : el('span', '', `${four()} or the arrows to ride, Shift to go faster, Space to jump.`)
      );
      $('#wd-view').focus({ preventScroll: true });
      if (W.sound) W.sound('coin');
    }
  }
  $('#wd-ride').addEventListener('click', () => ride(S.mode !== 'ride'));
  addEventListener('keydown', (e) => {
    if (!S || e.target.closest('input, textarea, select, dialog, .wd-panel') || e.ctrlKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    learn(e.code, e.key);
    if (k === 'escape' && performance.now() - freed < 500) return;
    /* it gave the mouse back, nothing more */ if (k === 'm' && M && panel.hidden) {
      M.toggle();
      return;
    }
    if (k === 't' && talk && panel.hidden && !e.repeat) {
      talk.open(true);
      e.preventDefault();
      return;
    }
    if (k === 'escape' && talk && talk.shown()) {
      talk.shut();
      return;
    }
    if (k === 'escape' && M && M.on) {
      M.close();
      return;
    }
    if (M && M.on) return;
    if (k === 'escape') {
      if (!$('#wd-card').hidden) card(null);
      else if (!panel.hidden) close();
      else if (S.mode === 'ride') ride(false);
      return;
    }
    if (S.mode === 'ride') {
      if (k === 'v' && !e.repeat) {
        sit(!S.seat);
        return;
      }
      if (k === 'h' && !e.repeat) {
        const box = $('#wd-keys');
        const on = box.hidden || box.classList.contains('is-calm');
        keep.set('keys', on ? '1' : '0');
        legend(on);
        return;
      }
      if (S.flies() && FLY.has(e.code) && !(e.code === 'Space' && e.target.closest('button, a'))) {
        keys.add(e.code);
        if (k === 'shift') keys.add(k);
        push();
        e.preventDefault();
        return;
      }
      if (k === ' ' && !e.target.closest('button, a')) {
        S.hop();
        e.preventDefault();
      }
      if (k === 'enter' && $('#wd-chest-go') && !$('#wd-chest-go').hidden && !e.target.closest('button, a')) {
        $('#wd-chest-go').click();
        return;
      }
      if (k === 'enter' && !$('#wd-near').hidden && !e.target.closest('button, a')) {
        $('#wd-near').click();
        return;
      }
      if (/^([wasdqz]|arrow\w+|shift)$/.test(k)) {
        keys.add(k);
        push();
        e.preventDefault();
      }
      return;
    }
    if (document.activeElement !== $('#wd-view')) return;
    if (/^arrow/.test(k)) {
      S.rig.vaz += k === 'arrowleft' ? -1.2 : k === 'arrowright' ? 1.2 : 0;
      S.rig.vel += k === 'arrowup' ? 0.7 : k === 'arrowdown' ? -0.7 : 0;
      e.preventDefault();
    }
    if (k === '+' || k === '=') S.rig.zoom = Math.max(14, S.rig.zoom * 0.85);
    if (k === '-') S.rig.zoom = Math.min(470, S.rig.zoom * 1.18);
  });
  addEventListener('keyup', (e) => {
    keys.delete(e.key.toLowerCase());
    keys.delete(e.code);
    if (S && S.mode === 'ride') push();
  });
  addEventListener('blur', () => {
    keys.clear();
    if (S) push();
  });
  {
    const s = $('#wd-stick');
    const i = s.firstElementChild;
    let id = null;
    const move = (e) => {
      const b = s.getBoundingClientRect();
      const R = b.width / 2;
      let x = (e.clientX - b.left - R) / R;
      let y = (e.clientY - b.top - R) / R;
      const l = Math.hypot(x, y);
      if (l > 1) {
        x /= l;
        y /= l;
      }
      i.style.transform = `translate(${x * R * 0.62}px,${y * R * 0.62}px)`;
      S.push.x = x;
      S.push.y = -y;
      S.push.hand = false;
    };
    s.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      s.setPointerCapture(id);
      move(e);
      e.preventDefault();
    });
    s.addEventListener('pointermove', (e) => {
      if (e.pointerId === id) move(e);
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      i.style.transform = '';
      S.push.x = S.push.y = 0;
    };
    s.addEventListener('pointerup', end);
    s.addEventListener('pointercancel', end);
    const f = $('#wd-fast');
    f.addEventListener('pointerdown', () => {
      S.push.fast = true;
      f.classList.add('is-on');
    });
    for (const x of ['pointerup', 'pointercancel', 'pointerleave'])
      f.addEventListener(x, () => {
        if (S) S.push.fast = false;
        f.classList.remove('is-on');
      });
    for (const [q, w] of [
      ['#wd-up', 1],
      ['#wd-down', -1],
    ]) {
      const b = $(q);
      b.addEventListener('pointerdown', (e) => {
        if (!S) return;
        if (S.flies()) S.push.up = w;
        else S.hop();
        b.classList.add('is-on');
        e.preventDefault();
      });
      for (const x of ['pointerup', 'pointercancel', 'pointerleave'])
        b.addEventListener(x, () => {
          if (S) S.push.up = 0;
          b.classList.remove('is-on');
        });
    }
  }
  let near = '';
  const nearby = () => {
    const n = S.near;
    const k = n ? n.site || `isle${n.isle.i}` : '';
    if (k === near) return;
    near = k;
    const b = $('#wd-near');
    if (!n || (n.site && !pins.has(n.site))) {
      b.hidden = true;
      return;
    }
    b.replaceChildren(el('span', '', 'Go in:'), ' ', n.site ? el('span', '', pins.get(n.site).name) : raw('span', '', n.isle.name));
    b.hidden = false;
    b.onclick = () => {
      if (n.site) visit(n.site);
      else {
        const w = S.where(n.isle.at);
        card(null);
        if (w) tapped(w[0], w[1]);
      }
    };
  };

  // ---------------- the figures ----------------
  let last = null;
  const coins = new Map();
  async function purse(fresh) {
    if (!IN) return;
    const r = await soon(`/api/portfolio?quick=1${fresh ? '&fresh=1' : ''}`);
    if (!r) return;
    last = r;
    let sum = 0;
    let was = 0;
    const by = new Map();
    let mine = 0n;
    let dec = 18;
    for (const c of r.chains || [])
      for (const a of c.assets || []) {
        const n = Number(a.balance) / 10 ** a.decimals;
        if (coinAt && String(c.chainId) === coinNet && a.token && String(a.token).toLowerCase() === coinAt.toLowerCase()) {
          mine += BigInt(a.balance);
          dec = a.decimals;
        }
        if (!a.usd || !a.known || !(n > 0)) continue;
        const v = n * a.usd;
        sum += v;
        was += v / (1 + (a.change24h || 0) / 100);
        const x = by.get(a.symbol) || { s: a.symbol, usd: 0, n: 0, img: logo(c.chainId, a.token, a.symbol) };
        x.usd += v;
        x.n += n;
        by.set(a.symbol, x);
      }
    const show = () => {
      const h = shut();
      $('#wd-sum').textContent = h ? '••••••' : usd(sum);
      const ch = $('#wd-change');
      ch.replaceChildren();
      if (!h && was > 0) ch.append(FW.changeEl(((sum - was) / was) * 100));
      $('#wd-purse').setAttribute('aria-pressed', String(h));
      if ($('#wd-coin-n') && !(doors && doors.on))
        $('#wd-coin-n').textContent = h || !mine ? `$${coinName}` : `${fmtUnits(mine, dec, 0)} $${coinName}`;
      chip();
    };
    purse.show = show;
    show();
    const list = [...by.values()]
      .filter((x) => x.usd >= 0.01)
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 11)
      .map((x) => ({ ...x, amount: x.n >= 1000 ? Math.round(x.n).toLocaleString('en-US') : String(Number(x.n.toPrecision(5))) }));
    const k = list.map((x) => `${x.s}:${Math.round(Math.log2(1 + x.usd) * 3)}`).join();
    if (k !== coins.k) {
      coins.k = k;
      await L.treasure(list);
    } else
      for (const s of L.stacks || []) {
        const x = list.find((y) => y.s === s.s);
        if (x) Object.assign(s, { usd: x.usd, amount: x.amount });
      }
    for (const i of L.isles || []) {
      const c = (r.chains || []).find((x) => x.chainId === i.id);
      i.assets = c ? c.assets.filter((a) => a.known && BigInt(a.balance) > 0n) : [];
    }
    if (r.updating && !purse.again) {
      purse.again = true;
      setTimeout(() => {
        purse.again = false;
        purse();
      }, 6000);
    }
  }
  // ---------------- the doors that our token opens (lib/doors.js), and the boards in front of them ----------------
  let doors = null;
  const n0 = (x) => Math.floor(x).toLocaleString('en-US');
  const spare = (k) =>
    doors && doors.on && !doors.open && doors.list.includes(k) && doors.tries && doors.tries.free > 0 ? doors.tries.left : null;
  /* the free tries that are left, the same ones for every section */ const closed = (k) =>
    !!doors && doors.on && !doors.open && doors.list.includes(k) && !(spare(k) > 0);
  const chip = () => {
    const c = $('#wd-coin');
    if (!c || !doors || !doors.on) return;
    const k = Math.min(1, (doors.have || 0) / doors.hold);
    c.classList.toggle('is-short', !doors.open);
    c.style.setProperty('--k', k.toFixed(3));
    $('#wd-coin-n').textContent = shut()
      ? `$${coinName}`
      : doors.open
        ? `${n0(doors.have || 0)} $${coinName}`
        : `${n0(doors.have || 0)} / ${n0(doors.hold)}`;
  };
  async function gates(fresh) {
    const was = doors;
    doors = IN
      ? await ask(`/api/doors${fresh ? '?fresh=1' : ''}`)
      : world && world.costs && world.costs.hold
        ? { on: true, open: false, hold: world.costs.hold, list: world.costs.doors, have: 0 }
        : null;
    const mark = (b, k) => b.classList.toggle('is-shut', IN && closed(k));
    {
      const e = $('#wd-tries');
      const n = IN && doors && doors.on && !doors.open && doors.tries ? doors.tries.left : 0;
      if (e) {
        e.hidden = !(n > 0);
        e.textContent = n > 0 ? String(n) : '';
        e.setAttribute('aria-label', n > 0 ? `Free tries left: ${n}` : '');
      }
    }
    for (const [k, p] of pins) mark(p.b, k);
    for (const b of document.querySelectorAll('.wd-places [data-k]')) mark(b, b.dataset.k);
    chip();
    signs();
    if (was && was.on && !was.open && doors && doors.open) {
      say(el('span', '', 'All the doors are open.'));
      if (W.sound) W.sound('gift');
      L.fireworks(9);
    }
  }
  const PAID = { lock: 'lock', launch: 'launch', sale: 'sale', pocket: 'pocket', pact: 'pact', bet: 'bet' };
  const money = (x) => `$${Number.isInteger(x) ? x : x.toFixed(2)}`;
  function signs() {
    const c = world && world.costs;
    if (!c || !world.fort) return;
    if (W.dressing && W.dressing.hold) W.dressing.hold(c.hold || 0);
    const S0 = `$${world.fort.s}`;
    const l = [];
    for (const k of pins.keys()) {
      const usd1 = PAID[k] && c.usd[k];
      if (usd1) l.push({ k, top: `${money(usd1 / 2)} in ${S0}`, sub: `or ${money(usd1)} in dollars`, shut: IN && closed(k) });
      else if (c.hold && c.doors.includes(k))
        l.push({
          k,
          top: `${n0(c.hold)} ${S0}`,
          sub:
            IN && doors && doors.open
              ? 'This door is open to you'
              : spare(k) > 0
                ? `free tries left: ${spare(k)}`
                : c.tries > 0 && !IN
                  ? `after ${c.tries} free tries`
                  : 'open this door',
          shut: IN && closed(k),
        });
    }
    if (pins.has('bank')) l.push({ k: 'bank', top: S0, sub: c.hold ? `${n0(c.hold)} open everything` : 'The money of the town' });
    L.boards(l).catch(() => {});
  }
  document.addEventListener('fw-paid', () => {
    gates(true);
    purse(true);
  });

  // ---------------- the others, and the shop ----------------
  let sky0 = null;
  let beat = 0;
  async function here() {
    if (!S || document.hidden) return;
    const riding = S.mode === 'ride' && IN;
    const p = S.ridePlace;
    const r = riding
      ? await api('POST', '/api/city/here', { x: p.x, z: p.z, a: p.a, h: Math.min(190, p.high || 0) }).catch(() => null)
      : await ask('/api/city/here');
    if (!r) return;
    if (hunt) hunt.heardOf(r.hunt);
    S.others(r.who);
    if (talk) talk.heardOf(r);
    const n = r.n + (riding ? 1 : 0);
    const c = $('#wd-here');
    if (c) {
      c.hidden = n < 2;
      c.replaceChildren(raw('strong', '', String(n)), ' ', el('span', '', 'riding now'));
    }
    if (sky0 !== null && r.sky.n > sky0) {
      L.fireworks(16);
      const by = r.sky.by;
      if (M)
        M.tell(
          {
            key: `sky:${r.sky.n}`,
            k: 'fort',
            at: Date.now(),
            parts: () => [
              by ? raw('strong', '', by) : el('span', '', 'Somebody'),
              ' ',
              el('span', '', 'has offered fireworks to the town.'),
            ],
          },
          true
        );
      if (by) say(raw('strong', '', by), ' ', el('span', '', 'has offered fireworks to the town.'));
      else say(el('span', '', 'Somebody has offered fireworks to the town.'));
    }
    sky0 = r.sky.n;
  }
  const pulse = () => {
    clearTimeout(beat);
    here().finally(() => {
      beat = setTimeout(pulse, S && S.mode === 'ride' ? 1500 : 5000);
    });
  };
  // who one is here: one of the figures of the town (people.js), chosen at the first ride, and changed at any time
  const looks = [...document.querySelectorAll('#wd-faces [data-who]')];
  let mine = keep.get('who', '');
  let folk = false;
  if (!looks.some((b) => b.dataset.who === mine)) mine = '';
  const press = (who) => looks.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.who === who)));
  function iAm(who, told) {
    const was = mine;
    mine = who;
    keep.set('who', who);
    press(who);
    $('#wd-me img').src = `/folk/${who}-f.webp`;
    $('#wd-me').hidden = !folk;
    if (S && (folk || was !== who))
      S.me(who).catch(() => {
        /* the one before stays */
      });
    if (told && IN)
      api('POST', '/api/city/wear', { who })
        .then((w) => {
          wares = w;
        })
        .catch(() => {
          /* said again at the next visit */
        });
  }
  // what one rides: a horse, a car or a coin for everybody, a helicopter for whoever has bought it
  const steeds = [...document.querySelectorAll('#wd-steeds [data-steed]')];
  let steed = keep.get('steed', '');
  if (!steeds.some((b) => b.dataset.steed === steed)) steed = '';
  const owns = (k) => k !== 'copter' || !!(wares && wares.items.some((x) => x.k === k && x.mine));
  const saddle = (k) => steeds.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.steed === k)));
  function iRide(k, told) {
    if (!owns(k)) return;
    steed = k;
    keep.set('steed', k);
    saddle(k);
    const late = setTimeout(() => say(el('span', '', 'On its way…')), 700);
    S.mount(k)
      .then(
        () => {
          if (steed === k) thumbs();
        },
        () => {
          say(el('span', '', 'It could not come. Check your connection, then try again.'));
        }
      )
      .finally(() => clearTimeout(late));
    if (told && IN)
      api('POST', '/api/city/wear', { steed: k })
        .then((w) => {
          wares = w;
        })
        .catch(() => {
          /* said again at the next visit */
        });
  }
  /** the one that has to be bought */
  const wantIt = (k) => {
    if (!IN) {
      location.href = '/signup?next=world';
      return;
    }
    const x = wares && wares.items.find((y) => y.k === k);
    if (x) take(x, false);
  };
  function faces() {
    const b = $('#wd-go');
    b.textContent = S.mode === 'ride' ? 'Done' : 'Ride';
    press(mine || looks[0].dataset.who);
    saddle(steed || 'horse');
    if ($('#wd-copter-p')) $('#wd-copter-p').hidden = owns('copter');
    $('#wd-who').showModal();
  }
  for (const b of steeds)
    b.addEventListener('click', () => {
      const k = b.dataset.steed;
      if (!owns(k)) {
        wantIt(k);
        return;
      }
      saddle(k);
      if (steed) iRide(k, true);
    });
  $('#wd-me').addEventListener('click', faces);
  for (const b of looks)
    b.addEventListener('click', () => {
      press(b.dataset.who);
      if (mine) iAm(b.dataset.who, true);
    });
  $('#wd-go').addEventListener('click', () => {
    const b = looks.find((x) => x.getAttribute('aria-pressed') === 'true') || looks[0];
    if (mine !== b.dataset.who) iAm(b.dataset.who, true);
    {
      const s = steeds.find((x) => x.getAttribute('aria-pressed') === 'true');
      const k = s ? s.dataset.steed : 'horse';
      if (steed !== k) iRide(k, true);
    }
    $('#wd-who').close();
    if (S.mode !== 'ride') ride(true);
  });
  const settle = () =>
    S.people()
      .then(() => {
        folk = true;
        root.dataset.folk = '1';
        if (mine) iAm(mine);
        if (steed && owns(steed)) iRide(steed);
      })
      .catch((e) => {
        console.warn('the town has no people', e);
        root.dataset.folk = '0';
      });
  let wares = null;
  const dress = () => {
    if (S && wares) {
      S.dress(wares.wear.coin, wares.wear.wake);
      const { who } = wares.wear;
      if (who && who !== mine) iAm(who);
      else if (!who && mine) iAm(mine, true);
      const k = wares.wear.steed;
      if (k && k !== steed) iRide(k);
      else if (!k && steed) {
        if (owns(steed)) iRide(steed, true);
        else {
          steed = '';
          keep.set('steed', '');
        }
      }
    }
  };
  const goods = () => {
    const ul = $('#wd-goods');
    ul.replaceChildren(
      ...[
        ...wares.items.filter((x) => x.kind === 'steed'),
        { k: null, kind: 'coin', name: 'Gold coin', color: '#E9B95C', mine: true },
        ...wares.items.filter((x) => x.kind !== 'steed'),
      ].map((x) => {
        const li = el('li', `wd-good is-${x.kind}`);
        li.style.setProperty('--c', x.color);
        const on = x.kind !== 'sky' && (x.k ? wares.wear[x.kind] === x.k : !wares.wear.coin);
        const fly = x.kind === 'steed';
        li.classList.toggle('is-on', on);
        const b = el('button', `btn btn-sm ${on || x.mine ? 'btn-neutral' : 'btn-safe'}`);
        b.type = 'button';
        if (x.kind === 'sky' && x.ready) b.append(el('span', '', 'Light them'));
        else if (fly && x.mine) b.append(el('span', '', on ? 'You fly it' : 'Fly it'));
        else if (x.mine) b.append(el('span', '', on ? (x.k && x.kind === 'wake' ? 'Take it off' : 'Worn') : 'Wear it'));
        else b.append(raw('span', '', fly ? `${n0(x.fort)} $${coinName || 'FORT'}` : `${money(x.usd / 2)} · $${coinName || 'FORT'}`));
        b.disabled = on && (x.kind === 'coin' || fly);
        b.addEventListener('click', () => take(x, on));
        const t = el('div');
        t.append(el('strong', '', x.name));
        if (fly) t.append(el('small', 'muted', 'You fly it yourself, seen from outside or from the pilot’s seat'));
        else if (!x.mine && !x.ready) {
          const s = el('small', 'muted');
          s.append(el('span', '', 'or'), ' ', raw('span', '', money(x.usd)), ' ', el('span', '', 'in dollars'));
          t.append(s);
        }
        const ball = fly ? el('img', 'wd-ride-pic') : el('i', 'wd-ball');
        if (fly) {
          ball.src = $('#wd-steeds [data-steed=copter] img').src;
          ball.alt = '';
        }
        li.append(ball, t, b);
        return li;
      })
    );
  };
  async function shop() {
    wares = await ask('/api/city');
    if (wares) {
      goods();
      dress();
    }
  }
  async function take(x, on) {
    const e = $('#wd-shop-e');
    e.textContent = '';
    try {
      if (x.kind === 'sky' && x.ready) {
        await api('POST', '/api/city/fireworks', {});
        $('#wd-shop').close();
        await here();
        await shop();
        return;
      }
      if (x.mine) {
        wares = await api('POST', '/api/city/wear', { [x.kind]: x.k && !(on && x.kind === 'wake') ? x.k : null });
        goods();
        dress();
        if (x.kind === 'steed') {
          $('#wd-shop').close();
          if (S && S.mode !== 'ride') setTimeout(() => ride(true), 300);
        }
        return;
      }
      if (!FW.counter)
        await new Promise((ok) => {
          const s = document.createElement('script');
          s.src = '/js/counter.js';
          s.onload = s.onerror = ok;
          document.head.append(s);
        });
      FW.counter({
        what: `city-${x.k}`,
        title: x.name,
        done: async () => {
          for (let i = 0; i < 5; i += 1) {
            await wait(900);
            await shop();
            const y = wares && wares.items.find((z) => z.k === x.k);
            if (y && (y.mine || y.ready)) break;
          }
          if (W.sound) W.sound('coin');
          purse(true);
          if (x.kind === 'steed' && owns(x.k)) {
            saddle(x.k);
            $('#wd-copter-p').hidden = true;
            L.fireworks(6);
            say(el('span', '', 'The helicopter is yours. Press Ride to take off.'));
          }
        },
      });
    } catch (g) {
      e.textContent = g.message;
    }
  }
  /* our token is bought in this town: at its bank */ document.addEventListener('click', (e) => {
    if (!e.target.closest('.ct-buy') || !pins.has('bank')) return;
    e.preventDefault();
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    visit('bank');
  });
  if ($('#wd-shop-open'))
    $('#wd-shop-open').addEventListener('click', () => {
      $('#wd-shop').showModal();
      shop();
    });

  if ($('#wd-purse'))
    $('#wd-purse').addEventListener('click', () => {
      keep.set('hide', shut() ? '' : '1');
      if (purse.show) purse.show();
    });
  const HUES = {
    1: '#8FA6F7',
    4663: '#C9F24E',
    8453: '#3D7BFF',
    42161: '#4FB0F2',
    10: '#FF5A5A',
    137: '#9B6BF7',
    56: '#F3BA2F',
    501: '#5CF0C0',
    'bip122:0': '#F7931A',
  };
  async function isles() {
    const all = await getChains().catch(() => null);
    if (!all) return;
    chains = [
      ...all.chains.filter((c) => !c.testnet && !c.custom),
      ...(all.solana ? [{ symbol: 'SOL', name: 'Solana', id: 501, ...all.solana }] : []),
      ...(all.bitcoin ? [{ symbol: 'BTC', name: 'Bitcoin', ...all.bitcoin }] : []),
    ];
    const main = [4663, 1, 8453, 42161, 10, 137, 56];
    const l = [...main.map((id) => chains.find((c) => c.id === id)), ...chains.filter((c) => c.id === 501 || c.symbol === 'BTC')].filter(
      Boolean
    );
    await L.networks(
      l.map((c) => {
        const r = last && (last.chains || []).find((x) => x.chainId === c.id);
        return {
          id: c.id,
          name: c.name,
          img: FW.netUrl(c),
          color: HUES[c.id] || (c.symbol === 'BTC' ? '#F7931A' : null),
          usd: r ? r.assets.reduce((n, a) => n + (a.usd && a.known ? (Number(a.balance) / 10 ** a.decimals) * a.usd : 0), 0) : 0,
          assets: r ? r.assets.filter((a) => a.known && BigInt(a.balance) > 0n) : [],
        };
      })
    );
  }
  /** money that arrives: the last ones when one comes in, then each new one as it happens */
  const known = new Set();
  let heard = false;
  const nice = (x) => {
    const n = Number(x);
    return n >= 1000 ? Math.round(n).toLocaleString('en-US') : String(Number(n.toPrecision(4)));
  };
  async function news() {
    if (!IN) return;
    const r = await ask('/api/history?kind=in&limit=12');
    if (!r || !r.entries) return;
    const l = r.entries.filter((e) => e.kind === 'in' && !e.hidden && e.status !== 'failed');
    const fresh = l.filter((e) => !known.has(e.key));
    for (const e of l) known.add(e.key);
    const show = async (e, now) => {
      const m = e.moves.find((x) => x.dir === 'in' && x.known);
      if (!m) return;
      if (M && !shut())
        M.tell(
          {
            key: `in:${e.key}`,
            k: 'fort',
            at: e.at,
            img: logo(e.chainId, m.token, m.symbol),
            to: '/app/history',
            parts: () => [el('span', '', 'You received'), ' ', raw('strong', '', `+${nice(m.amount)} ${m.symbol}`)],
          },
          now
        );
      const i = (L.isles || []).findIndex((x) => x.id === e.chainId);
      await L.bubble({
        amount: nice(m.amount),
        symbol: m.symbol,
        chain: e.network,
        img: logo(e.chainId, m.token, m.symbol),
        net: netPic(e.chainId),
        isle: i < 0 ? undefined : i,
        usd: m.usd || 0,
        fresh: now,
        data: {
          at: e.at,
          from: e.who ? e.who.name || (e.who.address ? `${e.who.address.slice(0, 6)}…${e.who.address.slice(-4)}` : '') : '',
        },
      });
      if (now) {
        say(
          el('span', '', 'Money has arrived:'),
          ' ',
          raw('strong', '', `+${nice(m.amount)} ${m.symbol}`),
          ' ',
          el('span', '', 'on'),
          ' ',
          raw('span', '', e.network)
        );
        if (W.sound) W.sound('gift');
        L.fireworks((m.usd || 0) > 100 ? 6 : 3, new V(0, 58, 0));
      }
    };
    if (!heard) {
      heard = true;
      const old = Date.now() - 45 * 86_400_000;
      for (const e of l
        .filter((x) => x.at > old)
        .slice(0, 7)
        .reverse()) {
        await show(e, false);
        await wait(2300);
      }
      return;
    }
    for (const e of fresh.reverse()) {
      await show(e, true);
      purse(true);
      await wait(1500);
    }
  }
  let world = null;
  async function town() {
    const r = await soon('/api/world');
    if (!r) return;
    const first = !world;
    const k = r.tokens.map((t) => t.a).join();
    world = r;
    if (r.mood && Number.isFinite(r.mood.ch)) {
      mood = r.mood.ch;
      setSky();
    }
    if (first || k !== town.k) {
      town.k = k;
      await L.fly(r.tokens.map((t) => ({ s: t.s, ch: t.ch, img: logo(t.c, t.a, t.s), size: t.w, data: t })));
    }
    if (M)
      for (const t of r.tokens.slice(0, 5))
        M.tell({
          key: `hot:${t.a}`,
          k: 'trade',
          at: r.at - 60_000 * (3 + r.tokens.indexOf(t) * 7),
          always: true,
          img: logo(t.c, t.a, t.s),
          to: `${IN ? '/app' : ''}/market/${t.net}/${t.a}`,
          parts: () => [
            raw('strong', '', t.s),
            ' ',
            ...(t.ch === null || t.ch === undefined ? [] : [raw('span', tone(t.ch), pct(t.ch)), ' ']),
            el('span', '', t.here ? 'bought here this week' : 'traded a lot right now'),
          ],
        });
    if (r.fort && $('#wd-map-fort')) {
      const x = $('#wd-map-fort');
      x.replaceChildren(
        `$${r.fort.s}${r.fort.usd ? ` ${FW.price(r.fort.usd)}` : ''}`,
        ...(r.fort.ch === null || r.fort.ch === undefined ? [] : [' ', raw('span', r.fort.ch >= 0 ? 'is-up' : 'is-down', pct(r.fort.ch))])
      );
    }
    if (r.fort) L.fort({ symbol: r.fort.s, price: r.fort.usd ? FW.price(r.fort.usd) : '', ch: r.fort.ch });
    L.ribbon([
      ...(r.mood && r.mood.usd ? [{ s: 'ETH', p: usd(r.mood.usd), ch: r.mood.ch }] : []),
      ...(r.fort ? [{ s: `$${r.fort.s}`, p: r.fort.usd ? FW.price(r.fort.usd) : '', ch: r.fort.ch }] : []),
      ...r.tokens.map((t) => ({ s: t.s, p: t.usd ? FW.price(t.usd) : '', ch: t.ch })),
    ]);
  }
  /** the markets on the tallest tower: asked only while somebody looks at it */
  async function perps() {
    const b = L.bourse;
    if (!b || !pins.has('perps') || (b.list.length && performance.now() - b.seen > 4000)) return;
    const r = await ask('/api/perps/tape');
    if (r && r.list) L.perps(r);
  }
  let turn = 0;
  async function chart() {
    if (!world || !pins.has('trade')) return;
    const l = [...(world.fort && world.fort.usd ? [{ ...world.fort, n: 'Fort Wallet' }] : []), ...world.tokens.slice(0, 6)];
    const t = l[turn % Math.max(1, l.length)];
    turn += 1;
    if (!t) return;
    const r = await ask(`/api/market/candles/${t.net}/${t.a}?tf=15m`);
    if (!r || !(r.list || []).length) return;
    const num = (b) =>
      Array.isArray(b)
        ? { o: b[1], h: b[2], l: b[3], c: b[4] }
        : { o: b.o ?? b.open, h: b.h ?? b.high, l: b.l ?? b.low, c: b.c ?? b.close };
    const bars = r.list.map(num).filter((b) => Number.isFinite(b.c));
    await L.chart({
      symbol: t.s,
      name: t.n,
      price: FW.price(bars.length ? bars[bars.length - 1].c : t.usd),
      ch: t.ch,
      img: logo(t.c, t.a, t.s),
      bars,
    });
  }
  let q = 0;
  async function bets() {
    if (!pins.has('bet')) return;
    const r = await ask('/api/bets');
    const B = window.FWBet || window.FWBets;
    const l = r && r.open ? r.open : [];
    if (!l.length || !B) return;
    const b = l[q % Math.min(l.length, 8)];
    q += 1;
    const a = b.pools || [1, 1];
    L.bet({ q: B.question(b.s), yes: a[0] / (a[0] + a[1] || 1) });
    if (M)
      for (const x of l.slice(0, 3)) {
        const y = x.pools || [1, 1];
        M.tell({
          key: `bet:${x.id}`,
          k: 'bet',
          at: x.at || Date.now(),
          always: true,
          to: `${IN ? '/app' : ''}/bet/${x.id}`,
          parts: () => [
            el('span', '', B.question(x.s)),
            ' ',
            raw('strong', '', `${Math.round((y[0] / (y[0] + y[1] || 1)) * 100)}%`),
            ' ',
            el('span', '', 'say yes'),
          ],
        });
      }
  }
  async function headlines() {
    if (!pins.has('news')) return;
    const r = await ask('/api/news?n=14');
    if (r && r.items && M)
      for (const x of r.items.slice(0, 4)) {
        const text = String(x.title || x.text || '')
          .split('\n')[0]
          .slice(0, 96);
        if (text)
          M.tell({
            key: `news:${x.id || text}`,
            k: 'news',
            at: x.at || Date.now(),
            parts: () => [raw('strong', '', x.name || x.channel || x.c || 'News'), ' ', raw('span', '', text)],
          });
      }
    if (r && r.items)
      L.news(
        [...(feast ? [{ from: 'Fort City', text: `Happy New Year ${feast.year}` }] : []), ...r.items.slice(0, 12)]
          .map((x) => (x.text && x.from ? { name: x.from, text: x.text } : x))
          .map((x) => ({
            from: x.name || x.channel || x.c || 'News',
            text: String(x.title || x.text || '')
              .split('\n')[0]
              .slice(0, 110),
          }))
          .filter((x) => x.text)
      );
  }
  async function others() {
    if (IN) {
      const r = await ask('/api/notices?count=1');
      if (r && r.unread) {
        $('#wd-bell-n').textContent = r.unread > 9 ? '9+' : String(r.unread);
        $('#wd-bell-n').hidden = false;
      }
      const p = await ask('/api/people/top');
      const l = p && (p.list || p.top || p.best || []);
      if (l && l.length) L.people(l.slice(0, 3).map((x) => ({ name: x.name, img: x.photo ? `/api/people/photo/${x.photo}` : null })));
    }
    if (pins.has('launch')) {
      const r = await ask('/api/launch/list?sort=new');
      const t = r && (r.list || [])[0];
      if (t) {
        const a = t.token || t.a;
        L.rocketFace(logo(t.chain_id || t.c || t.chainId, a, t.symbol || t.s));
        const seen = keep.get('born', '');
        if (seen && seen !== a)
          setTimeout(() => {
            L.launch();
            say(el('span', '', 'A new token has been launched:'), ' ', raw('strong', '', t.symbol || t.s || ''));
          }, 9000);
        keep.set('born', a);
      } else L.rocketFace(null);
    }
  }

  // ---------------- the start ----------------
  $('#wd-names').checked = names = keep.get('names', '1') === '1';
  $('#wd-names').addEventListener('change', (e) => {
    names = e.target.checked;
    keep.set('names', names ? '1' : '0');
  });
  const radio = (n, k, f) => {
    const v = keep.get(k, 'auto');
    const i = document.querySelector(`input[name=${n}][value="${v}"]`);
    if (i) i.checked = true;
    for (const x of document.querySelectorAll(`input[name=${n}]`))
      x.addEventListener('change', () => {
        keep.set(k, x.value);
        f(x.value);
      });
  };
  radio('wd-hour', 'hour', setSky);
  {
    const w = $('#wd-words');
    w.checked = keep.get('words', '1') === '1';
    if (!w.checked) L.words.show(false);
    w.addEventListener('change', () => {
      keep.set('words', w.checked ? '1' : '0');
      L.words.show(w.checked);
    });
  }
  radio('wd-level', 'level', () => location.reload());
  $('#wd-sound').addEventListener('change', (e) => {
    if (e.target.checked) W.listen();
    else W.quiet();
  });
  (async () => {
    feast = W.yearOf ? W.yearOf({ root, $, keep, wide }) : null;
    await wait(20);
    bar(8);
    for (const u of [IN ? '/api/portfolio?quick=1' : '', '/api/world']) if (u) early.set(u, ask(u));
    getChains().catch(() => null);
    const mine = W.agentsOf ? W.islesAsk(ask) : null;
    /* the islands of one's agents (agents.js) */ const forced = new URLSearchParams(location.search).get('gfx');
    const lv = forced ?? keep.get('level', 'auto');
    await Promise.race([document.fonts ? document.fonts.ready : null, wait(1500)]);
    bar(16, 'Raising the walls…');
    if (mine) W.isletsFor(await Promise.race([mine, wait(1500)]));
    try {
      S = await W.stage($('#wd-view'), {
        told: (k) => bar(16 + k * 56),
        level: /^(?:[0-3]|1\.5)$/.test(lv) ? Number(lv) : null,
        hour: hourOf(),
        cloud: sky(),
        pace: forced ? '' : keep.get('pace', ''),
      });
    } catch (e) {
      console.error(e);
      S = null;
    }
    if (!S) {
      fail();
      return;
    }
    W.S = S;
    S.onpace = (k) => {
      if (!forced) keep.set('pace', k);
    };
    bar(74, 'Lighting the lamps…');
    /* the stones and the trees: the town is not shown in plain colours, unless the line is very slow */ await Promise.race([
      Promise.all([S.matter.first, S.garden]).catch(() => null),
      wait(9000),
    ]);
    shown = '';
    setSky();
    talk = W.talkOf({
      root,
      $,
      el,
      raw,
      api,
      S,
      IN,
      say,
      open,
      wide,
      card,
      keep,
      map: () => M,
      still: () => {
        keys.clear();
        push();
        S.loose();
      },
    });
    L.words.begin(S);
    M = W.mapOf({
      root,
      $,
      el,
      raw,
      ask,
      pins,
      S,
      wide,
      visit,
      open,
      say,
      logo,
      person: (id) => talk.person(id),
      badge: () => talk.badge(),
      mapped: (on) => talk.mapped(on),
      closing: () => {
        S.loose();
        card(null);
        if (!panel.hidden) close();
        $('#wd-near').hidden = true;
        near = '';
      },
    });
    if (W.hunt) hunt = W.hunt({ root, $, el, raw, api, ask, S, say, open, IN, ride, wide, map: () => M });
    W.hunter = hunt;
    if (mine) {
      mates = W.agentsOf({ root, $, el, raw, ask, S, open, close, card, wide, map: () => M, shut, usd, ride });
      mine.then((r) => {
        if (r) mates.see(r);
      });
    }
    S.onframe = (t, dt) => {
      talk.frame(M.on);
      if (mates) mates.frame(t, dt);
      if (M.on) {
        M.frame(t, dt);
        return;
      }
      label(t);
      if (S.mode === 'ride') {
        nearby();
        gauge();
        if (S.held() && W.frame % 8 === 0 && (!panel.hidden || document.querySelector('dialog[open]'))) S.loose();
      }
    };
    S.onheld = (on) => {
      root.classList.toggle('is-held', on);
      if (!on) {
        freed = performance.now();
        if (S.mode === 'ride' && S.flies() && panel.hidden && !M.on && !document.querySelector('dialog[open]'))
          say(el('span', '', 'Press the picture to fly with the mouse again.'));
      }
    };
    S.ontap = tapped;
    S.onhover = hovered;
    $('#wd-view').addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      S.stop();
      keep.set('pace', S.careful());
      $('#wd-load').hidden = false;
      fail(true);
      root.classList.add('is-loading');
    });
    $('#wd-again').addEventListener('click', () => location.reload());
    count();
    S.draw(0.02);
    bar(86, 'Asking the blockchain…');
    const go = Promise.all([IN ? purse() : null, town()]);
    await Promise.race([go, wait(2600)]);
    bar(94);
    await Promise.race([isles(), wait(2500)]);
    bar(100, 'The gates are open.');
    S.wanted = true;
    S.start();
    Object.assign(S.rig, { az: 1.05, el: 0.62, r: 420 });
    S.rig.at.set(0, 10, 0);
    const home = wide() ? { at: new V(2, 17, 4), az: 0.2, el: 0.24, r: 205 } : { at: new V(0, 8, 6), az: 0.16, el: 0.4, r: 262 };
    await wait(250);
    root.classList.remove('is-loading');
    setTimeout(() => {
      $('#wd-load').hidden = true;
    }, 900);
    root.dataset.ready = '1';
    setTimeout(settle, 700);
    const hint = () => {
      if (!been.size && S.mode === 'look') say(el('span', '', 'Drag to look around. Press a building to go in.'));
    };
    if (feast && !feast.still) {
      /* the show is above the castle: one looks up, until one touches something */ let mine0 = false;
      for (const k of ['pointerdown', 'wheel', 'keydown'])
        root.addEventListener(
          k,
          () => {
            mine0 = true;
          },
          { passive: true, once: true }
        );
      S.fly(wide() ? { at: new V(0, 47, -6), az: 0.14, el: 0.05, r: 205 } : { at: new V(0, 52, -6), az: 0.12, el: 0.07, r: 262 }, 4.4);
      setTimeout(
        () =>
          feast.begin(S, {
            real: () => {
              const f = feast;
              feast = null;
              const h = hourOf();
              feast = f;
              return h;
            },
            sky,
            done: () => {
              shown = '';
              setSky();
              if (!mine0 && S.mode === 'look' && !M.on && panel.hidden) S.fly(home, 4).then(hint);
            },
          }),
        1100
      );
    } else {
      if (feast)
        feast.begin(S, {
          real: hourOf,
          sky,
          done: () => {
            shown = '';
            setSky();
          },
        });
      S.fly(home, 4.2).then(hint);
    }
    talk.begin();
    const k = new URLSearchParams(location.search).get('go');
    if (k && pins.has(k)) setTimeout(() => visit(k), 4300);
    go.then(async () => {
      gates();
      if (IN) {
        shop();
        ask('/api/hunt/short').then((r) => {
          if (r && Number.isInteger(r.level)) S.medal(r.level);
        });
      }
      perps();
      pulse();
      setTimeout(news, 1500);
      /* never behind a chart that is slow to come */ await chart();
      bets();
      headlines();
      others();
    });
    const often = FW.every;
    /* common.js: less when nobody touches the page */ often(news, 25_000);
    often(purse, 75_000);
    often(town, 60_000);
    often(() => gates(), 90_000);
    often(chart, 22_000);
    often(perps, 5000);
    often(bets, 14_000);
    often(headlines, 120_000);
    often(setSky, 60_000);
    often(() => {
      if (M && M.on) M.live();
    }, 15_000);
  })();
})();
