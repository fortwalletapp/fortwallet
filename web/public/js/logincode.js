'use strict';
// Switching on the login code (lib/twofactor.js), on the sign-up page and in "Devices and password": the QR code is drawn on this
// device, never by another website, and the key is shown once.
(function () {
  const { $, api, setBusy } = window.FW;
  let auth = null;
  let done = null;
  let stopped = null;
  const steps = $('#code-steps');
  if (!steps) return;
  /** opens the three steps. login: the login key made from the password (never the password). */
  async function start(login, { onDone, onStop }) {
    const r = await api('POST', '/api/2fa/start', { auth: login });
    auth = login;
    done = onDone;
    stopped = onStop;
    const qr = window.qrcode(0, 'M');
    qr.addData(r.uri);
    qr.make();
    const img = document.createElement('img');
    img.alt = 'QR code for your authenticator app';
    img.src = qr.createDataURL(6, 4);
    img.width = img.height = 200;
    $('#code-qr').replaceChildren(img);
    $('#code-open').href = r.uri;
    $('#code-key').textContent = r.key.match(/.{1,4}/g).join(' ');
    $('#code-first').value = '';
    $('#code-first-error').textContent = '';
    steps.hidden = false;
    steps.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function close() {
    steps.hidden = true;
    auth = null;
    $('#code-qr').replaceChildren();
    $('#code-key').textContent = '';
    $('#code-open').removeAttribute('href');
    $('#code-first').value = '';
  } // the key leaves the screen
  $('#code-first-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#code-first-error');
    err.textContent = '';
    const code = $('#code-first').value;
    if (!/^\d{3}\s?\d{3}$/.test(code.trim())) {
      err.textContent = 'Type the 6 digits of the code.';
      return;
    }
    setBusy(e.target, true);
    try {
      await api('POST', '/api/2fa/on', { auth, code });
      close();
      if (done) done();
    } catch (x) {
      err.textContent = x.message;
    }
    setBusy(e.target, false);
  });
  $('#code-stop').addEventListener('click', () => {
    close();
    if (stopped) stopped();
  });
  window.FWCode = { start };
})();
