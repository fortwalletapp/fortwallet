'use strict';
// The page "Your wallets": the list, and the import of a wallet by its private key or its recovery words. What is typed is read and locked here
// (keybox.js); the server gets the locked box, the public addresses, and a signature that shows that the key is really there.
(function () {
  const FW = window.FW;
  const { $, api, deriveAuth, setBusy, usd, toNum } = FW;
  const M = window.FWWallets;
  const { el } = M;
  const libs = () => ({ ethers: window.ethers, FWSol: window.FWSol, FWBtc: window.FWBtc });
  let me = null;
  let all = null;
  let seen = null;
  const say = (t) => {
    $('#wl-ok').textContent = t;
  };
  const nameOf = (w) => M.nameOf(w);
  const twin = (r) =>
    all &&
    all.wallets.find(
      (w) =>
        (r.address && w.address && r.address.toLowerCase() === w.address.toLowerCase()) ||
        (r.solAddress && r.solAddress === w.solAddress) ||
        (r.btcAddress && r.btcAddress === w.btcAddress)
    );
  const ways = (w) =>
    [
      ['Ethereum-type networks', w.address],
      ['Solana', w.solAddress],
      ['Bitcoin', w.btcAddress],
    ].filter((x) => x[1]);
  const lines = (w) => {
    const d = el('dl', 'wl-addr');
    for (const [k, a] of ways(w)) {
      const x = el('div');
      const v = el('dd', 'mono', a);
      v.translate = false;
      x.append(el('dt', '', k), v);
      d.append(x);
    }
    return d;
  };

  // ---- the list ----
  const button = (text, cls, run) => {
    const b = el('button', `btn btn-sm ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  };
  function ask(li, make) {
    const old = li.querySelector('.wl-ask');
    if (old) {
      const same = old.dataset.kind;
      old.remove();
      if (same === make.kind) return;
    }
    const f = make();
    f.className = 'wl-ask';
    f.dataset.kind = make.kind;
    f.noValidate = true;
    li.append(f);
    const i = f.querySelector('input');
    if (i) i.focus();
  }
  const field = (text, type, value = '') => {
    const l = el('label', 'field');
    const i = el('input');
    i.type = type;
    i.value = value;
    i.autocomplete = type === 'password' ? 'current-password' : 'off';
    l.append(el('span', '', text), i);
    return [l, i];
  };
  function rename(w) {
    const make = () => {
      const f = el('form');
      const [l, i] = field('Its name here', 'text', nameOf(w));
      i.maxLength = 24;
      const er = el('p', 'form-error');
      er.setAttribute('role', 'alert');
      const b = el('button', 'btn btn-safe btn-sm', 'Save');
      b.type = 'submit';
      f.append(l, er, b);
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        er.textContent = '';
        b.disabled = true;
        const v = i.value.trim();
        try {
          await api('POST', '/api/wallets/name', { id: w.id, name: v === nameOf({ ...w, name: null }) ? '' : v });
          location.reload();
        } catch (x) {
          er.textContent = x.message;
          b.disabled = false;
        }
      });
      return f;
    };
    make.kind = 'name';
    return make;
  }
  function remove(w) {
    const make = () => {
      const f = el('form');
      const c = el('label', 'check');
      const k = el('input');
      k.type = 'checkbox';
      c.append(k, el('span', '', 'I have its key or its words somewhere else.'));
      const [l, i] = field('Your Fort Wallet password', 'password');
      const er = el('p', 'form-error');
      er.setAttribute('role', 'alert');
      const b = el('button', 'btn btn-danger btn-sm', 'Remove this wallet');
      b.type = 'submit';
      f.append(
        el(
          'p',
          'small',
          'Fort Wallet forgets its key, its history and its name. The wallet and its money stay on the networks: whoever has the key can use them. Without the key, they are lost.'
        ),
        c,
        l,
        er,
        b
      );
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        er.textContent = '';
        if (!k.checked) {
          er.textContent =
            w.kind === 'words'
              ? 'Tick the box first. If you do not have its words, press "Show its words" and write them down.'
              : 'Tick the box first. If you do not have the key, press "Show its key" and write it down.';
          return;
        }
        if (!i.value) {
          er.textContent = 'Enter your password.';
          return;
        }
        b.disabled = true;
        try {
          await api('POST', '/api/wallets/remove', { id: w.id, auth: await deriveAuth(me.email, i.value) });
          M.told();
          location.href = '/app/wallets';
        } catch (x) {
          er.textContent = x.message;
          b.disabled = false;
        }
      });
      return f;
    };
    make.kind = 'remove';
    return make;
  }
  function card(w) {
    const li = el('li', 'card wl-card');
    li.dataset.id = w.id;
    const on = w.id === all.now;
    const head = el('div', 'wl-head');
    const t = el('div', 'wl-name');
    t.append(M.label(w));
    const total = el('span', 'small muted wl-total', '…');
    t.append(total);
    head.append(M.picture(w, 40), t);
    if (on) head.append(el('span', 'stamp stamp-safe', 'In use'));
    li.append(head, lines(w));
    const row = el('div', 'cta-row');
    if (!on)
      row.append(
        button('Use this wallet', 'btn-safe', (e) => {
          e.target.disabled = true;
          M.use(w.id, '/app').catch((x) => {
            FW.toast(x.message);
            e.target.disabled = false;
          });
        })
      );
    row.append(button('Rename', 'btn-neutral', () => ask(li, rename(w))));
    const key = el('a', 'btn btn-sm btn-neutral', w.id === 'main' || w.kind === 'words' ? 'Show its words' : 'Show its key');
    key.href = `/app/export?w=${w.id}`;
    row.append(key);
    if (w.id !== 'main') row.append(button('Remove', 'btn-ghost', () => ask(li, remove(w))));
    li.append(row);
    return li;
  }
  /** what each wallet holds, one after the other: a wallet is read on every network */
  async function total(w, out, round = 0) {
    const p = await api('GET', '/api/portfolio?quick=1', undefined, w.id);
    const sum = p.chains
      .flatMap((c) => c.assets)
      .reduce((n, a) => n + (a.balance !== null && a.usd !== null && a.usd !== undefined ? toNum(a.balance, a.decimals) * a.usd : 0), 0);
    const more = p.updating && round < 6;
    out.textContent = `${usd(sum)}${more ? ' …' : ''}`;
    if (more) setTimeout(() => total(w, out, round + 1).catch(() => {}), 2500); // a slow network is still being read
  }
  async function totals() {
    for (const w of all.wallets) {
      const out = document.querySelector(`.wl-card[data-id="${w.id}"] .wl-total`);
      if (out)
        try {
          await total(w, out);
        } catch {
          out.textContent = '';
        }
    }
  }

  // ---- the import ----
  const free = () => {
    let n = 1;
    while (all.wallets.some((w) => w.no === n || nameOf(w) === `Imported wallet ${n}`)) n += 1;
    return n;
  };
  function look() {
    // what the key opens, before anything is asked
    const text = $('#wl-key').value;
    const box = $('#wl-seen');
    seen = null;
    box.hidden = true;
    $('#wl-bad').textContent = '';
    $('#wl-go').disabled = false;
    if (!text.trim()) return;
    try {
      seen = window.FWBox.read(text, libs());
    } catch (x) {
      $('#wl-bad').textContent = x.message;
      return;
    }
    const t = twin(seen);
    if (t) {
      $('#wl-bad').textContent = t.id === 'main' ? 'This is already your main wallet.' : 'This wallet is already in your account.';
      seen = null;
      return;
    }
    box.replaceChildren(
      el('strong', '', seen.kind === 'words' ? 'These words open' : 'This key opens'),
      lines(seen),
      el('p', 'small', 'Is this the address you expect? If not, stop here.')
    );
    box.hidden = false;
  }
  let wait = null;
  $('#wl-key').addEventListener('input', () => {
    clearTimeout(wait);
    $('#wl-bad').textContent = '';
    $('#wl-seen').hidden = true;
    seen = null;
    wait = setTimeout(look, 250);
  });
  $('#wl-show').addEventListener('click', () => {
    const h = $('#wl-key').classList.toggle('wl-hide');
    $('#wl-show').textContent = h ? 'Show what I typed' : 'Hide what I typed';
  });
  const wipe = () => {
    $('#wl-key').value = '';
    $('#wl-pass').value = '';
    seen = null;
    $('#wl-seen').hidden = true;
  };
  window.addEventListener('pagehide', wipe);
  $('#wl-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const er = $('#wl-error');
    er.textContent = '';
    clearTimeout(wait);
    look();
    if (!seen) {
      if (!$('#wl-bad').textContent) $('#wl-bad').textContent = 'Paste a private key, or the recovery words of a wallet.';
      $('#wl-key').focus();
      return;
    }
    const pw = $('#wl-pass').value;
    if (!pw) {
      er.textContent = 'Enter your password.';
      return;
    }
    if (!$('#wl-mine').checked) {
      er.textContent = 'Tick the box to confirm that this wallet is yours.';
      return;
    }
    if (!me) {
      er.textContent = 'Please reload the page.';
      return;
    }
    const w = seen;
    setBusy(e.target, true);
    $('#wl-go').textContent = 'Locking it on this device…';
    try {
      const home = await FW.unlock.wallet(pw, me.main, { id: 'main' });
      if (home.address.toLowerCase() !== me.main.toLowerCase())
        throw new Error('This password opened a different wallet. Nothing was sent.');
      if (!home.mnemonic) throw new Error('This account has no 12 words, so it cannot lock another wallet.');
      const seed = home.mnemonic.computeSeed();
      const who = { main: me.main, kind: w.kind, address: w.address, solAddress: w.solAddress, btcAddress: w.btcAddress };
      const box = await window.FWBox.seal(seed, w.secret, who);
      await window.FWBox.unlock(seed, { ...who, box }, libs()); // opened again before it is sent: what is kept must open
      const r = await api('POST', '/api/wallets/import', {
        auth: await deriveAuth(me.email, pw),
        kind: w.kind,
        address: w.address || undefined,
        solAddress: w.solAddress || undefined,
        btcAddress: w.btcAddress || undefined,
        proofs: w.proofs(me.main),
        box,
        name: $('#wl-name').value,
      });
      wipe();
      try {
        await navigator.clipboard.writeText('');
      } catch {
        /* the browser refused: said below */
      }
      M.told();
      location.href = `/app/wallets?new=${r.wallet.id}`;
    } catch (x) {
      er.textContent = x.message;
      setBusy(e.target, false);
      $('#wl-go').textContent = 'Import this wallet';
    }
  });

  (async () => {
    [me, all] = await Promise.all([api('GET', '/api/me'), M.list]);
    $('#wl-list').replaceChildren(...all.wallets.map(card));
    $('#wl-name').placeholder = `Imported wallet ${free()}`;
    $('#wl-root').dataset.ready = '1';
    const fresh = all.wallets.find((w) => w.id === new URLSearchParams(location.search).get('new'));
    if (fresh) {
      say('Imported. You are now using this wallet. The key may still be in your clipboard: copy something else over it.');
      history.replaceState(null, '', '/app/wallets');
    }
    if (location.hash === '#import') $('#import').scrollIntoView();
    totals();
  })().catch((x) => {
    $('#wl-list').replaceChildren(el('li', 'muted', x.message || 'Could not load your wallets. Reload the page.'));
  });
})();
