'use strict';
// What the two trading pages share (public/js/market.js: the list, public/js/token.js: one token): how a price, a face, a token and a trade of somebody are written, the search, and the
// question "do you want your trades to be seen?". Every name comes from people or from the makers of tokens: written as text, never as a page.
(function () {
  const FW = window.FW;
  const { $, api } = FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const raw = (tag, cls, text) => {
    const e = el(tag, cls, text);
    e.translate = false;
    return e;
  }; // raw: a name or a number, never translated
  const root = $('#market') || $('#token');
  const IN = root.dataset.in === '1';
  const BASE = root.dataset.base;
  // ---- numbers ----
  const SUB = '₀₁₂₃₄₅₆₇₈₉';
  const sub = (n) => [...String(n)].map((d) => SUB[d]).join('');
  /** the price of one token: $1,234.50, $0.01234, and $0.0₆1234 for the ones that begin with many zeros */
  function price(n, sign = '$', d = 4) {
    if (!(n > 0)) return '—';
    if (n >= 1000) return `${sign}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (n >= 0.9999) return `${sign}${n.toFixed(n >= 100 ? 2 : d - 1).replace(/(\.\d\d)0+$/, '$1')}`;
    const s = n.toFixed(Math.min(40, Math.floor(-Math.log10(n)) + d)).slice(2);
    const zeros = /^0*/.exec(s)[0].length;
    const left = s.slice(zeros, zeros + d).replace(/0+$/, '') || '0';
    return zeros < 4 ? `${sign}0.${'0'.repeat(zeros)}${left}` : `${sign}0.0${sub(zeros)}${left}`;
  }
  const big = (n, sign = '$', d = 3) => {
    if (!(n > 0)) return '—';
    if (n < 1000) return `${sign}${n < 10 ? n.toFixed(2) : Math.round(n)}`;
    const [k, u] = n >= 999.5e9 ? [1e12, 'T'] : n >= 999.5e6 ? [1e9, 'B'] : n >= 999.5e3 ? [1e6, 'M'] : [1e3, 'K'];
    return `${sign}${(n / k)
      .toPrecision(d)
      .replace(/(\.\d*?)0+$/, '$1')
      .replace(/\.$/, '')}${u}`;
  };
  const count = (n) => (!(n > 0) ? '0' : n < 1000 ? String(Math.round(n)) : big(n, '')); // how many people did something: 2, not 2.00
  const pct = (n) =>
    n === null || n === undefined || !Number.isFinite(n)
      ? '—'
      : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n) >= 1000 ? big(Math.abs(n), '') : Math.abs(n).toFixed(Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2)}%`;
  const tone = (n) => (n > 0 ? 'is-up' : n < 0 ? 'is-down' : '');
  const age = (t, now = Date.now()) => {
    if (!t) return '';
    const m = Math.max(0, (now - t) / 60_000);
    return m < 1
      ? `${Math.floor(m * 60)}s`
      : m < 60
        ? `${Math.floor(m)}m`
        : m < 1440
          ? `${Math.floor(m / 60)}h`
          : m < 1440 * 60
            ? `${Math.floor(m / 1440)}d`
            : m < 1440 * 700
              ? `${Math.floor(m / 43_800)}mo`
              : `${Math.floor(m / 525_600)}y`;
  };
  // ---- faces and pictures ----
  const HUES = ['#7FA8E8', '#4FD18B', '#E8B34B', '#F2786A', '#B79BE8', '#5FC9D6'];
  const hue = (s) => HUES[[...String(s || '?')].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % HUES.length];
  /** a round face: the photo, or the first letter of the name */
  function face(name, photo, box = el('span', 'mk-face')) {
    const letter = () => {
      box.replaceChildren(raw('span', '', ([...String(name || '?')][0] || '?').toUpperCase()));
      box.style.color = hue(name);
    };
    if (photo) {
      const i = el('img');
      i.alt = '';
      i.width = 96;
      i.height = 96;
      i.decoding = 'async';
      i.draggable = false;
      i.addEventListener('error', letter, { once: true });
      i.src = `/api/market/face/${photo}`;
      box.replaceChildren(i);
    } else letter();
    return box;
  }
  const logo = (c, a, s, cls = 'mk-logo') => {
    const i = el('img', cls);
    i.alt = '';
    i.width = 40;
    i.height = 40;
    i.loading = 'lazy';
    i.decoding = 'async';
    i.src = FW.tokenUrl(c, a, s);
    return i;
  };
  let nets = new Map();
  const chainOf = (c) => nets.get(Number(c)) || null;
  const badge = (c) => {
    const n = chainOf(c);
    const u = n && FW.netUrl && FW.netUrl(n);
    if (u) {
      const i = el('img', 'mk-net');
      i.src = u;
      i.alt = '';
      i.width = 16;
      i.height = 16;
      return i;
    }
    return raw('span', 'mk-net mk-net-t', n ? n.name.slice(0, 1) : '?');
  };
  const pic = (x, cls = '') => {
    const b = el('span', `mk-pic ${cls}`.trim());
    b.append(logo(x.c, x.a, x.s), badge(x.c));
    return b;
  };
  const href = (x) => `${BASE}/${(chainOf(x.c) || {}).key || x.c}/${x.a}`;
  /** the market: its networks, and what this visitor keeps an eye on */
  let info = null;
  async function start() {
    info = await api('GET', '/api/market');
    nets = new Map(info.nets.map((n) => [n.id, n]));
    const all = await FW.getChains().catch(() => null);
    if (all)
      for (const c of [].concat(all.chains || all, all.solana || [])) {
        const n = c && nets.get(Number(c.id));
        if (n) Object.assign(n, { icon: c.icon, icoId: c.id });
      }
    return info;
  }
  // ---- one trade of somebody, in a list ----
  const profile = (name) => (IN ? `/app/people?u=${encodeURIComponent(name)}` : null);
  /** what the price did since: for whoever bought, up is good; for whoever sold, the price is only told */
  function since(x) {
    if (!(x.px > 0) || !(x.now > 0)) return null;
    const d = (x.now / x.px - 1) * 100;
    const s = raw('span', `mk-since ${tone(d)}`, pct(d));
    s.title = 'Price since this trade';
    return s;
  }
  function trade(x, { token = true, act = null } = {}) {
    const li = el('li', `mk-tr ${x.buy ? 'is-buy' : 'is-sell'}`);
    li.dataset.id = x.id;
    const f = face(x.name, x.photo);
    f.classList.add('mk-ring');
    const mid = el('div', 'mk-tr-mid');
    const l1 = el('p', 'mk-tr-1');
    const u = profile(x.name);
    const n = raw(u ? 'a' : 'span', 'mk-tr-name', x.name);
    if (u) n.href = u;
    l1.append(n, ' ', el('span', 'mk-side', x.buy ? 'bought' : 'sold'));
    if (token) {
      const a = raw('a', 'mk-tr-tok', x.s);
      a.href = `${href(x)}?t=${x.id}`;
      const i = logo(x.c, x.a, x.s, 'mk-logo mk-logo-s');
      a.prepend(i);
      l1.append(' ', a);
    }
    if (x.usd) l1.append(' ', raw('span', 'mk-tr-usd', big(x.usd)));
    const l2 = el('p', 'mk-tr-2 small muted');
    const t = raw('time', '', age(x.at));
    t.dateTime = new Date(x.at).toISOString();
    t.dataset.at = x.at;
    t.title = new Date(x.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    l2.append(t);
    if (x.px > 0) l2.append(' · ', raw('span', '', price(x.px)));
    const s = since(x);
    if (s) l2.append(' · ', s);
    mid.append(l1, l2);
    li.append(f, mid);
    if (act) li.append(act);
    return li;
  }
  setInterval(() => {
    if (!document.hidden) for (const t of document.querySelectorAll('.mk-tr time[data-at]')) t.textContent = age(Number(t.dataset.at));
  }, 10_000);
  // ---- the search: a name, or an address ----
  function search(input, box) {
    let turn = 0;
    let t = null;
    let at = -1;
    const shut = () => {
      box.hidden = true;
      at = -1;
      input.setAttribute('aria-expanded', 'false');
    };
    const open = () => {
      box.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    };
    const links = () => [...box.querySelectorAll('a')];
    const say = (m) => {
      box.replaceChildren(el('p', 'small muted', m));
      open();
    };
    async function go() {
      const q = input.value.trim();
      const mine = (turn += 1);
      if (q.length < 2) {
        shut();
        return;
      }
      if (box.hidden) say('Looking…');
      try {
        const r = await api('GET', `/api/market/find?q=${encodeURIComponent(q)}`);
        if (mine !== turn) return;
        if (!r.list.length) {
          say('No token with a market was found.');
          return;
        }
        box.replaceChildren(
          ...r.list.map((x) => {
            const a = el('a', 'mk-hit');
            a.href = href(x);
            const w = el('span', 'mk-hit-who');
            const s = raw('strong', '', x.s);
            w.append(s, raw('span', 'small muted', x.n));
            if (x.own) s.after(el('span', 'stamp stamp-safe', 'ours'));
            const p = el('span', 'mk-hit-n');
            p.append(raw('span', '', price(x.usd)), raw('span', 'small muted', big(x.liq)));
            p.title = 'Price and liquidity';
            a.append(pic(x), w, p);
            return a;
          }),
          el('p', 'small muted', 'Anyone can copy a name and a logo. Compare the address with the one on the official site.')
        );
        at = -1;
        open();
      } catch (e) {
        if (mine === turn) say(e.message);
      }
    }
    input.setAttribute('aria-controls', box.id);
    input.setAttribute('aria-expanded', 'false');
    input.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(go, 280);
    });
    input.addEventListener('focus', () => {
      if (box.childElementCount && input.value.trim().length > 1) open();
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.mk-search')) shut();
    });
    input.addEventListener('keydown', (e) => {
      const l = links();
      if (e.key === 'Escape') {
        shut();
        return;
      }
      if (!l.length || box.hidden || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      at = (at + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length;
      l.forEach((a, i) => a.classList.toggle('is-at', i === at));
      l[at].scrollIntoView({ block: 'nearest' });
    });
    input.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const l = links();
      if (!box.hidden && l.length) location.href = l[Math.max(0, at)].href;
      else {
        clearTimeout(t);
        go();
      }
    });
  }
  // ---- "show my trades": asked once, then only when one presses it ----
  const ASKED = 'fw-market-asked';
  let mine = null;
  let after = () => {};
  async function askOpen() {
    const box = $('#mk-open');
    if (!box) {
      location.href = '/signup';
      return;
    }
    const err = $('#mk-open-error');
    err.textContent = '';
    try {
      mine = await api('GET', '/api/people');
    } catch (e) {
      return void window.alert(e.message);
    }
    const m = mine.me;
    if (m.closed) return;
    face(m.name, null, $('#mk-open-face'));
    if (m.photo && !m.hidden) {
      const i = el('img');
      i.alt = '';
      i.src = `/api/people/photo/${m.photo}`;
      $('#mk-open-face').replaceChildren(i);
    }
    $('#mk-open-namebox').hidden = !!m.name;
    $('#mk-open-amounts').checked = !!(m.share && m.share.amounts);
    const sel = $('#mk-open-wallet');
    const use = m.share ? m.share.wallet : FW.wallet || 'main';
    sel.replaceChildren(
      ...m.wallets.map((w) => {
        const o = el('option', '', w.name || (w.id === 'main' ? 'Main' : `Imported wallet ${w.no}`));
        if (w.name) o.translate = false;
        o.value = w.id;
        return o;
      })
    );
    sel.value = m.wallets.some((w) => w.id === use) ? use : 'main';
    box.hidden = false;
    $('#mk-open-title').focus(); // on the question, never on one of its answers
  }
  function setupOpen() {
    const box = $('#mk-open');
    if (!box) return;
    const done = () => {
      box.hidden = true;
      try {
        localStorage.setItem(ASKED, '1');
      } catch {
        /* private mode */
      }
    };
    $('#mk-open-no').addEventListener('click', done);
    box.addEventListener('click', (e) => {
      if (e.target === box) done();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !box.hidden) done();
    });
    $('#mk-open-yes').addEventListener('click', async (e) => {
      const err = $('#mk-open-error');
      err.textContent = '';
      const b = e.currentTarget;
      b.disabled = true;
      try {
        if (!mine.me.name) {
          await api('POST', '/api/chat/nickname', { nickname: $('#mk-open-name').value.trim() });
          mine.me.name = $('#mk-open-name').value.trim();
        }
        const s = mine.me.share;
        const w = $('#mk-open-wallet').value;
        if (s && s.wallet !== w && b.dataset.sure !== w) {
          b.dataset.sure = w;
          throw new Error('With another wallet, your performance starts again from zero. Press once more to confirm.');
        }
        await api('POST', '/api/people/share', {
          on: true,
          wallet: w,
          buys: !!(s && s.buys),
          agree: mine.version,
          open: true,
          amounts: $('#mk-open-amounts').checked,
          agreeOpen: mine.openVersion,
        });
        done();
        if (info.me) {
          info.me.open = true;
          info.me.name = mine.me.name;
        }
        after();
      } catch (x) {
        err.textContent = x.message;
      }
      b.disabled = false;
    });
  }
  /** the first time somebody comes with an account */
  function first(f) {
    after = f;
    setupOpen();
    let asked = true;
    try {
      asked = localStorage.getItem(ASKED) === '1';
    } catch {
      /* private mode: not asked at each page */
    }
    if (IN && info.me && !info.me.open && !asked) askOpen();
  }
  const follow = (name, on) => api('POST', '/api/people/follow', { name, on });
  window.FWMarket = {
    $,
    api,
    el,
    raw,
    root,
    IN,
    BASE,
    price,
    big,
    count,
    pct,
    tone,
    age,
    face,
    logo,
    pic,
    badge,
    href,
    chainOf,
    start,
    info: () => info,
    trade,
    since,
    search,
    askOpen,
    first,
    follow,
    profile,
    sub,
  };
})();
