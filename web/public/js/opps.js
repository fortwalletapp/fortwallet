'use strict';
// Opportunities (/opportunities, /app/opportunities): the numbers of lib/opps.js, counted again here for each amount that is typed. Nothing is bought or signed on this page.
(function () {
  const FW = window.FW;
  const O = window.FWOpps;
  const root = document.getElementById('op');
  if (!root || !O) return;
  const { $, api, readNum } = FW;
  const IN = root.dataset.in === '1';
  let data = null;
  let tab = 'gaps';
  let days = 365;
  let budget = 300;
  const open = new Set();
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
  const usd = (n, sign) =>
    `${n < 0 ? '−' : sign ? '+' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const pct = (n, sign) => `${n < 0 ? '−' : sign ? '+' : ''}${Math.abs(n).toFixed(2)}%`;
  const price = (p) =>
    p >= 1 ? `$${p.toLocaleString('en-US', { maximumFractionDigits: 4 })}` : window.FW.price(p); /* however small: never 1.6e-7 */
  const link = (href, text, cls = '') => {
    const a = raw('a', cls, text);
    a.href = href;
    if (/^https:/.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    return a;
  };
  const row = (dl, k, v, c = '') => {
    const d = el('div');
    d.append(el('dt', '', k), v && v.nodeType ? v : raw('dd', c, v));
    dl.append(d);
  };
  const dd = (...x) => {
    const e = el('dd');
    e.append(...x);
    return e;
  };
  const big = (net, sub) => {
    const b = el('div', 'op-net');
    b.append(raw('strong', net >= 0.005 ? 'is-up' : net <= -0.005 ? 'is-down' : '', usd(net, true)), sub);
    return b;
  };
  function more(id, dl) {
    const d = el('details', 'op-more');
    d.open = open.has(id);
    d.append(el('summary', '', 'See the sums'), dl);
    d.addEventListener('toggle', () => {
      if (d.open) open.add(id);
      else open.delete(id);
    });
    return d;
  }

  function gap(x) {
    const id = `${x.coin}|${x.from.name}|${x.to.name}`;
    const r = O.gap({ ...x, fa: x.from.fee, fb: x.to.fee }, budget);
    const c = el('article', 'card op-card');
    const top = el('div', 'op-top');
    const who = el('div', 'op-coin');
    who.append(
      raw('strong', '', x.coin),
      raw('span', 'stamp stamp-neutral', pct(x.gap, true)),
      el('span', 'small muted', 'before the fees')
    );
    top.append(who);
    if (!r) top.append(big2('Too large for this market', 'There are not enough offers for this amount.'));
    else if (r.small) top.append(big2('Too small', `It takes about $${r.need.toLocaleString('en-US')} to pay the withdrawal.`));
    else top.append(big(r.net, raw('span', 'small muted', pct(r.pct, true))));
    c.append(top);
    const side = (v, label, p) => {
      const s = el('div', 'op-side');
      const dex = v.name === 'DEX';
      s.append(
        el('span', 'small muted', label),
        dex ? link(`${IN ? '/app' : ''}${x.dex.url}`, `${x.dex.name} · ${x.dex.net}`, 'op-venue') : link(v.site, v.name, 'op-venue'),
        raw('span', 'op-price', price(p))
      );
      return s;
    };
    const way = el('div', 'op-way');
    const mid = el('div', 'op-mid');
    mid.append(raw('span', 'small', x.way.net), raw('span', 'op-arrow', '→'));
    way.append(side(x.from, 'Buy on', x.ask), mid, side(x.to, 'Sell on', x.bid));
    c.append(way);
    if (Date.now() - x.since > 20 * 60_000)
      c.append(
        el(
          'p',
          'small op-warn',
          `This gap has been there for at least ${Math.round((Date.now() - x.since) / 60_000)} minutes. Robots did not take it: there is often a reason, such as a withdrawal that is blocked or very slow.`
        )
      );
    if (r && !r.small) {
      const dl = el('dl', 'summary');
      row(dl, 'You put in', usd(budget));
      row(dl, 'You buy', `${r.coins.toLocaleString('en-US', { maximumSignificantDigits: 6 })} ${x.coin}`);
      row(dl, 'Fees of the two trades', `−${usd(r.fees)}`);
      const t = dd(raw('span', '', `−${usd(r.travel)}`));
      if (x.way.about) t.append(' ', el('span', 'small muted', '(a guess: this exchange does not publish it)'));
      row(dl, 'Withdrawal and network', t);
      row(dl, 'You get back', usd(r.back));
      row(dl, 'Left', usd(r.net, true), r.net >= 0 ? 'is-up' : 'is-down');
      c.append(more(id, dl));
    }
    return c;
  }
  const big2 = (t, s) => {
    const b = el('div', 'op-net op-no');
    b.append(el('strong', '', t), el('span', 'small muted', s));
    return b;
  };
  const after = (r) =>
    el('span', 'small muted', r.net > 0 ? `after ${days === 30 ? 'one month' : 'one year'}` : 'the network fees cost more than it brings');
  function trip(t) {
    const id = `${t.keep.name}|${t.chain}|${t.keep.coin}|${t.borrow.coin}`;
    const r = O.hold(t.plus, budget, days, t.gas, t.steps);
    const c = el('article', 'card op-card');
    const top = el('div', 'op-top');
    const who = el('div', 'op-coin');
    who.append(raw('strong', '', `${t.keep.coin} → ${t.borrow.coin}`), raw('span', 'stamp stamp-neutral', t.chain));
    top.append(who, big(r.net, after(r)));
    c.append(top);
    const ol = el('ol', 'op-steps');
    const li = (...x) => {
      const e = el('li');
      e.append(...x);
      ol.append(e);
    };
    const loan = budget * t.part;
    li(
      el('span', '', 'Leave'),
      ' ',
      raw('strong', '', `${usd(budget)} ${t.keep.coin}`),
      ' ',
      el('span', '', 'on'),
      ' ',
      link(t.keep.site, t.keep.name)
    );
    li(
      el('span', '', 'Borrow'),
      ' ',
      raw('strong', '', `${usd(loan)} ${t.borrow.coin}`),
      ' ',
      el('span', '', 'at'),
      ' ',
      raw('span', '', `${pct(t.borrow.rate)}`),
      ' ',
      el('span', 'muted', 'a year')
    );
    const p3 = [
      el('span', '', 'Place them on'),
      ' ',
      link(t.place.site, t.place.name),
      ' ',
      el('span', '', 'at'),
      ' ',
      raw('strong', 'is-up', pct(t.place.rate)),
      ' ',
      el('span', 'muted', 'a year'),
    ];
    if (t.place.what) p3.push(' ', raw('span', 'small muted', t.place.what));
    li(...p3);
    c.append(ol);
    if (t.moves)
      c.append(
        el(
          'p',
          'small op-warn',
          `If ${t.keep.coin} falls by about ${Math.round((1 - t.part / t.limit) * 100)}%, your guarantee starts to be sold.`
        )
      );
    const dl = el('dl', 'summary');
    row(dl, 'Borrowed, out of what is allowed', `${Math.round((t.part / t.limit) * 100)}%`);
    row(dl, 'Difference between the two rates', pct(t.place.rate - t.borrow.rate, true));
    row(dl, 'It brings', usd(r.gross, true));
    row(dl, 'Network fees, there and back', `−${usd(r.cost)}`);
    row(dl, 'Left', usd(r.net, true), r.net >= 0 ? 'is-up' : 'is-down');
    if (t.keep.rate > 0.05) row(dl, 'Your guarantee also earns', dd(raw('span', '', pct(t.keep.rate)), ' ', el('span', 'muted', 'a year')));
    row(dl, 'Days before it pays its fees', Number.isFinite(r.days) ? Math.ceil(r.days).toLocaleString('en-US') : '—');
    c.append(more(id, dl));
    return c;
  }
  function placed(p) {
    const id = `${p.name}|${p.chain}|${p.coin}|${p.what}`;
    const r = O.hold(p.rate, budget, days, p.gas, 3);
    const c = el('article', 'card op-card');
    const top = el('div', 'op-top');
    const who = el('div', 'op-coin');
    who.append(raw('strong', '', `${p.coin} · ${p.name}`), raw('span', 'stamp stamp-neutral', p.chain));
    if (p.what) who.append(raw('span', 'small muted', p.what));
    top.append(who, big(r.net, after(r)));
    c.append(top);
    const line = el('p', 'op-rate');
    line.append(raw('strong', '', pct(p.rate)), ' ', el('span', 'muted', 'a year'));
    c.append(line);
    const dl = el('dl', 'summary');
    row(dl, 'Rate today', pct(p.today));
    row(dl, 'Average of the month', pct(p.month));
    if (p.extra > 0.01) row(dl, 'Rewards, not counted', pct(p.extra, true));
    row(dl, 'Money already there', `$${Math.round(p.size / 1e6).toLocaleString('en-US')}M`);
    row(dl, 'Network fees, there and back', `−${usd(r.cost)}`);
    const s = dd(link(p.site, new URL(p.site).hostname));
    row(dl, 'Its site', s);
    c.append(more(id, dl));
    return c;
  }
  function draw() {
    for (const k of ['gaps', 'trips', 'place']) $(`#op-${k}`).hidden = k !== tab;
    $('#op-risk-gaps').hidden = tab !== 'gaps';
    $('#op-risk-dollars').hidden = tab === 'gaps';
    const box = $('#op-list');
    if (!data) return;
    const G = data.gaps;
    const D = data.dollars;
    let l = [];
    if (tab === 'gaps' && G) {
      const s = (x) => {
        const r = O.gap({ ...x, fa: x.from.fee, fb: x.to.fee }, budget);
        return !r ? -1e9 : r.small ? -1e8 : r.net;
      };
      l = [...G.list].sort((a, b) => s(b) - s(a)).map(gap);
    }
    if (tab === 'trips' && D)
      l = [...D.trips]
        .sort((a, b) => O.hold(b.plus, budget, days, b.gas, b.steps).net - O.hold(a.plus, budget, days, a.gas, a.steps).net)
        .map(trip);
    if (tab === 'place' && D)
      l = [...D.place].sort((a, b) => O.hold(b.rate, budget, days, b.gas, 3).net - O.hold(a.rate, budget, days, a.gas, 3).net).map(placed);
    box.replaceChildren(...l);
    box.removeAttribute('aria-busy');
    $('#op-none').hidden = l.length > 0;
    fresh();
    root.dataset.ready = '1';
  }
  function fresh() {
    const f = $('#op-fresh');
    const G = data && data.gaps;
    f.replaceChildren();
    if (!G) return;
    const s = Math.max(0, Math.round((Date.now() - G.at) / 1000));
    f.append(
      el('span', '', `${G.seen.toLocaleString('en-US')} coins compared`),
      ', ',
      el('span', '', s < 90 ? `${s} s ago` : `${Math.round(s / 60)} min ago`),
      '. '
    );
    const off = G.venues.filter((v) => v.ok === false).map((v) => v.name);
    if (off.length) f.append(el('span', '', `No answer from ${off.join(', ')} right now.`));
  }
  /** a closed door (lib/doors.js): the first line of each list, and how many are behind */
  const behind = () => {
    const b = $('#op-behind');
    b.hidden = !(data.door && data.more);
    if (b.hidden) return;
    const go = el('button', 'btn btn-neutral btn-sm', 'Open the door');
    go.type = 'button';
    go.addEventListener('click', () => {
      if (FW.door) FW.door(data.door);
    });
    const p = el('p');
    p.append(raw('strong', '', `+${data.more}`), ' ', el('span', '', 'more lines are behind the door.'));
    b.replaceChildren(p, go);
  };
  async function load(quiet) {
    try {
      data = await api('GET', '/api/opps');
      $('#op-error').textContent = '';
      draw();
      behind();
    } catch (e) {
      if (!quiet) {
        $('#op-error').textContent = e.message;
        $('#op-list').removeAttribute('aria-busy');
      }
    }
  }
  function set(v) {
    budget = v;
    for (const b of $('#op-chips').children) b.setAttribute('aria-pressed', String(Number(b.dataset.v) === v));
    draw();
  }
  $('#op-budget').addEventListener('submit', (e) => {
    e.preventDefault();
    $('#op-amount').blur();
  });
  $('#op-amount').addEventListener('input', () => {
    const n = Number(readNum($('#op-amount').value));
    if (n >= 1 && n <= 1e6) set(n);
  });
  $('#op-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    $('#op-amount').value = b.dataset.v;
    set(Number(b.dataset.v));
  });
  $('#op-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    tab = b.dataset.t;
    for (const x of $('#op-tabs').children) x.setAttribute('aria-selected', String(x === b));
    draw();
  });
  for (const d of root.querySelectorAll('.op-days'))
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-d]');
      if (!b) return;
      days = Number(b.dataset.d);
      for (const x of root.querySelectorAll('.op-days [data-d]')) x.setAttribute('aria-selected', String(x.dataset.d === b.dataset.d));
      draw();
    });
  FW.every(() => load(true), 15_000);
  setInterval(fresh, 1000);
  load();
})();
