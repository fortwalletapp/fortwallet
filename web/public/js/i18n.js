'use strict';
// Shows what the pages write by themselves (messages, results, errors) in the visitor's language. The page itself arrives already
// translated from the server (lib/i18n-html.js). Loaded only when the language is not English; without a translation, English stays.
(function () {
  const I = window.FW_I18N;
  if (!I) return;
  const ATTR = ['placeholder', 'title', 'aria-label', 'data-info', 'data-why', 'alt', 'label'];
  const SKIP = '[translate="no"],script,style,textarea,.c-body,.mono,code';
  const mine = new WeakMap();
  const memo = new Map();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exact = new Map();
  const pats = [];
  for (const [k, v] of Object.entries(I.d)) {
    if (!/\{\d\}/.test(k)) {
      exact.set(k, v);
      continue;
    }
    // a sentence with holes: it is looked for by its longest piece, and read by a pattern that is made the first time that the piece is found
    let c = '';
    for (const p of k.split(/\{\d\}/)) if (p.length > c.length) c = p;
    pats.push({ k, v, c, re: null, names: null, n: k.replace(/\{\d\}/g, '').length });
  }
  const read = (p, x) => {
    if (!x.includes(p.c)) return null;
    if (!p.re) {
      p.names = [];
      p.re = new RegExp(
        `^${p.k
          .split(/(\{\d\})/)
          .map((q) => {
            const m = /^\{(\d)\}$/.exec(q);
            if (!m) return esc(q);
            p.names.push(m[1]);
            return '([\\s\\S]*?)';
          })
          .join('')}$`
      );
    }
    return p.re.exec(x);
  };
  pats.sort((a, b) => b.n - a.n); // the most precise sentence first
  function t(s, deep = 0) {
    const x = s.trim();
    if (!/[A-Za-z]{2}/.test(x)) return s;
    const hit = memo.get(x);
    if (hit !== undefined) return s.replace(x, () => hit);
    let r = exact.get(x);
    if (r === undefined && deep < 4 && x.length < 900)
      for (const p of pats) {
        const m = read(p, x);
        if (!m) continue;
        const g = {};
        p.names.forEach((n, i) => {
          g[n] = m[i + 1];
        });
        r = p.v.replace(/\{(\d)\}/g, (z, n) => t(g[n] || '', deep + 1)).trim();
        break;
      }
    if (r === undefined) r = x;
    if (memo.size > 3000) memo.clear();
    memo.set(x, r);
    return s.replace(x, () => r);
  }
  const skip = (n) => {
    const e = n.nodeType === 1 ? n : n.parentElement;
    return !e || !!e.closest(SKIP);
  };
  function text(n) {
    if (mine.get(n) === n.nodeValue || skip(n)) return;
    const v = t(n.nodeValue);
    if (v !== n.nodeValue) {
      mine.set(n, v);
      n.nodeValue = v;
    }
  }
  function attrs(e) {
    if (e.closest('[translate="no"]')) return;
    for (const a of ATTR) {
      const v = e.getAttribute(a);
      if (v) {
        const w = t(v);
        if (w !== v) e.setAttribute(a, w);
      }
    }
  }
  function all(n) {
    if (n.nodeType === 3) return text(n);
    if (n.nodeType !== 1) return undefined;
    attrs(n);
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (w.nextNode())
      if (w.currentNode.nodeType === 3) text(w.currentNode);
      else attrs(w.currentNode);
    return undefined;
  }
  new MutationObserver((l) => {
    for (const m of l) {
      if (m.type === 'childList') m.addedNodes.forEach(all);
      else if (m.type === 'characterData') text(m.target);
      else attrs(m.target);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTR });
  window.FW_T = t;
})();
