'use strict';
// The page /app/quantum: which keys of one's own wallets are already visible, and an address in reserve, made on this device from the 12 words of the account. It is the next address of the same words
// (m/44'/60'/0'/0/1… for Ethereum and its family, m/84'/0'/0'/0/1… for Bitcoin), the one that MetaMask or BlueWallet show as their second address: there is no new backup to make. Its key is
// locked like the key of an imported wallet (keybox.js). Our server sees one signature, which shows that the key is really there, and does not keep it.
(function () {
  const FW = window.FW;
  const { $, api, deriveAuth, setBusy, usd, toNum, fmtUnits } = FW;
  const M = window.FWWallets;
  const Q = window.FWQuantum;
  const { el } = Q;
  const libs = () => ({ ethers: window.ethers, FWSol: window.FWSol, FWBtc: window.FWBtc });
  let me = null;
  let all = null;
  let seen = [];
  let chains = null;
  let turn = 0;
  const MOST = 20;
  const KEEP = { evm: 'Ethereum-type networks', sol: 'Solana', btc: 'Bitcoin' };
  const ok = (t) => {
    $('#qa-ok').textContent = t || '';
  };
  const SAY = {
    shown: ['Already visible', 'seen'],
    always: ['Visible since its first day', 'seen'],
    hidden: ['Not visible', 'calm'],
    unsure: ['Nothing found yet', 'half'],
    contract: ['A contract', 'none'],
    program: ['A program', 'none'],
    unread: ['Did not answer', 'half'],
  };

  // ---- the wallets ----
  function card(w) {
    const s = seen.find((x) => x.id === w.id) || {};
    const li = el('li', 'card qk-w');
    li.dataset.id = w.id;
    const head = el('div', 'wl-head');
    const t = el('div', 'wl-name');
    t.append(M.label(w));
    const a = el('span', 'mono small muted', M.short(M.first(w)));
    a.translate = false;
    t.append(a);
    head.append(M.picture(w, 40), t);
    if (w.reserve) head.append(el('span', 'stamp stamp-safe', 'In reserve'));
    else if (w.id === all.now) head.append(el('span', 'stamp stamp-neutral', 'In use'));
    li.append(head);
    const ul = el('ul', 'qk-lines');
    for (const k of ['evm', 'sol', 'btc']) {
      const r = s[k];
      if (!r) continue;
      const [say, look] = SAY[r.state] || SAY.unread;
      const x = el('li');
      x.dataset.look = look;
      x.append(el('span', '', KEEP[k]), el('strong', '', say));
      ul.append(x);
      const n = Q.late(r);
      if (n) ul.append(el('li', 'small muted qk-late', n));
    }
    li.append(ul);
    if (w.reserve && [s.evm, s.btc].some((r) => r && r.state === 'shown'))
      li.append(el('p', 'small', 'This address has signed: it is no longer out of sight. Move what is left to a new reserve.'));
    return li;
  }
  const draw = () => {
    $('#qa-list').replaceChildren(...all.wallets.map(card));
  };
  async function look() {
    const r = await api('GET', '/api/quantum/mine');
    seen = r.wallets;
    draw();
    const c = $('#qa-sum');
    const l = seen.flatMap((w) => [w.evm, w.btc]).filter(Boolean);
    const shown = l.filter((x) => x.state === 'shown' || x.state === 'always').length;
    const calm = l.filter((x) => x.state === 'hidden').length;
    c.textContent =
      shown && !calm
        ? 'All your addresses on Ethereum-type networks and Bitcoin have a visible key. That is normal for wallets in use. A reserve address keeps your savings apart.'
        : calm && !shown
          ? 'None of your keys on Ethereum-type networks and Bitcoin is visible yet.'
          : calm
            ? 'Some of your addresses still have a key that nobody can read. They are the best place for what you do not touch.'
            : '';
  }

  // ---- what can move there, from the wallet in use ----
  const reserve = (kind) =>
    all.wallets
      .filter((w) => w.reserve && w.kind === kind)
      .filter((w) => {
        const s = seen.find((x) => x.id === w.id);
        return !s || !s[kind] || s[kind].state !== 'shown';
      })
      .pop() || null;
  async function move() {
    const now = all.wallets.find((w) => w.id === all.now);
    const [evm, btc] = [reserve('evm'), reserve('btc')];
    const box = $('#qa-move');
    box.hidden = !evm && !btc;
    if (box.hidden) return;
    const ul = $('#qa-assets');
    if (now.reserve) {
      ul.replaceChildren(
        el('li', 'muted', 'You are using your reserve now. Choose another wallet at the top of the page to move its money here.')
      );
      return;
    }
    ul.replaceChildren(el('li', 'muted', 'Reading your balances…'));
    const mine = (turn += 1);
    const BTC_ID = chains.bitcoin ? chains.bitcoin.id : null;
    const SOL_ID = chains.solana ? chains.solana.id : null;
    const put = (p, last) => {
      const rows = [];
      for (const c of p.chains) {
        const to = c.chainId === BTC_ID ? btc : c.chainId === SOL_ID ? null : evm;
        if (!to) continue;
        const net = [...chains.chains, chains.bitcoin].find((x) => x && x.id === c.chainId);
        if (!net || (net.testnet && net.id !== 31337)) continue;
        /* 31337: the chain of the tests */ for (const a of c.assets || [])
          if (a.balance !== null && BigInt(a.balance) > 0n && !a.found)
            rows.push({ net, a, to, v: a.usd ? toNum(a.balance, a.decimals) * a.usd : null });
      } // found: a token that somebody sent and nobody checked
      const l = rows
        .filter((x) => x.v === null || x.v >= 1)
        .sort((x, y) => (y.v || 0) - (x.v || 0))
        .slice(0, 12);
      if (!l.length) {
        if (last)
          ul.replaceChildren(
            el(
              'li',
              'muted',
              'This wallet holds nothing to move for now. Your reserve can also receive directly: give its address to be paid.'
            )
          );
        return;
      }
      ul.replaceChildren(
        ...l.map(({ net, a, to, v }) => {
          const li = el('li');
          const d = el('div', 'grow');
          const s = el('strong', '', `${fmtUnits(a.balance, a.decimals, 6)} ${a.symbol}`);
          s.translate = false;
          const where = el('span', 'small muted', v === null ? net.name : `${net.name} · ${usd(v)}`);
          where.translate = false;
          d.append(s, where);
          const b = el('a', 'btn btn-sm btn-neutral', 'Move');
          b.href = `/app/send?network=${net.id}&asset=${encodeURIComponent(a.token || 'native')}&own=${to.id}`;
          li.append(FW.tokenMark({ chain: net, address: a.token, symbol: a.symbol, extraClass: 'pf-mark' }), d, b);
          return li;
        })
      );
    };
    for (const how of ['quick=1', 'fresh=1']) {
      const p = await api('GET', `/api/portfolio?${how}`);
      if (mine !== turn) return;
      put(p, how !== 'quick=1');
    } // what is known at once, then what is there now
  }

  // ---- a new address of the same words ----
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  /** the first address of these words that has never been used here, and whose key nobody can read */
  async function next(home, kind) {
    const phrase = home.mnemonic.phrase;
    const seed = kind === 'btc' ? Uint8Array.from(home.mnemonic.computeSeed().slice(2).match(/.{2}/g), (x) => parseInt(x, 16)) : null;
    for (let n = 1; n <= MOST; n += 1) {
      const w =
        kind === 'btc'
          ? window.FWBtc.fromSeed(seed, n)
          : window.ethers.HDNodeWallet.fromPhrase(phrase, home.mnemonic.password || '', `m/44'/60'/0'/0/${n}`);
      if (all.wallets.some((x) => same(x.address, w.address) || same(x.btcAddress, w.address))) continue;
      const r = await api('POST', '/api/quantum', { address: w.address });
      if (r.state === 'unsure')
        throw new Error(`Some networks did not answer: ${r.unread.join(', ')}. Nothing was made. Try again in a minute.`);
      if (r.state === 'hidden') return { address: w.address, secret: kind === 'btc' ? window.FWBtc.wif(w.secret) : w.privateKey, n };
    }
    throw new Error('The first addresses of your words have all been used already. Nothing was made.');
  }
  const label = () => {
    const word = $('#qa-word').textContent.trim() || 'Reserve';
    const has = (t) => all.wallets.some((w) => same(M.nameOf(w), t));
    let t = word;
    for (let n = 2; has(t); n += 1) t = `${word} ${n}`;
    return t;
  };
  $('#qa-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const er = $('#qa-bad');
    er.textContent = '';
    ok('');
    const pw = $('#qa-pass').value;
    if (!pw) {
      er.textContent = 'Enter your password.';
      return;
    }
    if (!me || !all) {
      er.textContent = 'Please reload the page.';
      return;
    }
    const kind = $('#qa-form').elements.kind.value === 'btc' ? 'btc' : 'evm';
    const go = $('#qa-go');
    setBusy(e.target, true);
    go.textContent = 'Making it on this device…';
    try {
      const home = await FW.unlock.wallet(pw, me.main, { id: 'main' });
      if (!same(home.address, me.main)) throw new Error('This password opened a different wallet. Nothing was sent.');
      if (!home.mnemonic) throw new Error('This account has no 12 words, so it cannot lock another wallet.');
      const seed = home.mnemonic.computeSeed();
      const x = await next(home, kind);
      const w = window.FWBox.read(x.secret, libs());
      if (w.kind !== kind || !same(w.address || w.btcAddress, x.address))
        throw new Error('This address could not be made. Nothing was sent.');
      const who = { main: me.main, kind: w.kind, address: w.address, solAddress: null, btcAddress: w.btcAddress };
      const box = await window.FWBox.seal(seed, w.secret, who);
      await window.FWBox.unlock(seed, { ...who, box }, libs()); // opened again before it is sent: what is kept must open
      await api('POST', '/api/wallets/import', {
        auth: await deriveAuth(me.email, pw),
        kind: w.kind,
        address: w.address || undefined,
        btcAddress: w.btcAddress || undefined,
        proofs: w.proofs(me.main),
        box,
        name: label(),
        use: false,
        reserve: true,
      });
      $('#qa-pass').value = '';
      M.told();
      all = await api('GET', '/api/wallets');
      draw();
      $('#qa-fresh').hidden = false;
      $('#qa-fresh-a').textContent = x.address;
      ok('Your reserve address is ready. Nothing has moved yet.');
      $('#qa-fresh').scrollIntoView({ block: 'nearest' });
      look()
        .catch(() => {})
        .then(move)
        .catch(() => {});
    } catch (x) {
      er.textContent = x.message;
    } finally {
      setBusy(e.target, false);
      go.textContent = 'Make it';
    }
  });
  $('#qa-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('#qa-fresh-a').textContent);
      FW.toast('Copied');
    } catch {
      FW.toast('Press and hold the address to copy it.');
    }
  });

  (async () => {
    [me, all, chains] = await Promise.all([api('GET', '/api/me'), M.list, FW.getChains()]);
    $('#qa-root').dataset.ready = '1';
    await look();
    await move();
  })().catch((x) => {
    $('#qa-error').textContent = x.message || 'Could not load your wallets. Reload the page.';
    if (all) draw();
  });
})();
