'use strict';
// The chat of the town (lib/chat.js, public/js/world/talk.js, public/js/chat.js): what the server, the pages and the 3D have in common. Which words of a message are a token ($FORT, or the address
// of its contract), and the colour of the neon of each badge.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWTalk = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const MOST = 500;
  const REFS = 3;
  /* tokens shown under one message */ const SHORT = 120; /* what a balloon holds: the rest is read in the chat */
  /** copper, blue, violet, gold: the enamel of the four badges (img/badges), as a tube of light */ const NEON = [
    '#FF9A5C',
    '#3FA2FF',
    '#B667FF',
    '#FFD24A',
  ];
  const neon = (level) => NEON[level] || NEON[0];
  // $FORT but never $50; 0x and 40 figures; an address of Solana is 32 bytes written in base 58: 43 or 44 letters most of the time, never fewer than 32, with figures and capitals in it
  const TOKEN =
    /(^|[^\w$])(\$[A-Za-z][A-Za-z0-9_]{0,14})(?![\w])|(^|[^0-9a-zA-Z])(0x[0-9a-fA-F]{40})(?![0-9a-zA-Z])|(^|[^0-9a-zA-Z])([1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9a-zA-Z])/g;
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  /** the length of what is written in base 58, in bytes */ const bytes = (s) => {
    let n = 0n;
    let z = 0;
    for (const c of s) {
      const i = B58.indexOf(c);
      if (i < 0) return 0;
      n = n * 58n + BigInt(i);
    }
    while (z < s.length && s[z] === '1') z += 1;
    let l = 0;
    while (n > 0n) {
      l += 1;
      n >>= 8n;
    }
    return l + z;
  };
  const isSol = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && /\d/.test(s) && /[A-Z]/.test(s) && bytes(s) === 32;
  /** 'sym', 'evm' or 'sol': what a mention is */ const kind = (r) => (r[0] === '$' ? 'sym' : /^0x/i.test(r) ? 'evm' : 'sol');
  /** the same mention, however it is written */ const key = (r) =>
    kind(r) === 'sol' ? r : kind(r) === 'sym' ? r.toUpperCase() : r.toLowerCase();
  /** a message in pieces: [{ t: 'words' }, { r: '$FORT' }, ...] */
  function split(text) {
    const s = String(text || '');
    const out = [];
    let at = 0;
    TOKEN.lastIndex = 0;
    let m;
    while ((m = TOKEN.exec(s))) {
      const r = m[2] || m[4] || m[6];
      if (m[6] && !isSol(r)) continue;
      const from = m.index + (m[1] ?? m[3] ?? m[5] ?? '').length;
      if (from > at) out.push({ t: s.slice(at, from) });
      out.push({ r });
      at = from + r.length;
    }
    if (at < s.length) out.push({ t: s.slice(at) });
    return out;
  }
  /** the tokens that a message names, each one once */ const refs = (text) => {
    const seen = new Set();
    const l = [];
    for (const x of split(text))
      if (x.r && !seen.has(key(x.r))) {
        seen.add(key(x.r));
        l.push(x.r);
      }
    return l;
  };
  /** a long address is hard to read: its two ends */ const brief = (r) =>
    kind(r) === 'sym' ? r.toUpperCase() : `${r.slice(0, 6)}…${r.slice(-4)}`;
  return { MOST, REFS, SHORT, NEON, neon, split, refs, kind, key, brief, isSol };
});
