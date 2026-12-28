'use strict';
// Recovery: the 12 words stay in this page. They rebuild the wallet here, sign a one-time message
// that proves ownership, and lock the wallet again with the new password.
(function () {
  const { $, api, deriveAuth, validLogin, setBusy, pwnedCount, PWNED_MSG } = window.FW;
  $('#recover-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#recover-error');
    err.textContent = '';
    const email = $('#email').value.trim();
    const phrase = $('#phrase').value.trim().toLowerCase().split(/\s+/).join(' ');
    const pw = $('#password').value;
    if (!validLogin(email)) {
      err.textContent = 'Enter the email or username of the account.';
      return;
    }
    if (!window.ethers.Mnemonic.isValidMnemonic(phrase)) {
      err.textContent = 'These are not 12 valid recovery words. Check the spelling and the order.';
      return;
    }
    if (pw.length < 12) {
      err.textContent = 'Your new password needs at least 12 characters.';
      return;
    }
    if (pw !== $('#password2').value) {
      err.textContent = 'The two passwords are different.';
      return;
    }
    setBusy(e.target, true);
    if (await pwnedCount(pw)) {
      err.textContent = PWNED_MSG;
      setBusy(e.target, false);
      return;
    }
    $('#recover-working').hidden = false;
    try {
      const wallet = window.ethers.Wallet.fromPhrase(phrase);
      const { message, nonce } = await api('POST', '/api/recover/challenge', { email });
      // Audit W1: rebuild the exact text here and sign nothing else (never a sign-in message for another site).
      const login = email.toLowerCase();
      const expected = `Fort Wallet account recovery\n${login.includes('@') ? 'Email' : 'Username'}: ${login}\nNonce: ${nonce}`;
      if (typeof nonce !== 'string' || !/^[0-9a-f]{16,128}$/i.test(nonce) || message !== expected)
        throw new Error('The server asked to sign an unexpected message. Nothing was signed. Try again later.');
      // the bare fingerprint of this text, not the text as a message: no site can ever ask a wallet for that signature
      const signature = wallet.signingKey.sign(window.ethers.keccak256(window.ethers.toUtf8Bytes(expected))).serialized;
      const [keystore, newAuth] = await Promise.all([wallet.encrypt(pw), deriveAuth(email, pw)]);
      const sol = window.FWSol.fromSeed(wallet.mnemonic.computeSeed());
      const solProof = window.FWSol.sign(sol.secret, `Fort Wallet Solana key\nAccount: ${wallet.address}`);
      const btc = window.FWBtc.fromSeed(window.ethers.getBytes(wallet.mnemonic.computeSeed()));
      const btcProof = window.FWBtc.signProof(btc.secret, wallet.address);
      await api('POST', '/api/recover', {
        nonce,
        signature,
        newAuth,
        keystore,
        solAddress: sol.address,
        solProof,
        btcAddress: btc.address,
        btcProof,
      });
      $('#phrase').value = '';
      try {
        await api('POST', '/api/backup-confirmed', {});
      } catch {
        /* ignore */
      }
      location.href = '/app';
    } catch (ex) {
      err.textContent = ex.message;
      setBusy(e.target, false);
      $('#recover-working').hidden = true;
    }
  });
})();
