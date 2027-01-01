'use strict';
// The community sale, on the page "Claim" (lib/thanks.js, evm/src/FortThanks.sol): our token at one fixed price, written in the contract, up to the same maximum for each account. The server says
// which wallet belongs to whom; the browser puts that in a transaction, signs it on this device, and the contract sends the tokens in the same transaction. What the server says can only fail.
(function () {
  const FW = window.FW;
  const T = window.FWThanks;
  const { $, api, fmtUnits, usd } = FW;
  const root = $('#th');
  if (!root || !T) return;
  const { ethers } = window;
  const ABI = new ethers.Interface(T.ABI);
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const raw = (t, c, x) => {
    const e = el(t, c, x);
    e.translate = false;
    return e;
  };
  const n0 = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const day = (t) => new Date(t).toLocaleDateString(document.documentElement.lang || undefined, { dateStyle: 'medium' });
  const wait = (ms) =>
    new Promise((ok) => {
      setTimeout(ok, ms);
    });
  let v = null;
  let busy = false;
  let purse = null;
  const one = () => 10n ** BigInt(v.sale.decimals);
  const whole = (r) => Number(BigInt(r) / one());
  const said = (r) => `${n0(whole(r))} $${v.sale.symbol}`;
  const room = () => {
    const a = BigInt(v.sale.each) - BigInt(v.mine.bought);
    const b = BigInt(v.sale.left);
    return a < b ? a : b;
  };
  const inUsd = (wei) => (v.sale.coinUsd ? (Number(wei) / 1e18) * v.sale.coinUsd : null);
  const coins = (wei) => `${fmtUnits(BigInt(wei), 18, 8)} ${v.sale.coin}`;
  const money = (x) => (x === null ? '' : x < 0.01 ? '<$0.01' : usd(x));
  const input = $('#th-n');
  const amount = () => {
    const t = input.value.replace(/[\s,\u202f\u00a0]/g, '');
    return /^\d{1,12}$/.test(t) ? BigInt(t) * one() : 0n;
  };
  const cap = (x) => `$${x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 10_000 ? `${(x / 1000).toFixed(1)}K` : n0(x)}`;

  // ---------------- what the page shows ----------------
  function draw() {
    root.hidden = !v.on;
    if (!v.on) return;
    const s = v.sale;
    const st = v.state;
    root.className = `card th is-${st}`;
    $('#th-most').replaceChildren(n0(whole(s.each)), ' ', el('span', '', `$${s.symbol}`));
    $('#th-cap').textContent = s.cap ? cap(s.cap) : '…';
    const now =
      s.market && s.cap && s.coinUsd ? (s.market / ((Number(BigInt(s.price)) / 10 ** (36 - s.decimals)) * s.coinUsd)) * s.cap : null;
    $('#th-market').textContent = now ? cap(now) : '—';
    $('#th-share').textContent = s.coinUsd ? money(inUsd(T.costOf(s.each, s.price))) : coins(T.costOf(s.each, s.price));
    const sold = BigInt(s.amount) - BigInt(s.left);
    const k = Number((sold * 10_000n) / BigInt(s.amount)) / 100;
    const bar = $('#th-bar');
    bar.firstElementChild.style.width = `${Math.max(sold > 0n ? 1.5 : 0, k)}%`;
    bar.setAttribute('aria-label', `${Math.round(k)}%`);
    $('#th-left').textContent = BigInt(s.left) === 0n ? 'Everything was bought.' : `${n0(whole(s.left))} of ${n0(whole(s.amount))} left`;
    $('#th-people').textContent = !s.people ? '' : s.people === 1 ? '1 person came' : `${n0(s.people)} people came`;
    const can = st === 'yes';
    $('#th-form').hidden = !can;
    const box = $('#th-say');
    box.hidden = can;
    const had = BigInt(v.mine.bought);
    $('#th-ways').hidden = st !== 'op';
    box.textContent =
      {
        op: 'One thing first: do an operation of $1 or more with your wallet. A swap, a bridge, a payment sent or received: receiving the ETH that you will pay with counts. It is seen here a minute after the network confirms it.',
        done: `You have your ${said(s.each)}. Thank you for being here early.`,
        empty:
          had > 0n
            ? `Everything was bought. You have ${said(had)}.`
            : 'Everything was bought. The team will say here when there is something new.',
        place: 'Two people already bought today from this internet connection. Come back tomorrow.',
        full: 'Enough people bought today. Come back tomorrow.',
      }[st] || '';
    const mine = $('#th-mine');
    mine.hidden = !(had > 0n && can);
    mine.textContent = had > 0n ? `You have ${said(had)} already. ${said(room())} left for you.` : '';
    if (can) {
      if (!input.value || amount() > room()) input.value = n0(whole(room()));
      chips();
      sums();
      purseOf();
    }
    const past = v.list.filter((b) => b.state !== 'no');
    $('#th-past').hidden = !past.length;
    $('#th-list').replaceChildren(
      ...past.slice(0, 12).map((b) => {
        const li = el('li');
        const d = el('div');
        d.append(
          raw('strong', '', `${n0(Number(BigInt(b.amount) / 10n ** BigInt(b.decimals)))} $${b.symbol}`),
          el('p', 'small muted', b.state === 'sent' ? 'On its way to your wallet…' : day(b.at))
        );
        li.append(d);
        if (b.explorer) {
          const a = el('a', 'btn btn-ghost btn-sm', 'See it');
          a.href = `${b.explorer}/tx/${b.hash}`;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          li.append(a);
        }
        return li;
      })
    );
  }
  const chips = () => {
    const r = whole(room());
    const l = [...new Set([10_000, 25_000, 50_000].filter((x) => x < r).concat(r))].slice(-4);
    $('#th-chips').replaceChildren(
      ...l.map((x) => {
        const b = raw('button', '', n0(x));
        b.type = 'button';
        b.setAttribute('aria-pressed', String(BigInt(x) * one() === amount()));
        b.addEventListener('click', () => {
          input.value = n0(x);
          chips();
          sums();
        });
        return b;
      })
    );
  };
  function sums() {
    const n = amount();
    const cost = T.costOf(n, v.sale.price);
    const u = inUsd(cost);
    $('#th-cost').textContent = n > 0n ? coins(cost) : '…';
    $('#th-usd').textContent = n > 0n && u !== null ? money(u) : '';
    if (!busy) $('#th-go').textContent = n > 0n ? `Buy ${said(n)}` : 'Buy';
    $('#th-go').disabled = busy || n <= 0n;
    $('#th-err').textContent = n > room() ? `The most that you can still buy is ${said(room())}.` : '';
    short();
  }
  /** does this wallet have what it needs? */
  const short = () => {
    const p = $('#th-poor');
    if (purse === null) {
      p.hidden = true;
      return;
    }
    const cost = T.costOf(amount(), v.sale.price);
    const poor = purse < cost + cost / 50n + 1n;
    p.hidden = !poor;
    if (poor)
      $('#th-poor-t').textContent =
        `This wallet has ${coins(purse)} on ${v.sale.network}. It needs ${coins(cost)}, and a little more for the network fee.`;
  };
  async function purseOf() {
    try {
      purse = await FW.provider(v.sale.chainId).getBalance(v.mine.wallet);
    } catch {
      purse = null;
    }
    if (v && v.state === 'yes') short();
  }
  async function load() {
    try {
      v = await api('GET', '/api/thanks');
      draw();
      root.dataset.ready = '1';
    } catch (e) {
      if (v) $('#th-err').textContent = e.message;
    }
  }

  // ---------------- buying ----------------
  const reason = (e) => {
    const d = (e && (e.data || (e.info && e.info.error && e.info.error.data))) || (e && e.error && e.error.data);
    if (typeof d === 'string' && d.length >= 10) {
      try {
        return (ABI.parseError(d) || {}).name || null;
      } catch {
        /* not one of ours */
      }
    }
    const m = /custom error '?(\w+)\(/.exec(String((e && e.message) || ''));
    return m ? m[1] : null;
  };
  /** signs on this device, sends, and waits for the network. The price is worked out here again: the server cannot ask for more */
  async function buy(n, pw, say) {
    const p = await api('POST', '/api/thanks/pass', { amount: String(n) });
    const cost = T.costOf(n, v.sale.price);
    if (!same(p.contract, v.sale.contract) || p.chainId !== v.sale.chainId || p.sale !== v.sale.sale || BigInt(p.amount) !== n)
      throw new Error('This is not the sale that was shown. Reload the page.');
    const list = (await window.FWWallets.list.catch(() => ({ wallets: [] }))).wallets || [];
    const own = list.find((w) => same(w.address, p.wallet));
    if (!own) throw new Error('This wallet is not in your account any more.');
    const pr = FW.provider(p.chainId);
    const c = new ethers.Contract(p.contract, T.ABI, pr);
    const s = await c.sale(p.sale);
    if (!same(s.token, v.sale.token) || s.price !== BigInt(v.sale.price))
      throw new Error('This is not the sale that was shown. Reload the page.');
    const w = await FW.unlock.wallet(pw, p.wallet, { id: own.id });
    const tx = { to: p.contract, value: cost, data: ABI.encodeFunctionData('buy', [p.sale, p.person, n, p.until, p.pass]) };
    const poor = `This wallet needs ${coins(cost)}, and a little more for the network fee, on ${v.sale.network}.`;
    let gas;
    try {
      await pr.call({ from: p.wallet, ...tx });
      gas = await pr.estimateGas({ from: p.wallet, ...tx });
    } catch (x) {
      const why = T.NO[reason(x)];
      throw new Error(why || (/insufficient|funds/i.test(x.message) ? poor : 'The network refuses it for now. Try again in a moment.'));
    }
    let t;
    try {
      t = await w.connect(pr).sendTransaction({ ...tx, gasLimit: (gas * 14n) / 10n, chainId: p.chainId });
    } catch (x) {
      throw new Error(/insufficient|funds/i.test(x.message) ? poor : x.shortMessage || x.message);
    }
    say('On its way…');
    const sent = () => api('POST', '/api/thanks/sent', { id: v.sale.id, hash: t.hash, amount: String(n) }).catch(() => {});
    sent();
    const r = await pr.waitForTransaction(t.hash, 1, 120_000).catch(() => null);
    if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
    if (r.status !== 1) throw new Error('The network refused it. Nothing was paid but the network fee.');
    await sent();
    document.dispatchEvent(new Event('fw-moved'));
    return t.hash;
  }
  input.addEventListener('input', () => {
    chips();
    sums();
  });
  input.addEventListener('blur', () => {
    const n = amount();
    if (n > 0n) input.value = n0(whole(n));
  });
  $('#th-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const err = $('#th-err');
    err.textContent = '';
    const n = amount();
    if (n <= 0n) {
      err.textContent = 'Choose how many.';
      input.focus();
      return;
    }
    if (n > room()) {
      err.textContent = `The most that you can still buy is ${said(room())}.`;
      return;
    }
    const pw = $('#th-pass').value;
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      $('#th-pass').focus();
      return;
    }
    const b = $('#th-go');
    busy = true;
    b.disabled = true;
    b.textContent = 'Signing on this device…';
    const ok = $('#th-ok');
    ok.hidden = true;
    try {
      await buy(n, pw, (t) => {
        b.textContent = t;
      });
      $('#th-pass').value = '';
      ok.textContent = `${said(n)} are in your wallet.`;
      ok.hidden = false;
      busy = false;
      input.value = '';
      await load();
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
    } finally {
      busy = false;
      b.disabled = false;
      if (v.on && v.state === 'yes') {
        const keep = err.textContent;
        sums();
        if (keep) err.textContent = keep;
      }
    }
  });
  (async () => {
    FW.unlock.hint($('#th-pass'));
    await load();
    if (location.hash === '#sale' && v && v.on) root.scrollIntoView({ block: 'start' });
    for (;;) {
      await wait(document.hidden ? 60_000 : v && v.list.some((b) => b.state === 'sent') ? 4000 : 20_000);
      if (!busy && !document.activeElement.closest('#th-form')) await load();
    }
  })();
})();
