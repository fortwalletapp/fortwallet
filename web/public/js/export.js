'use strict';
// Export: the sealed wallet is fetched and opened HERE with the password. Nothing is sent back.
(function () {
  const { $, api, setBusy } = window.FW;
  let wallet = null;
  let keystoreText = '';
  let lockTimer = null;
  let solKey = null;
  let btcKey = null;
  const libs = { ethers: window.ethers, FWSol: window.FWSol, FWBtc: window.FWBtc };
  const imported = document.documentElement.dataset.wallet !== 'main';
  // the 12 words do not bring the imported wallets back in another app: said where they are written down
  if (!imported)
    window.FWWallets.list
      .then((r) => {
        if (r.wallets.some((w) => w.reserve)) $('#ex-reserve').hidden = false;
        /* a reserve is the next address of these same words */ const l = r.wallets.filter((w) => w.id !== 'main' && !w.reserve);
        if (!l.length) return;
        const box = $('#ex-others');
        box.append(
          l.length === 1
            ? 'In another app, these words bring back this wallet only, not the one you imported. Keep its key too:'
            : 'In another app, these words bring back this wallet only, not the ones you imported. Keep their keys too:'
        );
        for (const w of l) {
          const a = window.FWWallets.label(w, 'a');
          a.href = `/app/export?w=${w.id}`;
          box.append(' ', a);
        }
        box.hidden = false;
      })
      .catch(() => {});

  function lock() {
    wallet = null;
    keystoreText = '';
    solKey = null;
    btcKey = null;
    $('#words').replaceChildren();
    $('#pk').textContent = '';
    $('#sol-pk').textContent = '';
    $('#btc-pk').textContent = '';
    document.querySelectorAll('.secret').forEach((s) => s.classList.remove('shown'));
    $('#secrets').hidden = true;
    $('#unlock-form').hidden = false;
    setBusy($('#unlock-form'), false);
    $('#password').value = '';
  }

  $('#unlock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#unlock-error');
    err.textContent = '';
    const pw = $('#password').value;
    if (!pw) {
      err.textContent = 'Enter your password.';
      return;
    }
    setBusy(e.target, true);
    $('#unlock-working').hidden = false;
    try {
      const { keystore } = await api('GET', '/api/wallet/keystore');
      wallet = await window.FW.unlock.wallet(pw, null, { keep: false }); // the wallet of this page: the main one, or an imported one. Asked each time: no 5 minutes here
      keystoreText = keystore;
      $('#password').value = '';
      const words = wallet.mnemonic ? wallet.mnemonic.phrase.split(' ') : [];
      $('#words').replaceChildren(
        ...words.map((w) => {
          const li = document.createElement('li');
          li.textContent = w;
          return li;
        })
      );
      $('#pk').textContent = wallet.privateKey || '';
      solKey = window.FWBox.solOf(wallet, libs);
      $('#sol-pk').textContent = solKey ? solKey.exportKey() : 'Not available for this wallet.';
      $('#sol-addr').textContent = solKey ? solKey.address : '—';
      btcKey = window.FWBox.btcOf(wallet, libs);
      $('#btc-pk').textContent = btcKey ? window.FWBtc.wif(btcKey.secret) : 'Not available for this wallet.';
      $('#btc-addr').textContent = btcKey ? btcKey.address : '—';
      if (imported) {
        // only the keys it has; the file and the paper are those of the main wallet
        $('#ex-words').hidden = !words.length;
        $('#ex-words-title').textContent = `The ${words.length} words of this wallet`;
        $('#confirm-row').hidden = true;
        $('#ex-evm').hidden = !wallet.privateKey;
        $('#ex-sol').hidden = !solKey;
        $('#ex-btc').hidden = !btcKey;
        $('#ex-file').hidden = true;
        if (!words.length && btcKey) {
          $('#ex-btc-text').hidden = true;
          $('#ex-btc-own').hidden = false;
          $('#btc-own-addr').textContent = btcKey.address;
        }
      }
      $('#unlock-form').hidden = true;
      $('#secrets').hidden = false;
      clearTimeout(lockTimer);
      lockTimer = setTimeout(lock, 5 * 60_000); // lock again after 5 minutes
    } catch (ex) {
      err.textContent = ex.message;
      setBusy(e.target, false);
    } finally {
      $('#unlock-working').hidden = true;
    }
  });

  document.addEventListener('click', (e) => {
    const r = e.target.closest('[data-reveal]');
    if (r) document.getElementById(r.dataset.reveal).classList.add('shown');
  });

  function copySecret(btn, text, label) {
    navigator.clipboard.writeText(text).then(() => {
      btn.textContent = 'Copied. Clearing in 60 s';
      setTimeout(async () => {
        try {
          await navigator.clipboard.writeText('');
        } catch {
          /* page not focused */
        }
        btn.textContent = label;
      }, 60_000);
    });
  }
  $('#copy-pk').addEventListener('click', (e) => {
    if (wallet) copySecret(e.target, wallet.privateKey, 'Copy EVM private key');
  });
  $('#copy-sol').addEventListener('click', (e) => {
    if (solKey) copySecret(e.target, solKey.exportKey(), 'Copy Solana private key');
  });
  $('#copy-btc').addEventListener('click', (e) => {
    if (btcKey) copySecret(e.target, window.FWBtc.wif(btcKey.secret), 'Copy Bitcoin private key');
  });

  $('#download-ks').addEventListener('click', () => {
    if (!keystoreText) return;
    const blob = new Blob([keystoreText], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fort-wallet-keystore-${wallet.address.slice(2, 10).toLowerCase()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $('#confirm-backup').addEventListener('change', async (e) => {
    if (e.target.checked) {
      try {
        await api('POST', '/api/backup-confirmed', {});
      } catch {
        /* ignore */
      }
    }
  });

  $('#lock-again').addEventListener('click', lock);
  window.addEventListener('pagehide', lock);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) lock();
  }); // audit W4
})();
