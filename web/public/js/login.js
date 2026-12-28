'use strict';
(function () {
  const { $, api, deriveAuth, validLogin, setBusy } = window.FW;
  let ticket = null;
  // only this one fixed destination: an address given in the link is never followed
  const next = new URLSearchParams(location.search).get('next') || '';
  const pay = (next.match(/^pay-([2-9A-HJ-NP-Za-km-z]{16})$/) || [])[1];
  const pocket = (next.match(/^pocket-([2-9A-HJ-NP-Za-km-z]{16})$/) || [])[1]; // a request to pay, or a shared pocket: only its number
  const enter = () => {
    location.href =
      next === 'connect'
        ? '/app/connect'
        : next === 'token'
          ? '/app/token'
          : pay
            ? `/app/send?ask=${pay}`
            : pocket
              ? `/app/pockets?p=${pocket}`
              : '/app';
  };
  if (pay || pocket || next === 'token')
    document.querySelectorAll('a[href="/signup"]').forEach((a) => {
      a.href = `/signup?next=${next}`;
    });
  function second(on, message = '') {
    $('#login-first').hidden = on;
    $('#login-second').hidden = !on;
    $('#login-code').value = '';
    $('#code-login-error').textContent = '';
    $('#login-error').textContent = message;
    $(on ? '#login-code' : '#password').focus();
    if (!on) ticket = null;
  }
  $('#code-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#code-login-error');
    err.textContent = '';
    const code = $('#login-code').value.trim();
    if (!/^\d{3}\s?\d{3}$/.test(code)) {
      err.textContent = 'Type the 6 digits of the code.';
      return;
    }
    setBusy(e.target, true);
    try {
      await api('POST', '/api/login/code', { ticket, code, trust: $('#code-trust').checked });
      enter();
    } catch (ex) {
      setBusy(e.target, false);
      if (ex.status === 401 && /^This login took/.test(ex.message)) second(false, ex.message);
      else {
        err.textContent = ex.message;
        $('#login-code').select();
      }
    }
  });
  $('#code-back').addEventListener('click', () => second(false));
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login-error');
    err.textContent = '';
    const email = $('#email').value.trim();
    const pw = $('#password').value;
    if (!validLogin(email) || !pw) {
      err.textContent = 'Enter your email or username, and your password.';
      return;
    }
    setBusy(e.target, true);
    try {
      const auth = await deriveAuth(email, pw);
      const r = await api('POST', '/api/login', { email, auth, second: true });
      if (r.need === 'code') {
        ticket = r.ticket;
        $('#password').value = '';
        setBusy(e.target, false);
        second(true);
        return;
      } // this account asks for its code on a new device
      enter();
    } catch (ex) {
      err.textContent = ex.message;
      setBusy(e.target, false);
    }
  });
})();
