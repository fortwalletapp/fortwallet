'use strict';
(function () {
  const { $, api, deriveAuth, setBusy, pwnedCount, PWNED_MSG } = window.FW;
  let me = null;
  (async () => {
    me = await api('GET', '/api/me');
    $('#email').textContent = me.email;
    $('#email-label').textContent = me.loginKind === 'username' ? 'Username' : 'Email';
    $('#address').textContent = me.address;
    $('#sol-address').textContent = me.solAddress || 'Not activated yet (see your wallet page)';
    api('GET', '/api/wallets')
      .then((r) => {
        const n = r.wallets.length - 1;
        if (!n) return;
        const box = $('#del-wallets');
        const a = document.createElement('a');
        a.href = '/app/wallets';
        a.textContent = 'Your wallets';
        box.append(
          n === 1
            ? 'The wallet you imported is removed too. Save its key first, in'
            : `The ${n} wallets you imported are removed too. Save their keys first, in`,
          ' ',
          a
        );
        box.hidden = false;
      })
      .catch(() => {});
    drawFace();
    drawCode().catch(() => {});
    await loadDevices();
  })().catch(() => {});

  function device(ua) {
    const u = ua || '';
    const os = /iPhone|iPad/.test(u)
      ? 'iPhone / iPad'
      : /Android/.test(u)
        ? 'Android'
        : /Windows/.test(u)
          ? 'Windows'
          : /Mac OS X/.test(u)
            ? 'Mac'
            : /Linux/.test(u)
              ? 'Linux'
              : 'Unknown device';
    const br = /Edg\//.test(u)
      ? 'Edge'
      : /Chrome\//.test(u)
        ? 'Chrome'
        : /Firefox\//.test(u)
          ? 'Firefox'
          : /Safari\//.test(u)
            ? 'Safari'
            : 'Browser';
    return `${br} on ${os}`;
  }
  const when = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  async function loadDevices() {
    const { sessions } = await api('GET', '/api/sessions');
    $('#devices').replaceChildren(
      ...sessions.map((x) => {
        const li = document.createElement('li');
        const info = document.createElement('div');
        const t = document.createElement('strong');
        t.textContent = device(x.ua) + (x.current ? ' · this device' : '');
        const d = document.createElement('p');
        d.className = 'small muted';
        d.textContent = `Last active ${when(x.lastSeen)} · IP ${x.ip || '—'} · since ${when(x.createdAt)}`;
        info.append(t, d);
        li.append(info);
        if (!x.current) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn btn-danger btn-sm';
          b.textContent = 'Log out';
          b.addEventListener('click', async () => {
            await api('POST', '/api/sessions/revoke', { id: x.id });
            loadDevices();
          });
          li.append(b);
        }
        return li;
      })
    );
  }
  // the login code: on, off, or never wanted. Everything asks for the password again
  async function drawCode() {
    const r = await api('GET', '/api/2fa');
    const on = r.state === 'on';
    const stamp = $('#code-stamp');
    stamp.hidden = false;
    stamp.className = `stamp ${on ? 'stamp-safe' : 'stamp-neutral'}`;
    stamp.textContent = on ? 'On' : 'Off';
    $('#code-state').textContent = on
      ? `On since ${new Date(r.since).toLocaleDateString(undefined, { dateStyle: 'medium' })}.`
      : 'Off: your password is enough to log in.';
    $('#code-backup').hidden = on || r.backup;
    $('#code-start-form').hidden = on || !r.backup;
    $('#code-on').hidden = !on;
    const n = r.devices.length;
    $('#code-devices').textContent = !n
      ? 'No device is remembered: each login asks for the code.'
      : n === 1
        ? '1 device is remembered: it does not ask for the code again for 90 days.'
        : `${n} devices are remembered: they do not ask for the code again for 90 days.`;
    $('#code-forget').hidden = !n;
  }
  const said = (text) => {
    $('#code-ok').textContent = text;
    $('#code-error').textContent = '';
  };
  $('#code-start-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    said('');
    const pw = $('#code-pass').value;
    if (!pw || !me) {
      $('#code-error').textContent = 'Enter your password.';
      return;
    }
    setBusy(e.target, true);
    try {
      await window.FWCode.start(await deriveAuth(me.email, pw), {
        onDone: () => {
          said('The login code is on. This device is remembered; your other devices were logged out.');
          drawCode();
          loadDevices();
        },
        onStop: () => {
          $('#code-start-form').hidden = false;
        },
      });
      $('#code-pass').value = '';
      $('#code-start-form').hidden = true;
    } catch (x) {
      $('#code-error').textContent = x.message;
    }
    setBusy(e.target, false);
  });
  $('#code-off-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    said('');
    const pw = $('#code-off-pass').value;
    if (!pw || !me) {
      $('#code-error').textContent = 'Enter your password.';
      return;
    }
    setBusy(e.target, true);
    try {
      await api('POST', '/api/2fa/off', { auth: await deriveAuth(me.email, pw), code: $('#code-off-code').value });
      e.target.reset();
      said('The login code is off.');
      await drawCode();
    } catch (x) {
      $('#code-error').textContent = x.message;
    }
    setBusy(e.target, false);
  });
  $('#code-forget').addEventListener('click', async () => {
    try {
      await api('POST', '/api/2fa/forget', {});
      said('Done: every device asks for the code at its next login.');
      await drawCode();
    } catch (x) {
      $('#code-error').textContent = x.message;
    }
  });

  // Face ID / fingerprint, on this device only (common.js, unlock.face)
  const face = window.FW.unlock.face;
  async function drawFace() {
    const on = me && face.has(me.address);
    const can = await face.supported();
    $('#face-form').hidden = on || !can;
    $('#face-off').hidden = !on;
    $('#face-state').textContent = on
      ? 'On, on this device.'
      : can
        ? 'Off.'
        : document.documentElement.classList.contains('embed')
          ? 'Not available inside the extension. Open the site in a tab to use it.'
          : 'This device or browser has no Face ID, fingerprint or device code that a website can use.';
  }
  $('#face-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#face-error').textContent = '';
    const b = e.submitter;
    if (b) b.disabled = true;
    try {
      if (!$('#face-pass').value) throw new Error('Enter your password.');
      await face.on($('#face-pass').value, me.address, me.email);
      $('#face-pass').value = '';
    } catch (x) {
      $('#face-error').textContent = x.message;
    }
    if (b) b.disabled = false;
    drawFace();
  });
  $('#face-off').addEventListener('click', () => {
    face.off(me.address);
    drawFace();
  });
  $('#revoke-others').addEventListener('click', async () => {
    await api('POST', '/api/sessions/revoke-others', {});
    loadDevices();
  });

  // Change password: open the wallet with the old password, lock it with the new one, on this device.
  $('#password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#password-error');
    const ok = $('#password-ok');
    err.textContent = '';
    ok.textContent = '';
    const cur = $('#current').value;
    const n1 = $('#new1').value;
    if (!me) {
      err.textContent = 'Please reload the page.';
      return;
    }
    if (n1.length < 12) {
      err.textContent = 'Your new password needs at least 12 characters.';
      return;
    }
    if (n1 !== $('#new2').value) {
      err.textContent = 'The two new passwords are different.';
      return;
    }
    if (n1 === cur) {
      err.textContent = 'Choose a password different from the current one.';
      return;
    }
    setBusy(e.target, true);
    try {
      if (await pwnedCount(n1)) throw new Error(PWNED_MSG);
      const { keystore: oldKs } = await api('GET', '/api/wallet/keystore');
      let wallet;
      try {
        wallet = await window.ethers.Wallet.fromEncryptedJson(oldKs, cur);
      } catch {
        throw new Error('Your current password is wrong.');
      }
      const [keystore, auth, newAuth] = await Promise.all([wallet.encrypt(n1), deriveAuth(me.email, cur), deriveAuth(me.email, n1)]);
      await api('POST', '/api/password', { auth, newAuth, keystore });
      e.target.reset();
      ok.textContent = 'Password changed. Your other devices were logged out.';
      loadDevices();
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      setBusy(e.target, false);
    }
  });

  $('#delete-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#delete-error');
    err.textContent = '';
    if (!$('#del-confirm').checked) {
      err.textContent = 'Tick the box to confirm.';
      return;
    }
    setBusy(e.target, true);
    try {
      const auth = await deriveAuth(me.email, $('#delpass').value);
      await api('POST', '/api/account/delete', { auth });
      face.off(me.address);
      location.href = '/';
    } catch (ex) {
      err.textContent = ex.message;
      setBusy(e.target, false);
    }
  });
})();
