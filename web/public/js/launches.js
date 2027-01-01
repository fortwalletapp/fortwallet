'use strict';
// The tokens launched with Fort Wallet, for anyone (/launch, lib/launch.js): the newest, those that move now, the most traded, the largest, those that open later, and the last purchases and sales as
// they happen. Every name and word was typed by a stranger: written as text only.
(function () {
  const FW = window.FW;
  const { $, api, usd } = FW;
  const L = window.FWLaunch;
  const box = $('#ln-grid');
  if (!box) return;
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
  let sort = 'new';
  let turn = 0;
  let all = [];
  let total = 0;
  const F = new Set();
  const IN = !!document.querySelector('a[href="/app/launch"]');
  const lang = document.documentElement.lang || undefined;
  let skew = 0;
  const now = () => Date.now() + skew;
  const day = (ms) => new Date(ms).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' });
  const early = (x) => !!x.fair && x.fair.state < 2;
  const href = (x) => `${IN ? '/app' : ''}/${early(x) ? 'launch' : 'market'}/${x.net}/${x.token.toLowerCase()}`;
  const pc = (n) => `${Number(Number(n).toFixed(2))}%`;
  const pad = (n) => String(n).padStart(2, '0');
  const count = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(s / 86_400);
    return `${d ? `${d}d ` : ''}${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  };
  const ICON = {
    kept: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
    calm: 'M12 3l7 3v5c0 4.500-3 8-7 10-4-2-7-5.500-7-10V6z',
    back: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.500 2-4.500 0 2 1 3 2 3 1.500 0 1.500-3 1-8.500z',
    whole: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12.500l2.500 2.500L16 9.500',
    opens: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
    one: 'M5 9h14M5 15h14',
  };
  const NS = 'http://www.w3.org/2000/svg';
  const icon = (k) => {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', ICON[k]);
    s.append(p);
    return s;
  };
  /** what one can filter by */
  const IS = {
    kept: (x) => x.share > 0 && x.until * 1000 > now(),
    calm: (x) => !!(x.opts && x.opts.calm > Math.max(x.opts.opens, 0)),
    back: (x) => !!(x.opts && x.opts.back),
    whole: (x) => !!x.opts && !x.opts.asides.length,
  };
  const badge = (k, text, cls = '') => {
    const s = el('span', `ln-bdg is-${k} ${cls}`);
    s.append(icon(k), el('span', '', text));
    return s;
  };
  /** four points that one knows: a day ago, six hours ago, an hour ago, now */
  function trend(m) {
    const p = (m || []).map((c) => (c === null || c === undefined || c <= -100 ? null : 1 / (1 + c / 100)));
    if (p.filter((x) => x !== null).length < 2) return null;
    const pts = [
      [0, p[0]],
      [66, p[1]],
      [92, p[2]],
      [100, 1],
    ].filter(([, v]) => v !== null && v !== undefined);
    const v = pts.map(([, y]) => y);
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${(27 - ((y - lo) / (hi - lo || 1)) * 24).toFixed(1)}`).join('');
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 100 30');
    s.setAttribute('preserveAspectRatio', 'none');
    s.setAttribute('class', `ln-trend ${v[v.length - 1] >= v[0] ? 'is-up' : 'is-down'}`);
    s.setAttribute('aria-hidden', 'true');
    const e = document.createElementNS(NS, 'path');
    e.setAttribute('d', d);
    s.append(e);
    return s;
  }
  function card(x) {
    const a = el('a', 'ln-tok');
    a.href = href(x);
    const later = x.opts && x.opts.opens * 1000 > now();
    const i = el('img', 'ln-tok-pic');
    i.alt = '';
    i.width = 64;
    i.height = 64;
    i.loading = 'lazy';
    i.src = FW.tokenUrl(x.chainId, x.token, x.symbol);
    const top = el('div', 'ln-tok-top');
    const id = el('div', 'ln-tok-id');
    id.append(raw('strong', '', x.symbol), raw('span', 'muted small', x.name));
    const c = el('div', 'ln-tok-cap');
    if (later) c.append(el('small', '', 'opens in'), raw('b', 'ln-count', count(x.opts.opens * 1000 - now())));
    else c.append(raw('b', '', L.big(x.cap)), raw('small', x.ch > 0 ? 'is-up' : x.ch < 0 ? 'is-down' : '', L.pct(x.ch)));
    if (later) c.lastChild.dataset.at = x.opts.opens * 1000;
    if (early(x)) {
      const at = x.fair.from * 1000 > now() ? [x.fair.from, 'begins in'] : x.fair.until * 1000 > now() ? [x.fair.until, 'opens in'] : null;
      c.replaceChildren(el('small', '', at ? at[1] : 'it can open'), raw('b', 'ln-count', at ? count(at[0] * 1000 - now()) : 'now'));
      if (at) c.lastChild.dataset.at = at[0] * 1000;
    }
    top.append(i, id, c);
    a.append(top);
    if (early(x)) {
      const p = el('p', 'small ln-tok-sum');
      p.append(
        raw('b', '', `${Number((Number(BigInt(x.fair.sum) / 10n ** 12n) / 1e6).toPrecision(3))} ETH`),
        ' ',
        el('span', 'muted', 'put in by'),
        ' ',
        raw('b', '', String(x.fair.people)),
        ' ',
        el('span', 'muted', x.fair.people === 1 ? 'wallet' : 'wallets')
      );
      a.append(p);
    }
    const t = later ? null : trend(x.moves);
    if (t) a.append(t);
    if (x.words) a.append(raw('p', 'small ln-tok-words', x.words));
    const b = el('div', 'ln-bdgs');
    if (x.fair) b.append(badge('one', early(x) ? 'One price for everybody' : 'Opened at one price'));
    if (IS.kept(x)) b.append(badge('kept', `Creator locked until ${day(x.until * 1000)}`));
    else if (x.share > 0) b.append(badge('kept', `Creator bought ${pc(x.share)}`, 'is-off'));
    if (IS.calm(x)) b.append(badge('calm', `${pc(x.opts.most / 100)} for one wallet at first`));
    if (IS.back(x)) b.append(badge('back', 'Buys itself back'));
    if (x.opts && x.opts.asides.length) b.append(badge('whole', `${pc(L.asideOf(x.opts) / 100)} set aside`, 'is-off'));
    a.append(b);
    const f = el('p', 'small muted ln-tok-by');
    f.append(raw('span', '', L.age(x.made, now())));
    if (x.tag && L.KINDS[x.tag]) f.append(' · ', el('span', '', L.KINDS[x.tag]));
    if (x.person) f.append(' · ', el('span', '', 'By'), ' ', raw('strong', '', x.person.name));
    if (x.vol > 0) f.append(' · ', el('span', '', 'traded in 24 h'), ' ', raw('span', '', L.big(x.vol)));
    a.append(f);
    return a;
  }
  let drawn = '';
  function draw() {
    const q = $('#ln-q').value.trim().toLowerCase();
    const l = all.filter(
      (x) =>
        (!q || x.symbol.toLowerCase().includes(q) || x.name.toLowerCase().includes(q) || x.token.toLowerCase() === q) &&
        [...F].every((k) => IS[k](x))
    );
    const s = JSON.stringify([sort, q, [...F], l.map((x) => [x.id, x.cap, x.ch, x.vol, x.fair && [x.fair.state, x.fair.sum]])]);
    if (s !== drawn) {
      drawn = s;
      const had = new Set([...box.children].map((c) => c.href));
      const first = !had.size;
      box.replaceChildren(
        ...l.map((x) => {
          const c = card(x);
          if (!first && sort === 'new' && !q && !F.size && !had.has(c.href)) c.classList.add('is-new');
          return c;
        })
      );
    }
    $('#ln-none').hidden = total > 0 || all.length > 0;
    $('#ln-idle').hidden = !total || all.length > 0;
    $('#ln-few').hidden = l.length > 0 || !all.length;
  }
  async function load(quiet) {
    const mine = (turn += 1);
    try {
      const r = await api('GET', `/api/launch/list?sort=${sort}`);
      if (mine !== turn) return;
      all = r.list;
      total = r.count;
      $('#ln-count').textContent = r.count ? `${r.count} launched here` : '';
      $('#ln-soon').textContent = r.soon || '';
      $('#ln-fair').textContent = r.fair || '';
      if (r.one) {
        $('#ln-tab-fair').hidden = false;
        $('#ln-one').hidden = false;
      }
      box.removeAttribute('aria-busy');
      $('#ln-error').textContent = '';
      draw();
    } catch (e) {
      if (mine === turn && !quiet) {
        box.removeAttribute('aria-busy');
        $('#ln-error').textContent = e.message;
      }
    }
    box.dataset.ready = '1';
  }
  $('#ln-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b || b.dataset.sort === sort) return;
    sort = b.dataset.sort;
    all = [];
    for (const x of $('#ln-tabs').children) x.setAttribute('aria-selected', String(x === b));
    load();
  });
  $('#ln-sift').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    if (F.has(b.dataset.f)) F.delete(b.dataset.f);
    else F.add(b.dataset.f);
    b.setAttribute('aria-pressed', String(F.has(b.dataset.f)));
    draw();
  });
  $('#ln-q').addEventListener('input', draw);

  // ---------------- what happens now ----------------
  const known = new Set();
  let once = false;
  async function pulse() {
    let r;
    try {
      r = await api('GET', '/api/launch/pulse');
    } catch {
      return;
    }
    skew = r.now - Date.now();
    const o = $('#ln-flow');
    const l = r.list.filter((x) => !known.has(x.k));
    for (const x of l) known.add(x.k);
    $('#ln-live').hidden = !known.size;
    $('#ln-addr').hidden = known.size > 0;
    if (!l.length) {
      for (const t of o.querySelectorAll('[data-at]')) t.textContent = L.age(Number(t.dataset.at), now());
      return;
    }
    o.prepend(
      ...l.slice(0, 8).map((x) => {
        const li = el('li', `${x.buy ? 'is-buy' : 'is-sell'}${once ? ' is-new' : ''}`);
        const a = el('a');
        a.href = href(x);
        const i = el('img');
        i.alt = '';
        i.width = 34;
        i.height = 34;
        i.src = FW.tokenUrl(x.chainId, x.token, x.symbol);
        const w = el('span');
        w.append(raw('strong', '', x.symbol), el('small', '', x.buy ? 'bought' : 'sold'));
        const v = el('span', 'n');
        v.append(raw('b', '', x.usd !== null ? usd(x.usd) : `${x.coins.toPrecision(3)} ETH`), raw('small', '', L.age(x.at, now())));
        v.lastChild.dataset.at = x.at;
        a.append(i, w, v);
        li.append(a);
        return li;
      })
    );
    while (o.children.length > 8) o.lastElementChild.remove();
    once = true;
    for (const t of o.querySelectorAll('[data-at]')) t.textContent = L.age(Number(t.dataset.at), now());
  }
  setInterval(() => {
    if (document.hidden) return;
    for (const t of document.querySelectorAll('.ln-count[data-at]')) {
      const left = Number(t.dataset.at) - now();
      t.textContent = count(left);
      if (left <= 0) {
        drawn = '';
        draw();
        break;
      }
    }
  }, 1000);
  load();
  pulse();
  FW.every(() => load(true), 15_000);
  FW.every(() => pulse(), 5000);
})();
