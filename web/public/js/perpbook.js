'use strict';
// The order book of a market of Hyperliquid and its last trades (Fort Perps), as they happen. Hyperliquid sends the book once, then only what changed ("l2"), about twice a second, packed; the best
// two prices come at each change ("bbo"). One presses a price to use it in an order. A browser that cannot unpack takes the older, slower feed.
//   window.FWBook({ U, P, onPrice(px), mine() -> prices of one's own orders, onTrade(list) }) -> { subs(), hear(channel, data), market(m), draw() }
(function () {
  window.FWBook = ({ U, P, onPrice = () => {}, mine = () => [], onTrade = () => {} }) => {
    const { $, el, raw, word } = U;
    const box = $('#px-bk');
    if (!box) return null;
    const PACKED =
      typeof DecompressionStream === 'function' &&
      (() => {
        try {
          return !!new DecompressionStream('deflate-raw');
        } catch {
          return false;
        }
      })();
    const KEEP = 'fw-perps-book';
    const pref = { usd: false, group: 0, see: 'book' };
    try {
      Object.assign(pref, JSON.parse(localStorage.getItem(KEEP) || '{}'));
    } catch {
      /* private mode */
    }
    const save = () => {
      try {
        localStorage.setItem(KEEP, JSON.stringify(pref));
      } catch {
        /* private mode */
      }
    };
    let m = null;
    let side = [[], []];
    /* what one can sell to, what one can buy from: [{ p, s }], the best first */ let best = [null, null];
    let whole = false;
    let job = Promise.resolve();
    let turn = 0;
    let steps = [];
    let trades = [];
    let last = 0;
    let rows = [[], []];
    let asked = 0;

    // ---------------- the size of a step: five digits that count, then larger ones ----------------
    const places = (t) => Math.max(0, Math.min(8, -Math.floor(Math.log10(t) + 1e-9)));
    const stepsOf = (px, szDec) => {
      const five = 10 ** (Math.floor(Math.log10(px)) - 4);
      const least = 10 ** -Math.max(0, 6 - szDec);
      const l = [];
      for (const [s, k, x] of [
        [null, null, 1],
        [5, 2, 2],
        [5, 5, 5],
        [4, null, 10],
        [3, null, 100],
        [2, null, 1000],
      ]) {
        const t = five * x;
        if (t < least * 0.999) continue;
        if (!l.length) l.push({ s: null, k: null, t: Math.max(five, least) });
        if (x === 1 || t <= l[l.length - 1].t * 1.001) continue;
        l.push({ s, k, t });
      }
      if (!l.length) l.push({ s: null, k: null, t: least });
      return l;
    };
    const step = () => steps[Math.min(pref.group, steps.length - 1)] || { s: null, k: null, t: 1 };
    const pxOf = (p) =>
      p.toLocaleString('en-US', { minimumFractionDigits: places(step().t), maximumFractionDigits: Math.max(places(step().t), 0) });
    const size = (n, p) =>
      pref.usd
        ? P.big(n * p).slice(1)
        : n >= 1e6
          ? `${(n / 1e6).toFixed(2)}M`
          : n >= 10_000
            ? `${(n / 1e3).toFixed(1)}K`
            : n.toFixed(Math.min(m ? m.szDec : 2, n >= 100 ? 1 : n >= 1 ? 3 : 5));

    // ---------------- what Hyperliquid says ----------------
    const subs = () =>
      m
        ? [
            PACKED
              ? { type: 'l2', c: m.coin, s: step().s, m: step().k }
              : { type: 'l2Book', coin: m.coin, nSigFigs: step().s, mantissa: step().k },
            { type: 'bbo', coin: m.coin },
            { type: 'trades', coin: m.coin },
          ]
        : [];
    const lv = (l) => l.map((x) => ({ p: P.num(x.px), s: P.num(x.sz) }));
    const open = async (b64) => {
      const b = Uint8Array.from(atob(b64), (x) => x.charCodeAt(0));
      return JSON.parse(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
    };
    function full(b) {
      side = [lv(b.levels[0] || []), lv(b.levels[1] || [])];
      whole = true;
      ask();
    }
    /** what changed: the places that are gone, counted in the book as it was, then the new sizes */
    function change(d) {
      if (!whole) return;
      for (const i of [0, 1]) {
        const gone = new Set((d.r && d.r[i]) || []);
        const keep = new Map(side[i].filter((x, k) => !gone.has(k)).map((x) => [x.p, x]));
        for (const x of (d.l && d.l[i]) || []) {
          const p = P.num(x.p);
          const s = P.num(x.s);
          if (s > 0) keep.set(p, { p, s });
          else keep.delete(p);
        }
        side[i] = [...keep.values()].sort((a, b) => (i ? a.p - b.p : b.p - a.p));
      }
      if (side[0][0] && side[1][0] && side[0][0].p >= side[1][0].p) {
        again();
        return;
      }
      ask();
    }
    /** the book does not hold together any more: from the beginning */ let again = () => {};
    const onAgain = (f) => {
      again = f;
    };
    function hear(ch, d) {
      if (!m || !d) return;
      const my = turn;
      if (ch === 'l2Book' && d.coin === m.coin) full(d);
      else if (ch === 'l2') {
        if (d.s) {
          job = job.then(() => {
            if (my === turn && d.s.coin === m.coin) full(d.s);
          });
        } else if (d.u)
          job = job.then(() => {
            if (my === turn && d.u.c === m.coin) change(d.u);
          });
        else if (d.c)
          job = job
            .then(async () => {
              const x = await open(d.c);
              if (my === turn && x.c === m.coin) change(x);
            })
            .catch(() => {
              whole = false;
              again();
            });
      } else if (ch === 'bbo' && d.coin === m.coin) {
        best = [d.bbo[0] ? P.num(d.bbo[0].px) : null, d.bbo[1] ? P.num(d.bbo[1].px) : null];
        ask();
      } else if (ch === 'trades' && Array.isArray(d)) {
        const l = d.filter((x) => x.coin === m.coin);
        if (l.length) print(l);
      }
    }

    // ---------------- the book ----------------
    const asks = $('#px-asks');
    const bids = $('#px-bids');
    const mid = $('#px-bmid');
    const lean = $('#px-lean');
    const book = $('#px-bk-book');
    const list = $('#px-bk-trades');
    const tip = el('div', 'px-bk-tip');
    tip.hidden = true;
    box.append(tip);
    function room() {
      const h = book.clientHeight - 24 - 40 - 24;
      const n = Math.max(4, Math.min(20, Math.floor(h / 2 / 21)));
      if (rows[0].length === n) return;
      for (const [i, o] of [
        [0, bids],
        [1, asks],
      ]) {
        rows[i] = Array.from({ length: n }, () => {
          const li = el('li');
          li.append(raw('span', 'p'), raw('span'), raw('span'));
          return li;
        });
        o.replaceChildren(...(i ? [...rows[i]].reverse() : rows[i]));
      }
    }
    function draw() {
      asked = 0;
      if (!m || pref.see !== 'book' || !book.clientHeight) return;
      room();
      const n = rows[0].length;
      const own = mine();
      const t = step().t;
      const sums = [0, 1].map((i) => {
        let s = 0;
        return side[i].slice(0, n).map((x) => {
          s += x.s;
          return s;
        });
      });
      const top = Math.max(sums[0][sums[0].length - 1] || 0, sums[1][sums[1].length - 1] || 0) || 1;
      for (const i of [0, 1])
        for (const [k, li] of rows[i].entries()) {
          const x = side[i][k];
          li.hidden = !x;
          if (!x) continue;
          const [a, b, c] = li.children;
          const p = pxOf(x.p);
          if (a.textContent !== p) a.textContent = p;
          const s = size(x.s, x.p);
          if (b.textContent !== s) b.textContent = s;
          const u = size(sums[i][k], x.p);
          if (c.textContent !== u) c.textContent = u;
          const w = (sums[i][k] / top).toFixed(3);
          if (li.dataset.w !== w) {
            li.dataset.w = w;
            li.style.setProperty('--w', w);
          }
          li.dataset.p = x.p;
          li.classList.toggle(
            'is-mine',
            own.some((q) => q >= x.p - t * 0.501 && q < x.p + t * 0.501)
          );
        }
      const b0 = best[0] || (side[0][0] && side[0][0].p);
      const a0 = best[1] || (side[1][0] && side[1][0].p);
      if (b0 && a0) {
        const px = (b0 + a0) / 2;
        mid.children[0].textContent = P.px(trades[0] ? trades[0].p : px);
        mid.children[0].className = trades[0] ? (trades[0].buy ? 'is-up' : 'is-down') : '';
        mid.children[1].lastChild.textContent = `${P.px(Math.max(0, a0 - b0)) === '—' ? '0' : P.px(a0 - b0)} · ${(((a0 - b0) / px) * 100).toFixed(3)}%`;
      }
      const w = [0, 1].map((i) => side[i].slice(0, 20).reduce((s, x) => s + x.s * x.p, 0));
      const k = w[0] + w[1] > 0 ? w[0] / (w[0] + w[1]) : 0.5;
      lean.style.setProperty('--w', `${(k * 100).toFixed(1)}%`);
      lean.children[0].textContent = `${Math.round(k * 100)}%`;
      lean.children[2].textContent = `${Math.round((1 - k) * 100)}%`;
      if (!tip.hidden) hover();
    }
    const ask = () => {
      if (!asked) asked = requestAnimationFrame(draw);
    };
    /** under the finger: what one would pay on average to take everything up to there */ let at = null;
    function hover() {
      const li = at;
      if (!li || li.hidden || !li.isConnected) {
        tip.hidden = true;
        return;
      }
      const i = li.parentElement === bids ? 0 : 1;
      const k = rows[i].indexOf(li);
      if (k < 0) return;
      let s = 0;
      let c = 0;
      for (const x of side[i].slice(0, k + 1)) {
        s += x.s;
        c += x.s * x.p;
      }
      for (const [z, r] of rows[i].entries()) r.classList.toggle('is-in', z <= k);
      tip.replaceChildren(
        ...[
          ['Average', P.px(c / s)],
          ['Size', `${size(s, 1)} ${pref.usd ? '' : m.coin}`],
          ['In dollars', P.big(c)],
        ].map(([a, b]) => {
          const d = el('p');
          d.append(el('span', '', a), raw('b', '', b));
          return d;
        })
      );
      tip.hidden = false;
      const q = box.getBoundingClientRect();
      const r = li.getBoundingClientRect();
      tip.style.top = `${Math.max(4, Math.min(q.height - tip.offsetHeight - 4, r.top - q.top - tip.offsetHeight / 2 + 10))}px`;
    }
    for (const o of [asks, bids]) {
      o.addEventListener('click', (e) => {
        const li = e.target.closest('li');
        if (li && li.dataset.p) onPrice(Number(li.dataset.p));
      });
      if (matchMedia('(hover:hover)').matches)
        o.addEventListener('mousemove', (e) => {
          const li = e.target.closest('li');
          if (li === at) return;
          at = li;
          if (li) hover();
        });
      o.addEventListener('mouseleave', () => {
        at = null;
        tip.hidden = true;
        for (const r of rows.flat()) r.classList.remove('is-in');
      });
    }

    // ---------------- the last trades. What one order took from several others is one trade ----------------
    const clock = (t) => {
      const d = new Date(t);
      return [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(':');
    };
    const line = (x) => {
      const li = el('li', `${x.buy ? 'is-buy' : 'is-sell'}${x.usd >= 100_000 ? ' is-big' : ''}`);
      li.append(raw('span', 'p', P.px(x.p)), raw('span', '', size(x.s, x.p)), raw('span', '', clock(x.t)));
      li.style.setProperty('--w', Math.min(1, Math.sqrt(x.usd / 250_000)).toFixed(2));
      return li;
    };
    function print(l) {
      const got = [];
      for (const x of l) {
        const t = { buy: x.side === 'B', p: P.num(x.px), s: P.num(x.sz), t: P.num(x.time), h: x.hash };
        if (t.t < last) continue;
        const o = got[got.length - 1];
        if (o && o.h === t.h && o.buy === t.buy && /[1-9a-f]/.test(String(t.h).slice(2))) {
          o.usd += t.s * t.p;
          o.s += t.s;
          o.p = t.p;
        } else got.push({ ...t, usd: t.s * t.p });
      }
      if (!got.length) return;
      got.sort((a, b) => a.t - b.t);
      last = got[got.length - 1].t;
      const first = !trades.length;
      trades = [...got.reverse(), ...trades].slice(0, 120);
      onTrade(got);
      if (pref.see === 'trades') {
        const o = $('#px-prints');
        if (first) o.replaceChildren();
        o.prepend(
          ...got.map((x) => {
            const li = line(x);
            if (!first) li.classList.add('is-new');
            return li;
          })
        );
        while (o.childElementCount > 100) o.lastElementChild.remove();
      }
      ask();
    }
    const reprint = () => {
      $('#px-prints').replaceChildren(
        ...(trades.length ? trades.slice(0, 100).map(line) : [el('li', 'muted', 'Waiting for the next trade…')])
      );
    };

    // ---------------- the choices ----------------
    const tick = $('#px-bk-tick');
    const unit = $('#px-bk-unit');
    function heads() {
      for (const h of box.querySelectorAll('[data-u]')) h.textContent = pref.usd ? '$' : m ? m.coin : '';
      unit.textContent = pref.usd ? '$' : m ? m.coin : '';
    }
    function see(k) {
      pref.see = k;
      for (const b of $('#px-bk-tabs').children) b.setAttribute('aria-selected', String(b.dataset.see === k));
      book.hidden = k !== 'book';
      list.hidden = k !== 'trades';
      tick.parentElement.hidden = k !== 'book';
      if (k === 'trades') reprint();
      else ask();
    }
    $('#px-bk-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-see]');
      if (b) {
        see(b.dataset.see);
        save();
      }
    });
    unit.addEventListener('click', () => {
      pref.usd = !pref.usd;
      save();
      heads();
      reprint();
      ask();
    });
    new ResizeObserver(() => ask()).observe(book);
    /** another market, or another size of step. change(before, after): the page tells Hyperliquid */
    function market(x) {
      m = x;
      turn += 1;
      side = [[], []];
      best = [null, null];
      whole = false;
      trades = [];
      last = 0;
      steps = stepsOf(x.mid, x.szDec);
      pref.group = Math.min(pref.group, steps.length - 1);
      tick.replaceChildren(
        ...steps.map((s, i) => {
          const o = raw('option', '', s.t >= 1 ? s.t.toLocaleString('en-US') : s.t.toFixed(places(s.t)));
          o.value = i;
          return o;
        })
      );
      tick.value = String(pref.group);
      heads();
      for (const r of rows.flat()) r.hidden = true;
      mid.children[0].textContent = P.px(x.mid);
      if (pref.see === 'trades') reprint();
    }
    function regroup(i, send) {
      const old = subs();
      pref.group = i;
      save();
      turn += 1;
      whole = false;
      send(old[0], subs()[0]);
    }
    see(pref.see);
    void word;
    return {
      subs,
      hear,
      market,
      draw: ask,
      see,
      onAgain,
      tick,
      regroup,
      feed: () => subs()[0],
      packed: PACKED,
      best: () => best,
      lastTrade: () => trades[0] || null,
    };
  };
})();
