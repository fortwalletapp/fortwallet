'use strict';
// The page of a token that opens at one price (/launch/<network>/<token>, lib/fair.js, evm/src/FortFair.sol, js/fairlib.js): what people put in, what it would make now, who is in and who looks like
// one person, and the four things that one can do: put coins in, change one's limit, take coins back, take what is theirs at the end. Signed here, by the wallet of the person. Every name and word was
// typed by a stranger: written as text only.
(function () {
  const R = document.querySelector('#fo');
  if (!R) return;
  const FW = window.FW;
  const L = window.FWLaunch;
  const F = window.FWFair;
  const B = window.FWBubbles;
  const { $, api, usd, fmtUnits, readNum, unclear } = FW;
  const E = window.ethers || null;
  const I = E ? new E.Interface(F.ABI) : null;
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
  const { low, same } = L;
  const IN = R.dataset.in === '1';
  const EVM = R.dataset.evm === '1';
  const C = Number(R.dataset.chain);
  const T = R.dataset.token;
  const ID = R.dataset.id;
  const lang = document.documentElement.lang || undefined;
  const moment = (sec) =>
    new Date(sec * 1000).toLocaleString(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const day = (sec) => new Date(sec * 1000).toLocaleDateString(lang, { dateStyle: 'medium' });
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (sec) => {
    const n = Math.max(0, Math.floor(sec));
    const d = Math.floor(n / 86_400);
    return `${d ? `${d}d ` : ''}${pad(Math.floor(n / 3600) % 24)}:${pad(Math.floor(n / 60) % 60)}:${pad(n % 60)}`;
  };
  const pc = (n) => (n > 0 && n < 0.01 ? '<0.01%' : `${Number(Number(n).toFixed(n < 1 ? 2 : n < 10 ? 1 : 0))}%`);
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const btn = (text, cls, run) => {
    const b = el('button', `btn ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const line = (k, ...v) => {
    const d = el('div');
    const b = el('dd');
    b.append(...v);
    d.append(el('dt', '', k), b);
    return d;
  };
  const oops = (t) => {
    $('#fo-e-in').textContent = t || '';
  };
  const put = (e, t) => {
    if (e.textContent !== t) e.textContent = t;
  };
  let s = null;
  let about = null;
  let me = null;
  let has = null;
  let gas = 0n;
  let skew = 0;
  let free = false;
  let chose = false;
  let busy = false;
  let all = false;
  const now = () => Date.now() / 1000 + skew;
  const refs = new Map();
  let net = { symbol: 'ETH', explorer: '' };
  const B0 = (x) => BigInt(x || 0);
  const coins = (w, d = 5) => `${fmtUnits(B0(w), 18, d)} ${net.symbol}`;
  const money = (w) => (s && s.usd > 0 ? (Number(B0(w)) / 1e18) * s.usd : null);
  /** the value of all the tokens, given in coins */ const worth = (c) =>
    s && s.usd > 0 ? L.big(c * s.usd) : `${Number(c.toPrecision(3))} ${net.symbol}`;
  const capAt = (k) => F.capOf(F.level(k), s.aside);
  const reason = (e) => {
    const dig = (x, n = 0) => {
      if (!x || n > 5) return null;
      if (typeof x === 'string') {
        const m = /0x[0-9a-f]{8,}/i.exec(x);
        return m && m[0].length % 2 === 0 ? m[0] : null;
      }
      if (typeof x !== 'object') return null;
      for (const k of ['data', 'error', 'info', 'cause']) {
        const d = dig(x[k], n + 1);
        if (d) return d;
      }
      return null;
    };
    const d = dig(e);
    try {
      return d ? F.WRONG[(I.parseError(d) || {}).name] || null : null;
    } catch {
      return null;
    }
  };
  const wrong = (x) =>
    reason(x) ||
    (/insufficient|funds/i.test(x.message) && !x.status
      ? 'There is not enough money in this wallet for this and its network fee.'
      : x.shortMessage || x.message);

  // ---------------- the clock, and what one can do at this moment ----------------
  const phase = () =>
    s.state === 2 ? 'on' : s.state === 3 ? 'off' : now() < s.from ? 'soon' : now() < s.last ? 'in' : now() < s.until ? 'last' : 'ready';
  const SAY = {
    soon: () => [
      'It begins in',
      `From ${moment(s.from)}, anybody can put coins in. It opens on ${moment(s.until)}, at one price for everybody.`,
    ],
    in: () => ['It opens in', `Until ${moment(s.last)}, everybody can take their coins back.`],
    last: () => ['It opens in', 'Coins can still come. Nobody can take theirs back any more.'],
    ready: () => [
      'The time has come',
      enough()
        ? 'The first person who takes their tokens opens its market, for everybody.'
        : 'Too little came: it does not open. Everybody can take their coins back.',
    ],
    on: () => [
      'It is open',
      s.opened
        ? `Since ${moment(s.opened / 1000)}. All those who were in bought at the same price.`
        : 'All those who were in bought at the same price.',
    ],
    off: () => ['It did not open', 'Too little came, or nobody opened it in a week. Everybody can take their coins back.'],
  };
  const enough = () => B0(s.buying) >= F.level(s.leastAt);
  let was = '';
  function tick() {
    if (!s) return;
    const p = phase();
    const t = now();
    const n =
      p === 'soon'
        ? clock(s.from - t)
        : p === 'in' || p === 'last'
          ? clock(s.until - t)
          : p === 'ready'
            ? '00:00:00'
            : p === 'on'
              ? '✓'
              : '—';
    put($('#fo-n'), n);
    if (p !== was) {
      const first = was === '';
      was = p;
      $('#fo-live').dataset.p = p;
      const [k, say] = SAY[p]();
      put($('#fo-k'), k);
      put($('#fo-say'), say);
      $('#fo-tag').hidden = p !== 'last';
      if (!first) {
        draw();
        look();
      }
    }
    place(t);
  }

  // ---------------- how much came, minute after minute ----------------
  const NS = 'http://www.w3.org/2000/svg';
  const shape = (tag, at, cls) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(at)) e.setAttribute(k, String(v));
    if (cls) e.setAttribute('class', cls);
    return e;
  };
  const W = 800;
  const H = 220;
  let scale = null;
  function chart() {
    const end = s.until;
    const sum = Number(B0(s.sum)) / 1e18;
    const least = Number(F.level(s.leastAt)) / 1e18;
    const pts = s.series.map(([at, v]) => [at / 1000, v]);
    const most = Math.max(sum, least, ...pts.map((p) => p[1]), 1e-9) * 1.18;
    const x = (t) => Math.max(0, Math.min(W, ((t - s.from) / (end - s.from)) * W));
    const y = (v) => H - (v / most) * (H - 10) - 2;
    scale = { x, y, sum, pts };
    const t = Math.min(end, Math.max(s.from, s.state === 1 ? now() : end));
    let d = `M0 ${y(0).toFixed(1)}`;
    for (const [at, v] of pts) d += `H${x(at).toFixed(1)}V${y(v).toFixed(1)}`;
    d += `H${x(t).toFixed(1)}`;
    const svg = $('#fo-svg');
    svg.replaceChildren(
      shape('rect', { x: x(s.last), y: 0, width: W - x(s.last), height: H }, 'z'),
      shape('path', { d: `${d}V${H}H0Z` }, 'a'),
      shape('path', { d }, 'l'),
      ...(s.state === 1 && t < end ? [shape('path', { d: `M${x(t).toFixed(1)} ${y(sum).toFixed(1)}H${W}` }, 'f')] : []),
      shape('path', { d: `M0 ${y(least).toFixed(1)}H${W}` }, 'm'),
      shape('path', { d: `M${x(s.last).toFixed(1)} 0V${H}` }, 'v')
    );
    const m = $('#fo-min');
    m.hidden = false;
    m.style.top = `${(y(least) / H) * 100}%`;
    put(m, `Opens above ${coins(F.level(s.leastAt), 3)}`);
    m.classList.toggle('is-low', y(least) < 34);
    const marks = $('#fo-marks');
    const key = `${s.from}|${s.last}|${s.until}`;
    if (marks.dataset.k !== key) {
      marks.dataset.k = key;
      const hm = (q) =>
        new Date(q * 1000).toLocaleString(lang, {
          ...(s.until - s.from > 82_800 ? { day: 'numeric', month: 'short' } : {}),
          hour: '2-digit',
          minute: '2-digit',
        });
      marks.replaceChildren(
        ...[
          [s.from, hm(s.from), ''],
          [s.last, 'last minutes →', 'is-mid'],
          [s.until, hm(s.until), 'is-end'],
        ].map(([q, v, c]) => {
          const li = el('li', c);
          li.append(c === 'is-mid' ? el('span', '', v) : raw('span', '', v));
          li.style.left = `${(x(q) / W) * 100}%`;
          return li;
        })
      );
    }
    place(now());
  }
  /** the point that moves along the chart */ function place(t) {
    const d = $('#fo-dot');
    if (!scale || !s || s.state !== 1 || t < s.from || t > s.until) {
      d.hidden = true;
      return;
    }
    d.hidden = false;
    d.style.left = `${(scale.x(t) / W) * 100}%`;
    d.style.top = `${(scale.y(scale.sum) / H) * 100}%`;
  }

  // ---------------- who buys at which value ----------------
  function ladder() {
    const lv = (s.levels || []).map(B0);
    const used = lv.map((v, k) => [k, v]).filter(([, v]) => v > 0n);
    const box = $('#fo-lim');
    box.hidden = !used.length || (used.length === 1 && used[0][0] === F.FREE);
    if (box.hidden) return;
    const c = s.state === 2 ? { coins: B0(s.buying), cut: s.cut, part: null } : F.clear(lv);
    const open = F.capOf(c.coins, s.aside);
    const rows = [];
    const most = Number(used.reduce((m, [, v]) => (v > m ? v : m), 0n));
    const groups = [];
    const over = (k) => k >= c.cut && capAt(k) >= open * 0.999;
    for (const side of [false, true]) {
      const ks = used.filter(([k]) => k !== F.FREE && over(k) === side);
      const step = Math.max(1, Math.ceil(ks.length / (side ? 6 : 3)));
      /* neighbours are put together, never from one side of the line to the other */ for (let i = 0; i < ks.length; i += step) {
        const g = ks.slice(i, i + step);
        groups.push({ side, to: g[g.length - 1][0], v: g.reduce((n, [, v]) => n + v, 0n) });
      }
    }
    const line_ = () => {
      const d = el('div', 'fo-now');
      d.append(el('span', '', s.state === 2 ? 'It opened at' : 'It would open at'), ' ', raw('b', '', worth(open)));
      return d;
    };
    let drawn = false;
    const top = Math.max(most, ...groups.map((g) => Number(g.v)));
    const bar = (name, v, cls) => {
      const d = el('div', `fo-b ${cls}`);
      const n = el('span', 'fo-b-n');
      n.append(name);
      const t = el('span', 'fo-b-t');
      const i = el('i');
      i.style.width = `${Math.max(1.5, (Number(v) / top) * 100)}%`;
      t.append(i);
      d.append(n, t, raw('b', '', coins(v, 4)));
      return d;
    };
    for (const g of groups) {
      if (g.side && !drawn) {
        rows.push(line_());
        drawn = true;
      }
      const name = el('span');
      name.append(el('span', '', 'up to'), ' ', raw('b', '', worth(capAt(g.to))));
      rows.push(bar(name, g.v, g.side ? 'is-in' : 'is-out'));
    }
    if (!drawn) rows.push(line_());
    if (lv[F.FREE] > 0n) rows.push(bar(el('span', '', 'no limit'), lv[F.FREE], 'is-in'));
    $('#fo-bars').replaceChildren(...rows);
    put(
      $('#fo-lim-say'),
      s.state === 2
        ? 'Under the line, they bought. Above it, it opened over their limit: their coins came back.'
        : 'Under the line, they buy. Above it, it would open over their limit: their coins come back.'
    );
  }

  // ---------------- who is in ----------------
  const TIED = {
    tx: 'One transaction bought for all of them.',
    payer: 'One wallet paid for their purchases.',
    fund: 'Their first coin came from the same wallet.',
    maker: 'The creator paid them.',
  };
  const word = (x) => (window.FW_T ? window.FW_T(x) : x);
  let bubbled = '';
  const who = (a, cls = 'mono') => {
    const x = raw(net.explorer ? 'a' : 'span', cls, short(a));
    if (net.explorer) {
      x.href = `${net.explorer}/address/${a}`;
      x.target = '_blank';
      x.rel = 'noopener noreferrer';
    }
    x.title = a;
    return x;
  };
  const INK = ['#F26D6D', '#F2C66B', '#8FB7FF', '#C79BFF'];
  const tag = (g) => {
    const i = raw('i', 'tt-tag', String.fromCharCode(65 + g));
    i.style.background = INK[g] || INK[1];
    return i;
  };
  function people() {
    const box = $('#fo-who');
    box.hidden = !s.list.length;
    if (box.hidden) return;
    const t = $('#fo-tied');
    const n = s.g.reduce((m, g) => m + g.n, 0);
    const part = s.g.reduce((m, g) => m + g.of, 0);
    t.className = `small ${n ? 'is-warn' : 'muted'}`;
    put(
      t,
      n
        ? `${n} wallets look like one person, or a few: they put in ${pc(part)} of the coins.`
        : s.paid && s.count > 2
          ? 'No group of wallets that look like one person, among the largest ones.'
          : s.count > 2
            ? 'Which wallets belong together cannot be read right now.'
            : 'Too few wallets to compare them.'
    );
    const key = JSON.stringify([s.sum, s.list.map((x) => [x.who, x.coins, x.g])]);
    if (key !== bubbled) {
      bubbled = key;
      const b = $('#fo-bub');
      b.replaceChildren();
      if (s.list.length > 1)
        B.put(b, { people: s.list.slice(0, 30).map((x) => ({ n: x.of / 100, ...(x.g === undefined ? {} : { g: x.g }) })) }, 220);
    }
    $('#fo-g').replaceChildren(
      ...s.g.map((g, i) => {
        const li = el('li');
        li.append(
          tag(i),
          raw('b', '', `${g.n}`),
          ' ',
          el('span', '', 'wallets'),
          ' · ',
          raw('b', '', pc(g.of)),
          ' · ',
          el('span', '', g.why.map((w) => word(TIED[w] || '')).join(' '))
        );
        if (g.by) li.append(' ', who(g.by, 'mono small'));
        return li;
      })
    );
    const mine = me && low(me.address);
    const rows = all ? s.list : s.list.slice(0, 8);
    const top = el('li', 'fo-l-h');
    top.append(
      el('span', '', 'Wallet'),
      el('span', 'fo-l-k', 'Limit'),
      el('span', '', s.state === 2 ? 'Put in, and received' : 'Put in, and would receive')
    );
    $('#fo-list').replaceChildren(
      top,
      ...rows.map((x) => {
        const li = el('li', low(x.who) === mine ? 'is-me' : '');
        const w = el('span', 'fo-l-w');
        w.append(who(x.who));
        if (x.maker) w.append(el('em', 'is-maker', 'creator'));
        if (low(x.who) === mine) w.append(el('em', '', 'you'));
        if (x.g !== undefined && x.g < 4) w.append(tag(x.g));
        const v = el('span', 'fo-l-v');
        v.append(
          raw('b', '', coins(x.coins, 4)),
          x.gets > 0 ? raw('small', '', `→ ${pc((x.gets * (1 - s.aside / 10_000)) / 2)}`) : el('small', 'is-out', 'over their limit')
        );
        li.append(w, raw('span', 'fo-l-k', x.level === F.FREE ? '' : `≤ ${worth(capAt(x.level))}`), v);
        return li;
      })
    );
    const m = $('#fo-more');
    m.hidden = s.list.length <= 8 || all;
    if (!m.hidden) m.textContent = s.count > s.list.length ? `Show the ${s.list.length} largest` : `Show all ${s.list.length}`;
  }
  $('#fo-more').addEventListener('click', () => {
    all = true;
    people();
  });

  // ---------------- what I would receive ----------------
  const wei = () => {
    const t = $('#fo-in').value.trim();
    if (!t) return 0n;
    const n = readNum(t);
    if (n === null) return null;
    try {
      return parse(String(n));
    } catch {
      return null;
    }
  };
  /** a number typed by a person -> wei, without the big library: a visitor has not loaded it */ function parse(t) {
    const m = /^(\d{1,12})(?:\.(\d+))?$/.exec(/e/i.test(t) ? Number(t).toFixed(18).replace(/0+$/, '').replace(/\.$/, '') : t);
    if (!m) throw new Error('number');
    return BigInt(m[1]) * 10n ** 18n + BigInt((m[2] || '').slice(0, 18).padEnd(18, '0'));
  }
  const limit = () => (free ? F.FREE : Number($('#fo-r').value));
  const mineNow = () => (s.me && !s.me.done ? s.me : null);
  /** the sum of the contract, with what I am about to add */
  function suppose(add, k) {
    const lv = (s.levels || Array(73).fill('0')).map(B0);
    const m = mineNow();
    let had = 0n;
    if (m) {
      had = B0(m.coins);
      lv[m.level] -= had;
    }
    const in_ = had + add;
    lv[k] += in_;
    const c = F.clear(lv);
    return { ...F.mine({ coins: in_, level: k }, c, lv[c.cut], B0(s.sold)), all: c.coins, in: in_ };
  }
  function guess() {
    if (!s) return;
    const k = limit();
    $('#fo-limit').hidden = free;
    $('#fo-free').hidden = !free;
    for (const b of $('#fo-ways').children) b.setAttribute('aria-pressed', String((b.dataset.v === 'free') === free));
    const r = $('#fo-r');
    r.style.setProperty('--p', `${((Number(r.value) - Number(r.min)) / Math.max(1, Number(r.max) - Number(r.min))) * 100}%`);
    put($('#fo-r-v'), worth(capAt(Number(r.value))));
    const v = wei();
    const box = $('#fo-if');
    box.replaceChildren();
    if (v === null) {
      oops(
        unclear($('#fo-in').value)
          ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
          : 'Enter an amount.'
      );
      return;
    }
    oops(has !== null && v + gas > has ? `There are ${coins(has)} in this wallet, and a little is needed for the network fee.` : '');
    if (!v && !mineNow()) return;
    const x = suppose(v, k);
    const cap = F.capOf(x.all, s.aside);
    if (x.tokens === 0n) {
      box.append(el('p', '', 'If it opened now: nothing. It would open above your limit, and all your coins would come back.'));
      return;
    }
    const p = el('p');
    p.append(
      el('span', '', 'If it opened now, you would receive'),
      ' ',
      raw('strong', '', `${L.big(Number(x.tokens) / 1e18, '')} ${R.dataset.sym}`),
      ' ',
      raw('span', 'muted', `(${pc(Number(x.tokens) / 1e25)})`)
    );
    box.append(p);
    const q = el('p', 'small muted');
    q.append(el('span', '', 'All its tokens would be worth'), ' ', raw('b', '', worth(cap)), '.');
    if (x.back > 0n) q.append(' ', raw('b', '', coins(x.back)), ' ', el('span', '', 'would come back to you.'));
    box.append(q);
    if (x.all < F.level(s.leastAt))
      box.append(el('p', 'small muted', 'For now, too little is in for it to open. If it stays so, all your coins come back.'));
    else if (x.tokens > 0n && s.state === 1)
      box.append(el('p', 'small muted', 'The more people come, the smaller this part is. The price is the same for all.'));
  }
  const worthOf = FW.amounts('#fo-in', {
    part: (n) => {
      if (has === null) return null;
      const room = has > gas ? has - gas : 0n;
      return fmtUnits((room * BigInt(n)) / 100n, 18, 6);
    },
    worth: () => {
      const v = wei();
      const m = v ? money(v) : null;
      return m ? `≈ ${usd(m)}` : '';
    },
  });
  $('#fo-in').addEventListener('input', guess);
  $('#fo-r').addEventListener('input', () => {
    chose = true;
    guess();
  });
  $('#fo-ways').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b || b.disabled) return;
    free = b.dataset.v === 'free';
    chose = true;
    guess();
  });
  $('#fo-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (b) {
      $('#fo-in').value = b.dataset.v;
      $('#fo-in').dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  if ($('#fo-max'))
    $('#fo-max').addEventListener('click', () => {
      if (has === null) return;
      $('#fo-in').value = fmtUnits(has > gas ? has - gas : 0n, 18, 6);
      $('#fo-in').dispatchEvent(new Event('input', { bubbles: true }));
    });
  /** a limit to begin with: four times what it makes now, or the one that I chose. In the last minutes, and for the creator, it can only go up */
  function limits() {
    const r = $('#fo-r');
    const m = mineNow();
    const stuck = m && (m.maker || phase() === 'last');
    const min = Math.max(s.leastAt, stuck && m.level !== F.FREE ? m.level : 0);
    r.min = String(min);
    const only = !!stuck && m.level === F.FREE;
    for (const b of $('#fo-ways').children) b.disabled = only && b.dataset.v === 'mine';
    if (only) free = true;
    if (chose) {
      if (Number(r.value) < min) r.value = String(min);
      return;
    }
    if (m) {
      free = m.level === F.FREE;
      if (!free) r.value = String(m.level);
    }
    if (!m || free) {
      const want = Math.max(s.cap, s.least) * 4;
      let k = min;
      while (k < F.LEVELS - 1 && capAt(k) < want) k += 1;
      r.value = String(k);
    }
  }

  // ---------------- what is mine ----------------
  function mineBox(p) {
    const m = s.me;
    const box = $('#fo-mine');
    box.hidden = !m;
    if (!m) return;
    const l = [
      line('You put in', raw('b', '', coins(m.coins)), ' ', raw('span', 'muted', money(m.coins) ? `≈ ${usd(money(m.coins))}` : '')),
    ];
    if (p !== 'on' && p !== 'off')
      l.push(line('Your limit', m.level === F.FREE ? el('b', '', 'none') : raw('b', '', worth(capAt(m.level)))));
    const got = B0(m.tokens);
    const back = B0(m.back);
    if (p === 'off') l.push(line('It comes back', raw('b', '', coins(m.coins))));
    else {
      l.push(
        line(
          p === 'on' ? 'Your tokens' : 'If it opened now',
          got > 0n ? raw('b', '', `${L.big(Number(got) / 1e18, '')} ${R.dataset.sym}`) : el('b', '', 'nothing'),
          ' ',
          raw('span', 'muted', got > 0n ? `(${pc(Number(got) / 1e25)})` : '')
        )
      );
      if (back > 0n) l.push(line(p === 'on' ? 'Coins that come back' : 'Would come back', raw('b', '', coins(back))));
    }
    $('#fo-mine-l').replaceChildren(...l);
    const say = $('#fo-mine-say');
    const acts = [];
    let text = '';
    if (m.done)
      text =
        m.maker && s.keep
          ? `You have taken what is yours. Your tokens are locked until ${day(s.keep.until)}.`
          : 'You have taken what is yours.';
    else if (p === 'in') {
      text = m.maker ? 'You launched it: what you put in stays until the opening. Everybody can see it.' : '';
      if (!m.maker) acts.push(btn('Take coins back', 'btn-neutral btn-sm', () => work('out')));
    } else if (p === 'last') text = 'The last minutes have begun: your coins stay until the opening.';
    else if (p === 'ready') {
      text = enough()
        ? 'You can open its market now: your tokens arrive in the same transaction.'
        : 'Too little came. Take your coins back.';
      acts.push(btn(enough() ? 'Open it and take my tokens' : 'Take my coins back', 'btn-safe', () => work('take')));
    } else if (p === 'on' || p === 'off')
      acts.push(
        btn(p === 'off' ? 'Take my coins back' : back > 0n && got === 0n ? 'Take my coins back' : 'Take what is mine', 'btn-safe', () =>
          work('take')
        )
      );
    put(say, text);
    say.hidden = !text;
    const d = $('#fo-mine-do');
    const key = acts.map((b) => b.textContent).join('|');
    if (d.dataset.k !== key) {
      d.dataset.k = key;
      d.replaceChildren(...acts);
      $('#fo-mine-work').replaceChildren();
    }
  }
  const market = () => `${IN ? '/app' : ''}/market/${R.dataset.net}/${low(T)}`;
  /** a small form that signs: the password is asked when the wallet is locked */
  const sign = (text, run, more = []) => {
    const f = el('form', 'ln-take fo-sign');
    f.noValidate = true;
    const lab = el('label', 'field');
    const pw = el('input');
    pw.type = 'password';
    pw.autocomplete = 'current-password';
    lab.append(el('span', '', 'Password'), pw);
    lab.hidden = FW.unlock.left() > 0;
    if (!lab.hidden) FW.unlock.hint(pw);
    const b = el('button', 'btn btn-safe btn-sm', text);
    b.type = 'submit';
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    f.append(...more, lab, b, err);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (busy) return;
      if (!pw.value && !FW.unlock.left()) {
        lab.hidden = false;
        FW.unlock.hint(pw);
        pw.focus();
        err.textContent = 'Enter your password to sign.';
        return;
      }
      busy = true;
      b.disabled = true;
      b.textContent = 'Signing on this device…';
      try {
        const key = await open(pw.value);
        pw.value = '';
        await run(key, (t) => {
          b.textContent = t;
        });
      } catch (x) {
        err.textContent = wrong(x);
      } finally {
        busy = false;
        b.disabled = false;
        b.textContent = text;
      }
    });
    return f;
  };
  function work(what) {
    const box = $('#fo-mine-work');
    if (box.dataset.k === what && box.children.length) {
      box.replaceChildren();
      box.dataset.k = '';
      return;
    }
    box.dataset.k = what;
    if (what === 'take') {
      box.replaceChildren(
        sign('Sign', async (key, say) => {
          const first = s.state === 1;
          await act(key, 'give', [T, [me.address]], 0n, say);
          await after(first && enough() ? 'It is open. Your tokens are in your wallet.' : 'Done. It is in your wallet.');
        })
      );
      return;
    }
    const i = el('input');
    const f = FW.amountBox(i, {
      label: 'How much to take back',
      unit: net.symbol,
      small: true,
      chips: [[fmtUnits(B0(s.me.coins), 18, 18), 'All of it']],
    });
    box.replaceChildren(
      sign(
        'Take it back',
        async (key, say) => {
          const n = readNum(i.value.trim());
          if (!(n > 0)) throw new Error('Enter an amount.');
          let w;
          try {
            w = parse(i.value.trim().replace(',', '.'));
          } catch {
            w = parse(String(n));
          }
          const most = B0(s.me.coins);
          if (w > most) throw new Error(`You put in ${coins(most)}.`);
          if (most - w < 10n ** 12n) w = most;
          await act(key, 'withdraw', [T, w], 0n, say);
          await after('Done. Your coins are back in your wallet.');
        },
        [f]
      )
    );
    i.focus();
  }

  // ---------------- signing ----------------
  const open = async (pass) => FW.unlock.wallet(pass, me.address, { id: refs.get(low(me.address)) || 'main' });
  async function send(key, tx, limit_) {
    const pr = FW.provider(C);
    const [nonce, f] = await Promise.all([pr.getTransactionCount(me.address, 'pending'), pr.getFeeData()]);
    const x = await key.signTransaction({
      ...tx,
      chainId: C,
      nonce,
      gasLimit: limit_,
      ...(f.maxFeePerGas
        ? { type: 2, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
        : { type: 0, gasPrice: f.gasPrice }),
    });
    const hash = E.Transaction.from(x).hash;
    await FW.broadcast(C, 'eth_sendRawTransaction', [x], hash);
    const r = await pr.waitForTransaction(hash, 1, 180_000).catch(() => null);
    if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
    if (r.status !== 1) throw new Error('The network refused it.');
    return hash;
  }
  async function act(key, fn, args, value, say) {
    const tx = { to: s.contract, data: I.encodeFunctionData(fn, args), value };
    const g = await FW.provider(C).estimateGas({ from: me.address, ...tx });
    say('On its way…');
    await send(key, tx, (g * 14n) / 10n);
  }
  async function after(text) {
    FW.toast(text, true);
    await api('POST', '/api/fair/look', { id: ID }).catch(() => {});
    $('#fo-mine-work').replaceChildren();
    await Promise.all([look(), purse()]);
  }
  if (IN && $('#fo-sign'))
    $('#fo-sign').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy || !s) return;
      oops('');
      const v = wei();
      const m = mineNow();
      const k = limit();
      if (v === null) {
        guess();
        return;
      }
      if (!v && !(m && m.level !== k)) {
        oops(m ? 'Enter an amount, or move your limit.' : 'Enter an amount.');
        $('#fo-in').focus();
        return;
      }
      if (v > 0n && has !== null && v + gas > has) {
        oops(`There are ${coins(has)} in this wallet, and a little is needed for the network fee.`);
        return;
      }
      const pass = $('#password');
      if (!pass.value && !FW.unlock.left()) {
        oops('Enter your password to sign.');
        pass.focus();
        return;
      }
      const b = $('#fo-go');
      const text = b.textContent;
      busy = true;
      b.disabled = true;
      b.textContent = 'Signing on this device…';
      try {
        const key = await open(pass.value);
        pass.value = '';
        await act(key, 'put', [T, k], v, (t) => {
          b.textContent = t;
        });
        $('#fo-in').value = '';
        chose = false;
        await after(v ? 'Done. Your coins are in.' : 'Done. Your limit is changed.');
      } catch (x) {
        oops(wrong(x));
      } finally {
        busy = false;
        b.disabled = false;
        b.textContent = text;
        draw();
      }
    });

  // ---------------- the page ----------------
  function draw() {
    if (!s) return;
    const p = phase();
    put($('#fo-cap-k'), p === 'on' ? 'It opened at' : 'It would open at');
    put($('#fo-cap'), s.cap > 0 ? worth(s.cap) : '—');
    put($('#fo-sum'), coins(s.sum, 4));
    put($('#fo-sum-usd'), money(s.sum) ? `≈ ${usd(money(s.sum))}` : '');
    put($('#fo-count'), String(s.count));
    put($('#fo-least'), worth(s.least));
    const ok = enough();
    const ls = $('#fo-least-say');
    put(
      ls,
      p === 'on' || p === 'off'
        ? ''
        : ok
          ? '✓ enough came'
          : `${pc(Math.min(99, (Number(B0(s.buying)) / Number(F.level(s.leastAt))) * 100))} of it came`
    );
    ls.className = ok ? 'is-up' : '';
    $('#fo-least-box').hidden = p === 'on' || p === 'off';
    const [k, say] = SAY[p]();
    put($('#fo-k'), k);
    put($('#fo-say'), say);
    chart();
    ladder();
    people();
    mineBox(p);
    const box = $('#fo-put');
    const can = p === 'in' || p === 'last' || p === 'soon';
    box.hidden = !can || (IN && !EVM);
    if (can) {
      limits();
      const m = mineNow();
      put($('#fo-put-t'), m ? 'Put more in, or change your limit' : 'Put coins in');
      const g = $('#fo-go');
      if (g && !busy) {
        put(g, m ? 'Sign the change' : 'Put coins in');
        g.disabled = p === 'soon';
      }
      if (p === 'soon') put($('#fo-has'), `You can put coins in from ${moment(s.from)}.`);
      else if (!IN) put($('#fo-has'), 'Try an amount: nothing is sent.');
      guess();
      if ($('#fo-pass')) $('#fo-pass').hidden = FW.unlock.left() > 0;
    }
    const end = $('#fo-end');
    const show = p === 'on' || p === 'off' || (p === 'ready' && !mineNow());
    end.hidden = !show;
    if (show) {
      const key = `${p}|${!!s.me}`;
      if (end.dataset.k !== key) {
        end.dataset.k = key;
        $('#fo-end-t').textContent = p === 'on' ? 'Its market is open' : p === 'ready' ? 'It can open now' : 'It did not open';
        $('#fo-end-say').textContent =
          p === 'on'
            ? 'The price now follows what people buy and sell. Nobody can take its liquidity out.'
            : p === 'ready'
              ? 'It opens with the first person who takes their tokens.'
              : 'Those who put coins in take them back here, with the wallet they used.';
        const acts = [];
        if (p === 'on') {
          const a = el('a', 'btn btn-safe', 'Open its market page');
          a.href = market();
          acts.push(a);
        } else {
          const a = el('a', 'btn btn-neutral', 'See the other tokens');
          a.href = '/launch';
          acts.push(a);
        }
        $('#fo-end-do').replaceChildren(...acts);
      }
    }
    if (IN && !EVM) {
      const x = $('#fo-error');
      x.textContent = 'To take part, choose a wallet with an Ethereum-type address at the top of the page.';
    }
  }
  const post = () => {
    const at = new Date(s.until * 1000).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    });
    const u = new URL('https://x.com/intent/post');
    u.searchParams.set(
      'text',
      s.state === 2
        ? `${R.dataset.sym} opened at one price on Fort Wallet: ${s.count} wallets, the same price for all.`
        : `${R.dataset.sym} opens on Fort Wallet on ${at} UTC, at one price for everybody. Nobody can be first, not even its creator.`
    );
    u.searchParams.set('url', `https://www.fortwallet.app/launch/${R.dataset.net}/${low(T)}`);
    window.open(u.href, '_blank', 'noopener,noreferrer');
  }; // the words of a post are in English
  $('#fo-x').addEventListener('click', () => {
    if (s) post();
  });
  $('#fo-link').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    await navigator.clipboard.writeText(`https://www.fortwallet.app/launch/${R.dataset.net}/${low(T)}`).catch(() => {});
    b.textContent = 'Copied';
    setTimeout(() => {
      b.textContent = 'Copy the link';
    }, 1500);
  });
  /** who made it, its words, its links, what its creator chose */
  function story() {
    const x = about;
    $('#fo-about').hidden = false;
    const w = $('#fo-words');
    w.textContent = x.words;
    w.hidden = !x.words;
    $('#fo-links').replaceChildren(
      ...x.links.map((l) => {
        const a = raw('a', '', l.host);
        a.href = l.url;
        a.target = '_blank';
        a.rel = 'nofollow noopener noreferrer';
        return a;
      })
    );
    const o = x.opts;
    const k = o.fair.keep;
    const first = s && s.list.some((y) => y.maker);
    const back = x.back === null || x.back === undefined ? o.back : x.back;
    $('#fo-seen').replaceChildren(
      ...L.seen({ ...o, back }, { first: first ? 1 : 0, until: k ? k.until : 0, now: now() }).map((y) => {
        const t = L.say(y.key, {
          until: k ? day(k.until) : '',
          aside: L.asideOf(o) / 100,
          days: Math.floor((Math.min(...o.asides.map((a) => a.from), 1e12) - o.fair.until) / 86_400),
          back,
        });
        const li = el('li', `is-${y.level}`);
        const i = el('span', 'ck-icon', { ok: '✓', info: 'i', warn: '!' }[y.level]);
        i.setAttribute('aria-hidden', 'true');
        const d = el('div');
        d.append(el('strong', '', t[0]), el('small', '', t[1]));
        li.append(i, d);
        return li;
      })
    );
    const rows = [
      line('Launched by', x.person ? raw('strong', '', x.person.name) : who(x.creator)),
      line('Announced on', el('span', '', moment(x.made / 1000))),
      line('Its contract', who(x.token)),
    ];
    for (const a of o.asides) {
      const v = [
        raw('b', '', pc(a.part / 100)),
        ...(a.label ? [' ', raw('span', '', a.label)] : []),
        ' ',
        who(a.to),
        ', ',
        el('span', '', a.parts ? `a part at a time, from ${day(a.from)} to ${day(a.until)}` : `locked until ${day(a.until)}`),
      ];
      if (a.lock) {
        const q = el('a', '', 'See the proof');
        q.href = `/lock/${a.lock}`;
        v.push(' ', q);
      }
      rows.push(line('Set aside', ...v));
    }
    $('#fo-facts').replaceChildren(...rows);
    $('#fo-by').replaceChildren(
      el('span', '', 'By'),
      ' ',
      x.person ? raw('strong', '', x.person.name) : who(x.creator),
      ' · ',
      raw('span', '', x.network)
    );
    const N = x.news || [];
    $('#fo-news-box').hidden = !N.length;
    $('#fo-news').replaceChildren(
      ...N.map((n) => {
        const li = el('li');
        li.append(raw('p', '', n.words), raw('small', 'muted', moment(n.at / 1000)));
        return li;
      })
    );
  }
  async function tell() {
    try {
      about = await api('GET', `/api/launch/of/${C}/${T}`);
    } catch {
      return;
    }
    net.explorer = about.explorer;
    R.dataset.sym = about.symbol;
    if (s) {
      story();
      people();
    }
    if (!$('#fo-why').children.length)
      $('#fo-why').append(
        ...Object.entries(about.reasons).map(([k, v]) => {
          const o = el('option', '', v);
          o.value = k;
          return o;
        })
      );
  }
  $('#fo-report').addEventListener('submit', async (e) => {
    e.preventDefault();
    const m = $('#fo-report-e');
    m.textContent = '';
    try {
      await api('POST', '/api/launch/report', { id: ID, reason: $('#fo-why').value, words: $('#fo-what').value });
      $('#fo-report').replaceChildren(el('p', 'form-ok', 'Thank you. Somebody will look at it.'));
    } catch (z) {
      m.textContent = z.message;
    }
  });
  let asking = false;
  async function look() {
    if (asking) return;
    asking = true;
    try {
      const r = await api('GET', `/api/fair/of/${C}/${T}`);
      skew = (r.now - Date.now()) / 1000;
      const first = !s;
      s = r;
      net.symbol = r.symbol || net.symbol;
      $('#fo-error').textContent = r.old ? 'The network does not answer right now: these numbers can be a few minutes old.' : '';
      $('#fo-grid').removeAttribute('aria-busy');
      draw();
      tick();
      if (first) {
        R.dataset.ready = '1';
        FW.amountUnit($('#fo-coin'), net.symbol, C, 'native');
        worthOf();
        if (about) story();
      }
    } catch (e) {
      if (!s) $('#fo-error').textContent = e.message;
    } finally {
      asking = false;
    }
  }
  /** what is in my wallet, and what the network asks for two transactions: this one, and the one that takes the tokens at the end */
  async function purse() {
    if (!me) return;
    const pr = FW.provider(C);
    const [b, f] = await Promise.all([pr.getBalance(me.address), pr.getFeeData()]).catch(() => [null, null]);
    if (b === null) return;
    has = b;
    gas = 1_400_000n * (f.maxFeePerGas || f.gasPrice || 0n);
    if (s && phase() !== 'soon') {
      const p = $('#fo-has');
      p.replaceChildren(el('span', '', 'In this wallet:'), ' ', raw('b', '', coins(has)));
      if (has < 10n ** 15n) {
        const a = el('a', '', 'Bring some here');
        a.href = `/app/trade?to=${C}`;
        p.append(' · ', a);
      }
    }
    guess();
  }

  R.dataset.sym = $('#fo-sym').textContent;
  (async () => {
    const w = IN
      ? api('GET', '/api/wallets')
          .then((r) => {
            for (const x of r.wallets) if (x.address) refs.set(low(x.address), x.id);
            const cur = r.wallets.find((x) => x.id === r.now) || r.wallets[0];
            if (cur && cur.address && E) me = { address: E.getAddress(cur.address) };
          })
          .catch(() => {})
      : null;
    await Promise.all([look(), tell(), w]);
    if (s) draw();
    await purse();
    if (IN && FW.unlock.hint && $('#password')) FW.unlock.hint($('#password'));
  })();
  setInterval(tick, 250);
  let n = 0;
  setInterval(() => {
    if (document.hidden || !s) return;
    n += 1;
    const p = phase();
    if (p === 'in' || p === 'last' || p === 'ready' ? n % 2 === 0 : n % 8 === 0) look();
    if (n % 30 === 0) tell();
  }, 2000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && s) look();
  });
  void same;
})();
