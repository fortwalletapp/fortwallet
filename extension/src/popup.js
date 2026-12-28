'use strict';
// The toolbar popup: sign in with the Fort Wallet account, see balances and addresses, choose the network new sites
// start on, disconnect sites, lock. The buttons (same names as on the website) open the full
// website in the side panel (panel.html), so the extension always has everything the site has, in its latest version.
/* global FW */
(async () => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const img = (src, size) => {
    const i = el('img');
    i.src = src;
    i.width = i.height = size;
    i.alt = '';
    return i;
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-open]');
    if (a) {
      e.preventDefault();
      chrome.tabs.create({ url: FW.BASE + a.dataset.open });
    }
  });
  // Opening the side panel must happen right inside the click (browser rule), so the window id is read in advance.
  let winId = null;
  try {
    chrome.windows.getCurrent((w) => {
      winId = w && w.id;
    });
  } catch {
    /* no windows API */
  }
  function openPanel(path) {
    const done = FW.session.set('panelPath', { path, at: Date.now() });
    if (chrome.sidePanel && chrome.sidePanel.open && winId !== null) {
      chrome.sidePanel
        .open({ windowId: winId })
        .then(() => done.then(() => window.close()))
        .catch(() => chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html#${path}`) }));
    } else chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html#${path}`) }); // browsers without a side panel: the same page in a tab
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-panel]');
    if (a) {
      e.preventDefault();
      openPanel(a.dataset.panel);
    }
  });
  // the change over 24 hours: green above 0 %, red below (as on the website)
  const change = (pct) => {
    const s = el('span', 'chg');
    if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return s;
    const r = Math.round(Number(pct) * 100) / 100;
    s.classList.add(r > 0 ? 'chg-up' : r < 0 ? 'chg-down' : 'chg-flat');
    s.textContent = `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(2)}%`;
    s.title = 'Change over the last 24 hours';
    return s;
  };
  const show = (id) => {
    for (const s of ['#signin', '#home']) $(s).hidden = s !== id;
  };

  async function renderLock() {
    const u = await FW.unlocked();
    $('#lock-chip').hidden = false;
    $('#lock-chip').textContent = u ? `Unlocked · ${Math.max(1, Math.ceil((u.until - Date.now()) / 60000))} min` : 'Locked';
    $('#lock-chip').className = `chip ${u ? 'chip-on' : ''}`;
    $('#unlock-form').hidden = !!u;
    $('#lock').hidden = !u;
  }

  const T = (s) => (window.FW_T ? window.FW_T(s) : s); // the default names, in the language of the popup; a name someone typed stays as it is
  const title = (w) =>
    `${w.name || T(FW.nameOf(w))}${w.address || w.solAddress || w.btcAddress ? ` · ${(w.address || w.solAddress || w.btcAddress).slice(0, 6)}…${(w.address || w.solAddress || w.btcAddress).slice(-4)}` : ''}`;
  const out = async () => {
    await FW.local.remove('account');
    await FW.lock();
    return start();
  };
  /** the wallet in use, and the others one choice away. It is the same one as on the website in this browser */
  function picker(acct) {
    $('#w-box').hidden = acct.wallets.length < 2;
    $('#w-pick').replaceChildren(
      ...acct.wallets.map((w) => {
        const o = el('option', '', title(w));
        o.value = w.id;
        o.selected = w.id === acct.wallet;
        return o;
      })
    );
    $('#w-pick').onchange = async () => {
      $('#w-pick').disabled = true;
      try {
        await FW.use($('#w-pick').value);
      } catch {
        await FW.sync().catch(() => {});
      }
      $('#w-pick').disabled = false;
      $('#total').textContent = '…';
      $('#assets').replaceChildren();
      start();
    };
  }

  async function home(acct) {
    show('#home');
    $('#who').textContent = `Signed in as ${acct.email}`;
    renderLock();
    picker(acct);
    const [chains, now] = await Promise.all([
      FW.chains(true).catch(() => ({ chains: [] })),
      FW.sync().catch((e) => (e.status === 401 ? 'out' : acct)),
    ]);
    if (now === 'out') return out();
    if (!now) return start(); // logged out, or another account is logged in on the website
    acct = now;
    picker(acct);
    const turn = (home.turn = (home.turn || 0) + 1); // a slow answer never shows the balance of the wallet chosen before
    const all = [...chains.chains, ...(chains.solana ? [chains.solana] : []), ...(chains.bitcoin ? [chains.bitcoin] : [])];
    const byId = new Map(all.map((c) => [c.id, c]));
    // addresses
    const rows = [
      ['EVM networks', acct.address, chains.chains.find((c) => c.key === 'ethereum') || chains.chains[0]],
      ['Solana', acct.solAddress, chains.solana],
      ['Bitcoin', acct.btcAddress, chains.bitcoin],
    ];
    $('#addrs').replaceChildren(
      ...rows
        .filter((r) => r[1])
        .map(([name, a, c]) => {
          const li = el('li');
          const ic = FW.netIcon(c);
          if (ic) li.append(img(ic, 18));
          const t = el('div');
          t.append(el('strong', '', name), el('span', 'mono small', `${a.slice(0, 10)}…${a.slice(-8)}`));
          const b = el('button', 'btn btn-sm', 'Copy');
          b.type = 'button';
          b.addEventListener('click', async () => {
            await navigator.clipboard.writeText(a);
            b.textContent = 'Copied';
            setTimeout(() => {
              b.textContent = 'Copy';
            }, 1500);
          });
          li.append(t, b);
          return li;
        })
    );
    // network new sites start on
    const def = (await FW.local.get('defaultChain')) || 1;
    $('#default-chain').replaceChildren(
      ...chains.chains.map((c) => {
        const o = el('option', '', c.name);
        o.value = String(c.id);
        return o;
      })
    );
    if (chains.chains.some((c) => c.id === def)) $('#default-chain').value = String(def);
    const chainIco = () => {
      const c = byId.get(Number($('#default-chain').value));
      const ic = FW.netIcon(c);
      $('#default-chain-ico').hidden = !ic;
      if (ic) $('#default-chain-ico').src = ic;
    };
    chainIco();
    $('#default-chain').onchange = () => {
      chainIco();
      FW.local.set('defaultChain', Number($('#default-chain').value));
    };
    // connected sites, each with the wallet it sees
    const evm = acct.wallets.filter((w) => w.address);
    const here = evm.find((w) => w.id === acct.wallet);
    const renderSites = async () => {
      const s = (await FW.local.get('sites')) || {};
      const list = Object.entries(s).sort((a, b) => b[1].at - a[1].at);
      $('#sites').replaceChildren(
        ...(list.length
          ? list.map(([o, v]) => {
              const li = el('li');
              const c = byId.get(v.chainId);
              const ic = FW.netIcon(c);
              if (ic) li.append(img(ic, 14));
              const ids = v.wallets || [FW.low(acct.main)];
              const seen = evm.find((w) => FW.low(w.address) === ids[0]);
              const t = el('span', 'grow');
              const n = el('span', 'mono small', o.replace(/^https:\/\//, ''));
              n.setAttribute('translate', 'no');
              t.append(n);
              if (evm.length > 1 && seen) t.append(el('span', 'muted small sub-line', `Connected with ${FW.nameOf(seen)}`));
              li.append(t);
              if (here && seen && here !== seen) {
                const u = el('button', 'btn btn-sm', `Use ${FW.nameOf(here)} here`);
                u.type = 'button';
                const to = FW.low(here.address);
                u.addEventListener('click', async () => {
                  const l = (await FW.local.get('sites')) || {};
                  if (l[o]) {
                    l[o].wallets = [to, ...ids.filter((x) => x !== to)];
                    await FW.local.set('sites', l);
                    chrome.runtime.sendMessage({ type: 'site-wallet', origin: o, address: to });
                  }
                  renderSites();
                });
                t.append(u);
              }
              const b = el('button', 'btn btn-sm', 'Disconnect');
              b.type = 'button';
              b.addEventListener('click', async () => {
                const all2 = (await FW.local.get('sites')) || {};
                delete all2[o];
                await FW.local.set('sites', all2);
                chrome.runtime.sendMessage({ type: 'site-removed', origin: o });
                renderSites();
              });
              li.append(b);
              return li;
            })
          : [el('li', 'muted small', 'No site connected yet.')])
      );
    };
    renderSites();
    // payments by tweet: their place, and what waits for this person (the full wallet stays one click away, below the list)
    FW.api('GET', '/api/x/summary', undefined, acct.wallet)
      .then((x) => {
        if (turn !== home.turn) return;
        $('#t-tweet').hidden = !x.on;
        $('#t-full').hidden = !!x.on;
        const n = x.ask || 0;
        const got = (x.waiting || []).filter((w) => w.amount);
        const note = $('#x-note');
        note.hidden = !n && !got.length;
        if (note.hidden) return;
        note.textContent = n
          ? n === 1
            ? '1 tweet waits for your confirmation'
            : `${n} tweets wait for your confirmation`
          : `Someone sent you ${got
              .slice(0, 2)
              .map((w) => `${w.amount} ${w.symbol}`)
              .join(' + ')}${got.length > 2 ? ' …' : ''} with a tweet: claim it`;
      })
      .catch(() => {});
    // balances (the same as the wallet page)
    try {
      const pf = await FW.api('GET', '/api/portfolio?quick=1', undefined, acct.wallet);
      if (turn !== home.turn) return undefined;
      let total = 0;
      const items = [];
      for (const row of pf.chains)
        for (const a of row.assets || []) {
          if (!a.balance || BigInt(a.balance) === 0n) continue;
          const n = Number(a.balance) / 10 ** a.decimals;
          const v = a.usd === null || a.usd === undefined ? null : n * a.usd;
          if (v !== null) total += v;
          if (v === null && !a.known) continue;
          items.push({ c: byId.get(row.chainId), a, n, v });
        }
      items.sort((x, y) => (y.v ?? -1) - (x.v ?? -1));
      $('#total').textContent = FW.usd(total);
      $('#assets').replaceChildren(
        ...(items.length
          ? items.map(({ c, a, v }) => {
              const li = el('li');
              const m = el('span', 'mark');
              m.append(img(FW.tokenLogo(c ? c.id : 0, a.token, a.symbol), 26));
              const ic = FW.netIcon(c);
              if (ic) {
                const n = img(ic, 12);
                n.className = 'mark-net';
                m.append(n);
              }
              const t = el('div', 'grow');
              const sym = el('strong', '', a.symbol);
              if (a.stock) sym.append(el('span', 'stock-tag', 'Stock'));
              t.append(sym, el('span', 'muted small', a.stock && a.name ? a.name.replace(/\s*•\s*Robinhood Token$/, '') : c ? c.name : ''));
              const r = el('span', 'right');
              r.append(
                el('span', '', FW.fmtUnits(a.balance, a.decimals, 6)),
                el('span', 'muted', v === null ? '' : FW.usd(v)),
                change(a.change24h)
              );
              li.append(m, t, r);
              return li;
            })
          : [el('li', 'muted small', 'No funds yet. Use Receive to get your address.')])
      );
    } catch (e) {
      if (e.status === 401) return out();
      if (turn !== home.turn) return undefined;
      $('#total').textContent = '—';
      $('#assets').replaceChildren(el('li', 'muted small', 'Balances unavailable right now.'));
    }
    return undefined;
  }

  $('#signin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#signin-error').textContent = '';
    const email = $('#email').value.trim();
    const pw = $('#password').value;
    if (!email || !pw) {
      $('#signin-error').textContent = 'Enter your login and password.';
      return;
    }
    $('#signin-btn').disabled = true;
    $('#signin-btn').textContent = 'Signing in…';
    try {
      await FW.api('POST', '/api/login', { email, auth: await FW.deriveAuth(email, pw) });
      const [me, ks] = await Promise.all([FW.api('GET', '/api/me', undefined, 'main'), FW.api('GET', '/api/wallet/keystore')]);
      let wallet;
      try {
        wallet = await window.ethers.Wallet.fromEncryptedJson(ks.keystore, pw);
      } catch {
        throw new Error('Your wallet could not be opened with this password.');
      }
      if (wallet.address.toLowerCase() !== me.address.toLowerCase()) throw new Error('This keystore does not match your account.');
      await FW.local.set('account', {
        email: me.email,
        address: me.address,
        solAddress: me.solAddress || null,
        btcAddress: me.btcAddress || null,
        keystore: ks.keystore,
      });
      await FW.sync().catch(() => {});
      await FW.unlock(pw); // the wallets imported on the website come with it
      $('#password').value = '';
      start();
    } catch (ex) {
      $('#signin-error').textContent = ex.message;
    } finally {
      $('#signin-btn').disabled = false;
      $('#signin-btn').textContent = 'Sign in';
    }
  });

  $('#unlock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#unlock-error').textContent = '';
    try {
      await FW.unlock($('#unlock-pw').value);
      $('#unlock-pw').value = '';
      renderLock();
    } catch {
      $('#unlock-error').textContent = 'Wrong password.';
    }
  });
  $('#lock').addEventListener('click', async () => {
    await FW.lock();
    renderLock();
  });
  $('#signout').addEventListener('click', async () => {
    try {
      await FW.api('POST', '/api/logout', {});
    } catch {
      /* offline: still sign out here */
    }
    await FW.lock();
    await FW.local.remove('account');
    await FW.local.remove('sites');
    start();
  });

  async function start() {
    const acct = await FW.account();
    if (!acct) {
      show('#signin');
      $('#lock-chip').hidden = true;
      $('#email').focus();
      return;
    }
    home(acct);
  }
  setInterval(renderLock, 15000);
  start();
})();
