'use strict';
// Get gas: finds the networks where tokens are stuck because the coin that pays the fees is missing, and prepares the exchange that
// brings some, from the best thing the wallet already holds. The exchange itself is the usual Swap & Bridge page.
(function () {
  const FW = window.FW;
  const { $, api, toNum, usd } = FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const Z = { evm: `0x${'0'.repeat(40)}`, sol: '1'.repeat(32) };
  const coin = (id) => (id === 501 ? Z.sol : Z.evm);
  let nets = [];
  let rows = [];
  let need = 5;
  const SAFE = /^(USDC|USDT|DAI|USDE|USDC\.E|USDT0|USDG|ETH|WETH|BNB|SOL|POL|AVAX)$/;
  const by = (id) => nets.find((c) => c.id === id);
  const native = (id) => rows.find((r) => r.id === id && !r.token);
  const low = (id) => {
    const n = native(id);
    return !n || !(n.v > (id === 1 ? 1 : 0.02));
  };
  function draw() {
    const stuck = nets.filter((c) => low(c.id) && rows.some((r) => r.id === c.id && r.token && r.v >= 1));
    $('#gs-stuck').replaceChildren(
      ...stuck.map((c) => {
        const t = rows.filter((r) => r.id === c.id && r.token && r.v >= 1);
        const li = el('li');
        const d = el('div');
        d.append(
          FW.netLabel(c),
          el('p', 'small muted', `${usd(t.reduce((n, r) => n + r.v, 0))} there cannot move: no ${c.symbol} to pay the fees.`)
        );
        const b = el('button', 'btn btn-neutral btn-sm', 'Choose');
        b.type = 'button';
        b.addEventListener('click', () => {
          $('#gs-net').value = String(c.id);
          $('#gs-net').dispatchEvent(new Event('change'));
          $('#gs-net').scrollIntoView({ block: 'center' });
        });
        li.append(d, b);
        return li;
      })
    );
    $('#gs-stuck-box').hidden = !stuck.length;
    const to = Number($('#gs-net').value);
    const c = by(to);
    if (!c) return;
    const n = native(to);
    $('#gs-have').textContent = `You have ${n ? FW.fmtUnits(n.raw, n.dec, 6) : '0'} ${c.symbol} there${n && n.v ? ` (${usd(n.v)})` : ''}.`;
    // a source must itself be able to pay its own fee: a coin, or a token on a network where some coin is left
    const from = rows
      .filter((r) => r.v >= need * 1.02 && !(r.id === to && !r.token) && (r.token ? !low(r.id) : r.v >= need + (r.id === 1 ? 3 : 0.3)))
      .map((r) => ({
        ...r,
        s:
          (r.id === 1 && to !== 1 ? -50 : 0) +
          (r.id === to ? 40 : 0) +
          (SAFE.test(r.symbol) ? 30 : 0) +
          (r.token ? 5 : 0) +
          Math.min(20, Math.log2(r.v)),
      }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 5);
    $('#gs-from').replaceChildren(
      ...from.map((r, i) => {
        const s = by(r.id);
        const li = el('li');
        const id = el('div', 'dc-id');
        const t = el('div');
        const m = el('strong', '', r.symbol);
        m.setAttribute('translate', 'no');
        t.append(m, el('span', 'small muted', `on ${s.name} · ${usd(r.v)}`));
        id.append(FW.tokenMark({ chain: s, address: r.token, symbol: r.symbol }), t);
        const a = el('a', `btn btn-sm ${i ? 'btn-neutral' : 'btn-safe'}`, `Use ${usd(need)}`);
        const amt = Number((need / r.usd).toPrecision(6)).toLocaleString('en-US', {
          useGrouping: false,
          maximumFractionDigits: Math.min(r.dec, 12),
        });
        a.href = `/app/trade?${new URLSearchParams({ from: r.id, fromToken: r.token || coin(r.id), to, toToken: coin(to), amount: amt })}`;
        li.append(id, a);
        return li;
      })
    );
    $('#gs-none').hidden = from.length > 0;
    $('#gs-pick').hidden = !from.length;
  }
  $('#gs-amounts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-usd]');
    if (!b) return;
    need = Number(b.dataset.usd);
    $('#gs-amounts')
      .querySelectorAll('button')
      .forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    draw();
  });
  $('#gs-net').addEventListener('change', draw);
  (async () => {
    const [me, ch, cfg] = await Promise.all([api('GET', '/api/me'), FW.getChains(), api('GET', '/api/trade/config')]);
    const lifi = new Set(cfg.chains.filter((id) => !(cfg.direct || []).includes(id)));
    nets = [...ch.chains, ...(ch.solana && me.solAddress ? [ch.solana] : [])].filter((c) => lifi.has(c.id) && !c.testnet && !c.custom);
    $('#gs-net').replaceChildren(
      ...nets.map((c) => {
        const o = el('option', '', c.name);
        o.value = String(c.id);
        return o;
      })
    );
    const read = async () => {
      const pf = await api('GET', '/api/portfolio?quick=1');
      rows = pf.chains
        .filter((x) => by(x.chainId) && !x.error)
        .flatMap((x) =>
          x.assets
            .filter((a) => a.balance && a.balance !== '0' && a.usd)
            .map((a) => ({
              id: x.chainId,
              token: a.token,
              symbol: a.symbol,
              dec: a.decimals,
              raw: a.balance,
              usd: a.usd,
              v: toNum(a.balance, a.decimals) * a.usd,
            }))
        );
      return pf.updating;
    };
    let more = await read();
    const want = new URLSearchParams(location.search).get('to');
    const first = by(Number(want)) || nets.find((c) => low(c.id) && rows.some((r) => r.id === c.id && r.token && r.v >= 1));
    if (first) $('#gs-net').value = String(first.id);
    FW.decorateSelect($('#gs-net'), (v) => FW.netUrl(by(Number(v))));
    draw();
    $('#gs-root').dataset.ready = '1';
    for (let i = 0; more && i < 8; i += 1) {
      await new Promise((y) => {
        setTimeout(y, 2000);
      });
      more = await read();
      draw();
    }
  })().catch((e) => {
    $('#gs-error').textContent = e.message;
  });
})();
