'use strict';
(function () {
  const FW = window.FW;
  const { $, api } = FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const sign = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${FW.usd(Math.abs(n))}`;
  const cls = (n) => (Math.abs(n) < 0.005 ? '' : n > 0 ? 'chg-up' : 'chg-down');
  const qty = (n) => (n >= 1 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(Number(n.toPrecision(4))));
  (async () => {
    const [ch, r] = await Promise.all([FW.getChains(), api('GET', '/api/pnl')]);
    const by = new Map([...ch.chains, ...(ch.solana ? [ch.solana] : [])].map((c) => [c.id, c]));
    const put = (s, n) => {
      $(s).textContent = sign(n);
      $(s).className = `pnl-big ${cls(n)}`;
    };
    put('#pnl-open', r.open);
    put('#pnl-done', r.realized);
    $('#pnl-note').textContent = !r.rows.length
      ? 'No purchase recorded yet. Your next purchases will appear here by themselves.'
      : r.incomplete
        ? 'Some tokens have no price right now and are not counted.'
        : '';
    $('#pnl-list').replaceChildren(
      ...r.rows.map((p) => {
        const c = by.get(p.chainId);
        const li = el('li', 'card dc');
        const id = el('div', 'dc-id');
        const t = el('div');
        const s = el('strong', '', p.symbol);
        s.setAttribute('translate', 'no');
        t.append(s, el('span', 'small muted', c ? `on ${c.name}` : ''));
        id.append(FW.tokenMark({ chain: c || { id: p.chainId }, address: p.token, symbol: p.symbol }), t);
        const px = el('div', 'dc-px');
        px.append(el('strong', p.open === null ? '' : cls(p.open), p.open === null ? '—' : sign(p.open)));
        if (p.openPct !== null) {
          const e = FW.changeEl(p.openPct * 100);
          e.title = 'Since you bought';
          px.append(e);
        }
        const f = el('dl', 'dc-facts');
        const fact = (k, v) => {
          const d = el('div');
          d.append(el('dt', '', k), el('dd', '', v));
          f.append(d);
        };
        if (p.qty > 0) {
          fact('You hold', qty(p.qty));
          fact('Average price paid', p.avg === null ? '—' : FW.price(p.avg));
          fact('Price now', p.price === null ? '—' : FW.price(p.price));
        } else fact('You hold', '0');
        if (p.realized) fact('On what you sold', sign(p.realized));
        li.append(id, px, f);
        if (c) {
          const go = el('div', 'dc-go');
          if (p.qty > 0) {
            const a = el('a', 'btn btn-neutral btn-sm', 'Sell');
            a.href = `/app/buy?side=sell&chain=${c.id}`;
            go.append(a);
          }
          const b = el('a', 'btn btn-neutral btn-sm', 'Set an alert');
          b.href = `/app/alerts?chain=${c.id}&ca=${encodeURIComponent(p.token)}`;
          go.append(b);
          li.append(go);
        }
        return li;
      })
    );
  })().catch((e) => {
    $('#pnl-note').textContent = e.message;
    $('#pnl-open').textContent = '—';
    $('#pnl-done').textContent = '—';
  });
})();
