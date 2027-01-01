'use strict';
// The chest of the day, on every page of the wallet: when an operation has opened it (lib/season.js reads it on the network), a line at the bottom of the page says so. /app/claim does the rest.
(function () {
  const FW = window.FW;
  const { api } = FW;
  const H = window.FWHunt;
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const here = location.pathname;
  if (here === '/app/world') return;
  const today = () => Math.floor(Date.now() / 86_400_000);
  const store = (k, v) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
    return null;
  };
  let shown = false;
  let timers = [];
  const amount = (g) => `${Number(H.netOf(g.raw) / 10n ** BigInt(g.decimals)).toLocaleString('en-US')} $${g.symbol}`;
  const n0 = (x) => Number(x).toLocaleString('en-US');
  /** the line at the bottom. It stays until one opens the chest, or closes it for today */
  function tell(g) {
    if (
      shown ||
      here === '/app/claim' ||
      document.querySelector('#gf-home') /* its card says it already */ ||
      store('fw-gift') === String(today())
    )
      return;
    shown = true;
    const b = el('div', 'gift-bar');
    b.setAttribute('role', 'status');
    const i = el('img');
    i.src = '/img/chest/rare-s.webp';
    i.alt = '';
    i.width = 64;
    i.height = 50;
    const t = el('p');
    const s = el('strong', '', 'Your chest of the day is here');
    const n = el('span', '', amount(g));
    n.translate = false;
    t.append(s, n);
    const a = el('a', 'btn btn-sm btn-gold', 'Open it');
    a.href = '/app/claim';
    const x = el('button', 'gift-x');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    const c = el('span', '', '×');
    c.translate = false;
    x.append(c);
    x.addEventListener('click', () => {
      store('fw-gift', String(today()));
      b.remove();
    });
    b.append(i, t, a, x);
    document.body.append(b);
    requestAnimationFrame(() => b.classList.add('is-on'));
  }
  /** the card of the page of the wallet: the badge, and what waits */
  function home(r) {
    const a = document.querySelector('#gf-home');
    if (!a) return;
    const L = H.LEVELS[r.level];
    const ready = r.gift === 'ready';
    const wait = r.waiting > 0;
    const i = el('img');
    i.alt = '';
    i.width = i.height = 108;
    const t = el('span');
    let s;
    let p;
    a.classList.toggle('is-ready', ready || wait);
    if (wait) {
      i.src = '/img/chest/rare-open.webp';
      s = r.waiting === 1 ? 'A chest that you opened waits for you' : `${n0(r.waiting)} chests that you opened wait for you`;
      p = 'Take what is inside to your wallet.';
    } else if (ready) {
      i.src = '/img/chest/rare-s.webp';
      s = 'Your chest of the day is here';
      p = `${amount(r)} are inside.`;
    } else {
      i.src = `/img/badges/${L.k}.webp`;
      s = `Your badge: ${H.NAMES[L.k]}`;
      p =
        r.on && r.gift === 'none'
          ? `One operation of $10 or more today opens a chest with ${amount(r)}.`
          : 'Three operations a day make it grow faster.';
    }
    t.append(el('strong', '', s), el('small', '', p));
    a.replaceChildren(i, t);
    if (ready || wait) a.append(el('span', 'btn btn-sm btn-gold', ready ? 'Open it' : 'Take it'));
    a.hidden = false;
  }
  /** the community sale (lib/thanks.js), on the page of the wallet, for whoever has not taken their share yet */
  async function sale() {
    const a = document.querySelector('#th-home');
    if (!a) return;
    const r = await api('GET', '/api/thanks').catch(() => null);
    const on = r && r.on && !['done', 'empty', 'off'].includes(r.state);
    a.hidden = !on;
    if (!on) return;
    const one = 10n ** BigInt(r.sale.decimals);
    const w = (x) => n0(Number(BigInt(x) / one));
    const had = BigInt(r.mine.bought);
    const i = el('img');
    i.src = '/img/coins-s.webp';
    i.alt = '';
    i.width = 148;
    i.height = 116;
    const t = el('span');
    t.append(
      el('strong', '', 'Community sale'),
      el(
        'small',
        '',
        had > 0n
          ? `${w(BigInt(r.sale.each) - had)} $${r.sale.symbol} are still for you, at the same price.`
          : `Up to ${w(r.sale.each)} $${r.sale.symbol} for you, at one fixed price.`
      )
    );
    a.replaceChildren(i, t, el('span', 'btn btn-sm btn-gold', 'See it'));
  }
  setTimeout(sale, 900);
  async function look() {
    const r = await api('GET', '/api/hunt/short').catch(() => null);
    if (!r) return null;
    const more = document.querySelector('.tabbar a[href="/app/menu"]');
    const ready = r.gift === 'ready' || r.waiting > 0;
    if (more) more.classList.toggle('has-gift', ready);
    for (const x of document.querySelectorAll('.need-list a[href="/app/claim"]')) x.classList.toggle('has-gift', ready);
    home(r);
    if (r.gift === 'ready') {
      tell(r);
      timers.forEach(clearTimeout);
      timers = [];
    }
    return r;
  }
  setTimeout(look, 700);
  document.addEventListener('fw-sent', () => {
    timers.forEach(clearTimeout);
    timers = [18, 34, 52, 75, 110, 170, 260].map((s) =>
      setTimeout(() => {
        if (!shown) look();
      }, s * 1000)
    );
  });
})();
