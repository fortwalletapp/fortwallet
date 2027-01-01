'use strict';
// The assistant's window on the public pages (lib/assist.js answers). What it writes is shown as letters; the only links are pages of this site.
// Recovery words and keys are recognized here, before anything leaves the browser. The conversation lives in this page: closing it forgets it.
(function () {
  const root = document.getElementById('as');
  if (!root || document.documentElement.classList.contains('embed')) return;
  const $ = (q) => root.querySelector(q);
  const box = $('#as-box');
  const list = $('#as-list');
  const input = $('#as-q');
  const form = $('#as-form');
  const tips = $('#as-tips');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const past = [];
  let busy = false;
  let from = null;
  let turn = 0;
  const PAGES =
    /(^|[\s(“"'])(\/(?:app(?:\/[a-z]+)?|faq|fees|security|score|check|cleanup|lock(?:\/new)?|pnl|news|signup|login|recover|terms|privacy)(?:#[a-z-]+)?)(?=$|[\s.,;:!?)”"'，。；：！？）])/g;
  // ---- a secret never leaves: twelve words (their first four letters are enough to know them), keys, key files
  let BIP = null;
  const words = () => {
    if (!BIP) {
      const l = window.FW_WORDS || '';
      BIP = new Set();
      for (let i = 0; i < l.length; i += 4) BIP.add(l.slice(i, i + 4).trim());
    }
    return BIP;
  };
  const secret = (t) => {
    let n = 0;
    for (const w of t
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter(Boolean)) {
      n = w.length > 2 && w.length < 9 && words().has(w.slice(0, 4)) ? n + 1 : 0;
      if (n >= 11) return true;
    }
    return (
      /(^|[^0-9a-zA-Z])(0x)?[0-9a-fA-F]{64}(?![0-9a-zA-Z])/.test(t) ||
      /(^|[^0-9A-Za-z])[1-9A-HJ-NP-Za-km-z]{64,90}(?![0-9A-Za-z])/.test(t) ||
      /(^|[^0-9A-Za-z])[5KL][1-9A-HJ-NP-Za-km-z]{50,51}(?![0-9A-Za-z])/.test(t) ||
      /\[\s*\d{1,3}(\s*,\s*\d{1,3}){20,}/.test(t)
    );
  };
  /** the words of an answer, with the pages of the site as links, by their name */
  let names = {};
  const nameOf = (path) => (names[path] ? (window.FW_T || String)(names[path]) : path);
  function fill(p, text) {
    p.replaceChildren();
    let i = 0;
    for (const m of text.matchAll(PAGES)) {
      const at = m.index + m[1].length;
      p.append(text.slice(i, at));
      const a = el('a', '', nameOf(m[2]));
      a.href = m[2];
      p.append(a);
      i = at + m[2].length;
    }
    p.append(text.slice(i));
    return p;
  }
  const down = () => {
    list.scrollTop = list.scrollHeight;
  };
  function say(who, text, extra) {
    const li = el('li', `as-m is-${who}`);
    const p = el('p');
    p.translate = false;
    li.append(p);
    if (extra) li.append(extra);
    list.append(li);
    if (text !== undefined) fill(p, text);
    down();
    return { li, p };
  }
  const own = (text, cls = 'is-bot') => {
    const li = el('li', `as-m ${cls}`);
    li.append(el('p', '', text));
    list.append(li);
    down();
    return li;
  };
  /** the answer appears as if it was typed. Asked for less movement: at once */
  async function type(p, text) {
    const me = turn;
    if (calm || text.length > 1400) {
      fill(p, text);
      down();
      return;
    }
    const parts = text.split(/(?<=\s)|(?<=[，。；：！？、])/);
    const step = Math.max(1, Math.round(parts.length / 70));
    for (let i = step; i < parts.length && me === turn; i += step) {
      p.textContent = parts
        .slice(0, i)
        .join('')
        .replace(PAGES, (z, before, path) => before + nameOf(path));
      down();
      await new Promise((r) => {
        setTimeout(r, 22);
      });
    }
    fill(p, text);
    down();
  }
  const chips = (l) => {
    tips.replaceChildren(
      ...l.map((q) => {
        const b = el('button', '', q);
        b.type = 'button';
        b.translate = false;
        b.addEventListener('click', () => send(q));
        return b;
      })
    );
    tips.hidden = !l.length;
  };
  const first = [...tips.querySelectorAll('button')];
  for (const b of first) b.addEventListener('click', () => send(b.textContent));
  async function send(raw) {
    const q = String(raw || '').trim();
    if (!q || busy) return;
    if (secret(q)) {
      input.value = '';
      own('Stop: this looks like recovery words or a private key. Never write them anywhere. Nothing was sent.', 'is-bot is-stop');
      own('Looking for a transaction? Paste its number in "Where is my money?", inside your wallet.');
      return;
    }
    busy = true;
    const me = turn;
    form.classList.add('is-busy');
    input.value = '';
    size();
    tips.hidden = true;
    say('me', q);
    const w = el('li', 'as-m is-bot as-wait');
    w.append(el('span'), el('span'), el('span'));
    w.setAttribute('aria-label', 'The assistant is writing');
    list.append(w);
    down();
    try {
      const r = await fetch('/api/assist', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q, past: past.slice(-4) }),
      });
      const j = await r.json().catch(() => ({}));
      if (me !== turn) return;
      w.remove();
      if (!r.ok) own(j.error || 'The assistant cannot answer right now. Read the FAQ, or write to us.');
      else {
        names = j.names || {};
        if (j.a) {
          const m = say('bot');
          if (!j.ai) {
            m.li.prepend(el('small', 'as-from', 'From our FAQ'));
            if (j.title) {
              const s = el('strong', '', j.title);
              s.translate = false;
              m.li.insertBefore(s, m.p);
            }
          }
          await type(m.p, j.a);
          past.push({ q, a: j.a });
        } else
          own(
            'I do not have the answer to this. The question goes to the team, without your name, and the answer will be added. You can also write to fortwalletapp@gmail.com.'
          );
        if (me === turn) chips((j.more || []).slice(0, 3));
      }
    } catch {
      if (me === turn) {
        w.remove();
        own('The connection is lost. Try again in a moment.');
      }
    }
    if (me === turn) {
      busy = false;
      form.classList.remove('is-busy');
      if (matchMedia('(hover: hover)').matches) input.focus();
    }
  }
  function size() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
  }
  function open(q) {
    from = document.activeElement;
    box.hidden = false;
    root.classList.add('is-open');
    document.documentElement.classList.add('as-on');
    if (typeof q === 'string' && q.trim()) send(q);
    else input.focus();
    down();
  }
  function close() {
    box.hidden = true;
    root.classList.remove('is-open');
    document.documentElement.classList.remove('as-on');
    if (from && from.focus) from.focus();
  }
  $('#as-open').addEventListener('click', () => open());
  $('#as-close').addEventListener('click', close);
  $('#as-new').addEventListener('click', () => {
    turn += 1;
    busy = false;
    past.length = 0;
    form.classList.remove('is-busy');
    [...list.children].slice(1).forEach((x) => x.remove());
    tips.replaceChildren(...first);
    tips.hidden = false;
    input.value = '';
    size();
    input.focus();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    send(input.value);
  });
  input.addEventListener('input', size);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(input.value);
    }
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });
  const bar = document.getElementById('as-bar');
  if (bar)
    bar.addEventListener('submit', (e) => {
      e.preventDefault();
      const i = bar.querySelector('input');
      const q = i.value;
      i.value = '';
      open(q);
    });
  if (bar && window.IntersectionObserver)
    new IntersectionObserver((l) => root.classList.toggle('is-near', l[l.length - 1].isIntersecting)).observe(bar); // on the home page, the button waits until the box is out of sight
  if (location.hash === '#ask') open();
})();
