'use strict';
// The page of one token (/app/market/<network>/<address>, /market/…): its chart, the faces of the people who bought and sold it at the place where they did, the trades of everybody as they
// happen, our safety check, and one's own position. The form beside it is the one of the wallet (public/js/trade.js): it asks for a price, checks the route, and signs on this device.
(function () {
  const M = window.FWMarket;
  const { $, api, el, raw, IN, price, big, count, pct, tone, age } = M;
  const LC = window.LightweightCharts;
  const R = M.root;
  const NET = R.dataset.net;
  const C = Number(R.dataset.chain);
  const T = R.dataset.token;
  const AT = `${NET}/${T}`;
  const SECS = { '15s': 15, '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14_400, '1d': 86_400 };
  let UP = '#4FD18B';
  let DOWN = '#F0646B';
  const err = (m) => {
    $('#tk-error').textContent = m || '';
  };
  const VIEW = 'fw-market-chart';
  const st = {
    tf: '15m',
    unit: 'price',
    show: 'all',
    head: null,
    live: false,
    tape: [],
    side: '',
    min: 0,
    win: 'h24',
    own: null,
    tale: null,
    marks: true,
    bars: [],
    whole: false,
    from: null,
    k: 1,
    per: 0,
    cap: false,
    crowd: new Map(),
    mine: [],
    fans: new Set(),
    tapeAt: 0,
    top: 0,
    version: 0,
    asked: 0,
    back: false,
    avg: null,
    focus: Number(new URLSearchParams(location.search).get('t')) || 0,
  };
  try {
    const v = JSON.parse(localStorage.getItem(VIEW) || '{}');
    if (SECS[v.tf]) st.tf = v.tf;
    if (v.unit === 'cap') st.unit = 'cap';
    if (v.marks === false) st.marks = false;
    if (['all', 'following', 'mine', 'none'].includes(v.show) && (IN || !['following', 'mine'].includes(v.show))) st.show = v.show;
  } catch {
    /* private mode */
  }
  const keepView = () => {
    try {
      localStorage.setItem(VIEW, JSON.stringify({ tf: st.tf, unit: st.unit, show: st.show, marks: st.marks }));
    } catch {
      /* private mode */
    }
  };

  // ---------------- the chart ----------------
  const plot = $('#tk-plot');
  const layer = $('#tk-faces');
  const pop = $('#tk-pop');
  const lang = document.documentElement.lang || undefined;
  const off = () => (st.tf === '1d' ? 0 : -new Date().getTimezoneOffset() * 60); // its hours are those of the visitor
  const say = (v, d) => (!(v > 0) ? '' : st.cap ? big((v / st.k) * st.per, '$', d) : price(v / st.k, '$', d));
  const word = (x) => (window.FW_T ? window.FW_T(x) : x);
  const chart = LC.createChart(plot, {
    autoSize: true,
    layout: {
      background: { type: 'solid', color: 'rgba(0,0,0,0)' },
      textColor: '#8F98A4',
      fontFamily: "'Inter',system-ui,sans-serif",
      fontSize: 11,
      attributionLogo: false,
    },
    grid: { vertLines: { color: 'rgba(58,65,75,.22)' }, horzLines: { color: 'rgba(58,65,75,.22)' } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.26 } },
    timeScale: { borderVisible: false, timeVisible: true, rightOffset: 5, barSpacing: 9, minBarSpacing: 1.5 },
    crosshair: {
      mode: 0,
      vertLine: { color: '#5B6572', width: 1, style: 3, labelBackgroundColor: '#2A3038' },
      horzLine: { color: '#5B6572', width: 1, style: 3, labelBackgroundColor: '#2A3038' },
    },
    localization: { locale: lang },
    handleScroll: { vertTouchDrag: false },
  });
  let pro = null;
  const candles = chart.addSeries(LC.CandlestickSeries, {
    upColor: UP,
    downColor: DOWN,
    wickUpColor: UP,
    wickDownColor: DOWN,
    borderVisible: false,
    priceLineStyle: 2,
    priceFormat: { type: 'custom', minMove: 0.0001, formatter: (v) => say(v, 5) },
  });
  const volume = chart.addSeries(LC.HistogramSeries, {
    priceScaleId: 'vol',
    lastValueVisible: false,
    priceLineVisible: false,
    priceFormat: { type: 'custom', minMove: 0.01, formatter: (v) => big(v) },
  });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 }, visible: false });
  const barOf = (b) => ({ time: b[0] + off(), open: b[1] * st.k, high: b[2] * st.k, low: b[3] * st.k, close: b[4] * st.k });
  const volOf = (b) => ({
    time: b[0] + off(),
    value: b[5],
    color: pro ? pro.fade(b[4] >= b[1] ? pro.colors.up : pro.colors.down, 0.32) : 'rgba(143,152,164,.3)',
  });
  /** the drawing keeps numbers near 1: a price like 0.000000001 would be too small for it. st.k: what one dollar of price is on it. In market cap, the same prices times the number of tokens */
  function unit() {
    const h = st.head;
    st.per = h && h.cap > 0 && h.usd > 0 ? h.cap / h.usd : 0;
    st.cap = st.unit === 'cap' && st.per > 0;
    const m = st.cap ? st.per : 1;
    const p = st.bars.length ? st.bars[st.bars.length - 1][4] * m : 0;
    st.k = (p > 0 ? 10 ** -Math.floor(Math.log10(p)) : 1) * m;
  }
  const val = (p) => p * st.k;
  let avgLine = null;
  function drawAvg() {
    if (avgLine) {
      candles.removePriceLine(avgLine);
      avgLine = null;
    }
    if (st.avg > 0 && st.bars.length)
      avgLine = candles.createPriceLine({
        price: val(st.avg),
        color: '#E8EAED',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: word('Your average'),
      });
  }
  function paint(fit = false) {
    unit();
    candles.setData(st.bars.map(barOf));
    volume.setData(st.bars.map(volOf));
    if (fit) {
      chart.timeScale().applyOptions({ barSpacing: plot.clientWidth < 600 ? 7 : 9 });
      chart.timeScale().scrollToRealTime();
    }
    st.version += 1;
    drawAvg();
    legend(null);
    if (pro) pro.refresh(true);
  }
  const SOURCE = { chain: 'every trade read on the blockchain, live', gmgn: 'prices from GMGN', gecko: 'prices from GeckoTerminal' };
  async function load(quiet = false) {
    const mine = (st.asked += 1);
    const tf = st.tf;
    const w = $('#tk-wait');
    if (!quiet) {
      w.textContent = 'Reading the market…';
      w.hidden = false;
    }
    try {
      const r = await api('GET', `/api/market/candles/${AT}?tf=${tf}`);
      if (mine !== st.asked || tf !== st.tf) return;
      if (quiet && st.bars.length && r.list.length) {
        const at = r.list[0][0];
        st.bars = st.bars.filter((b) => b[0] < at).concat(r.list);
      } else {
        st.bars = r.list;
        st.whole = !!r.whole;
      }
      st.from = r.from;
      const c = $('#tk-src');
      c.textContent = '';
      if (SOURCE[r.from]) c.append(' · ', el('span', '', SOURCE[r.from]));
      paint(!quiet);
      w.hidden = st.bars.length > 0;
      if (!st.bars.length) w.textContent = 'No trade to draw yet.';
    } catch (e) {
      if (mine !== st.asked || quiet) return;
      st.bars = [];
      paint();
      w.hidden = false;
      w.textContent =
        tf === '15s' ? 'Candles of 15 seconds exist only where we read the blockchain itself: Robinhood Chain, for now.' : e.message;
    }
  }
  /** further into the past, when one drags the chart there */
  async function older() {
    if (st.back || st.whole || !st.bars.length) return;
    st.back = true;
    const tf = st.tf;
    try {
      const r = await api('GET', `/api/market/candles/${AT}?tf=${tf}&before=${st.bars[0][0]}`);
      if (tf !== st.tf) return;
      const at = st.bars[0][0];
      const l = r.list.filter((b) => b[0] < at);
      if (!l.length) st.whole = true;
      else {
        const range = chart.timeScale().getVisibleLogicalRange();
        st.bars = l.concat(st.bars);
        paint();
        if (range) chart.timeScale().setVisibleLogicalRange({ from: range.from + l.length, to: range.to + l.length });
      }
      if (r.whole) st.whole = true;
    } catch {
      st.whole = true;
      setTimeout(() => {
        st.whole = false;
      }, 15_000);
    } finally {
      st.back = false;
    }
  }
  chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
    if (r && r.from < 15) older();
  });
  function legend(b) {
    const x = b || st.bars[st.bars.length - 1];
    const l = $('#tk-legend');
    if (!x) {
      l.textContent = '';
      return;
    }
    const f = (p) => say(val(p), 5);
    const c = (x[4] / x[1] - 1) * 100;
    l.replaceChildren(
      ...[
        ['O', x[1]],
        ['H', x[2]],
        ['L', x[3]],
        ['C', x[4]],
      ].map(([n, p]) => {
        const s = el('span');
        s.append(el('b', '', n), f(p));
        return s;
      }),
      el('span', tone(c), pct(c)),
      (() => {
        const s = el('span');
        s.append(el('b', '', 'V'), big(x[5]));
        return s;
      })()
    );
  }
  chart.subscribeCrosshairMove((e) => {
    if (!e.time) {
      legend(null);
      return;
    }
    const t = Number(e.time) - off();
    legend(st.bars[indexOf(t)] || null);
  });
  /** the candle where a moment falls: the last one that began before it */
  function indexOf(s) {
    let lo = 0;
    let hi = st.bars.length - 1;
    if (hi < 0 || s < st.bars[0][0]) return -1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (st.bars[m][0] <= s) lo = m;
      else hi = m - 1;
    }
    return lo;
  }

  // ---------------- the faces, where people bought and sold ----------------
  const ink = el('canvas', 'tk-ink');
  const g = ink.getContext('2d');
  layer.append(ink);
  const made = new Map();
  const meName = () => ((M.info() || {}).me || {}).name || null;
  function shown() {
    if (st.show === 'none') return [];
    const me = meName();
    const others =
      st.show === 'mine' ? [] : [...st.crowd.values()].filter((x) => x.name !== me && (st.show !== 'following' || st.fans.has(x.name)));
    const photo = [...st.crowd.values()].find((x) => x.name === me && x.photo);
    return others.concat(
      st.mine.map((x, i) => ({
        id: `m${i}|${x.at}`,
        buy: x.buy,
        at: x.at,
        px: null,
        name: me || 'You',
        photo: photo ? photo.photo : null,
        me: true,
        n: x.n,
      }))
    );
  }
  /** trades that would cover each other on the screen share one spot: the first faces, and how many more */
  function layout() {
    const ts = chart.timeScale();
    const w = ts.width();
    const h = chart.panes()[0].getHeight();
    const dpr = window.devicePixelRatio || 1;
    if (ink.width !== Math.round(w * dpr) || ink.height !== Math.round(h * dpr)) {
      ink.width = Math.round(w * dpr);
      ink.height = Math.round(h * dpr);
      ink.style.width = `${w}px`;
      ink.style.height = `${h}px`;
    }
    layer.style.width = `${w}px`;
    layer.style.height = `${h}px`;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const l = [];
    for (const x of shown()) {
      const i = indexOf(x.at / 1000);
      if (i < 0 || (i === st.bars.length - 1 && x.at / 1000 > st.bars[i][0] + SECS[st.tf] * 40)) continue;
      const b = st.bars[i];
      const cx = ts.timeToCoordinate(b[0] + off());
      if (cx === null || cx < -20 || cx > w + 20) continue;
      const p = x.px > 0 ? Math.min(b[2], Math.max(b[3], x.px)) : b[4];
      l.push({
        x,
        cx,
        dot: candles.priceToCoordinate(val(p)),
        hi: candles.priceToCoordinate(val(b[2])),
        lo: candles.priceToCoordinate(val(b[3])),
      });
    }
    l.sort((a, b) => a.cx - b.cx);
    const groups = [];
    for (const side of [true, false]) {
      let c = null;
      for (const m of l) {
        if (m.x.buy !== side || m.dot === null) continue;
        if (c && m.cx - c.x0 < 12) {
          c.list.push(m);
          c.x1 = m.cx;
        } else {
          c = { side, x0: m.cx, x1: m.cx, list: [m] };
          groups.push(c);
        }
      }
    }
    // each group goes under its candle (purchases) or above it (sales); where the place is taken, one step further, then with its neighbour
    const people = (c) => new Set(c.list.map((m) => m.x.name)).size;
    const wide = (c) => {
      const n = people(c);
      return 32 + (Math.min(3, n) - 1) * 21 + (n > 3 || c.list.length > n ? 20 : 0);
    };
    const placed = [];
    for (const c of groups) {
      c.mid = (c.x0 + c.x1) / 2;
      const sign = c.side ? 1 : -1;
      const edge = c.side ? Math.max(...c.list.map((m) => m.lo)) : Math.min(...c.list.map((m) => m.hi));
      let hit = null;
      for (let k = 0; k < 4; k += 1) {
        const y = Math.min(h - 18, Math.max(18, edge + sign * (28 + k * 35)));
        hit = placed.find((o) => Math.abs(o.mid - c.mid) < (wide(o) + wide(c)) / 2 + 2 && Math.abs(o.y - y) < 33);
        if (!hit) {
          c.y = y;
          break;
        }
      }
      if (!hit) placed.push(c);
      else {
        const to = placed.filter((o) => o.side === c.side).sort((a, b) => Math.abs(a.mid - c.mid) - Math.abs(b.mid - c.mid))[0];
        if (to) to.list.push(...c.list);
        else {
          c.y = Math.min(h - 18, Math.max(18, edge + sign * 28));
          placed.push(c);
        }
      }
    }
    const seen = new Set();
    for (const c of placed) {
      const { mid, y } = c;
      const col = c.side ? UP : DOWN;
      g.strokeStyle = col;
      g.lineWidth = 1.2;
      g.globalAlpha = 0.55;
      for (const m of c.list) {
        g.beginPath();
        g.moveTo(m.cx, m.dot);
        g.lineTo(mid, y);
        g.stroke();
      }
      g.globalAlpha = 1;
      for (const m of c.list) {
        g.beginPath();
        g.arc(m.cx, m.dot, 4, 0, Math.PI * 2);
        g.fillStyle = '#0B0D10';
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = m.x.me ? '#E8EAED' : col;
        g.stroke();
        g.beginPath();
        g.arc(m.cx, m.dot, 1.8, 0, Math.PI * 2);
        g.fillStyle = col;
        g.fill();
      }
      const names = [];
      for (const m of [...c.list].reverse()) if (!names.some((n) => n.name === m.x.name)) names.push(m.x);
      const id = `${c.side ? 'b' : 's'}|${c.list.map((m) => m.x.id).join(',')}`;
      seen.add(id);
      let b = made.get(id);
      if (!b) {
        b = el('button', `tk-face ${c.side ? 'is-buy' : 'is-sell'}${c.list.some((m) => m.x.me) ? ' is-me' : ''}`);
        b.type = 'button';
        const show = names.slice(0, 3);
        for (const n of show) b.append(M.face(n.name, n.photo));
        if (names.length > 3) b.append(raw('span', 'tk-more', `+${names.length - 3}`));
        else if (c.list.length > names.length) b.append(raw('span', 'tk-more', `×${c.list.length}`));
        b.setAttribute('aria-label', `${show.map((n) => n.name).join(', ')}: ${c.side ? 'bought' : 'sold'}`);
        if (st.fresh && c.list.some((m) => st.fresh.has(m.x.id))) b.classList.add('is-in');
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          open(b.list, b);
        });
        made.set(id, b);
        layer.append(b);
      }
      b.list = c.list.map((m) => m.x);
      b.style.transform = `translate(${mid.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
    for (const [id, b] of made)
      if (!seen.has(id)) {
        b.remove();
        made.delete(id);
      }
  }
  let last = '';
  function frame() {
    requestAnimationFrame(frame);
    if (document.hidden || !st.bars.length) {
      if (!st.bars.length && made.size) {
        for (const b of made.values()) b.remove();
        made.clear();
        g.clearRect(0, 0, ink.width, ink.height);
        last = '';
      }
      return;
    }
    const r = chart.timeScale().getVisibleLogicalRange();
    const p = val(st.bars[st.bars.length - 1][4]);
    const sig =
      r &&
      [
        r.from.toFixed(3),
        r.to.toFixed(3),
        candles.priceToCoordinate(p),
        candles.priceToCoordinate(p * 1.1),
        plot.clientWidth,
        chart.panes()[0].getHeight(),
        st.version,
        st.show,
      ].join('|');
    if (!sig || sig === last) return;
    last = sig;
    layout();
    if (!pop.hidden && pop.dataset.sig !== sig) pop.hidden = true;
  }
  requestAnimationFrame(frame);
  /** the card of one or several trades */
  function open(list, at) {
    pop.replaceChildren(
      ...[...list]
        .sort((a, b) => b.at - a.at)
        .slice(0, 12)
        .map((x) => (x.me ? own(x) : M.trade({ ...x, now: st.head && st.head.usd }, { token: false, act: act(x) })))
    );
    const box = $('#tk-canvas').getBoundingClientRect();
    const a = at.getBoundingClientRect();
    pop.hidden = false;
    pop.dataset.sig = last;
    const w = pop.offsetWidth;
    const x = Math.min(box.width - w - 6, Math.max(6, a.left - box.left + a.width / 2 - w / 2));
    const below = a.top - box.top < box.height / 2;
    pop.style.left = `${x}px`;
    pop.style.top = below ? `${a.bottom - box.top + 8}px` : 'auto';
    pop.style.bottom = below ? 'auto' : `${box.bottom - a.top + 8}px`;
  }
  const own = (x) => {
    const li = el('li', `mk-tr ${x.buy ? 'is-buy' : 'is-sell'}`);
    const f = M.face(x.name, x.photo);
    f.classList.add('mk-ring');
    const m = el('div', 'mk-tr-mid');
    const p = el('p', 'mk-tr-1');
    p.append(
      el('strong', '', 'You'),
      ' ',
      el('span', 'mk-side', x.buy ? 'bought' : 'sold'),
      ' ',
      raw('span', '', `${big(x.n, '')} ${st.head ? st.head.symbol : ''}`)
    );
    m.append(p, raw('p', 'mk-tr-2 small muted', new Date(x.at).toLocaleString(lang)));
    li.append(f, m);
    return li;
  };
  function act(x) {
    if (!IN || x.name === meName()) return null;
    const on = st.fans.has(x.name);
    const b = el('button', `btn btn-sm ${on ? 'btn-ghost' : 'btn-neutral'}`, on ? 'Following' : 'Follow');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await M.follow(x.name, !st.fans.has(x.name));
        if (st.fans.has(x.name)) st.fans.delete(x.name);
        else st.fans.add(x.name);
        const now = st.fans.has(x.name);
        b.textContent = now ? 'Following' : 'Follow';
        b.className = `btn btn-sm ${now ? 'btn-ghost' : 'btn-neutral'}`;
        b.setAttribute('aria-pressed', String(now));
        st.version += 1;
      } catch (e) {
        err(e.message);
      }
      b.disabled = false;
    });
    return b;
  }
  document.addEventListener('click', (e) => {
    if (!pop.hidden && !e.target.closest('#tk-pop')) pop.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      pop.hidden = true;
      side(false);
    }
  });

  // ---------------- its name, its price, its numbers ----------------
  function head(h, full) {
    if (!h) return;
    st.head = { ...st.head, ...h };
    const x = st.head;
    const u = $('#tk-usd');
    const t = price(x.usd);
    if (u.textContent !== t) {
      const was = Number(u.dataset.v) || 0;
      u.textContent = t;
      u.dataset.v = x.usd;
      if (was) {
        u.classList.remove('up-now', 'down-now');
        void u.offsetWidth;
        u.classList.add(x.usd >= was ? 'up-now' : 'down-now');
      }
    }
    const c = $('#tk-ch');
    c.textContent = pct(x.change.h24);
    c.className = tone(x.change.h24);
    numbers();
    force();
    document.title = `${x.symbol} ${t} · Fort Trade`;
    if (!full) return;
    $('#tk-sym').textContent = x.symbol;
    $('#tk-name').textContent = x.name === x.symbol ? '' : x.name;
    const lg = M.logo(C, T, x.symbol, 'tk-pic');
    lg.loading = 'eager';
    $('#tk-logo').replaceChildren(lg, M.badge(C));
    if (x.born) $('#tk-age').textContent = age(x.born);
    const links = x.links || [];
    $('#tk-links').hidden = !links.length;
    if (links.length) $('#tk-tab-about').hidden = false;
    $('#tk-icons').replaceChildren(
      ...links.map((k) => {
        const a = el('a');
        a.href = k.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow';
        a.title = `${k.host} · ${word('given by its creator, not checked')}`;
        a.setAttribute('aria-label', k.host);
        a.append(mark(k.kind));
        return a;
      })
    );
    $('#tk-linklist').replaceChildren(
      ...links.map((k) => {
        const a = raw('a', 'btn btn-ghost btn-sm', { x: 'X', telegram: 'Telegram', discord: 'Discord' }[k.kind] || k.host);
        a.href = k.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow';
        a.title = k.host;
        return a;
      })
    );
  }

  const SHAPES = {
    x: 'M4 4l16 16M20 4L4 20',
    telegram: 'M21 4L3 11l6 2.500L18 7l-7 8 7 5z',
    discord: 'M7 7a14 14 0 0 1 10 0l2.500 9a13 13 0 0 1-4 2l-1-2h-5l-1 2a13 13 0 0 1-4-2zM9.500 12.500h.01M14.500 12.500h.01',
    site: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  };
  function mark(kind) {
    const NS = 'http://www.w3.org/2000/svg';
    const v = document.createElementNS(NS, 'svg');
    for (const [k, y] of Object.entries({
      viewBox: '0 0 24 24',
      width: 13,
      height: 13,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    }))
      v.setAttribute(k, y);
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', SHAPES[kind] || SHAPES.site);
    v.append(p);
    return v;
  }
  const share = (n) => `${(n * 100).toFixed(n >= 0.1 ? 0 : 1)}%`;
  function numbers() {
    const x = st.head;
    const o = st.own;
    if (!x) return;
    const l = [
      ['Market cap', big(x.cap)],
      ['Liquidity', x.dry ? '$0' : big(x.liq), x.dry ? 'is-down' : ''],
      ['Volume 24 h', big(x.vol.h24)],
      ...(o && o.count ? [['Holders', count(o.count)]] : []),
      ...(o && o.list.length > 2 ? [['The 10 largest hold', share(o.top), o.top > 0.5 ? 'is-down' : '']] : []),
      ['Buys / sells', x.buys || x.sells ? `${count(x.buys)} / ${count(x.sells)}` : '—'],
      ...(x.fdv && x.cap && x.fdv / x.cap > 1.02 ? [['With all its tokens', big(x.fdv)]] : []),
    ];
    $('#tk-stats').replaceChildren(
      ...l.map(([k, v, cls]) => {
        const d = el('div');
        d.append(el('dt', '', k), raw('dd', cls || '', v));
        return d;
      })
    );
    if (x.dry) facts();
  }
  // ---------------- who pushes: the purchases against the sales ----------------
  const WINS = [
    ['m5', '5m'],
    ['h1', '1h'],
    ['h6', '6h'],
    ['h24', '24h'],
  ];
  function force() {
    const x = st.head;
    const box = $('#tk-push');
    box.hidden = !(x && x.tx);
    if (box.hidden) return;
    const w = $('#tk-wins');
    if (!w.children.length)
      for (const [k, n] of WINS) {
        const b = el('button');
        b.type = 'button';
        b.dataset.win = k;
        b.setAttribute('role', 'tab');
        b.append(raw('span', '', n), raw('b'));
        b.addEventListener('click', () => {
          st.win = k;
          force();
        });
        w.append(b);
      }
    for (const b of w.children) {
      const c = x.change[b.dataset.win];
      b.setAttribute('aria-selected', String(b.dataset.win === st.win));
      b.lastChild.textContent = pct(c);
      b.lastChild.className = tone(c);
    }
    const [b, s] = x.tx[st.win] || [0, 0];
    const v = x.vol[st.win] || 0;
    const row = (name, a, z, bar = null) => {
      const d = el('div', 'tt-force');
      const t = el('div');
      t.append(a, el('span', '', name), z);
      d.append(t);
      if (bar !== null) {
        const e = el('em');
        const i = el('i');
        i.style.setProperty('--w', `${bar}%`);
        e.append(i, el('i'));
        d.append(e);
      }
      return d;
    };
    $('#tk-force').replaceChildren(
      row(
        'Purchases and sales',
        raw('strong', 'is-up', count(b)),
        raw('strong', 'is-down', count(s)),
        b + s ? Math.max(3, Math.min(97, (b / (b + s)) * 100)) : 50
      ),
      row('Volume', raw('strong', '', big(v)), el('span', '')),
      row('One trade, on average', raw('strong', '', b + s ? big(v / (b + s)) : '—'), el('span', ''))
    );
  }
  // ---------------- who made it, what they did with their tokens, and whether it left its launchpad ----------------
  /** [the letters on the chart, the words, the colour, above the candle?] */
  const DID = {
    sell: ['DS', 'Sold', 'down', 1],
    buy: ['DB', 'Bought', 'up', 0],
    send: ['DT', 'Sent to a wallet', '#F2C66B', 1],
    lock: ['DL', 'Locked', '#7FA8E8', 0],
    fort: ['DF', 'Put in the chests or the sale of Fort Wallet', '#7FA8E8', 0],
    burn: ['DX', 'Burned', '#FF9F6B', 0],
    pool: ['DP', 'Put in a market', '#5BC8C8', 0],
    unpool: ['DR', 'Took out of a market', 'down', 1],
    mint: ['DC', 'Made', '#A9B2BD', 0],
    get: ['DG', 'Received', '#A9B2BD', 0],
  };
  const paintOf = (k) => {
    const c = (DID[k] || DID.get)[2];
    return c === 'up' ? UP : c === 'down' ? DOWN : c;
  };
  const part = (n) => (!(n > 0) ? '0%' : n < 0.0001 ? '<0.01%' : `${(n * 100).toFixed(n >= 0.1 ? 0 : n >= 0.01 ? 1 : 2)}%`);
  const ago = (t) => {
    const s = el('span');
    s.append(raw('span', '', age(t)), ' ', el('span', '', 'ago'));
    return s;
  };
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const site = () => (st.tale && st.tale.explorer) || '';
  const link = (cls, t, path, what) => {
    const a = raw(site() ? 'a' : 'span', cls, t);
    if (site()) {
      a.href = `${site()}/${path}/${what}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    return a;
  };
  const walletLink = (a, cls = 'mono') => link(cls, short(a), C === 501 ? 'account' : 'address', a);
  let telling = null;
  function tale() {
    if (!telling)
      telling = api('GET', `/api/market/story/${AT}`)
        .then(
          (r) => {
            const was = st.tale;
            st.tale = r;
            if (was && !r.dev && was.dev) r.dev = was.dev;
            if (was && !r.pad && was.pad) r.pad = was.pad;
            facts();
            drawDev();
            marksOn();
            if (st.own) drawOwn();
          },
          () => {
            if (!st.tale)
              $('#tk-dev').replaceChildren(el('p', 'muted small', 'What its Dev did cannot be read right now. Try again in a moment.'));
          }
        )
        .finally(() => {
          telling = null;
        });
    return telling;
  }
  /** one line under the name of the token: what somebody who trades memecoins looks at first. Each group opens the page that says more */
  function facts() {
    const t = st.tale;
    const o = st.own;
    const box = $('#tk-facts');
    const G = [];
    const group = (go, name, items) => {
      const b = el('button', 'tt-fact');
      b.type = 'button';
      b.dataset.go = go;
      if (name) b.append(name);
      for (const [k, v, c, more] of items) {
        const s = el('span', c || '');
        if (k) s.append(el('i', '', k));
        s.append(v instanceof Node ? v : raw('b', '', v));
        if (more) s.title = more;
        b.append(s);
      }
      G.push(b);
      return b;
    };
    const D = t && t.dev;
    if (st.head && st.head.dry) group('safety', null, [[null, el('b', '', 'Its market was emptied: nobody can sell'), 'is-down']]);
    if (D && D.a) {
      const l = [['Holds', part(D.holds), D.holds > 0.1 ? 'is-down' : D.holds > 0.05 ? 'is-warn' : '']];
      if (D.moves.length || D.whole) l.push(['Sold', part(D.sold), D.sold > 0 ? 'is-down' : 'is-up']);
      if (D.sent > 0) l.push(['Sent', part(D.sent), 'is-warn']);
      if (D.locked > 0) l.push(['Locked', part(D.locked), 'is-up']);
      if (D.burned > 0) l.push(['Burned', part(D.burned), 'is-up']);
      if (D.pulled > 0) l.push(['Took out of its market', part(D.pulled), 'is-down']);
      group('dev', raw('strong', '', 'Dev'), l);
    } else if (D && D.service)
      group('dev', raw('strong', '', 'Dev'), [[null, el('b', '', 'unknown: a service made it for somebody'), 'is-warn']]);
    const F = st.first;
    if (F && F.state === 'ok' && F.level !== 'clear') {
      const m = F.linked.n && F.linked.share >= F.born.share ? F.linked : F.born;
      const k = F.level === 'bundle' ? 'is-down' : 'is-warn';
      group(
        'first',
        el('strong', '', F.level === 'bundle' ? 'Bundle' : 'First seconds'),
        F.level === 'fast'
          ? [['Bought', part(Math.min(1, F.share)), k]]
          : [
              ['Wallets', raw('b', '', String(m.n)), k],
              ['Bought', part(Math.min(1, m.share)), k],
              ...(m.holds !== null ? [['Hold now', part(m.holds), m.holds > 0.02 ? k : '']] : []),
            ]
      );
    } else if (F && F.state === 'ok' && F.whole && F.n)
      group('first', el('strong', '', 'First seconds'), [[null, el('b', '', 'no bundle found'), 'is-up']]);
    if (o && o.list.length > 2) {
      const w = o.list.filter((x) => x.kind === 'wallet');
      group('holders', el('strong', '', 'Holders'), [
        ['Top 10', part(o.top), o.top > 0.5 ? 'is-down' : o.top > 0.3 ? 'is-warn' : 'is-up'],
        ...(w[0] ? [['The largest', part(w[0].share), w[0].share > 0.1 ? 'is-warn' : '']] : []),
      ]);
    } else if (t && t.top > 0) group('holders', el('strong', '', 'Holders'), [['Top 10, markets included', part(t.top)]]);
    const p = t && t.pad;
    if (p && p.direct)
      group('about', raw('strong', '', p.name || ''), [[null, el('b', '', 'no migration: a real market since its birth')]]);
    else if (p) {
      const name = p.name ? raw('strong', '', p.name) : el('strong', '', 'Launchpad');
      const l = [];
      if (p.moved) {
        l.push(['Migrated', p.at ? ago(p.at) : el('b', '', 'yes'), 'is-up']);
        if (p.cap) l.push(['at', big(p.cap)]);
      } else {
        const bar = el('em', 'tt-curve');
        const i = el('i');
        i.style.setProperty('--w', `${Math.round((p.progress || 0) * 100)}%`);
        bar.append(i);
        const v = el('span');
        v.append(bar, raw('b', '', `${((p.progress || 0) * 100).toFixed(p.progress >= 0.1 ? 0 : 1)}%`));
        l.push(['Not migrated yet', v, 'is-warn']);
        if (p.goal) l.push(['Migrates at', big(p.goal)]);
      }
      if (p.avg)
        l.push([
          'Average migration',
          big(p.avg.cap),
          '',
          `${word('Average value of the last tokens of this launchpad when they migrated')}: ${p.avg.n}`,
        ]);
      group('about', name, l);
    }
    if (t && t.paid !== null && t.paid !== undefined)
      group('about', null, [['Page on DexScreener', el('b', '', t.paid ? 'paid' : 'not paid'), t.paid ? 'is-up' : '']]);
    box.hidden = !G.length;
    const x = box.scrollLeft;
    box.replaceChildren(...G);
    box.scrollLeft = x;
    drawPad();
  }
  $('#tk-facts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (!b) return;
    pane(b.dataset.go);
    if (small()) $('#tk-tabs').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  function drawDev() {
    const box = $('#tk-dev');
    const D = st.tale && st.tale.dev;
    const said = (m) => {
      box.className = '';
      box.replaceChildren(el('p', 'muted small', m));
    };
    if (!D) {
      said('Nobody knows who made this token: nothing says it on this network.');
      return;
    }
    if (!D.a) {
      said('A service made this token for somebody, and nothing says for whom. Its Dev is unknown.');
      return;
    }
    const sym = st.head ? st.head.symbol : '';
    box.className = 'tt-dev';
    const l = el('div', 'tt-dev-l');
    const sum = el('p', 'tt-dev-say');
    const all = D.bought + D.got;
    const had = all > 0 || D.moves.length > 0;
    sum.append(
      el(
        'strong',
        D.sold > 0 || D.pulled > 0 ? 'is-down' : D.moves.length || D.whole ? 'is-up' : '',
        D.pulled > 0
          ? 'The Dev took tokens out of the market.'
          : D.sold > 0 && D.holds < 0.0005 && D.sold > all * 0.8
            ? 'The Dev sold everything.'
            : D.sold > 0
              ? 'The Dev sold a part.'
              : D.moves.length || D.whole
                ? had
                  ? 'The Dev has not sold anything.'
                  : 'The Dev never had any of these tokens in this wallet.'
                : 'What this wallet did cannot be read right now.'
      )
    );
    if (D.sent > 0)
      sum.append(
        ' ',
        el(
          'span',
          '',
          D.sentTo === 1 ? 'Tokens went to another wallet, which can sell them.' : 'Tokens went to other wallets, which can sell them.'
        )
      );
    const dl = el('dl', 'tt-own-l');
    const add = (k, v, c = '') => {
      const d = el('div');
      const b = el('dd', c);
      b.append(v instanceof Node ? v : raw('span', '', v));
      d.append(el('dt', '', k), b);
      dl.append(d);
    };
    const both = (...x) => {
      const s = el('span');
      s.append(...x.flatMap((y, i) => (i ? [' · ', y] : [y])));
      return s;
    };
    add('Wallet', walletLink(D.a));
    if (D.made) add('Made this token', ago(D.made));
    add('Holds now', part(D.holds), D.holds > 0.1 ? 'is-down' : '');
    if (D.bought > 0) add('Bought', part(D.bought));
    if (D.got > 0) add('Received', part(D.got));
    if (D.moves.length || D.whole)
      add(
        'Sold',
        D.sold > 0 && D.soldUsd ? both(raw('span', '', part(D.sold)), raw('span', '', big(D.soldUsd))) : part(D.sold),
        D.sold > 0 ? 'is-down' : ''
      );
    if (D.lastSold) add('Last sale', ago(D.lastSold));
    if (D.sent > 0) {
      add(
        D.sentTo === 1 ? 'Sent to one wallet' : 'Sent to other wallets',
        D.sentTo > 1 ? both(raw('span', '', part(D.sent)), raw('span', '', `× ${D.sentTo}`)) : part(D.sent),
        'is-warn'
      );
      if (D.sentHold !== null) add('What they still hold', part(D.sentHold));
    }
    if (D.locked > 0) add('Locked', part(D.locked), 'is-up');
    if (D.fort > 0) add('In the chests or the sale', part(D.fort));
    if (D.burned > 0) add('Burned', part(D.burned), 'is-up');
    if (D.pooled > 0) add('Put in a market', part(D.pooled));
    if (D.pulled > 0) add('Took out of a market', part(D.pulled), 'is-down');
    l.append(sum, dl);
    if (!D.whole) l.append(el('p', 'muted small', 'Only its last moves are read here.'));
    const u = el('ol', 'tt-moves');
    for (const m of D.moves) {
      const [tag_, name] = DID[m.k] || DID.get;
      const li = el('li');
      const b = raw('i', 'tt-tag', tag_);
      b.style.background = paintOf(m.k);
      const who =
        m.who && !['burn', 'mint'].includes(m.k) && m.k !== 'buy' && m.k !== 'sell' ? walletLink(m.who, 'mono small') : el('span');
      const when = link('small muted', age(m.at), 'tx', m.hash);
      when.title = new Date(m.at).toLocaleString(lang);
      li.append(
        b,
        el('span', '', name),
        raw('span', 'tt-m-n', `${big(m.n, '')} ${sym}`),
        raw('span', '', part(m.share)),
        raw('span', '', m.usd ? big(m.usd) : '—'),
        who,
        when
      );
      u.append(li);
    }
    if (!D.moves.length)
      u.append(
        el(
          'li',
          'muted small',
          D.whole ? 'No move of this token from or to this wallet.' : 'What this wallet did cannot be read right now.'
        )
      );
    box.replaceChildren(l, u);
  }
  /** the launchpad, with the rest of what one knows about the token */
  function drawPad() {
    const p = st.tale && st.tale.pad;
    const box = $('#tk-pad');
    box.hidden = !p;
    if (!p) return;
    $('#tk-tab-about').hidden = false;
    const dl = el('dl', 'tt-own-l');
    const add = (k, v, c = '') => {
      const d = el('div');
      const b = el('dd', c);
      b.append(v instanceof Node ? v : raw('span', '', v));
      d.append(el('dt', '', k), b);
      dl.append(d);
    };
    if (p.name) add('Born on', p.name);
    if (p.direct) add('Migration', el('span', '', 'None: it was in a real market from the start'));
    else {
      add('Migrated to a real market', el('span', '', p.moved ? 'Yes' : 'Not yet'), p.moved ? 'is-up' : 'is-warn');
      if (!p.moved && p.progress !== null) add('How far it is', `${(p.progress * 100).toFixed(1)}%`);
      if (p.at) add('When', new Date(p.at).toLocaleString(lang));
      if (p.cap) add('Market cap at its migration', big(p.cap));
      if (p.goal) add('Market cap where it migrates', big(p.goal));
      if (p.avg) {
        add('Average market cap at migration', big(p.avg.cap));
        add('Tokens in this average', String(p.avg.n));
      }
    }
    box.replaceChildren(
      el('h2', '', 'Launchpad and migration'),
      dl,
      ...(p.direct
        ? []
        : [
            el(
              'p',
              'muted small',
              'On this launchpad a token begins on a curve. When enough of it is bought, it migrates: its liquidity goes to a real market. The average is made of the tokens that we saw migrate, without the tenth at each end.'
            ),
          ])
    );
  }
  /** on the chart: each move of the Dev, the moment of the migration, or the value where it happens */
  function marksOn() {
    const b = $('#tk-marks');
    b.setAttribute('aria-pressed', String(st.marks));
    if (!pro) return;
    const t = st.tale;
    if (!t || !st.marks) {
      pro.notes({});
      return;
    }
    const D = t.dev;
    const p = t.pad;
    const marks = ((D && D.moves) || [])
      .filter((m) => DID[m.k] && m.at)
      .map((m) => ({ at: m.at / 1000, tag: DID[m.k][0], color: paintOf(m.k), above: DID[m.k][3], m }));
    const flags =
      p && p.moved && p.at ? [{ at: p.at / 1000, label: `${word('Migrated')}${p.cap ? `  ${big(p.cap)}` : ''}`, color: '#C792EA' }] : [];
    const goal = p && !p.direct && !p.moved ? p.goal || (p.avg && p.avg.cap) : null;
    const h = st.head;
    const levels = [];
    if (goal && h && h.cap > 0)
      levels.push({ price: (goal / h.cap) * h.usd, label: `${word('Migration')} ≈ ${big(goal)}`, color: '#C792EA' });
    else if (p && p.avg && p.moved && h && h.cap > 0)
      levels.push({ price: (p.avg.cap / h.cap) * h.usd, label: `${word('Average migration')} ${big(p.avg.cap)}`, color: '#8F98A4' });
    pro.notes({ marks, flags, levels });
  }
  $('#tk-marks').addEventListener('click', () => {
    st.marks = !st.marks;
    keepView();
    marksOn();
  });
  /** the card of a mark, when one points at it */
  const noteOf = (l) => {
    const u = el('ul');
    for (const x of l.slice(0, 5)) {
      const { m } = x;
      const li = el('li');
      const b = raw('i', 'tt-tag', x.tag);
      b.style.background = x.color;
      const w = el('div');
      const a = el('p');
      a.append(
        raw('strong', '', 'Dev'),
        ' ',
        el('span', '', DID[m.k][1]),
        ' ',
        raw('span', '', part(m.share)),
        ...(m.usd ? [' · ', raw('span', '', big(m.usd))] : [])
      );
      w.append(
        a,
        raw(
          'p',
          'muted',
          `${big(m.n, '')} ${st.head ? st.head.symbol : ''} · ${new Date(m.at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })}`
        )
      );
      li.append(b, w);
      u.append(li);
    }
    return u;
  };

  // ---------------- its first seconds: who bought before everybody, and whether these wallets are one person ----------------
  let opening = null;
  function opened(k = 0) {
    if (opening && !k) return;
    opening = api('GET', `/api/market/opening/${AT}`).then(
      (r) => {
        st.first = r;
        drawFirst();
        facts();
        if (r.state === 'reading' && k < 12) setTimeout(() => opened(k + 1), 4000);
      },
      () => {
        st.first = { state: 'unread' };
        drawFirst();
      }
    );
  }
  const TIED = {
    tx: 'One transaction bought for all of them.',
    payer: 'One wallet paid for their purchases.',
    fund: 'Their first coin came from the same wallet.',
    maker: 'The Dev paid them, or gave them the tokens.',
  };
  /** the sentence that one reads first: [colour, words] */
  function verdict(F) {
    return F.level === 'bundle'
      ? ['is-down', 'It looks like a bundle.']
      : F.level === 'some'
        ? ['is-warn', 'Some of the first wallets look like one person.']
        : F.level === 'fast'
          ? ['is-warn', 'A lot was bought in the first seconds.']
          : ['is-up', 'No bundle found in its first seconds.'];
  }
  function drawFirst() {
    const F = st.first;
    const box = $('#tk-first');
    const said = (m) => {
      box.className = '';
      box.replaceChildren(el('p', 'muted small', m));
    };
    if (!F || F.state === 'reading') {
      said('Reading who bought in its first seconds…');
      return;
    }
    if (F.state === 'fair') {
      box.className = '';
      const p = el('p', 'tt-dev-say');
      p.append(
        el('strong', 'is-up', 'Nobody was first: it opened at one price for everybody.'),
        ' ',
        el('span', '', `${F.n} wallets bought together, with ${F.sum} ETH.`),
        ' '
      );
      const a = el('a', '', 'See its opening');
      a.href = `${R.dataset.in ? '/app' : ''}${F.link}`;
      p.append(a);
      box.replaceChildren(p);
      return;
    }
    if (F.state === 'none') {
      said('Nobody has bought this token yet.');
      if (F.loops >= 5)
        box.replaceChildren(
          el(
            'p',
            'tt-dev-say',
            `Nobody has really bought this token so far. ${F.loops} transactions bought it and sold it in one go: they make it look busy, and nobody keeps anything.`
          )
        );
      return;
    }
    if (F.state === 'far') {
      said('We could not read back to its first second: it is too old, or it was traded too much.');
      return;
    }
    if (F.state !== 'ok') {
      said('Its first seconds cannot be read right now. Try again in a moment.');
      return;
    }
    box.className = 'tt-dev';
    const l = el('div', 'tt-dev-l');
    const say = el('p', 'tt-dev-say');
    const [c, t] = verdict(F);
    const big_ = F.linked.n && F.linked.share >= F.born.share ? F.linked : F.born;
    say.append(el('strong', c, t));
    const gone = big_.holds !== null && big_.n && big_.holds < big_.share * 0.05;
    if (F.level === 'bundle' || F.level === 'some') {
      say.append(
        ' ',
        el(
          'span',
          '',
          big_ === F.born
            ? 'These wallets bought in the very block where the token was born. Nobody could know it yet, but its Dev or robots that read every block.'
            : 'One person seems to be behind several of these wallets.'
        )
      );
      say.append(
        ' ',
        el(
          'span',
          gone ? '' : big_.holds > 0.02 ? 'is-down' : '',
          gone ? 'They no longer hold it: they sold, or sent it elsewhere.' : 'They still hold a part, and can sell it at any moment.'
        )
      );
    } else if (F.level === 'fast') say.append(' ', el('span', '', 'Nothing that we can see ties these wallets together.'));
    const dl = el('dl', 'tt-own-l');
    const add = (k, v, cl = '') => {
      const d = el('div');
      const b = el('dd', cl);
      b.append(v instanceof Node ? v : raw('span', '', v));
      d.append(el('dt', '', k), b);
      dl.append(d);
    };
    const three = (o) => `${o.n} · ${part(o.share)}`;
    add('First purchase', ago(F.at));
    add(`Wallets that bought in ${F.span} s`, `${F.whole ? '' : '≥ '}${F.n}`);
    add('What they bought', part(Math.min(1, F.share)), F.share > 0.3 ? 'is-warn' : '');
    if (F.holds !== null) add('What they hold today', part(F.holds), F.holds > 0.1 ? 'is-warn' : '');
    if (F.born.n) {
      add('In its very first block', three(F.born), F.born.share >= 0.1 ? 'is-down' : '');
      if (F.born.holds !== null) add('What those hold today', part(F.born.holds));
    }
    if (F.linked.n) {
      add('That look like one person', three(F.linked), F.linked.share >= 0.1 ? 'is-down' : 'is-warn');
      if (F.linked.holds !== null) add('What that person holds', part(F.linked.holds));
    }
    if (F.dev > 0) add('Bought by the Dev', part(F.dev), F.dev > 0.1 ? 'is-warn' : '');
    if (F.crumbs) add('Wallets that received crumbs', String(F.crumbs), 'is-warn');
    l.append(say, dl);
    const share = el('button', 'btn btn-neutral btn-sm tt-first-pic', 'Make a picture');
    share.type = 'button';
    share.addEventListener('click', async () => {
      share.disabled = true;
      try {
        await window.FWBubbles.picture(F, {
          symbol: st.head.sym || st.head.symbol || $('#tk-sym').textContent,
          url: `https://www.fortwallet.app/market/${NET}/${T}`,
        });
      } catch {
        /* the picture could not be drawn: the page says the same */
      }
      share.disabled = false;
    });
    l.append(share);
    if (F.g.length) {
      const u = el('ul', 'tt-tied');
      F.g.slice(0, 4).forEach((g, i) => {
        const li = el('li');
        li.append(raw('i', 'tt-tag', String.fromCharCode(65 + i)), el('span', '', g.why.map((w) => word(TIED[w])).join(' ')));
        if (g.by) li.append(' ', walletLink(g.by, 'mono small'));
        u.append(li);
      });
      l.append(u);
    }
    if (F.crumbs)
      l.append(el('p', 'small muted', 'Tiny amounts sent to many wallets make a token look popular: these people did not buy it.'));
    l.append(
      el(
        'p',
        'small muted',
        'A bundle: one person buys with many wallets before everybody, then sells to whoever arrives after. We cannot see everything: a wallet paid from an exchange looks like a stranger.'
      )
    );
    if (!F.paid) l.append(el('p', 'small muted', 'Who paid each wallet could not be read here.'));
    const u = el('ol', 'tt-moves tt-firsts');
    const top = el('li', 'tt-firsts-h');
    top.append(el('span', '', 'Wallet'), el('span'), el('span', '', 'Bought'), el('span', '', 'Holds'));
    u.append(top);
    for (const x of F.people) {
      const li = el('li');
      const tags = el('span', 'tt-firsts-t');
      if (x.g !== undefined && x.g < 4) tags.append(raw('i', 'tt-tag', String.fromCharCode(65 + x.g)));
      if (x.born) tags.append(el('span', 'tt-kind', 'first block'));
      if (x.fresh) tags.append(el('span', 'tt-kind', 'new wallet'));
      li.append(
        walletLink(x.w, 'mono small'),
        tags,
        raw('span', '', part(x.n)),
        raw('span', x.holds > 0 ? '' : 'muted', x.holds === null ? '—' : part(x.holds))
      );
      u.append(li);
    }
    const r = el('div', 'tt-first-b');
    box.replaceChildren(l, r, u);
    if (F.people.length > 1) window.FWBubbles.put(r, F, innerWidth < 760 ? 210 : 230);
  }

  // ---------------- who holds it ----------------
  const KINDS = { pool: 'Market', burned: 'Burned', locked: 'Locked', contract: 'Contract', wallet: 'Wallet' };
  let asked = null;
  function owners() {
    if (!asked)
      asked = api('GET', `/api/market/holders/${AT}`).then(
        (r) => {
          st.own = r;
          numbers();
          drawOwn();
          facts();
        },
        () => {
          asked = null;
          $('#tk-own').replaceChildren(el('p', 'muted small', 'Nobody knows who holds this token right now. Try again in a moment.'));
        }
      );
    return asked;
  }
  function drawOwn() {
    const r = st.own;
    const box = $('#tk-own');
    if (!r || !r.list.length) {
      box.replaceChildren(el('p', 'muted small', 'The public databases do not know this token yet.'));
      return;
    }
    const l = el('dl', 'tt-own-l');
    const add = (k, v, c = '') => {
      const d = el('div');
      d.append(el('dt', '', k), raw('dd', c, v));
      l.append(d);
    };
    if (r.count) add('Holders', count(r.count));
    const pie = el('div', 'tt-pie');
    for (const [v, c] of [
      [r.top, '#7FA8E8'],
      [r.pool, '#4FD18B'],
      [r.locked, '#F2C66B'],
      [r.burned, '#F0646B'],
    ])
      if (v > 0.004) {
        const i = el('i');
        i.style.setProperty('--w', `${Math.min(100, v * 100)}%`);
        i.style.background = c;
        pie.append(i);
      }
    l.append(pie);
    add('The 10 largest wallets', share(r.top), r.top > 0.5 ? 'is-down' : '');
    add('In its markets', share(r.pool));
    if (r.locked > 0) add('Locked', share(r.locked));
    if (r.burned > 0) add('Burned', share(r.burned));
    if (r.creator !== null && r.creator !== undefined) add('Its creator', share(r.creator), r.creator > 0.05 ? 'is-down' : '');
    const u = el('ol', 'tt-owners');
    for (const [i, x] of r.list.entries()) {
      const li = el('li');
      li.dataset.k = x.kind;
      li.style.setProperty('--w', `${Math.min(100, x.share * 100)}%`);
      const a = raw(r.explorer ? 'a' : 'span', 'mono', `${x.a.slice(0, 6)}…${x.a.slice(-4)}`);
      if (r.explorer) {
        a.href = `${r.explorer}/${C === 501 ? 'account' : 'address'}/${x.a}`;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      const dev = st.tale && st.tale.dev && st.tale.dev.a;
      li.append(
        raw('span', 'muted', String(i + 1)),
        a,
        dev && dev.toLowerCase() === x.a.toLowerCase()
          ? raw('span', 'tt-kind is-dev', 'Dev')
          : el(
              'span',
              'tt-kind',
              x.tag && x.kind === 'pool' ? x.tag : KINDS[x.kind === 'wallet' && x.contract ? 'contract' : x.kind] || KINDS.wallet
            ),
        raw('span', '', share(x.share)),
        raw('span', 'muted', st.head && st.head.cap ? big(st.head.cap * x.share) : '—')
      );
      u.append(li);
    }
    box.replaceChildren(l, u);
  }

  // ---------------- under the chart ----------------
  const newest = () => [...st.crowd.values()].sort((a, b) => b.at - a.at);
  function crowdList(fresh = new Set()) {
    const l = newest();
    const box = $('#tk-crowd');
    const now = st.head && st.head.usd;
    const top = $('#tk-crowd-top');
    const me = (M.info() || {}).me;
    top.replaceChildren();
    if (l.length) {
      const people = new Set(l.map((x) => x.name));
      const b = l.filter((x) => x.buy).length;
      const faces = el('span', 'mk-stack');
      for (const n of [...people].slice(0, 5)) faces.append(M.face(n, l.find((x) => x.name === n).photo));
      top.append(
        faces,
        el(
          'span',
          'small muted',
          people.size === 1 ? `1 person · ${b} bought · ${l.length - b} sold` : `${people.size} people · ${b} bought · ${l.length - b} sold`
        )
      );
    }
    if (!me || !me.open) {
      const j = el(IN ? 'button' : 'a', 'btn btn-neutral btn-sm', 'Show my trades here');
      if (IN) {
        j.type = 'button';
        j.addEventListener('click', M.askOpen);
      } else j.href = '/signup';
      top.append(j);
    }
    box.replaceChildren(
      ...(l.length
        ? l.slice(0, 80).map((x) => {
            const li = M.trade({ ...x, now }, { token: false, act: act(x) });
            if (fresh.has(x.id)) li.classList.add('is-in');
            return li;
          })
        : [el('li', 'muted small', 'Nobody here has shown a trade of this token in the last 30 days.')])
    );
  }
  const hhmm = (t) => {
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    return Date.now() - t < 86_400_000
      ? `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
      : d.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
  };
  const fits = (x) => (!st.side || (st.side === 'sell') === x.sell) && x.usd >= st.min;
  const whose = (x) =>
    [...st.crowd.values()].find((c) => c.buy !== x.sell && Math.abs(c.at - x.at) < 2500 && (!c.usd || Math.abs(c.usd / x.usd - 1) < 0.06));
  function line(x, fresh) {
    const li = el('li', `${x.sell ? 'is-sell' : 'is-buy'}${fresh ? ' is-in' : ''}`);
    const w = whose(x);
    const f = el('span', 'tt-who');
    if (w) {
      f.append(M.face(w.name, w.photo));
      f.title = w.name;
    }
    li.append(
      el('span', 'muted', hhmm(x.at)),
      Object.assign(el('span', 'tk-t'), { textContent: x.sell ? '▼' : '▲' }),
      el('span', '', big(x.usd)),
      el('span', 'tk-c-n', big(x.n, '')),
      el('span', '', price(x.px)),
      f
    );
    li.style.setProperty('--w', `${Math.min(100, Math.sqrt(x.usd / 2000) * 100).toFixed(0)}%`);
    return li;
  }
  function tape(list, first) {
    const box = $('#tk-tape');
    if (first) st.tape = list.slice();
    else st.tape = list.concat(st.tape).slice(0, 500);
    const rows = (first ? st.tape : list)
      .filter(fits)
      .slice(0, 200)
      .map((x) => line(x, !first));
    if (first) box.replaceChildren(...(rows.length ? rows : [el('li', 'muted', '—')]));
    else if (rows.length) {
      if (
        box.firstElementChild &&
        !box.firstElementChild.classList.contains('is-buy') &&
        !box.firstElementChild.classList.contains('is-sell')
      )
        box.replaceChildren();
      box.prepend(...rows);
    }
    while (box.childElementCount > 200) box.lastElementChild.remove();
  }
  $('#tk-sift').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.side !== undefined) st.side = b.dataset.side;
    else st.min = Number(b.dataset.min);
    for (const x of $('#tk-sift').querySelectorAll('button'))
      x.setAttribute('aria-pressed', String(x.dataset.side !== undefined ? x.dataset.side === st.side : Number(x.dataset.min) === st.min));
    $('#tk-tape').replaceChildren(
      ...st.tape
        .filter(fits)
        .slice(0, 200)
        .map((x) => line(x, false))
    );
    if (!$('#tk-tape').children.length) $('#tk-tape').append(el('li', 'muted', word('No trade like this in the last minutes.')));
  });
  /** the new trades go in the last candle, or begin the next one */
  function grow(list, usd) {
    if (!st.bars.length) return;
    const s = SECS[st.tf];
    let changed = false;
    const put = (t, p, v) => {
      const b = st.bars[st.bars.length - 1];
      const at = Math.floor(t / s) * s;
      if (at < b[0]) return;
      if (at === b[0]) {
        b[2] = Math.max(b[2], p);
        b[3] = Math.min(b[3], p);
        b[4] = p;
        b[5] += v;
      } else st.bars.push([at, b[4], Math.max(b[4], p), Math.min(b[4], p), p, v]);
      const n = st.bars[st.bars.length - 1];
      candles.update({ time: n[0] + off(), open: val(n[1]), high: val(n[2]), low: val(n[3]), close: val(n[4]) });
      volume.update(volOf(n));
      changed = true;
    };
    if (st.live) for (const x of [...list].reverse()) put(x.at / 1000, x.px, x.usd);
    else if (usd > 0) {
      const b = st.bars[st.bars.length - 1];
      if (Math.abs(usd / b[4] - 1) < 0.5 && usd !== b[4]) put(Math.max(b[0], Math.min(Date.now() / 1000, b[0] + s * 2)), usd, 0);
    }
    if (changed) {
      st.version += 1;
      legend(null);
      if (pro) pro.refresh();
    }
  }
  let polling = false;
  async function live() {
    if (polling || document.hidden) return;
    polling = true;
    try {
      const r = await api('GET', `/api/market/live/${AT}?since=${st.tapeAt}&crowd=${st.top}`);
      const first = !st.tapeAt;
      if (r.head) head({ ...r.head, usd: r.usd || r.head.usd });
      if (r.tape.length) {
        st.tapeAt = r.tape[0].at;
        tape(r.tape, first);
      } else if (first) tape([], true);
      if (!first) grow(r.tape, r.usd);
      const fresh = new Set(r.crowd.filter((x) => !st.crowd.has(x.id)).map((x) => x.id));
      for (const x of r.crowd) st.crowd.set(x.id, x);
      st.top = Math.max(st.top, r.top || 0);
      if (fresh.size) {
        st.fresh = fresh;
        st.version += 1;
        crowdList(fresh);
      }
    } catch {
      /* the next look */
    } finally {
      polling = false;
    }
  }

  // ---------------- one's own position ----------------
  async function position() {
    if (!IN) return;
    try {
      const r = await api('GET', `/api/market/mine/${AT}`);
      st.mine = r.trades;
      const p = r.position;
      st.avg = p && p.avg > 0 && p.qty > 0 ? p.avg : null;
      st.version += 1;
      drawAvg();
      const s = st.head ? st.head.symbol : '';
      const l = p
        ? [
            ['You hold', `${big(p.qty, '')} ${s}`],
            ['Worth now', p.value === null ? '—' : window.FW.usd(p.value)],
            ['Average price paid', price(p.avg)],
            [
              'Gain or loss',
              p.open === null
                ? '—'
                : `${p.open < 0 ? '−' : '+'}${window.FW.usd(Math.abs(p.open))}${p.openPct === null ? '' : ` (${pct(p.openPct * 100)})`}`,
              tone(p.open),
            ],
            [
              'Already taken',
              p.realized === null ? '—' : `${p.realized < 0 ? '−' : p.realized > 0 ? '+' : ''}${window.FW.usd(Math.abs(p.realized))}`,
              tone(p.realized),
            ],
          ]
        : [];
      $('#tk-mine').replaceChildren(
        ...(l.length
          ? l.map(([k, v, c]) => {
              const d = el('div');
              d.append(el('dt', '', k), raw('dd', c || '', v));
              return d;
            })
          : [el('p', 'muted', 'You have not traded this token in Fort Wallet with this wallet.')])
      );
      $('#tk-mylist').replaceChildren(
        ...[...r.trades]
          .reverse()
          .slice(0, 40)
          .map((x) => {
            const li = el('li', x.buy ? 'is-buy' : 'is-sell');
            li.append(
              el('span', 'mk-side', x.buy ? 'Bought' : 'Sold'),
              raw('span', '', `${big(x.n, '')} ${s}`),
              raw('span', 'muted', new Date(x.at).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' }))
            );
            return li;
          })
      );
    } catch {
      /* the rest of the page works without it */
    }
  }

  // ---------------- the form: beside the chart on a computer, from the bottom of the screen on a phone ----------------
  const panel = $('#tk-side');
  const veil = $('#tk-veil');
  const small = () => window.matchMedia('(max-width: 1020px)').matches;
  function side(on) {
    if (on && !small()) {
      panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    panel.classList.toggle('is-open', on);
    veil.hidden = !on;
    document.documentElement.classList.toggle('tk-locked', on);
  }
  const go = async (s) => {
    side(true);
    if (window.FW.quick) await window.FW.quick.side(s);
  };
  /** from the list, "Buy $25": the form with this amount, as soon as it is ready. One still checks and signs */ function prepare(
    usd,
    n = 0
  ) {
    const q = window.FW.quick;
    if (q && q.ready() && q.dollars(usd)) {
      if (small()) side(true);
      return;
    }
    if (n < 60) setTimeout(() => prepare(usd, n + 1), 500);
  }
  $('#dock-buy').addEventListener('click', () => go('buy'));
  $('#dock-sell').addEventListener('click', () => go('sell'));
  $('#tk-shut').addEventListener('click', () => side(false));
  veil.addEventListener('click', () => side(false));
  document.addEventListener('fw:trade', (e) => {
    const w = e.detail.what;
    if (w === 'away') {
      $('#tk-away').hidden = false;
      const t = $('#trade');
      if (t) t.hidden = true;
    }
    if (w === 'side') panel.dataset.side = e.detail.side;
    if (w === 'sent' || w === 'done') for (const s of [3, 9, 18, 35, 60]) setTimeout(position, s * 1000);
  });
  document.addEventListener('fw:check', (e) => {
    const r = e.detail;
    const b = $('#tk-mark');
    if (!r || !r.found || r.level === 'unknown') return;
    const word = r.word || r.level;
    b.hidden = false;
    b.dataset.word = word;
    $('#tk-markn').textContent = r.mark || '!';
    $('#tk-markw').textContent = r.stock
      ? 'stock token'
      : { ok: 'no trap found', warn: 'careful', danger: 'danger', trap: 'trap' }[word] || 'careful';
    $('#tk-arc').style.strokeDasharray = `${r.mark || 100} 100`;
  });
  const pane = (k) => {
    for (const b of $('#tk-tabs').children) b.setAttribute('aria-selected', String(b.dataset.pane === k));
    for (const p of R.querySelectorAll('.tk-pane')) p.hidden = p.id !== `pane-${k}`;
    if (k === 'holders') owners();
    if (k === 'first') opened();
    if (k === 'dev') tale();
  };
  $('#tk-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pane]');
    if (b) pane(b.dataset.pane);
  });
  $('#tk-mark').addEventListener('click', () => {
    pane('safety');
    if (small()) $('#tk-tabs').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  const bar = $('.tabbar');
  const under = () => {
    if (bar) R.style.setProperty('--bar', `${bar.offsetHeight}px`);
  };
  under();
  window.addEventListener('resize', under); // the two buttons stand on the bar of the wallet
  const press = () => {
    for (const b of $('#tk-frames').children) b.setAttribute('aria-pressed', String(b.dataset.tf === st.tf));
    for (const b of $('#tk-unit').children) b.setAttribute('aria-pressed', String(b.dataset.unit === st.unit));
    $('#tk-show').value = st.show;
  };
  press();
  const frameTo = (tf) => {
    if (!SECS[tf] || tf === st.tf) return;
    st.tf = tf;
    keepView();
    press();
    st.bars = [];
    st.whole = false;
    chart.timeScale().applyOptions({ secondsVisible: st.tf === '15s', timeVisible: st.tf !== '1d' });
    load();
  };
  $('#tk-frames').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tf]');
    if (b) frameTo(b.dataset.tf);
  });
  $('#tk-unit').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unit]');
    if (!b || b.dataset.unit === st.unit) return;
    st.unit = b.dataset.unit;
    keepView();
    press();
    paint();
  });
  $('#tk-show').addEventListener('change', (e) => {
    st.show = e.target.value;
    keepView();
    st.version += 1;
  });
  $('#tk-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(T);
      window.FW.toast('Address copied', true);
    } catch {
      window.prompt('Address', T);
    }
  });
  $('#tk-share').addEventListener('click', () => {
    const x = st.head;
    if (!x) return;
    const n = x.symbol;
    /* no dollar sign before a name in a post: X would show the price of another token with the same one (FORT is also Forta) */ const u =
      new URL('https://x.com/intent/post');
    u.searchParams.set(
      'text',
      `${n} on ${(M.chainOf(C) || {}).name || ''}: ${price(x.usd)}, ${pct(x.change.h24)} in 24 hours. Live chart, and who bought it:`
    );
    u.searchParams.set('url', `https://www.fortwallet.app/market/${AT}`);
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });
  const star = $('#tk-star');
  star.addEventListener('click', async () => {
    const on = star.getAttribute('aria-pressed') !== 'true';
    star.setAttribute('aria-pressed', String(on));
    try {
      await api('POST', '/api/market/star', { net: NET, token: T, on });
    } catch (e) {
      star.setAttribute('aria-pressed', String(!on));
      err(e.message);
    }
  });
  M.search($('#tk-q'), $('#mk-found'));

  // ---------------- the tools of the chart, and the parts of the desk ----------------
  async function tell(p) {
    const x = st.head;
    if (!IN || !x || !(p > 0)) return;
    try {
      await api('POST', '/api/alerts', { chainId: C, token: T, symbol: x.symbol, target: p, dir: p > x.usd ? 'above' : 'below' });
      window.FW.toast(`${word('We will tell you at')} ${price(p)}`, true);
    } catch (e) {
      err(e.message);
    }
  }
  pro = window.FWPro.attach({
    LC,
    chart,
    main: candles,
    vol: volume,
    box: $('#tk-canvas'),
    plot,
    card: $('#tt-chart'),
    bar: $('#fc-acts'),
    rail: $('#fc-rail'),
    bars: () => st.bars,
    k: () => st.k,
    off,
    step: () => SECS[st.tf],
    say: (p, d) => say(p * st.k, d),
    space: 'token',
    market: AT.toLowerCase(),
    alert: IN ? tell : null,
    note: noteOf,
    frame: (i) => {
      const l = [...$('#tk-frames').children].filter((b) => !b.hidden);
      if (l[i]) frameTo(l[i].dataset.tf);
    },
    repaint: () => {
      UP = pro.colors.up;
      DOWN = pro.colors.down;
      paint();
      marksOn();
      drawDev();
    },
    title: () => {
      const x = st.head || { symbol: '', usd: 0, change: {} };
      return {
        name: x.symbol,
        price: price(x.usd),
        change: pct(x.change.h24),
        up: x.change.h24 >= 0,
        sub: `${(M.chainOf(C) || {}).name || ''}   ${st.tf}   ${word('Market cap')} ${big(x.cap)}`,
        file:
          String(x.symbol)
            .replace(/[^A-Za-z0-9]/g, '')
            .toLowerCase() || 'chart',
        text: `${x.symbol} ${price(x.usd)}`,
        url: `https://www.fortwallet.app/market/${AT}`,
      };
    },
    over: async (g, x0, y0, f) => {
      for (const b of made.values()) {
        const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(b.style.transform);
        const i = b.querySelector('img');
        if (!m) continue;
        const x = x0 + Number(m[1]) * f;
        const y = y0 + Number(m[2]) * f;
        const r = 15 * f;
        g.save();
        g.beginPath();
        g.arc(x, y, r + 2.5 * f, 0, 7);
        g.fillStyle = b.classList.contains('is-buy') ? UP : DOWN;
        g.fill();
        g.beginPath();
        g.arc(x, y, r, 0, 7);
        g.clip();
        g.fillStyle = '#1D232A';
        g.fill();
        if (i && i.complete && i.naturalWidth) g.drawImage(i, x - r, y - r, r * 2, r * 2);
        else {
          g.fillStyle = '#E8EAED';
          g.font = `700 ${Math.round(15 * f)}px system-ui`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText((b.textContent || '?').slice(0, 1), x, y + f);
        }
        g.restore();
      }
    },
  });
  UP = pro.colors.up;
  DOWN = pro.colors.down;
  const LOW = 'fw-desk-low';
  const pull = $('#tt-pull');
  const low = (h) => {
    const n = Math.round(Math.max(120, Math.min(window.innerHeight * 0.62, h)));
    R.style.setProperty('--low', `${n}px`);
    return n;
  };
  try {
    const h = Number(localStorage.getItem(LOW));
    if (h > 0) low(h);
  } catch {
    /* private mode */
  }
  const keepLow = (h) => {
    try {
      localStorage.setItem(LOW, String(h));
    } catch {
      /* private mode */
    }
  };
  const lowNow = () => $('.tt-low').getBoundingClientRect().height;
  pull.addEventListener('pointerdown', (e) => {
    const y0 = e.clientY;
    const h0 = lowNow();
    pull.setPointerCapture(e.pointerId);
    pull.classList.add('is-on');
    const move = (x) => low(h0 + y0 - x.clientY);
    const end = () => {
      pull.classList.remove('is-on');
      pull.removeEventListener('pointermove', move);
      keepLow(Math.round(lowNow()));
    };
    pull.addEventListener('pointermove', move);
    pull.addEventListener('pointerup', end, { once: true });
    pull.addEventListener('pointercancel', end, { once: true });
  });
  pull.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      keepLow(low(lowNow() + (e.key === 'ArrowUp' ? 24 : -24)));
    }
  });
  pull.addEventListener('dblclick', () => keepLow(low(300)));
  const above = () => R.style.setProperty('--over', `${Math.round($('#tt-grid').getBoundingClientRect().top + window.scrollY)}px`);
  above();
  new ResizeObserver(above).observe($('.tt-head'));

  (async () => {
    try {
      const [, r] = await Promise.all([M.start(), api('GET', `/api/market/token/${AT}`)]);
      st.live = r.live;
      for (const x of r.crowd) {
        st.crowd.set(x.id, x);
        st.top = Math.max(st.top, x.id);
      }
      star.setAttribute('aria-pressed', String(r.starred));
      if (IN)
        api('GET', '/api/people')
          .then((p) => {
            for (const f of p.following) st.fans.add(f.name);
            crowdList();
          })
          .catch(() => {});
      if (!st.live && st.tf === '15s') {
        st.tf = '1m';
        press();
      }
      for (const b of $('#tk-frames').children) if (b.dataset.tf === '15s') b.hidden = !st.live;
      $('#tk-logo').replaceChildren(M.logo(C, T, (r.head || {}).symbol || '?', 'tk-pic'), M.badge(C));
      M.first(() => {
        crowdList();
        st.version += 1;
      });
      if (!r.head) {
        $('#tk-sym').textContent = `${T.slice(0, 6)}…${T.slice(-4)}`;
        $('#tk-usd').textContent = '—';
        $('#tk-wait').textContent = 'We found no market for this token: nobody trades it, or not yet.';
        crowdList();
        R.dataset.ready = '1';
        return;
      }
      head(r.head, true);
      if (r.own) $('#tk-sym').after(el('span', 'stamp stamp-safe', 'ours'));
      crowdList();
      await Promise.all([load(), live(), position()]);
      R.dataset.ready = '1';
      owners();
      tale();
      opened();
      setInterval(() => {
        if (!document.hidden) tale();
      }, 45_000);
      const want = Number(new URLSearchParams(location.search).get('buy'));
      if (IN && want > 0 && want <= 100_000) prepare(want);
      if (st.focus && st.crowd.has(st.focus)) showOne(st.focus);
      FW.every(live, st.live ? 2500 : 6000);
      FW.every(() => load(true), 45_000);
      FW.every(() => position(), 60_000);
    } catch (e) {
      err(e.message);
      $('#tk-wait').textContent = '';
      R.dataset.ready = '1';
    }
  })();
  /** a trade that a link points at (?t=): the chart goes there and opens its card */
  function showOne(id) {
    const x = st.crowd.get(id);
    const i = indexOf(x.at / 1000);
    if (i < 0) return;
    const half = Math.max(20, plot.clientWidth / 9 / 2);
    chart
      .timeScale()
      .setVisibleLogicalRange({ from: i - half * 1.3, to: Math.max(i + half * 0.7, Math.min(st.bars.length + 4, i + half)) });
    setTimeout(() => {
      const b = [...made.values()].find((m) => m.list.some((y) => y.id === id));
      if (b) open(b.list, b);
    }, 350);
  }
})();
