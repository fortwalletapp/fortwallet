'use strict';
// Crypto news, live (lib/news.js): a screen where the messages of the official channels go by, the newest first. It moves by itself, stops as soon as somebody touches it, and starts
// again. The words of the channels are shown as text, never as code; the only link of a message leads to its original. The same script draws the line of the wallet page (#nw-strip).
(function () {
  const { $ } = window.FW;
  const root = $('#nw-root');
  const strip = $('#nw-strip');
  if (!root && !strip) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const locale = document.documentElement.lang || undefined;
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const raw1 = (t, c, x) => {
    const e = el(t, c, x);
    e.translate = false;
    return e;
  };
  let v = '';
  let items = [];
  let seen = new Set();
  let tag = '';
  let coin = '';
  const get = async (n) => {
    const r = await fetch(`/api/news?n=${n}${v ? `&v=${v}` : ''}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('no answer');
    return r.json();
  };
  const clock = (ms) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const dayOf = (ms) => {
    const d = new Date(ms);
    const t = new Date();
    const y = new Date(Date.now() - 86_400_000);
    return d.toDateString() === t.toDateString()
      ? 'Today'
      : d.toDateString() === y.toDateString()
        ? 'Yesterday'
        : d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  };
  const ago = (ms) => {
    const m = Math.max(0, Math.round((Date.now() - ms) / 60_000));
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
  };
  const hue = (s) => {
    let h = 0;
    for (const c of s) h = (h * 33 + c.charCodeAt(0)) % 360;
    return h;
  };

  // ---- the line of the wallet page: the last titles go by ----
  if (strip)
    (async () => {
      try {
        const r = await get(12);
        if (!r.items || !r.items.length) return;
        const roll = $('#nw-roll');
        const line = () =>
          r.items.map((x) => {
            const s = raw1('span', 'nw-one');
            s.append(el('b', '', x.name), ` ${x.title}`);
            return s;
          });
        roll.replaceChildren(
          ...line(),
          ...(calm
            ? []
            : line().map((e) => {
                e.setAttribute('aria-hidden', 'true');
                return e;
              }))
        );
        roll.style.setProperty('--t', `${Math.max(40, Math.round(r.items.reduce((n, x) => n + x.title.length + x.name.length, 0) / 9))}s`);
        strip.hidden = false;
      } catch {
        /* without news, the page is the same */
      }
    })();
  if (!root) return;

  // ---- the screen ----
  const screen = $('#nw-screen');
  const list = $('#nw-list');
  const play = $('#nw-play');
  let moving = !calm;
  let rest = 0;
  let at = 0;
  let last = 0;
  let auto = false;
  const setPlay = (on) => {
    moving = on;
    play.setAttribute('aria-pressed', String(on));
    play.textContent = on ? 'Pause' : 'Play';
    root.dataset.moving = on ? '1' : '0';
  };
  const pause = (ms = 7000) => {
    rest = Math.max(rest, performance.now() + ms);
  };
  /** the numbers of a sentence stand out: money, shares, quantities */
  function light(text, into) {
    let i = 0;
    for (const m of text.matchAll(
      /(?:[$€£₩]\s?)?\d[\d,.]*(?:\s?(?:%|bn|billion|million|trillion|[KMBT]\b))?(?:\s(?:BTC|ETH|SOL|XRP|USDT|USDC|BNB)\b)?/g
    )) {
      if (!/[$€£₩%]|\d{3}|(billion|million|trillion|BTC|ETH|SOL|XRP|USDT|USDC|BNB)$/.test(m[0]) || /^(19|20)\d\d$/.test(m[0])) continue;
      into.append(text.slice(i, m.index));
      into.append(el('b', 'nw-n', m[0].replace(/[,.]$/, '')));
      i = m.index + m[0].replace(/[,.]$/, '').length;
    }
    into.append(text.slice(i));
    return into;
  }
  const TAG = { rules: 'Law', hacks: 'Hacks', whales: 'Whales', markets: 'Markets', stable: 'Stablecoins' };
  function row(x, fresh) {
    const li = el('li', `nw-item${x.hot ? ' is-hot' : ''}${fresh ? ' is-new' : ''}`);
    li.dataset.id = x.id;
    const side = el('div', 'nw-side');
    const t = raw1('time', '', clock(x.at));
    t.dateTime = new Date(x.at).toISOString();
    side.append(t);
    const a = el('article');
    const from = el('p', 'nw-from');
    const face = raw1('span', 'nw-face', x.name[0]);
    face.style.setProperty('--h', hue(x.name));
    from.append(face, raw1('strong', '', x.name));
    if (x.also.length) from.append(raw1('span', 'nw-also', `+ ${x.also.join(', ')}`));
    if (x.hot) from.append(el('span', 'nw-hot', 'Just in'));
    a.append(from, light(x.title, raw1('h3', '')));
    if (x.body) a.append(light(x.body, raw1('p', 'nw-body')));
    const m = el('p', 'nw-meta');
    for (const c of x.coins) m.append(raw1('span', 'nw-coin', c));
    for (const k of x.tags.slice(0, 2)) if (TAG[k]) m.append(el('span', 'nw-tag', TAG[k]));
    const o = el('a', '', 'The original');
    o.href = x.url;
    o.target = '_blank';
    o.rel = 'noopener noreferrer nofollow';
    m.append(o);
    a.append(m);
    li.append(side, a);
    return li;
  }
  const wanted = () => items.filter((x) => (!tag || x.tags.includes(tag)) && (!coin || x.coins.includes(coin)));
  function draw(news = new Set()) {
    const l = wanted();
    const out = [];
    let d = '';
    for (const x of l) {
      const k = dayOf(x.at);
      if (k !== d) {
        out.push(el('li', 'nw-day', k));
        d = k;
      }
      out.push(row(x, news.has(x.id)));
    }
    if (!l.length)
      out.push(
        el(
          'li',
          'nw-empty',
          items.length
            ? 'Nothing about this in the last 72 hours.'
            : 'The channels are being read. The first messages arrive in a few seconds.'
        )
      );
    else out.push(el('li', 'nw-end', 'That is all for 72 hours. Older messages are deleted.'));
    list.replaceChildren(...out);
  }
  function tape(l) {
    const b = $('#nw-tape');
    b.hidden = !l || !l.length;
    if (b.hidden) return;
    b.replaceChildren(
      ...l.map((x) => {
        const s = raw1('span', x.change >= 0 ? 'is-up' : 'is-down');
        s.append(
          el('b', '', x.symbol),
          ` $${x.usd.toLocaleString('en-US', { maximumFractionDigits: x.usd >= 1000 ? 0 : 2 })} `,
          el('i', '', `${x.change >= 0 ? '+' : '−'}${Math.abs(x.change).toFixed(1)}%`)
        );
        return s;
      })
    );
  }
  async function load() {
    try {
      const r = await get(200);
      $('#nw-state').textContent = items.length || (r.items || []).length ? '' : 'The channels do not answer right now.';
      tape(r.tape);
      if (!r.same) {
        v = r.v;
        const news = new Set(seen.size ? r.items.filter((x) => !seen.has(x.id)).map((x) => x.id) : []);
        items = r.items;
        seen = new Set(items.map((x) => x.id));
        draw(news);
        if (news.size && moving) {
          auto = true;
          screen.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
          at = 0;
          pause(news.size ? 6000 : 0);
        }
        $('#nw-from').replaceChildren(
          ...r.channels.map((c) => {
            const li = el('li');
            const a = raw1('a', '', c.name);
            a.href = c.url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer nofollow';
            li.append(a);
            return li;
          })
        );
      }
      const newest = items[0];
      $('#nw-last').textContent = newest ? `Last message ${ago(newest.at)}` : '';
      root.dataset.ready = '1';
    } catch {
      $('#nw-state').textContent = items.length
        ? 'The connection is lost. We keep trying.'
        : 'The news cannot be read right now. We keep trying.';
      root.dataset.ready = '1';
    }
  }
  // the message that passes the middle of the screen lights up. By hand, all of them are bright
  let lit = null;
  function shine() {
    const box = screen.getBoundingClientRect();
    const e = document.elementFromPoint(box.left + box.width / 2, box.top + box.height * 0.42);
    const li = e && e.closest ? e.closest('.nw-item') : null;
    if (li === lit) return;
    if (lit) lit.classList.remove('is-lit');
    lit = li;
    if (li) li.classList.add('is-lit');
  }
  let held = false;
  screen.addEventListener('focusin', () => {
    held = !!screen.querySelector(':focus-visible');
  });
  screen.addEventListener('focusout', () => {
    held = false;
    run();
  });
  let dull = true;
  setInterval(() => {
    if (dull && !document.hidden) {
      dull = false;
      shine();
    }
  }, 250); // only after it moved
  /** it goes down slowly, a few dozen points a second, and starts again from the newest one */
  const FINE = 1 / Math.max(1, window.devicePixelRatio || 1);
  let going = false;
  let shown = -1;
  const BEAT = Math.max(24, 1000 / (26 * Math.max(1, window.devicePixelRatio || 1)));
  /** asked for only while it goes down, and no more often than a point of the screen changes: 26 of them a second */ const soon = () =>
    setTimeout(() => step(performance.now()), BEAT);
  const run = () => {
    if (!going) {
      going = true;
      last = 0;
      soon();
    }
  };
  function step(t) {
    if (!moving || rest === Infinity || held || document.hidden) {
      going = false;
      return;
    }
    const dt = Math.min(100, t - (last || t));
    last = t;
    if (t > rest) {
      if (Math.abs(screen.scrollTop - at) > 3) {
        at = screen.scrollTop;
        shown = at;
      }
      at += dt * 0.026;
      if (at >= screen.scrollHeight - screen.clientHeight - 1) {
        auto = true;
        screen.scrollTo({ top: 0, behavior: 'smooth' });
        at = 0;
        shown = 0;
        pause(3500);
      } else if (Math.abs(at - shown) >= FINE) {
        auto = true;
        shown = at;
        screen.scrollTop = at;
      }
    }
    soon();
  }
  // a finger that taps never "leaves": only a mouse holds the screen still
  for (const e of ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'])
    screen.addEventListener(e, () => pause(), { passive: true });
  const mouse = (f) => (e) => {
    if (e.pointerType === 'mouse') f();
  };
  screen.addEventListener(
    'pointerenter',
    mouse(() => {
      rest = Infinity;
    })
  );
  screen.addEventListener(
    'pointerleave',
    mouse(() => {
      rest = performance.now() + 600;
      run();
    })
  );
  screen.addEventListener(
    'scroll',
    () => {
      dull = true;
      if (!auto) at = screen.scrollTop;
      auto = false;
    },
    { passive: true }
  );
  play.addEventListener('click', () => {
    setPlay(!moving);
    rest = 0;
    run();
  });
  const full = $('#nw-full');
  if (root.requestFullscreen) {
    full.hidden = false;
    full.addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else
        $('#nw-wall')
          .requestFullscreen()
          .catch(() => {});
    });
  }
  for (const b of document.querySelectorAll('[data-tag],[data-coin]'))
    b.addEventListener('click', () => {
      tag = b.dataset.tag || '';
      coin = b.dataset.coin || '';
      for (const x of document.querySelectorAll('[data-tag],[data-coin]')) x.setAttribute('aria-pressed', String(x === b));
      draw();
      screen.scrollTop = 0;
      at = 0;
      pause(2500);
    });
  setPlay(moving);
  load();
  setInterval(() => {
    if (!document.hidden) load();
  }, 20_000);
  setInterval(() => {
    $('#nw-clock').textContent = new Date().toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      load();
      run();
    }
  });
  run();
})();
