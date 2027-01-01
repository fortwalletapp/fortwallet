'use strict';
// How a message of the chat is written on a page: its words, and a small card for each token that it names, with the price of now (public/js/talklib.js says which words are a token, lib/mentions.js
// makes the cards). Everything that somebody typed goes in as text. Used by the page of the chat (chat.js), by the town (world/talk.js) and by its balloons (world/words.js: on).
(function () {
  const FW = window.FW;
  const L = window.FWTalk;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const raw = (...a) => {
    const e = el(...a);
    e.translate = false;
    return e;
  };
  const now = new Map();
  /* the last numbers: key -> [usd, ch] */ const hear = new Set();
  const pct = (x) =>
    `${x >= 0 ? '▲' : '▼'} ${Math.abs(x) >= 1000 ? Math.round(Math.abs(x)).toLocaleString('en-US') : Math.abs(x).toFixed(1)}%`;
  const BIG = { TON: 'networks/ton', HYPE: 'networks/hyper-evm' };
  const face = (c) => (c.c === 0 ? `/img/crypto/${BIG[c.s] || `tokens/${String(c.s).toLowerCase()}`}.svg` : FW.tokenUrl(c.c, c.a, c.s));
  const num = (c) => now.get(c.k) || [c.usd, c.ch];
  const fill = (e) => {
    const x = now.get(e.dataset.tk) || JSON.parse(e.dataset.was || '[null,null]');
    const p = e.querySelector('.tkc-p');
    const ch = e.querySelector('.tkc-c');
    const text = x[0] ? FW.price(x[0]) : '—';
    if (p.textContent !== text) {
      const up = p.dataset.v && x[0] ? x[0] > Number(p.dataset.v) : null;
      p.textContent = text;
      p.dataset.v = x[0] || '';
      if (up !== null) {
        p.classList.remove('is-up', 'is-down');
        void p.offsetWidth;
        p.classList.add(up ? 'is-up' : 'is-down');
      }
    }
    ch.hidden = x[1] === null || x[1] === undefined;
    if (!ch.hidden) {
      ch.textContent = pct(x[1]);
      ch.className = `tkc-c ${x[1] >= 0 ? 'chg-up' : 'chg-down'}`;
    }
  };
  /** the card of a token: { k, c, a, s, n, usd, ch, on, to } */
  function card(c, go) {
    const e = el('button', 'tkc');
    e.type = 'button';
    e.dataset.tk = c.k;
    e.dataset.was = JSON.stringify([c.usd, c.ch]);
    const i = el('img');
    i.src = face(c);
    i.alt = '';
    i.width = i.height = 34;
    i.loading = 'lazy';
    i.addEventListener(
      'error',
      () => {
        i.replaceWith(raw('span', 'tkc-i', String(c.s).slice(0, 2)));
      },
      { once: true }
    );
    const t = el('span', 'tkc-t');
    t.append(
      raw('strong', '', `$${String(c.s).replace(/^\$/, '')}`),
      raw('small', '', c.on ? `${c.n && c.n !== c.s ? `${c.n} · ` : ''}${c.on}` : c.n || '')
    );
    const v = el('span', 'tkc-v');
    v.append(raw('span', 'tkc-p'), raw('span', 'tkc-c'));
    e.append(i, t, v);
    e.addEventListener('click', () => go(c));
    fill(e);
    return e;
  }
  /** what was written, in pieces: the names of tokens in colour, a long address by its two ends */
  function words(body, tags) {
    const by = new Map((tags || []).map(([k, c]) => [k, c]));
    const f = document.createDocumentFragment();
    for (const x of L.split(body)) {
      if (x.t !== undefined) {
        f.append(x.t);
        continue;
      }
      const c = by.get(L.key(x.r));
      const e = raw(
        'span',
        c ? 'tkc-w' : 'tkc-w is-plain',
        L.kind(x.r) === 'sym' ? x.r : c ? `$${String(c.s).replace(/^\$/, '')}` : L.brief(x.r)
      );
      if (L.kind(x.r) !== 'sym') e.title = x.r;
      f.append(e);
    }
    return f;
  }
  const cards = (tags, go) => {
    if (!tags || !tags.length) return null;
    const b = el('div', 'tkc-l');
    const seen = new Set();
    for (const [, c] of tags)
      if (!seen.has(c.k)) {
        seen.add(c.k);
        b.append(card(c, go));
      }
    return b;
  };
  /** the numbers of now, for what is on the screen */
  let busy = false;
  async function fresh() {
    if (busy || document.hidden) return;
    const keys = new Set(
      [...document.querySelectorAll('[data-tk]')]
        .filter((e) => e.offsetParent)
        .slice(-24)
        .map((e) => e.dataset.tk)
    );
    for (const f of hear) for (const k of f.keys()) keys.add(k);
    if (!keys.size) return;
    busy = true;
    try {
      const r = await FW.api('GET', `/api/chat/prices?k=${encodeURIComponent([...keys].slice(0, 24).join(','))}`);
      for (const [k, v] of Object.entries(r)) now.set(k, v);
      for (const e of document.querySelectorAll('[data-tk]')) fill(e);
      for (const f of hear) f.told();
    } catch {
      /* the last ones stay */
    } finally {
      busy = false;
    }
  }
  setInterval(fresh, 12_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) fresh();
  });
  window.FWCards = {
    card,
    cards,
    words,
    face,
    num,
    pct,
    fresh,
    /** { keys: () => [...], told: () => {} }: somebody else who shows prices */ on: (x) => hear.add(x),
  };
})();
