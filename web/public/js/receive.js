'use strict';
(function () {
  const { $, api } = window.FW;
  let me;
  let nets = 'Robinhood Chain, Ethereum, Base, Arbitrum, OP Mainnet, Polygon and BNB Chain';
  function render(tab) {
    document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    const sol = tab === 'sol';
    const btc = tab === 'btc';
    const addr = sol ? me.solAddress : btc ? me.btcAddress : me.address;
    $('#r-label').textContent = sol
      ? 'Solana (SOL and SPL tokens such as USDC)'
      : btc
        ? 'Bitcoin (BTC only)'
        : 'Robinhood Chain and every EVM network';
    $('#r-note').textContent = sol
      ? 'Only for the Solana network. This address has its own dedicated key.'
      : btc
        ? 'Only for the Bitcoin network (native SegWit, bc1q...). Exchanges call it "BTC" or "Bitcoin". Never send other networks\' tokens here.'
        : `Works on ${nets}. Check that the sender uses one of these networks.`;
    $('#r-address').textContent = addr || `Activate ${btc ? 'Bitcoin' : 'Solana'} on your wallet page first.`;
    const box = $('#qr');
    box.replaceChildren();
    if (!addr) return;
    const qr = window.qrcode(0, 'M');
    qr.addData(btc ? `bitcoin:${addr}` : addr);
    qr.make();
    const img = document.createElement('img');
    img.alt = 'QR code of ' + addr;
    img.src = qr.createDataURL(6, 3);
    img.width = img.height = 220;
    box.append(img);
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('.tab');
    if (t && me) render(t.dataset.tab);
  });
  $('#r-copy').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText($('#r-address').textContent);
    e.target.textContent = 'Copied';
    setTimeout(() => {
      e.target.textContent = 'Copy address';
    }, 1500);
  });
  (async () => {
    me = await api('GET', '/api/me');
    const has = { evm: me.address, sol: me.solAddress, btc: me.btcAddress };
    const imported = me.wallet.id !== 'main';
    if (imported)
      document.querySelectorAll('.tab').forEach((b) => {
        b.hidden = !has[b.dataset.tab];
      }); // an imported key opens one kind of address
    try {
      const n = (await window.FW.getChains()).chains.filter((c) => !c.testnet).map((c) => c.name);
      if (n.length > 1) nets = `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
    } catch {
      /* the usual list */
    }
    {
      const t = new URLSearchParams(location.search).get('tab');
      const x = t === 'sol' || t === 'btc' ? t : 'evm';
      render(imported && !has[x] ? Object.keys(has).find((k) => has[k]) : x);
    }
    if ($('#r-tweets') && (await api('GET', '/api/x/summary')).own)
      $('#r-tweets').hidden = false; /* their tweets pay straight from this address (xpay-all.js) */
  })().catch(() => {});
})();
