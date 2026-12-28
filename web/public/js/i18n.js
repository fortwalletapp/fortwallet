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
    const names = [];
    const re = k
      .split(/(\{\d\})/)
      .map((p) => {
        const m = /^\{(\d)\}$/.exec(p);
        if (!m) return esc(p);
        names.push(m[1]);
        return '([\\s\\S]*?)';
      })
      .join('');
    pats.push({ re: new RegExp(`^${re}$`), names, v, n: k.replace(/\{\d\}/g, '').length });
  }
  pats.sort((a, b) => b.n - a.n); // the most precise sentence first
  function t(s, deep = 0) {
    const x = s.trim();
    if (!/[A-Za-z]{2}/.test(x)) return s;
    const hit = memo.get(x);
    if (hit !== undefined) return s.replace(x, () => hit);
    let r = exact.get(x);
    if (r === undefined && deep < 4 && x.length < 900)
      for (const p of pats) {
        const m = p.re.exec(x);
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
