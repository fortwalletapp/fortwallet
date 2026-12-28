'use strict';
// Home page: the dates of the token (views/pages.js, tokenBand) in the language and at the hour of the visitor.
(function () {
  for (const t of document.querySelectorAll('time[data-day]')) {
    const d = new Date(t.dateTime);
    if (!Number.isNaN(d.getTime()))
      t.textContent = d.toLocaleString(document.documentElement.lang || undefined, {
        dateStyle: 'long',
        ...(t.dataset.day === 'time' ? { timeStyle: 'short' } : {}),
      });
  }
})();
// The three best 24-hour performances (lib/movers.js). The block stays hidden when there is nothing to show.
(function () {
  const FW = window.FW;
  const box = document.querySelector('#movers');
  if (!FW || !box) return;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const price = (n) => `$${n >= 1 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toPrecision(3)}`;
  async function load(n) {
    const r = await fetch('/api/movers')
      .then((x) => x.json())
      .catch(() => null);
    if (!r || !r.list.length) {
      if (n < 4) setTimeout(() => load(n + 1), 6000);
      return;
    } // the first visit after a restart fills the list
    document.querySelector('#movers-list').replaceChildren(
      ...r.list.map((t, i) => {
        const a = el('a', 'card mover');
        a.href = `/app/buy?chain=${t.chainId}${t.address ? `&ca=${encodeURIComponent(t.address)}` : ''}`;
        if (t.chainId > 1e12) a.href = '/app/receive';
        const img = el('img');
        img.alt = '';
        img.width = 44;
        img.height = 44;
        img.src = `/api/logo/${t.chainId}/${t.address || 'native'}?s=${encodeURIComponent(t.symbol)}`;
        const d = el('div', 'mover-txt');
        d.append(el('strong', '', t.symbol), el('span', 'small muted', t.name));
        const p = el('div', 'mover-px');
        p.append(el('strong', 'chg-up', `+${t.change.toFixed(1)}%`), el('span', 'small muted', price(t.usd)));
        const net = el('span', 'mover-net small');
        const ni = el('img');
        ni.alt = '';
        ni.width = 16;
        ni.height = 16;
        ni.src = FW.netUrl({ id: t.chainId, key: t.key, icon: t.icon }) || `/api/logo/${t.chainId}/native`;
        net.append(ni, `on ${t.chain}`);
        a.setAttribute('aria-label', `${i + 1}. ${t.name}, up ${t.change} percent in 24 hours, on ${t.chain}`);
        a.append(img, d, p, net);
        return a;
      })
    );
    document.querySelector('#movers-at').textContent =
      `Updated ${new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
    box.hidden = false;
  }
  load(0);
})();
