'use strict';
// The doors of the fort, as one sees them (lib/doors.js). Every section is open while the account has free tries, which are the same for the whole site: a line above it counts them. After them, a closed door says what opens it, how much is
// missing, and what stays open for everyone. On a page, what is behind the door ([data-door]) waits behind it; elsewhere, a refusal of the server opens the same card in a window. This only
// shows: the server counts and decides.
(function () {
  const FW = window.FW;
  if (!FW) return;
  const { api } = FW;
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
  const n0 = (x) => Math.floor(x).toLocaleString('en-US');
  const IN = location.pathname.startsWith('/app');
  const NAMES = {
    launch: 'Fort Launch',
    bet: 'Fort Bet',
    opps: 'Opportunities',
    pocket: 'Shared pockets',
    pact: 'Pacts',
    post: 'Pay by tweet',
    lock: 'Token locker',
    track: 'Wallet tracker',
    alerts: 'Alerts',
    chat: 'Chat',
  };
  /** the free tries that are left, for a section that has a door; and is this door closed for this person? */
  const triesOf = (d, k) => (d.on && !d.open && d.list.includes(k) && d.tries && d.tries.free > 0 && d.tries) || null;
  const closed = (d, k) => {
    const t = triesOf(d, k);
    return d.on && !d.open && d.list.includes(k) && !(t && t.left > 0);
  };
  const about = (d, n) => (d.each ? ` (≈ $${(n * d.each).toFixed(2)})` : '');
  const link = (href, text, cls) => {
    const a = el('a', `btn ${cls}`, text);
    a.href = href;
    if (href.startsWith('/app/buy') && parent !== window) a.target = '_self';
    return a;
  };
  const buy = (d, cls) => {
    const b = link(d.chainId === 501 ? `/app/buy?chain=501&ca=${d.address}` : `/app/buy?chain=${d.chainId}&ca=${d.address}`, '', cls);
    b.append(el('span', '', 'Buy'), ' ', raw('span', '', `$${d.symbol}`));
    return b;
  };
  let now = null;
  const ask = (fresh) =>
    api('GET', `/api/doors${fresh ? '?fresh=1' : ''}`).then((d) => {
      now = d;
      return d;
    });
  /** the gate: its bars go up as the tokens come in */
  const gate = (k) => {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 120 132');
    s.setAttribute('class', 'dr-gate');
    s.setAttribute('aria-hidden', 'true');
    const id = `dr${Math.random().toString(36).slice(2, 8)}`;
    const add = (tag, at, to = s) => {
      const e = document.createElementNS(NS, tag);
      for (const [a, v] of Object.entries(at)) e.setAttribute(a, v);
      to.append(e);
      return e;
    };
    const defs = add('defs', {});
    const g1 = add('linearGradient', { id: `${id}w`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    add('stop', { offset: 0, 'stop-color': '#C9D3E0' }, g1);
    add('stop', { offset: 1, 'stop-color': '#66738A' }, g1);
    const g2 = add('radialGradient', { id: `${id}l`, cx: '.5', cy: '1', r: '1' }, defs);
    add('stop', { offset: 0, 'stop-color': '#FFE3A0' }, g2);
    add('stop', { offset: 1, 'stop-color': '#B87A1E' }, g2);
    const cp = add('clipPath', { id: `${id}c` }, defs);
    const HOLE = 'M34 124V70a26 26 0 0 1 52 0v54z';
    add('path', { d: HOLE }, cp);
    add('path', { d: 'M8 30V8h16v10h14V8h16v10h12V8h16v10h14V8h16v22l-6 8v86H14V38z', fill: `url(#${id}w)` });
    for (const [x, y, w] of [
      [20, 50, 12],
      [90, 46, 10],
      [18, 74, 9],
      [94, 80, 11],
      [22, 98, 8],
      [92, 106, 9],
      [50, 30, 20],
    ])
      add('rect', { x, y, width: w, height: 5, rx: 1.5, fill: '#4B5870', opacity: '.5' });
    add('path', { d: HOLE, fill: '#0A0D12' });
    const light = add('path', { d: HOLE, fill: `url(#${id}l)`, class: 'dr-light' });
    light.style.opacity = String(k);
    const c = add('g', { 'clip-path': `url(#${id}c)` });
    const b = add('g', { class: 'dr-bars' }, c);
    b.style.transform = `translateY(${-(k * 74).toFixed(1)}px)`;
    for (let x = 40; x < 86; x += 10)
      add('path', { d: `M${x} 38V118l-2.5 6h5l-2.5-6`, stroke: '#A9B7CB', 'stroke-width': 3, fill: '#A9B7CB' }, b);
    for (let y = 48; y < 118; y += 14) add('path', { d: `M30 ${y}H90`, stroke: '#7E8CA3', 'stroke-width': 3 }, b);
    return {
      svg: s,
      open: () => {
        b.style.transform = 'translateY(-96px)';
        light.style.opacity = '1';
      },
    };
  };
  /** the card of a closed door */
  function card(d, key, { done, title = null, slim = false }) {
    const c = el('section', slim ? 'dr is-slim' : 'dr');
    const k = d.hold ? Math.min(0.94, (d.have || 0) / d.hold) : 0;
    const g = gate(k);
    const t = el('div', 'dr-t');
    const S = `$${d.symbol}`;
    const h = el('h2');
    const tr = key && triesOf(d, key);
    const guest = !IN && !!d.tries && d.tries.free > 0;
    /* a visitor who can try it with an account */ if (!guest)
      h.append(el('span', '', title || 'This door opens with'), ' ', raw('strong', '', `${n0(d.hold)} ${S}`));
    else h.textContent = 'Open an account, and try it for free';
    if (IN && tr && !tr.left) t.append(el('p', 'dr-used', 'Your free tries are used.'));
    t.append(h);
    const left = Math.max(0, d.hold - (d.have || 0));
    const p = el('p', 'dr-have');
    if (d.have > 0)
      p.append(
        el('span', '', 'You hold'),
        ' ',
        raw('strong', '', `${n0(d.have)} ${S}`),
        '. ',
        el('span', '', 'Missing:'),
        ' ',
        raw('strong', '', n0(left)),
        d.each ? raw('span', '', ` (≈ $${(left * d.each).toFixed(2)})`) : '',
        '.'
      );
    else if (!guest)
      p.append(
        el('span', '', IN ? 'You hold none yet.' : 'Open an account to hold some.'),
        ...(d.each ? [' ', el('span', '', 'Today, that costs about'), ' ', raw('strong', '', `$${(d.hold * d.each).toFixed(2)}`), '.'] : [])
      );
    else
      p.append(
        el('span', '', 'Free tries for each account:'),
        ' ',
        raw('strong', '', String(d.tries.free)),
        '. ',
        el('span', '', 'After them, every section opens with'),
        ' ',
        raw('strong', '', `${n0(d.hold)} ${S}`),
        raw('span', '', about(d, d.hold)),
        '.'
      );
    t.append(p);
    const wall = el('div', 'dr-wall');
    wall.setAttribute('role', 'img');
    wall.setAttribute('aria-label', `${Math.floor(((d.have || 0) / d.hold) * 100)}%`);
    for (let i = 0; i < 10; i += 1) {
      const m = el('i');
      if ((d.have || 0) >= ((i + 1) * d.hold) / 10) m.className = 'is-lit';
      wall.append(m);
    }
    t.append(wall);
    t.append(
      el(
        'p',
        'small muted',
        'They stay in your wallet: nothing is spent, nothing is locked. All the wallets of your account count together, and every door opens at once.'
      )
    );
    const row = el('div', 'dr-acts');
    if (!IN) row.append(link('/signup', 'Open an account', 'btn-safe'), link('/login', 'Log in', 'btn-neutral'));
    else {
      row.append(buy(d, 'btn-safe'));
      if (d.pass) {
        const m = el('button', 'btn btn-neutral');
        m.type = 'button';
        m.append(
          raw('strong', '', `$${Number.isInteger(d.pass.usd) ? d.pass.usd : d.pass.usd.toFixed(2)}`),
          ' ',
          el('span', '', 'for 30 days')
        );
        m.addEventListener('click', () => pay(d, done));
        row.append(m);
      }
    }
    t.append(row);
    if (IN) {
      const again = el('button', 'sw-link dr-again', 'I have just bought some: look again');
      again.type = 'button';
      const say = el('p', 'small');
      say.setAttribute('role', 'status');
      again.addEventListener('click', async () => {
        again.disabled = true;
        try {
          const x = await ask(true);
          if (x.open) done(x);
          else {
            say.replaceChildren(
              el('span', '', 'You hold'),
              ' ',
              raw('strong', '', `${n0(x.have || 0)} ${S}`),
              '. ',
              el('span', '', 'The network may need a minute.')
            );
          }
        } catch (e) {
          say.textContent = e.message;
        }
        again.disabled = false;
      });
      t.append(again, say);
    }
    const more = el('details', 'dr-more');
    more.append(el('summary', '', 'What it opens, and what is always open'));
    const ul = el('ul', 'dr-list');
    for (const x of d.list) {
      const li = el('li');
      if (x === key) li.className = 'is-this';
      li.append(el('span', '', NAMES[x] || x));
      ul.append(li);
    }
    more.append(
      ul,
      el(
        'p',
        'small muted',
        'Always open, for everyone: send, receive, buy, swap, the vault, your backup, and taking back money that is yours.'
      )
    );
    t.append(more);
    c.append(g.svg, t);
    c.lift = g.open;
    return c;
  }
  /** above a section that is still open without a key: how many tries are left, and what comes after them */
  function band(d, key, old) {
    const q = triesOf(d, key);
    const b = old || el('section', 'dr-try');
    b.classList.toggle('is-last', q.left === 1);
    const pips = raw('span', 'dr-pips');
    pips.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < Math.min(q.free, 10); i += 1) pips.append(el('i', i < q.left ? 'is-on' : ''));
    const p = el('p');
    const s = el('strong');
    if (q.left === 1) s.append(el('span', '', 'Last free try'));
    else s.append(el('span', '', 'Free tries left:'), ' ', raw('span', '', `${q.left} / ${q.free}`));
    p.append(
      s,
      ' ',
      el('span', 'dr-then', 'After that, every section opens with'),
      ' ',
      raw('span', 'dr-then', `${n0(d.hold)} $${d.symbol}${about(d, Math.max(0, d.hold - (d.have || 0)))}.`)
    );
    const a = el('div', 'dr-try-a');
    const w = el('button', 'sw-link', 'What it opens');
    w.type = 'button';
    w.addEventListener('click', () => FW.door(null));
    a.append(buy(d, 'btn-neutral btn-sm'), w);
    b.replaceChildren(pips, p, a);
    return b;
  }
  /** at the bottom of the page, for a moment: a try was just used */
  let note = null;
  function tell(d, key) {
    const q = triesOf(d, key);
    if (!q) return;
    if (note) note.remove();
    const n = (note = el('div', 'dr-note'));
    n.setAttribute('role', 'status');
    const p = el('p');
    p.append(
      el('strong', '', q.left ? 'Free try used.' : 'That was the last free try.'),
      ' ',
      ...(q.left
        ? [el('span', '', 'Free tries left:'), ' ', raw('span', '', `${q.left} / ${q.free}`)]
        : [el('span', '', 'Every section now opens with'), ' ', raw('span', '', `${n0(d.hold)} $${d.symbol}`)]),
      '.'
    );
    n.append(p, buy(d, 'btn-safe btn-sm'));
    document.body.append(n);
    setTimeout(
      () => {
        n.classList.add('is-out');
        setTimeout(() => n.remove(), 500);
      },
      q.left ? 5200 : 9000
    );
  }
  /** on the first page of the wallet: the key, and what is left without it */
  function home(d) {
    const h = document.querySelector('#dr-home');
    if (!h) return;
    h.hidden = !d.on || d.open;
    if (h.hidden) return;
    const q = d.tries && d.tries.free > 0 ? d.tries : null;
    const g = gate(Math.min(0.94, (d.have || 0) / d.hold));
    const t = el('div', 'dr-key-t');
    const p = el('p');
    p.append(
      el('span', '', 'You hold'),
      ' ',
      raw('strong', '', `${n0(d.have || 0)} / ${n0(d.hold)} $${d.symbol}`),
      raw('span', '', about(d, d.hold - (d.have || 0)))
    );
    t.append(el('h2', '', 'Your key to every section'), p);
    if (q) {
      const m = el('p', 'dr-key-m');
      const bar = raw('span', 'dr-bar');
      const i = el('i');
      i.style.width = `${Math.round((q.left / q.free) * 100)}%`;
      bar.append(i);
      m.append(
        el('span', '', 'Free tries left:'),
        ' ',
        raw('strong', '', `${q.left} / ${q.free}`),
        ' ',
        el('span', 'muted', 'for whatever you like'),
        bar
      );
      t.append(m);
    }
    const a = el('div', 'dr-key-a');
    const w = el('button', 'btn btn-neutral btn-sm', 'What it opens');
    w.type = 'button';
    w.addEventListener('click', () => FW.door(null));
    a.append(buy(d, 'btn-safe btn-sm'), w);
    h.replaceChildren(g.svg, t, a);
  }
  async function pay(d, done) {
    if (!FW.counter)
      await new Promise((ok) => {
        const s = document.createElement('script');
        s.src = '/js/counter.js';
        s.onload = s.onerror = ok;
        document.head.append(s);
      });
    if (FW.counter)
      FW.counter({
        what: 'pass',
        title: '30 days of open doors',
        done: async () => {
          for (let i = 0; i < 6; i += 1) {
            const x = await ask(true).catch(() => null);
            if (x && x.open) {
              done(x);
              return;
            }
            await new Promise((r) => {
              setTimeout(r, 1200);
            });
          }
          location.reload();
        },
      });
  }
  // what is behind a door of this page
  // (data-look: it can be looked at, and only what one does there is refused)
  const areas = [...document.querySelectorAll('[data-door]')];
  const cards = new Map();
  const bands = new Map();
  const seen = (a) => !a.closest('[hidden]');
  /** one line for each section, above the first part of it that is on the screen */
  const lines = (d) => {
    for (const k of new Set(areas.map((a) => a.dataset.door))) {
      const q = triesOf(d, k);
      const at = q && q.left > 0 ? areas.find((a) => a.dataset.door === k && seen(a)) : null;
      const o = bands.get(k);
      if (!at) {
        if (o) {
          o.remove();
          bands.delete(k);
        }
        continue;
      }
      const b = band(d, k, o);
      bands.set(k, b);
      if (b.nextElementSibling !== at) at.before(b);
    }
  };
  function page(d) {
    home(d);
    lines(d);
    for (const a of areas) {
      const k = a.dataset.door;
      const shut = closed(d, k);
      const look = a.hasAttribute('data-look');
      const c = cards.get(k);
      if (!shut) {
        a.inert = false;
        a.classList.remove('is-shut');
        if (c) {
          cards.delete(k);
          c.lift();
          c.classList.add('is-gone');
          setTimeout(() => c.remove(), 1500);
        }
        continue;
      }
      if (!look) {
        a.inert = true;
        a.classList.add('is-shut');
      }
      if (c) continue;
      const n = card(d, k, {
        done: (z) => {
          page(z);
          setTimeout(() => location.reload(), 1500);
        },
        slim: look,
      });
      cards.set(k, n);
      a.before(n);
    }
  }
  if ((areas.length || document.querySelector('#dr-home')) && IN)
    ask()
      .then(page)
      .catch(() => {
        /* the network does not answer: the page stays open, and the server decides */
      });
  // a try was used: the server says it with its answer; what a network has to confirm first is asked again once the form is put away
  document.addEventListener('fw-try', (e) => {
    const [k, l, f] = String(e.detail).split(' ');
    if (!now || !now.tries || !(Number(f) > 0) || now.tries.left === Number(l)) return;
    now.tries = { free: Number(f), left: Number(l) };
    page(now);
    tell(now, k);
  });
  if (IN && areas.length && typeof MutationObserver === 'function') {
    let t = 0;
    let f = 0;
    let on = areas.filter(seen);
    const again = async () => {
      if (!now || !now.on || now.open) return;
      const was = now.tries ? now.tries.left : 0;
      const d = await ask().catch(() => null);
      if (!d) return;
      page(d);
      if (d.tries && d.tries.left < was) tell(d, d.list[0]);
    };
    new MutationObserver(() => {
      if (f) return;
      f = requestAnimationFrame(() => {
        f = 0;
        const l = areas.filter(seen);
        const gone = on.some((a) => !l.includes(a));
        on = l;
        if (now) lines(now);
        if (gone) {
          clearTimeout(t);
          t = setTimeout(again, 1500);
        }
      });
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }
  // somewhere else: the server has just refused
  let win = null;
  FW.door = async (which) => {
    const key2 = which;
    const u = navigator.userActivation;
    if (win || (u && !u.hasBeenActive)) return;
    if (areas.some((a) => a.dataset.door === key2 && a.classList.contains('is-shut'))) {
      const c = cards.get(key2);
      if (c && (!u || u.isActive)) c.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const w = (win = el('dialog', 'dr-win'));
    const x = el('button', 'ct-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', () => w.close());
    w.addEventListener('click', (e) => {
      if (e.target === w) w.close();
    });
    w.addEventListener('close', () => {
      w.remove();
      win = null;
    });
    w.append(x);
    document.body.append(w);
    let d = null;
    try {
      d = IN ? await ask(true) : await api('GET', '/api/doors/open');
    } catch {
      /* below */
    }
    if (!d || (d.open && IN)) {
      w.remove();
      win = null;
      if (d && key2) location.reload();
      return;
    }
    /* open after all: the page asks again for what it was refused */ w.append(
      card(d, key2, {
        done: (z) => {
          page(z);
          const c = w.querySelector('.dr');
          if (c) c.lift();
          setTimeout(() => {
            w.close();
            if (areas.length) location.reload();
          }, 1200);
        },
      })
    );
    w.setAttribute('aria-label', NAMES[key2] || 'What it opens');
    if (!key2) {
      const m = w.querySelector('.dr-more');
      if (m) m.open = true;
    }
    w.showModal();
  };
  document.addEventListener('fw-door', (e) => FW.door(e.detail));
  void now;
})();
