'use strict';
(function () {
  const { $, api, deriveAuth, validLogin, setBusy } = window.FW;
  let ticket = null;
  // only this one fixed destination: an address given in the link is never followed
  const next = new URLSearchParams(location.search).get('next') || '';
  const pay = (next.match(/^pay-([2-9A-HJ-NP-Za-km-z]{16})$/) || [])[1];
  const pocket = (next.match(/^pocket-([2-9A-HJ-NP-Za-km-z]{16})$/) || [])[1];
  const claim = (next.match(/^claim-([2-9A-HJ-NP-Za-km-z]{16})$/) || [])[1];
  const pact = (next.match(/^pact-([2-9A-HJ-NP-Za-km-z]{16})$/) || [])[1]; // a request to pay, a shared pocket or a pact: only its number
  const mk = next === 'market' ? [] : next.match(/^market-([a-z0-9]{2,20})-([0-9A-Za-z]{32,44})$/); // the page of a token, by its network and its address
  const sale = next.match(/^sale(?:-(\d{1,12}))?$/); // Fort Sale, or one of its sales
  const agent = next.match(/^agent(?:s|-([2-9A-HJ-NP-Za-km-z]{16}))$/); // the agents, or one that waits for an answer
  const enter = () => {
    location.href =
      next === 'connect'
        ? `/app/connect${/^#wc=[\w.~%=&+:/-]{1,900}$/.test(location.hash) ? location.hash : ''}`
        : next === 'token'
          ? '/app/token'
          : next === 'locks'
            ? '/app/locks'
            : next === 'launch'
              ? '/app/launch'
              : agent
                ? `/app/agents${agent[1] ? `/connect?r=${agent[1]}` : ''}`
                : sale
                  ? `/app/sale${sale[1] ? `?n=${sale[1]}` : ''}`
                  : next === 'bots'
                    ? '/app/bots'
                    : next === 'bet'
                      ? '/app/bet'
                      : next === 'world'
                        ? '/app/world'
                        : next === 'perps'
                          ? '/app/perps'
                          : next === 'share'
                            ? '/app/claim#sale'
                            : mk
                              ? `/app/market${mk[1] ? `/${mk[1]}/${mk[2]}` : ''}`
                              : pay
                                ? `/app/send?ask=${pay}`
                                : pocket
                                  ? `/app/pockets?p=${pocket}`
                                  : pact
                                    ? `/app/pacts?p=${pact}`
                                    : claim
                                      ? `/claim/${claim}`
                                      : '/app';
  };
  if (
    pay ||
    pocket ||
    pact ||
    claim ||
    mk ||
    next === 'token' ||
    next === 'locks' ||
    next === 'launch' ||
    sale ||
    agent ||
    next === 'bet' ||
    next === 'world' ||
    next === 'perps'
  )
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
