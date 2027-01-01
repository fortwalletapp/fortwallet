'use strict';
// The record of the three bots of the house, for anyone (/bots): what they are worth, each trade that is over, good or bad, and how many tokens they looked at today.
(function () {
  const U = window.FWTraderUI;
  const $ = (q) => document.querySelector(q);
  const { el, raw } = U;
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  async function show() {
    let r;
    try {
      const x = await fetch('/api/bots/record', { headers: { Accept: 'application/json' } });
      if (!x.ok) return;
      r = await x.json();
    } catch {
      return;
    }
    const box = $('#tb-kinds');
    box.removeAttribute('aria-busy');
    for (const b of r.list) {
      const c = box.querySelector(`[data-kind="${b.kind}"]`);
      const p = c.querySelector('.tb-pct');
      p.textContent = U.pct(b.pct);
      p.className = `tb-pct ${U.tone(b.pct)}`;
      c.querySelector('.tb-since').replaceChildren(el('span', '', 'since'), ' ', raw('span', '', day(b.since)));
      U.curve(c.querySelector('.tb-curve'), b.curve, b.put);
      U.facts(c.querySelector('.tb-facts'), b.sum, b.open, b.opts);
    }
    real(r.real || []);
    const s = $('#tb-sight');
    const n = r.sight.small + r.sight.large;
    if (n) {
      s.replaceChildren(el('i'), raw('b', '', n.toLocaleString('en-US')), ' ', el('span', '', 'tokens looked at in the last 24 hours'));
      s.hidden = false;
    }
    const l = r.list
      .flatMap((b) => b.past.map((d) => ({ ...d, kind: b.kind })))
      .sort((a, b) => b.end - a.end)
      .slice(0, 14);
    $('#tb-last').replaceChildren(
      ...(l.length
        ? l.map((d) => {
            const li = el('li');
            const w = el('span', 'tb-list-w');
            w.append(U.token(d), ' ', el('small', 'muted', { careful: 'Cautious', balanced: 'Balanced', bold: 'Bold' }[d.kind]));
            const y = el('small', 'muted tb-list-y');
            y.append(U.OUT[d.why] || '');
            li.append(w, raw('b', U.tone(d.pct), U.pct(d.pct)), y, raw('small', 'muted tb-list-t', U.ago(d.end, r.now)));
            return li;
          })
        : [el('li', 'muted', 'No trade is finished yet.')])
    );
  }
  /** the bot of the house that works with real money: its pocket, its trades, and the proof of each one */
  function real(list) {
    const box = $('#tb-real');
    if (!box) return;
    $('#real').hidden = !list.length;
    box.replaceChildren(
      ...list.map((b) => {
        const c = el('article', 'card tb-real-one');
        const h = el('header', 'tb-real-h');
        const t = el('div');
        t.append(raw('h3', '', b.name), el('p', 'small muted', { careful: 'Cautious', balanced: 'Balanced', bold: 'Bold' }[b.kind]));
        const v = el('div', 'tb-big');
        v.append(raw('b', '', U.usd(b.worth)), raw('em', U.tone(b.pct), U.pct(b.pct)));
        h.append(t, v);
        const link = (x, text, url) => {
          const a = x ? raw('a', 'mono', text) : el('a', '', text);
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          return a;
        };
        const p = el('p', 'tb-real-p');
        for (const x of b.pockets)
          p.append(
            el('span', '', 'Its pocket on'),
            ' ',
            raw('b', '', x.name),
            ' ',
            link(true, `${x.address.slice(0, 8)}…${x.address.slice(-6)}`, `${x.explorer}/address/${x.address}`),
            ' '
          );
        const dl = el('dl', 'tb-facts');
        U.facts(dl, b.sum, b.list.length);
        const curve = el('div', 'tb-curve');
        U.curve(curve, b.curve, b.put || b.worth);
        const at = (id) => {
          const s = el('span', 'tb-proofs');
          (b.proofs[id] || []).forEach((y, i) => {
            const q = b.pockets.find((z) => z.chainId === y.c);
            if (!q) return;
            if (i) s.append(' ');
            s.append(link(false, y.k === 'buy' ? 'bought' : 'sold', `${q.explorer}/tx/${y.h}`));
          });
          return s;
        };
        const ul = el('ul', 'tb-list');
        for (const d of [...b.list.map((x) => ({ ...x, now: true })), ...b.past].slice(0, 20)) {
          const li = el('li');
          const w = el('span', 'tb-list-w');
          w.append(U.token(d), ' ', at(d.id));
          const g = d.now ? ((d.got + d.value) / d.usd - 1) * 100 : d.pct;
          const y = el('small', 'muted tb-list-y', d.now ? 'it holds it now' : U.OUT[d.why] || '');
          li.append(w, raw('b', U.tone(g), U.pct(g)), y, raw('small', 'muted tb-list-t', U.ago(d.now ? d.at : d.end)));
          ul.append(li);
        }
        c.append(
          h,
          p,
          curve,
          dl,
          ...(ul.children.length
            ? [ul]
            : [el('p', 'muted', 'It has not bought anything yet. It waits for a token that fits all its rules.')])
        );
        return c;
      })
    );
  }
  show();
  FW.every(() => show(), 20_000);
})();
