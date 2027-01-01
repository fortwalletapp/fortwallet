'use strict';
// The list of the trading pages (/app/market, /market): what people trade now, in a table that one sorts, on a board of columns or on a map; the faces of those who show their trades;
// the tokens one keeps an eye on. Read again while one looks. What one chooses (view, filters, length of time) stays on this device.
(function () {
  const M = window.FWMarket;
  const { $, api, el, raw, IN, price, big, count, pct, tone, age } = M;
  const box = $('#mk-list');
  const err = (m) => {
    $('#mk-error').textContent = m || '';
  };
  const word = (x) => (window.FW_T ? window.FW_T(x) : x);
  const ok = Number.isFinite;
  const NS = 'http://www.w3.org/2000/svg';
  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = () => window.matchMedia('(max-width: 760px)').matches;
  const st = {
    tab: 'hot',
    net: '',
    who: 'all',
    turn: 0,
    list: [],
    stars: new Set(),
    top: 0,
    sort: '',
    down: true,
    view: 'table',
    win: 'h1',
    size: 'vol',
    side: true,
    usd: 25,
    f: {},
    cols: {},
    at: -1,
  };
  const key = (x) => `${x.c}|${x.a}`;
  const KEEP = 'fw-market-view';
  const DESK = 'fw-market-desk';
  const WINS = { m5: '5m', h1: '1h', h6: '6h', h24: '24h' };
  const NONE = {
    soon: 'No token is about to leave its launchpad right now. Read on Solana and on Robinhood Chain.',
    left: 'No token left its launchpad these last days. Read on Solana and on Robinhood Chain.',
    born: 'No token was launched here on this network yet.',
    loved: 'Nobody has shown a purchase in the last 7 days. The first face here could be yours.',
    stars: 'Your watchlist is empty. Press the star on the page of a token.',
    up: 'Nothing rises right now in what we read.',
    new: 'No new token passes our filters right now.',
    hot: 'Nothing to show right now.',
    vol: 'Nothing to show right now.',
  };
  const get = (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d;
    } catch {
      return d;
    }
  };
  const put = () => {
    try {
      localStorage.setItem(DESK, JSON.stringify({ view: st.view, win: st.win, size: st.size, side: st.side, usd: st.usd, f: st.f }));
    } catch {
      /* private mode */
    }
  };
  {
    const v = get(DESK, {});
    if (['table', 'board', 'map'].includes(v.view)) st.view = v.view;
    if (WINS[v.win]) st.win = v.win;
    if (v.size === 'cap') st.size = 'cap';
    if (v.side === false) st.side = false;
    if (v.usd > 0 && v.usd <= 100_000) st.usd = v.usd;
    if (v.f && typeof v.f === 'object') st.f = v.f;
  }

  // ---------------- what a line says, over the length of time that one chose ----------------
  const change = (x, w = st.win) => ({ m5: x.ch5, h1: x.ch1, h6: x.ch6, h24: x.ch })[w];
  const volume = (x, w = st.win) => (w === 'h24' || !x.w ? x.vol : x.w[w][0]);
  const sides = (x, w = st.win) => (w === 'h24' || !x.w ? [x.buys || 0, x.sells || 0] : [x.w[w][1], x.w[w][2]]);
  const first = () => (st.win === 'h24' ? 'h1' : st.win);
  /** 50k, 1.5m, 2b, 1 000: a number. NaN when it is not one */ const num = (t) => {
    const m = /^(-?[\d.,]*\d)([kmb]?)$/i.exec(
      String(t)
        .replace(/[\s$%+]/g, '')
        .replace('−', '-')
    );
    if (!m) return NaN;
    const s = /,\d{3}(\D|$)/.test(m[1]) && !/,\d{1,2}$/.test(m[1]) ? m[1].replace(/,/g, '') : m[1].replace(',', '.');
    return Number(s) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] || 1);
  };
  const VALUE = {
    cap: (x) => x.cap,
    liq: (x) => x.liq,
    vol: (x) => x.vol,
    age: (x) => (x.born ? (Date.now() - x.born) / 3.6e6 : null),
    tx: (x) => (x.buys || 0) + (x.sells || 0),
    ch: (x) => x.ch,
  };
  const bound = (k) => (Array.isArray(st.f[k]) ? st.f[k] : [null, null]);
  const used = () =>
    Object.keys(VALUE).filter((k) => bound(k).some((v) => ok(v))).length + ['links', 'more', 'fort'].filter((k) => st.f[k]).length;
  function passes(x) {
    for (const k of Object.keys(VALUE)) {
      const [lo, hi] = bound(k);
      if (!ok(lo) && !ok(hi)) continue;
      const v = VALUE[k](x);
      if (!ok(v) || (ok(lo) && v < lo) || (ok(hi) && v > hi)) return false;
    }
    if (st.f.links && !(x.l && x.l.length)) return false;
    if (st.f.fort && x.pad !== 'Fort') return false;
    if (st.f.more) {
      const [b, s] = sides(x, 'h1');
      if (b <= s) return false;
    }
    return true;
  }
  const SORT = {
    usd: (x) => x.usd,
    win: (x) => change(x, first()),
    ch: (x) => x.ch,
    cap: (x) => x.cap,
    liq: (x) => x.liq,
    vol: (x) => volume(x),
    tx: (x) => sides(x).reduce((a, b) => a + b, 0),
  };
  function shown() {
    const l = st.list.filter(passes);
    const f = SORT[st.sort];
    if (!f) return l;
    const v = (x) => {
      const n = f(x);
      return ok(n) ? n : -Infinity;
    };
    return l
      .map((x, i) => [x, i])
      .sort((a, b) => (v(b[0]) - v(a[0])) * (st.down ? 1 : -1) || a[1] - b[1])
      .map((x) => x[0]);
  }

  // ---------------- the pieces ----------------
  const svg = (cls, w, h) => {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', `0 0 ${w} ${h}`);
    s.setAttribute('class', cls);
    s.setAttribute('aria-hidden', 'true');
    return s;
  };
  const path = (s, d, c = '') => {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    if (c) p.setAttribute('class', c);
    s.append(p);
    return p;
  };
  /** the price of the last 24 hours in five points, worked out from its changes: a small drawing, not a chart */
  function spark(x) {
    const s = svg(`mk-spark ${tone(x.ch)}`, 84, 28);
    const was = (c) => (ok(c) && c > -99.9 ? x.usd / (1 + c / 100) : null);
    const v = [
      [0, was(x.ch)],
      [40, was(x.ch6)],
      [62, was(x.ch1)],
      [74, was(x.ch5)],
      [84, x.usd],
    ].filter((p) => p[1] > 0);
    if (v.length < 3) return s;
    const lo = Math.min(...v.map((p) => p[1]));
    const span = Math.max(...v.map((p) => p[1])) - lo || 1;
    const q = v.map(([a, b]) => [a, 25 - ((b - lo) / span) * 22]);
    let d = `M${q[0][0]} ${q[0][1].toFixed(1)}`;
    for (let i = 1; i < q.length; i += 1) {
      const m = (q[i - 1][0] + q[i][0]) / 2;
      d += `C${m} ${q[i - 1][1].toFixed(1)} ${m} ${q[i][1].toFixed(1)} ${q[i][0]} ${q[i][1].toFixed(1)}`;
    }
    path(s, `${d}L84 28L0 28Z`, 'a');
    path(s, d, 'l');
    return s;
  }
  const MARKS = {
    x: ['M5 5l14 14M19 5L5 19', 'It has an X account'],
    telegram: ['M20 5L4 11.500l5.500 2L17 7.500l-6 7.500 6.500 4z', 'It has a Telegram group'],
    discord: [
      'M7 7.500a13 13 0 0 1 10 0l2 8.500a12 12 0 0 1-3.500 1.800L14.500 16h-5l-1 1.800A12 12 0 0 1 5 16zM9.500 12.500h.01M14.500 12.500h.01',
      'It has a Discord',
    ],
    site: [
      'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M4 12h16M12 4c2.800 2.700 2.800 13.300 0 16M12 4c-2.800 2.700-2.800 13.300 0 16',
      'It has a website',
    ],
  };
  const marks = (x) => {
    const s = el('span', 'ts-marks');
    for (const k of x.l || []) {
      if (!MARKS[k]) continue;
      const i = el('i');
      i.title = MARKS[k][1];
      const g = svg('', 24, 24);
      path(g, MARKS[k][0]);
      i.append(g);
      s.append(i);
    }
    return s;
  };
  /** where it is on the curve of its launchpad: how far, or since when it left */
  const stage = (x) => {
    const s = el('span', 'ts-stage');
    if (!(x.g > 0)) return s;
    if (x.g >= 1) {
      s.classList.add('is-left');
      s.append(el('b', '', 'migrated'));
      s.title = x.left ? `${word('Migrated')} · ${age(x.left)}` : word('Migrated');
      return s;
    }
    const e = el('em');
    const i = el('i');
    i.style.width = `${Math.round(x.g * 100)}%`;
    e.append(i);
    s.append(e, raw('b', '', `${Math.round(x.g * 100)}%`));
    s.title = word('How far it is on the curve of its launchpad. At 100% it migrates to a real market');
    return s;
  };
  const star = (x) => {
    if (!IN) return el('span', 'mk-star');
    const b = el('button', 'mk-star');
    b.type = 'button';
    b.setAttribute('aria-label', 'Watchlist');
    const put_ = () => {
      const on = st.stars.has(key(x));
      b.textContent = on ? '★' : '☆';
      b.setAttribute('aria-pressed', String(on));
    };
    put_();
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const now = !st.stars.has(key(x));
      if (now) st.stars.add(key(x));
      else st.stars.delete(key(x));
      put_();
      try {
        await api('POST', '/api/market/star', { net: (M.chainOf(x.c) || {}).key, token: x.a, on: now });
      } catch (z) {
        err(z.message);
      }
    });
    return b;
  };
  /** the page of the token, with a purchase already written: nothing is sent before one checks and signs there */
  const buy = (x) => {
    const a = el('a', 'ts-buy');
    a.append(el('span', '', 'Buy'));
    if (IN) {
      a.append(raw('span', '', ` $${st.usd}`));
      a.href = `${M.href(x)}?buy=${st.usd}`;
    } else a.href = M.href(x);
    return a;
  };
  const push = (x, w) => {
    const [b, s] = sides(x, w);
    const g = el('span', 'mk-bs');
    const i = el('i');
    i.style.width = `${b + s ? Math.round((b / (b + s)) * 100) : 0}%`;
    if (!(b + s)) g.classList.add('is-none');
    g.append(i);
    return g;
  };

  /** its first seconds look like one person with many wallets (lib/market/bundle.js) */ const bun = (x) => {
    const e = el('span', 'mk-bun');
    e.append(el('span', '', 'bundle'), ' ', raw('b', '', `${x.bun}%`));
    e.title = word('Bought in its first seconds by wallets that look like one person, or in the very block of its birth');
    return e;
  };

  // ---------------- the table ----------------
  const lines = new Map(); // each token keeps its line: only what changed is written again
  function line(x) {
    let r = lines.get(key(x));
    if (!r) {
      const li = el('div', 'mk-row');
      li.dataset.k = key(x);
      const a = el('a', 'mk-link');
      a.href = M.href(x);
      a.append(raw('span', 'sr-only', x.s));
      const who = el('span', 'mk-tok');
      const t = el('span', 'mk-tok-t');
      const l1 = el('span', 'mk-tok-1');
      l1.append(raw('strong', '', x.s));
      if (x.own) l1.append(el('span', 'stamp stamp-safe', 'ours'));
      if (x.pad) l1.append(raw('span', 'mk-pad', x.pad));
      const sg = el('span');
      const bn = el('span');
      l1.append(marks(x), sg, bn);
      const l2 = el('span', 'mk-tok-2 small muted');
      l2.append(raw('span', 'mk-tok-n', x.n));
      const old = raw('span', 'mk-age', '');
      l2.append(old);
      const m2 = raw('span', 'mk-tok-m small muted', '');
      m2.title = 'Market cap and volume of 24 hours';
      t.append(l1, l2, m2);
      who.append(M.pic(x), t);
      const n = (cls) => raw('span', `mk-n ${cls}`, '');
      r = {
        li,
        old,
        m2,
        sg,
        bn,
        sp: el('span', 'mk-c-spark'),
        p: n('mk-c-p'),
        w: n('mk-c-1h'),
        d: n('mk-c-24'),
        cap: n('mk-c-cap'),
        liq: n('mk-c-liq'),
        vol: n('mk-c-vol'),
        bs: el('span', 'mk-c-bs'),
        go: el('span', 'ts-go'),
      };
      li.append(star(x), who, r.sp, r.p, r.w, r.d, r.cap, r.liq, r.vol, r.bs, r.go, a);
      lines.set(key(x), r);
    }
    const put_ = (e, t, c = null) => {
      if (e.textContent !== t) e.textContent = t;
      if (c !== null) {
        e.classList.toggle('is-up', c === 'is-up');
        e.classList.toggle('is-down', c === 'is-down');
      }
    };
    const was = r.x;
    r.x = x;
    if (!was || was.g !== x.g) r.sg.replaceChildren(stage(x));
    if (!was || was.bun !== x.bun) r.bn.replaceChildren(...(x.bun ? [bun(x)] : []));
    put_(r.old, x.born ? age(x.born) : '');
    put_(r.m2, `${big(x.cap)} · ${big(x.vol)}`);
    put_(r.p, price(x.usd));
    r.p.dataset.v = x.usd;
    if (was && was.usd !== x.usd) {
      r.p.classList.remove('up-now', 'down-now');
      void r.p.offsetWidth;
      r.p.classList.add(x.usd > was.usd ? 'up-now' : 'down-now');
    }
    const w = first();
    put_(r.w, pct(change(x, w)), tone(change(x, w)));
    put_(r.d, pct(x.ch), tone(x.ch));
    put_(r.cap, big(x.cap));
    put_(r.liq, big(x.liq));
    put_(r.vol, big(volume(x)));
    if (!was || was.ch !== x.ch || was.usd !== x.usd) r.sp.replaceChildren(spark(x));
    const [b, s] = sides(x);
    if (x.people)
      r.bs.replaceChildren(
        raw('span', 'mk-people small', String(x.people)),
        el('span', 'small muted', x.people === 1 ? 'person here' : 'people here')
      );
    else r.bs.replaceChildren(raw('span', 'small', `${count(b)} / ${count(s)}`), push(x));
    r.go.replaceChildren(buy(x));
    return r.li;
  }
  /** what moved up or down in the list slides to its place */
  function slide(before) {
    if (calm() || document.hidden) return;
    for (const [k, y] of before) {
      const r = lines.get(k);
      if (!r || !r.li.isConnected) continue;
      const d = y - r.li.getBoundingClientRect().top;
      if (Math.abs(d) > 2 && Math.abs(d) < 1600)
        r.li.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  function table(l, moves = true) {
    const before = moves
      ? [...box.querySelectorAll('.mk-row[data-k]')].slice(0, 60).map((e) => [e.dataset.k, e.getBoundingClientRect().top])
      : [];
    const now = l.map(line);
    const same = now.length === box.childElementCount && now.every((e, i) => box.children[i] === e);
    if (!same) {
      box.replaceChildren(...now);
      slide(before);
    }
    if (lines.size > 600) for (const [k, r] of lines) if (!r.li.isConnected) lines.delete(k);
    for (const b of $('#ts-order').querySelectorAll('[data-sort]')) {
      const on = b.dataset.sort === st.sort;
      b.classList.toggle('is-on', on);
      b.dataset.dir = on ? (st.down ? 'down' : 'up') : '';
      b.setAttribute('aria-pressed', String(on));
    }
    const h = $('#ts-order [data-sort=win]');
    h.textContent = WINS[first()];
    h.translate = false;
    for (const [k, n] of [
      ['vol', 'Volume'],
      ['tx', 'Trades'],
    ])
      $(`#ts-order [data-sort=${k}]`).title = `${word(n)} · ${WINS[st.win]}`;
  }
  $('#ts-order').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    const k = b.dataset.sort;
    if (st.sort !== k) {
      st.sort = k;
      st.down = true;
    } else if (st.down) st.down = false;
    else {
      st.sort = '';
      st.down = true;
    }
    draw();
  });

  // ---------------- the board: what is born, what is about to leave its launchpad, what just left it, side by side ----------------
  const columns = () =>
    st.net && !['solana', 'robinhood'].includes(st.net)
      ? [
          ['new', 'New'],
          ['up', 'Rising'],
          ['vol', 'Most traded'],
        ]
      : [
          ['new', 'New'],
          ['soon', 'About to migrate'],
          ['left', 'Migrated'],
        ];
  function card(x, fresh, k) {
    const c = el('article', `ts-card${fresh ? ' is-in' : ''}`);
    const a = el('a', 'mk-link');
    a.href = M.href(x);
    a.append(raw('span', 'sr-only', x.s));
    const top = el('div', 'ts-card-1');
    const who = el('div', 'ts-card-w');
    const n = el('p');
    n.append(raw('strong', '', x.s), ' ', raw('span', 'muted', x.n));
    const m = el('p', 'small muted');
    m.append(
      raw('span', 'ts-old', x.left && k === 'left' ? age(x.left) : x.born ? age(x.born) : '—'),
      marks(x),
      k === 'left' ? el('span') : stage(x)
    );
    who.append(n, m);
    const v = el('div', 'ts-card-v');
    v.append(raw('strong', '', big(x.cap)), raw('span', tone(change(x)), pct(change(x))));
    v.firstChild.title = 'Market cap';
    top.append(M.pic(x), who, v);
    const low = el('div', 'ts-card-2');
    const f = (k, t) => {
      const d = el('span');
      d.append(el('i', '', k), raw('b', '', t));
      return d;
    };
    const [b, s] = sides(x);
    const t = el('span', 'ts-card-t');
    t.append(raw('b', 'is-up', count(b)), push(x), raw('b', 'is-down', count(s)));
    low.append(f('Vol', big(volume(x))), f('Liq', big(x.liq)), t, buy(x));
    c.append(top, low, a);
    return c;
  }
  async function board(quiet = false) {
    const b = $('#ts-board');
    const cols = columns();
    if (b.childElementCount !== cols.length || b.dataset.net !== st.net) {
      b.dataset.net = st.net;
      st.cols = {};
      b.replaceChildren(
        ...cols.map(([k, n]) => {
          const s = el('section', 'ts-col');
          s.dataset.col = k;
          const h = el('header');
          h.append(el('h2', '', n), raw('span', 'small muted', ''));
          s.append(h, el('div', 'ts-cards'));
          s.lastChild.append(...Array.from({ length: 6 }, () => el('div', 'ts-card ts-card-g')));
          return s;
        })
      );
    } else if (!quiet) for (const [k] of cols) if (st.cols[k]) fill(k, st.cols[k], false);
    let late = false;
    const mine = (st.turn += 1);
    await Promise.all(
      cols.map(async ([k]) => {
        try {
          const r = await api('GET', `/api/market/list?tab=${k}${st.net ? `&net=${st.net}` : ''}`);
          if (mine !== st.turn || st.view !== 'board') return;
          fill(k, r.list, !!st.cols[k]);
          st.cols[k] = r.list;
          if (r.more) late = true;
        } catch (e) {
          if (mine !== st.turn) return;
          const s = b.querySelector(`[data-col=${k}] .ts-cards`);
          if (s && !st.cols[k]) {
            if (s.dataset.late) s.replaceChildren(el('p', 'muted small', e.message));
            s.dataset.late = '1';
            late = true;
          }
        }
      })
    );
    if (late && mine === st.turn && st.view === 'board')
      setTimeout(() => {
        if (mine === st.turn && st.view === 'board' && !document.hidden) board(true);
      }, 5000); // a list that takes time the first time: asked again soon
  }
  function fill(k, list, alive) {
    const s = $(`#ts-board [data-col=${k}]`);
    if (!s) return;
    const l = list.filter(passes).slice(0, 40);
    const old = new Set((st.cols[k] || []).map(key));
    s.querySelector('header span').textContent = String(l.length);
    const c = s.querySelector('.ts-cards');
    if (c.matches(':hover') && alive && c.childElementCount) {
      c.dataset.wait = '1';
      return;
    }
    c.replaceChildren(
      ...(l.length
        ? l.map((x) => card(x, alive && !old.has(key(x)), k))
        : [el('p', 'muted small', used() ? 'No token of this list passes your filters.' : NONE[k])])
    );
  }

  // ---------------- the map: each token has the place of its market, in the colour of its change ----------------
  /** rectangles as close as possible to squares, for these areas (Bruls, Huizing, van Wijk) */
  function squares(v, W, H) {
    const total = v.reduce((a, b) => a + b, 0) || 1;
    const a = v.map((n) => (n / total) * W * H);
    const out = [];
    let x = 0;
    let y = 0;
    let w = W;
    let h = H;
    let i = 0;
    const worst = (row, s) => {
      const sum = row.reduce((p, q) => p + q, 0);
      const side = Math.min(w, h);
      return Math.max((side * side * Math.max(...row)) / (sum * sum), (sum * sum) / (side * side * Math.min(...row)));
    };
    while (i < a.length) {
      let row = [a[i]];
      let j = i + 1;
      while (j < a.length && worst([...row, a[j]]) <= worst(row)) {
        row.push(a[j]);
        j += 1;
      }
      const sum = row.reduce((p, q) => p + q, 0);
      if (w >= h) {
        const c = sum / h;
        let t = y;
        for (const r of row) {
          out.push([x, t, c, r / c]);
          t += r / c;
        }
        x += c;
        w -= c;
      } else {
        const c = sum / w;
        let t = x;
        for (const r of row) {
          out.push([t, y, r / c, c]);
          t += r / c;
        }
        y += c;
        h -= c;
      }
      i = j;
      row = [];
    }
    return out;
  }
  const FAR = { m5: 6, h1: 14, h6: 28, h24: 45 };
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const shade = (c) => {
    const t = Math.max(-1, Math.min(1, (ok(c) ? c : 0) / FAR[st.win]));
    const k = Math.abs(t) ** 0.7;
    const v = t >= 0 ? mix([38, 46, 53], [31, 138, 86], k) : mix([38, 46, 53], [178, 56, 64], k);
    return `rgb(${v.join(',')})`;
  };
  function map() {
    const m = $('#ts-map');
    const W = m.clientWidth;
    const H = m.clientHeight;
    if (!W || !H) return;
    const f = st.size === 'cap' ? (x) => x.cap : (x) => volume(x);
    const l = st.list
      .filter((x) => passes(x) && f(x) > 0)
      .sort((a, b) => f(b) - f(a))
      .slice(0, small() ? 28 : 60);
    if (!l.length) {
      m.replaceChildren(el('p', 'mk-none muted', used() ? 'No token of this list passes your filters.' : NONE[st.tab]));
      return;
    }
    const top = f(l[0]);
    const v = l.map((x) => Math.max(f(x), top / 160) ** 0.62);
    const old = new Map([...m.children].filter((e) => e.dataset.k).map((e) => [e.dataset.k, e]));
    const R = squares(v, W, H);
    m.replaceChildren(
      ...l.map((x, i) => {
        const [a, b, w, h] = R[i];
        let t = old.get(key(x));
        if (!t) {
          t = el('a', 'ts-tile');
          t.dataset.k = key(x);
          t.href = M.href(x);
        }
        const s = t.style;
        s.left = `${a}px`;
        s.top = `${b}px`;
        s.width = `${Math.max(1, w - 2)}px`;
        s.height = `${Math.max(1, h - 2)}px`;
        s.background = shade(change(x));
        const n = Math.max(9, Math.min(34, w / Math.max(3.6, x.s.length * 0.72), h / 3.1));
        s.fontSize = `${n.toFixed(1)}px`;
        const k = [];
        if (w > 78 && h > 92) k.push(M.logo(x.c, x.a, x.s, 'ts-tile-i'));
        if (w > 30 && h > 20) k.push(raw('strong', '', x.s));
        if (w > 42 && h > 38) k.push(raw('span', '', pct(change(x))));
        if (w > 96 && h > 118) k.push(raw('small', '', big(f(x))));
        t.title = `${x.s}  ${pct(change(x))}  ${big(x.cap)}`;
        t.replaceChildren(...k);
        return t;
      })
    );
  }

  // ---------------- the whole ----------------
  function draw(moves = true) {
    const l = shown();
    const n = used();
    const none = $('#mk-none');
    const cnt = $('#ts-count');
    cnt.hidden = !n || st.view === 'board' || !st.list.length;
    if (n && st.list.length)
      cnt.replaceChildren(raw('span', '', `${l.length} / ${st.list.length} `), el('span', '', 'tokens pass your filters'));
    $('#ts-nf').hidden = !n;
    $('#ts-nf').textContent = n || '';
    $('#ts-filter').classList.toggle('is-some', n > 0);
    if (st.view === 'map') {
      map();
      return;
    }
    if (st.view === 'board') return;
    table(l, moves);
    box.removeAttribute('aria-busy');
    none.hidden = l.length > 0;
    if (!l.length) {
      if (n && st.list.length) {
        const b = el('button', 'btn btn-neutral btn-sm', 'Remove the filters');
        b.type = 'button';
        b.addEventListener('click', clean);
        none.replaceChildren(el('p', '', 'No token of this list passes your filters.'), b);
      } else none.replaceChildren(el('p', '', NONE[st.tab]));
    }
  }
  const ghost = () => {
    box.setAttribute('aria-busy', 'true');
    $('#mk-none').hidden = true;
    box.replaceChildren(
      ...Array.from({ length: 12 }, () => {
        const d = el('div', 'mk-row mk-ghost');
        d.append(el('span'), el('span', 'g'), el('span', 'g'), el('span', 'g'), el('span', 'g'));
        return d;
      })
    );
  };
  async function load(quiet = false) {
    if (st.view === 'board') {
      await board(quiet);
      draw();
      return;
    }
    const mine = (st.turn += 1);
    if (!quiet) {
      if (st.view === 'table') ghost();
      err('');
    }
    try {
      const r = await api('GET', `/api/market/list?tab=${st.tab}${st.net ? `&net=${st.net}` : ''}`);
      if (mine !== st.turn) return;
      st.list = r.list;
      draw(quiet);
      err('');
      if (r.more)
        setTimeout(() => {
          if (mine === st.turn && !document.hidden) load(true);
        }, 2600); /* the last list, at once: the one of now is on its way */
    } catch (e) {
      if (mine !== st.turn || quiet) return;
      box.replaceChildren();
      box.removeAttribute('aria-busy');
      err(e.message);
    }
  }
  function show() {
    for (const b of $('#mk-tabs').children) b.setAttribute('aria-selected', String(b.dataset.tab === st.tab));
    for (const b of $('#mk-nets').children) b.setAttribute('aria-pressed', String(b.dataset.net === st.net));
    for (const b of $('#ts-wins').children) b.setAttribute('aria-pressed', String(b.dataset.win === st.win));
    for (const b of $('#ts-views').children) b.setAttribute('aria-pressed', String(b.dataset.view === st.view));
    for (const b of $('#ts-size').children) b.setAttribute('aria-pressed', String(b.dataset.size === st.size));
    $('#ts-table').hidden = st.view !== 'table';
    $('#ts-board').hidden = st.view !== 'board';
    $('#ts-mapbox').hidden = st.view !== 'map';
    $('#mk-tabs').classList.toggle('is-off', st.view === 'board');
    M.root.dataset.view = st.view;
    $('#ts-side').setAttribute('aria-pressed', String(st.side));
    $('#ts-cols').classList.toggle('is-wide', !st.side);
    try {
      sessionStorage.setItem(KEEP, JSON.stringify([st.tab, st.net]));
    } catch {
      /* private mode */
    }
  }

  // ---------------- the filters ----------------
  const pop = $('#ts-pop');
  const READY = {
    small: { age: [null, 48], liq: [10_000, null], cap: [null, 1_000_000] },
    solid: { liq: [250_000, null], cap: [2_000_000, null], age: [336, null], links: true },
    busy: { tx: [500, null], vol: [50_000, null], more: true },
  };
  const short = (v) =>
    !ok(v)
      ? ''
      : Math.abs(v) >= 1e9
        ? `${+(v / 1e9).toFixed(3)}b`
        : Math.abs(v) >= 1e6
          ? `${+(v / 1e6).toFixed(3)}m`
          : Math.abs(v) >= 1e4
            ? `${+(v / 1e3).toFixed(3)}k`
            : String(v);
  const write = () => {
    for (const i of pop.querySelectorAll('[data-f]')) {
      i.value = short(bound(i.dataset.f)[i.dataset.m === 'min' ? 0 : 1]);
      i.classList.remove('is-bad');
    }
    for (const i of pop.querySelectorAll('[data-t]')) i.checked = !!st.f[i.dataset.t];
  };
  const again = () => {
    put();
    if (st.view === 'board') for (const [k] of columns()) if (st.cols[k]) fill(k, st.cols[k], false);
    draw(false);
  };
  const clean = () => {
    st.f = {};
    write();
    again();
  };
  const open = (on) => {
    pop.hidden = !on;
    $('#ts-filter').setAttribute('aria-expanded', String(on));
    document.documentElement.classList.toggle('ts-lock', on && small());
    if (on) write();
  };
  $('#ts-filter').addEventListener('click', () => open(pop.hidden));
  $('#ts-reset').addEventListener('click', clean);
  pop.addEventListener('submit', (e) => {
    e.preventDefault();
    open(false);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('#ts-filter')) open(false);
  });
  pop.addEventListener('input', (e) => {
    const i = e.target;
    if (i.dataset.t) {
      if (i.checked) st.f[i.dataset.t] = true;
      else delete st.f[i.dataset.t];
      again();
      return;
    }
    if (!i.dataset.f) return;
    const v = i.value.trim() === '' ? null : num(i.value);
    i.classList.toggle('is-bad', v !== null && !ok(v));
    if (v !== null && !ok(v)) return;
    const b = [...bound(i.dataset.f)];
    b[i.dataset.m === 'min' ? 0 : 1] = v;
    if (b.some((n) => ok(n))) st.f[i.dataset.f] = b;
    else delete st.f[i.dataset.f];
    again();
  });
  $('#ts-ready').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ready]');
    if (!b) return;
    st.f = structuredClone(READY[b.dataset.ready]);
    write();
    again();
  });

  // ---------------- the community: faces at the top, then each trade ----------------
  const seenAt = () => {
    try {
      return Number(localStorage.getItem('fw-market-seen')) || 0;
    } catch {
      return 0;
    }
  };
  const wasAt = seenAt();
  function stories(list) {
    const l = [];
    for (const x of list) if (!l.some((y) => y.name === x.name)) l.push(x);
    const me = (M.info() || {}).me;
    const bar = $('#mk-stories');
    const mine = me && me.open && l.find((x) => x.name === me.name);
    const items = [];
    const story = (x, label) => {
      const a = el('a', `mk-story ${x.buy ? 'is-buy' : 'is-sell'}${x.id > wasAt ? ' is-new' : ''}`);
      a.setAttribute('role', 'listitem');
      a.href = `${M.href(x)}?t=${x.id}`;
      const f = el('span', 'mk-story-f');
      f.append(M.face(x.name, x.photo), M.logo(x.c, x.a, x.s, 'mk-story-t'));
      a.append(f, label ? el('span', 'mk-story-n', label) : raw('span', 'mk-story-n', x.name));
      const w = el('span', 'mk-story-s small');
      w.append(el('span', '', x.buy ? 'bought' : 'sold'), ' ', raw('span', '', x.s));
      a.append(w);
      return a;
    };
    if (mine) items.push(story(mine, 'You'));
    else {
      const b = el(IN ? 'button' : 'a', 'mk-story mk-story-add');
      b.setAttribute('role', 'listitem');
      if (IN) {
        b.type = 'button';
        b.addEventListener('click', () => {
          if (me && me.open) return;
          M.askOpen();
        });
      } else b.href = '/signup';
      const f = el('span', 'mk-story-f');
      f.append(me && me.open ? M.face(me.name, null) : el('span', 'mk-face mk-plus', '+'));
      b.append(f, el('span', 'mk-story-n', 'You'), el('span', 'mk-story-s small', me && me.open ? 'no trade yet' : 'show mine'));
      items.push(b);
    }
    items.push(
      ...l
        .filter((x) => x !== mine)
        .slice(0, 24)
        .map((x) => story(x))
    );
    bar.replaceChildren(...items);
    if (list[0])
      try {
        localStorage.setItem('fw-market-seen', String(Math.max(seenAt(), list[0].id)));
      } catch {
        /* private mode */
      }
  }
  async function feed(begin = false) {
    try {
      const r = await api('GET', `/api/market/feed?who=${st.who}`);
      const fresh = st.top;
      st.top = Math.max(st.top, r.top || 0);
      if (st.who === 'all') stories(r.list);
      const f = $('#mk-feed');
      f.replaceChildren(
        ...(r.list.length
          ? r.list.map((x) => {
              const li = M.trade(x);
              if (!begin && x.id > fresh) li.classList.add('is-in');
              return li;
            })
          : [
              el(
                'li',
                'muted small',
                st.who === 'following'
                  ? 'The people you follow have not shown a trade yet.'
                  : 'Nobody has shown a trade yet. Yours will appear here a few seconds after it happens, if you choose to show them.'
              ),
            ])
      );
    } catch (e) {
      if (begin) $('#mk-feed').replaceChildren(el('li', 'muted small', e.message));
    }
  }

  // ---------------- at the top: our token, then the markets of the perps ----------------
  async function strip() {
    const i = M.info();
    const own = i && i.own;
    const link = document.querySelector('.ts-kinds a[href$="/perps"]');
    const [a, b] = await Promise.all([
      own ? api('GET', `/api/market/token/${own.net}/${own.a}`).catch(() => null) : null,
      link ? api('GET', '/api/perps/tape').catch(() => null) : null,
    ]);
    const l = [];
    const one = (href, img, n, p, c) => {
      const x = el('a');
      x.href = href;
      if (img) x.append(img);
      x.append(raw('b', '', n), raw('span', '', p), raw('span', tone(c), pct(c)));
      return x;
    };
    if (a && a.head)
      l.push(
        one(
          `${M.BASE}/${own.net}/${own.a}`,
          M.logo(a.head.chainId, a.head.address, a.head.symbol, 'ts-strip-i'),
          a.head.symbol,
          price(a.head.usd),
          a.head.change.h24
        )
      );
    if (b && b.list)
      for (const [n, p, c] of b.list.slice(0, 16))
        l.push(one(`${link.getAttribute('href')}?c=${encodeURIComponent(n)}`, null, n, `$${p}`, c));
    const s = $('#ts-strip');
    s.hidden = !l.length;
    if (l.length) {
      const x = s.scrollLeft;
      s.replaceChildren(...l);
      s.scrollLeft = x;
    }
  }

  const pick = (bar, name, f) =>
    $(bar).addEventListener('click', (e) => {
      const b = e.target.closest(`[data-${name}]`);
      if (!b || b.dataset[name] === f()) return;
      f(b.dataset[name]);
    });
  pick('#mk-tabs', 'tab', (v) => {
    if (v === undefined) return st.view === 'board' ? '' : st.tab;
    st.tab = v;
    st.sort = '';
    if (st.view === 'board') st.view = 'table';
    show();
    load();
  });
  pick('#mk-nets', 'net', (v) => {
    if (v === undefined) return st.net;
    st.net = v;
    show();
    load();
  });
  pick('#ts-wins', 'win', (v) => {
    if (v === undefined) return st.win;
    st.win = v;
    put();
    show();
    again();
  });
  pick('#ts-size', 'size', (v) => {
    if (v === undefined) return st.size;
    st.size = v;
    put();
    show();
    draw();
  });
  pick('#ts-views', 'view', (v) => {
    if (v === undefined) return st.view;
    const was = st.view;
    st.view = v;
    put();
    show();
    if (v === 'board' || was === 'board') load();
    else draw(false);
  });
  $('#ts-side').addEventListener('click', () => {
    st.side = !st.side;
    put();
    show();
    if (st.view === 'map') map();
  });
  $('#mk-who').addEventListener('click', (e) => {
    const b = e.target.closest('[data-who]');
    if (!b || b.dataset.who === st.who) return;
    st.who = b.dataset.who;
    for (const x of $('#mk-who').children) x.setAttribute('aria-pressed', String(x === b));
    feed(true);
  });
  const usd = $('#ts-usd');
  if (usd) {
    usd.value = String(st.usd);
    usd.addEventListener('input', () => {
      const v = num(usd.value);
      const good = ok(v) && v > 0 && v <= 100_000;
      usd.classList.toggle('is-bad', !good);
      if (!good) return;
      st.usd = Math.round(v * 100) / 100;
      put();
      for (const r of lines.values()) if (r.x) r.go.replaceChildren(buy(r.x));
    });
    usd.addEventListener('change', () => {
      if (st.view === 'board') board();
    });
  }
  $('#ts-board').addEventListener(
    'mouseleave',
    () => {
      for (const c of $('#ts-board').querySelectorAll('[data-wait]')) {
        delete c.dataset.wait;
        const k = c.parentElement.dataset.col;
        if (st.cols[k]) fill(k, st.cols[k], false);
      }
    },
    true
  );
  let sized = null;
  new ResizeObserver(() => {
    clearTimeout(sized);
    sized = setTimeout(() => {
      if (st.view === 'map') map();
    }, 80);
  }).observe($('#ts-map'));
  M.search($('#mk-q'), $('#mk-found'));
  // the keyboard: / to search, the arrows (or j and k) to go through the table, Enter to open
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden) {
      open(false);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input,textarea,select,[contenteditable],dialog')) return;
    if (e.key === '/') {
      e.preventDefault();
      $('#mk-q').focus();
      return;
    }
    const d = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
    const l = [...box.querySelectorAll('.mk-row[data-k]')];
    if (st.view !== 'table' || !l.length) return;
    if (d) {
      e.preventDefault();
      st.at = Math.max(0, Math.min(l.length - 1, st.at + d));
      l.forEach((x, i) => x.classList.toggle('is-at', i === st.at));
      l[st.at].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !e.target.closest('a,button') && l[st.at] && l[st.at].classList.contains('is-at'))
      location.href = l[st.at].querySelector('.mk-link').href;
  });
  const fit = () => {
    const t = document.querySelector('.top');
    M.root.style.setProperty('--nav', `${t ? t.offsetHeight : 0}px`);
    M.root.style.setProperty('--bar-h', `${$('#ts-bar').offsetHeight}px`);
  };
  fit();
  new ResizeObserver(fit).observe($('#ts-bar'));
  (async () => {
    try {
      const i = await M.start();
      $('#mk-nets').append(
        ...i.nets.map((n) => {
          const b = raw('button', '');
          b.type = 'button';
          b.dataset.net = n.key;
          b.setAttribute('aria-pressed', 'false');
          b.append(M.badge(n.id), raw('span', '', n.name.replace(/ (Chain|Mainnet)$/i, '')));
          return b;
        })
      );
      if (i.me) for (const s of i.me.stars) st.stars.add(key(s));
      $('#mk-tabs [data-tab=born]').hidden = !i.launch;
      try {
        const [t, n] = JSON.parse(sessionStorage.getItem(KEEP) || '[]');
        if (t && $(`#mk-tabs [data-tab="${CSS.escape(t)}"]:not([hidden])`)) st.tab = t;
        if (n && i.nets.some((x) => x.key === n)) st.net = n;
      } catch {
        /* the first list */
      }
      if (small() && st.view === 'board') st.view = 'table';
      show();
      M.first(() => feed(true));
    } catch (e) {
      err(e.message);
      return;
    }
    strip();
    await Promise.all([load(), feed(true)]);
    M.root.dataset.ready = '1';
    FW.every(() => load(true), 20_000);
    FW.every(() => feed(), 8000);
    FW.every(() => strip(), 30_000);
  })();
})();
