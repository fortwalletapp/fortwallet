'use strict';
// Sign-up: the wallet is created and encrypted HERE, in the browser.
// The server receives: email, login key (derived from the password), public address, encrypted keystore.
(function () {
  const { $, api, deriveAuth, validEmail, validUsername, strength, bindMeter, setBusy, pwnedCount, PWNED_MSG } = window.FW;
  const root = $('#signup');
  const show = (step) =>
    root.querySelectorAll('[data-step]').forEach((el) => {
      el.hidden = el.dataset.step !== step;
    });
  let words = [];
  const invite = () => {
    try {
      return sessionStorage.getItem('fw-ref');
    } catch {
      return null;
    }
  };
  if (invite()) $('#invited').hidden = false;

  bindMeter($('#password'), $('#meter-bar'), $('#meter-text'));

  // Email or username. A username account has no email to phish, but also nothing to look it up by,
  // so it asks for a longer, stronger password (checked here: the server never sees the password).
  const kind = () => (document.querySelector('input[name=kind]:checked') || {}).value || 'email';
  function applyKind() {
    const u = kind() === 'username';
    const input = $('#email');
    input.type = u ? 'text' : 'email';
    input.autocomplete = 'username';
    $('#email-label').textContent = u ? 'Username' : 'Email';
    $('#username-rules').hidden = !u;
    $('#no-email-row').hidden = !u;
    $('label[for=password] span').textContent = u ? 'Password (16 characters or more, very strong)' : 'Password (12 characters or more)';
  }
  document.querySelectorAll('input[name=kind]').forEach((r) => r.addEventListener('change', applyKind));
  applyKind();

  // "I already have a wallet": the 12 words are read here, in this page, and never sent
  const importing = () => (document.querySelector('input[name=wallet]:checked') || {}).value === 'import';
  function applyWallet() {
    const im = importing();
    $('#import-box').hidden = !im;
    if (!im) $('#import-phrase').value = '';
    $('#create-btn').textContent = im ? 'Bring my wallet' : 'Create my wallet';
  }
  document.querySelectorAll('input[name=wallet]').forEach((r) => r.addEventListener('change', applyWallet));
  applyWallet();

  $('#signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#signup-error');
    err.textContent = '';
    const isUser = kind() === 'username';
    const email = isUser ? $('#email').value.trim().toLowerCase() : $('#email').value.trim();
    const pw = $('#password').value;
    if (isUser) {
      if (!validUsername(email)) {
        err.textContent =
          'Choose another username: 3 to 24 letters, numbers, dots, dashes or underscores (names like "admin" or "support" are not allowed).';
        return;
      }
      if (pw.length < 16) {
        err.textContent = 'With a username, your password needs at least 16 characters.';
        return;
      }
      if (strength(pw) < 1 || pw.toLowerCase().includes(email)) {
        err.textContent = 'With a username, use a very strong password: mix words, numbers and symbols, and do not include your username.';
        return;
      }
      if (!$('#no-email-ok').checked) {
        err.textContent = 'Please tick the box about having no email on this account.';
        return;
      }
    } else {
      if (!validEmail(email)) {
        err.textContent = 'Enter a valid email address.';
        return;
      }
      if (pw.length < 12) {
        err.textContent = 'Your password needs at least 12 characters.';
        return;
      }
    }
    if (pw !== $('#password2').value) {
      err.textContent = 'The two passwords are different.';
      return;
    }
    const phrase = importing() ? $('#import-phrase').value.trim().toLowerCase().split(/\s+/).join(' ') : null;
    if (phrase !== null && phrase.split(' ').length !== 12) {
      err.textContent = `Enter the 12 words of your wallet, separated by spaces (you typed ${phrase ? phrase.split(' ').length : 0}).`;
      return;
    }
    if (phrase !== null && !window.ethers.Mnemonic.isValidMnemonic(phrase)) {
      err.textContent = 'These are not 12 valid recovery words. Check the spelling and the order.';
      return;
    }
    if (!$('#agree').checked) {
      err.textContent = 'Please tick the box to confirm you understand.';
      return;
    }

    setBusy(e.target, true);
    if (await pwnedCount(pw)) {
      err.textContent = PWNED_MSG;
      setBusy(e.target, false);
      return;
    }
    show('working');
    try {
      const wallet = phrase === null ? window.ethers.Wallet.createRandom() : window.ethers.Wallet.fromPhrase(phrase);
      // Dedicated Solana key from the same 12 words (Phantom's path), proven by a signature.
      const sol = window.FWSol.fromSeed(wallet.mnemonic.computeSeed());
      const solProof = window.FWSol.sign(sol.secret, `Fort Wallet Solana key\nAccount: ${wallet.address}`);
      // Bitcoin key from the same 12 words (BIP84, bc1q...), proven the same way
      const btc = window.FWBtc.fromSeed(window.ethers.getBytes(wallet.mnemonic.computeSeed()));
      const btcProof = window.FWBtc.signProof(btc.secret, wallet.address);
      const [keystore, auth] = await Promise.all([wallet.encrypt(pw), deriveAuth(email, pw)]);
      await api('POST', '/api/signup', {
        email,
        auth,
        address: wallet.address,
        keystore,
        solAddress: sol.address,
        solProof,
        btcAddress: btc.address,
        btcProof,
        ref: invite() || undefined,
      });
      try {
        sessionStorage.removeItem('fw-ref');
      } catch {
        /* private mode */
      }
      if (phrase !== null) {
        // the user already holds these words: nothing to write down
        $('#import-phrase').value = '';
        $('#password').value = '';
        $('#password2').value = '';
        try {
          await api('POST', '/api/backup-confirmed', {});
        } catch {
          /* the dashboard will remind */
        }
        login = auth;
        show('code');
        return;
      }
      login = auth;
      words = wallet.mnemonic.phrase.split(' ');
      const list = $('#words');
      list.replaceChildren(
        ...words.map((w) => {
          const li = document.createElement('li');
          li.textContent = w;
          return li;
        })
      );
      $('#password').value = '';
      $('#password2').value = '';
      show('phrase');
    } catch (ex) {
      err.textContent = ex.message;
      setBusy(e.target, false);
      show('form');
    }
  });

  $('#wrote').addEventListener('change', (e) => {
    $('#to-verify').disabled = !e.target.checked;
  });

  let positions = [];
  $('#to-verify').addEventListener('click', () => {
    const pool = [...Array(12).keys()];
    positions = [];
    while (positions.length < 3) positions.push(pool.splice(crypto.getRandomValues(new Uint32Array(1))[0] % pool.length, 1)[0]);
    positions.sort((a, b) => a - b);
    const box = $('#verify-fields');
    box.replaceChildren(
      ...positions.map((p) => {
        const label = document.createElement('label');
        label.className = 'field';
        const span = document.createElement('span');
        span.textContent = `Word #${p + 1}`;
        const input = document.createElement('input');
        input.type = 'text';
        input.autocomplete = 'off';
        input.autocapitalize = 'none';
        input.spellcheck = false;
        input.dataset.pos = p;
        label.append(span, input);
        return label;
      })
    );
    $('#words').replaceChildren(); // the words leave the screen
    show('verify');
    box.querySelector('input').focus();
  });

  $('#back-to-words').addEventListener('click', () => {
    $('#words').replaceChildren(
      ...words.map((w) => {
        const li = document.createElement('li');
        li.textContent = w;
        return li;
      })
    );
    show('phrase');
  });

  $('#verify-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = [...e.target.querySelectorAll('input[data-pos]')].every(
      (i) => i.value.trim().toLowerCase() === words[Number(i.dataset.pos)]
    );
    if (!ok) {
      $('#verify-error').textContent = 'One of the words does not match. Check your paper.';
      return;
    }
    try {
      await api('POST', '/api/backup-confirmed', {});
    } catch {
      /* the dashboard will remind */
    }
    words = [];
    show('code');
  });

  // the second lock: proposed once, refused in one press, and never asked again (it stays in "Devices and password")
  const next = new URLSearchParams(location.search).get('next') || '';
  const [, way, number] = next.match(/^(pay|pocket|pact|claim|agent)-([2-9A-HJ-NP-Za-km-z]{16})$/) || []; // someone came to pay a request, for a shared pocket (only its number is kept), or for the token of the home page
  const mk = next === 'market' ? [] : next.match(/^market-([a-z0-9]{2,20})-([0-9A-Za-z]{32,44})$/);
  let login = null;
  const enter = () => {
    login = null;
    location.href = mk
      ? `/app/market${mk[1] ? `/${mk[1]}/${mk[2]}` : ''}`
      : way === 'pay'
        ? `/app/send?ask=${number}`
        : way === 'claim'
          ? `/claim/${number}`
          : way === 'agent'
            ? `/app/agents/connect?r=${number}`
            : next === 'bots'
              ? '/app/bots'
              : next === 'agents'
                ? '/app/agents'
                : way === 'pocket' || way === 'pact'
                  ? `/app/${way}s?p=${number}`
                  : next === 'token'
                    ? '/app/token'
                    : next === 'locks'
                      ? '/app/locks'
                      : next === 'launch'
                        ? '/app/launch'
                        : /^sale(-\d{1,12})?$/.test(next)
                          ? `/app/sale${next.length > 4 ? `?n=${next.slice(5)}` : ''}`
                          : next === 'bet'
                            ? '/app/bet'
                            : next === 'world'
                              ? '/app/world'
                              : next === 'perps'
                                ? '/app/perps'
                                : next === 'share'
                                  ? '/app/claim#sale'
                                  : '/app';
  };
  $('#code-yes').addEventListener('click', async (e) => {
    const b = e.target;
    b.disabled = true;
    $('#code-error').textContent = '';
    try {
      await window.FWCode.start(login, {
        onDone: enter,
        onStop: () => {
          $('#code-choice').hidden = false;
        },
      });
      $('#code-choice').hidden = true;
    } catch (x) {
      $('#code-error').textContent = x.message;
    }
    b.disabled = false;
  });
  $('#code-no').addEventListener('click', async () => {
    try {
      await api('POST', '/api/2fa/no', {});
    } catch {
      /* it is only a preference */
    }
    enter();
  });

  $('#skip-backup').addEventListener('click', () => {
    words = [];
    location.href = '/app';
  });
})();
