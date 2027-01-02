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
    sharing_on: 'You share the performance of a wallet',
    sharing_off: 'You stopped sharing a wallet',
    wallet_password_wrong: 'Wrong password while importing or removing a wallet',
  };
  Object.assign(LABELS, {
    risk_accepted_perps: 'Risks of trading with leverage accepted',
    risk_accepted_perps_bot: 'Risks of the automatic bots accepted',
    perps_bot_allowed: 'Your bots may trade on Hyperliquid',
    perps_bot_refused: 'Your bots may not trade on Hyperliquid any more',
    perps_bot_on: 'An automatic bot was switched on, with real money',
  });
  Object.assign(LABELS, {
    login_code: 'Logged in with a code',
    code_asked: 'Right password on a new device: a code was asked',
    code_wrong: 'Wrong login code',
    code_on: 'Login code switched on',
    code_off: 'Login code switched off',
    devices_forgotten: 'Every device asks for the code again',
  });
  Object.assign(LABELS, { chest_found: 'A chest of Fort City was opened', reward_opened: 'The chest of the day was opened' });
  const WARN = new Set(['login_failed', 'wallet_password_wrong', 'password_change_failed', 'recovery_failed', 'code_wrong', 'code_asked']);
  const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const MARKETS = new Set([4663, 501, 8453, 1, 56, 42161, 137, 10]);
  /* the networks of Fort Trade */ let me;
  let chains;
  const imported = document.documentElement.dataset.wallet !== 'main'; // a wallet brought here with its key (lib/wallets.js), not the one of the 12 words

  // Every holding worth $1 or more, on any network, with its token and network. Smaller ones are hidden (dust often sits there) but can be shown. Three things are never hidden, whatever they
  // are worth: the token of the platform, always first, even before its network answered; what the person bought here; and a coin whose price nobody knows right now. What somebody sent, and that
  // no list knows, stands apart: nobody checked it, and it is never in the total.
  let showSmall = false;
  let showOther = false;
  let lastPf = null;
  let openRow = '';
  /** what the whole moved by in a day: only when the past price of nearly all of it is known, and never as a gain or a loss of the person (what came in or went out is not counted) */
  const when24 = () => {
    const x = el('span', 'muted', 'in 24 hours');
    x.title = 'How the prices of what you hold moved. What came in or went out is not counted.';
    return x;
  };
  function day(total, told, was) {
    const e = $('#pf-day');
    const ok = told > 0.01 && told >= total * 0.9;
    e.hidden = !ok;
    if (!ok) return;
    const d = told - was;
    const up = d >= 0;
    const money = el('span', '', `${up ? '+' : '−'}${usd(Math.abs(d))}`);
    money.translate = false;
    e.classList.toggle('is-up', up);
    e.classList.toggle('is-down', !up);
    e.replaceChildren(money, FW.changeEl((d / was) * 100), when24());
  }
  /** an amount in a list: whole tokens above 10,000, cents above 100. Always cut, never rounded up: nobody reads more than what is there */
  const held = (r) => {
    const d = r.a.decimals;
    const keep = r.n >= 10_000 ? 0 : r.n >= 100 ? 2 : 6;
    return d > keep ? fmtUnits(BigInt(r.a.balance) / 10n ** BigInt(d - keep), keep) : fmtUnits(r.a.balance, d);
  };
  let round0 = 0; // how many times this page has asked again: a zero is only written once every network has answered, or after twenty seconds
  function renderPortfolio(pf) {
    const byId = new Map(
      [...chains.chains, ...(chains.solana ? [chains.solana] : []), ...(chains.bitcoin ? [chains.bitcoin] : [])].map((c) => [c.id, c])
    );
    let total = 0;
    let was = 0;
    let told = 0;
    let unpriced = 0;
    const rows = [];
    const small = [];
    const other = [];
    const errors = [];
    let fort = null;
    for (const row of pf.chains) {
      const c = byId.get(row.chainId);
      if (row.error)
        errors.push(
          `${c ? c.name : 'A network'}: ${row.stale ? `unreachable, showing balances from ${new Date(row.at).toLocaleTimeString(undefined, { timeStyle: 'short' })}` : 'unreachable right now'}`
        );
      for (const a of row.assets) {
        if (a.balance === null || (BigInt(a.balance) === 0n && !a.ours)) continue;
        const n = toNum(a.balance, a.decimals);
        const v = a.usd === null || a.usd === undefined ? null : n * a.usd;
        if (v !== null) {
          total += v;
          const g = Number(a.change24h);
          if (a.change24h !== null && a.change24h !== undefined && Number.isFinite(g) && g > -100) {
            was += v / (1 + g / 100);
            told += v;
          }
        }
        const r = { c, a, n, v, stale: row.stale, late: row.updating };
        if (a.ours) {
          fort = r;
          continue;
        }
        if (a.found || (v === null && !a.known)) {
          r.v = a.about ? n * a.about : null;
          other.push(r);
          continue;
        }
        if (v === null) {
          if (!(c && c.testnet)) unpriced += 1;
          rows.push(r);
          continue;
        }
        (v >= 1 || a.mine ? rows : small).push(r);
      }
    }
    const F = pf.fort;
    if (!fort && F) {
      const back = pf.chains.find((x) => x.chainId === F.chainId);
      fort = {
        c: byId.get(F.chainId),
        a: { symbol: F.symbol, name: F.name, token: F.token, decimals: F.decimals, balance: null, usd: null, change24h: null, ours: true },
        n: null,
        v: null,
        wait: !back || !back.error ? 'reading…' : 'no answer right now',
      };
    } // its network is late: it is still there, and its amount follows
    rows.sort((x, y) => (y.v ?? -1) - (x.v ?? -1));
    small.sort((x, y) => y.v - x.v);
    other.sort((x, y) => (y.v ?? -1) - (x.v ?? -1));
    if (fort) rows.unshift(fort);
    $('#total').textContent = total === 0 && pf.updating && round0 < 10 ? '…' : usd(total);
    day(total, told, was);
    $('#pf-note').textContent = unpriced
      ? 'Some prices are unavailable right now; the total may be incomplete.'
      : pf.chains.some((x) => x.missing)
        ? 'Some tokens could not be read right now; the total may be incomplete.'
        : pf.chains.length === 1
          ? 'Live balance on its network.'
          : `Live balances on ${pf.chains.length} networks.`;
    const list = [...rows, ...(showSmall ? small : []), ...(showOther ? other : [])];
    const empty =
      !(pf.updating && round0 < 10) &&
      !(rows.length > (fort && !(fort.n > 0) ? 1 : 0) || small.length > 0 || other.length > 0 || errors.length > 0);
    $('#empty-note').hidden = !empty;
    $('#start-here').hidden = !empty;
    $('#start-backup').hidden = !!(me && me.backupConfirmed);
    $('#small-note').hidden = small.length === 0;
    $('#small-text').textContent = showSmall
      ? `Including ${small.length} balance${small.length > 1 ? 's' : ''} under $1.`
      : `${small.length} balance${small.length > 1 ? 's' : ''} under $1 hidden.`;
    $('#small-toggle').textContent = showSmall ? 'Hide' : 'Show';
    $('#other-note').hidden = !other.length;
    $('#other-text').textContent =
      other.length === 1
        ? 'One more token was sent to you. Nobody checked it: it is not in the total.'
        : `${other.length} more tokens were sent to you. Nobody checked them: they are not in the total.`;
    $('#other-toggle').textContent = showOther ? 'Hide' : 'Show';
    const errEls = errors.map((t) => el('p', 'small pf-errors', t));
    $('#assets').replaceChildren(
      ...list.flatMap((r) => {
        const d = el('div', `asset-row${r.stale ? ' stale' : ''}${r.a.ours ? ' is-ours' : ''}`);
        d.setAttribute('role', 'row');
        const odd = other.includes(r);
        const key = `${r.c ? r.c.id : ''}|${r.a.token || 'native'}`;
        const badge = FW.tokenMark({ chain: r.c, address: r.a.token, symbol: r.a.symbol, extraClass: 'pf-mark' }); // the server gives letters to whatever copies a known token
        const tok = el('span', 'asset-tok');
        const sym = el('strong', '', r.a.symbol);
        if (r.a.stock) sym.append(el('span', 'stock-tag', 'Stock'));
        if (odd) sym.append(el('span', 'stock-tag', 'not checked'));
        const sub = el('span', 'asset-sub');
        sub.append(el('span', '', r.c ? r.c.name : 'unknown network'));
        if (r.a.name && r.a.name !== r.a.symbol) {
          const full = el('span', 'asset-full', r.a.name);
          full.translate = false;
          sub.append(full);
        }
        const dayOne = FW.changeEl(r.a.change24h);
        dayOne.classList.add('asset-day');
        sub.append(dayOne);
        tok.append(sym, sub);
        const name = el('span', 'asset-name');
        name.append(badge, tok);
        d.dataset.chain = String(r.c ? r.c.id : '');
        d.dataset.symbol = r.a.symbol;
        const px = el('span', 'asset-px');
        if (r.a.usd) {
          const one = el('span', '', FW.price(r.a.usd));
          one.translate = false;
          px.append(one);
        }
        px.append(FW.changeEl(r.a.change24h)); // the price of one, and what it did in a day
        const val = el('span', 'asset-val');
        val.append(
          el('strong', r.v === null ? 'muted' : '', r.wait || (r.v === null ? (r.late ? '…' : 'price n/a') : usd(r.v))),
          el('span', 'mono', r.wait ? '…' : `${held(r)} ${r.a.symbol}`)
        );
        d.append(name, px, val);
        if (!r.c) return [d];
        // one press on a line: what one can do with it
        const go = el('div', 'asset-acts');
        const link = (href, t) => {
          const x = el('a', 'btn btn-sm btn-neutral', t);
          x.href = href;
          go.append(x);
        };
        const at = r.a.token ? encodeURIComponent(r.a.token) : 'native';
        if (r.n > 0) link(`/app/send?network=${r.c.id}&asset=${at}`, 'Send');
        const deal = !r.c.testnet && !!document.querySelector('.quick a[href="/app/trade"]');
        if (deal && r.a.token) {
          if (MARKETS.has(r.c.id)) link(`/app/market/${r.c.key || r.c.id}/${r.a.token}`, 'Chart');
          if (!odd) link(`/app/buy?chain=${r.c.id}&ca=${at}`, 'Buy');
          if (r.n > 0 && !odd) link(`/app/buy?side=sell&chain=${r.c.id}&ca=${at}`, 'Sell');
        } else if (deal) link(`/app/trade?from=${r.c.id}&to=${r.c.id}`, 'Swap');
        link(`/app/receive${r.c.id === 501 ? '?tab=sol' : chains.bitcoin && r.c.id === chains.bitcoin.id ? '?tab=btc' : ''}`, 'Receive');
        const flip = (on) => {
          go.hidden = !on;
          d.setAttribute('aria-expanded', String(on));
          d.classList.toggle('is-open', on);
        };
        flip(openRow === key);
        d.tabIndex = 0;
        const press = () => {
          const on = openRow !== key;
          openRow = on ? key : '';
          for (const x of $('#assets').querySelectorAll('.asset-row.is-open')) if (x !== d) x.dispatchEvent(new Event('shut'));
          flip(on);
        };
        d.addEventListener('shut', () => flip(false));
        d.addEventListener('click', press);
        d.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            press();
          }
        });
        return [d, go];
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
    round0 = round;
    renderPortfolio(pf);
    try {
      sessionStorage.setItem(pfKey(), JSON.stringify(pf));
    } catch {
      /* full or private mode */
    }
    const note = $('#pf-updating');
    if (note) note.hidden = !pf.updating;
    if (pf.updating && round < 24) pfTimer = setTimeout(() => loadPortfolio(false, round + 1).catch(() => {}), round < 10 ? 2000 : 6000);
  }
  $('#other-toggle').addEventListener('click', () => {
    showOther = !showOther;
    if (lastPf) renderPortfolio(lastPf);
  });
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
    if (!$('#invite-card')) return; // our fees are shared: that has a page of its own (js/rewards.js)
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
      const apps = document.querySelector('#app-apps');
      if (apps && !me.address) apps.hidden = true; // other sites speak to Ethereum-type wallets
      $('#evm-row').hidden = !me.address;
      $('#sol-row').hidden = !me.solAddress;
      $('#score-card').hidden = true;
      $('#w-card').hidden = false;
      for (const a of document.querySelectorAll('#backup-warn a, #start-backup a')) a.href = '/app/export?w=main';
      $('#w-card-text').textContent = me.wallet.reserve
        ? 'This is your reserve address. It comes from the 12 words of your main wallet.'
        : me.wallet.kind === 'words'
          ? 'You brought this wallet with its own recovery words.'
          : 'You brought this wallet with its private key.';
    }
    $('#refresh').addEventListener('click', () => {
      const b = $('#refresh');
      b.classList.add('is-on');
      const end = () => setTimeout(() => b.classList.remove('is-on'), 500);
      loadPortfolio(true).then(end, end);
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
