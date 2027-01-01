'use strict';
// What the desk (perps.js) and the bots (perpbots.js) of Fort Perps share: the questions to Hyperliquid, the band of the exchange, the windows, the country and the risks, a position drawn as a
// road from its stop to its target, and the chart.
(function () {
  const FW = window.FW;
  const P = window.FWPerp;
  const R = document.querySelector('.px');
  const $ = (s, r = document) => r.querySelector(s);
  const word = (x) => (window.FW_T ? window.FW_T(x) : x);
  const API = R.dataset.api;
  const LANG = document.documentElement.lang || 'en';
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  };
  const raw = (tag, cls, text) => {
    const e = el(tag, cls, text);
    e.translate = false;
    return e;
  };
  const btn = (text, cls, go) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (go) b.addEventListener('click', go);
    return b;
  };
  const usd = (n, d = 2) =>
    Number.isFinite(n)
      ? `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`
      : '—';
  const signed = (n, d = 2) => (n > 0 ? `+${usd(n, d)}` : usd(n, d));
  const pct = (n, d = 1) => (Number.isFinite(n) ? `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(d)}%` : '—');
  const tone = (n) => (n > 0 ? 'is-up' : n < 0 ? 'is-down' : '');
  const when = (t) => new Date(t).toLocaleString(LANG, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  /** the number that somebody typed, or NaN. A comma is a dot */ const read = (i) => {
    const s = String(i.value || '')
      .trim()
      .replace(/\s/g, '')
      .replace(',', '.');
    return /^\d*\.?\d+$|^\d+\.$/.test(s) ? Number(s) : NaN;
  };

  // ---- Hyperliquid, asked from here ----
  const LOST = 'Hyperliquid does not answer. Check your internet, then try again.';
  async function post(where, body, ms = 12_000) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms);
    try {
      const r = await fetch(API + where, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: c.signal,
      });
      if (r.status === 429)
        throw Object.assign(new Error('Hyperliquid is busy. Wait a few seconds, then try again.'), { plain: true, busy: true });
      if (!r.ok) throw Object.assign(new Error(LOST), { plain: true, unsure: r.status >= 500 });
      return await r.json();
    } catch (e) {
      if (e.plain) throw e;
      throw Object.assign(new Error(LOST), { unsure: true });
    } finally {
      clearTimeout(t);
    }
  }
  const info = async (body) => {
    for (let i = 0; ; i += 1) {
      try {
        return await post('/info', body);
      } catch (e) {
        if (i === 2) throw e;
        await new Promise((ok) => {
          setTimeout(ok, 500 * (i + 1));
        });
      }
    }
  };
  /** candles of a coin, the oldest first. The last one is the one being drawn */ const STEP = {
    '1m': 60_000,
    '5m': 300_000,
    '15m': 900_000,
    '1h': 3_600_000,
    '4h': 14_400_000,
    '1d': 86_400_000,
    '1w': 604_800_000,
  };
  /** end: up to this moment, for what is further in the past */ const candles = async (coin, tf, n, end = 0) => {
    const t = end || Date.now();
    const r = await info({
      type: 'candleSnapshot',
      req: { coin, interval: tf, startTime: Math.max(0, Math.floor(t / STEP[tf]) * STEP[tf] - n * STEP[tf]), endTime: end || t + STEP[tf] },
    });
    if (!Array.isArray(r)) throw new Error('This chart cannot be read right now.');
    return r
      .map(P.candle)
      .filter((k) => k.c > 0)
      .sort((a, b) => a.t - b.t);
  };

  // ---- the pictures of the coins ----
  function ico(coin, small = true) {
    const s = raw('span', `px-ico${small ? ' px-ico-s' : ''}`);
    s.setAttribute('aria-hidden', 'true');
    const n = coin.replace(/^k(?=[A-Z])/, '');
    s.textContent = n.slice(0, 4);
    const i = el('img');
    i.alt = '';
    i.loading = 'lazy';
    i.decoding = 'async';
    let k = 0;
    i.addEventListener('error', () => {
      k += 1;
      if (k === 1 && n !== coin) i.src = `https://app.hyperliquid.xyz/coins/${encodeURIComponent(n)}.svg`;
      else i.remove();
    });
    i.addEventListener('load', () => {
      s.classList.add('is-pic');
      if (s.firstChild.nodeType === 3) s.firstChild.remove();
    });
    s.dataset.c = n;
    i.src = `https://app.hyperliquid.xyz/coins/${encodeURIComponent(coin)}.svg`;
    s.append(i);
    return s;
  }

  // ---- the band of the exchange ----
  const box = $('#px-tape-in');
  let laid = '';
  /** list: [[coin, price, change in %]]. The same names in the same order: only the numbers change, and the band goes on running */
  function tape(list, href) {
    const names = list.map((x) => x[0]).join();
    const put = (a, [c, p, ch]) => {
      a.children[1].textContent = p;
      const i = a.children[2];
      i.textContent = ch === null ? '' : `${ch > 0 ? '▲' : ch < 0 ? '▼' : ''}${Math.abs(ch).toFixed(1)}%`;
      i.className = tone(ch);
      void c;
    };
    if (names !== laid) {
      laid = names;
      const one = () =>
        list.map((x) => {
          const a = el('a');
          a.href = href(x[0]);
          a.tabIndex = -1;
          a.dataset.coin = x[0];
          a.append(el('b', '', x[0]), el('span'), el('i'));
          put(a, x);
          return a;
        });
      box.replaceChildren(...one(), ...one());
      box.style.setProperty('--t', `${Math.round(box.scrollWidth / 2 / 62)}s`);
      box.classList.add('is-on');
      return;
    }
    const n = list.length;
    [...box.children].forEach((a, i) => put(a, list[i % n]));
  }

  // ---- windows ----
  const open = (id) => {
    const d = document.getElementById(id);
    if (!d.open) d.showModal();
    return d;
  };
  const shut = (d) => {
    if (!d.dataset.busy) d.close();
  };
  for (const d of document.querySelectorAll('.px-dlg')) {
    d.addEventListener('click', (e) => {
      if (e.target === d || e.target.closest('[data-shut]')) shut(d);
    });
    d.addEventListener('cancel', (e) => {
      if (d.dataset.busy) e.preventDefault();
    });
  }
  /** a button that works: the window stays open, and nothing is pressed twice */ async function work(form, go, words, f) {
    const d = form.closest('dialog');
    const old = [...go.childNodes];
    const say = (t) => go.replaceChildren(el('span', '', t));
    go.disabled = true;
    go.setAttribute('aria-busy', 'true');
    if (d) d.dataset.busy = '1';
    say(words);
    try {
      return await f(say);
    } finally {
      go.disabled = false;
      go.removeAttribute('aria-busy');
      if (d) delete d.dataset.busy;
      go.replaceChildren(...old);
    }
  }

  // ---- the country, then the risks ----
  const names = (() => {
    try {
      return new Intl.DisplayNames([LANG], { type: 'region' });
    } catch {
      return null;
    }
  })();
  const nameOf = (c) => {
    try {
      return (names && names.of(c)) || c;
    } catch {
      return c;
    }
  };
  const sorted = (l) => l.map((c) => [c, nameOf(c)]).sort((a, b) => a[1].localeCompare(b[1], LANG));
  /** what: 'hand' or 'bot'. cfg: the answer of /api/perps. It writes in the elements of views/perps.js (gate), and calls after(cfg) once everything is accepted */
  function gate(cfg, what, after) {
    const s = $('#pg-land');
    const no = $('#pg-no');
    const boxes = $('#pg-boxes');
    const go = $('#pg-go');
    const err = $('#pg-err');
    if (s.options.length < 2)
      s.append(
        ...sorted(cfg.lands).map(([c, n]) => {
          const o = raw('option', '', n);
          o.value = c;
          return o;
        })
      );
    s.value = cfg.land || '';
    $('#pg-list').textContent = sorted(cfg.closed[what])
      .map((x) => x[1])
      .join(', ');
    $('#pg-shut').hidden = !cfg.closed[what].length;
    const ticks = [...boxes.querySelectorAll('input')];
    const draw = () => {
      const chosen = !!cfg.land || cfg.owner;
      const ok = chosen && cfg.ok[what];
      no.hidden = !chosen || ok;
      if (!no.hidden) {
        const n = nameOf(cfg.blocked || cfg.land);
        no.textContent =
          what === 'bot' && cfg.level !== 'all'
            ? 'The bots with real money are not open to everyone yet. You can use them with paper money.'
            : what === 'bot'
              ? `Automatic bots with real money are not allowed in ${n}. You can use them with paper money.`
              : `Trading with real money is not allowed in ${n}. You can look at the prices, and use the bots with paper money.`;
      }
      boxes.hidden = !ok;
      go.hidden = !ok;
      go.disabled = !ok || !ticks.every((t) => t.checked);
    };
    s.onchange = async () => {
      err.textContent = '';
      if (!s.value) return;
      s.disabled = true;
      try {
        const r = await FW.api('POST', '/api/perps/land', { land: s.value });
        cfg.land = r.land;
        cfg.ok = r.ok;
        cfg.lev = r.lev;
        cfg.eu = r.eu;
        cfg.blocked = r.here || r.land;
      } catch (e) {
        err.textContent = e.message;
        s.value = cfg.land || '';
      }
      s.disabled = false;
      draw();
    };
    for (const t of ticks) t.onchange = draw;
    go.onclick = async () => {
      err.textContent = '';
      go.disabled = true;
      try {
        const r = await FW.api('POST', '/api/perps/accept', { what, ok: true });
        cfg.said = r.said;
        after(cfg);
      } catch (e) {
        err.textContent = e.message;
        draw();
      }
    };
    draw();
  }

  // ---- a position is a road: its stop on the left, its target on the right, and the price between them ----
  function road({ side, entry, stop, take, now, liq }) {
    const lo = stop || liq || entry * (1 - side * 0.1);
    const hi = take || entry + side * Math.max(Math.abs(entry - lo) * 2, side * (now - entry) * 1.25);
    const at = (x) => Math.min(100, Math.max(0, ((x - lo) / (hi - lo)) * 100));
    const a = at(entry);
    const p = at(now);
    const w = el('div', 'px-way');
    const l = el('span', 'px-way-l');
    const f = el('i');
    w.style.setProperty('--p', `${p}%`);
    w.style.setProperty('--c', side * (now - entry) >= 0 ? 'var(--ng)' : 'var(--nr)');
    const set = (e, x, y) => {
      e.style.setProperty('--a', `${x}%`);
      if (y !== undefined) e.style.setProperty('--w', `${y}%`);
      return e;
    };
    set(f, Math.min(a, p), Math.abs(p - a));
    l.append(f);
    const b = el('b');
    b.append(el('span', '', stop ? 'Stop' : 'No stop'), ' ', raw('span', '', stop ? P.px(stop) : ''));
    w.append(b);
    if (take) {
      const t = el('b', 'r');
      t.append(el('span', '', 'Target'), ' ', raw('span', '', P.px(take)));
      w.append(t);
    }
    const u = set(el('u'), Math.min(88, Math.max(12, a)));
    u.append(el('span', '', 'Entry'), ' ', raw('span', '', P.px(entry)));
    w.append(l, set(el('s'), a), u, el('em'));
    return w;
  }

  // ---- the chart ----
  const UP = '#4FD18B';
  const DOWN = '#F0646B';
  function chart(plot, more = {}) {
    const LC = window.LightweightCharts;
    const c = LC.createChart(plot, {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: 'rgba(0,0,0,0)' },
        textColor: '#8F98A4',
        fontFamily: "'Inter',system-ui,sans-serif",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: { vertLines: { color: 'rgba(58,65,75,.2)' }, horzLines: { color: 'rgba(58,65,75,.2)' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.2 } },
      timeScale: { borderVisible: false, timeVisible: true, rightOffset: 6, barSpacing: 7, minBarSpacing: 1 },
      crosshair: {
        mode: 0,
        vertLine: { color: '#5B6572', width: 1, style: 3, labelBackgroundColor: '#2A3038' },
        horzLine: { color: '#5B6572', width: 1, style: 3, labelBackgroundColor: '#2A3038' },
      },
      localization: { locale: LANG },
      handleScale: { axisPressedMouseMove: { price: false } },
      ...more,
    });
    const bars = c.addSeries(LC.CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      wickUpColor: UP,
      wickDownColor: DOWN,
      borderVisible: false,
      priceLineStyle: 2,
      priceFormat: { type: 'custom', minMove: 1e-8, formatter: (v) => P.px(v) },
    });
    const vol = c.addSeries(LC.HistogramSeries, {
      priceScaleId: 'vol',
      lastValueVisible: false,
      priceLineVisible: false,
      priceFormat: { type: 'custom', minMove: 0.01, formatter: (v) => P.big(v).slice(1) },
    });
    c.priceScale('vol').applyOptions({ scaleMargins: { top: 0.86, bottom: 0 }, visible: false });
    const zone = new Date().getTimezoneOffset() * 60;
    const T = (t) => Math.floor(t / 1000) - zone;
    /* the library writes hours of London: these are those of the reader */ const bar = (k) => ({
      time: T(k.t),
      open: k.o,
      high: k.h,
      low: k.l,
      close: k.c,
    });
    const col = (k) => ({ time: T(k.t), value: k.v * k.c, color: `${k.c >= k.o ? self.UP : self.DOWN}52` });
    const lines = new Map();
    const seen = new Map();
    const self = { UP, DOWN };
    /* the stop and the target are part of the picture: the scale makes room for them, unless they are very far */ bars.applyOptions({
      autoscaleInfoProvider: (own) => {
        const r = own();
        if (r && r.priceRange && seen.size) {
          const { minValue: a, maxValue: b } = r.priceRange;
          for (const p of seen.values())
            if (p > a * 0.75 && p < b * 1.33) {
              r.priceRange.minValue = Math.min(r.priceRange.minValue, p);
              r.priceRange.maxValue = Math.max(r.priceRange.maxValue, p);
            }
        }
        return r;
      },
    });
    /** a line at a price, with a name. null takes it away */ const line = (name, price, color, title, style = 2) => {
      const o = lines.get(name);
      if (price > 0 && name !== 'liq') seen.set(name, price);
      else seen.delete(name);
      if (o) {
        if (price > 0) {
          o.applyOptions({ price, color, title: word(title), lineStyle: style });
          return;
        }
        bars.removePriceLine(o);
        lines.delete(name);
        return;
      }
      if (price > 0)
        lines.set(name, bars.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title: word(title) }));
    };
    return Object.assign(self, {
      chart: c,
      bars,
      vol,
      T,
      /** prices that the scale must show */ keep(l) {
        seen.clear();
        for (const [i, p] of l.entries()) if (p > 0) seen.set(i, p);
      },
      set(l) {
        bars.setData(l.map(bar));
        vol.setData(l.map(col));
      },
      add(k) {
        bars.update(bar(k));
        vol.update(col(k));
      },
      line,
      LC,
    });
  }

  // ---- the numbers of now, for the band and for the lists ----
  const K = ['coin', 'id', 'szDec', 'maxLev', 'mid', 'prev', 'volume', 'funding', 'open'];
  const M = { list: [], by: new Map(), at: 0 };
  const ears = [];
  const onMarkets = (f) => {
    ears.push(f);
    if (M.at) f(M);
  };
  async function markets() {
    const r = await FW.api('GET', '/api/perps/markets');
    M.list = r.list.map((x) => {
      const old = M.by.get(x[0]);
      /* what only the open line says stays */ return {
        ...(old && old.mark ? { mark: old.mark, oracle: old.oracle } : {}),
        ...Object.fromEntries(K.map((k, i) => [k, x[i]])),
      };
    });
    M.by = new Map(M.list.map((m) => [m.coin, m]));
    M.at = r.at;
    tape(
      M.list.slice(0, 40).map((m) => [m.coin, P.px(m.mid), P.change(m)]),
      (c) => (R.id === 'pb' ? `/app/perps?c=${c}` : `?c=${c}`)
    );
    for (const f of ears) f(M);
    return M;
  }
  const start = async (f) => {
    for (let i = 0; ; i += 1) {
      try {
        await markets();
        break;
      } catch (e) {
        if (i === 3) {
          f(e);
          break;
        }
        await new Promise((ok) => {
          setTimeout(ok, 1500);
        });
      }
    }
    FW.every(() => markets().catch(() => {}), 8000);
  };
  window.FWPerpUI = {
    R,
    $,
    el,
    raw,
    btn,
    word,
    usd,
    signed,
    pct,
    tone,
    when,
    read,
    post,
    info,
    candles,
    STEP,
    ico,
    tape,
    open,
    shut,
    work,
    gate,
    nameOf,
    road,
    chart,
    M,
    onMarkets,
    markets,
    start,
    LOST,
    API,
    LANG,
  };
})();
