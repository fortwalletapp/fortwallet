'use strict';
// The text behind a QR code that other wallets understand: EIP-681 on EVM networks, Solana Pay, BIP-21 for Bitcoin.
(function () {
  const dec = (raw, d) => {
    const s = String(raw).padStart(d + 1, '0');
    const f = d ? s.slice(-d).replace(/0+$/, '') : '';
    return `${s.slice(0, s.length - d)}${f ? `.${f}` : ''}`;
  };
  const e = encodeURIComponent;
  /** w: one way to pay a request { chainId, token, decimals, raw, to } */
  function link(w, name) {
    if (w.chainId === 501)
      return `solana:${w.to}?amount=${dec(w.raw, w.decimals)}${w.token === 'native' ? '' : `&spl-token=${w.token}`}&label=${e(name || 'Fort Wallet')}`;
    if (w.symbol === 'BTC' && w.token === 'native') return `bitcoin:${w.to}?amount=${dec(w.raw, 8)}`;
    return w.token === 'native'
      ? `ethereum:${w.to}@${w.chainId}?value=${w.raw}`
      : `ethereum:${w.token}@${w.chainId}/transfer?address=${w.to}&uint256=${w.raw}`;
  }
  function qr(text, size = 220) {
    const q = window.qrcode(0, 'M');
    q.addData(text);
    q.make();
    const i = document.createElement('img');
    i.alt = 'QR code';
    i.src = q.createDataURL(6, 3);
    i.width = i.height = size;
    return i;
  }
  window.FWPay = { link, qr, dec };
})();
