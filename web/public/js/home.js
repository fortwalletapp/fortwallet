'use strict';
// Home page: the dates of the token (views/pages.js, tokenBand) in the language and at the hour of the visitor.
(function () {
  for (const t of document.querySelectorAll('time[data-day]')) {
    const d = new Date(t.dateTime);
    if (!Number.isNaN(d.getTime()))
      t.textContent = d.toLocaleString(document.documentElement.lang || undefined, {
        dateStyle: 'long',
        ...(t.dataset.day === 'time' ? { timeStyle: 'short' } : {}),
      });
  }
})();
// The three best 24-hour performances (lib/movers.js). The block stays hidden when there is nothing to show.
(function () {
  const FW = window.FW;
  const box = document.querySelector('#movers');
  if (!FW || !box) return;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const price = (n) => `$${n >= 1 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toPrecision(3)}`;
  async function load(n) {
    const r = await fetch('/api/movers')
      .then((x) => x.json())
      .catch(() => null);
    if (!r || !r.list.length) {
      if (n < 4) setTimeout(() => load(n + 1), 6000);
      return;
    } // the first visit after a restart fills the list
    document.querySelector('#movers-list').replaceChildren(
      ...r.list.map((t, i) => {
        const a = el('a', 'card mover');
        a.href = `/app/buy?chain=${t.chainId}${t.address ? `&ca=${encodeURIComponent(t.address)}` : ''}`;
        if (t.chainId > 1e12) a.href = '/app/receive';
        const img = el('img');
        img.alt = '';
        img.width = 44;
        img.height = 44;
        img.src = `/api/logo/${t.chainId}/${t.address || 'native'}?s=${encodeURIComponent(t.symbol)}`;
        const d = el('div', 'mover-txt');
        d.append(el('strong', '', t.symbol), el('span', 'small muted', t.name));
        const p = el('div', 'mover-px');
        p.append(el('strong', 'chg-up', `+${t.change.toFixed(1)}%`), el('span', 'small muted', price(t.usd)));
        const net = el('span', 'mover-net small');
        const ni = el('img');
        ni.alt = '';
        ni.width = 16;
        ni.height = 16;
        ni.src = FW.netUrl({ id: t.chainId, key: t.key, icon: t.icon }) || `/api/logo/${t.chainId}/native`;
        net.append(ni, `on ${t.chain}`);
        a.setAttribute('aria-label', `${i + 1}. ${t.name}, up ${t.change} percent in 24 hours, on ${t.chain}`);
        a.append(img, d, p, net);
        return a;
      })
    );
    document.querySelector('#movers-at').textContent =
      `Updated ${new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
    box.hidden = false;
  }
  load(0);
})();
// the great novelties: a visitor reads what one is before the page asks for anything. Without this script, each one is a plain link
(function () {
  for (const a of document.querySelectorAll('[data-star]')) {
    const d = document.getElementById(`star-${a.dataset.star}`);
    if (!d || !d.showModal) continue;
    a.setAttribute('aria-haspopup', 'dialog');
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      d.showModal();
    });
    d.addEventListener('click', (e) => {
      if (e.target === d || e.target.closest('[data-close]')) d.close();
    });
  }
})();
// the community sale (lib/thanks.js): what is left, and the price in dollars, while the page is open
(function () {
  const box = document.querySelector('#community-sale');
  if (!box) return;
  const n0 = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const $ = (q) => box.querySelector(q);
  const bar = $('#ths-bar');
  const left = $('#ths-left');
  const draw = (l, all) => {
    const k = (1 - l / all) * 100;
    bar.firstElementChild.style.width = `${Math.max(k > 0 ? 1.5 : 0, k)}%`;
    bar.setAttribute('aria-label', `${Math.round(k)}%`);
    left.textContent = `${n0(l)} of ${n0(all)} left`;
  };
  draw(Number(left.dataset.left), Number(left.dataset.all));
  async function look() {
    const r = await fetch('/api/thanks/open')
      .then((x) => x.json())
      .catch(() => null);
    if (r && r.on === false) {
      box.hidden = true;
      return;
    }
    if (r && r.on) {
      const one = 10n ** BigInt(r.decimals);
      draw(Number(BigInt(r.left) / one), Number(BigInt(r.amount) / one));
      if (r.cap) $('#ths-cap').textContent = `$${n0(r.cap)}`;
      if (r.usd) $('#ths-usd').textContent = `$${r.usd.toFixed(2)}`;
    }
    setTimeout(look, document.hidden ? 60_000 : 12_000);
  }
  look();
})();
// the trading desk: one picture at a time, with the arrows too; and what people trade right now (lib/market), read while it is in sight
(function () {
  const box = document.querySelector('#desk');
  if (!box) return;
  const tabs = [...box.querySelectorAll('[role=tab]')];
  const FW = window.FW;
  const show = (t, focus) => {
    for (const x of tabs) {
      const on = x === t;
      x.setAttribute('aria-selected', String(on));
      x.tabIndex = on ? 0 : -1;
      document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
    }
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => show(t));
    t.addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      show(tabs[(to + tabs.length) % tabs.length], true);
    });
  });
  const now = box.querySelector('#desk-now');
  if (!now || !FW) return;
  const list = box.querySelector('#desk-list');
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) {
      e.textContent = text;
      e.translate = false;
    }
    return e;
  };
  let chains = null;
  let near = false;
  let timer = null;
  const row = (t) => {
    const c = chains.find((x) => x.id === t.c) || null;
    const a = el('a', 'desk-one');
    a.href = `/market/${c ? c.key : t.c}/${t.a}`;
    const m = FW.tokenMark({ chain: c, address: t.a, symbol: t.s, extraClass: 'desk-mark' });
    const w = el('span', 'desk-w');
    w.append(el('strong', '', t.s), el('small', '', c ? c.name : ''));
    const p = el('span', 'desk-x');
    p.append(el('strong', '', FW.price(t.usd)), FW.changeEl(t.ch));
    a.append(m, w, p);
    return a;
  };
  async function look() {
    clearTimeout(timer);
    if (!near || document.hidden) return;
    try {
      if (!chains) {
        const r = await FW.getChains();
        chains = [...r.chains, ...(r.solana ? [r.solana] : [])];
      }
      const r = await fetch('/api/market/list').then((x) => (x.ok ? x.json() : null)); // small and shaky ones stay on their own page: nobody meets them here by chance
      const good = ((r && r.list) || []).filter(
        (t) => !t.bad && t.usd > 0 && t.cap >= 1e6 && t.liq >= 1e5 && t.ch !== null && String(t.s).length < 13
      );
      const seen = new Set();
      const l = good
        .filter((t) => {
          const k = String(t.s).toUpperCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .slice(0, 6);
      if (l.length >= 3) {
        list.replaceChildren(...l.map(row));
        now.hidden = false;
      }
      if (r && r.more) {
        timer = setTimeout(look, 3000);
        return;
      }
    } catch {
      /* the pictures are enough */
    }
    timer = setTimeout(look, 20_000);
  }
  new IntersectionObserver(
    (e) => {
      near = e[e.length - 1].isIntersecting;
      if (near) look();
    },
    { rootMargin: '500px' }
  ).observe(box);
  document.addEventListener('visibilitychange', look);
})();
