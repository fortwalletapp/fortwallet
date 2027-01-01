'use strict';
/* An address made to be taken for another one. A thief pays a few cents from an address that begins and ends like the one of somebody you know, and waits for you to copy it from your history.
   This file finds such a copy among the addresses that you know, and shows where it leaves the real one. It only reads letters: it runs in the page, and in the tests. */
(function (root) {
  const small = (x) => /^(0x|bc1)/i.test(x);
  /** capitals make another address on Solana and in the old addresses of Bitcoin, nowhere else */ const same = (x) =>
    small(x) ? x.toLowerCase() : x;
  /** the letters that people look at, three at each end: a thief in a hurry copies no more. What every address of a kind begins with (0x, bc1q) says nothing */
  const ends = (x) => {
    const from = /^0x/.test(x) ? 2 : /^bc1/.test(x) ? 4 : 0;
    return `${x.slice(from, from + 3)} ${x.slice(-3)}`;
  };
  /** the address that one knows and that this one imitates, if any */
  const find = (to, known) => {
    const t = same(String(to));
    return known.find((k) => {
      if (!k || /^0x/i.test(k) !== /^0x/i.test(t)) return false;
      const n = same(k);
      return n !== t && ends(n) === ends(t);
    });
  };
  const groups = (x) => String(x).match(/.{1,4}/g) || [];
  /** both, in groups of four letters: which ones differ (off), and the one that differs the most (at). That one is asked for: the last letters are the same, so they prove nothing here */
  const apart = (known, to) => {
    const a = groups(same(known));
    const b = groups(same(to));
    const count = (i) => {
      let n = 0;
      for (let k = 0; k < 4; k += 1) if ((a[i] || '')[k] !== b[i][k]) n += 1;
      return n;
    };
    const off = b.map((g, i) => g !== a[i]);
    let at = -1;
    let most = 0;
    b.forEach((g, i) => {
      const n = count(i);
      if (g.length === 4 && n > most) {
        most = n;
        at = i;
      }
    });
    return { known: groups(known), to: groups(to), off, at };
  };
  /** the two, one above the other. name: who the one that is known belongs to */
  function view({ name, known, to }) {
    const d = apart(known, to);
    const el = (t, c, x) => {
      const e = document.createElement(t);
      if (c) e.className = c;
      if (x !== undefined) e.textContent = x;
      return e;
    };
    const box = el('div', 'alike');
    for (const mine of [false, true]) {
      const who = el('span', 'alike-who', mine ? 'This one' : name || 'The one you know');
      if (!mine && name) who.translate = false;
      const line = el('code', `alike-a${mine ? ' is-this' : ''}`);
      line.translate = false;
      (mine ? d.to : d.known).forEach((g, i) =>
        line.append(el('span', `${d.off[i] === false ? '' : 'is-off'}${mine && i === d.at ? ' is-ask' : ''}`.trim(), g))
      );
      box.append(who, line);
    }
    return box;
  }
  const api = { find, apart, view, same };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.FW = root.FW || {}).alike = api;
})(typeof window === 'undefined' ? globalThis : window);
