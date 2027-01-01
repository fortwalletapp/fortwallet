'use strict';
// Fort Perps, by hand (/app/perps), and its page for anyone (/perps). The prices and the account come from Hyperliquid, asked by this page; the orders are signed on this device by the wallet in
// use and go straight there: our server never sees them.
//   - An order leaves with its stop, in the same signature. After each opening the account is read again: when a part of the position has no stop, it is placed; when it cannot be, the position is
//     closed at once.
//   - An answer that is lost is never followed by a second order: the account is read, and one is told to look at it.
//   - Taking one's money out, closing a position and moving a stop are always possible, in every country.
// The chart is the one of Fort Trade (chartpro.js), the book is perpbook.js, the money that comes in and goes out is perpmoney.js.
(function () {
  const U = window.FWPerpUI;
  const P = window.FWPerp;
  const FW = window.FW;
  const { R, $, el, raw, btn, word, usd, signed, pct, tone, when, read, info, post, ico, open, shut, work, road, M, API, LANG } = U;
  const { api } = FW;
  const IN = R.dataset.in === '1';
  const LEV = () => (me ? me.lev : Number(R.dataset.lev) || 1);
  /* of this site, or of this person: each market has its own maximum under it */ const low = P.low;
  const wait = (ms) =>
    new Promise((ok) => {
      setTimeout(ok, ms);
    });
  const st = {
    coin: 'BTC',
    tf: '1h',
    bars: [],
    turn: 0,
    whole: false,
    back: false,
    side: 1,
    lev: 1,
    stop: 5,
    take: 0,
    /* a stop and a target that one wrote as a price: the distance follows it */ at: { stop: 0, take: 0 },
    unit: { stop: '%', take: '%' },
    kind: 'now',
    by: 'put',
    quick: false,
    touched: false,
    acct: null,
    state: null,
    spot: null,
    mode: null,
    orders: [],
    kids: new Map(),
    fills: null,
    skew: 0,
    bots: [],
    held: new Map(),
    known: new Map(),
    moves: 0,
  };
  let me = null;
  const top = (m) => {
    $('#px-error').textContent = m || '';
    dispatchEvent(new Event('resize'));
  };
  const asset = (c = st.coin) => M.by.get(c) || null;
  const FRAMES = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];
  const small = () => matchMedia('(max-width:1020px)').matches;
  const store = (k, v) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
    return null;
  };
  try {
    const q = new URLSearchParams(location.search).get('c');
    const [c, tf] = JSON.parse(store('fw-perps') || '[]');
    if (/^[A-Za-z0-9]{1,12}$/.test(q || c || '')) st.coin = q || c;
    if (FRAMES.includes(tf)) st.tf = tf;
  } catch {
    /* the first market */
  }

  // ---- the market ----
  function head() {
    const m = asset();
    if (!m) return;
    if ($('#px-ico').dataset.of !== m.coin) {
      $('#px-name').textContent = m.coin;
      $('#px-most').textContent = `${m.maxLev}×`;
      const old = $('#px-ico');
      const i = ico(m.coin, false);
      i.id = 'px-ico';
      i.dataset.of = m.coin;
      old.replaceWith(i);
    }
    const p = $('#px-px');
    const was = Number(p.dataset.v);
    p.textContent = P.px(m.mid);
    p.dataset.v = m.mid;
    if (was && was !== m.mid) {
      p.classList.remove('up-now', 'down-now');
      void p.offsetWidth;
      p.classList.add(m.mid > was ? 'up-now' : 'down-now');
    }
    const ch = P.change(m);
    const c = $('#px-ch');
    c.textContent = pct(ch, 2);
    c.className = tone(ch);
    $('#px-vol').textContent = P.big(m.volume);
    $('#px-oi').textContent = P.big(m.open);
    $('#px-mark').textContent = P.px(m.mark || m.mid);
    $('#px-oracle').textContent = m.oracle ? P.px(m.oracle) : '—';
    const f = m.funding * 24 * 100;
    const d = $('#px-fund');
    d.textContent = Math.abs(f) < 0.0005 ? 'None' : f > 0 ? `Long pays ${f.toFixed(3)}%` : `Short pays ${Math.abs(f).toFixed(3)}%`;
    d.className = Math.abs(f) >= 0.1 ? 'is-warn' : '';
    document.title = `${P.px(m.mid)} ${m.coin} · Fort Perps`;
  }
  /** the holding cost is paid at each full hour */ const clock = () => {
    const s = 3600 - (Math.floor((Date.now() + st.skew) / 1000) % 3600);
    $('#px-next').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  clock();
  setInterval(clock, 1000);

  // ---- the chart, with its tools ----
  const C = U.chart($('#px-plot'), { handleScroll: { vertTouchDrag: false } });
  $('#px-plot').yOf = (p) => C.bars.priceToCoordinate(p);
  /* where a price is, for the tests */ const rows = () => st.rows;
  st.rows = [];
  const row6 = (k) => [k.t / 1000, k.o, k.h, k.l, k.c, k.v * k.c];
  const zone = new Date().getTimezoneOffset() * -60;
  let pro = null;
  const legend = (b) => {
    const x = b || st.rows[st.rows.length - 1];
    const l = $('#px-legend');
    if (!x) {
      l.textContent = '';
      return;
    }
    const c = (x[4] / x[1] - 1) * 100;
    l.replaceChildren(
      ...[
        ['O', P.px(x[1])],
        ['H', P.px(x[2])],
        ['L', P.px(x[3])],
        ['C', P.px(x[4])],
      ].map(([n, v]) => {
        const s = el('span');
        s.append(el('b', '', n), v);
        return s;
      }),
      el('span', tone(c), pct(c, 2)),
      (() => {
        const s = el('span');
        s.append(el('b', '', 'V'), P.big(x[5]));
        return s;
      })()
    );
  };
  C.chart.subscribeCrosshairMove((e) => {
    if (!e.time) {
      legend(null);
      return;
    }
    const t = Number(e.time) - zone;
    let lo = 0;
    let hi = st.rows.length - 1;
    if (hi < 0) return;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (st.rows[m][0] <= t) lo = m;
      else hi = m - 1;
    }
    legend(st.rows[lo]);
  });
  function paint(l, stay = 0) {
    const ts = C.chart.timeScale();
    const r = stay ? ts.getVisibleLogicalRange() : null;
    st.bars = l;
    st.rows = l.map(row6);
    C.set(l);
    if (r) ts.setVisibleLogicalRange({ from: r.from + stay, to: r.to + stay });
    else ts.scrollToRealTime();
    legend(null);
    if (pro) pro.refresh(true);
    marks();
  }
  /** the chart of this market. When Hyperliquid is busy (it counts the questions of each internet connection) or the internet is away, it asks again by itself */
  async function chart(again = 0) {
    const my = again ? st.turn : (st.turn += 1);
    const w = $('#px-wait');
    if (!again) {
      w.hidden = false;
      w.textContent = 'Reading the market…';
      st.whole = false;
    }
    try {
      const l = await U.candles(st.coin, st.tf, 700);
      if (my !== st.turn) return;
      paint(l);
      w.hidden = l.length > 0;
      if (!l.length) w.textContent = 'This market has no history yet.';
      lines();
    } catch (e) {
      if (my !== st.turn) return;
      w.textContent = e.busy ? 'Hyperliquid is busy. The chart comes back by itself.' : e.message;
      const next = () => {
        if (my !== st.turn) return;
        if (document.hidden) setTimeout(next, 3000);
        else chart(again + 1);
      };
      setTimeout(next, ([3, 5, 8, 13][again] || 20) * 1000);
    }
  }
  /** further into the past, when one drags the chart there */ async function older() {
    if (st.back || st.whole || st.bars.length < 50) return;
    st.back = true;
    const my = st.turn;
    try {
      const l = (await U.candles(st.coin, st.tf, 1000, st.bars[0].t - 1)).filter((k) => k.t < st.bars[0].t);
      if (my !== st.turn) return;
      if (!l.length) st.whole = true;
      else paint(l.concat(st.bars), l.length);
    } catch {
      /* the next time */ await wait(4000);
    } finally {
      st.back = false;
    }
  }
  C.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
    if (r && r.from < 12) older();
  });
  function candle(k) {
    const l = st.bars;
    const last = l[l.length - 1];
    if (!last || k.t < last.t) return;
    if (k.t === last.t) {
      l[l.length - 1] = k;
      st.rows[st.rows.length - 1] = row6(k);
    } else {
      l.push(k);
      st.rows.push(row6(k));
    }
    C.add(k);
    legend(null);
    if (pro) pro.refresh();
  }
  if (window.FWPro)
    pro = window.FWPro.attach({
      LC: C.LC,
      chart: C.chart,
      main: C.bars,
      vol: C.vol,
      box: $('#px-canvas'),
      plot: $('#px-plot'),
      card: $('#tt-chart'),
      bar: $('#fc-acts'),
      rail: $('#fc-rail'),
      bars: rows,
      k: () => 1,
      off: () => zone,
      step: () => U.STEP[st.tf] / 1000,
      say: (p) => P.px(p),
      space: 'perps',
      market: st.coin,
      note: (l) => notes(l),
      pull: (o, p, end) => pulled(o, p, end),
      frame: (i) => {
        if (FRAMES[i]) frameTo(FRAMES[i]);
      },
      repaint: () => {
        C.UP = pro.colors.up;
        C.DOWN = pro.colors.down;
        C.set(st.bars);
        marks();
        lines();
      },
      title: () => {
        const m = asset() || { coin: st.coin, mid: 0 };
        const c = P.change(m);
        return {
          name: [m.coin, 'perp'].join(' '),
          price: P.px(m.mid),
          change: pct(c, 2),
          up: c >= 0,
          sub: ['Hyperliquid', st.tf, `${word('Traded in 24 h')} ${P.big(m.volume || 0)}`].join('   '),
          file: `${m.coin.toLowerCase()}-perp`,
          text: `$${m.coin.replace(/^k(?=[A-Z])/, '')} ${P.px(m.mid)}`,
          url: 'https://www.fortwallet.app/perps',
        };
      },
      keys: [
        ['B', 'Long'],
        ['S', 'Short'],
        ['/', 'All the markets'],
      ],
    });
  const frameTo = (tf) => {
    if (!U.STEP[tf] || tf === st.tf) return;
    const old = st.tf;
    st.tf = tf;
    for (const x of $('#px-frames').children) x.setAttribute('aria-pressed', String(x.dataset.tf === tf));
    C.chart.timeScale().applyOptions({ timeVisible: !['1d', '1w'].includes(tf) });
    remember();
    follow(st.coin, old);
    chart();
  };
  $('#px-frames').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tf]');
    if (b) frameTo(b.dataset.tf);
  });
  for (const x of $('#px-frames').children) x.setAttribute('aria-pressed', String(x.dataset.tf === st.tf));
  C.chart.timeScale().applyOptions({ timeVisible: !['1d', '1w'].includes(st.tf) });
  function pick(coin) {
    if (!M.by.has(coin)) return;
    const old = st.coin;
    if (coin === old) return;
    const feed = book ? book.subs() : [];
    st.coin = coin;
    remember();
    follow(old, st.tf, feed);
    head();
    if (pro) pro.market(coin);
    chart();
    if (IN) {
      for (const i of ['#px-lim', '#px-sc-a', '#px-sc-b']) $(i).value = '';
      loose();
      kind(st.kind);
      ticket();
    }
  }
  const remember = () => {
    store('fw-perps', JSON.stringify([st.coin, st.tf]));
    try {
      const u = new URL(location.href);
      if (u.searchParams.has('c')) {
        u.searchParams.delete('c');
        history.replaceState(null, '', u);
      }
    } catch {
      /* private mode */
    }
  };
  $('#px-tape').addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    pick(a.dataset.coin);
  });
  /** what one did on this market, on the candles where it happened */ function marks() {
    if (!pro) return;
    const l = (st.fills || []).filter((f) => f.coin === st.coin && st.rows.length && f.time / 1000 >= st.rows[0][0]);
    const by = new Map();
    for (const f of l) {
      const buy = f.buy;
      const at = Math.floor(f.time / U.STEP[st.tf]);
      const k = `${at}|${buy}`;
      const m = by.get(k) || {
        at: f.time / 1000,
        tag: buy ? 'B' : 'S',
        color: buy ? pro.colors.up : pro.colors.down,
        above: !buy,
        list: [],
      };
      m.list.push(f);
      by.set(k, m);
    }
    pro.notes({ marks: [...by.values()] });
  }
  function notes(l) {
    const u = el('ul');
    for (const f of l.flatMap((x) => x.list).slice(0, 6)) {
      const li = el('li');
      const w = el('div');
      const a = el('p');
      a.append(raw('strong', '', f.dir), ' ', raw('span', '', `${f.size} ${f.coin}`), ' · ', raw('span', '', P.px(f.px)));
      const b = el('p', 'muted');
      b.append(raw('span', '', when(f.time)), ...(f.pnl ? [' · ', raw('span', tone(f.pnl - f.fee), signed(f.pnl - f.fee))] : []));
      w.append(a, b);
      li.append(w);
      u.append(li);
    }
    return u;
  }

  /** what was just bought or sold. first: the list that comes when the line opens. An order that waited says so when it is met: the others were answered where they were signed */
  function done(l, first) {
    const sure = (f) => `${f.oid}|${f.time}|${f.size}`;
    const had = new Set((st.fills || []).map(sure));
    const fresh = l.filter((f) => !had.has(sure(f)));
    if (!fresh.length) return;
    st.fills = [...fresh, ...(st.fills || [])].sort((a, b) => b.time - a.time);
    marks();
    if (IN && pane === 'fills') table();
    if (first) return;
    const by = new Map();
    for (const f of fresh) {
      const o = st.known.get(f.oid);
      if (!o) continue;
      const x = by.get(f.oid) || { o, size: 0, usd: 0, pnl: 0 };
      x.size += f.size;
      x.usd += f.size * f.px;
      x.pnl += f.pnl - f.fee;
      by.set(f.oid, x);
    }
    for (const x of by.values()) {
      const at = P.px(x.usd / x.size);
      FW.toast(
        x.o.stop
          ? `Your stop on ${x.o.coin} was met at ${at}. Result: ${signed(x.pnl)}.`
          : x.o.take
            ? `Your target on ${x.o.coin} was met at ${at}. Result: ${signed(x.pnl)}.`
            : `Your order on ${x.o.coin} was filled at ${at}.`,
        true
      );
    }
  }

  // ---- the book beside it ----
  const book = window.FWBook
    ? window.FWBook({
        U,
        P,
        onPrice: (p) => {
          if (!IN || !passed()) return;
          if (st.kind === 'now') kind('limit');
          const i = st.kind === 'scale' ? (document.activeElement === $('#px-sc-b') ? '#px-sc-b' : '#px-sc-a') : '#px-lim';
          $(i).value = String(p);
          touch();
          if (small()) sheet(true);
        },
        mine: () => st.orders.filter((o) => o.coin === st.coin && !o.stop && !o.take).map((o) => o.px),
      })
    : null;
  if (book) {
    book.onAgain(() => {
      const f = book.feed();
      tell('unsubscribe', f);
      setTimeout(() => tell('subscribe', f), 400);
    });
    book.tick.addEventListener('change', () =>
      book.regroup(Number(book.tick.value), (a, b) => {
        tell('unsubscribe', a);
        tell('subscribe', b);
      })
    );
  }
  $('#px-see').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    $('#px-two2').dataset.see = b.dataset.v === 'chart' ? 'chart' : 'book';
    for (const x of $('#px-see').children) x.setAttribute('aria-pressed', String(x === b));
    if (book && b.dataset.v !== 'chart') book.see(b.dataset.v);
  });

  // ---- all the markets ----
  const KIND = {
    major: 'BTC|ETH|SOL|XRP|BNB|HYPE|DOGE|ADA|LTC|BCH|LINK|AVAX|TRX|TON|DOT|ZEC|XMR|PAXG'.split('|'),
    meme: 'DOGE|kPEPE|kSHIB|kBONK|kFLOKI|WIF|POPCAT|MEW|BRETT|MOODENG|GOAT|PNUT|FARTCOIN|TRUMP|MELANIA|SPX|TURBO|BOME|PENGU|CHILLGUY|NEIRO|kNEIRO|HMSTR|VINE|JELLY|PUMP|USELESS|MEME|kLUNC|kDOGS|PEOPLE|BANANA|BABY|ACT|NOT|MYRO|MAVIA|CATI|TST'.split(
      '|'
    ),
    ai: 'TAO|FET|RENDER|RNDR|VIRTUAL|AIXBT|AI16Z|GRASS|IO|WLD|KAITO|ZEREBRO|GRIFFAIN|ARC|VVV|PROMPT|NEAR|AI|NIL|AGT|ARKM|ALT|IP|PROVE|SAHARA'.split(
      '|'
    ),
    defi: 'UNI|AAVE|CRV|LDO|COMP|MKR|SKY|PENDLE|DYDX|GMX|SNX|SUSHI|JUP|ENA|ETHFI|MORPHO|CAKE|RUNE|EIGEN|USUAL|ONDO|RESOLV|ASTER|LIT|AERO|SYRUP|FLUID|BIO'.split(
      '|'
    ),
    new: 'SUI|APT|SEI|ARB|OP|TIA|INJ|ATOM|NEAR|STX|MNT|POL|MATIC|BLAST|ZK|ZKSYNC|STRK|SCR|LINEA|BERA|MOVE|S|HBAR|ALGO|KAS|XLM|ICP|FIL|ETC|IOTA|NEO|MON|0G|HEMI|INIT|CELO|MINA|MANTA|SAGA|DYM|IMX|SUPER|XPL|AVNT|STBL'.split(
      '|'
    ),
  };
  let sort = 'vol';
  let up = false;
  let cat = 'all';
  const stars = new Set(
    (() => {
      try {
        return JSON.parse(store('fw-perps-stars') || '[]');
      } catch {
        return [];
      }
    })()
  );
  const BY = {
    name: (m) => m.coin.toLowerCase(),
    px: (m) => m.mid,
    ch: (m) => P.change(m) ?? -1e9,
    vol: (m) => m.volume,
    oi: (m) => m.open,
    fund: (m) => m.funding,
  };
  function listed() {
    const q = $('#px-q').value.trim().toUpperCase();
    const l = M.list.filter(
      (m) =>
        (!q || m.coin.toUpperCase().includes(q)) &&
        (q || cat === 'all' || (cat === 'star' ? stars.has(m.coin) : KIND[cat].includes(m.coin)))
    );
    const f = BY[sort];
    const s = up ? 1 : -1;
    return l.sort((a, b) => {
      const x = f(a);
      const y = f(b);
      return x < y ? -s : x > y ? s : 0;
    });
  }
  function rowsOf() {
    const l = listed();
    const box = $('#px-rows');
    box.replaceChildren(
      ...l.map((m) => {
        const w = el('div', 'px-mrow');
        const star = raw('button', 'px-star', '★');
        star.type = 'button';
        star.setAttribute('aria-pressed', String(stars.has(m.coin)));
        star.setAttribute('aria-label', 'Add to my markets');
        star.addEventListener('click', () => {
          if (stars.has(m.coin)) stars.delete(m.coin);
          else stars.add(m.coin);
          star.setAttribute('aria-pressed', String(stars.has(m.coin)));
          store('fw-perps-stars', JSON.stringify([...stars]));
        });
        const b = btn('', '', () => {
          shut($('#px-list'));
          pick(m.coin);
        });
        b.dataset.coin = m.coin;
        b.setAttribute('aria-current', String(m.coin === st.coin));
        const n = el('span');
        n.append(raw('strong', '', m.coin), raw('small', '', `${m.maxLev}×`));
        const ch = P.change(m);
        const f = m.funding * 24 * 100;
        b.append(
          ico(m.coin),
          n,
          raw('span', 'n', P.px(m.mid)),
          raw('span', `n ${tone(ch)}`, pct(ch, 2)),
          raw('span', 'n', P.big(m.volume)),
          raw('span', 'n', P.big(m.open)),
          raw('span', `n ${f > 0 ? 'is-long' : f < 0 ? 'is-short' : ''}`, `${f > 0 ? '+' : ''}${f.toFixed(3)}%`)
        );
        w.append(star, b);
        return w;
      })
    );
    if (!l.length)
      box.append(
        el('p', 'muted', cat === 'star' && !$('#px-q').value ? 'Press a star to keep a market here.' : 'No market has this name.')
      );
    for (const b of $('#px-sort').querySelectorAll('[data-sort]')) {
      b.setAttribute('aria-pressed', String(b.dataset.sort === sort));
      b.dataset.way = b.dataset.sort === sort ? (up ? 'up' : 'down') : '';
    }
  }
  const markets = () => {
    $('#px-q').value = '';
    rowsOf();
    open('px-list');
    if (matchMedia('(hover:hover)').matches) $('#px-q').focus();
  };
  $('#px-coin').addEventListener('click', markets);
  $('#px-q').addEventListener('input', rowsOf);
  $('#px-q').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const b = $('#px-rows [data-coin]');
    if (b) b.click();
  });
  $('#px-sort').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    if (sort === b.dataset.sort) up = !up;
    else {
      sort = b.dataset.sort;
      up = sort === 'name';
    }
    rowsOf();
  });
  $('#px-cats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    cat = b.dataset.cat;
    for (const x of $('#px-cats').children) x.setAttribute('aria-pressed', String(x === b));
    $('#px-q').value = '';
    rowsOf();
  });

  // ---- the open line: the price, the candle, the book, and one's own account ----
  let ws = null;
  let fails = 0;
  let beat = null;
  let heard = 0;
  let gone = 0;
  const live = () => !!ws && ws.readyState === 1 && Date.now() - heard < 40_000;
  const tell = (method, subscription) => {
    if (subscription && ws && ws.readyState === 1) ws.send(JSON.stringify({ method, subscription }));
  };
  const market = (c, tf) => [
    { type: 'activeAssetCtx', coin: c },
    { type: 'candle', coin: c, interval: tf },
  ];
  const own = () =>
    me && me.address
      ? [
          { type: 'clearinghouseState', user: me.address, dex: '' },
          { type: 'openOrders', user: me.address, dex: '' },
          { type: 'userFills', user: me.address, aggregateByTime: true },
        ]
      : [];
  function follow(oldCoin, oldTf, feed = null) {
    for (const s of market(oldCoin, oldTf)) tell('unsubscribe', s);
    for (const s of market(st.coin, st.tf)) tell('subscribe', s);
    if (feed && book) {
      for (const s of feed) tell('unsubscribe', s);
      book.market(asset());
      for (const s of book.subs()) tell('subscribe', s);
    }
  }
  function line() {
    if (ws || document.hidden) return;
    let s;
    try {
      s = new WebSocket(`${API.replace(/^http/, 'ws')}/ws`);
    } catch {
      return;
    }
    ws = s;
    const end = () => {
      if (ws !== s) return;
      ws = null;
      clearInterval(beat);
      $('#px-live').hidden = true;
      fails += 1;
      setTimeout(line, Math.min(30_000, 1000 * 2 ** Math.min(fails, 5)));
    };
    s.addEventListener('close', end);
    s.addEventListener('error', () => s.close());
    s.addEventListener('open', () => {
      fails = 0;
      heard = Date.now();
      if (book && asset()) book.market(asset());
      for (const x of [...market(st.coin, st.tf), ...(book ? book.subs() : []), ...own()]) tell('subscribe', x);
      clearInterval(beat);
      beat = setInterval(() => {
        if (Date.now() - heard > 60_000) {
          s.close();
          return;
        }
        if (s.readyState === 1) s.send('{"method":"ping"}');
      }, 25_000);
    });
    s.addEventListener('message', (e) => {
      let j;
      try {
        j = JSON.parse(e.data);
      } catch {
        return;
      }
      heard = Date.now();
      $('#px-live').hidden = false;
      const d = j.data;
      if (j.channel === 'activeAssetCtx' && d) {
        const m = M.by.get(d.coin);
        const x = d.ctx;
        if (!m || !x) return;
        Object.assign(m, {
          mid: P.num(x.midPx) || P.num(x.markPx) || m.mid,
          mark: P.num(x.markPx),
          oracle: P.num(x.oraclePx),
          prev: P.num(x.prevDayPx),
          volume: P.num(x.dayNtlVlm),
          funding: P.num(x.funding),
          open: P.num(x.openInterest) * P.num(x.markPx),
        });
        if (d.coin === st.coin) {
          head();
          if (IN) {
            ticket(false);
            mine();
          }
        }
      } else if (j.channel === 'candle' && d && d.s === st.coin && d.i === st.tf) candle(P.candle(d));
      else if (book && ['l2', 'l2Book', 'bbo', 'trades'].includes(j.channel)) book.hear(j.channel, d);
      else if (j.channel === 'clearinghouseState' && d && me && low(d.user) === me.address) {
        st.state = d.clearinghouseState;
        settle();
      } else if (j.channel === 'openOrders' && d && me && low(d.user) === me.address) {
        setOrders(d.orders);
        mine();
        lines();
        if (book) book.draw();
      } else if (j.channel === 'userFills' && d && me && low(d.user) === me.address && Array.isArray(d.fills))
        done(d.fills.map(P.fill), !!d.isSnapshot);
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      gone = setTimeout(() => {
        const s = ws;
        ws = null;
        clearInterval(beat);
        if (s) s.close();
      }, 60_000);
      return;
    }
    clearTimeout(gone);
    if (!ws) {
      line();
      chart();
      if (me && me.address) refresh().catch(() => {});
    }
  });
  setInterval(() => {
    if (document.hidden || live()) return;
    if (st.bars.length)
      U.candles(st.coin, st.tf, 2).then(
        (l) => l.forEach(candle),
        () => {}
      );
    if (me && me.address) refresh().catch(() => {});
  }, 12_000);
  U.onMarkets(() => {
    if (!M.by.has(st.coin)) st.coin = M.list[0].coin;
    head();
    if (IN && me) {
      ticket(false);
      mine();
    }
  });

  // ---- the parts of the desk ----
  const pullBar = $('#tt-pull');
  if (pullBar) {
    const LOW = 'fw-perps-low';
    const lowBox = $('#px-low');
    const size = (h) => {
      const n = Math.round(Math.max(110, Math.min(innerHeight * 0.62, h)));
      R.style.setProperty('--low', `${n}px`);
      return n;
    };
    const was = Number(store(LOW));
    if (was > 0) size(was);
    const now = () => lowBox.getBoundingClientRect().height;
    pullBar.addEventListener('pointerdown', (e) => {
      const y0 = e.clientY;
      const h0 = now();
      pullBar.setPointerCapture(e.pointerId);
      pullBar.classList.add('is-on');
      const move = (x) => size(h0 + y0 - x.clientY);
      const end = () => {
        pullBar.classList.remove('is-on');
        pullBar.removeEventListener('pointermove', move);
        store(LOW, String(Math.round(now())));
      };
      pullBar.addEventListener('pointermove', move);
      pullBar.addEventListener('pointerup', end, { once: true });
      pullBar.addEventListener('pointercancel', end, { once: true });
    });
    pullBar.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        store(LOW, String(size(now() + (e.key === 'ArrowUp' ? 24 : -24))));
      }
    });
    pullBar.addEventListener('dblclick', () => store(LOW, String(size(260))));
  }
  const above = () =>
    R.style.setProperty(
      '--over',
      `${Math.round($('#tt-grid').getBoundingClientRect().top + scrollY) + (matchMedia('(min-width:1021px)').matches ? $('.px-foot').offsetHeight : 0)}px`
    );
  above();
  new ResizeObserver(above).observe($('.tt-head'));
  const tabbar = document.querySelector('.tabbar');
  const under = () => {
    if (tabbar) R.style.setProperty('--bar', `${tabbar.offsetHeight}px`);
  };
  under();
  addEventListener('resize', () => {
    under();
    above();
  });
  $('#px-keys').addEventListener('click', () => {
    $('#px-keylist').replaceChildren(
      ...[
        ['/', 'All the markets'],
        ['B', 'Long'],
        ['S', 'Short'],
        ['1 … 7', 'Length of a candle'],
        ['I', 'Indicators'],
        ['L', 'Logarithmic scale'],
        ['F', 'Whole screen'],
        ['Alt T', 'Trend line'],
        ['Alt H', 'Horizontal line'],
        ['Alt F', 'Fibonacci'],
        ['Alt R', 'Back to now'],
        ['Ctrl Z', 'Undo'],
        ['Esc', 'Stop drawing'],
      ].map(([k, v]) => {
        const d = el('div');
        d.append(raw('dt', '', k), el('dd', '', v));
        return d;
      })
    );
    open('px-help');
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.ctrlKey || e.metaKey || e.altKey || (t && (t.closest('input,textarea,select,[contenteditable]') || t.closest('dialog')))) return;
    const k = e.key.toLowerCase();
    if (k === '/') {
      e.preventDefault();
      markets();
    } else if (IN && passed() && (k === 'b' || k === 's')) {
      e.preventDefault();
      way(k === 'b' ? 1 : -1);
      if (small()) sheet(true);
      $('#px-put').focus();
    }
  });

  if (!IN) {
    U.start((e) => top(e.message)).then(() => {
      head();
      chart();
      line();
      R.dataset.ready = '1';
    });
    return;
  }

  // ================================================================ a member
  const F = $('#px-form');
  const covers = (o, p) => o.stop && o.only && o.coin === p.coin && o.buy === p.side < 0;
  /** how much of a position its stops cover */ const covered = (p) =>
    st.orders.filter((o) => covers(o, p)).reduce((s, o) => s + (o.whole ? p.size : o.size), 0);
  const stopOf = (p) => st.orders.filter((o) => covers(o, p)).sort((a, b) => p.side * (b.trigger - a.trigger))[0] || null;
  const takeOf = (p) => st.orders.find((o) => o.take && o.only && o.coin === p.coin && o.buy === p.side < 0) || null;
  const waiting = () => st.orders.filter((o) => !o.stop && !o.take);
  /** the orders. The stop and the target of one that waits are written in it ("children"): they are kept when a shorter answer comes */ function setOrders(
    l
  ) {
    for (const o of l) if (Array.isArray(o.children) && o.children.length) st.kids.set(P.num(o.oid), o.children.map(P.order));
    st.orders = l.map(P.order);
    for (const o of st.orders) st.known.set(o.oid, o);
    for (const o of st.orders)
      if (!st.kids.has(o.oid) && KEPT[o.oid])
        st.kids.set(o.oid, [{ stop: true, trigger: KEPT[o.oid][0] }, ...(KEPT[o.oid][1] ? [{ take: true, trigger: KEPT[o.oid][1] }] : [])]);
  }
  const KEPT = (() => {
    try {
      return JSON.parse(store('fw-perps-kids') || '{}');
    } catch {
      return {};
    }
  })();
  const keepKids = (d, stop, take) => {
    if (!(d.oid > 0) || d.size > 0) return;
    KEPT[d.oid] = [stop, take || 0];
    for (const k of Object.keys(KEPT).slice(0, -60)) delete KEPT[k];
    store('fw-perps-kids', JSON.stringify(KEPT));
  };
  const sheet = (on) => {
    const p = $('#tk-side');
    if (!small()) return;
    p.classList.toggle('is-open', on);
    $('#tk-veil').hidden = !on;
    document.documentElement.classList.toggle('tk-locked', on);
  };
  const way = (s) => {
    if (s !== st.side) {
      $('#px-sc-a').value = $('#px-sc-b').value = '';
      loose();
      st.side = s;
      kind(st.kind);
    }
    touch();
  };
  $('#dock-long').addEventListener('click', () => {
    way(1);
    sheet(true);
  });
  $('#dock-short').addEventListener('click', () => {
    way(-1);
    sheet(true);
  });
  $('#tk-shut').addEventListener('click', () => sheet(false));
  $('#tk-veil').addEventListener('click', () => sheet(false));
  function settle() {
    if (!st.state) return;
    st.acct = P.account(st.state, st.spot, st.mode || '');
    account();
    mine();
    lines();
    ticket(false);
  }
  /** reads the account again. all: its orders too, and what waits beside */
  async function refresh(all = true) {
    const user = me.address;
    if (st.mode === null) st.mode = String((await info({ type: 'userAbstraction', user })) || '');
    const [s, o, b] = await Promise.all([
      info({ type: 'clearinghouseState', user }),
      all ? info({ type: 'frontendOpenOrders', user }) : null,
      all ? info({ type: 'spotClearinghouseState', user }) : null,
    ]);
    st.state = s;
    if (o) setOrders(o);
    if (b) st.spot = b;
    settle();
  }
  function account() {
    const a = st.acct;
    $('#px-eq').textContent = usd(a.equity);
    const f = $('#px-freew');
    f.textContent = a.equity > 0 ? `${usd(a.free)} free` : '';
    $('#px-out').disabled = a.free < 1;
    const b = $('#px-beside');
    const no = !(a.beside >= 1);
    if (b.hidden !== no) {
      b.hidden = no;
      above();
    }
    if (!no) $('#px-beside-w').textContent = `${usd(a.beside)} wait on the spot side of your account.`;
    $('#px-first').hidden = !passed() || a.equity >= 1 || a.positions.length > 0;
  }
  const passed = () => !!(me && me.ok.hand && me.said.hand);

  // ---- what one has: positions, orders that wait ----
  let drawn = '';
  function mine() {
    if (!st.acct) return;
    const L = st.acct.positions;
    const W = waiting();
    $('#px-mine').hidden = !L.length;
    $('#px-none').hidden = L.length > 0;
    $('#px-noord').hidden = W.length > 0;
    $('#px-n-pos').textContent = L.length || '';
    $('#px-n-ord').textContent = W.length || '';
    $('#px-closeall').hidden = !(pane === 'pos' && L.filter((p) => !st.held.has(p.coin)).length > 1);
    $('#px-cancelall').hidden = !(pane === 'ord' && W.length > 1);
    const sig = JSON.stringify([
      L.map((p) => [p.coin, p.side, p.size, p.entry, p.lev, Math.round(p.margin)]),
      st.orders.map((o) => [o.oid, o.size, o.trigger, o.px]),
      [...st.held.keys()],
    ]);
    const box = $('#px-pos');
    if (sig !== drawn) {
      drawn = sig;
      box.replaceChildren(...L.map(card));
      $('#px-orders').replaceChildren(...W.sort((a, b) => b.at - a.at).map(waits));
    }
    for (const p of L) {
      const c = box.querySelector(`[data-pos="${CSS.escape(p.coin)}"]`);
      const m = asset(p.coin);
      if (!c || !m) continue;
      const pnl = p.size * p.side * ((m.mark || m.mid) - p.entry);
      const e = c.querySelector('.px-pnl');
      e.className = `px-pnl ${tone(pnl)}`;
      e.firstChild.textContent = signed(pnl);
      e.lastChild.textContent = pct((pnl / Math.max(0.01, (p.size * p.entry) / p.lev)) * 100);
      const s = stopOf(p);
      const t = takeOf(p);
      const r = road({ side: p.side, entry: p.entry, stop: s ? s.trigger : 0, take: t ? t.trigger : 0, now: m.mid, liq: p.liq });
      c.querySelector('.px-way').replaceWith(r);
      c.querySelector('[data-now]').textContent = P.px(m.mid);
      c.querySelector('[data-worth]').textContent = usd(p.size * m.mid);
    }
    for (const o of W) {
      const c = $(`#px-orders [data-oid="${o.oid}"] [data-far]`);
      const m = asset(o.coin);
      if (c && m) c.textContent = pct((o.px / m.mid - 1) * 100, 2);
    }
  }
  function card(p) {
    const c = el('article', 'px-pos');
    c.dataset.pos = p.coin;
    const h = el('header', 'px-pos-t');
    const tag = el('span', `stamp ${p.side > 0 ? 'stamp-safe' : 'stamp-danger'}`);
    tag.append(el('span', '', p.side > 0 ? 'Long' : 'Short'), ' ', raw('span', '', `${p.lev}×`));
    const g = raw('span', 'px-pnl');
    g.append(document.createTextNode(''), el('small'));
    const n = el('button', 'px-pos-n');
    n.type = 'button';
    n.title = 'See its chart';
    n.append(ico(p.coin), raw('strong', '', p.coin));
    n.addEventListener('click', () => {
      pick(p.coin);
      if (small()) $('.tt-head').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    h.append(n, tag, g);
    c.append(h);
    const bot = st.held.get(p.coin);
    const cov = covered(p);
    if (cov < p.size * 0.999 && !bot) {
      const w = el('div', 'px-bare');
      w.append(
        el('strong', '', cov > 0 ? 'A part of this position has no stop.' : 'This position has no stop.'),
        el('span', '', 'If the price goes against you, nothing closes it before Hyperliquid does it by force.')
      );
      c.append(w);
    }
    c.append(el('div', 'px-way'));
    const dl = el('dl');
    const add = (k, v, at, more) => {
      const d = el('div');
      const dd = el('dd');
      const s = raw('span', '', v);
      if (at) s.dataset[at] = '';
      dd.append(s, ...(more ? [' ', more] : []));
      d.append(el('dt', '', k), dd);
      dl.append(d);
    };
    const plus = !bot && !p.cross ? btn('±', 'px-plus', () => margin(p)) : null;
    if (plus) {
      plus.translate = false;
      plus.title = word('Add money to this position, or take some back');
      plus.setAttribute('aria-label', plus.title);
    }
    add('Price now', '', 'now');
    add('Worth', '', 'worth');
    add('Size', `${p.size} ${p.coin}`);
    add('You put in', usd(p.margin > 0 ? p.margin : (p.size * p.entry) / p.lev), null, plus);
    add('Closed by force at', force(p.liq));
    if (Math.abs(p.funding) >= 0.005) add('Holding cost so far', signed(-p.funding));
    c.append(dl);
    const b = el('div', 'px-pos-b');
    if (bot) {
      const a = el('a', 'btn btn-neutral btn-sm');
      a.href = `/app/perps/bots?bot=${bot.id}`;
      a.append(el('span', '', 'Held by your bot'), ' ', raw('span', '', bot.name));
      b.append(a);
    } else
      b.append(
        btn('Close', 'btn btn-danger btn-sm', () => close(p)),
        btn(cov > 0 ? 'Move the stop' : 'Place a stop', cov > 0 ? 'btn btn-neutral btn-sm' : 'btn btn-safe btn-sm', () => moveStop(p)),
        btn(takeOf(p) ? 'Move the target' : 'Place a target', 'btn btn-ghost btn-sm', () => moveTake(p))
      );
    c.append(b);
    return c;
  }
  function waits(o) {
    const d = el('div', 'px-ord');
    d.dataset.oid = o.oid;
    const kids = st.kids.get(o.oid) || [];
    const s = kids.find((k) => k.stop);
    const t = kids.find((k) => k.take);
    const a = el('span', 'px-ord-n');
    a.append(
      ico(o.coin),
      raw('strong', '', o.coin),
      ' ',
      el('span', o.buy ? 'is-up' : 'is-down', o.only ? (o.buy ? 'Closes a short' : 'Closes a long') : o.buy ? 'Long' : 'Short')
    );
    const cell = (k, v, at) => {
      const c = el('span', 'px-ord-c');
      const w = raw('b', '', v);
      if (at) w.dataset[at] = '';
      c.append(el('small', '', k), w);
      return c;
    };
    d.append(
      a,
      cell('Waits for', P.px(o.px)),
      cell('Distance', '', 'far'),
      cell('Worth', usd(o.size * o.px, 0)),
      cell('Size', `${o.size} ${o.coin}`),
      cell('Its stop', s ? P.px(s.trigger) : '—'),
      cell('Its target', t ? P.px(t.trigger) : '—'),
      btn('Cancel', 'btn btn-neutral btn-sm', () => cancel(o))
    );
    return d;
  }

  // ---- the lines on the chart: the position of this market, the orders that wait, and the one that one prepares. Those with dots can be pulled ----
  function lines() {
    if (!IN || (pro && pro.pulling())) return;
    /* a visitor has no order: what follows is only ready for a member */ const L = [];
    const p = st.acct && st.acct.positions.find((x) => x.coin === st.coin);
    const bot = p && st.held.has(p.coin);
    const [UP, DOWN] = pro ? [pro.colors.up, pro.colors.down] : [C.UP, C.DOWN];
    const m = asset();
    const gain = (q, x) => signed(q.size * q.side * (x - q.entry));
    if (p && m) {
      const s = stopOf(p);
      const t = takeOf(p);
      L.push({
        key: 'entry',
        price: p.entry,
        color: '#E8EAED',
        text: p.side > 0 ? 'Long' : 'Short',
        sub: `${p.size} ${p.coin}`,
        solid: true,
      });
      if (s) L.push({ key: 'stop', price: s.trigger, color: DOWN, text: 'Stop', sub: gain(p, s.trigger), solid: true, drag: !bot, p });
      if (t) L.push({ key: 'take', price: t.trigger, color: UP, text: 'Target', sub: gain(p, t.trigger), solid: true, drag: !bot, p });
      if (p.liq) L.push({ key: 'liq', price: p.liq, color: '#B0565E', text: 'Closed by force' });
    }
    for (const o of waiting().filter((x) => x.coin === st.coin))
      L.push({
        key: 'wait',
        price: o.px,
        color: o.buy ? UP : DOWN,
        text: o.only ? 'Closes here' : o.buy ? 'Long' : 'Short',
        sub: usd(o.size * o.px, 0),
        drag: true,
        o,
      });
    const q = st.touched && passed() ? prep(true) : null;
    if (q && !(p && p.side !== st.side)) {
      const z = q.p;
      if (st.kind === 'limit') L.push({ key: 'd-px', price: z.px, color: '#B8C7D9', text: 'Your price', drag: true });
      if (st.kind === 'scale') {
        for (const x of z.list) L.push({ key: 'd-step', price: x.px, color: '#8F98A4' });
      }
      if (!p || st.kind !== 'now') {
        L.push({
          key: 'd-stop',
          price: z.stopPx,
          color: DOWN,
          text: 'Stop',
          sub: q.o.put > 0 ? `−${usd(z.loss)}` : '',
          drag: st.kind !== 'scale',
        });
        if (z.takePx)
          L.push({
            key: 'd-take',
            price: z.takePx,
            color: UP,
            text: 'Target',
            sub: z.gain && q.o.put > 0 ? `+${usd(Math.max(0, z.gain))}` : '',
            drag: st.kind !== 'scale',
          });
      }
    }
    C.keep(L.filter((x) => x.key !== 'liq').map((x) => x.price));
    if (pro) pro.orders(L);
    else
      for (const k of ['entry', 'stop', 'take', 'liq']) {
        const x = L.find((y) => y.key === k);
        C.line(k, x ? x.price : null, x ? x.color : '', x ? x.text : '', x && x.solid ? 0 : 2);
      }
  }
  /** a line was pulled to another price. While it moves the form follows; when it is let go, the window asks for the signature */
  function pulled(o, px, end) {
    const m = asset();
    if (!m) return;
    const base = st.kind === 'limit' && read($('#px-lim')) > 0 ? read($('#px-lim')) : m.mid;
    const nice = (x) => Number(P.priceWire(x, m.szDec));
    if (o.key === 'd-px') {
      $('#px-lim').value = String(nice(px));
      if (end) touch();
      else {
        st.touched = true;
        ticket(false);
      }
      return;
    }
    if (o.key === 'd-stop' || o.key === 'd-take') {
      const d = (px / base - 1) * 100 * st.side * (o.key === 'd-stop' ? -1 : 1);
      if (d > 0) {
        const k = o.key === 'd-stop' ? 'stop' : 'take';
        st.at[k] = nice(px);
        st.unit[k] = '$';
        o.sub = `${d.toFixed(2)}%`;
        ticket(false);
      }
      if (end) touch();
      return;
    }
    if (!end) {
      o.sub = o.p ? signed(o.p.size * o.p.side * (px - o.p.entry)) : pct((px / m.mid - 1) * 100, 2);
      return;
    }
    if (o.key === 'stop') moveStop(o.p, nice(px));
    else if (o.key === 'take') moveTake(o.p, nice(px));
    else if (o.key === 'wait') moveOrder(o.o, nice(px));
  }

  // ---- the order ----
  /** without leverage, a purchase has nothing to be closed by force for */ const force = (x) =>
    x > 0 ? P.px(x) : word('Nothing is borrowed');
  const part = () => (me.fee ? me.fee.f / 1e5 : 0);
  /** what one puts in, whatever one wrote: what one puts in, the size of the position, or what one accepts to lose at the stop */ const putOf =
    () => {
      const x = read($('#px-put'));
      if (st.by === 'put' || !(x > 0)) return x;
      if (st.by === 'size') return x / st.lev;
      const cost = P.FEE + part();
      return x / (st.stop / 100 + 2 * cost + 0.001) / st.lev;
    };
  /** the price that the distances are counted from, and the distance of a stop or of a target that was written as a price (under zero: on the wrong side) */
  const baseOf = (m = asset()) => (st.kind === 'limit' && read($('#px-lim')) > 0 ? read($('#px-lim')) : m ? m.mid : 0);
  const farOf = (k, px, base = baseOf(), side = st.side) => (px / base - 1) * 100 * side * (k === 'stop' ? -1 : 1);
  const pin = () => {
    for (const k of ['stop', 'take']) if (st.at[k] > 0 && baseOf() > 0) st[k] = Math.max(0, farOf(k, st.at[k]));
  };
  const order = () => {
    pin();
    const lim = st.kind === 'limit' ? read($('#px-lim')) : NaN;
    return {
      asset: asset(),
      side: st.side,
      put: putOf(),
      lev: st.lev,
      mid: asset() ? asset().mid : 0,
      stop: st.stop / 100,
      take: st.take > 0 ? st.take / 100 : null,
      at: { ...st.at },
      limit: st.kind === 'limit' ? (lim > 0 ? lim : null) : null,
      fee: part(),
      post: st.kind === 'limit' && $('#px-post').checked,
      ...(st.kind === 'scale' ? { from: read($('#px-sc-a')), to: read($('#px-sc-b')), n: Number($('#px-sc-n').value) } : {}),
    };
  };
  /** the order as it is written. quiet: null when it is not whole */ function prep(quiet = false) {
    const o = order();
    if (st.kind === 'limit' && !o.limit) {
      if (quiet) return null;
      throw Object.assign(new Error('Write the price that you wait for.'), { field: 'limit' });
    }
    if (o.asset && !quiet)
      for (const k of ['stop', 'take'])
        if (o.at[k] > 0 && farOf(k, o.at[k]) <= 0)
          throw Object.assign(
            new Error(
              k === 'stop'
                ? o.side > 0
                  ? 'For a long, the stop is under the price of now.'
                  : 'For a short, the stop is above the price of now.'
                : o.side > 0
                  ? 'For a long, the target is above the price of now.'
                  : 'For a short, the target is under the price of now.'
            ),
            { field: k }
          );
    try {
      const x = quiet && !(o.put > 0) ? { ...o, put: 100 } : o;
      return { o, p: st.kind === 'scale' ? P.ladder(x, LEV()) : P.plan(x, LEV()) };
    } catch (e) {
      if (quiet) return null;
      throw e;
    }
  }
  /** the leverage: from 1 to the maximum of this market. The more there is, the closer the stop must be: its choices follow */ let sp = {
    most: 78,
    picks: [3, 5, 8],
  };
  let drawnLev = '';
  function chips(k, list, now) {
    const f = $(`#px-${k}`);
    const own_ = $(`#px-${k}-own`);
    const old = [...f.querySelectorAll('[data-v]')];
    if (old.map((b) => b.dataset.v).join() !== list.join()) {
      const box = f.querySelector('.px-chips');
      for (const b of old) b.remove();
      box.prepend(
        ...list.map((v) => {
          const b = v ? raw('button', '', `${v}%`) : el('button', '', 'None');
          b.type = 'button';
          b.dataset.v = v;
          return b;
        })
      );
    }
    const px_ = st.unit[k] === '$';
    const u = $(`#px-${k}-u`);
    u.firstElementChild.textContent = st.unit[k];
    u.disabled = st.kind === 'scale';
    own_.parentElement.classList.toggle('is-px', px_);
    const in_ = !st.at[k] && list.includes(now);
    if (px_) {
      if (document.activeElement !== own_) own_.value = st.at[k] > 0 ? String(st.at[k]) : '';
    } else if (in_) {
      if (document.activeElement !== own_) own_.value = '';
    } else if (now > 0 && !(read(own_) === now)) own_.value = String(Math.round(now * 100) / 100);
    for (const b of f.querySelectorAll('[data-v]')) b.setAttribute('aria-pressed', String(in_ && Number(b.dataset.v) === now));
    own_.parentElement.classList.toggle('is-on', !in_);
  }
  let picks = [
    [3, 5, 8],
    [0, 5, 10, 20],
  ];
  function lever(a) {
    const max = Math.max(1, Math.min(LEV(), a.maxLev));
    if (st.lev > max) st.lev = max;
    const r = $('#px-lev-r');
    if (Number(r.max) !== max) r.max = String(max);
    if (Number(r.value) !== st.lev) r.value = String(st.lev);
    r.disabled = max < 2;
    r.style.setProperty('--p', `${max > 1 ? ((st.lev - 1) / (max - 1)) * 100 : 0}%`);
    $('#px-lev-v').textContent = `${st.lev}×`;
    const box = $('#px-lev-k');
    if (box.dataset.max !== String(max)) {
      box.dataset.max = max;
      box.replaceChildren(
        ...[...new Set([1, 2, 5, 10, 20, max])]
          .filter((x) => x <= max)
          .map((x) => {
            const b = raw('button', '', `${x}×`);
            b.type = 'button';
            b.dataset.lev = x;
            return b;
          })
      );
    }
    for (const b of box.children) b.setAttribute('aria-pressed', String(Number(b.dataset.lev) === st.lev));
    const eu = $('#px-lev-eu');
    eu.hidden = !(me && me.eu && me.lev < a.maxLev);
    if (!eu.hidden) eu.textContent = `In the European Union, the leverage on a crypto stops at ${me.lev}× for private persons.`;
    const w = $('#px-lev-w');
    const f = P.far(st.lev, a.maxLev) * 100;
    w.textContent =
      st.lev > 1
        ? `A move of about ${f >= 10 ? Math.round(f) : f.toFixed(1)}% against you, and what you put in is gone.`
        : 'Nothing is borrowed: the position is worth what you put in.';
    w.className = `small${st.lev >= 10 ? ' is-hot' : st.lev >= 4 ? ' is-warm' : ' muted'}`;
    const key = `${st.lev}|${a.maxLev}`;
    if (key !== drawnLev) {
      drawnLev = key;
      sp = P.stops(st.lev, a.maxLev);
      if (!(st.stop > 0 && st.stop <= sp.most)) {
        st.stop = sp.picks[1];
        st.at.stop = 0;
      }
      picks = [sp.picks, st.lev >= 25 ? [0, 1, 2, 5] : st.lev >= 10 ? [0, 2, 5, 10] : [0, 5, 10, 20]];
    }
    for (const [i, k] of ['stop', 'take'].entries()) if (document.activeElement !== $(`#px-${k}-own`)) chips(k, picks[i], st[k]);
  }
  const loose = () => {
    for (const k of ['stop', 'take']) {
      st.at[k] = 0;
      st[k] = Math.round(st[k] * 100) / 100;
    }
  };
  function kind(k) {
    st.kind = k;
    if (k === 'scale') {
      loose();
      st.unit = { stop: '%', take: '%' };
    }
    for (const b of $('#px-types').children) b.setAttribute('aria-pressed', String(b.dataset.kind === k));
    $('#px-limbox').hidden = k !== 'limit';
    $('#px-scale').hidden = k !== 'scale';
    const m = asset();
    if (k === 'limit' && !$('#px-lim').value && m) $('#px-lim').value = P.px(m.mid).replace(/,/g, '');
    if (k === 'scale' && m && !$('#px-sc-a').value) {
      $('#px-sc-a').value = P.priceWire(m.mid * (1 - st.side * 0.005), m.szDec);
      $('#px-sc-b').value = P.priceWire(m.mid * (1 - st.side * 0.03), m.szDec);
    }
  }
  const PUT = { put: 'You put in', size: 'Size of the position', risk: 'You accept to lose' };
  function ticket(redraw = true) {
    const a = asset();
    if (!a || !me) return;
    lever(a);
    for (const b of $('#px-sides').children) b.setAttribute('aria-pressed', String(Number(b.dataset.side) === st.side));
    const go = $('#px-go');
    if (!go.hasAttribute('aria-busy')) {
      go.className = `btn ${st.side > 0 ? 'btn-buy' : 'btn-sell'} btn-block`;
      go.textContent = `${word(st.side > 0 ? 'Long' : 'Short')} ${a.coin}`;
      go.translate = false;
    }
    const sc = $('#px-sc-n');
    $('#px-sc-nv').textContent = sc.value;
    sc.style.setProperty('--p', `${((sc.value - 2) / 8) * 100}%`);
    const o = order();
    const wrote = read($('#px-put')) > 0;
    let p = null;
    let why = '';
    try {
      p = prep().p;
    } catch (e) {
      why = wrote || e.field === 'limit' ? e.message : '';
    }
    const q = p || (prep(true) || {}).p || null;
    const f = $('#px-worth');
    f.textContent = p
      ? st.by === 'put'
        ? `${usd(p.value)} of ${a.coin}`
        : `${usd(p.margin)} put in, for ${usd(p.value)} of ${a.coin}`
      : wrote && o.put > 0
        ? `${usd(o.put * o.lev)} of ${a.coin}`
        : st.acct
          ? `${usd(st.acct.free)} free`
          : '';
    $('#px-loss').textContent = p ? `−${usd(p.loss)}` : '—';
    const sh = $('#px-share');
    const part_ = p ? Math.min(100, Math.round((p.loss / p.margin) * 100)) : 0;
    sh.hidden = !(part_ >= 15);
    if (!sh.hidden) {
      sh.textContent = `This is ${part_}% of what you put in.`;
      sh.classList.toggle('is-hot', part_ >= 40);
    }
    $('#px-gainbox').hidden = !(p && p.gain);
    $('#px-ratbox').hidden = !(p && p.gain > 0);
    if (p && p.gain) {
      $('#px-gain').textContent = `+${usd(Math.max(0, p.gain))}`;
      $('#px-ratio').textContent = `$${(Math.max(0, p.gain) / p.loss).toFixed(2)}`;
    }
    $('#px-liq').textContent = q ? force(q.liq) : '—';
    $('#px-fees').textContent = p ? usd(p.fees) : '—';
    $('#px-stop-at').textContent =
      st.stop > 0 && st.kind === 'scale'
        ? `Each order closes by itself ${Math.round(st.stop * 100) / 100}% away from its own price.`
        : st.stop > 0 && q
          ? sp.most < 8
            ? `It closes by itself at ${P.px(q.stopPx)}. With ${st.lev}×, it can be ${sp.most}% away at most.`
            : `It closes by itself at ${P.px(q.stopPx)}.`
          : 'The position closes by itself when the price goes this far against you.';
    $('#px-take-at').textContent =
      st.take > 0 && st.kind === 'scale'
        ? `Each order closes by itself when it wins ${Math.round(st.take * 100) / 100}%.`
        : st.take > 0 && q && q.takePx
          ? `It closes by itself at ${P.px(q.takePx)}.`
          : 'The position closes by itself when you win this much.';
    if (redraw || !$('#px-err').dataset.kept) {
      $('#px-err').textContent = why;
      delete $('#px-err').dataset.kept;
    }
    if (redraw) lines();
  }
  const touch = () => {
    st.touched = true;
    st.moves += 1;
    ticket();
  };
  $('#px-sides').addEventListener('click', (e) => {
    const b = e.target.closest('[data-side]');
    if (b) {
      const s = Number(b.dataset.side);
      if (s !== st.side) {
        $('#px-sc-a').value = $('#px-sc-b').value = '';
        loose();
      }
      st.side = s;
      kind(st.kind);
      touch();
    }
  });
  $('#px-types').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (b) {
      kind(b.dataset.kind);
      touch();
    }
  });
  $('#px-lev').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lev]');
    if (b) {
      st.lev = Number(b.dataset.lev);
      touch();
    }
  });
  $('#px-lev-r').addEventListener('input', (e) => {
    st.lev = Math.max(1, Math.floor(Number(e.target.value)) || 1);
    touch();
  });
  for (const i of ['#px-put', '#px-lim', '#px-sc-a', '#px-sc-b', '#px-sc-n', '#px-post']) $(i).addEventListener('input', touch);
  $('#px-near').addEventListener('click', (e) => {
    const b = e.target.closest('[data-at]');
    const m = asset();
    if (!b || !m) return;
    const k = b.dataset.at;
    const [bid, ask_] = book ? book.best() : [];
    const v = k === 'mid' ? m.mid : k === 'best' ? (st.side > 0 ? bid : ask_) || m.mid : m.mid * (1 - (st.side * Number(k)) / 100);
    $('#px-lim').value = P.priceWire(v, m.szDec);
    touch();
  });
  $('#px-by').addEventListener('change', (e) => {
    const old = putOf();
    st.by = e.target.value;
    $('#px-put-l').textContent = PUT[st.by];
    F.querySelector('.amt:has(#px-put) .amt-chips').hidden = st.by === 'risk';
    if (old > 0) {
      const v = st.by === 'put' ? old : st.by === 'size' ? old * st.lev : old * st.lev * (st.stop / 100 + 2 * (P.FEE + part()) + 0.001);
      $('#px-put').value = v.toFixed(2);
    }
    touch();
  });
  for (const k of ['stop', 'take']) {
    const f = $(`#px-${k}`);
    const i = $(`#px-${k}-own`);
    const mark = (v) => {
      for (const b of f.querySelectorAll('[data-v]')) b.setAttribute('aria-pressed', String(v !== null && Number(b.dataset.v) === v));
      i.parentElement.classList.toggle('is-on', v === null);
    };
    f.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      st.at[k] = 0;
      st[k] = Number(b.dataset.v);
      i.value = '';
      mark(st[k]);
      touch();
    });
    i.addEventListener('input', () => {
      const n = read(i);
      if (st.unit[k] === '$') {
        st.at[k] = n > 0 ? n : 0;
        if (!(n > 0)) st[k] = 0;
      } else st[k] = n > 0 ? n : 0;
      mark(null);
      touch();
    });
    $(`#px-${k}-u`).addEventListener('click', (e) => {
      e.stopPropagation();
      const m = asset();
      if (!m) return;
      if (st.unit[k] === '%') {
        st.unit[k] = '$';
        const d = st[k] > 0 ? st[k] : k === 'take' ? 10 : 0;
        st.at[k] = d > 0 ? Number(P.priceWire(baseOf() * (1 - (st.side * (k === 'stop' ? 1 : -1) * d) / 100), m.szDec)) : 0;
      } else {
        st.unit[k] = '%';
        st.at[k] = 0;
        st[k] = Math.round(st[k] * 100) / 100;
      }
      i.value = '';
      touch();
      i.focus();
      i.select();
    });
  }
  const least = () => (st.by === 'size' ? st.lev : 1);
  FW.amounts('#px-put', {
    part: (n) => {
      if (!st.acct) return null;
      const v = ((st.acct.free * n) / 100 / (1 + st.lev * (P.FEE + part()))) * least();
      return (Math.floor(v * 100) / 100).toFixed(2);
    },
  });
  $('#px-max').addEventListener('click', () => {
    if (!st.acct) return;
    const i = $('#px-put');
    i.value = (Math.floor(((st.acct.free * 99) / (1 + st.lev * (P.FEE + part()))) * least()) / 100).toFixed(2);
    touch();
  });
  st.quick = store('fw-perps-quick') === '1';
  $('#px-quick').checked = st.quick;
  $('#px-quick').addEventListener('change', (e) => {
    st.quick = e.target.checked;
    store('fw-perps-quick', st.quick ? '1' : '0');
  });

  /** the prices of this instant: the middle, what this size would really pay, and the clock of Hyperliquid */
  async function depth(coin, buy, size) {
    const b = await info({ type: 'l2Book', coin });
    const [bids, asks] = (b && b.levels) || [[], []];
    if (!bids.length || !asks.length) throw new Error('Nobody trades this market right now.');
    if (b.time) {
      const d = P.num(b.time) - Date.now();
      st.skew = Math.abs(d) > 4000 ? d : 0;
    }
    const mid = (P.num(bids[0].px) + P.num(asks[0].px)) / 2;
    let left = size;
    let paid = 0;
    for (const l of buy ? asks : bids) {
      const n = Math.min(left, P.num(l.sz));
      paid += n * P.num(l.px);
      left -= n;
      if (left <= 0) break;
    }
    return { mid, avg: left > 0 ? null : paid / size };
  }
  let last = 0;
  const nonce = () => {
    last = Math.max(last + 1, Date.now() + st.skew);
    return last;
  }; /** signs on this device, sends, and gives back what Hyperliquid answered. What is not an order is read in words first: anything unexpected stops here */
  async function send(w, t) {
    if (!t.types.Agent) P.explain(t);
    let r;
    try {
      r = await post('/exchange', await P.sign(w, t));
    } catch (e) {
      if (e.unsure) throw Object.assign(new Error('The answer was lost. Look at your positions before you try again.'), { unsure: true });
      throw e;
    }
    if (!r || r.status !== 'ok') throw new Error(P.say(typeof (r && r.response) === 'string' ? r.response : JSON.stringify(r || null)));
    return r.response;
  }
  const act = (w, a) => {
    const n = nonce();
    return send(w, P.trade(a, n, me.main, n + 45_000));
  };
  const key = async (i) => {
    if ((!i || !i.value) && !FW.unlock.left()) {
      if (i) i.focus();
      throw new Error('Enter your password to sign.');
    }
    const w = await FW.unlock.wallet(i ? i.value : '', me.address);
    if (i) i.value = '';
    return w;
  };
  for (const id of ['#pc-pw', '#pa-pw']) FW.unlock.hint($(id));
  const builder = () => (me.fee && me.feeOk ? { b: me.fee.to, f: me.fee.f } : null);
  /** Fort Wallet's part of the orders is allowed once, in the first signature */ async function allowPart(w) {
    if (!me.fee || me.feeOk) return;
    if (P.num(await info({ type: 'maxBuilderFee', user: me.address, builder: me.fee.to })) < me.fee.f)
      await send(w, P.Mine.fee(me.fee.to, me.fee.rate, nonce(), me.main));
    me.feeOk = true;
    store(`fw-perps-fee-${me.address}`, me.fee.to);
  }

  let ready = null;
  const row = (k, v, cls = '') => {
    const d = el('div');
    const dd = raw('dd', cls, v);
    d.append(el('dt', '', k), dd);
    return d;
  };
  F.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#px-err');
    const say = (m) => {
      err.textContent = m;
      err.dataset.kept = '1';
    };
    say('');
    let x;
    try {
      x = prep();
    } catch (z) {
      say(z.message);
      const f = { put: '#px-put', stop: '#px-stop-own', take: '#px-take-own', limit: '#px-lim', from: '#px-sc-a', to: '#px-sc-b' }[z.field];
      if (f) $(f).focus();
      return;
    }
    const c = x.o.asset.coin;
    const old = st.acct && st.acct.positions.find((p) => p.coin === c);
    if (old && old.side !== st.side) {
      say(`You have a position the other way on ${c}. Close it first.`);
      return;
    }
    const bot = st.bots.find(
      (b) => b.mode === 'live' && low(b.address) === me.address && (b.on || b.positions.length) && b.conf.coins.includes(c)
    );
    if (bot) {
      say(`Your bot "${bot.conf.name}" trades ${c} with this wallet. Choose another market, or switch it off first.`);
      return;
    }
    if (!st.acct || x.p.margin * 1.0005 + x.p.fees > st.acct.free) {
      say('There is not enough money on Hyperliquid for this. Put in less, or make a deposit.');
      return;
    }
    if (st.quick && FW.unlock.left() && me.feeOk !== false) {
      try {
        const text = await work(F, $('#px-go'), 'Signing on this device…', async (tell_) => {
          await check(x);
          return place(await key(null), tell_);
        });
        after(text);
      } catch (z) {
        say(z.message);
        refresh().catch(() => {});
      }
      return;
    }
    try {
      await work(F, $('#px-go'), 'Reading the price…', async () => {
        await check(x);
      });
      ticket(false);
      open('px-check');
      $('#pc-err').textContent = '';
    } catch (z) {
      say(z.message);
    }
  });
  /** the order at the prices of this instant, written in the window */
  async function check(x) {
    const b = await depth(x.o.asset.coin, x.o.side > 0, x.p.size);
    const o = { ...x.o, mid: b.mid };
    const steps_ = o.n > 0;
    if (!o.limit)
      for (const k of ['stop', 'take'])
        if (o.at[k] > 0) {
          const d = farOf(k, o.at[k], b.mid, o.side) / 100;
          if (!(d > 0)) throw new Error('The price moved while you were reading. Look at your stop and at your target again.');
          o[k] = d;
        }
    if (!o.limit && !steps_) {
      if (b.avg === null || Math.abs(b.avg / b.mid - 1) > P.slipOf(o.stop) * 0.8)
        throw new Error('This market is too thin for this amount: you would pay much more than the price. Put in less.');
    }
    const p = steps_ ? P.ladder(o, LEV()) : P.plan(o, LEV());
    ready = { o, p, at: Date.now(), px: steps_ ? p.px : o.limit || b.avg, moves: x.moves === undefined ? st.moves : x.moves };
    const c = o.asset.coin;
    $('#pc-list').replaceChildren(
      row('You open', `${word(o.side > 0 ? 'Long' : 'Short')} ${c} · ${p.lev}×`, o.side > 0 ? 'is-up' : 'is-down'),
      row('Position', `${usd(p.value)} · ${p.size} ${c}`),
      ...(steps_
        ? [
            row('In steps', `${p.list.length} × ${usd(p.value / p.list.length)}`),
            row('Prices', `${P.px(p.list[0].px)} → ${P.px(p.list[p.list.length - 1].px)}`),
          ]
        : [row(o.limit ? 'When the price is' : 'Price, about', P.px(ready.px))]),
      row(
        'Your stop',
        steps_ ? `${pct(-o.side * o.stop * 100)} (${word('each one its own')})` : `${P.px(p.stopPx)} (${pct(-o.side * o.stop * 100)})`
      ),
      ...(p.takePx ? [row('Your target', steps_ ? pct(o.side * o.take * 100) : `${P.px(p.takePx)} (${pct(o.side * o.take * 100)})`)] : []),
      row('You can lose about', `−${usd(p.loss)}`, 'is-down'),
      row('Closed by force at', force(p.liq)),
      row('Fees to open', usd(p.fees))
    );
    $('#pc-say').replaceChildren(
      ...(p.lev >= 5
        ? [
            el(
              'strong',
              'px-hot',
              `With ${p.lev}×, a move of about ${pct(p.far * 100).replace(/^[+−]/, '')} against you takes all that you put in.`
            ),
          ]
        : []),
      ...(me.fee && !me.feeOk
        ? [
            el(
              'span',
              '',
              `With the first order, you also allow Fort Wallet to take at most ${me.fee.rate} of each order. It is in the fees above.`
            ),
          ]
        : [])
    );
    $('#pc-go').className = `btn ${o.side > 0 ? 'btn-buy' : 'btn-sell'} btn-block`;
  }
  /** what was checked leaves: the leverage, then the order with its stop. -> the sentence that says what happened */
  async function place(w, say) {
    const { o, p } = ready;
    const c = o.asset.coin;
    await allowPart(w);
    say('Placing the order…');
    if (o.n > 0) {
      await act(w, P.Act.leverage(o.asset, p.lev));
      let n = 0;
      let first = null;
      for (const x of p.list) {
        try {
          keepKids(
            P.done(await act(w, P.Act.whole(o.asset, o.side > 0, x.size, x.px, { stop: x.stopPx, take: x.takePx, tif: 'Gtc' }, builder()))),
            x.stopPx,
            x.takePx
          );
          n += 1;
        } catch (z) {
          if (z.unsure) {
            await refresh().catch(() => {});
            throw z;
          }
          first = first || z;
        }
      }
      await refresh().catch(() => {});
      if (!n) throw first || new Error('Hyperliquid gave no answer about this order. Look at your positions before you try again.');
      if (n < p.list.length) return `${n} orders of ${p.list.length} wait on Hyperliquid. The others were refused.`;
      return `${n} orders wait on Hyperliquid, each one with its stop.`;
    }
    const s = P.steps(o, p, builder());
    await act(w, s.leverage);
    let d;
    try {
      d = P.done(await act(w, s.order));
    } catch (z) {
      if (z.unsure) await refresh().catch(() => {});
      throw z;
    }
    if (o.limit && !(d.size > 0)) {
      keepKids(d, p.stopPx, p.takePx);
      await refresh().catch(() => {});
      return `Your order waits on Hyperliquid for ${P.px(o.limit)}.`;
    }
    if (!(d.size > 0)) throw new Error('Nobody was at this price at that moment. Try again.');
    say('Checking its stop…');
    await wait(900);
    await protect(w, c, o.side, p.stopPx);
    return `Done: ${d.size} ${c} at ${P.px(d.px)}. Its stop is in place.`;
  }
  /** the amount is taken away, unless one has already written the next one */ const after = (text) => {
    if (st.moves === ready.moves) {
      $('#px-put').value = '';
      st.touched = false;
    }
    ticket();
    FW.toast(text, true);
    past().catch(() => {});
    if (small()) {
      sheet(false);
      show(waiting().some((o) => o.coin === st.coin) && !(st.acct && st.acct.positions.some((p) => p.coin === st.coin)) ? 'ord' : 'pos');
      const m = $('#px-low');
      m.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  $('#pc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pc-err');
    err.textContent = '';
    const f = e.target;
    let went = false;
    try {
      const text = await work(f, $('#pc-go'), 'Signing on this device…', async (say) => {
        const w = await key($('#pc-pw'));
        if (Date.now() - ready.at > 20_000) {
          const was = ready.px;
          await check(ready);
          if (Math.abs(ready.px / was - 1) > 0.003)
            throw new Error('The price moved while you were reading. Here is the new one: check it, then sign.');
        }
        went = true;
        return place(w, say);
      });
      shut($('#px-check'));
      after(text);
    } catch (z) {
      err.textContent = z.message;
      if (went) refresh().catch(() => {});
    }
  });
  /** after an opening: its stops must cover the whole position. What is missing is placed. When that cannot be done, the position is closed */
  async function protect(w, coin, side, stopPx) {
    let why = null;
    const a = asset(coin);
    for (let i = 0; i < 4; i += 1) {
      await refresh().catch((e) => {
        why = e;
      });
      const p = st.acct.positions.find((x) => x.coin === coin && x.side === side);
      if (!p) {
        if (i > 1) return;
        await wait(700);
        continue;
      }
      const miss = p.size - covered(p);
      if (miss <= p.size * 0.001) return;
      try {
        P.done(await act(w, P.Act.trigger(a, side < 0, miss, stopPx, 'sl')));
        why = null;
      } catch (e) {
        why = e;
      }
      await wait(500);
    }
    await refresh().catch(() => {});
    const p = st.acct.positions.find((x) => x.coin === coin && x.side === side);
    if (!p || covered(p) >= p.size * 0.999) return;
    await out(w, p);
    void why;
    throw new Error('Its stop could not be placed, so the position was closed.');
  }
  /** closes a position at the market, a little further each time, then takes its orders away. share: only a part of it, and its orders stay */
  async function out(w, p, share = 1) {
    const a = asset(p.coin);
    const dec = (x) => Number(x.toFixed(a.szDec));
    let left = share < 1 ? Math.max(10 ** -a.szDec, Math.floor(p.size * share * 10 ** a.szDec) / 10 ** a.szDec) : p.size;
    for (const slip of [0.005, 0.01, 0.03]) {
      const b = await depth(p.coin, p.side < 0, left).catch(() => ({ mid: a.mid }));
      let d;
      try {
        d = P.done(await act(w, P.Act.market(a, p.side < 0, left, b.mid * (1 - p.side * slip), true, undefined, builder())));
      } catch (e) {
        if (/Nobody was at this price/.test(e.message)) continue;
        if (/already closed/.test(e.message)) break;
        throw e;
      }
      left = dec(left - d.size);
      if (!(left > 0)) break;
    }
    await refresh().catch(() => {});
    if (share < 1) {
      if (left > 0) throw new Error('A part of this position is still open: nobody was at this price. Try again.');
      return;
    }
    if (st.acct && st.acct.positions.some((x) => x.coin === p.coin && x.side === p.side))
      throw new Error('A part of this position is still open: nobody was at this price. Try again.');
    const l = st.orders.filter((o) => o.coin === p.coin && o.only && o.oid);
    if (l.length) {
      await act(
        w,
        P.Act.cancel(
          a,
          l.map((o) => o.oid)
        )
      ).catch(() => {});
      await refresh().catch(() => {});
    }
  }

  // ---- closing, moving a stop, a target or an order, cancelling, the money of a position: one window ----
  let doing = null;
  function ask({ title, say, go, cls = 'btn-danger', field = null, share = null, words = 'Signing on this device…', run }) {
    doing = { words, run, share: 100 };
    $('#px-act-t').textContent = title;
    $('#pa-say').textContent = typeof say === 'function' ? say(100) : say;
    $('#pa-stop').hidden = !field;
    $('#pa-part').hidden = !share;
    for (const b of $('#pa-part').children) b.setAttribute('aria-pressed', String(b.dataset.part === '100'));
    if (share) doing.say = say;
    if (field) {
      $('#pa-px-l').textContent = field.label || 'New stop';
      $('#pa-px').value = field.v;
      $('#pa-px').oninput = () => {
        $('#pa-far').textContent = field.far(read($('#pa-px')));
      };
      $('#pa-px').oninput();
    }
    const b = $('#pa-go');
    b.className = `btn ${cls} btn-block`;
    b.textContent = go;
    $('#pa-err').textContent = '';
    open('px-act');
  }
  $('#pa-part').addEventListener('click', (e) => {
    const b = e.target.closest('[data-part]');
    if (!b) return;
    doing.share = Number(b.dataset.part);
    for (const x of $('#pa-part').children) x.setAttribute('aria-pressed', String(x === b));
    $('#pa-say').textContent = doing.say(doing.share);
  });
  $('#pa-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#pa-err').textContent = '';
    try {
      const t = await work(e.target, $('#pa-go'), doing.words, async (say) => doing.run(await key($('#pa-pw')), say));
      shut($('#px-act'));
      if (t) FW.toast(t, true);
      past().catch(() => {});
    } catch (z) {
      $('#pa-err').textContent = z.message;
    }
  });
  $('#px-act').addEventListener('close', () => lines()); /* a line that was pulled and not signed goes back */
  const close = (p) => {
    const m = asset(p.coin);
    const g = m ? p.size * p.side * (m.mid - p.entry) : p.pnl;
    ask({
      title: `Close ${p.coin}`,
      share: true,
      say: (n) =>
        n === 100
          ? `The whole position is closed at the price of now. Its result is about ${signed(g)}.`
          : `${n}% of the position is closed at the price of now. The result of this part is about ${signed((g * n) / 100)}. Its stop stays.`,
      go: 'Close it now',
      run: async (w) => {
        const n = doing.share;
        if (n < 100 && m && (p.size * m.mid * n) / 100 < P.LEAST)
          throw new Error(`Hyperliquid refuses orders under $${P.LEAST}: this part is too small. Close all of it.`);
        await out(w, p, n / 100);
        return n === 100 ? 'The position is closed.' : 'A part of the position is closed.';
      },
    });
  };
  const cancel = (o) =>
    ask({
      title: 'Cancel this order',
      say: `Your order on ${o.coin} at ${P.px(o.px)} is taken away. Nothing is bought or sold.`,
      go: 'Cancel the order',
      run: async (w) => {
        P.done(await act(w, P.Act.cancel(asset(o.coin), o.oid)));
        await refresh();
        return 'The order is cancelled.';
      },
    });
  $('#px-cancelall').addEventListener('click', () => {
    const l = waiting();
    ask({
      title: 'Cancel all the orders',
      say: `${l.length} orders are taken away. Your positions and their stops stay.`,
      go: 'Cancel them all',
      run: async (w) => {
        const by = new Map();
        for (const o of l) by.set(o.coin, [...(by.get(o.coin) || []), o.oid]);
        for (const [c, ids] of by) await act(w, P.Act.cancel(asset(c), ids));
        await refresh();
        return 'The orders are cancelled.';
      },
    });
  });
  $('#px-closeall').addEventListener('click', () => {
    const l = st.acct.positions.filter((p) => !st.held.has(p.coin));
    const g = l.reduce((n, p) => n + p.size * p.side * ((asset(p.coin) || { mid: p.entry }).mid - p.entry), 0);
    ask({
      title: 'Close everything',
      say: `${l.length} positions are closed at the price of now, one after the other. Their result is about ${signed(g)}. Those of your bots stay.`,
      go: 'Close everything now',
      run: async (w, say) => {
        const bad = [];
        for (const p of l) {
          say(`${p.coin}…`);
          try {
            await out(w, p);
          } catch (e) {
            bad.push(`${p.coin}: ${e.message}`);
          }
        }
        if (bad.length) throw new Error(bad.join(' '));
        return 'Everything is closed.';
      },
    });
  });
  function moveStop(p, to = null) {
    const m = asset(p.coin);
    const s = stopOf(p);
    const now = () => (asset(p.coin) || m).mid;
    const first = to || (s ? s.trigger : p.entry * (1 - p.side * 0.05));
    const v = to || ((p.side > 0 ? first < now() : first > now()) ? first : now() * (1 - p.side * 0.03));
    ask({
      title: s ? `Move the stop of ${p.coin}` : `Place a stop on ${p.coin}`,
      say: `The price is ${P.px(now())}. The position closes by itself when it reaches your stop.`,
      go: s ? 'Move the stop' : 'Place the stop',
      cls: 'btn-safe',
      field: {
        label: 'New stop',
        v: P.px(v).replace(/,/g, ''),
        far: (x) =>
          x > 0
            ? `${pct((x / now() - 1) * 100, 2)} from the price of now. Result there: about ${signed(p.size * p.side * (x - p.entry))}.`
            : '',
      },
      run: async (w) => {
        const x = read($('#pa-px'));
        if (!(x > 0) || (p.side > 0 ? x >= now() * 0.999 : x <= now() * 1.001))
          throw new Error(
            p.side > 0 ? 'For a long, the stop is under the price of now.' : 'For a short, the stop is above the price of now.'
          );
        if (p.liq && (p.side > 0 ? x <= p.liq * 1.005 : x >= p.liq * 0.995))
          throw new Error(
            'This stop is too far: Hyperliquid would close the position by force before it. Choose a closer stop, or less leverage.'
          );
        const old = st.orders.filter((o) => covers(o, p) && o.oid).map((o) => o.oid);
        P.done(await act(w, P.Act.trigger(m, p.side < 0, p.size, x, 'sl')));
        if (old.length) await act(w, P.Act.cancel(m, old)).catch(() => {});
        await refresh();
        return 'The stop is in place.';
      },
    });
  }
  function moveTake(p, to = null) {
    const m = asset(p.coin);
    const t = takeOf(p);
    const now = () => (asset(p.coin) || m).mid;
    const v = to || (t ? t.trigger : now() * (1 + p.side * 0.05));
    ask({
      title: t ? `Move the target of ${p.coin}` : `Place a target on ${p.coin}`,
      say: `The price is ${P.px(now())}. The position closes by itself when it reaches your target.`,
      go: t ? 'Move the target' : 'Place the target',
      cls: 'btn-safe',
      field: {
        label: 'New target',
        v: P.px(v).replace(/,/g, ''),
        far: (x) =>
          x > 0
            ? `${pct((x / now() - 1) * 100, 2)} from the price of now. Result there: about ${signed(p.size * p.side * (x - p.entry))}.`
            : '',
      },
      run: async (w) => {
        const x = read($('#pa-px'));
        if (!(x > 0) || (p.side > 0 ? x <= now() * 1.001 : x >= now() * 0.999))
          throw new Error(
            p.side > 0 ? 'For a long, the target is above the price of now.' : 'For a short, the target is under the price of now.'
          );
        const old = st.orders.filter((o) => o.take && o.only && o.coin === p.coin && o.buy === p.side < 0 && o.oid).map((o) => o.oid);
        P.done(await act(w, P.Act.trigger(m, p.side < 0, p.size, x, 'tp')));
        if (old.length) await act(w, P.Act.cancel(m, old)).catch(() => {});
        await refresh();
        return 'The target is in place.';
      },
    });
  }
  /** an order that waits goes to another price: the old one is taken away first, then the new one leaves with the same size, and its stop and its target at the same distance. If the old one was just filled, nothing new is sent */
  function moveOrder(o, to) {
    const m = asset(o.coin);
    const kids = st.kids.get(o.oid) || [];
    const s = kids.find((k) => k.stop);
    const t = kids.find((k) => k.take);
    const far = (k, d) => (k ? k.trigger / o.px : d);
    if (!s && !o.only) {
      FW.toast('This order has no stop of its own: cancel it, and place it again.');
      lines();
      return;
    }
    ask({
      title: `Move your order on ${o.coin}`,
      say: `It waits for ${P.px(o.px)} now. The new one has the same size, and its stop at the same distance.`,
      go: 'Move the order',
      cls: 'btn-safe',
      field: {
        label: 'New price',
        v: P.px(to).replace(/,/g, ''),
        far: (x) => (x > 0 ? `${pct((x / m.mid - 1) * 100, 2)} from the price of now.` : ''),
      },
      run: async (w, say) => {
        const x = read($('#pa-px'));
        if (!(x > 0) || (o.buy ? x > m.mid * 1.05 : x < m.mid * 0.95))
          throw new Error('This limit is worse than the price of now. Look at it again.');
        P.done(await act(w, P.Act.cancel(m, o.oid)));
        say('Placing the order…');
        if (o.only) P.done(await act(w, P.Act.limit(m, o.buy, o.size, x, true, builder())));
        else
          keepKids(
            P.done(
              await act(w, P.Act.whole(m, o.buy, o.size, x, { stop: x * far(s), take: t ? x * far(t) : null, tif: 'Gtc' }, builder()))
            ),
            x * far(s),
            t ? x * far(t) : 0
          );
        await refresh();
        return `Your order waits on Hyperliquid for ${P.px(x)}.`;
      },
    });
  }
  /** more money in a position that has its own: it is closed by force further away. Less: closer */
  function margin(p) {
    const m = asset(p.coin);
    const far = (x) => {
      if (!Number.isFinite(x) || x === 0) return '';
      const mg = p.margin + x;
      if (mg <= 0) return '';
      const l = 1 / (2 * Math.max(1, m.maxLev));
      const liq = p.side > 0 ? (p.entry - mg / p.size) / (1 - l) : (p.entry + mg / p.size) / (1 + l);
      return `The position would have ${usd(mg)}, and be closed by force at about ${force(liq)}.`;
    };
    const val = () => {
      const s = $('#pa-px').value.trim().replace(',', '.').replace('−', '-');
      return /^[-+]?\d*\.?\d+$/.test(s) ? Number(s) : NaN;
    };
    ask({
      title: `The money of ${p.coin}`,
      say: `${usd(p.margin)} are in this position, ${usd(st.acct.free)} are free. Write how much to add, or a number with a minus sign to take some back.`,
      go: 'Do it',
      cls: 'btn-safe',
      field: { label: 'Dollars to add', v: '', far: () => far(val()) },
      run: async (w) => {
        const x = Math.round(val() * 100) / 100;
        if (!Number.isFinite(x) || Math.abs(x) < 0.01) throw new Error('Write an amount.');
        if (x > st.acct.free) throw new Error('There is not enough money on Hyperliquid for this. Put in less, or make a deposit.');
        if (x < 0 && p.margin + x < (p.size * m.mid) / Math.max(1, m.maxLev))
          throw new Error('Hyperliquid keeps a minimum in each position: take less.');
        await act(w, P.Act.margin(m, p.side > 0, x));
        await refresh();
        return x > 0 ? 'The money is in the position.' : 'The money came back.';
      },
    });
  }

  // ---- under the chart ----
  let pane = 'pos';
  function show(k) {
    pane = k;
    for (const b of $('#px-tabs').querySelectorAll('[data-pane]')) b.setAttribute('aria-selected', String(b.dataset.pane === k));
    for (const p of $('#px-low').querySelectorAll('.tk-pane')) p.hidden = p.id !== `pane-${k}`;
    mine();
    if (k === 'fills') past().catch(() => {});
    if (k === 'cost') costs().catch(() => {});
    if (k === 'sum') result().catch(() => {});
  }
  $('#px-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pane]');
    if (b) show(b.dataset.pane);
  });
  const td = (v, c = '') => {
    const e = raw('td', c);
    e.append(v);
    return e;
  };
  const empty = (n, t) => {
    const r = el('tr');
    const c = el('td', 'muted', t);
    c.colSpan = n;
    r.append(c);
    return r;
  };
  async function past() {
    let l;
    try {
      l = (await info({ type: 'userFills', user: me.address, aggregateByTime: true })).map(P.fill);
    } catch (e) {
      if (!st.fills) $('#px-fills').replaceChildren(empty(8, e.message));
      return;
    }
    st.fills = l;
    marks();
    table();
  }
  function table() {
    const l = st.fills || [];
    $('#px-csv').hidden = !l.length;
    $('#px-fills').replaceChildren(
      ...(l.length
        ? l.slice(0, 200).map((f) => {
            const r = el('tr');
            const n = el('span', 'px-ord-n');
            n.append(ico(f.coin), raw('strong', '', f.coin));
            r.append(
              td(when(f.time), 'muted'),
              td(n),
              td(f.dir, /Long/.test(f.dir) === /Open/.test(f.dir) ? 'is-up' : 'is-down'),
              td(P.px(f.px)),
              td(String(f.size)),
              td(usd(f.size * f.px)),
              td(usd(f.fee, f.fee < 1 ? 3 : 2), 'muted'),
              td(f.pnl ? signed(f.pnl - f.fee) : '—', f.pnl ? tone(f.pnl - f.fee) : 'muted')
            );
            return r;
          })
        : [empty(8, 'No trade yet.')])
    );
  }
  $('#px-csv').addEventListener('click', () => {
    const q = (x) => `"${String(x).replace(/"/g, '""')}"`;
    const t = [
      ['time', 'market', 'what', 'price', 'size', 'dollars', 'fee', 'result_before_fee'],
      ...(st.fills || []).map((f) => [
        new Date(f.time).toISOString(),
        f.coin,
        f.dir,
        f.px,
        f.size,
        (f.size * f.px).toFixed(2),
        f.fee,
        f.pnl,
      ]),
    ]
      .map((r) => r.map(q).join(','))
      .join('\n');
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv' }));
    a.download = 'fort-perps-trades.csv';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  });
  async function costs() {
    const box = $('#px-costs');
    let l;
    try {
      l = await info({ type: 'userFunding', user: me.address, startTime: Date.now() - 30 * 86_400_000 });
    } catch (e) {
      box.replaceChildren(empty(5, e.message));
      return;
    }
    const L = (Array.isArray(l) ? l : [])
      .map((x) => ({ t: P.num(x.time), ...(x.delta || {}) }))
      .filter((x) => x.coin)
      .sort((a, b) => b.t - a.t)
      .slice(0, 200);
    box.replaceChildren(
      ...(L.length
        ? L.map((x) => {
            const r = el('tr');
            const n = el('span', 'px-ord-n');
            n.append(ico(x.coin), raw('strong', '', x.coin));
            const z = P.num(x.szi);
            const u = P.num(x.usdc);
            r.append(
              td(when(x.t), 'muted'),
              td(n),
              td(`${z > 0 ? word('Long') : word('Short')} ${Math.abs(z)}`, z > 0 ? 'is-up' : 'is-down'),
              td(`${(P.num(x.fundingRate) * 100).toFixed(4)}%`),
              td(signed(u, 4), tone(u))
            );
            return r;
          })
        : [empty(5, 'Nothing was paid or received in the last 30 days.')])
    );
  }
  /** what the account won or lost: the numbers of Hyperliquid, for a day, a week, a month and since the beginning */
  async function result() {
    const box = $('#px-sumup');
    let r;
    try {
      r = await info({ type: 'portfolio', user: me.address });
    } catch (e) {
      box.replaceChildren(el('p', 'muted', e.message));
      return;
    }
    const G = new Map((Array.isArray(r) ? r : []).filter((x) => Array.isArray(x)));
    const L = [
      ['perpDay', 'A day'],
      ['perpWeek', 'A week'],
      ['perpMonth', 'A month'],
      ['perpAllTime', 'Since the beginning'],
    ];
    const cards = L.map(([k, n]) => {
      const x = G.get(k) || {};
      const h = (x.pnlHistory || []).map(([t, v]) => [P.num(t), P.num(v)]);
      const end = h.length ? h[h.length - 1][1] : 0;
      const c = el('div', 'px-res');
      c.append(el('span', 'muted', n), raw('strong', tone(end), signed(end)), curve(h));
      const v = el('small', 'muted');
      v.append(el('span', '', 'Traded'), ' ', raw('b', '', P.big(P.num(x.vlm))));
      c.append(v);
      return c;
    });
    box.replaceChildren(...cards);
  }
  function curve(h) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 240 54');
    s.setAttribute('preserveAspectRatio', 'none');
    s.setAttribute('aria-hidden', 'true');
    if (h.length < 2) return s;
    const v = h.map((x) => x[1]);
    const lo = Math.min(0, ...v);
    const hi = Math.max(0, ...v);
    const y = (n) => 51 - ((n - lo) / (hi - lo || 1)) * 48;
    const t0 = h[0][0];
    const t1 = h[h.length - 1][0];
    const x = (t) => ((t - t0) / (t1 - t0 || 1)) * 240;
    const z = document.createElementNS(NS, 'path');
    z.setAttribute('d', `M0 ${y(0)}H240`);
    z.setAttribute('class', 'z');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', h.map(([t, n], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${y(n).toFixed(1)}`).join(''));
    p.setAttribute('class', v[v.length - 1] >= 0 ? 'up' : 'down');
    s.append(z, p);
    return s;
  }

  // ================================================================ the start. What the page of the money needs (perpmoney.js) is given to it here
  window.FWPerpDesk = {
    st,
    me: () => me,
    passed,
    refresh,
    key,
    send,
    nonce,
    row,
    ask,
    gate: () => {
      sheet(true);
      const g = $('#px-gate');
      g.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
    wait,
    low,
  };
  const gateOrForm = () => {
    const ok = passed();
    $('#px-gate').hidden = ok;
    F.hidden = !ok;
    if (!ok)
      U.gate(me, 'hand', () => {
        gateOrForm();
        if (st.acct) account();
        ticket();
      });
  };
  (async () => {
    const [m] = await Promise.all([api('GET', '/api/perps').catch((e) => e), U.start((e) => top(e.message))]);
    if (m instanceof Error) {
      top(m.message);
      head();
      chart();
      line();
      return;
    }
    me = m;
    me.address = low(me.address);
    me.feeOk = !me.fee || store(`fw-perps-fee-${me.address}`) === me.fee.to;
    gateOrForm();
    head();
    ticket();
    chart();
    line();
    $('#px-out').disabled = true;
    api('GET', '/api/perps/bots')
      .then((r) => {
        st.bots = r.list;
        st.held = new Map(
          r.list
            .filter((b) => b.mode === 'live' && low(b.address) === me.address)
            .flatMap((b) => b.positions.map((p) => [p.coin, { id: b.id, name: b.conf.name }]))
        );
        drawn = '';
        mine();
      })
      .catch(() => {});
    try {
      await refresh();
      if (me.fee && !me.feeOk && P.num(await info({ type: 'maxBuilderFee', user: me.address, builder: me.fee.to })) >= me.fee.f)
        me.feeOk = true;
      past().catch(() => {});
    } catch (e) {
      top(e.message);
    }
    R.dataset.ready = '1';
    document.dispatchEvent(new Event('fw:perps'));
    setInterval(() => {
      if (!document.hidden) refresh().catch(() => {});
    }, 60_000);
  })();
  void LANG;
})();
