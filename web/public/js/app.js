'use strict';
(function () {
  const { $, api, fmtUnits, usd, toNum, identicon, getChains, deriveAuth, setBusy } = window.FW;
  const LABELS = {
    account_created: 'Account created',
    login: 'Logged in',
    login_failed: 'Failed login attempt',
    keystore_opened: 'Sealed wallet sent to a device',
    backup_confirmed: 'Recovery phrase backed up',
    password_changed: 'Password changed',
    password_change_failed: 'Wrong password on password change',
    recovered_with_phrase: 'Recovered with the 12 words',
    recovery_failed: 'Failed recovery attempt',
    transaction_sent: 'Transaction sent',
    device_logged_out: 'A device was logged out',
    other_devices_logged_out: 'All other devices logged out',
    solana_added: 'Solana wallet activated',
    bitcoin_added: 'Bitcoin wallet activated',
    x_linked: 'X account linked',
    x_unlinked: 'X account unlinked',
    x_auto_on: 'Tweets can pay without asking you',
    x_auto_off: 'Every tweet asks you first',
    x_claimed: 'Money sent on X claimed',
    risk_accepted_x_auto: 'Risk of payments without confirmation accepted',
    x_auto_all_on: 'Tweets can pay without asking you, for everything',
    x_rules_sent: 'Limits of your tweets sent to the blockchain',
    risk_accepted_x_auto_all: 'Very high risk of allowing everything accepted',
    wallet_imported: 'A wallet was imported',
    wallet_removed: 'An imported wallet was removed',
    wallet_password_wrong: 'Wrong password while importing or removing a wallet',
  };
  Object.assign(LABELS, {
    login_code: 'Logged in with a code',
    code_asked: 'Right password on a new device: a code was asked',
    code_wrong: 'Wrong login code',
    code_on: 'Login code switched on',
    code_off: 'Login code switched off',
    devices_forgotten: 'Every device asks for the code again',
  });
  const WARN = new Set(['login_failed', 'wallet_password_wrong', 'password_change_failed', 'recovery_failed', 'code_wrong', 'code_asked']);
  const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  let me;
  let chains;
  const imported = document.documentElement.dataset.wallet !== 'main'; // a wallet brought here with its key (lib/wallets.js), not the one of the 12 words

  // Every holding worth $1 or more, on any network, with its token and network. Smaller ones are hidden
  // (airdropped dust and scam tokens often sit there) but can be shown. A token with no known price is shown
  // only if it is the network's coin, one of our listed tokens or one the user bought.
  let showSmall = false;
  let lastPf = null;
  function renderPortfolio(pf) {
    const byId = new Map(
      [...chains.chains, ...(chains.solana ? [chains.solana] : []), ...(chains.bitcoin ? [chains.bitcoin] : [])].map((c) => [c.id, c])
    );
    let total = 0;
    let unpriced = 0;
    const rows = [];
    const small = [];
    const errors = [];
    for (const row of pf.chains) {
      const c = byId.get(row.chainId);
      if (row.error)
        errors.push(
          `${c ? c.name : 'A network'}: ${row.stale ? `unreachable, showing balances from ${new Date(row.at).toLocaleTimeString(undefined, { timeStyle: 'short' })}` : 'unreachable right now'}`
        );
      for (const a of row.assets) {
        if (a.balance === null || BigInt(a.balance) === 0n) continue;
        const n = toNum(a.balance, a.decimals);
        const v = a.usd === null || a.usd === undefined ? null : n * a.usd;
        if (v !== null) total += v;
        const r = { c, a, n, v, stale: row.stale };
        if (v === null) {
          if (a.known) {
            unpriced += 1;
            rows.push(r);
          }
          continue;
        }
        (v >= 1 ? rows : small).push(r);
      }
    }
    rows.sort((x, y) => (y.v ?? -1) - (x.v ?? -1));
    small.sort((x, y) => y.v - x.v);
    $('#total').textContent = usd(total);
    $('#pf-note').textContent = unpriced
      ? 'Some prices are unavailable right now; the total may be incomplete.'
      : pf.chains.length === 1
        ? 'Live balance on its network.'
        : `Live balances on ${pf.chains.length} networks.`;
    const list = showSmall ? [...rows, ...small] : rows;
    const empty = !(list.length > 0 || small.length > 0 || errors.length > 0);
    $('#empty-note').hidden = !empty;
    $('#start-here').hidden = !empty;
    $('#start-backup').hidden = !!(me && me.backupConfirmed);
    $('#small-note').hidden = small.length === 0;
    $('#small-text').textContent = showSmall
      ? `Including ${small.length} balance${small.length > 1 ? 's' : ''} under $1.`
      : `${small.length} balance${small.length > 1 ? 's' : ''} under $1 hidden.`;
    $('#small-toggle').textContent = showSmall ? 'Hide' : 'Show';
    const errEls = errors.map((t) => el('p', 'small pf-errors', t));
    $('#assets').replaceChildren(
      ...list.map((r) => {
        const d = el('div', `asset-row${r.stale ? ' stale' : ''}`);
        d.setAttribute('role', 'row');
        const badge = FW.tokenMark({ chain: r.c, address: r.a.token, symbol: r.a.symbol, extraClass: 'pf-mark' });
        const tok = el('span', 'asset-tok');
        const sym = el('strong', '', r.a.symbol);
        if (r.a.stock) sym.append(el('span', 'stock-tag', 'Stock'));
        tok.append(
          sym,
          el('span', '', `on ${r.c ? r.c.name : 'unknown network'}${r.a.name && r.a.name !== r.a.symbol ? ` · ${r.a.name}` : ''}`)
        );
        const name = el('span', 'asset-name');
        name.append(badge, tok);
        d.dataset.chain = String(r.c ? r.c.id : '');
        d.dataset.symbol = r.a.symbol;
        const val = el('span', 'asset-val');
        val.append(el('span', 'muted', r.v === null ? 'price n/a' : usd(r.v)), FW.changeEl(r.a.change24h));
        d.append(name, el('span', 'mono', `${fmtUnits(r.a.balance, r.a.decimals)} ${r.a.symbol}`), val);
        return d;
      }),
      ...errEls
    );
  }
  // Fast balance: the last total seen in this browser session shows at once, the server answers within ~2.5 s with
  // the networks that are ready, and slow networks are filled in by short follow-up reads (they load in the background).
  const pfKey = () => `fw-pf-${me ? me.address || me.solAddress || me.btcAddress : ''}`;
  let pfTimer = null;
  async function loadPortfolio(fresh, round = 0) {
    if (round === 0) {
      if (pfTimer) {
        clearTimeout(pfTimer);
        pfTimer = null;
      }
      let cached = null;
      try {
        cached = JSON.parse(sessionStorage.getItem(pfKey()) || 'null');
      } catch {
        /* private mode */
      }
      if (cached && !lastPf) renderPortfolio(cached);
      else if (!lastPf) $('#total').textContent = '…';
    }
    const pf = await api('GET', `/api/portfolio?quick=1${fresh && round === 0 ? '&fresh=1' : ''}`);
    lastPf = pf;
    renderPortfolio(pf);
    try {
      sessionStorage.setItem(pfKey(), JSON.stringify(pf));
    } catch {
      /* full or private mode */
    }
    const note = $('#pf-updating');
    if (note) note.hidden = !pf.updating;
    if (pf.updating && round < 10) pfTimer = setTimeout(() => loadPortfolio(false, round + 1).catch(() => {}), 2000);
  }
  $('#small-toggle').addEventListener('click', () => {
    showSmall = !showSmall;
    if (lastPf) renderPortfolio(lastPf);
  });

  let txTimer;
  let txRound = 0;
  async function loadTxs(fresh = false) {
    // the last operations, in the same words as the History page (moves.js)
    const r = await api('GET', `/api/history?limit=6${fresh ? '&fresh=1' : ''}`);
    clearTimeout(txTimer);
    const again = r.reading ? 4000 : r.entries.some((e) => e.status === 'pending') ? 15000 : 60000; // money that arrives shows up by itself
    if (txRound < 60 && !document.hidden) {
      txRound += 1;
      txTimer = setTimeout(() => {
        if (!$('#txs details[open]')) loadTxs().catch(() => {});
      }, again);
    }
    const byId = window.FWMoves.networks(chains);
    if (!r.entries.length) {
      $('#txs').replaceChildren(el('li', 'muted', 'Nothing yet.'));
      return;
    }
    const top = r.entries[0].key + r.entries[0].status;
    if (lastTop && lastTop !== top) loadPortfolio(true).catch(() => {});
    lastTop = top;
    $('#txs').replaceChildren(...r.entries.map((e) => window.FWMoves.row(e, byId, { dated: true, changed: () => loadTxs() })));
  }
  let lastTop = null;

  async function loadActivity() {
    const { events } = await api('GET', '/api/activity');
    $('#activity').replaceChildren(
      ...events.map((ev) => {
        const li = el('li');
        const a = el('span', WARN.has(ev.event) ? 'warn' : '', LABELS[ev.event] || ev.event);
        li.append(a, el('span', 'muted', when(ev.at)));
        return li;
      })
    );
    return events;
  }

  async function score(events) {
    if (imported) return; // the score is the account's: shown with its main wallet
    const { sessions } = await api('GET', '/api/sessions');
    const failed = events.filter((e) => e.event === 'login_failed' && Date.now() - e.at < 7 * 86400_000).length;
    const items = [
      [me.backupConfirmed, 35, '12 words backed up', 'Back up your 12 words', '/app/export'],
      [!!me.solAddress, 10, 'Solana wallet activated', 'Activate your Solana wallet', '#sol-activate'],
      [
        sessions.length <= 2,
        15,
        `${sessions.length} logged-in device${sessions.length > 1 ? 's' : ''}`,
        `${sessions.length} logged-in devices: log out the ones you don't use`,
        '/app/settings',
      ],
      [
        failed === 0,
        15,
        'No failed logins this week',
        `${failed} failed login${failed > 1 ? 's' : ''} this week: consider a new password`,
        '/app/settings',
      ],
      [true, 25, 'Keys created on your device, Fort Check on every send', '', ''],
    ];
    let pts = 0;
    $('#score-list').replaceChildren(
      ...items.map(([ok, w, good, bad, href]) => {
        if (ok) pts += w;
        const li = el('li', ok ? 'ok' : 'todo');
        if (ok || !href) li.textContent = good;
        else {
          const a = el('a', '', bad);
          a.href = href;
          li.append(a);
        }
        return li;
      })
    );
    $('#score-num').textContent = String(pts);
    // the login code is a choice: it never changes the score, and it is not mentioned again to someone who said no
    const c = await api('GET', '/api/2fa');
    if (c.state === 'on') $('#score-list').append(el('li', 'ok', 'Login code on: a new device needs your phone'));
    else if (c.state === 'off' && me.backupConfirmed) {
      const li = el('li', 'maybe');
      const a = el('a', '', 'If you want: a login code for new devices');
      a.href = '/app/settings#login-code';
      li.append(a);
      $('#score-list').append(li);
    }
  }

  async function idents() {
    if (me.address) $('#ident-evm').src = await identicon(me.address);
    if (me.solAddress) $('#ident-sol').src = await identicon(me.solAddress);
    if (me.btcAddress) $('#ident-btc').src = await identicon(me.btcAddress);
  }

  // Older accounts: create the Bitcoin key from the 12 words, on this device (same way as Solana).
  $('#btc-activate').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#btc-error');
    err.textContent = '';
    setBusy(e.target, true);
    try {
      const { keystore } = await api('GET', '/api/wallet/keystore');
      const pw = $('#btc-pass').value;
      let w;
      try {
        w = await window.ethers.Wallet.fromEncryptedJson(keystore, pw);
      } catch {
        throw new Error('Wrong password.');
      }
      if (!w.mnemonic) throw new Error('This wallet has no recovery phrase, so Bitcoin cannot be derived.');
      const btc = window.FWBtc.fromSeed(window.ethers.getBytes(w.mnemonic.computeSeed()));
      await api('POST', '/api/wallet/bitcoin', {
        auth: await deriveAuth(me.email, pw),
        btcAddress: btc.address,
        btcProof: window.FWBtc.signProof(btc.secret, w.address),
      });
      location.reload();
    } catch (ex) {
      err.textContent = ex.message;
      setBusy(e.target, false);
    }
  });

  // Older accounts: create the dedicated Solana key from the 12 words, on this device.
  $('#sol-activate').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#sol-error');
    err.textContent = '';
    setBusy(e.target, true);
    try {
      const { keystore } = await api('GET', '/api/wallet/keystore');
      const pw = $('#sol-pass').value;
      let w;
      try {
        w = await window.ethers.Wallet.fromEncryptedJson(keystore, pw);
      } catch {
        throw new Error('Wrong password.');
      }
      if (!w.mnemonic) throw new Error('This wallet has no recovery phrase, so Solana cannot be derived.');
      const sol = window.FWSol.fromSeed(w.mnemonic.computeSeed());
      const solProof = window.FWSol.sign(sol.secret, `Fort Wallet Solana key\nAccount: ${w.address}`);
      await api('POST', '/api/wallet/solana', { auth: await deriveAuth(me.email, pw), solAddress: sol.address, solProof });
      location.reload();
    } catch (ex) {
      err.textContent = ex.message;
      setBusy(e.target, false);
    }
  });

  // Invites: the link, how many friends count, and where each one stands (never who they are)
  async function invites() {
    const r = await api('GET', '/api/referrals');
    if (!r.fee) return; // no swap fee, nothing to win
    const n = Math.min(r.counted, r.need);
    const link = `${location.origin}/signup?ref=${r.code}`;
    $('#inv-text').textContent = r.free
      ? 'Done: your swaps carry no Fort Wallet fee, for good. Thank you.'
      : `Once ${r.need} friends count, your swaps carry no Fort Wallet fee, for good. ${n} of ${r.need} so far.`;
    $('#inv-bar').setAttribute('aria-label', `${n} of ${r.need} friends`);
    $('#inv-bar').replaceChildren(...Array.from({ length: r.need }, (_, i) => el('span', i < n || r.free ? 'on' : '')));
    $('#inv-link').textContent = link;
    $('#inv-list').replaceChildren(
      ...r.friends.slice(0, 20).map((f) => {
        const li = el('li');
        const d = el('div');
        d.append(
          el('strong', '', `Joined ${new Date(f.joinedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}`),
          el(
            'p',
            'small muted',
            f.samePlace
              ? 'Same internet connection as you: does not count'
              : `Fort Vault ${f.vault ? 'created' : 'not yet'} · first $${r.minUsd} swap ${f.swap ? 'done' : 'not yet'}`
          )
        );
        li.append(d, el('span', `stamp ${f.counted ? 'stamp-safe' : 'stamp-neutral'}`, f.counted ? 'counts' : 'waiting'));
        return li;
      })
    );
    if (navigator.share) {
      $('#inv-share').hidden = false;
      $('#inv-share').onclick = () =>
        navigator
          .share({ title: 'Fort Wallet', text: 'A self-custody wallet that checks every transfer before you sign.', url: link })
          .catch(() => {});
    }
    $('#invite-card').hidden = false;
    if (location.hash === '#invite-card') $('#invite-card').scrollIntoView();
  }

  (async () => {
    [me, chains] = await Promise.all([api('GET', '/api/me'), getChains()]);
    $('#hello').textContent = me.email;
    $('#address').textContent = me.address;
    $('#sol-address').textContent = me.solAddress || 'Not activated yet';
    $('#copy-sol').hidden = !me.solAddress;
    $('#sol-activate').hidden = imported || !!me.solAddress || !chains.solana;
    $('#btc-row').hidden = !chains.bitcoin || (imported && !me.btcAddress);
    $('#btc-address').textContent = me.btcAddress || 'Not activated yet';
    $('#copy-btc').hidden = !me.btcAddress;
    $('#btc-activate').hidden = imported || !!me.btcAddress || !chains.bitcoin;
    $('#backup-warn').hidden = me.backupConfirmed;
    if (imported) {
      // only the addresses it has, and a word about its key. The 12 words are those of the main wallet: they open this one too
      const apps = document.querySelector('.signed-in + .apps-hero');
      if (apps && !me.address) apps.hidden = true; // other sites speak to Ethereum-type wallets
      $('#evm-row').hidden = !me.address;
      $('#sol-row').hidden = !me.solAddress;
      $('#score-card').hidden = true;
      $('#w-card').hidden = false;
      for (const a of document.querySelectorAll('#backup-warn a, #start-backup a')) a.href = '/app/export?w=main';
      $('#w-card-text').textContent =
        me.wallet.kind === 'words'
          ? 'You brought this wallet with its own recovery words.'
          : 'You brought this wallet with its private key.';
    }
    $('#refresh').addEventListener('click', () => {
      loadPortfolio(true).catch(() => {});
      loadTxs(true).catch(() => {});
    });
    idents().catch(() => {});
    loadPortfolio(false).catch(() => {
      $('#total').textContent = '—';
    });
    loadTxs().catch(() => {});
    invites().catch(() => {});
    if ($('#pk-note'))
      api('GET', '/api/pockets/waiting')
        .then((r) => {
          // shared pockets that wait for one of the wallets of this account
          const l = r.waiting;
          if (!l.length) return;
          $('#pk-note-text').textContent =
            l.length === 1
              ? `${l[0].name} set money aside for you in a shared pocket: up to ${l[0].amount} ${l[0].symbol}.`
              : `${l.length} shared pockets have money for you.`;
          $('#pk-note').hidden = false;
        })
        .catch(() => {});
    if ($('#x-note'))
      api('GET', '/api/x/summary')
        .then((r) => {
          // payments by tweet: something to confirm or to claim
          if (!r.on || (!r.ask && !r.waiting.length)) return;
          const w = r.waiting;
          $('#x-note-text').textContent = w.length
            ? w.length === 1
              ? `${w[0].amount} ${w[0].symbol} sent with a tweet is waiting for you.`
              : `${w.length} payments sent with tweets are waiting for you.`
            : r.ask === 1
              ? 'A tweet prepared a payment: confirm it.'
              : `Your tweets prepared ${r.ask} payments: confirm them.`;
          $('#x-note-go').textContent = w.length ? 'Claim' : 'Confirm';
          $('#x-note-go').href = w.length ? '/app/x#claims' : '/app/x';
          $('#x-note').hidden = false;
        })
        .catch(() => {});
    const events = await loadActivity();
    score(events).catch(() => {});
  })().catch(() => {});
})();
