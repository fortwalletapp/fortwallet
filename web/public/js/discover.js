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
  const big = (n) => `$${n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}K`}`;
  let nets = [];
  let turn = 0;
  const BADGE = { ok: ['Checked', 'ok'], warn: ['Things to know', 'warn'], unknown: ['Not checked', 'off'] };
  const WHY = {
    'sell-tax': 'tax when you sell',
    'buy-tax': 'tax when you buy',
    'tax-change': 'the tax can be raised',
    pausable: 'transfers can be stopped',
    blacklist: 'wallets can be blocked',
    mintable: 'more tokens can be created',
    closed: 'its code is hidden',
    hook: 'a program can refuse transfers',
    'hidden-owner': 'it hides an owner',
    'cannot-sell-all': 'you cannot sell everything',
    balances: 'balances can be changed',
  };
  const age = (t) => {
    const h = (Date.now() - t) / 3_600_000;
    return h < 48 ? `${Math.max(1, Math.round(h))} hours old` : `${Math.round(h / 24)} days old`;
  };
  function row(c, t) {
    const li = el('li', 'card dc');
    const id = el('div', 'dc-id');
    const mark = FW.tokenMark({ chain: c, address: t.address, symbol: t.symbol });
    const tx = el('div');
    const s = el('strong', '', t.symbol);
    s.setAttribute('translate', 'no');
    const n = el('span', 'small muted', t.name);
    n.setAttribute('translate', 'no');
    tx.append(s, n);
    id.append(mark, tx);
    const px = el('div', 'dc-px');
    px.append(el('strong', '', FW.price(t.usd)), FW.changeEl(Math.round(t.change * 100) / 100) || el('span'));
    const f = el('dl', 'dc-facts');
    const fact = (k, v) => {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      f.append(d);
    };
    fact('Traded in 24 h', big(t.vol));
    fact('In its pool', big(t.liq));
    if (t.bornAt) fact('Pool', age(t.bornAt));
    const [w, k] = BADGE[t.check.level] || BADGE.unknown;
    const b = el('p', 'small dc-check');
    b.append(el('span', `dc-badge dc-${k}`, w));
    const why = t.check.notes.map(([x]) => WHY[x]).filter(Boolean);
    if (why.length) {
      const u = el('span', 'dc-why');
      why.forEach((x, i) => {
        if (i) u.append(' · ');
        u.append(el('span', '', x));
      });
      b.append(' ', u);
    }
    const go = el('div', 'dc-go');
    const buy = el('a', 'btn btn-safe btn-sm', 'See and buy');
    buy.href = `/app/buy?chain=${c.id}&ca=${encodeURIComponent(t.address)}`;
    const al = el('a', 'btn btn-neutral btn-sm', 'Set an alert');
    al.href = `/app/alerts?chain=${c.id}&ca=${encodeURIComponent(t.address)}`;
    go.append(buy, al);
    li.append(id, px, f, b, go);
    return li;
  }
  async function load() {
    const c = nets.find((x) => String(x.id) === $('#dc-net').value);
    const my = ++turn;
    try {
      localStorage.setItem('fw-discover', String(c.id));
    } catch {
      /* */
    }
    $('#dc-list').replaceChildren();
    $('#dc-note').textContent = 'Reading the trends and checking each token…';
    const r = await api('GET', `/api/discover?chain=${c.id}`).catch((e) => ({ error: e.message }));
    if (my !== turn) return;
    if (r.error) {
      $('#dc-note').textContent = r.error;
      return;
    }
    $('#dc-list').replaceChildren(...r.list.map((t) => row(c, t)));
    $('#dc-note').textContent = r.list.length
      ? r.traps
        ? `Left out by our safety check: ${r.traps}.`
        : 'Updated every 5 minutes.'
      : r.at
        ? 'Nothing here is traded enough to be shown right now.'
        : r.covered
          ? 'The trends are not available right now. Try again in a minute.'
          : 'Trends are not available for this network.';
  }
  (async () => {
    const [ch, cfg] = await Promise.all([FW.getChains(), api('GET', '/api/trade/config')]);
    nets = [...ch.chains, ...(ch.solana ? [ch.solana] : [])].filter((c) => cfg.chains.includes(c.id) && !c.testnet);
    $('#dc-net').replaceChildren(
      ...nets.map((c) => {
        const o = el('option', '', c.name);
        o.value = String(c.id);
        return o;
      })
    );
    let last = null;
    try {
      last = localStorage.getItem('fw-discover');
    } catch {
      /* */
    }
    const want = new URLSearchParams(location.search).get('chain') || last || '8453';
    if (nets.some((c) => String(c.id) === want)) $('#dc-net').value = want;
    FW.decorateSelect($('#dc-net'), (v) => FW.netUrl(nets.find((c) => String(c.id) === v)));
    $('#dc-net').addEventListener('change', load);
    await load();
  })().catch((e) => {
    $('#dc-note').textContent = e.message;
  });
})();
